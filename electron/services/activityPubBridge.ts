import * as crypto from 'crypto';
import { assertNetworkAllowed } from '../security/networkPolicy';
import { canonicalizeJson, KeyRotationEntry, normalizeSiteUrl } from '../../src/shared/schema';

export interface ActivityPubActorDocument {
  '@context': [string, string];
  id: string;
  type: 'Person';
  preferredUsername: string;
  name: string;
  summary: string;
  url: string;
  inbox: string;
  outbox: string;
  followers: string;
  manuallyApprovesFollowers?: boolean;
  icon?: { type: 'Image'; mediaType: string; url: string };
  publicKey: {
    id: string;
    owner: string;
    publicKeyPem: string;
  };
}

export interface ActivityPubFollower {
  actorId: string;
  inboxUrl: string;
  handle: string;
  displayName: string;
  followedAt: string;
}

export interface ActivityPubInboundReply {
  id: string;
  itemId: string;
  network: 'activitypub';
  externalUri: string;
  externalCid: string;
  rootUri: string;
  rootCid: string;
  authorHandle: string;
  authorName: string;
  authorAvatar: string;
  body: string;
  webUrl: string;
  createdAt: string;
}

export interface MailboxEnvelope {
  id: number;
  receivedAt: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/**
 * Generates an RSA-2048 SPKI/PKCS#8 PEM keypair for Mastodon-compatible `rsa-sha256` HTTP Signatures.
 */
export function generateActivityPubRsaKeyPair(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

/**
 * Builds the canonical ActivityPub Actor URL (`<siteUrl>/api/actor.json`).
 */
export function buildActorId(siteUrl: string): string {
  return `${normalizeSiteUrl(siteUrl)}/api/actor.json`;
}

/**
 * Builds a W3C ActivityPub `Person` Actor JSON document for static publishing.
 */
export function buildActivityPubActor(params: {
  siteUrl: string;
  handle: string;
  displayName: string;
  bio: string;
  avatarUrl?: string;
  rsaPublicKeyPem: string;
  inboxUrl: string;
  /** Defaults to true when inboxUrl points to a passive ap-mailbox holding queue. */
  manuallyApprovesFollowers?: boolean;
}): ActivityPubActorDocument {
  const base = normalizeSiteUrl(params.siteUrl);
  const actorId = buildActorId(base);
  const preferredUsername = params.handle.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'member';
  const cleanInbox = params.inboxUrl.trim();
  const isPassiveMailbox = /\/api\/ext\/ap-mailbox\//i.test(cleanInbox);
  const manuallyApproves =
    params.manuallyApprovesFollowers !== undefined ? params.manuallyApprovesFollowers : isPassiveMailbox;
  return {
    '@context': [
      'https://www.w3.org/ns/activitystreams',
      'https://w3id.org/security/v1',
    ],
    id: actorId,
    type: 'Person',
    preferredUsername,
    name: params.displayName.trim() || preferredUsername,
    summary: params.bio.trim(),
    url: base,
    inbox: cleanInbox,
    outbox: `${base}/api/outbox.json`,
    followers: `${base}/api/followers.json`,
    ...(manuallyApproves ? { manuallyApprovesFollowers: true } : {}),
    ...(params.avatarUrl && /^https?:\/\//i.test(params.avatarUrl)
      ? { icon: { type: 'Image', mediaType: 'image/png', url: params.avatarUrl } }
      : {}),
    publicKey: {
      id: `${actorId}#main-key`,
      owner: actorId,
      publicKeyPem: params.rsaPublicKeyPem.trim(),
    },
  };
}

/**
 * Builds an RFC 7033 WebFinger JRD document pointing `acct:<handle>@<host>` to `<siteUrl>/api/actor.json`.
 */
export function buildWebFingerDocument(params: { siteUrl: string; handle: string }): Record<string, unknown> {
  const base = normalizeSiteUrl(params.siteUrl);
  const host = new URL(base).host;
  const handle = params.handle.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'member';
  const actorId = buildActorId(base);
  return {
    subject: `acct:${handle}@${host}`,
    aliases: [base, actorId],
    links: [
      { rel: 'self', type: 'application/activity+json', href: actorId },
      { rel: 'http://webfinger.net/rel/profile-page', type: 'text/html', href: base },
    ],
  };
}

/**
 * Signs an outbound ActivityPub HTTP POST using RFC draft-cavage-http-signatures (`rsa-sha256`),
 * matching Mastodon / Pleroma / Misskey inbox verification requirements.
 */
export function signActivityPubHttpRequest(params: {
  method?: string;
  url: string;
  body: string;
  keyId: string;
  rsaPrivateKeyPem: string;
  date?: string;
}): { Date: string; Digest: string; Signature: string; Host: string } {
  const parsed = new URL(params.url);
  const method = (params.method || 'POST').toLowerCase();
  const target = `${parsed.pathname}${parsed.search}`;
  const date = params.date || new Date().toUTCString();
  const digest = `SHA-256=${crypto.createHash('sha256').update(params.body, 'utf8').digest('base64')}`;
  const signingString = [
    `(request-target): ${method} ${target}`,
    `host: ${parsed.host}`,
    `date: ${date}`,
    `digest: ${digest}`,
  ].join('\n');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingString, 'utf8');
  signer.end();
  const sigB64 = signer.sign(params.rsaPrivateKeyPem, 'base64');

  const signatureHeader = [
    `keyId="${params.keyId}"`,
    'algorithm="rsa-sha256"',
    'headers="(request-target) host date digest"',
    `signature="${sigB64}"`,
  ].join(',');

  return { Date: date, Digest: digest, Signature: signatureHeader, Host: parsed.host };
}

/**
 * Builds an ActivityPub `Create(Note)` activity for syndicating a Webring post or sending a reply.
 */
export function buildCreateNoteActivity(params: {
  actorId: string;
  itemId: string;
  title?: string;
  commentary: string;
  canonicalUrl: string;
  tags?: string[];
  inReplyTo?: string;
  published?: string;
}): Record<string, unknown> {
  const published = params.published || new Date().toISOString();
  const noteId = `${params.canonicalUrl.replace(/#.*$/, '')}#ap-note-${params.itemId}-${Date.now()}`;
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const titleHtml = params.title?.trim() ? `<p><strong>${esc(params.title.trim())}</strong></p>` : '';
  const bodyHtml = params.commentary.trim() ? `<p>${esc(params.commentary.trim()).replace(/\n/g, '<br>')}</p>` : '';
  const linkHtml = params.canonicalUrl
    ? `<p><a href="${esc(params.canonicalUrl)}">${esc(params.canonicalUrl)}</a></p>`
    : '';
  const cleanTags = (params.tags || [])
    .map((t) => t.trim().replace(/^#/, '').replace(/[^A-Za-z0-9_]/g, ''))
    .filter(Boolean)
    .slice(0, 5);

  return {
    '@context': 'https://www.w3.org/ns/activitystreams',
    id: `${noteId}-create`,
    type: 'Create',
    actor: params.actorId,
    published,
    to: ['https://www.w3.org/ns/activitystreams#Public'],
    cc: [`${params.actorId.replace(/\/api\/actor\.json$/, '')}/api/followers.json`],
    object: {
      id: noteId,
      type: 'Note',
      published,
      attributedTo: params.actorId,
      content: `${titleHtml}${bodyHtml}${linkHtml}`,
      url: params.canonicalUrl,
      ...(params.inReplyTo ? { inReplyTo: params.inReplyTo } : {}),
      to: ['https://www.w3.org/ns/activitystreams#Public'],
      cc: [`${params.actorId.replace(/\/api\/actor\.json$/, '')}/api/followers.json`],
      ...(cleanTags.length > 0
        ? {
            tag: cleanTags.map((t) => ({
              type: 'Hashtag',
              name: `#${t}`,
            })),
          }
        : {}),
    },
  };
}

/**
 * Builds an ActivityPub `Delete` (`Tombstone`) activity to ask Fediverse servers to remove a
 * previously delivered Note.
 */
export function buildDeleteNoteActivity(params: {
  actorId: string;
  noteId: string;
}): Record<string, unknown> {
  return {
    '@context': 'https://www.w3.org/ns/activitystreams',
    id: `${params.noteId}#delete-${Date.now()}`,
    type: 'Delete',
    actor: params.actorId,
    to: ['https://www.w3.org/ns/activitystreams#Public'],
    object: {
      id: params.noteId,
      type: 'Tombstone',
    },
  };
}

/** Strips HTML tags cleanly for displaying inbound ActivityPub Note content in Studio. */
export function stripActivityPubHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

export function deriveHandleFromActorUrl(actorUrl: string): string {
  try {
    const u = new URL(actorUrl);
    const segs = u.pathname.split('/').filter(Boolean);
    const user = (segs[segs.length - 1] || 'user').replace(/^@/, '');
    return `${user}@${u.host}`;
  } catch {
    return actorUrl;
  }
}

/**
 * Client-side ActivityPub bridge: talks directly to Mastodon inboxes via RSA-SHA256 HTTP Signatures,
 * and uses an optional Passive Hub Mailbox (`extensions/ap-mailbox/`) only as a dumb holding queue
 * for inbound activities while the user's laptop is offline.
 */
export class ActivityPubBridge {
  public async registerMailbox(params: {
    mailboxHubUrl: string;
    handle: string;
    did: string;
    siteUrl: string;
    ed25519PublicKeyPem: string;
    ed25519PrivateKeyPem: string;
  }): Promise<{ ok: boolean; handle?: string; inboxUrl?: string; message: string }> {
    assertNetworkAllowed();
    const base = params.mailboxHubUrl.trim().replace(/\/+$/, '');
    const handle = params.handle.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (!/^https?:\/\//i.test(base)) {
      return { ok: false, message: 'Passive Mailbox Hub URL must start with https:// (or http:// for local testing).' };
    }
    if (!/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(handle)) {
      return { ok: false, message: 'Handle must be 3–32 lowercase letters, digits, or hyphens.' };
    }
    const timestamp = new Date().toISOString();
    const signable = {
      handle,
      did: params.did,
      siteUrl: normalizeSiteUrl(params.siteUrl),
      publicKeyPem: params.ed25519PublicKeyPem.trim(),
      timestamp,
    };
    const signature = crypto
      .sign(null, Buffer.from(canonicalizeJson(signable), 'utf8'), params.ed25519PrivateKeyPem)
      .toString('base64url');
    try {
      const res = await fetch(`${base}/api/ext/ap-mailbox/v1/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'webring-studio' },
        body: JSON.stringify({ ...signable, signature }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !data.ok) {
        return { ok: false, message: String(data.message || `Mailbox registration failed (HTTP ${res.status}).`) };
      }
      return {
        ok: true,
        handle: String(data.handle || handle),
        inboxUrl: String(data.inboxUrl || `${base}/api/ext/ap-mailbox/v1/inbox/${handle}`),
        message: `Connected Passive ActivityPub Mailbox: ${String(data.inboxUrl || '')}`,
      };
    } catch (err: unknown) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  public async deliverActivity(params: {
    targetInboxUrl: string;
    activity: Record<string, unknown>;
    actorId: string;
    rsaPrivateKeyPem: string;
  }): Promise<{ ok: boolean; status?: number; error?: string }> {
    assertNetworkAllowed();
    const body = JSON.stringify(params.activity);
    const sigHeaders = signActivityPubHttpRequest({
      method: 'POST',
      url: params.targetInboxUrl,
      body,
      keyId: `${params.actorId}#main-key`,
      rsaPrivateKeyPem: params.rsaPrivateKeyPem,
    });
    try {
      const res = await fetch(params.targetInboxUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/activity+json',
          Accept: 'application/activity+json, application/ld+json',
          Date: sigHeaders.Date,
          Digest: sigHeaders.Digest,
          Signature: sigHeaders.Signature,
          'User-Agent': 'webring-studio',
        },
        body,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return { ok: false, status: res.status, error: `HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ''}` };
      }
      return { ok: true, status: res.status };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  public async pullMailboxEnvelopes(params: {
    mailboxHubUrl: string;
    handle: string;
    ed25519PrivateKeyPem: string;
    ed25519PublicKeyPem?: string;
    keyRotations?: KeyRotationEntry[];
    limit?: number;
  }): Promise<{ ok: boolean; envelopes: MailboxEnvelope[]; error?: string }> {
    assertNetworkAllowed();
    const base = params.mailboxHubUrl.trim().replace(/\/+$/, '');
    const handle = params.handle.trim().toLowerCase();
    const timestamp = new Date().toISOString();
    const limit = params.limit ?? 50;
    const signable = { handle, timestamp, limit };
    const signature = crypto
      .sign(null, Buffer.from(canonicalizeJson(signable), 'utf8'), params.ed25519PrivateKeyPem)
      .toString('base64url');
    const hasRot = Array.isArray(params.keyRotations) && params.keyRotations.length > 0;
    try {
      const res = await fetch(`${base}/api/ext/ap-mailbox/v1/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'webring-studio' },
        body: JSON.stringify({
          ...signable,
          signature,
          ...(hasRot ? { publicKeyPem: params.ed25519PublicKeyPem, keyRotations: params.keyRotations } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !data.ok) {
        return { ok: false, envelopes: [], error: String(data.message || `Mailbox pull failed (HTTP ${res.status}).`) };
      }
      return { ok: true, envelopes: Array.isArray(data.envelopes) ? (data.envelopes as MailboxEnvelope[]) : [] };
    } catch (err: unknown) {
      return { ok: false, envelopes: [], error: err instanceof Error ? err.message : String(err) };
    }
  }

  public async ackMailboxEnvelopes(params: {
    mailboxHubUrl: string;
    handle: string;
    ids: number[];
    ed25519PrivateKeyPem: string;
    ed25519PublicKeyPem?: string;
    keyRotations?: KeyRotationEntry[];
  }): Promise<boolean> {
    if (params.ids.length === 0) return true;
    assertNetworkAllowed();
    const base = params.mailboxHubUrl.trim().replace(/\/+$/, '');
    const handle = params.handle.trim().toLowerCase();
    const timestamp = new Date().toISOString();
    const signable = { handle, timestamp, ids: params.ids };
    const signature = crypto
      .sign(null, Buffer.from(canonicalizeJson(signable), 'utf8'), params.ed25519PrivateKeyPem)
      .toString('base64url');
    const hasRot = Array.isArray(params.keyRotations) && params.keyRotations.length > 0;
    try {
      const res = await fetch(`${base}/api/ext/ap-mailbox/v1/ack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'webring-studio' },
        body: JSON.stringify({
          ...signable,
          signature,
          ...(hasRot ? { publicKeyPem: params.ed25519PublicKeyPem, keyRotations: params.keyRotations } : {}),
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async unregisterMailbox(params: {
    mailboxHubUrl: string;
    handle: string;
    ed25519PrivateKeyPem: string;
    ed25519PublicKeyPem?: string;
    keyRotations?: KeyRotationEntry[];
  }): Promise<{ ok: boolean; error?: string }> {
    assertNetworkAllowed();
    const base = params.mailboxHubUrl.trim().replace(/\/+$/, '');
    const handle = params.handle.trim().toLowerCase();
    if (!base || !handle) return { ok: false, error: 'Missing mailboxHubUrl or handle.' };
    const timestamp = new Date().toISOString();
    const signable = { handle, timestamp, action: 'unregister' };
    const signature = crypto
      .sign(null, Buffer.from(canonicalizeJson(signable), 'utf8'), params.ed25519PrivateKeyPem)
      .toString('base64url');
    const hasRot = Array.isArray(params.keyRotations) && params.keyRotations.length > 0;
    try {
      const res = await fetch(`${base}/api/ext/ap-mailbox/v1/unregister`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'webring-studio' },
        body: JSON.stringify({
          ...signable,
          signature,
          ...(hasRot ? { publicKeyPem: params.ed25519PublicKeyPem, keyRotations: params.keyRotations } : {}),
        }),
      });
      if (res.ok || res.status === 404) {
        return { ok: true };
      }
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return { ok: false, error: String(data.message || `Mailbox unregister failed (HTTP ${res.status}).`) };
    } catch (err: unknown) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Resolves a remote Fediverse actor's inbox URL and display info for handling `Follow` activities.
   */
  public async fetchRemoteActorInbox(actorUrl: string): Promise<{ inboxUrl: string; handle: string; displayName: string } | null> {
    assertNetworkAllowed();
    try {
      const res = await fetch(actorUrl, {
        headers: { Accept: 'application/activity+json, application/ld+json, application/json', 'User-Agent': 'webring-studio' },
      });
      if (!res.ok) return null;
      const doc = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!doc || typeof doc.inbox !== 'string') return null;
      const host = new URL(actorUrl).host;
      const preferred = typeof doc.preferredUsername === 'string' ? doc.preferredUsername : '';
      return {
        inboxUrl: doc.inbox,
        handle: preferred ? `${preferred}@${host}` : deriveHandleFromActorUrl(actorUrl),
        displayName: typeof doc.name === 'string' && doc.name.trim() ? doc.name.trim() : preferred || deriveHandleFromActorUrl(actorUrl),
      };
    } catch {
      return null;
    }
  }
}
