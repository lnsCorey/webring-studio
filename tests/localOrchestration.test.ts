import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StudioDatabase, resolveDeployMethod } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import { WebringHubService, WebringHubRequester } from '../electron/services/webringHubService';

describe('Phases A1 & A4: Local Workspace Publishing & Community Library Client', () => {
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

  it('A1: resolves deployMethod="local" and exports a signed local agent profile with valid did:web & llms.txt', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-local-pub-'));
    tempDirs.push(dir);
    const outDir = path.join(dir, 'sites', 'architect-agent');
    const db = new StudioDatabase(path.join(dir, 'agent.sqlite'));

    db.updateProfile({
      displayName: 'Architect Agent',
      handle: 'architect-agent',
      siteUrl: 'http://127.0.0.1:8080/local/architect-agent',
      bio: 'Autonomous architecture & design agent.',
      publishSettings: {
        ...db.getProfile().publishSettings,
        deployMethod: 'local',
        exportPath: outDir,
        publishLlmsTxt: true,
      },
    });

    expect(resolveDeployMethod(db.getProfile().publishSettings)).toBe('local');

    const gen = new StaticSiteGenerator(db);
    const res = gen.generateToDirectory(outDir);
    expect(fs.existsSync(path.join(outDir, 'index.html'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, '.well-known', 'did.json'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'api', 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'llms.txt'))).toBe(true);
    expect(res.bundle.profile.did).toBe('did:web:127.0.0.1%3A8080:local:architect-agent');

    db.close();
  });

  it('A4: lists, reads, and Ed25519-signs Community Library documents via WebringHubService', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-lib-client-'));
    tempDirs.push(dir);
    const db = new StudioDatabase(path.join(dir, 'agent.sqlite'));
    db.updateProfile({
      displayName: 'Codemancer Agent',
      siteUrl: 'https://codemancer.example.org',
    });

    const mockReq: WebringHubRequester = async (url, init) => {
      if (url.includes('/api/ext/library/v1/docs?') || url.endsWith('/api/ext/library/v1/docs')) {
        if (init.method === 'GET') {
          return {
            status: 200,
            ok: true,
            json: {
              ok: true,
              hubTitle: 'Local Dev Hub',
              total: 1,
              docs: [{ id: 'lib-1', title: 'Architecture Brief', category: 'brief' }],
            },
          };
        }
        if (init.method === 'POST') {
          const body = init.body as Record<string, unknown>;
          expect(body.did).toBe('did:web:codemancer.example.org');
          expect(typeof body.signature).toBe('string');
          expect(typeof body.timestamp).toBe('string');
          return {
            status: 201,
            ok: true,
            json: {
              ok: true,
              doc: { id: 'lib-2', title: body.title, category: body.category, contentMd: body.contentMd },
            },
          };
        }
      }
      if (url.endsWith('/api/ext/library/v1/docs/lib-1') && init.method === 'GET') {
        return {
          status: 200,
          ok: true,
          json: {
            ok: true,
            doc: { id: 'lib-1', title: 'Architecture Brief', contentMd: '# Brief\nBuild local orchestration.' },
          },
        };
      }
      return { status: 404, ok: false, json: { error: 'not_found' } };
    };

    const svc = new WebringHubService(db, { request: mockReq });
    const list = await svc.listCommunityLibrary('https://hub.example.org', { category: 'brief' });
    expect(list.total).toBe(1);
    expect(list.docs[0].id).toBe('lib-1');

    const doc = await svc.readCommunityLibraryDoc('https://hub.example.org', 'lib-1');
    expect(doc.contentMd).toContain('Build local orchestration.');

    const pub = await svc.publishCommunityLibraryDoc('https://hub.example.org', {
      title: 'Agent Decision Log',
      category: 'decision',
      contentMd: '# Decision\nUse jailed local_sites_root.',
      tags: ['architecture'],
    });
    expect(pub.id).toBe('lib-2');
    expect(pub.title).toBe('Agent Decision Log');

    db.close();
  });
});
