import { assertNetworkAllowed } from '../security/networkPolicy';

export interface BlueskyCredentials {
  handle: string;
  pdsUrl: string;
  appPassword: string;
}

export interface BlueskySession {
  did: string;
  handle: string;
  accessJwt: string;
  pdsUrl: string;
}

export interface BlueskyFacet {
  index: { byteStart: number; byteEnd: number };
  features: Array<
    | { $type: 'app.bsky.richtext.facet#link'; uri: string }
    | { $type: 'app.bsky.richtext.facet#tag'; tag: string }
  >;
}

export interface BlueskyCrossPostInput {
  itemId: string;
  title: string;
  commentary: string;
  canonicalUrl: string;
  tags?: string[];
}

export interface BlueskyCrossPostResult {
  ok: boolean;
  uri?: string;
  cid?: string;
  webUrl?: string;
  error?: string;
}

export interface BlueskyReplyItem {
  id: string;
  itemId: string;
  network: 'bluesky';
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

export const DEFAULT_BLUESKY_PDS = 'https://bsky.social';
export const BLUESKY_MAX_GRAPHEMES = 300;

/**
 * Normalizes a Bluesky / ATProto PDS base URL. Defaults to https://bsky.social.
 */
export function normalizePdsUrl(raw?: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_BLUESKY_PDS;
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

/**
 * Converts an `at://did:.../app.bsky.feed.post/<rkey>` URI into a clickable `https://bsky.app/...` URL.
 */
export function atUriToBlueskyWebUrl(atUri: string, authorHandleOrDid: string): string {
  const m = /^at:\/\/([^/]+)\/app\.bsky\.feed\.post\/([^/]+)$/.exec(atUri.trim());
  if (!m) return 'https://bsky.app';
  const profile = (authorHandleOrDid || m[1]).trim().replace(/^@/, '');
  return `https://bsky.app/profile/${encodeURIComponent(profile)}/post/${encodeURIComponent(m[2])}`;
}

/**
 * Builds a <= 300-character Bluesky post text + UTF-8 byte-offset facets for hashtags and
 * the canonical link back to the user's static Webring site.
 */
export function formatBlueskyPost(input: {
  title?: string;
  commentary?: string;
  canonicalUrl?: string;
  tags?: string[];
}): { text: string; facets: BlueskyFacet[]; charCount: number } {
  const title = (input.title || '').trim();
  const body = (input.commentary || '')
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const url = (input.canonicalUrl || '').trim();
  const cleanTags = (input.tags || [])
    .map((t) => t.trim().replace(/^#/, '').replace(/[^A-Za-z0-9_]/g, ''))
    .filter(Boolean)
    .slice(0, 3);

  const tagLine = cleanTags.length > 0 ? cleanTags.map((t) => `#${t}`).join(' ') : '';
  const suffixParts: string[] = [];
  if (tagLine) suffixParts.push(tagLine);
  if (url) suffixParts.push(url);
  const suffix = suffixParts.length > 0 ? `\n\n${suffixParts.join('\n')}` : '';

  const leadParts: string[] = [];
  if (title) leadParts.push(title);
  if (body && body !== title) leadParts.push(body);
  let lead = leadParts.join('\n');

  const maxLead = Math.max(0, BLUESKY_MAX_GRAPHEMES - suffix.length);
  if (lead.length > maxLead) {
    lead = maxLead > 1 ? `${lead.slice(0, maxLead - 1).trimEnd()}…` : '';
  }

  let text = lead ? `${lead}${suffix}` : suffixParts.join('\n');
  if (text.length > BLUESKY_MAX_GRAPHEMES) {
    text = text.slice(0, BLUESKY_MAX_GRAPHEMES);
  }

  // Compute UTF-8 byte offsets for facets (ATProto requires UTF-8 byte indices)
  const facets: BlueskyFacet[] = [];
  const byteOffsetOf = (charIdx: number) => Buffer.byteLength(text.slice(0, charIdx), 'utf8');

  if (url) {
    const idx = text.indexOf(url);
    if (idx >= 0) {
      facets.push({
        index: {
          byteStart: byteOffsetOf(idx),
          byteEnd: byteOffsetOf(idx + url.length),
        },
        features: [{ $type: 'app.bsky.richtext.facet#link', uri: url }],
      });
    }
  }

  const tagRegex = /(^|[\s])#([A-Za-z0-9_]{1,64})/g;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(text)) !== null) {
    const hashStart = match.index + match[1].length;
    const tagToken = `#${match[2]}`;
    facets.push({
      index: {
        byteStart: byteOffsetOf(hashStart),
        byteEnd: byteOffsetOf(hashStart + tagToken.length),
      },
      features: [{ $type: 'app.bsky.richtext.facet#tag', tag: match[2] }],
    });
  }

  return { text, facets, charCount: text.length };
}

/**
 * Direct client-side ATProto / Bluesky XRPC bridge.
 * Credentials never leave this machine; all requests go directly from Electron to the user's PDS.
 */
export class AtprotoBridge {
  public async createSession(creds: BlueskyCredentials): Promise<BlueskySession> {
    assertNetworkAllowed();
    const pdsUrl = normalizePdsUrl(creds.pdsUrl);
    const identifier = creds.handle.trim().replace(/^@/, '');
    const password = creds.appPassword.trim();
    if (!identifier || !password) {
      throw new Error('Bluesky handle and App Password are required.');
    }
    const res = await fetch(`${pdsUrl}/xrpc/com.atproto.server.createSession`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'webring-studio',
      },
      body: JSON.stringify({ identifier, password }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || !data.accessJwt || !data.did) {
      throw new Error(String(data.message || data.error || `Bluesky login failed (HTTP ${res.status}).`));
    }
    return {
      did: String(data.did),
      handle: String(data.handle || identifier),
      accessJwt: String(data.accessJwt),
      pdsUrl,
    };
  }

  public async testConnection(creds: BlueskyCredentials): Promise<{
    ok: boolean;
    did?: string;
    handle?: string;
    pdsUrl?: string;
    message: string;
  }> {
    try {
      const session = await this.createSession(creds);
      return {
        ok: true,
        did: session.did,
        handle: session.handle,
        pdsUrl: session.pdsUrl,
        message: `Connected to Bluesky as @${session.handle} (${session.did}).`,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async crossPostItem(
    creds: BlueskyCredentials,
    item: BlueskyCrossPostInput
  ): Promise<BlueskyCrossPostResult> {
    try {
      const session = await this.createSession(creds);
      const formatted = formatBlueskyPost({
        title: item.title,
        commentary: item.commentary,
        canonicalUrl: item.canonicalUrl,
        tags: item.tags,
      });
      const record: Record<string, unknown> = {
        $type: 'app.bsky.feed.post',
        text: formatted.text,
        createdAt: new Date().toISOString(),
        ...(formatted.facets.length > 0 ? { facets: formatted.facets } : {}),
        ...(item.canonicalUrl
          ? {
              embed: {
                $type: 'app.bsky.embed.external',
                external: {
                  uri: item.canonicalUrl,
                  title: (item.title || 'Webring Post').slice(0, 120),
                  description: (item.commentary || item.canonicalUrl).slice(0, 240),
                },
              },
            }
          : {}),
      };

      const res = await fetch(`${session.pdsUrl}/xrpc/com.atproto.repo.createRecord`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessJwt}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'webring-studio',
        },
        body: JSON.stringify({
          repo: session.did,
          collection: 'app.bsky.feed.post',
          record,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !data.uri || !data.cid) {
        return {
          ok: false,
          error: String(data.message || data.error || `Bluesky createRecord failed (HTTP ${res.status}).`),
        };
      }
      const uri = String(data.uri);
      const cid = String(data.cid);
      return {
        ok: true,
        uri,
        cid,
        webUrl: atUriToBlueskyWebUrl(uri, session.handle),
      };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async pullRepliesForPost(
    creds: BlueskyCredentials,
    itemId: string,
    rootAtUri: string,
    rootCid: string
  ): Promise<BlueskyReplyItem[]> {
    const session = await this.createSession(creds);
    const url = `${session.pdsUrl}/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(rootAtUri)}&depth=4`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${session.accessJwt}`,
        Accept: 'application/json',
        'User-Agent': 'webring-studio',
      },
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || !data.thread) {
      return [];
    }

    const results: BlueskyReplyItem[] = [];
    const seen = new Set<string>();
    const walk = (node: unknown, isRoot: boolean) => {
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      const post = obj.post as Record<string, unknown> | undefined;
      if (!isRoot && post && typeof post.uri === 'string' && typeof post.cid === 'string') {
        if (!seen.has(post.uri)) {
          seen.add(post.uri);
          const author = (post.author || {}) as Record<string, unknown>;
          const record = (post.record || {}) as Record<string, unknown>;
          const authorHandle = String(author.handle || '');
          results.push({
            id: `bsky:${post.uri}`,
            itemId,
            network: 'bluesky',
            externalUri: post.uri,
            externalCid: post.cid,
            rootUri: rootAtUri,
            rootCid,
            authorHandle,
            authorName: String(author.displayName || authorHandle || 'Bluesky User'),
            authorAvatar: String(author.avatar || ''),
            body: String(record.text || ''),
            webUrl: atUriToBlueskyWebUrl(post.uri, authorHandle),
            createdAt: String(record.createdAt || post.indexedAt || new Date().toISOString()),
          });
        }
      }
      if (Array.isArray(obj.replies)) {
        for (const child of obj.replies) {
          walk(child, false);
        }
      }
    };
    walk(data.thread, true);
    results.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return results;
  }

  public async replyToPost(
    creds: BlueskyCredentials,
    params: {
      text: string;
      rootUri: string;
      rootCid: string;
      parentUri: string;
      parentCid: string;
    }
  ): Promise<BlueskyCrossPostResult> {
    try {
      const text = params.text.trim();
      if (!text) return { ok: false, error: 'Reply text cannot be empty.' };
      if (text.length > BLUESKY_MAX_GRAPHEMES) {
        return { ok: false, error: `Bluesky replies must be ${BLUESKY_MAX_GRAPHEMES} characters or fewer.` };
      }
      const session = await this.createSession(creds);
      const record = {
        $type: 'app.bsky.feed.post',
        text,
        createdAt: new Date().toISOString(),
        reply: {
          root: { uri: params.rootUri, cid: params.rootCid },
          parent: { uri: params.parentUri, cid: params.parentCid },
        },
      };
      const res = await fetch(`${session.pdsUrl}/xrpc/com.atproto.repo.createRecord`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessJwt}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'webring-studio',
        },
        body: JSON.stringify({
          repo: session.did,
          collection: 'app.bsky.feed.post',
          record,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !data.uri || !data.cid) {
        return {
          ok: false,
          error: String(data.message || data.error || `Bluesky reply failed (HTTP ${res.status}).`),
        };
      }
      const uri = String(data.uri);
      return {
        ok: true,
        uri,
        cid: String(data.cid),
        webUrl: atUriToBlueskyWebUrl(uri, session.handle),
      };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Deletes a previously cross-posted Bluesky record (`at://<repo>/<collection>/<rkey>`) via
   * `com.atproto.repo.deleteRecord`.
   */
  public async deletePost(
    creds: BlueskyCredentials,
    atUri: string
  ): Promise<{ ok: boolean; error?: string }> {
    const match = /^at:\/\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(atUri.trim());
    if (!match) {
      return { ok: false, error: 'Invalid Bluesky AT URI.' };
    }
    const [, repo, collection, rkey] = match;
    try {
      const session = await this.createSession(creds);
      const res = await fetch(`${session.pdsUrl}/xrpc/com.atproto.repo.deleteRecord`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessJwt}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'webring-studio',
        },
        body: JSON.stringify({ repo: repo || session.did, collection, rkey }),
      });
      if (res.ok || res.status === 404) {
        return { ok: true };
      }
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return {
        ok: false,
        error: String(data.message || data.error || `Bluesky deleteRecord failed (HTTP ${res.status}).`),
      };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
