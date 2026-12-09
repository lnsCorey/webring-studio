import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StudioDatabase } from '../electron/db/database';
import { matchesFeedSearch } from '../src/studio/studioFilters';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-feed-viewed-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Neighborhood Feed viewed state persistence', () => {
  it('persists viewed canonicalUrls across DB restarts, supports unchecking, and stays local-only', () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'studio.sqlite');
    const urlA = 'https://alice.example/api/items.json#item-aaa11111';
    const urlB = 'https://bob.example/api/items.json#item-bbb22222';

    const db1 = new StudioDatabase(dbPath);
    try {
      expect(db1.getViewedFeedUrls()).toEqual([]);
      expect(db1.setFeedItemViewed(urlA, true)).toEqual({ canonicalUrl: urlA, viewed: true });
      expect(db1.setFeedItemViewed(urlB, true)).toEqual({ canonicalUrl: urlB, viewed: true });
      expect(db1.getViewedFeedUrls()).toContain(urlA);
      expect(db1.getViewedFeedUrls()).toContain(urlB);

      // Uncheck urlA
      expect(db1.setFeedItemViewed(urlA, false)).toEqual({ canonicalUrl: urlA, viewed: false });
      expect(db1.getViewedFeedUrls()).toEqual([urlB]);

      // Strictly local: never emitted in published site bundle
      const bundle = db1.buildSignedSiteBundle({ publish: true });
      expect(JSON.stringify(bundle)).not.toContain(urlB);
    } finally {
      db1.close();
    }

    // Reopen DB to verify persistence across restarts
    const db2 = new StudioDatabase(dbPath);
    try {
      expect(db2.getViewedFeedUrls()).toEqual([urlB]);
    } finally {
      db2.close();
    }
  });

  it('matches Neighborhood Feed posts by body text, title, author, tags, and threaded replies', () => {
    const post = {
      title: 'Weekend Synth Notes',
      commentary: 'Patched a warm analog bassline through a tape delay.',
      friendName: 'Designer Dave',
      friendSiteUrl: 'https://lnscorey.github.io/webring-ux',
      tags: ['music', 'hardware'],
    };
    const replies = [{ friendName: 'Marty the QE', commentary: 'Sounds awesome on studio monitors!' }];

    expect(matchesFeedSearch(post, '')).toBe(true);
    expect(matchesFeedSearch(post, 'tape delay')).toBe(true);
    expect(matchesFeedSearch(post, 'ANALOG hardware')).toBe(true);
    expect(matchesFeedSearch(post, 'studio monitors', replies)).toBe(true);
    expect(matchesFeedSearch(post, 'nonexistent-keyword', replies)).toBe(false);
  });
});
