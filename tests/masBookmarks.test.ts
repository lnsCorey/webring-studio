import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MasBookmarkManager } from '../electron/services/masBookmarks';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-mas-bookmarks-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('MasBookmarkManager (macOS App Sandbox security-scoped bookmarks)', () => {
  it('records, persists, restores across restarts, and releases bookmarks on stopAll', () => {
    const userData = makeTempDir();
    const stopA = vi.fn();
    const startA = vi.fn(() => stopA);

    const mgr1 = new MasBookmarkManager(userData, { startAccessingSecurityScopedResource: startA });
    const exportDir = path.join(userData, 'export');

    expect(mgr1.record(exportDir, ['opaque-bookmark-token-1'])).toBe(true);
    expect(startA).toHaveBeenCalledTimes(1);
    expect(startA).toHaveBeenCalledWith('opaque-bookmark-token-1');

    // Calling startAccessing again for the same path is idempotent
    expect(mgr1.startAccessing(exportDir)).toBe(true);
    expect(startA).toHaveBeenCalledTimes(1);

    mgr1.stopAll();
    expect(stopA).toHaveBeenCalledTimes(1);

    // Simulate app restart: new manager loads persisted bookmarks and restores access
    const stopB = vi.fn();
    const startB = vi.fn(() => stopB);
    const mgr2 = new MasBookmarkManager(userData, { startAccessingSecurityScopedResource: startB });
    expect(mgr2.listPaths()).toEqual([path.resolve(exportDir)]);
    expect(mgr2.restoreAll()).toEqual({ restored: 1, failed: 0 });
    expect(startB).toHaveBeenCalledWith('opaque-bookmark-token-1');

    mgr2.stopAll();
    expect(stopB).toHaveBeenCalledTimes(1);
  });

  it('is a safe no-op on non-macOS / unsandboxed runtimes without bookmark APIs', () => {
    const userData = makeTempDir();
    const mgr = new MasBookmarkManager(userData, {});
    expect(mgr.record('/tmp/export', undefined)).toBe(false);
    expect(mgr.record('/tmp/export', ['token'])).toBe(true);
    expect(mgr.restoreAll()).toEqual({ restored: 0, failed: 1 });
    expect(() => mgr.stopAll()).not.toThrow();
  });

  it('handles stale/throwing bookmarks gracefully without crashing startup', () => {
    const userData = makeTempDir();
    const startOk = vi.fn(() => () => {});
    const mgr1 = new MasBookmarkManager(userData, { startAccessingSecurityScopedResource: startOk });
    mgr1.record(path.join(userData, 'stale'), ['bad-token']);

    const throwing = vi.fn(() => {
      throw new Error('stale bookmark');
    });
    const mgr2 = new MasBookmarkManager(userData, { startAccessingSecurityScopedResource: throwing });
    expect(mgr2.restoreAll()).toEqual({ restored: 0, failed: 1 });
  });
});
