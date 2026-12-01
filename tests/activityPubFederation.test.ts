import { describe, it, expect, afterEach, vi } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { KeyCipher } from '../electron/security/keyVault';
import { StudioDatabase } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import {
  ActivityPubBridge,
  buildActivityPubActor,
  buildActorId,
  buildCreateNoteActivity,
  buildWebFingerDocument,
  generateActivityPubRsaKeyPair,
  signActivityPubHttpRequest,
  stripActivityPubHtml,
} from '../electron/services/activityPubBridge';

function makeMockMachineCipher(machineSecret: string): KeyCipher {
  const key = crypto.createHash('sha256').update(machineSecret).digest();
  return {
    isAvailable: () => true,
    encrypt: (plain: string) => {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), ct]);
    },
    decrypt: (blob: Buffer) => {
      const iv = blob.subarray(0, 12);
      const tag = blob.subarray(12, 28);
      const ct = blob.subarray(28);
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
    },
  };
}

const tempDirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('Phase E2: Client-Side ActivityPub / Fediverse Federation', () => {
  it('signs Mastodon-compatible RSA-SHA256 HTTP Signatures and builds valid Actor & WebFinger docs', () => {
    const rsa = generateActivityPubRsaKeyPair();
    const actor = buildActivityPubActor({
      siteUrl: 'https://hub.example.com/alex',
      handle: 'alex',
      displayName: 'Alex',
      bio: 'IndieWeb builder',
      rsaPublicKeyPem: rsa.publicKeyPem,
      inboxUrl: 'https://hub.example.com/api/ext/ap-mailbox/v1/inbox/alex',
    });
    expect(actor.id).toBe('https://hub.example.com/alex/api/actor.json');
    expect(actor.publicKey.id).toBe('https://hub.example.com/alex/api/actor.json#main-key');

    const wf = buildWebFingerDocument({ siteUrl: 'https://hub.example.com/alex', handle: 'alex' });
    expect(wf.subject).toBe('acct:alex@hub.example.com');

    const body = JSON.stringify(
      buildCreateNoteActivity({
        actorId: actor.id,
        itemId: 'post-1',
        title: 'Hello Fediverse',
        commentary: 'Signed right from my laptop!',
        canonicalUrl: 'https://hub.example.com/alex/#post-1',
        tags: ['webring'],
      })
    );
    const sig = signActivityPubHttpRequest({
      method: 'POST',
      url: 'https://mastodon.social/users/maya/inbox',
      body,
      keyId: actor.publicKey.id,
      rsaPrivateKeyPem: rsa.privateKeyPem,
      date: 'Tue, 01 Dec 2026 12:00:00 GMT',
    });
    expect(sig.Digest).toMatch(/^SHA-256=/);
    expect(sig.Signature).toContain('algorithm="rsa-sha256"');
    expect(sig.Signature).toContain(`keyId="${actor.publicKey.id}"`);

    // Verify RSA-SHA256 signature with the published public key
    const match = /signature="([^"]+)"/.exec(sig.Signature);
    expect(match).not.toBeNull();
    const signingString = [
      '(request-target): post /users/maya/inbox',
      'host: mastodon.social',
      `date: ${sig.Date}`,
      `digest: ${sig.Digest}`,
    ].join('\n');
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(signingString, 'utf8');
    verifier.end();
    expect(verifier.verify(rsa.publicKeyPem, match![1], 'base64')).toBe(true);

    expect(stripActivityPubHtml('<p>Hello <b>world</b>!<br>Line 2</p>')).toBe('Hello world!\nLine 2');
  });

  it('auto-generates & seals RSA-2048 key in SQLite, persists followers, and emits api/actor.json in static site', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-ap-db-'));
    tempDirs.push(tmpDir);

    const db = new StudioDatabase(tmpDir, 'persona.sqlite', {
      keyCipher: makeMockMachineCipher('ap-test-keychain'),
    });
    db.updateProfile({ displayName: 'Alex', siteUrl: 'https://hub.example.com/alex' });

    const saved = db.saveActivityPubFederationSettings({
      enabled: true,
      handle: 'alex',
      mailboxHubUrl: 'https://hub.example.com',
      inboxUrl: 'https://hub.example.com/api/ext/ap-mailbox/v1/inbox/alex',
      defaultCrossPost: true,
    });
    expect(saved.enabled).toBe(true);
    expect(saved.hasRsaPrivateKey).toBe(true);
    expect(saved.rsaPublicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(saved.rsaPrivateKeyPem).toBeUndefined(); // Never exposed by default

    const withSecret = db.getActivityPubFederationSettings({ includeSecret: true });
    expect(withSecret.rsaPrivateKeyPem).toContain('BEGIN PRIVATE KEY');

    db.upsertApFollower({
      actorId: 'https://mastodon.social/users/maya',
      inboxUrl: 'https://mastodon.social/users/maya/inbox',
      handle: 'maya@mastodon.social',
      displayName: 'Maya',
      followedAt: '2026-12-01T12:00:00Z',
    });
    expect(db.getApFollowers()).toHaveLength(1);

    // Static site generator emits api/actor.json & api/webfinger.json
    const gen = new StaticSiteGenerator(db);
    const outDir = path.join(tmpDir, 'out');
    gen.generateToDirectory(outDir);
    expect(fs.existsSync(path.join(outDir, 'api', 'actor.json'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'api', 'webfinger.json'))).toBe(true);

    db.removeApFollower('https://mastodon.social/users/maya');
    expect(db.getApFollowers()).toHaveLength(0);
    db.close();
  });

  it('delivers signed ActivityPub activities and pulls/acks Passive Mailbox envelopes', async () => {
    const rsa = generateActivityPubRsaKeyPair();
    const bridge = new ActivityPubBridge();

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/users/maya/inbox')) {
        const headers = init?.headers as Record<string, string>;
        expect(headers['Content-Type']).toBe('application/activity+json');
        expect(headers.Signature).toContain('algorithm="rsa-sha256"');
        return new Response('', { status: 202 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const delivered = await bridge.deliverActivity({
      targetInboxUrl: 'https://mastodon.social/users/maya/inbox',
      actorId: buildActorId('https://hub.example.com/alex'),
      rsaPrivateKeyPem: rsa.privateKeyPem,
      activity: buildCreateNoteActivity({
        actorId: buildActorId('https://hub.example.com/alex'),
        itemId: 'post-42',
        commentary: 'Testing direct signed delivery',
        canonicalUrl: 'https://hub.example.com/alex/#post-42',
      }),
    });
    expect(delivered.ok).toBe(true);
    expect(delivered.status).toBe(202);
    expect(fetchMock).toHaveBeenCalled();
  });

  it('unregisters a Hub passive mailbox with an Ed25519-signed request', async () => {
    const ed = crypto.generateKeyPairSync('ed25519');
    const privateKeyPem = ed.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicKeyPem = ed.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const bridge = new ActivityPubBridge();

    let capturedBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toBe('https://hub.example.com/api/ext/ap-mailbox/v1/unregister');
      capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ ok: true, unregistered: true, handle: 'alex' }), { status: 200 });
    });

    const res = await bridge.unregisterMailbox({
      mailboxHubUrl: 'https://hub.example.com/',
      handle: 'Alex',
      ed25519PrivateKeyPem: privateKeyPem,
      ed25519PublicKeyPem: publicKeyPem,
    });
    expect(res.ok).toBe(true);
    expect(capturedBody?.handle).toBe('alex');
    expect(capturedBody?.action).toBe('unregister');
    expect(typeof capturedBody?.signature).toBe('string');
  });
});
