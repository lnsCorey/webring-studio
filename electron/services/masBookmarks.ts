import fs from 'node:fs';
import path from 'node:path';

export interface BookmarkAppBridge {
  // Electron's type definition declares the return type as `Function`
  startAccessingSecurityScopedResource?: (bookmarkData: string) => Function;
}

interface BookmarkStoreFile {
  version: 1;
  bookmarks: Record<string, string>;
}

/**
 * Persists and restores macOS App Sandbox Security-Scoped Bookmarks for user-chosen
 * folders/files (Export Folder, Backup Folder, SFTP Private Key) so scheduled jobs
 * keep read/write access across app restarts in Mac App Store (MAS) builds.
 *
 * Safe no-op on non-macOS or unsandboxed builds where `startAccessingSecurityScopedResource`
 * is unavailable or `dialog.showOpenDialog` does not return `bookmarks`.
 */
export class MasBookmarkManager {
  private readonly storePath: string;
  private readonly bridge: BookmarkAppBridge;
  private bookmarks: Record<string, string> = {};
  private activeDisposers = new Map<string, () => void>();

  constructor(userDataDir: string, bridge: BookmarkAppBridge) {
    this.storePath = path.join(userDataDir, 'mas-bookmarks.json');
    this.bridge = bridge;
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as Partial<BookmarkStoreFile>;
      if (parsed && typeof parsed.bookmarks === 'object' && parsed.bookmarks !== null) {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed.bookmarks)) {
          if (typeof k === 'string' && typeof v === 'string' && v.length > 0) {
            clean[k] = v;
          }
        }
        this.bookmarks = clean;
      }
    } catch {
      this.bookmarks = {};
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const payload: BookmarkStoreFile = { version: 1, bookmarks: this.bookmarks };
      fs.writeFileSync(this.storePath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // Non-fatal: bookmark persistence is best-effort
    }
  }

  /** Save a security-scoped bookmark returned by `dialog.showOpenDialog({ securityScopedBookmarks: true })`. */
  record(targetPath: string, dialogBookmarks?: string[]): boolean {
    const token = dialogBookmarks?.[0];
    if (!targetPath || !token) return false;
    const normalized = path.resolve(targetPath);
    // Release any previous handle for this path before replacing it
    this.stopAccessing(normalized);
    this.bookmarks[normalized] = token;
    this.save();
    this.startAccessing(normalized);
    return true;
  }

  /** Activate security-scoped access for a previously recorded path (idempotent). */
  startAccessing(targetPath: string): boolean {
    if (!targetPath || typeof this.bridge.startAccessingSecurityScopedResource !== 'function') return false;
    const normalized = path.resolve(targetPath);
    if (this.activeDisposers.has(normalized)) return true;
    const token = this.bookmarks[normalized];
    if (!token) return false;
    try {
      const stop = this.bridge.startAccessingSecurityScopedResource(token);
      if (typeof stop === 'function') {
        this.activeDisposers.set(normalized, () => stop());
      }
      return true;
    } catch {
      // Bookmark may be stale (file moved/deleted); drop active state without crashing startup
      return false;
    }
  }

  /** Re-activate all persisted bookmarks at app startup so scheduled exports/backups work. */
  restoreAll(): { restored: number; failed: number } {
    let restored = 0;
    let failed = 0;
    for (const targetPath of Object.keys(this.bookmarks)) {
      if (this.startAccessing(targetPath)) restored += 1;
      else failed += 1;
    }
    return { restored, failed };
  }

  /** Release security-scoped access for a single path. */
  stopAccessing(targetPath: string): void {
    const normalized = path.resolve(targetPath);
    const stop = this.activeDisposers.get(normalized);
    if (stop) {
      this.activeDisposers.delete(normalized);
      try {
        stop();
      } catch {
        // ignore release error
      }
    }
  }

  /** Release all active security-scoped resources (call on `before-quit` / `will-quit`). */
  stopAll(): void {
    for (const [, stop] of this.activeDisposers) {
      try {
        stop();
      } catch {
        // ignore release error
      }
    }
    this.activeDisposers.clear();
  }

  listPaths(): string[] {
    return Object.keys(this.bookmarks);
  }
}
