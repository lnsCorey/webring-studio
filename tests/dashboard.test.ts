import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StudioDatabase } from '../electron/db/database';
import {
  FIRST_LAUNCH_WELCOME_FILE,
  isSafeSandboxDir,
  markFirstLaunchWelcomeSeen,
  SANDBOX_DIR_PREFIX,
  shouldShowFirstLaunchWelcome,
} from '../electron/splash';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import { renderTemplatePage } from '../electron/services/siteTemplates';
import {
  buildFriendSyncRows,
  computeDashboardKpis,
  filterAndSortFriendSyncRows,
  formatScheduleCountdown,
  resolveInitialStudioTab,
} from '../src/studio/dashboardHelpers';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-dashboard-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Dashboard friend lastPublishedAt persistence and privacy', () => {
  it('persists lastPublishedAt, falls back to doc_updated_at freshness mark, and never leaks into published connections.json', () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'studio.sqlite');
    const publishedAt = '2026-12-09T11:30:00.000Z';
    const fallbackPublishedAt = '2026-12-08T19:15:00.000Z';

    const db1 = new StudioDatabase(dbPath);
    try {
      db1.updateProfile({ publishSettings: { publishFriendsList: true } });

      db1.addOrUpdateFriend({
        siteUrl: 'https://alice.example',
        displayName: 'Alice',
        visibility: 'public',
        keyStatus: 'pinned',
        lastCrawledAt: '2026-12-09T12:00:00.000Z',
        lastPublishedAt: publishedAt,
      });

      // Legacy friend with no last_published_at column value, but a stored manifest freshness mark
      db1.addOrUpdateFriend({
        siteUrl: 'https://bob.example',
        displayName: 'Bob',
        visibility: 'private',
        keyStatus: 'pinned',
        lastCrawledAt: '2026-12-09T12:00:00.000Z',
      });
      db1.checkDocumentFreshness('https://bob.example/api/manifest.json', fallbackPublishedAt, true);

      const friends = db1.getFriends();
      const alice = friends.find((f) => f.siteUrl === 'https://alice.example');
      const bob = friends.find((f) => f.siteUrl === 'https://bob.example');
      expect(alice?.lastPublishedAt).toBe(publishedAt);
      expect(bob?.lastPublishedAt).toBe(fallbackPublishedAt);

      // Local-only: published connections.json must never include lastPublishedAt
      const bundle = db1.buildSignedSiteBundle({ publish: true });
      const exportedAlice = bundle.connections.friends.find((f) => f.siteUrl === 'https://alice.example');
      expect(exportedAlice).toBeDefined();
      expect(exportedAlice?.lastPublishedAt).toBeUndefined();
      expect(JSON.stringify(bundle.connections)).not.toContain(publishedAt);
    } finally {
      db1.close();
    }

    // Reopen DB to verify persistence
    const db2 = new StudioDatabase(dbPath);
    try {
      const alice = db2.getFriends().find((f) => f.siteUrl === 'https://alice.example');
      expect(alice?.lastPublishedAt).toBe(publishedAt);
    } finally {
      db2.close();
    }
  });
});

describe('Is Agent persona indicator', () => {
  it('persists isAgent on profile, emits it in profile.json only when true, and renders accessible Agent badge on published sites', () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'studio.sqlite');
    const db = new StudioDatabase(dbPath);

    try {
      // Default: false / omitted
      expect(db.getProfile().isAgent).toBeUndefined();
      const humanBundle = db.buildSignedSiteBundle({ publish: true });
      expect(humanBundle.profile.isAgent).toBeUndefined();

      // Enable Is Agent
      db.updateProfile({ displayName: 'Relay Bot', isAgent: true });
      expect(db.getProfile().isAgent).toBe(true);

      const agentBundle = db.buildSignedSiteBundle({ publish: true });
      expect(agentBundle.profile.isAgent).toBe(true);

      // Verify standalone HTML includes the Agent badge logic & CSS
      const gen = new StaticSiteGenerator(db);
      const html = gen.buildStandaloneProfileHtml(agentBundle);
      expect(html).toContain('wr-agent-badge');
      expect(html).toContain('Agent-managed profile: content is agent-generated');

      // Verify all 5 template shells render the accessible Agent badge when isAgent === true
      const makeCtx = (profile: typeof agentBundle.profile) => ({
        profile,
        items: [],
        albums: [],
        friends: [],
        endorsementCount: 0,
        layout: [],
        blockRenderers: {},
        renderMarkdown: (s: string) => s,
        section: () => '',
        esc: (s: string) => String(s || ''),
        safeUrl: (u: string) => u,
        formatDate: () => '',
        buildDeepLink: () => '#',
        hasLiveProvider: false,
        webringBars: '',
        headerAdHtml: '',
        inFeedAdHtml: '',
        footerAdHtml: '',
        footerHtml: '',
        olderPostsHtml: '',
        webringLogoUrl: '',
      });

      const shells = ['sidebar', 'deck', 'rails', 'grid', 'reel'] as const;
      for (const shell of shells) {
        const agentOut = renderTemplatePage({ shell, ...makeCtx(agentBundle.profile) });
        expect(agentOut).toContain('wr-agent-badge');
        expect(agentOut).toContain('Agent-managed profile: content is agent-generated');

        const humanOut = renderTemplatePage({ shell, ...makeCtx(humanBundle.profile) });
        expect(humanOut).not.toContain('wr-agent-badge');
      }

      // Disable Is Agent again
      db.updateProfile({ isAgent: false });
      expect(db.getProfile().isAgent).toBeUndefined();
      expect(db.buildSignedSiteBundle({ publish: true }).profile.isAgent).toBeUndefined();
    } finally {
      db.close();
    }
  });
});

describe('Dashboard helpers', () => {
  it('resolves startup tab preference with Last View memory and overrides', () => {
    const valid = ['dashboard', 'feed', 'friends', 'profile'] as const;
    // First launch (no lastTab): falls back to dashboard
    expect(resolveInitialStudioTab('last-view', null, valid, 'dashboard')).toBe('dashboard');
    // Returning user with last-view remembers their last tab
    expect(resolveInitialStudioTab('last-view', 'friends', valid, 'dashboard')).toBe('friends');
    // Invalid stored tab falls back safely
    expect(resolveInitialStudioTab('last-view', 'nonexistent', valid, 'dashboard')).toBe('dashboard');
    // Explicit overrides ignore lastTab
    expect(resolveInitialStudioTab('dashboard', 'friends', valid, 'dashboard')).toBe('dashboard');
    expect(resolveInitialStudioTab('feed', 'friends', valid, 'dashboard')).toBe('feed');
  });

  it('filters, sorts, and summarizes Friends Sync Matrix and KPIs accurately', () => {
    const rows = buildFriendSyncRows(
      [
        {
          id: 'f1',
          siteUrl: 'https://maya.example',
          displayName: 'Maya Lin',
          handle: 'maya.lin',
          avatarUrl: '',
          bio: '',
          relationship: ['friend'],
          visibility: 'public',
          inCircle: true,
          keyStatus: 'pinned',
          lastCrawledAt: '2026-12-09T12:00:00.000Z',
          lastPublishedAt: '2026-12-09T11:50:00.000Z',
          addedAt: '2026-10-01T00:00:00.000Z',
        },
        {
          id: 'f2',
          siteUrl: 'https://sam.example',
          displayName: 'Sam Park',
          handle: 'sam.park',
          avatarUrl: '',
          bio: '',
          relationship: ['friend'],
          visibility: 'private',
          inCircle: false,
          keyStatus: 'pinned',
          lastCrawledAt: '2026-12-09T10:00:00.000Z',
          lastPublishedAt: '2026-12-01T00:00:00.000Z',
          lastSyncError: 'HTTP 503',
          lastSyncErrorAt: '2026-12-09T12:05:00.000Z',
          addedAt: '2026-10-01T00:00:00.000Z',
        },
      ],
      ['https://maya.example/'],
      []
    );

    expect(filterAndSortFriendSyncRows(rows, 'mutual', '', 'lastPublished', 'desc').map((r) => r.friend.id)).toEqual(['f1']);
    expect(filterAndSortFriendSyncRows(rows, 'private', '', 'lastPublished', 'desc').map((r) => r.friend.id)).toEqual(['f2']);
    expect(filterAndSortFriendSyncRows(rows, 'attention', '', 'lastPublished', 'desc').map((r) => r.friend.id)).toEqual(['f2']);
    expect(filterAndSortFriendSyncRows(rows, 'all', 'maya', 'name', 'asc').map((r) => r.friend.id)).toEqual(['f1']);

    const kpis = computeDashboardKpis({
      networkFeed: [
        { canonicalUrl: 'u1', entryType: 'post' },
        { canonicalUrl: 'u2', entryType: 'comment' },
        { canonicalUrl: 'u3', entryType: 'album' },
      ],
      viewedFeedUrls: new Set(['u1']),
      friendRows: rows,
      hostedRingCount: 1,
      joinedRingCount: 2,
      hubCount: 1,
      friendNoticeCount: 1,
      syncNoticeCount: 0,
      mcpPendingApprovalCount: 2,
      heldAgentChangeCount: 0,
      dbLimitLevel: 'ok',
    });

    expect(kpis.unreadFeedCount).toBe(2);
    expect(kpis.unreadCommentsCount).toBe(1);
    expect(kpis.unreadAlbumsCount).toBe(1);
    expect(kpis.healthyFriends).toBe(1);
    expect(kpis.attentionFriends).toBe(1);
    expect(kpis.mutualFriends).toBe(1);
    expect(kpis.totalCommunitiesAndRings).toBe(4);
    expect(kpis.pendingAttentionTotal).toBe(3);

    const now = Date.parse('2026-12-09T12:00:00.000Z');
    expect(formatScheduleCountdown('2026-12-09T12:25:00.000Z', now)).toBe('in 25m');
    expect(formatScheduleCountdown('2026-12-09T14:30:00.000Z', now)).toBe('in 2h 30m');
    expect(formatScheduleCountdown(null, now)).toBe('Not scheduled');
  });
});

describe('First-launch welcome screen', () => {
  it('shows only on brand-new installs, respects existing personas.json, and persists acknowledgement', () => {
    const freshDir = makeTempDir();
    expect(shouldShowFirstLaunchWelcome(freshDir)).toBe(true);

    markFirstLaunchWelcomeSeen(freshDir);
    expect(fs.existsSync(path.join(freshDir, FIRST_LAUNCH_WELCOME_FILE))).toBe(true);
    expect(shouldShowFirstLaunchWelcome(freshDir)).toBe(false);
    expect(shouldShowFirstLaunchWelcome(freshDir, { force: true })).toBe(true);

    const existingUserDir = makeTempDir();
    fs.writeFileSync(path.join(existingUserDir, 'personas.json'), '{}', 'utf8');
    expect(shouldShowFirstLaunchWelcome(existingUserDir)).toBe(false);
  });

  it('includes accessible Keychain, Setup Wizard, GitHub Pages, and AI chatbot guidance in first-launch-welcome.html', () => {
    const htmlPath = path.resolve(__dirname, '../electron/assets/first-launch-welcome.html');
    const jsPath = path.resolve(__dirname, '../electron/assets/first-launch-welcome.js');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const js = fs.readFileSync(jsPath, 'utf8');
    expect(html).toContain('Keychain');
    expect(html).toContain('Setup Wizard');
    expect(html).toContain('GitHub Pages');
    expect(html).toContain('AI chatbot');
    expect(html).toContain("script-src 'self'");
    expect(html).toContain('first-launch-welcome.js');
    expect(html).toContain('prefers-reduced-motion');
    expect(js).toContain('webring-welcome:continue');
    expect(js).toContain('window.close()');
  });

  it('guards sandbox deletion to direct children of tmpdir with the sandbox prefix', () => {
    const fakeTmp = path.join(os.tmpdir(), 'fake-tmp-root');
    expect(isSafeSandboxDir(path.join(fakeTmp, `${SANDBOX_DIR_PREFIX}12345`), fakeTmp)).toBe(true);
    expect(isSafeSandboxDir(fakeTmp, fakeTmp)).toBe(false);
    expect(isSafeSandboxDir(path.join(fakeTmp, 'other-folder'), fakeTmp)).toBe(false);
    expect(isSafeSandboxDir(path.join(fakeTmp, `${SANDBOX_DIR_PREFIX}12345`, 'nested'), fakeTmp)).toBe(false);
    expect(isSafeSandboxDir('', fakeTmp)).toBe(false);
  });
});
