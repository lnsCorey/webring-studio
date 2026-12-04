import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StudioDatabase } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';

describe('Conceptual Leap (Phases L2–L4): Agentic Memory Engine & Opt-In /llms.txt', () => {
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

  it('L2: supports private memory_notes CRUD, pinning, promote-to-post, unified searchMemory & recallMemoryContext with provenance', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-memory-'));
    tempDirs.push(dir);
    const db = new StudioDatabase(path.join(dir, 'persona.sqlite'));
    db.updateProfile({
      displayName: 'Corey',
      handle: 'corey',
      siteUrl: 'https://corey.example.org',
      bio: 'Building sovereign web tools.',
    });

    // Own public post
    db.createItem({
      type: 'post',
      title: 'Why Local-First Memory Matters',
      commentary: 'Platforms vanish, but signed static JSON artifacts endure.',
      tags: ['local-first', 'memory'],
    });

    // Private memory note (human) + agent memory note
    const humanNote = db.createMemoryNote({
      title: 'Private Architecture Decision',
      content: 'Never publish private memory_notes to /api/items.json or /llms.txt.',
      tags: ['architecture', 'memory'],
      pinned: true,
      authorKind: 'human',
    });
    const agentNote = db.createMemoryNote({
      title: 'Agent Synthesis: Community Relay',
      content: 'Relay mirroring uses pinned Ed25519 keys for peer failover.',
      tags: ['relay', 'memory'],
      authorKind: 'agent',
    });

    expect(db.listMemoryNotes()).toHaveLength(2);
    expect(db.listMemoryNotes({ pinnedOnly: true })[0].id).toBe(humanNote.id);
    expect(db.listMemoryNotes({ authorKind: 'agent' })[0].id).toBe(agentNote.id);

    // Add a Circle friend
    const alice = db.addOrUpdateFriend({
      siteUrl: 'https://alice.example.org',
      displayName: 'Alice Knowledge',
      bio: 'Curates indie web memory gardens',
      visibility: 'private',
    });
    db.setFriendInCircle(alice.id, true);

    // Unified search across all corpora
    const hits = db.searchMemory({ query: 'memory' });
    expect(hits.length).toBeGreaterThanOrEqual(4);
    expect(hits.some((h) => h.provenance === 'own')).toBe(true);
    expect(hits.some((h) => h.provenance === 'private-note')).toBe(true);
    expect(hits.some((h) => h.provenance === 'relationship')).toBe(true);

    // Context pack recall
    const pack = db.recallMemoryContext({ topic: 'memory', maxItems: 10 });
    expect(pack.identity.displayName).toBe('Corey');
    expect(pack.stats.totalMatches).toBeGreaterThanOrEqual(3);

    // Stats
    const stats = db.getMemoryStats();
    expect(stats.ownPosts).toBe(1);
    expect(stats.privateNotes).toBe(2);
    expect(stats.circleFriends).toBe(1);
    expect(stats.topTags.some((t) => t.tag === 'memory')).toBe(true);

    // Promote private note to a public Wall Post
    const promoted = db.promoteMemoryNoteToPost(agentNote.id);
    expect(promoted.type).toBe('post');
    expect(promoted.title).toBe('Agent Synthesis: Community Relay');
    expect(db.getItems().length).toBe(2);

    // Delete note
    expect(db.deleteMemoryNote(humanNote.id)).toBe(true);
    expect(db.listMemoryNotes()).toHaveLength(1);

    db.close();
  });

  it('L4: emits opt-in static /llms.txt with public knowledge ONLY and NEVER leaks private memory notes or private friends', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-llms-'));
    tempDirs.push(dir);
    const outDir = path.join(dir, 'site-out');
    const db = new StudioDatabase(path.join(dir, 'persona.sqlite'));

    db.updateProfile({
      displayName: 'Codemancer',
      handle: 'codemancer',
      tagline: 'Conjurer of Static Realms',
      siteUrl: 'https://codemancer.example.org',
      bio: 'Building durable human + AI memory artifacts.',
      interests: ['indieweb', 'memory'],
    });

    db.createItem({
      type: 'post',
      title: 'Public Grimoire Entry',
      commentary: 'Visible to humans and visiting AI agents.',
      tags: ['indieweb'],
    });

    // Secret private memory note & secret private friend — MUST NEVER APPEAR in llms.txt
    db.createMemoryNote({
      title: 'TOP_SECRET_PRIVATE_NOTE_XYZ',
      content: 'SECRET_PASSCODE_99999 must never leak.',
      tags: ['secret'],
    });
    db.addOrUpdateFriend({
      siteUrl: 'https://secret-friend.example.org',
      displayName: 'SECRET_FRIEND_DO_NOT_PUBLISH',
      visibility: 'private',
    });

    const gen = new StaticSiteGenerator(db);

    // Off by default: llms.txt is NOT emitted
    gen.generateToDirectory(outDir);
    expect(fs.existsSync(path.join(outDir, 'llms.txt'))).toBe(false);

    // Opt in: llms.txt IS emitted with public info only
    db.updateProfile({
      publishSettings: { ...db.getProfile().publishSettings, publishLlmsTxt: true },
    });
    const fpOn = gen.contentFingerprint();
    gen.generateToDirectory(outDir);
    const llmsPath = path.join(outDir, 'llms.txt');
    expect(fs.existsSync(llmsPath)).toBe(true);
    const llms = fs.readFileSync(llmsPath, 'utf8');

    expect(llms).toContain('# Codemancer');
    expect(llms).toContain('did:web:codemancer.example.org');
    expect(llms).toContain('Public Grimoire Entry');
    expect(llms).toContain('/api/manifest.json');
    expect(llms).not.toContain('TOP_SECRET_PRIVATE_NOTE_XYZ');
    expect(llms).not.toContain('SECRET_PASSCODE_99999');
    expect(llms).not.toContain('SECRET_FRIEND_DO_NOT_PUBLISH');

    // Turning off removes stale llms.txt and changes contentFingerprint
    db.updateProfile({
      publishSettings: { ...db.getProfile().publishSettings, publishLlmsTxt: false },
    });
    expect(gen.contentFingerprint()).not.toBe(fpOn);
    gen.generateToDirectory(outDir);
    expect(fs.existsSync(llmsPath)).toBe(false);

    db.close();
  });
});
