import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StudioDatabase } from '../electron/db/database';

describe('Phase C3: Your Circle (Inner Circle Friend Directory)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const d = tempDirs.pop()!;
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        // Ignore Windows SQLite teardown lock
      }
    }
  });

  it('defaults new friends to inCircle=false and toggles Your Circle membership persistently', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-circle-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'persona.sqlite');
    const db = new StudioDatabase(dbPath);

    const alice = db.addOrUpdateFriend({
      siteUrl: 'https://alice.example.com',
      displayName: 'Alice',
      visibility: 'private',
    });
    const bob = db.addOrUpdateFriend({
      siteUrl: 'https://bob.example.com',
      displayName: 'Bob',
      visibility: 'public',
    });

    expect(alice.inCircle).toBe(false);
    expect(bob.inCircle).toBe(false);

    const updatedAlice = db.setFriendInCircle(alice.id, true);
    expect(updatedAlice?.inCircle).toBe(true);

    // Re-open database to confirm persistence across restarts
    db.close();
    const db2 = new StudioDatabase(dbPath);
    const friends = db2.getFriends();
    expect(friends.find((f) => f.id === alice.id)?.inCircle).toBe(true);
    expect(friends.find((f) => f.id === bob.id)?.inCircle).toBe(false);

    const removedAlice = db2.setFriendInCircle(alice.id, false);
    expect(removedAlice?.inCircle).toBe(false);
    db2.close();
  });
});
