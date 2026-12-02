import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StudioDatabase } from '../electron/db/database';
import { MediaLibrary } from '../electron/services/mediaLibrary';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import { SitePublisher, buildBlankTombstoneFiles } from '../electron/services/publisher';
import {
  executePersonaCleanup,
  inspectPersonaCleanupTargets,
} from '../electron/services/personaCleanup';

function makeTempStudio() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-persona-del-'));
  const dbPath = path.join(dir, 'persona.sqlite');
  const mediaDir = path.join(dir, 'media');
  const db = new StudioDatabase(dbPath);
  const media = new MediaLibrary(mediaDir);
  const generator = new StaticSiteGenerator(db, media);
  const publisher = new SitePublisher(generator);
  return { dir, db, media, generator, publisher };
}

describe('Persona Remote Host Deletion & Cleanup', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      const d = tempDirs.pop()!;
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        // Ignore transient Windows SQLite file lock on teardown
      }
    }
  });

  it('inspects all configured remote and local cleanup targets', () => {
    const { dir, db, publisher } = makeTempStudio();
    tempDirs.push(dir);
    const exportDir = path.join(dir, 'export');
    fs.mkdirSync(exportDir, { recursive: true });
    fs.writeFileSync(path.join(exportDir, '.webring-studio-export'), 'ok');

    db.updateProfile({
      displayName: 'Nova',
      siteUrl: 'https://hub.example.com/nova',
      publishSettings: {
        ...db.getProfile().publishSettings,
        relayUrl: 'https://hub.example.com',
        relayHandle: 'nova',
        githubOwner: 'novadev',
        githubRepo: 'novadev.github.io',
        githubBranch: 'main',
        githubToken: 'ghp_testtoken123',
        protocol: 'sftp',
        host: 'sftp.example.com',
        port: 22,
        username: 'nova',
        remotePath: '/public_html',
        exportPath: exportDir,
      },
    }, { allowPlaintext: true });
    db.saveActivityPubFederationSettings({
      enabled: true,
      handle: 'nova',
      mailboxHubUrl: 'https://hub.example.com',
    });

    const targets = inspectPersonaCleanupTargets({
      persona: { id: 'p-nova' },
      db,
      sitePublisher: publisher,
      webringHubService: { unlistSite: vi.fn() },
    });

    expect(targets.isPrimary).toBe(false);
    expect(targets.relay?.siteUrl).toBe('https://hub.example.com/nova');
    expect(targets.github?.owner).toBe('novadev');
    expect(targets.github?.hasToken).toBe(true);
    expect(targets.remoteHost?.host).toBe('sftp.example.com');
    expect(targets.localFolder?.hasMarker).toBe(true);
    expect(targets.apMailbox?.handle).toBe('nova');

    db.close();
  });

  it('releases Community Relay via signed POST v1/release and falls back to tombstones on older Hubs (404)', async () => {
    const { dir, db, publisher } = makeTempStudio();
    tempDirs.push(dir);
    const ps = {
      ...db.getProfile().publishSettings,
      relayUrl: 'https://hub.example.com',
      relayHandle: 'nova',
    };
    db.setPublishLedgerEntry('relay:https://hub.example.com|nova', 'index.html', 'abc');
    db.setPublishLedgerEntry('relay:https://hub.example.com|nova', 'api/extra.json', 'def');

    // 1. Modern Hub with v1/release
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, released: true, handle: 'nova' }), { status: 200 })
    );
    const res1 = await publisher.unpublishRelay(ps);
    expect(res1.success).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://hub.example.com/api/ext/relay/v1/release',
      expect.objectContaining({ method: 'POST' })
    );
    expect(db.getPublishLedger('relay:https://hub.example.com|nova').size).toBe(0);

    // 2. Older Hub returning 404 on v1/release -> falls back to v1/files tombstones + deletePaths
    db.setPublishLedgerEntry('relay:https://hub.example.com|nova', 'api/extra.json', 'def');
    const urls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      urls.push(url);
      if (url.endsWith('/v1/release')) {
        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
      }
      return new Response(JSON.stringify({ ok: true, uploaded: 7, deleted: 1 }), { status: 200 });
    });

    const res2 = await publisher.unpublishRelay(ps);
    expect(res2.success).toBe(true);
    expect(urls).toEqual([
      'https://hub.example.com/api/ext/relay/v1/release',
      'https://hub.example.com/api/ext/relay/v1/files',
    ]);
    expect(buildBlankTombstoneFiles().length).toBeGreaterThanOrEqual(7);
    db.close();
  });

  it('falls back to disabling GitHub Pages & wiping branch files when repo delete returns 403', async () => {
    const { dir, db, publisher } = makeTempStudio();
    tempDirs.push(dir);
    const ps = {
      ...db.getProfile().publishSettings,
      githubOwner: 'novadev',
      githubRepo: 'novadev.github.io',
      githubBranch: 'main',
      githubToken: 'ghp_testtoken123',
    };
    db.setPublishLedgerEntry('github://novadev/novadev.github.io@main', 'index.html', '111');

    const calls: Array<{ method: string; url: string }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method || 'GET').toUpperCase();
      calls.push({ method, url });

      if (method === 'DELETE' && url.endsWith('/repos/novadev/novadev.github.io')) {
        return new Response(JSON.stringify({ message: 'Must have admin rights to Repository.' }), { status: 403 });
      }
      if (method === 'DELETE' && url.endsWith('/pages')) {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/git/ref/heads/main')) {
        return new Response(JSON.stringify({ object: { sha: 'commit-1' } }), { status: 200 });
      }
      if (url.endsWith('/git/commits/commit-1')) {
        return new Response(JSON.stringify({ tree: { sha: 'tree-1' } }), { status: 200 });
      }
      if (url.includes('/git/trees/tree-1?recursive=1')) {
        return new Response(
          JSON.stringify({
            tree: [
              { path: 'index.html', type: 'blob', sha: 'b1' },
              { path: 'api/profile.json', type: 'blob', sha: 'b2' },
              { path: 'README.md', type: 'blob', sha: 'b3' },
            ],
          }),
          { status: 200 }
        );
      }
      if (method === 'POST' && url.endsWith('/git/trees')) {
        const body = JSON.parse(String(init?.body || '{}')) as { tree: Array<{ path: string; sha: string | null }> };
        // Ensures unrelated README.md is never deleted
        expect(body.tree.some((e) => e.path === 'README.md')).toBe(false);
        expect(body.tree.some((e) => e.path === 'index.html' && e.sha === null)).toBe(true);
        return new Response(JSON.stringify({ sha: 'tree-2' }), { status: 201 });
      }
      if (method === 'POST' && url.endsWith('/git/commits')) {
        return new Response(JSON.stringify({ sha: 'commit-2' }), { status: 201 });
      }
      if (method === 'PATCH' && url.includes('/git/refs/heads/main')) {
        return new Response(JSON.stringify({ ref: 'refs/heads/main' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });

    const res = await publisher.unpublishGitHubPages(ps, { mode: 'delete-repo' });
    expect(res.success).toBe(true);
    expect(res.message).toContain('fell back to disabling Pages and removing Studio files');
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/pages'))).toBe(true);
    db.close();
  });

  it('safely cleans a marked local export folder and refuses unmarked folders', () => {
    const { dir, db, publisher } = makeTempStudio();
    tempDirs.push(dir);

    const unmarked = path.join(dir, 'random-user-dir');
    fs.mkdirSync(unmarked, { recursive: true });
    fs.writeFileSync(path.join(unmarked, 'index.html'), 'keep me');
    const refused = publisher.unpublishLocalFolder(unmarked);
    expect(refused.success).toBe(false);
    expect(fs.existsSync(path.join(unmarked, 'index.html'))).toBe(true);

    const marked = path.join(dir, 'studio-export');
    fs.mkdirSync(marked, { recursive: true });
    fs.writeFileSync(path.join(marked, '.webring-studio-export'), 'marker');
    fs.writeFileSync(path.join(marked, 'index.html'), 'studio');
    db.setPublishLedgerEntry(`local://${path.resolve(marked)}`, 'index.html', 'hash1');
    const cleaned = publisher.unpublishLocalFolder(marked);
    expect(cleaned.success).toBe(true);
    expect(cleaned.removedFiles).toBe(1);
    expect(fs.existsSync(path.join(marked, 'index.html'))).toBe(false);
    db.close();
  });

  it('reports remote cleanup failure without losing partial results', async () => {
    const { dir, db, publisher } = makeTempStudio();
    tempDirs.push(dir);
    db.updateProfile({
      publishSettings: {
        ...db.getProfile().publishSettings,
        relayUrl: 'https://hub.example.com',
        relayHandle: 'nova',
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Hub temporarily down' }), { status: 503 })
    );

    const outcome = await executePersonaCleanup(
      {
        persona: { id: 'p-nova' },
        db,
        sitePublisher: publisher,
        webringHubService: { unlistSite: vi.fn() },
      },
      { unregisterMailbox: vi.fn().mockResolvedValue({ ok: true }) },
      { deleteRelay: true }
    );
    expect(outcome.allSucceeded).toBe(false);
    expect(outcome.results).toHaveLength(1);
    expect(outcome.results[0].ok).toBe(false);
    db.close();
  });
});
