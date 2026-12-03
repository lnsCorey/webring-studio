import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { StudioDatabase } from '../electron/db/database';
import { buildActivityPubActor } from '../electron/services/activityPubBridge';
import { RingCrawler } from '../electron/services/ringCrawler';
import { buildDidDocument, signDocument, siteUrlToDidWeb, WEBRING_SCHEMA_VERSION } from '../src/shared/schema';

describe('Phases R1–R3: Guardian Heartbeats, Relay Mirror Failover & ActivityPub Hardening', () => {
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

  function makeEd25519Keypair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    return { publicKeyPem: publicKey, privateKeyPem: privateKey };
  }

  it('R1: pauses sync-delta clock during >7-day digital detox and detects unreachable/key-changed guardians & quorum margin', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-r1-'));
    tempDirs.push(dir);
    const db = new StudioDatabase(path.join(dir, 'persona.sqlite'));
    db.updateProfile({ displayName: 'Alice', siteUrl: 'https://alice.example.org' });

    const g1 = makeEd25519Keypair();
    const g2 = makeEd25519Keypair();
    const g3 = makeEd25519Keypair();

    db.addOrUpdateFriend({
      siteUrl: 'https://g1.example.org',
      displayName: 'Guardian One',
      did: siteUrlToDidWeb('https://g1.example.org'),
      pinnedPublicKeyPem: g1.publicKeyPem,
      keyStatus: 'pinned',
    });
    db.addOrUpdateFriend({
      siteUrl: 'https://g2.example.org',
      displayName: 'Guardian Two',
      did: siteUrlToDidWeb('https://g2.example.org'),
      pinnedPublicKeyPem: g2.publicKeyPem,
      keyStatus: 'pinned',
    });
    db.addOrUpdateFriend({
      siteUrl: 'https://g3.example.org',
      displayName: 'Guardian Three',
      did: siteUrlToDidWeb('https://g3.example.org'),
      pinnedPublicKeyPem: g3.publicKeyPem,
      keyStatus: 'pinned',
    });

    db.setSocialRecoveryPolicy(2, [
      'https://g1.example.org',
      'https://g2.example.org',
      'https://g3.example.org',
    ]);

    // Day 0: initial sync tick + all 3 guardians verified
    const t0 = new Date('2026-01-01T12:00:00Z');
    db.recordSyncSessionTick(t0);
    db.recordGuardianSyncOutcome('https://g1.example.org', { success: true, verifiedSignature: true }, t0);
    db.recordGuardianSyncOutcome('https://g2.example.org', { success: true, verifiedSignature: true }, t0);
    db.recordGuardianSyncOutcome('https://g3.example.org', { success: true, verifiedSignature: true }, t0);

    // Day 3 (active use <= 7d): clock advances by 3 days
    const t3 = new Date('2026-01-04T12:00:00Z');
    const c3 = db.recordSyncSessionTick(t3);
    expect(c3.cumulativeActiveDays).toBeCloseTo(3, 2);

    // Day 93 (90-day digital detox > 7d): clock MUST PAUSE and stay at 3 active days!
    const t93 = new Date('2026-04-04T12:00:00Z');
    const c93 = db.recordSyncSessionTick(t93);
    expect(c93.cumulativeActiveDays).toBeCloseTo(3, 2);

    let report = db.getGuardianHealthReport();
    expect(report.quorumStatus).toBe('healthy');
    expect(report.healthyCount).toBe(3);

    // Guardian 3 goes unreachable for 5 consecutive syncs -> quorum degrades to 2/3 (zero redundancy margin!)
    for (let i = 0; i < 5; i++) {
      db.recordGuardianSyncOutcome('https://g3.example.org', { success: false, verifiedSignature: false }, t93);
    }
    report = db.getGuardianHealthReport();
    expect(report.quorumStatus).toBe('degraded');
    expect(report.healthyCount).toBe(2);
    expect(report.guardians.find((g) => g.siteUrl === 'https://g3.example.org')?.status).toBe('unreachable');

    // Guardian 2 undergoes an uncertified key change -> quorum breaks (1/3 < threshold 2)
    db.updateFriendVerificationState('https://g2.example.org', { keyStatus: 'changed', lastCrawledAt: t93.toISOString() });
    report = db.getGuardianHealthReport();
    expect(report.quorumStatus).toBe('broken');
    expect(report.healthyCount).toBe(1);
    expect(report.guardians.find((g) => g.siteUrl === 'https://g2.example.org')?.status).toBe('key-changed');

    db.close();
  });

  it('R2: publishes mirrorUrls/alsoKnownAs, enforces hysteresis on primary relay health, and fails over peer crawl ONLY on pinned Ed25519 key match', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-r2-'));
    tempDirs.push(dir);
    const db = new StudioDatabase(path.join(dir, 'persona.sqlite'));
    db.updateProfile({
      displayName: 'Alice',
      siteUrl: 'https://relay-a.example.org/alice',
      publishSettings: {
        ...db.getProfile().publishSettings,
        deployMethod: 'relay',
        relayUrl: 'https://relay-a.example.org',
        relayHandle: 'alice',
        fallbackRelayUrl: 'https://relay-b.example.org',
        fallbackRelayHandle: 'alice',
      },
    });

    // 1. Signed bundle advertises mirrorUrls and alsoKnownAs
    const bundle = db.buildSignedSiteBundle({ publish: true });
    expect(bundle.profile.mirrorUrls).toEqual(['https://relay-b.example.org/alice']);
    expect(bundle.didDocument.alsoKnownAs).toContain('https://relay-b.example.org/alice');

    // 2. Hysteresis guard: 3 failures within 5 min is NOT degraded; 3rd failure after >=30 min IS degraded
    const h1 = db.recordPrimaryRelayOutcome(false, 'HTTP 503', new Date('2026-12-03T10:00:00Z'));
    expect(h1.degraded).toBe(false);
    const h2 = db.recordPrimaryRelayOutcome(false, 'HTTP 503', new Date('2026-12-03T10:02:00Z'));
    expect(h2.degraded).toBe(false);
    const h3 = db.recordPrimaryRelayOutcome(false, 'HTTP 503', new Date('2026-12-03T10:05:00Z'));
    expect(h3.degraded).toBe(false);
    const h4 = db.recordPrimaryRelayOutcome(false, 'HTTP 503', new Date('2026-12-03T10:35:00Z'));
    expect(h4.degraded).toBe(true);
    const hOk = db.recordPrimaryRelayOutcome(true, undefined, new Date('2026-12-03T10:40:00Z'));
    expect(hOk.degraded).toBe(false);
    expect(hOk.consecutiveFailures).toBe(0);

    // 3. Peer crawler failover: primary 503 -> falls back to cached mirror when Ed25519 key matches
    const bobKeys = makeEd25519Keypair();
    const rogueKeys = makeEd25519Keypair();
    const bobPrimary = 'https://relay-a.example.org/bob';
    const bobMirror = 'https://relay-b.example.org/bob';
    const bobDid = siteUrlToDidWeb(bobPrimary);
    const nowIso = '2026-12-03T11:00:00Z';

    db.addOrUpdateFriend({
      siteUrl: bobPrimary,
      displayName: 'Bob',
      did: bobDid,
      pinnedPublicKeyPem: bobKeys.publicKeyPem,
      keyStatus: 'pinned',
    });
    db.pinSiteKey(bobPrimary, bobDid, bobKeys.publicKeyPem);
    db.setFriendMirrorUrls(bobPrimary, [bobMirror]);

    const makeSignedSiteDocs = (keys: { publicKeyPem: string; privateKeyPem: string }) => {
      const didDoc = buildDidDocument(bobPrimary, keys.publicKeyPem, 'bob');
      const profileDoc = signDocument(
        {
          schemaVersion: WEBRING_SCHEMA_VERSION,
          did: bobDid,
          siteUrl: bobPrimary,
          handle: 'bob',
          displayName: 'Bob Mirror',
          tagline: '',
          bio: 'Served from mirror',
          location: '',
          avatarUrl: '',
          bannerUrl: '',
          interests: [],
          customLinks: [],
          theme: 'neo-webring' as const,
          mirrorUrls: [bobMirror],
          updatedAt: nowIso,
        },
        bobDid,
        keys.privateKeyPem,
        nowIso
      );
      const manifestDoc = signDocument(
        {
          schemaVersion: WEBRING_SCHEMA_VERSION,
          did: bobDid,
          siteUrl: bobPrimary,
          updatedAt: nowIso,
          endpoints: {
            did: '/.well-known/did.json',
            profile: '/api/profile.json',
            albums: '/api/albums.json',
            items: '/api/items.json',
            connections: '/api/connections.json',
          },
          stats: { albumCount: 0, photoCount: 0, itemCount: 0, friendCount: 0, webringCount: 0 },
        },
        bobDid,
        keys.privateKeyPem,
        nowIso
      );
      return { didDoc, profileDoc, manifestDoc };
    };

    // 3a. Rogue mirror with wrong Ed25519 key MUST be rejected and NOT corrupt pinned keyStatus
    const rogueDocs = makeSignedSiteDocs(rogueKeys);
    const rogueCrawler = new RingCrawler(db, async (url) => {
      if (url.startsWith(bobPrimary)) throw new Error('HTTP 503 Service Unavailable');
      if (url.endsWith('/.well-known/did.json')) return rogueDocs.didDoc;
      if (url.endsWith('/api/manifest.json')) return rogueDocs.manifestDoc;
      if (url.endsWith('/api/profile.json')) return rogueDocs.profileDoc;
      throw new Error('HTTP 404');
    });
    const rogueRes = await rogueCrawler.crawlFriendSite(bobPrimary);
    expect(rogueRes.success).toBe(false);
    expect(rogueRes.usedMirrorUrl).toBeUndefined();
    expect(db.getFriendBySiteUrl(bobPrimary)?.keyStatus).toBe('pinned');

    // 3b. Legitimate mirror with matching pinned Ed25519 key succeeds transparently!
    const validDocs = makeSignedSiteDocs(bobKeys);
    const validCrawler = new RingCrawler(db, async (url) => {
      if (url.startsWith(bobPrimary)) throw new Error('HTTP 503 Service Unavailable');
      if (url.endsWith('/.well-known/did.json')) return validDocs.didDoc;
      if (url.endsWith('/api/manifest.json')) return validDocs.manifestDoc;
      if (url.endsWith('/api/profile.json')) return validDocs.profileDoc;
      throw new Error('HTTP 404');
    });
    const validRes = await validCrawler.crawlFriendSite(bobPrimary);
    expect(validRes.success).toBe(true);
    expect(validRes.verifiedSignature).toBe(true);
    expect(validRes.usedMirrorUrl).toBe(bobMirror);

    db.close();
  });

  it('R3: emits manuallyApprovesFollowers=true on ActivityPub actors paired with passive ap-mailbox', () => {
    const actor = buildActivityPubActor({
      siteUrl: 'https://alice.example.org',
      handle: 'alice',
      displayName: 'Alice',
      bio: 'Indie web builder',
      rsaPublicKeyPem: '-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----',
      inboxUrl: 'https://techhub.lines2code.com/api/ext/ap-mailbox/v1/inbox/alice',
    });
    expect(actor.manuallyApprovesFollowers).toBe(true);

    const directActor = buildActivityPubActor({
      siteUrl: 'https://alice.example.org',
      handle: 'alice',
      displayName: 'Alice',
      bio: 'Indie web builder',
      rsaPublicKeyPem: '-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----',
      inboxUrl: 'https://alice.example.org/inbox',
    });
    expect(directActor.manuallyApprovesFollowers).toBeUndefined();
  });
});
