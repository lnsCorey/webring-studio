import type { FriendConnection } from '../shared/schema';

export type StartupViewPreference = 'last-view' | 'dashboard' | 'feed';

export type DashboardFriendFilter = 'all' | 'mutual' | 'public' | 'private' | 'circle' | 'attention';
export type DashboardFriendSortKey = 'lastPublished' | 'lastSynced' | 'name';
export type DashboardFriendSortDir = 'asc' | 'desc';

export type DashboardRightPanelId = 'quick-actions' | 'activity' | 'schedule' | 'storage' | 'mcp';

export const STARTUP_VIEW_STORAGE_KEY = 'webring-studio-startup-view';
export const LAST_TAB_STORAGE_KEY = 'webring-studio-last-tab';
export const DASHBOARD_PANELS_STORAGE_KEY = 'webring-studio-dashboard-panels';

export const DEFAULT_DASHBOARD_RIGHT_PANELS: Record<DashboardRightPanelId, boolean> = {
  'quick-actions': true,
  activity: true,
  schedule: true,
  storage: false,
  mcp: false,
};

/**
 * Resolves which Studio tab should open on launch given the user's startup preference
 * ('last-view' | 'dashboard' | 'feed') and their last visited tab.
 * Falls back to 'dashboard' on first launch or if the stored tab is no longer valid.
 */
export function resolveInitialStudioTab<T extends string>(
  preference: StartupViewPreference,
  lastTab: string | null | undefined,
  validTabs: readonly T[],
  fallback: T
): T {
  if (preference === 'dashboard' && validTabs.includes('dashboard' as T)) {
    return 'dashboard' as T;
  }
  if (preference === 'feed' && validTabs.includes('feed' as T)) {
    return 'feed' as T;
  }
  if (lastTab && validTabs.includes(lastTab as T)) {
    return lastTab as T;
  }
  return fallback;
}

export function normalizeUrlForMatch(url: string): string {
  return String(url || '').trim().replace(/\/+$/, '').toLowerCase();
}

export type FriendHealthStatus = 'verified' | 'unverified' | 'key-changed' | 'rollback' | 'error';

export interface FriendSyncRow {
  friend: FriendConnection;
  isMutual: boolean;
  isPublic: boolean;
  inCircle: boolean;
  hasRollbackNotice: boolean;
  health: FriendHealthStatus;
  needsAttention: boolean;
}

export function buildFriendSyncRows(
  friends: FriendConnection[],
  mutualFriendUrls: Iterable<string>,
  rollbackFriendUrls: Iterable<string>
): FriendSyncRow[] {
  const mutualSet = new Set(Array.from(mutualFriendUrls, normalizeUrlForMatch));
  const rollbackSet = new Set(Array.from(rollbackFriendUrls, normalizeUrlForMatch));

  return friends.map((friend) => {
    const key = normalizeUrlForMatch(friend.siteUrl);
    const isMutual = mutualSet.has(key);
    const isPublic = friend.visibility === 'public';
    const inCircle = Boolean(friend.inCircle);
    const hasRollbackNotice = rollbackSet.has(key);

    let health: FriendHealthStatus = 'unverified';
    if (friend.lastSyncError) {
      health = 'error';
    } else if (friend.keyStatus === 'changed') {
      health = 'key-changed';
    } else if (hasRollbackNotice) {
      health = 'rollback';
    } else if (friend.keyStatus === 'pinned') {
      health = 'verified';
    }

    const needsAttention = health === 'error' || health === 'key-changed' || health === 'rollback';

    return {
      friend,
      isMutual,
      isPublic,
      inCircle,
      hasRollbackNotice,
      health,
      needsAttention,
    };
  });
}

function parseTimestamp(iso?: string): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

export function filterAndSortFriendSyncRows(
  rows: FriendSyncRow[],
  filter: DashboardFriendFilter,
  searchQuery: string,
  sortKey: DashboardFriendSortKey,
  sortDir: DashboardFriendSortDir
): FriendSyncRow[] {
  const tokens = searchQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const filtered = rows.filter((row) => {
    if (filter === 'mutual' && !row.isMutual) return false;
    if (filter === 'public' && !row.isPublic) return false;
    if (filter === 'private' && row.isPublic) return false;
    if (filter === 'circle' && !row.inCircle) return false;
    if (filter === 'attention' && !row.needsAttention) return false;

    if (tokens.length > 0) {
      const haystack = [row.friend.displayName, row.friend.handle, row.friend.siteUrl]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!tokens.every((t) => haystack.includes(t))) return false;
    }
    return true;
  });

  const dir = sortDir === 'asc' ? 1 : -1;
  return [...filtered].sort((a, b) => {
    if (sortKey === 'name') {
      return a.friend.displayName.localeCompare(b.friend.displayName, undefined, { sensitivity: 'base' }) * dir;
    }
    if (sortKey === 'lastSynced') {
      const diff = parseTimestamp(a.friend.lastCrawledAt) - parseTimestamp(b.friend.lastCrawledAt);
      if (diff !== 0) return diff * dir;
      return a.friend.displayName.localeCompare(b.friend.displayName);
    }
    // default: lastPublished
    const diff = parseTimestamp(a.friend.lastPublishedAt) - parseTimestamp(b.friend.lastPublishedAt);
    if (diff !== 0) return diff * dir;
    return a.friend.displayName.localeCompare(b.friend.displayName);
  });
}

export interface DashboardKpiSummary {
  unreadFeedCount: number;
  unreadCommentsCount: number;
  unreadAlbumsCount: number;
  totalFriends: number;
  healthyFriends: number;
  mutualFriends: number;
  publicFriends: number;
  privateFriends: number;
  attentionFriends: number;
  totalCommunitiesAndRings: number;
  pendingAttentionTotal: number;
}

export function computeDashboardKpis(input: {
  networkFeed: Array<{ canonicalUrl: string; entryType: string }>;
  viewedFeedUrls: Set<string>;
  friendRows: FriendSyncRow[];
  hostedRingCount: number;
  joinedRingCount: number;
  hubCount: number;
  friendNoticeCount: number;
  syncNoticeCount: number;
  mcpPendingApprovalCount: number;
  heldAgentChangeCount: number;
  dbLimitLevel: 'ok' | 'warning' | 'critical';
}): DashboardKpiSummary {
  const unreadEntries = input.networkFeed.filter((entry) => !input.viewedFeedUrls.has(entry.canonicalUrl));
  const unreadCommentsCount = unreadEntries.filter((e) => e.entryType === 'comment').length;
  const unreadAlbumsCount = unreadEntries.filter((e) => e.entryType === 'album').length;

  const totalFriends = input.friendRows.length;
  const attentionFriends = input.friendRows.filter((r) => r.needsAttention).length;
  const healthyFriends = totalFriends - attentionFriends;
  const mutualFriends = input.friendRows.filter((r) => r.isMutual).length;
  const publicFriends = input.friendRows.filter((r) => r.isPublic).length;
  const privateFriends = totalFriends - publicFriends;

  const pendingAttentionTotal =
    input.friendNoticeCount +
    input.syncNoticeCount +
    input.mcpPendingApprovalCount +
    input.heldAgentChangeCount +
    (input.dbLimitLevel !== 'ok' ? 1 : 0);

  return {
    unreadFeedCount: unreadEntries.length,
    unreadCommentsCount,
    unreadAlbumsCount,
    totalFriends,
    healthyFriends,
    mutualFriends,
    publicFriends,
    privateFriends,
    attentionFriends,
    totalCommunitiesAndRings: input.hostedRingCount + input.joinedRingCount + input.hubCount,
    pendingAttentionTotal,
  };
}

export function formatScheduleCountdown(nextIso: string | null | undefined, nowMs = Date.now()): string {
  if (!nextIso) return 'Not scheduled';
  const targetMs = Date.parse(nextIso);
  if (!Number.isFinite(targetMs)) return 'Not scheduled';
  const diffMs = targetMs - nowMs;
  if (diffMs <= 60_000) return 'Due now';
  const totalMinutes = Math.round(diffMs / 60_000);
  if (totalMinutes < 60) return `in ${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) return mins > 0 ? `in ${hours}h ${mins}m` : `in ${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `in ${days}d ${remHours}h` : `in ${days}d`;
}
