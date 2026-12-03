import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StudioDatabase } from '../electron/db/database';
import { WebringHubService, WebringHubRequester } from '../electron/services/webringHubService';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';

describe('Phase C4: Communities, Member Sessions & Script-Free Community Bar', () => {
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

  function createPublishedPersona(): { db: StudioDatabase; dir: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-comm-'));
    tempDirs.push(dir);
    const db = new StudioDatabase(path.join(dir, 'persona.sqlite'));
    db.updateProfile({
      displayName: 'Alice Indie',
      handle: 'alice',
      siteUrl: 'https://alice.example.org',
    });
    const bundle = db.buildSignedSiteBundle({ publish: true });
    const gen = new StaticSiteGenerator(db);
    gen.recordPublished(bundle);
    return { db, dir };
  }

  it('supports community lookup, join (approval & open), visibility update, member session caching, navigation, directory & leave', async () => {
    const { db } = createPublishedPersona();
    const calls: Array<{ url: string; method: string; headers?: Record<string, string>; body?: unknown }> = [];
    let sessionCounter = 0;
    let expireNextSession = false;

    const mockRequester: WebringHubRequester = async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body });

      if (url.endsWith('/api/nonce') && init.method === 'GET') {
        return {
          status: 200,
          ok: true,
          json: { nonce: `nonce-${calls.length}` },
        };
      }

      if (url.endsWith('/api/info')) {
        return {
          status: 200,
          ok: true,
          json: {
            service: 'webring-hub',
            title: 'Indie Makers Hub',
            description: 'Small web makers & artists',
            bannerUrl: 'https://hub.example.org/banner.jpg',
            memberCount: 12,
            hubCount: 2,
            joinPolicy: 'open',
            publicDirectory: false,
            publicSearch: false,
            extensions: [
              { id: 'webring', version: '1.0.0', apiVersion: 1 },
              { id: 'webhook-sync', version: '1.0.0', apiVersion: 1 },
            ],
          },
        };
      }

      if (url.endsWith('/api/members/join') && init.method === 'POST') {
        const payload = init.body as Record<string, unknown>;
        expect(payload.action).toBe('join');
        expect(typeof payload.signature).toBe('string');
        expect(payload.did).toBe('did:web:alice.example.org');
        return {
          status: 200,
          ok: true,
          json: {
            ok: true,
            status: 'active',
            visibility: payload.visibility,
            webringOptIn: Boolean(payload.webringOptIn),
            joinedAt: '2026-12-02T15:00:00Z',
          },
        };
      }

      if (url.endsWith('/api/members/session') && init.method === 'POST') {
        const payload = init.body as Record<string, unknown>;
        expect(payload.action).toBe('session');
        expect(typeof payload.signature).toBe('string');
        sessionCounter += 1;
        return {
          status: 200,
          ok: true,
          json: {
            token: `sess-token-${sessionCounter}`,
            expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          },
        };
      }

      if (url.includes('/api/members/ring/next')) {
        if (expireNextSession) {
          expireNextSession = false;
          return { status: 401, ok: false, json: { error: 'session_expired' } };
        }
        expect(init.headers?.Authorization).toMatch(/^Bearer sess-token-/);
        return {
          status: 200,
          ok: true,
          json: {
            member: {
              did: 'did:web:bob.example.org',
              siteUrl: 'https://bob.example.org',
              entryType: 'member',
              handle: 'bob',
              displayName: 'Bob Builder',
              tagline: 'Making things',
              bio: '',
              location: '',
              avatarUrl: '',
              bannerUrl: '',
              interests: ['woodworking'],
              visibility: 'members',
              webringOptIn: true,
              joinedAt: '2026-11-01T00:00:00Z',
            },
            position: 2,
            total: 12,
          },
        };
      }

      if (url.endsWith('/api/members') || url.includes('/api/members?')) {
        expect(init.headers?.Authorization).toMatch(/^Bearer sess-token-/);
        return {
          status: 200,
          ok: true,
          json: {
            total: 2,
            members: [
              {
                did: 'did:web:bob.example.org',
                siteUrl: 'https://bob.example.org',
                entryType: 'member',
                handle: 'bob',
                displayName: 'Bob Builder',
                tagline: '',
                bio: '',
                location: '',
                avatarUrl: '',
                bannerUrl: '',
                interests: [],
                visibility: 'members',
                webringOptIn: true,
                joinedAt: '2026-11-01T00:00:00Z',
              },
              {
                did: 'did:web:sister.example.org',
                siteUrl: 'https://sister.example.org',
                entryType: 'hub',
                handle: '',
                displayName: 'Sister Hub',
                tagline: 'Partner community',
                bio: '',
                location: '',
                avatarUrl: '',
                bannerUrl: '',
                interests: [],
                visibility: 'public',
                webringOptIn: false,
                joinedAt: '2026-11-15T00:00:00Z',
              },
            ],
          },
        };
      }

      if (url.endsWith('/visibility') && init.method === 'POST') {
        const payload = init.body as Record<string, unknown>;
        expect(payload.action).toBe('set-visibility');
        return {
          status: 200,
          ok: true,
          json: {
            ok: true,
            visibility: payload.visibility,
            webringOptIn: Boolean(payload.webringOptIn),
          },
        };
      }

      if (url.endsWith('/leave') && init.method === 'POST') {
        const payload = init.body as Record<string, unknown>;
        expect(payload.action).toBe('leave');
        return { status: 200, ok: true, json: { ok: true, removed: true } };
      }

      return { status: 404, ok: false, json: { error: 'not_found' } };
    };

    const service = new WebringHubService(db, { request: mockRequester });

    // 1. Lookup
    const info = await service.lookupCommunity('https://hub.example.org');
    expect(info.title).toBe('Indie Makers Hub');
    expect(info.memberCount).toBe(12);
    expect(info.hubCount).toBe(2);
    expect(info.joinPolicy).toBe('open');
    expect(info.extensions.some((e) => e.id === 'webring')).toBe(true);

    // 2. Join
    const joined = await service.joinCommunity('https://hub.example.org', {
      visibility: 'members',
      webringOptIn: true,
    });
    expect(joined.membership).toBe('member');
    expect(joined.visibility).toBe('members');
    expect(joined.webringOptIn).toBe(true);

    // 3. Navigate (acquires session #1)
    const nav1 = await service.navigateCommunity('https://hub.example.org', 'next');
    expect(nav1.member.displayName).toBe('Bob Builder');
    expect(sessionCounter).toBe(1);

    // 4. List members (reuses cached session #1)
    const dirRes = await service.listCommunityMembers('https://hub.example.org', { type: 'all' });
    expect(dirRes.total).toBe(2);
    expect(dirRes.members.some((m) => m.entryType === 'hub')).toBe(true);
    expect(sessionCounter).toBe(1);

    // 5. Expired session triggers transparent 401 refresh (session #2)
    expireNextSession = true;
    const nav2 = await service.navigateCommunity('https://hub.example.org', 'next');
    expect(nav2.member.siteUrl).toBe('https://bob.example.org');
    expect(sessionCounter).toBe(2);

    // 6. Set visibility to public + webringOptIn=true
    const visPub = await service.setCommunityVisibility('https://hub.example.org', 'public', true);
    expect(visPub.visibility).toBe('public');
    expect(visPub.webringOptIn).toBe(true);

    // 7. Set visibility to private revokes cached in-memory session
    const visPriv = await service.setCommunityVisibility('https://hub.example.org', 'private', false);
    expect(visPriv.visibility).toBe('private');
    expect(visPriv.webringOptIn).toBe(false);

    // 8. Leave
    await service.leaveCommunity('https://hub.example.org');
    const afterLeave = service.list().find((h) => h.url === 'https://hub.example.org');
    expect(afterLeave?.membership).toBe('removed');
    expect(afterLeave?.webringOptIn).toBe(false);

    db.close();
  });

  it('emits script-free <nav class="community-bar"> ONLY for public members with webringOptIn=true', () => {
    const { db } = createPublishedPersona();
    const gen = new StaticSiteGenerator(db);

    db.saveWebringHubs([
      {
        url: 'https://public-ring.example.org',
        title: 'Public Ring Hub',
        addedAt: '2026-12-01T00:00:00Z',
        listMe: true,
        state: 'listed',
        membership: 'member',
        visibility: 'public',
        webringOptIn: true,
      },
      {
        url: 'https://members-only.example.org',
        title: 'Members Only Hub',
        addedAt: '2026-12-01T00:00:00Z',
        listMe: false,
        state: 'not-listed',
        membership: 'member',
        visibility: 'members',
        webringOptIn: true,
      },
      {
        url: 'https://opted-out.example.org',
        title: 'Opted Out Hub',
        addedAt: '2026-12-01T00:00:00Z',
        listMe: true,
        state: 'listed',
        membership: 'member',
        visibility: 'public',
        webringOptIn: false,
      },
      {
        url: 'https://pending.example.org',
        title: 'Pending Hub',
        addedAt: '2026-12-01T00:00:00Z',
        listMe: false,
        state: 'not-listed',
        membership: 'pending',
        visibility: 'public',
        webringOptIn: true,
      },
    ]);

    const bundle = db.buildSignedSiteBundle({ publish: true });
    const html = gen.buildStandaloneProfileHtml(bundle);
    const fpWithBar = gen.contentFingerprint(bundle);

    expect(html).toContain('<nav class="community-bar');
    expect(html).toContain('aria-label="Public Ring Hub webring"');
    expect(html).toContain('https://public-ring.example.org/ring/prev?from=did%3Aweb%3Aalice.example.org');
    expect(html).toContain('https://public-ring.example.org/ring/random?from=did%3Aweb%3Aalice.example.org');
    expect(html).toContain('https://public-ring.example.org/ring/next?from=did%3Aweb%3Aalice.example.org');

    // Must NOT include members-only, opted-out, or pending communities
    expect(html).not.toContain('Members Only Hub');
    expect(html).not.toContain('Opted Out Hub');
    expect(html).not.toContain('Pending Hub');

    // Verify no <script> inside the community bar markup
    const navMatch = html.match(/<nav class="community-bar[\s\S]*?<\/nav>/);
    expect(navMatch).not.toBeNull();
    expect(navMatch![0]).not.toContain('<script');

    // Toggling webringOptIn off removes the bar and updates contentFingerprint
    db.saveWebringHubs(
      db.getWebringHubs().map((h) => (h.url === 'https://public-ring.example.org' ? { ...h, webringOptIn: false } : h))
    );
    const htmlAfter = gen.buildStandaloneProfileHtml(bundle);
    const fpAfter = gen.contentFingerprint(bundle);
    expect(htmlAfter).not.toContain('<nav class="community-bar');
    expect(fpAfter).not.toBe(fpWithBar);

    db.close();
  });

  it('handles unreachable/dead hubs cleanly on refreshCommunityStatus and allows forced local removal', async () => {
    const { db } = createPublishedPersona();
    db.saveWebringHubs([
      {
        url: 'https://dead-hub.example.org',
        title: 'Dead Hub',
        addedAt: '2026-12-01T00:00:00Z',
        listMe: true,
        state: 'listed',
        membership: 'member',
        visibility: 'public',
      },
    ]);

    const failingRequester: WebringHubRequester = async () => {
      throw new Error('write EPROTO SSL alert number 80');
    };
    const service = new WebringHubService(db, { request: failingRequester });

    const refreshed = await service.refreshCommunityStatus('https://dead-hub.example.org');
    expect(refreshed.state).toBe('error');
    expect(refreshed.lastError).toContain('Could not reach Dead Hub');
    expect(refreshed.lastError).toContain('EPROTO');

    // Force-removing deletes the unreachable hub locally without contacting the server
    const remaining = service.remove('https://dead-hub.example.org', { force: true });
    expect(remaining).toHaveLength(0);

    db.close();
  });
});
