export type FeedRankingMode = 'chronological' | 'ranked';

export interface FeedRankingConfig {
  mode: FeedRankingMode;
  /** Gravity decay exponent (0.5 to 3.0). Higher = older posts drop faster. */
  gravity: number;
  /** Points per comment on the post (0 to 5). */
  commentWeight: number;
  /** Points per endorsement/like/share (0 to 5). */
  endorsementWeight: number;
  /** Bonus for posts from close/favorite friends (0 to 10). */
  closeFriendBoost: number;
  /** Bonus per matched interest/tag with the user's profile interests (0 to 5). */
  interestBoost: number;
  /** Small bonus for photo albums (0 to 5). */
  albumBoost: number;
}

export const DEFAULT_FEED_RANKING: FeedRankingConfig = {
  mode: 'chronological',
  gravity: 1.5,
  commentWeight: 2.0,
  endorsementWeight: 1.5,
  closeFriendBoost: 3.0,
  interestBoost: 2.0,
  albumBoost: 1.0,
};

export const FEED_RANKING_PRESETS: Record<string, { label: string; config: Omit<FeedRankingConfig, 'mode'> }> = {
  balanced: {
    label: 'Balanced',
    config: { gravity: 1.5, commentWeight: 2.0, endorsementWeight: 1.5, closeFriendBoost: 3.0, interestBoost: 2.0, albumBoost: 1.0 },
  },
  fresh: {
    label: 'Fresh First',
    config: { gravity: 2.4, commentWeight: 1.0, endorsementWeight: 0.8, closeFriendBoost: 1.5, interestBoost: 1.0, albumBoost: 0.5 },
  },
  closeFriends: {
    label: 'Close Friends',
    config: { gravity: 1.3, commentWeight: 1.5, endorsementWeight: 1.0, closeFriendBoost: 8.0, interestBoost: 1.5, albumBoost: 1.5 },
  },
  conversations: {
    label: 'Active Discussions',
    config: { gravity: 1.2, commentWeight: 4.5, endorsementWeight: 2.5, closeFriendBoost: 2.0, interestBoost: 1.5, albumBoost: 0.5 },
  },
};

export interface RankableFeedEntry {
  id: string;
  canonicalUrl: string;
  friendSiteUrl: string;
  entryType: string;
  title: string;
  commentary: string;
  tags: string[];
  createdAt: string;
  isMine?: boolean;
}

export interface FeedRankingContext {
  /** Normalized siteUrls of friends marked close/family/favorite. */
  closeFriendUrls: Set<string>;
  /** Lowercased interest keywords from the user's profile. */
  userInterests: Set<string>;
  /** Map of canonicalUrl -> total comment count (peer + own). */
  commentCounts: Map<string, number>;
  /** Map of canonicalUrl -> total endorsement count. */
  endorsementCounts: Map<string, number>;
}

export interface FeedScoreBreakdown {
  score: number;
  ageHours: number;
  denominator: number;
  basePoints: number;
  commentCount: number;
  commentPoints: number;
  endorsementCount: number;
  endorsementPoints: number;
  isCloseFriend: boolean;
  closeFriendPoints: number;
  matchedInterests: string[];
  interestPoints: number;
  isAlbum: boolean;
  albumPoints: number;
}

export interface RankedFeedResult<T extends RankableFeedEntry> {
  entry: T;
  breakdown: FeedScoreBreakdown;
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, Math.round(v * 10) / 10));
}

export function normalizeFeedRankingConfig(raw: unknown): FeedRankingConfig {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<FeedRankingConfig>;
  return {
    mode: input.mode === 'ranked' ? 'ranked' : 'chronological',
    gravity: clamp(input.gravity, 0.5, 3.0, DEFAULT_FEED_RANKING.gravity),
    commentWeight: clamp(input.commentWeight, 0, 5, DEFAULT_FEED_RANKING.commentWeight),
    endorsementWeight: clamp(input.endorsementWeight, 0, 5, DEFAULT_FEED_RANKING.endorsementWeight),
    closeFriendBoost: clamp(input.closeFriendBoost, 0, 10, DEFAULT_FEED_RANKING.closeFriendBoost),
    interestBoost: clamp(input.interestBoost, 0, 5, DEFAULT_FEED_RANKING.interestBoost),
    albumBoost: clamp(input.albumBoost, 0, 5, DEFAULT_FEED_RANKING.albumBoost),
  };
}

export function loadFeedRankingConfig(personaId: string): FeedRankingConfig {
  try {
    const raw = window.localStorage.getItem(`webring-feed-ranking:${personaId}`);
    if (!raw) return { ...DEFAULT_FEED_RANKING };
    return normalizeFeedRankingConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_FEED_RANKING };
  }
}

export function saveFeedRankingConfig(personaId: string, config: FeedRankingConfig): void {
  try {
    window.localStorage.setItem(
      `webring-feed-ranking:${personaId}`,
      JSON.stringify(normalizeFeedRankingConfig(config))
    );
  } catch {
    // Ignore storage quota errors
  }
}

const CLOSE_FRIEND_RELATIONSHIPS = new Set(['close', 'close-friend', 'family', 'favorite', 'favourite', 'best', 'inner-circle']);

export function isCloseFriendRelationship(relationship?: string | string[]): boolean {
  if (!relationship) return false;
  const rawList = Array.isArray(relationship) ? relationship : [relationship];
  const tokens = rawList
    .flatMap((entry) => String(entry || '').toLowerCase().split(/[,\s/]+/))
    .map((t) => t.trim())
    .filter(Boolean);
  return tokens.some((t) => CLOSE_FRIEND_RELATIONSHIPS.has(t));
}

export function normalizeSiteKey(url: string): string {
  return String(url || '').trim().replace(/\/+$/, '').toLowerCase();
}

export function scoreFeedEntry(
  entry: RankableFeedEntry,
  context: FeedRankingContext,
  config: FeedRankingConfig,
  nowMs = Date.now()
): FeedScoreBreakdown {
  const createdMs = Date.parse(entry.createdAt);
  const ageHours = Number.isNaN(createdMs) ? 720 : Math.max(0, (nowMs - createdMs) / 3_600_000);
  const denominator = Math.pow(ageHours + 2, config.gravity);

  const commentCount = context.commentCounts.get(entry.canonicalUrl) || 0;
  const endorsementCount = context.endorsementCounts.get(entry.canonicalUrl) || 0;
  const isCloseFriend = !entry.isMine && context.closeFriendUrls.has(normalizeSiteKey(entry.friendSiteUrl));
  const isAlbum = entry.entryType === 'album';

  const matchedInterests: string[] = [];
  if (context.userInterests.size > 0) {
    const entryTags = new Set((entry.tags || []).map((t) => t.toLowerCase().replace(/^#/, '').trim()));
    const hay = `${entry.title || ''} ${entry.commentary || ''}`.toLowerCase();
    for (const interest of context.userInterests) {
      if (entryTags.has(interest) || (interest.length >= 3 && hay.includes(interest))) {
        matchedInterests.push(interest);
      }
      if (matchedInterests.length >= 3) break;
    }
  }

  const basePoints = 1;
  const commentPoints = commentCount * config.commentWeight;
  const endorsementPoints = endorsementCount * config.endorsementWeight;
  const closeFriendPoints = isCloseFriend ? config.closeFriendBoost : 0;
  const interestPoints = matchedInterests.length * config.interestBoost;
  const albumPoints = isAlbum ? config.albumBoost : 0;

  const numerator =
    basePoints + commentPoints + endorsementPoints + closeFriendPoints + interestPoints + albumPoints;
  const score = numerator / denominator;

  return {
    score,
    ageHours,
    denominator,
    basePoints,
    commentCount,
    commentPoints,
    endorsementCount,
    endorsementPoints,
    isCloseFriend,
    closeFriendPoints,
    matchedInterests,
    interestPoints,
    isAlbum,
    albumPoints,
  };
}

export function rankFeedEntries<T extends RankableFeedEntry>(
  entries: T[],
  context: FeedRankingContext,
  config: FeedRankingConfig,
  nowMs = Date.now()
): Array<RankedFeedResult<T>> {
  const scored = entries.map((entry) => ({
    entry,
    breakdown: scoreFeedEntry(entry, context, config, nowMs),
  }));
  if (config.mode === 'chronological') {
    scored.sort((a, b) => b.entry.createdAt.localeCompare(a.entry.createdAt));
    return scored;
  }
  scored.sort((a, b) => {
    const diff = b.breakdown.score - a.breakdown.score;
    if (Math.abs(diff) > 1e-9) return diff;
    return b.entry.createdAt.localeCompare(a.entry.createdAt);
  });
  return scored;
}

export function formatScoreTooltip(b: FeedScoreBreakdown, gravity: number): string {
  const parts = [`Base: +${b.basePoints.toFixed(1)}`];
  if (b.commentPoints > 0) parts.push(`Comments (${b.commentCount}): +${b.commentPoints.toFixed(1)}`);
  if (b.endorsementPoints > 0) parts.push(`Endorsements (${b.endorsementCount}): +${b.endorsementPoints.toFixed(1)}`);
  if (b.closeFriendPoints > 0) parts.push(`Close friend: +${b.closeFriendPoints.toFixed(1)}`);
  if (b.interestPoints > 0) {
    parts.push(`Interests (${b.matchedInterests.join(', ')}): +${b.interestPoints.toFixed(1)}`);
  }
  if (b.albumPoints > 0) parts.push(`Photo album: +${b.albumPoints.toFixed(1)}`);
  const ageLabel = b.ageHours < 1 ? `${Math.round(b.ageHours * 60)}m` : `${b.ageHours.toFixed(1)}h`;
  return `Local Score: ${b.score.toFixed(2)}\n${parts.join(' · ')}\n÷ (${ageLabel} + 2)^${gravity.toFixed(1)}`;
}
