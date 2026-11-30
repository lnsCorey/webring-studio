import { describe, it, expect } from 'vitest';
import {
  DEFAULT_FEED_RANKING,
  formatScoreTooltip,
  isCloseFriendRelationship,
  normalizeFeedRankingConfig,
  rankFeedEntries,
  type FeedRankingContext,
  type RankableFeedEntry,
} from '../src/studio/feedRanking';

const NOW = Date.parse('2026-11-29T18:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

function makeEntry(overrides: Partial<RankableFeedEntry>): RankableFeedEntry {
  return {
    id: overrides.id || 'e1',
    canonicalUrl: overrides.canonicalUrl || 'https://a.example/items#1',
    friendSiteUrl: overrides.friendSiteUrl || 'https://a.example',
    entryType: overrides.entryType || 'post',
    title: overrides.title || 'Post',
    commentary: overrides.commentary || '',
    tags: overrides.tags || [],
    createdAt: overrides.createdAt || hoursAgo(1),
    isMine: overrides.isMine,
  };
}

describe('Phase B: Client-Side Local Feed Ranking', () => {
  it('preserves strict newest-first order in chronological mode', () => {
    const older = makeEntry({ id: 'old', canonicalUrl: 'https://a.example/#old', createdAt: hoursAgo(10) });
    const newer = makeEntry({ id: 'new', canonicalUrl: 'https://b.example/#new', createdAt: hoursAgo(1) });
    const ctx: FeedRankingContext = {
      closeFriendUrls: new Set(['https://a.example']),
      userInterests: new Set(),
      commentCounts: new Map([['https://a.example/#old', 50]]),
      endorsementCounts: new Map(),
    };
    const res = rankFeedEntries([older, newer], ctx, { ...DEFAULT_FEED_RANKING, mode: 'chronological' }, NOW);
    expect(res.map((r) => r.entry.id)).toEqual(['new', 'old']);
  });

  it('lifts close friends, active discussions, and interest matches in ranked mode while decaying with gravity', () => {
    const quietNew = makeEntry({
      id: 'quiet-new',
      canonicalUrl: 'https://b.example/#1',
      friendSiteUrl: 'https://b.example',
      title: 'Random note',
      createdAt: hoursAgo(1),
    });
    const activeCloseFriend = makeEntry({
      id: 'close-active',
      canonicalUrl: 'https://alice.example/#1',
      friendSiteUrl: 'https://alice.example/',
      title: 'Synthwave patch notes',
      tags: ['synthwave'],
      createdAt: hoursAgo(3),
    });
    const ctx: FeedRankingContext = {
      closeFriendUrls: new Set(['https://alice.example']),
      userInterests: new Set(['synthwave']),
      commentCounts: new Map([['https://alice.example/#1', 4]]),
      endorsementCounts: new Map([['https://alice.example/#1', 2]]),
    };

    // With balanced gravity (1.5), activeCloseFriend outranks quietNew
    const ranked = rankFeedEntries(
      [quietNew, activeCloseFriend],
      ctx,
      { ...DEFAULT_FEED_RANKING, mode: 'ranked' },
      NOW
    );
    expect(ranked[0].entry.id).toBe('close-active');
    expect(ranked[0].breakdown.isCloseFriend).toBe(true);
    expect(ranked[0].breakdown.matchedInterests).toEqual(['synthwave']);
    expect(formatScoreTooltip(ranked[0].breakdown, 1.5)).toContain('Close friend: +3.0');
    expect(formatScoreTooltip(ranked[0].breakdown, 1.5)).toContain('Comments (4): +8.0');

    // Very old post still decays below a fresh post when gravity is high
    const ancient = makeEntry({
      id: 'ancient',
      canonicalUrl: 'https://alice.example/#old',
      friendSiteUrl: 'https://alice.example',
      createdAt: hoursAgo(240),
    });
    const freshCheck = rankFeedEntries(
      [ancient, quietNew],
      ctx,
      { ...DEFAULT_FEED_RANKING, mode: 'ranked', gravity: 2.5 },
      NOW
    );
    expect(freshCheck[0].entry.id).toBe('quiet-new');
  });

  it('detects close-friend relationship labels and clamps persisted config safely', () => {
    expect(isCloseFriendRelationship('close-friend')).toBe(true);
    expect(isCloseFriendRelationship('Family / Close')).toBe(true);
    expect(isCloseFriendRelationship('acquaintance')).toBe(false);

    const norm = normalizeFeedRankingConfig({ mode: 'ranked', gravity: 99, commentWeight: -5 });
    expect(norm.mode).toBe('ranked');
    expect(norm.gravity).toBe(3.0);
    expect(norm.commentWeight).toBe(0);
  });
});
