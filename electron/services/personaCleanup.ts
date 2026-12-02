import * as fs from 'fs';
import * as path from 'path';
import { StudioDatabase } from '../db/database';
import { GitHubUnpublishMode, SitePublisher } from './publisher';
import { ActivityPubBridge } from './activityPubBridge';
import { WebringHubService } from './webringHubService';

export interface PersonaCleanupTargets {
  personaId: string;
  isPrimary: boolean;
  displayName: string;
  siteUrl: string;
  relay?: {
    url: string;
    handle: string;
    siteUrl: string;
    trackedFiles: number;
  };
  github?: {
    owner: string;
    repo: string;
    branch: string;
    hasToken: boolean;
    trackedFiles: number;
  };
  remoteHost?: {
    protocol: 'sftp' | 'ftp';
    host: string;
    port: number;
    remotePath: string;
    trackedFiles: number;
  };
  localFolder?: {
    path: string;
    hasMarker: boolean;
    trackedFiles: number;
  };
  hubListings: Array<{ url: string; title: string }>;
  apMailbox?: {
    hubUrl: string;
    handle: string;
  };
}

export interface PersonaCleanupOptions {
  deleteRelay?: boolean;
  relayMode?: 'release' | 'tombstone';
  deleteGitHub?: boolean;
  githubMode?: GitHubUnpublishMode;
  deleteRemoteHost?: boolean;
  remoteHostMode?: 'delete' | 'tombstone';
  deleteLocalFolder?: boolean;
  unlistHubs?: boolean;
  unregisterApMailbox?: boolean;
  deleteLocalPersona?: boolean;
  abortLocalDeleteOnRemoteError?: boolean;
}

export interface PersonaCleanupStepResult {
  target: string;
  ok: boolean;
  message: string;
}

export interface PersonaCleanupContextLike {
  persona: { id: string };
  db: StudioDatabase;
  sitePublisher: SitePublisher;
  webringHubService: Pick<WebringHubService, 'unlistSite'>;
}

/**
 * Inspects a persona's database (without modifying anything) to enumerate every remote
 * hosting target, local export folder, Hub listing, and ActivityPub mailbox that can be
 * cleaned up when deleting or taking the persona offline.
 */
export function inspectPersonaCleanupTargets(ctx: PersonaCleanupContextLike): PersonaCleanupTargets {
  const profile = ctx.db.getProfile();
  const ps = profile.publishSettings;

  const targets: PersonaCleanupTargets = {
    personaId: ctx.persona.id,
    isPrimary: ctx.persona.id === 'default',
    displayName: profile.displayName || profile.handle || ctx.persona.id,
    siteUrl: profile.siteUrl || '',
    hubListings: [],
  };

  // Community Relay
  const relayUrl = (ps.relayUrl || '').trim().replace(/\/+$/, '');
  const relayHandle = (ps.relayHandle || '').trim().toLowerCase().replace(/^~+/, '');
  if (relayUrl && relayHandle) {
    const dest = `relay:${relayUrl}|${relayHandle}`;
    targets.relay = {
      url: relayUrl,
      handle: relayHandle,
      siteUrl: `${relayUrl}/${relayHandle}`,
      trackedFiles: ctx.db.getPublishLedger(dest).size,
    };
  }

  // GitHub Pages
  const ghOwner = (ps.githubOwner || '').trim();
  const ghRepo = (ps.githubRepo || '').trim();
  const ghBranch = (ps.githubBranch || 'main').trim() || 'main';
  if (ghOwner && ghRepo) {
    const dest = `github://${ghOwner}/${ghRepo}@${ghBranch}`;
    targets.github = {
      owner: ghOwner,
      repo: ghRepo,
      branch: ghBranch,
      hasToken: Boolean((ps.githubToken || '').trim()),
      trackedFiles: ctx.db.getPublishLedger(dest).size,
    };
  }

  // SFTP / FTP Web Host
  const host = (ps.host || '').trim();
  const username = (ps.username || '').trim();
  if (host && username) {
    const protocol: 'sftp' | 'ftp' = ps.protocol === 'sftp' ? 'sftp' : 'ftp';
    const port = ps.port || (protocol === 'sftp' ? 22 : 21);
    const root = (ps.remotePath || '/').replace(/\/+$/, '') || '/';
    const dest = `${protocol}://${username}@${host}:${port}${root}`;
    targets.remoteHost = {
      protocol,
      host,
      port,
      remotePath: root,
      trackedFiles: ctx.db.getPublishLedger(dest).size,
    };
  }

  // Local Export Folder
  const exportPath = (ps.exportPath || '').trim();
  if (exportPath && fs.existsSync(exportPath)) {
    const dest = `local://${path.resolve(exportPath)}`;
    targets.localFolder = {
      path: exportPath,
      hasMarker: fs.existsSync(path.join(exportPath, '.webring-studio-export')),
      trackedFiles: ctx.db.getPublishLedger(dest).size,
    };
  }

  // Webring Hub / Community Listings
  try {
    const hubs = ctx.db.getWebringHubs();
    targets.hubListings = hubs
      .filter((h) => h.listMe || h.membership === 'member' || h.membership === 'pending')
      .map((h) => ({ url: h.url, title: h.title || h.url }));
  } catch {
    // Ignore if hub table not populated
  }

  // ActivityPub Passive Mailbox
  try {
    const ap = ctx.db.getActivityPubFederationSettings({ includeSecret: false });
    if (ap.mailboxHubUrl && ap.handle) {
      targets.apMailbox = {
        hubUrl: ap.mailboxHubUrl,
        handle: ap.handle,
      };
    }
  } catch {
    // Ignore
  }

  return targets;
}

/**
 * Executes the user-selected remote and local cleanup steps for a persona.
 * Always runs BEFORE deleting the persona's SQLite database so Ed25519 keys
 * and saved host credentials remain available for signed unpublish requests.
 */
export async function executePersonaCleanup(
  ctx: PersonaCleanupContextLike,
  apBridge: Pick<ActivityPubBridge, 'unregisterMailbox'>,
  options: PersonaCleanupOptions
): Promise<{ allSucceeded: boolean; results: PersonaCleanupStepResult[] }> {
  const results: PersonaCleanupStepResult[] = [];
  const ps = ctx.db.withStoredCredentials(ctx.db.getProfile().publishSettings);

  // 1. Unlist / leave Webring Hubs & Communities first (while the site & key are still verifiable)
  if (options.unlistHubs) {
    const hubs = ctx.db
      .getWebringHubs()
      .filter((h) => h.listMe || h.membership === 'member' || h.membership === 'pending');
    for (const hub of hubs) {
      try {
        await ctx.webringHubService.unlistSite(hub.url);
        results.push({
          target: `Hub: ${hub.title || hub.url}`,
          ok: true,
          message: `Unlisted from ${hub.title || hub.url}.`,
        });
      } catch (err: unknown) {
        results.push({
          target: `Hub: ${hub.title || hub.url}`,
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // 2. Unregister ActivityPub Passive Mailbox
  if (options.unregisterApMailbox) {
    const ap = ctx.db.getActivityPubFederationSettings({ includeSecret: false });
    if (ap.mailboxHubUrl && ap.handle) {
      const { publicKeyPem, privateKeyPem } = ctx.db.getKeys();
      const keyRotations = ctx.db.getKeyRotations();
      const res = await apBridge.unregisterMailbox({
        mailboxHubUrl: ap.mailboxHubUrl,
        handle: ap.handle,
        ed25519PrivateKeyPem: privateKeyPem,
        ed25519PublicKeyPem: publicKeyPem,
        keyRotations,
      });
      if (res.ok) {
        ctx.db.clearActivityPubFederationSettings();
      }
      results.push({
        target: `ActivityPub Mailbox (@${ap.handle})`,
        ok: res.ok,
        message: res.ok
          ? `Released ActivityPub mailbox handle "${ap.handle}" on ${ap.mailboxHubUrl}.`
          : res.error || 'Could not release ActivityPub mailbox.',
      });
    }
  }

  // 3. Community Relay
  if (options.deleteRelay && ps.relayUrl && ps.relayHandle) {
    const res = await ctx.sitePublisher.unpublishRelay(ps, {
      mode: options.relayMode || 'release',
    });
    results.push({
      target: `Community Relay (${ps.relayUrl.replace(/\/+$/, '')}/${ps.relayHandle})`,
      ok: res.success,
      message: res.message,
    });
  }

  // 4. GitHub Pages
  if (options.deleteGitHub && ps.githubOwner && ps.githubRepo) {
    const res = await ctx.sitePublisher.unpublishGitHubPages(ps, {
      mode: options.githubMode || 'disable-and-wipe',
    });
    results.push({
      target: `GitHub Pages (${ps.githubOwner}/${ps.githubRepo})`,
      ok: res.success,
      message: res.message,
    });
  }

  // 5. SFTP / FTP Web Host
  if (options.deleteRemoteHost && ps.host && ps.username) {
    const res = await ctx.sitePublisher.unpublishRemoteHost(ps, {
      mode: options.remoteHostMode || 'delete',
      fallbackTombstone: true,
    });
    results.push({
      target: `${(ps.protocol || 'sftp').toUpperCase()} (${ps.host})`,
      ok: res.success,
      message: res.message,
    });
  }

  // 6. Local Export Folder
  if (options.deleteLocalFolder && ps.exportPath) {
    const res = ctx.sitePublisher.unpublishLocalFolder(ps.exportPath);
    results.push({
      target: `Local Export (${ps.exportPath})`,
      ok: res.success,
      message: res.message,
    });
  }

  const allSucceeded = results.every((r) => r.ok);
  return { allSucceeded, results };
}
