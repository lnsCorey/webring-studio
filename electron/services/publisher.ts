import * as fs from 'fs';
import { assertNetworkAllowed } from '../security/networkPolicy';
import * as path from 'path';
import SftpClient from 'ssh2-sftp-client';
import * as ftp from 'basic-ftp';
import * as crypto from 'crypto';
import {
  applySyncPlan,
  describeOutcome,
  finishLocalExport,
  hashStagedFiles,
  planSync,
  STUDIO_OWNED_PREFIXES,
} from './publishSync';
import { PublishSettings, sftpAuthMethodOf, StudioDatabase } from '../db/database';
import { StaticSiteGenerator } from './siteGenerator';
import { githubPagesSiteUrl } from '../../src/shared/setup';
import { canonicalizeJson, KeyRotationEntry } from '../../src/shared/schema';

export interface PublishResult {
  success: boolean;
  mode: 'local' | 'sftp' | 'ftp' | 'github-pages' | 'relay';
  destination: string;
  filesPublished: number;
  uploaded?: number;
  unchanged?: number;
  removed?: number;
  message: string;
  /** The SFTP server presented a different key than the pinned one (the app asks the user). */
  hostKeyMismatch?: { host: string; port: number; expectedFingerprint: string; presentedFingerprint: string };
}

export interface UnpublishResult {
  success: boolean;
  method: 'github' | 'remote' | 'relay';
  removedFiles: number;
  message: string;
}

export interface RelayInfoResult {
  ok: boolean;
  baseUrl?: string;
  requireInviteCode?: boolean;
  maxSlotBytes?: number;
  maxFileBytes?: number;
  maxSlots?: number;
  slotCount?: number;
  message?: string;
}

export interface RelayClaimResult {
  ok: boolean;
  alreadyClaimed?: boolean;
  handle?: string;
  did?: string;
  siteUrl?: string;
  quotaBytes?: number;
  usedBytes?: number;
  message?: string;
}

export interface SignedRelayClaimPayload {
  handle: string;
  publicKeyPem: string;
  timestamp: string;
  inviteCode?: string;
  signature: string;
}

export interface RelayUploadFileEntry {
  path: string;
  sha256: string;
  contentBase64: string;
}

export interface SignedRelayUploadPayload {
  handle: string;
  timestamp: string;
  files: RelayUploadFileEntry[];
  deletePaths: string[];
  publicKeyPem?: string;
  keyRotations?: KeyRotationEntry[];
  signature: string;
}

/**
 * Builds an Ed25519-signed `POST /api/ext/relay/v1/claim` payload matching `webring-hub-php`'s
 * `extensions/relay/Extension.php` 1-for-1.
 */
export function buildSignedRelayClaim(params: {
  handle: string;
  publicKeyPem: string;
  privateKeyPem: string;
  inviteCode?: string;
  timestamp?: string;
}): SignedRelayClaimPayload {
  const handle = params.handle.trim().toLowerCase();
  const publicKeyPem = params.publicKeyPem.trim();
  const timestamp = params.timestamp || new Date().toISOString();
  const inviteCode = (params.inviteCode || '').trim();
  const signable: Record<string, unknown> = {
    handle,
    publicKeyPem,
    timestamp,
    ...(inviteCode ? { inviteCode } : {}),
  };
  const signature = crypto
    .sign(null, Buffer.from(canonicalizeJson(signable), 'utf8'), params.privateKeyPem)
    .toString('base64url');
  return {
    handle,
    publicKeyPem,
    timestamp,
    ...(inviteCode ? { inviteCode } : {}),
    signature,
  };
}

/**
 * Builds an Ed25519-signed `POST /api/ext/relay/v1/files` payload. Signs the canonical manifest
 * of `{ handle, timestamp, fileDigests: [{ path, sha256 }], deletePaths }` so every uploaded byte
 * is cryptographically bound without signing megabytes of base64.
 */
export function buildSignedRelayUpload(params: {
  handle: string;
  files: RelayUploadFileEntry[];
  deletePaths?: string[];
  privateKeyPem: string;
  publicKeyPem?: string;
  keyRotations?: KeyRotationEntry[];
  timestamp?: string;
}): SignedRelayUploadPayload {
  const handle = params.handle.trim().toLowerCase();
  const timestamp = params.timestamp || new Date().toISOString();
  const deletePaths = params.deletePaths || [];
  const fileDigests = params.files.map((f) => ({ path: f.path, sha256: f.sha256 }));
  const signable = {
    handle,
    timestamp,
    fileDigests,
    deletePaths,
  };
  const signature = crypto
    .sign(null, Buffer.from(canonicalizeJson(signable), 'utf8'), params.privateKeyPem)
    .toString('base64url');
  const hasRotations = Array.isArray(params.keyRotations) && params.keyRotations.length > 0;
  return {
    handle,
    timestamp,
    files: params.files,
    deletePaths,
    ...(hasRotations
      ? {
          ...(params.publicKeyPem ? { publicKeyPem: params.publicKeyPem } : {}),
          keyRotations: params.keyRotations,
        }
      : {}),
    signature,
  };
}

const SAFE_ROOT_STUDIO_FILES = new Set([
  'index.html',
  '404.html',
  'favicon.png',
  'favicon.ico',
  'ads.txt',
  'CNAME',
  '.nojekyll',
  '.well-known/did.json',
]);

const SAFE_STUDIO_PREFIXES = ['api/', 'albums/', 'media/', 'assets/', ...STUDIO_OWNED_PREFIXES];

/**
 * Filters a list of relative paths down to only safe, Studio-owned site files.
 * Guarantees unpublish cleanup can never traverse directories or delete unrelated host files.
 */
export function filterSafeManagedPaths(paths: Iterable<string>): string[] {
  const safe: string[] = [];
  for (const raw of paths) {
    const rel = String(raw || '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
    if (!rel || rel.startsWith('/') || rel.includes('..') || rel.includes('\0')) continue;
    if (
      SAFE_ROOT_STUDIO_FILES.has(rel) ||
      SAFE_STUDIO_PREFIXES.some((prefix) => rel.startsWith(prefix))
    ) {
      safe.push(rel);
    }
  }
  return [...new Set(safe)];
}

/**
 * The SFTP server's key isn't the one pinned at an earlier publish. Nothing was uploaded and the
 * new key isn't pinned: the user decides, after checking with their host.
 */
export class HostKeyMismatchError extends Error {
  constructor(
    public host: string,
    public port: number,
    public expectedFingerprint: string,
    public presentedFingerprint: string
  ) {
    super(
      `The server's identity has changed: ${host}:${port} presented a different key than the one pinned at an earlier publish. ` +
        'Check with your hosting provider before trusting it.'
    );
    this.name = 'HostKeyMismatchError';
  }
}

/**
 * A secure (FTPS) connection couldn't be started and unencrypted FTP isn't allowed. Studio never
 * falls back to plain FTP on its own: the user decides in Publishing settings.
 */
export class FtpTlsError extends Error {
  constructor(host: string, detail: string) {
    super(
      `Couldn't start a secure (FTPS) connection to ${host}. Ask your host whether FTPS or SFTP is available. ` +
        `As a last resort you can allow unencrypted FTP in Publishing settings. (${detail})`
    );
    this.name = 'FtpTlsError';
  }
}

/** FTP connection options: FTPS with certificate checks unless the user allowed unencrypted FTP. */
export function ftpAccessOptions(settings: Pick<PublishSettings, 'host' | 'username' | 'password' | 'ftpAllowInsecure'>, port: number) {
  return {
    host: settings.host,
    port,
    user: settings.username,
    password: settings.password,
    secure: !settings.ftpAllowInsecure,
  };
}

/** Whether an FTP connection error looks like the TLS (FTPS) part failing. */
export function isFtpTlsFailure(err: unknown): boolean {
  const e = err as { message?: string; code?: unknown };
  const text = `${e?.message || ''} ${String(e?.code || '')}`;
  return /\b(tls|ssl|certificate|handshake|EPROTO|ERR_TLS\w*|SELF_SIGNED\w*|UNABLE_TO_VERIFY\w*|AUTH TLS)\b|\b(500|502|504|534)\b/i.test(text);
}

/** The Windows OpenSSH agent's pipe, used when SSH_AUTH_SOCK isn't set. */
export const WINDOWS_OPENSSH_AGENT_PIPE = '\\\\.\\pipe\\openssh-ssh-agent';

/**
 * The SSH agent to sign in with: SSH_AUTH_SOCK, or on Windows the OpenSSH agent's pipe. Throws a
 * readable error when neither is there.
 */
export function resolveSshAgent(
  options: { platform?: string; env?: Record<string, string | undefined>; exists?: (p: string) => boolean } = {}
): string {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? ((p: string) => fs.existsSync(p));
  const sock = env.SSH_AUTH_SOCK?.trim();
  if (sock && exists(sock)) return sock;
  if (platform === 'win32' && exists(WINDOWS_OPENSSH_AGENT_PIPE)) return WINDOWS_OPENSSH_AGENT_PIPE;
  throw new Error('No SSH agent found. Start the OpenSSH Authentication Agent service or choose another sign-in method.');
}

/** Git's blob id for file contents: sha1("blob <size>\0" + content). */
export function gitBlobSha(content: Buffer): string {
  return crypto.createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
}

function missingNote(missing: string[]): string {
  return missing.length
    ? ` ${missing.length} image(s) are missing from the Media Library or have an invalid address, and weren't published. Choose those images again.`
    : '';
}

export interface GitHubRepoCheckResult {
  success: boolean;
  defaultBranch?: string;
  branchExists?: boolean;
  canPush?: boolean;
  pagesEnabled?: boolean;
  pagesUrl?: string;
  message: string;
}

const GITHUB_API_BASE = 'https://api.github.com';

export const GITHUB_BRANCH_BUSY_MESSAGE =
  'The GitHub branch is changing too quickly (another publish or a manual commit). Try again in a minute.';

/** A `<owner>.github.io` repo: GitHub Pages serves it at `https://<owner>.github.io` from its default branch. */
export function isUserPagesRepo(owner: string, repo: string): boolean {
  return repo.trim().toLowerCase() === `${owner.trim().toLowerCase()}.github.io`;
}

export { githubPagesSiteUrl };

function pagesSettingsNote(owner: string, repo: string, branch: string, status: number): string {
  return (
    ` GitHub Pages couldn't be turned on automatically (HTTP ${status}). Turn it on at ` +
    `https://github.com/${owner}/${repo}/settings/pages: "Deploy from a branch", branch "${branch}", folder "/ (root)".`
  );
}

export interface GitHubUser {
  login: string;
  name?: string;
  avatarUrl?: string;
  htmlUrl?: string;
}

export type GitHubRepoCreateResult =
  | { status: 'created'; owner: string; repo: string; defaultBranch: string }
  | {
      status: 'exists';
      owner: string;
      repo: string;
      defaultBranch: string;
      canPush: boolean;
      isEmpty: boolean;
      publishedByStudio: boolean;
    }
  | { status: 'error'; message: string };

export type PagesBuildStatus =
  | { status: 'built'; updatedAt?: string }
  | { status: 'building' | 'queued' | 'unknown'; updatedAt?: string }
  | { status: 'errored'; message: string }
  | { status: 'not-enabled' };

/** Files GitHub can add to a new repo; a repo holding only these counts as empty. */
const STARTER_FILE = /^(readme(\.md)?|license(\.md|\.txt)?|\.gitignore)$/i;

export function verifyOrPinSftpHostKey(
  db: StudioDatabase,
  host: string,
  port: number,
  presentedSha256Hex: string
): { accepted: boolean; reason?: string; mismatch?: HostKeyMismatchError } {
  const normalized = presentedSha256Hex.trim().toLowerCase();
  if (!normalized) {
    return { accepted: false, reason: 'Server did not present a host key.' };
  }
  const pinned = db.getSftpHostKeyFingerprint(host, port);
  if (!pinned) {
    db.setSftpHostKeyFingerprint(host, port, normalized);
    return { accepted: true };
  }
  if (pinned === normalized) {
    return { accepted: true };
  }
  // Never re-pinned automatically: recorded so the user can review it (studio:trust-sftp-host-key)
  db.recordSftpHostKeyMismatch({
    host,
    port,
    expectedFingerprint: pinned,
    presentedFingerprint: normalized,
    at: new Date().toISOString(),
  });
  return {
    accepted: false,
    reason: `SFTP host key changed for ${host}:${port} (expected ${pinned.slice(0, 16)}…, got ${normalized.slice(0, 16)}…).`,
    mismatch: new HostKeyMismatchError(host, port, pinned, normalized),
  };
}

export class SitePublisher {
  constructor(private generator: StaticSiteGenerator) {}

  /** Waits before rebuilding on a branch that moved during a publish (3 attempts in all). Tests shorten these. */
  public githubRetryDelaysMs: number[] = [500, 1000];

  /**
   * Exports the generated static website and JSON schemas to a local folder.
   */
  public publishToLocalDirectory(targetDir: string): PublishResult {
    try {
      const result = this.generator.generateToDirectory(targetDir);
      const outcome = finishLocalExport(this.generator.database, targetDir, result.filesWritten);
      this.generator.recordPublished(result.bundle);
      return {
        success: true,
        mode: 'local',
        destination: result.outputDir,
        filesPublished: outcome.uploaded,
        ...outcome,
        message: `Exported to ${result.outputDir}: ${describeOutcome(outcome)}.${missingNote(result.missingMedia)}`,
      };
    } catch (err: unknown) {
      return {
        success: false,
        mode: 'local',
        destination: targetDir,
        filesPublished: 0,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Generates the site to a staging folder and uploads what changed to the configured SFTP or
   * FTP folder, deleting files Studio published there before that are no longer part of the site.
   */
  public async publishToRemoteHost(
    settings: PublishSettings,
    stagingDir: string
  ): Promise<PublishResult> {
    const genResult = this.generator.generateToDirectory(stagingDir);
    const db = this.generator.database;
    const mode = settings.protocol === 'sftp' ? 'sftp' : 'ftp';
    const port = settings.port || (mode === 'sftp' ? 22 : 21);
    const root = (settings.remotePath || '/').replace(/\/+$/, '') || '';
    const remote = (relPath: string) => `${root}/${relPath}`;
    const destination = `${mode}://${settings.username}@${settings.host}:${port}${root || '/'}`;
    const files = hashStagedFiles(stagingDir);

    if (mode === 'sftp') {
      const sftp = new SftpClient();
      let hostKeyError: string | undefined;
      let mismatch: HostKeyMismatchError | undefined;
      try {
        // Sign in the way the user chose; the key file is read only now, at connect time
        const method = sftpAuthMethodOf(settings);
        const auth: Record<string, unknown> =
          method === 'agent'
            ? { agent: resolveSshAgent() }
            : method === 'privateKey'
              ? {
                  privateKey: fs.readFileSync(
                    settings.sftpPrivateKeyPath || (() => { throw new Error('Choose a key file for SFTP in Publishing settings.'); })(),
                    'utf8'
                  ),
                  ...(settings.sftpKeyPassphrase ? { passphrase: settings.sftpKeyPassphrase } : {}),
                }
              : { password: settings.password || '' };
        await sftp.connect({
          host: settings.host,
          port,
          username: settings.username,
          ...auth,
          hostHash: 'sha256',
          hostVerifier: (hashedKey: string) => {
            const check = verifyOrPinSftpHostKey(db, settings.host, port, hashedKey);
            if (!check.accepted) {
              hostKeyError = check.reason;
              mismatch = check.mismatch;
            }
            return check.accepted;
          },
        });
        const owned = await this.listSftpOwned(sftp, root);
        const plan = planSync(files, db.getPublishLedger(destination), owned);
        const madeDirs = new Set<string>();
        const outcome = await applySyncPlan(db, destination, stagingDir, plan, {
          upload: async (localFile, relPath) => {
            const dir = path.posix.dirname(remote(relPath));
            if (!madeDirs.has(dir)) {
              await sftp.mkdir(dir, true).catch(() => undefined);
              await sftp.chmod(dir, 0o755).catch(() => undefined);
              madeDirs.add(dir);
            }
            await sftp.fastPut(localFile, remote(relPath));
            await sftp.chmod(remote(relPath), 0o644).catch(() => undefined);
          },
          remove: async (relPath) => {
            await sftp.delete(remote(relPath), true);
          },
        });
        await sftp.end();
        this.generator.recordPublished(genResult.bundle);
        return {
          success: true,
          mode,
          destination: `sftp://${settings.host}:${port}${root || '/'}`,
          filesPublished: outcome.uploaded,
          ...outcome,
          message: `Published via SFTP to ${settings.host}:${root || '/'}: ${describeOutcome(outcome)}.${missingNote(genResult.missingMedia)}`,
        };
      } catch (err: unknown) {
        await sftp.end().catch(() => undefined);
        if (mismatch) {
          return {
            success: false,
            mode,
            destination: settings.host,
            filesPublished: 0,
            message: mismatch.message,
            hostKeyMismatch: {
              host: mismatch.host,
              port: mismatch.port,
              expectedFingerprint: mismatch.expectedFingerprint,
              presentedFingerprint: mismatch.presentedFingerprint,
            },
          };
        }
        const detail = hostKeyError || (err instanceof Error ? err.message : String(err));
        return {
          success: false,
          mode,
          destination: settings.host,
          filesPublished: 0,
          message: `SFTP upload failed: ${detail}`,
        };
      }
    }

    const client = new ftp.Client();
    try {
      try {
        await client.access(ftpAccessOptions(settings, port));
      } catch (err) {
        if (!settings.ftpAllowInsecure && isFtpTlsFailure(err)) {
          throw new FtpTlsError(settings.host, err instanceof Error ? err.message : String(err));
        }
        throw err;
      }
      const owned = await this.listFtpOwned(client, root);
      const plan = planSync(files, db.getPublishLedger(destination), owned);
      const outcome = await applySyncPlan(db, destination, stagingDir, plan, {
        upload: async (localFile, relPath) => {
          // ensureDir also moves into that folder, so upload by file name
          await client.ensureDir(path.posix.dirname(remote(relPath)));
          await client.uploadFrom(localFile, path.posix.basename(relPath));
        },
        remove: async (relPath) => {
          await client.remove(remote(relPath), true);
        },
      });
      client.close();
      this.generator.recordPublished(genResult.bundle);
      return {
        success: true,
        mode,
        destination: `ftp://${settings.host}:${port}${root || '/'}`,
        filesPublished: outcome.uploaded,
        ...outcome,
        message: `Published via FTP to ${settings.host}:${root || '/'}: ${describeOutcome(outcome)}.${missingNote(genResult.missingMedia)}`,
      };
    } catch (err: unknown) {
      client.close();
      return {
        success: false,
        mode,
        destination: settings.host,
        filesPublished: 0,
        message:
          err instanceof FtpTlsError ? err.message : `FTP upload failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /** Studio-owned files already on an SFTP host (missing folders are fine: nothing to clean). */
  private async listSftpOwned(sftp: SftpClient, root: string): Promise<string[]> {
    const found: string[] = [];
    const walk = async (rel: string): Promise<void> => {
      let entries: Array<{ name: string; type: string }>;
      try {
        entries = await sftp.list(`${root}/${rel}`);
      } catch {
        return;
      }
      for (const entry of entries) {
        const child = `${rel}/${entry.name}`;
        if (entry.type === 'd') await walk(child);
        else found.push(child);
      }
    };
    for (const prefix of STUDIO_OWNED_PREFIXES) await walk(prefix.replace(/\/$/, ''));
    return found;
  }

  private async listFtpOwned(client: ftp.Client, root: string): Promise<string[]> {
    const found: string[] = [];
    const walk = async (rel: string): Promise<void> => {
      let entries: ftp.FileInfo[];
      try {
        entries = await client.list(`${root}/${rel}`);
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name === '.' || entry.name === '..') continue;
        const child = `${rel}/${entry.name}`;
        if (entry.isDirectory) await walk(child);
        else found.push(child);
      }
    };
    for (const prefix of STUDIO_OWNED_PREFIXES) await walk(prefix.replace(/\/$/, ''));
    return found;
  }

  /**
   * Generates the site to a staging folder and pushes it to a GitHub repository branch via the
   * GitHub REST "Git Data" API (blobs/trees/commits), then enables/updates GitHub Pages for that
   * repo to serve from the branch. Needs a fine-grained token limited to that repository, with
   * Contents: Read & Write + Pages: Read & Write. A branch that moves mid-publish is rebuilt on its
   * new head (never force-pushed), up to three attempts.
   */
  public async publishToGitHubPages(
    settings: PublishSettings,
    stagingDir: string
  ): Promise<PublishResult> {
    const owner = (settings.githubOwner || '').trim();
    const repo = (settings.githubRepo || '').trim();
    const branch = (settings.githubBranch || 'gh-pages').trim();
    const token = (settings.githubToken || '').trim();

    if (!owner || !repo || !token) {
      return {
        success: false,
        mode: 'github-pages',
        destination: '',
        filesPublished: 0,
        message: 'GitHub Pages deploy requires an owner, repository name, and access token.',
      };
    }

    const genResult = this.generator.generateToDirectory(stagingDir);

    const customDomain = (settings.githubCustomDomain || '').trim();
    if (customDomain) {
      fs.writeFileSync(path.join(stagingDir, 'CNAME'), `${customDomain}\n`, 'utf8');
      genResult.filesWritten.push('CNAME');
    }

    const gh = this.githubRequest.bind(this, token);
    const repoPath = `/repos/${owner}/${repo}`;

    try {
      // 0. Confirm up front that the token can actually push, so a permissions problem fails fast
      // with a clear message instead of after reads (and maybe a branch creation) have succeeded.
      const repoInfoRes = await gh(repoPath);
      if (repoInfoRes.status !== 200) {
        throw new Error(
          `Repository ${owner}/${repo} not found or token lacks access (HTTP ${repoInfoRes.status})${this.githubErrorDetail(repoInfoRes.body)}`
        );
      }
      const repoInfoBody = repoInfoRes.body as {
        default_branch: string;
        permissions?: { push?: boolean; admin?: boolean };
      };
      if (repoInfoBody.permissions && repoInfoBody.permissions.push === false) {
        throw new Error(
          `Resource not accessible by personal access token — it can read ${owner}/${repo} but not push to it. ` +
            `Use a fine-grained token limited to this repository with "Contents: Read and write" ` +
            `(and "Pages: Read and write" to auto-enable Pages), then save your settings again.`
        );
      }

      // 1. Resolve (or create) the target branch's current commit + tree.
      let baseCommitSha: string;
      const refRes = await gh(`${repoPath}/git/ref/heads/${encodeURIComponent(branch)}`);
      if (refRes.status === 200) {
        baseCommitSha = (refRes.body as { object: { sha: string } }).object.sha;
      } else if (refRes.status === 404) {
        const defaultBranch = repoInfoBody.default_branch;
        const defaultRefRes = await gh(
          `${repoPath}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
        );
        if (defaultRefRes.status !== 200) {
          throw new Error(`Repository ${owner}/${repo} has no commits yet; push an initial commit first.`);
        }
        const defaultSha = (defaultRefRes.body as { object: { sha: string } }).object.sha;
        const createRefRes = await gh(`${repoPath}/git/refs`, 'POST', {
          ref: `refs/heads/${branch}`,
          sha: defaultSha,
        });
        if (createRefRes.status !== 201) {
          throw new Error(`Failed to create branch "${branch}" (HTTP ${createRefRes.status})${this.githubErrorDetail(createRefRes.body)}`);
        }
        baseCommitSha = defaultSha;
      } else {
        throw new Error(`Failed to resolve branch "${branch}" (HTTP ${refRes.status})${this.githubErrorDetail(refRes.body)}`);
      }

      const destination = `github:${owner}/${repo}@${branch}`;
      const db = this.generator.database;
      const ledger = db.getPublishLedger(destination);
      const files = hashStagedFiles(stagingDir);
      // Blobs already uploaded (by local path), so a retry on a moved branch doesn't upload them again
      const uploadedBlobs = new Map<string, string>();
      let toUpload: string[] = [];
      let toRemove: string[] = [];
      let plan: { remove: string[] } = { remove: [] };
      const delays = this.githubRetryDelaysMs;
      let published = false;

      for (let attempt = 0; attempt < delays.length + 1 && !published; attempt++) {
        if (attempt > 0) {
          // The branch moved under us (another publish or a manual commit): wait, then rebuild on its new head
          await new Promise((resolve) => setTimeout(resolve, delays[attempt - 1]));
          const headRes = await gh(`${repoPath}/git/ref/heads/${encodeURIComponent(branch)}`);
          if (headRes.status !== 200) {
            throw new Error(`Failed to re-read branch "${branch}" (HTTP ${headRes.status})${this.githubErrorDetail(headRes.body)}`);
          }
          baseCommitSha = (headRes.body as { object: { sha: string } }).object.sha;
        }

        const baseCommitRes = await gh(`${repoPath}/git/commits/${baseCommitSha}`);
        if (baseCommitRes.status !== 200) {
          throw new Error(`Failed to read base commit (HTTP ${baseCommitRes.status})${this.githubErrorDetail(baseCommitRes.body)}`);
        }
        const baseTreeSha = (baseCommitRes.body as { tree: { sha: string } }).tree.sha;

        // 2. Compare with what's on the branch: GitHub identifies files by their git blob hash, so
        // unchanged files (most photos, most of the time) aren't uploaded again.
        const remoteTreeRes = await gh(`${repoPath}/git/trees/${baseTreeSha}?recursive=1`);
        const remoteTree = new Map<string, string>();
        let remoteComplete = false;
        if (remoteTreeRes.status === 200) {
          const body = remoteTreeRes.body as { truncated?: boolean; tree: Array<{ path: string; type: string; sha: string }> };
          for (const entry of body.tree) if (entry.type === 'blob') remoteTree.set(entry.path, entry.sha);
          remoteComplete = !body.truncated;
        }
        toUpload = [...files.keys()].filter(
          (relPath) => remoteTree.get(relPath) !== gitBlobSha(fs.readFileSync(path.join(stagingDir, relPath)))
        );
        // Only delete what Studio published here (or owns outright), and only if it's still there
        plan = planSync(files, ledger, remoteComplete ? [...remoteTree.keys()] : []);
        toRemove = plan.remove.filter((relPath) => remoteTree.has(relPath));
        if (toUpload.length === 0 && toRemove.length === 0) {
          for (const [relPath, hash] of files) db.setPublishLedgerEntry(destination, relPath, hash);
          this.generator.recordPublished(genResult.bundle);
          return {
            success: true,
            mode: 'github-pages',
            destination: `https://github.com/${owner}/${repo}/tree/${branch}`,
            filesPublished: 0,
            uploaded: 0,
            unchanged: files.size,
            removed: 0,
            message: `${owner}/${repo}@${branch} is already up to date.${missingNote(genResult.missingMedia)}`,
          };
        }

        // 3. Upload changed files as blobs. GitHub's abuse-detection rate limiter flags concurrent
        // writes to this endpoint, so these go one at a time (retried internally with backoff by
        // githubRequest on 403/429) rather than in parallel chunks.
        const treeEntries: Array<{ path: string; mode: string; type: string; sha: string | null }> = [];
        for (const relPath of toUpload) {
          const content = fs.readFileSync(path.join(stagingDir, relPath));
          const localSha = gitBlobSha(content);
          let blobSha = uploadedBlobs.get(relPath) === localSha ? localSha : undefined;
          if (!blobSha) {
            const blobRes = await gh(`${repoPath}/git/blobs`, 'POST', {
              content: content.toString('base64'),
              encoding: 'base64',
            });
            if (blobRes.status !== 201) {
              throw new Error(
                `Failed to upload "${relPath}" (HTTP ${blobRes.status})${this.githubErrorDetail(blobRes.body)}`
              );
            }
            blobSha = (blobRes.body as { sha: string }).sha;
            uploadedBlobs.set(relPath, blobSha);
          }
          treeEntries.push({ path: relPath, mode: '100644', type: 'blob', sha: blobSha });
        }
        for (const relPath of toRemove) {
          treeEntries.push({ path: relPath, mode: '100644', type: 'blob', sha: null });
        }

        // 4. Create a new tree + commit on top of the branch's current state, then fast-forward the ref.
        const treeRes = await gh(`${repoPath}/git/trees`, 'POST', {
          base_tree: baseTreeSha,
          tree: treeEntries,
        });
        if (treeRes.status !== 201) {
          throw new Error(`Failed to create tree (HTTP ${treeRes.status})${this.githubErrorDetail(treeRes.body)}`);
        }
        const newTreeSha = (treeRes.body as { sha: string }).sha;

        const commitRes = await gh(`${repoPath}/git/commits`, 'POST', {
          message: `Publish site via Webring Studio (${toUpload.length} changed, ${toRemove.length} removed)`,
          tree: newTreeSha,
          parents: [baseCommitSha],
        });
        if (commitRes.status !== 201) {
          throw new Error(`Failed to create commit (HTTP ${commitRes.status})${this.githubErrorDetail(commitRes.body)}`);
        }
        const newCommitSha = (commitRes.body as { sha: string }).sha;

        // Never forced: a 422 means the branch moved since we read it, so rebuild on its new head
        const updateRefRes = await gh(`${repoPath}/git/refs/heads/${encodeURIComponent(branch)}`, 'PATCH', {
          sha: newCommitSha,
          force: false,
        });
        if (updateRefRes.status === 200) {
          published = true;
        } else if (updateRefRes.status !== 422) {
          throw new Error(`Failed to update branch "${branch}" (HTTP ${updateRefRes.status})${this.githubErrorDetail(updateRefRes.body)}`);
        }
      }
      if (!published) throw new Error(GITHUB_BRANCH_BUSY_MESSAGE);

      for (const [relPath, hash] of files) db.setPublishLedgerEntry(destination, relPath, hash);
      for (const relPath of plan.remove) db.setPublishLedgerEntry(destination, relPath, null);

      // 5. Ensure GitHub Pages is configured to serve from this branch (best-effort; not fatal).
      let pagesNote = '';
      try {
        const pagesCreateRes = await gh(`${repoPath}/pages`, 'POST', {
          source: { branch, path: '/' },
        });
        if (pagesCreateRes.status === 201) {
          pagesNote = ' GitHub Pages was enabled for this repo.';
        } else if (pagesCreateRes.status === 409) {
          const pagesUpdateRes = await gh(`${repoPath}/pages`, 'PUT', { source: { branch, path: '/' } });
          if (pagesUpdateRes.status >= 400 && !isUserPagesRepo(owner, repo)) {
            pagesNote = pagesSettingsNote(owner, repo, branch, pagesUpdateRes.status);
          }
        } else if (!isUserPagesRepo(owner, repo)) {
          // A <owner>.github.io repo is served from its default branch without this call; any
          // other repo needs Pages turned on, so say so instead of failing silently
          pagesNote = pagesSettingsNote(owner, repo, branch, pagesCreateRes.status);
        }
      } catch {
        pagesNote = ' (Could not confirm GitHub Pages site settings — check them in the repo settings.)';
      }

      this.generator.recordPublished(genResult.bundle);
      return {
        success: true,
        mode: 'github-pages',
        destination: `https://github.com/${owner}/${repo}/tree/${branch}`,
        filesPublished: toUpload.length,
        uploaded: toUpload.length,
        unchanged: files.size - toUpload.length,
        removed: toRemove.length,
        message: `Pushed to ${owner}/${repo}@${branch}: ${toUpload.length} uploaded, ${files.size - toUpload.length} unchanged${toRemove.length ? `, ${toRemove.length} removed` : ''}.${pagesNote}${missingNote(genResult.missingMedia)}`,
      };
    } catch (err: unknown) {
      return {
        success: false,
        mode: 'github-pages',
        destination: `${owner}/${repo}`,
        filesPublished: 0,
        message: `GitHub Pages deploy failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * Verifies the stored GitHub token can see the repo and reports branch/Pages status, without
   * publishing anything — used by the "Check Repo Access" button.
   */
  public async checkGitHubRepo(settings: PublishSettings): Promise<GitHubRepoCheckResult> {
    const owner = (settings.githubOwner || '').trim();
    const repo = (settings.githubRepo || '').trim();
    const branch = (settings.githubBranch || 'gh-pages').trim();
    const token = (settings.githubToken || '').trim();

    if (!owner || !repo || !token) {
      return { success: false, message: 'Enter an owner, repository name, and access token first.' };
    }

    const gh = this.githubRequest.bind(this, token);
    const repoPath = `/repos/${owner}/${repo}`;

    const repoRes = await gh(repoPath);
    if (repoRes.status === 401) {
      return { success: false, message: 'GitHub rejected the token (401 Unauthorized).' };
    }
    if (repoRes.status === 404) {
      return { success: false, message: `Repository ${owner}/${repo} was not found, or the token can't see it.` };
    }
    if (repoRes.status !== 200) {
      return { success: false, message: `GitHub returned HTTP ${repoRes.status}.` };
    }

    const repoInfoBody = repoRes.body as {
      default_branch: string;
      permissions?: { push?: boolean };
    };
    const defaultBranch = repoInfoBody.default_branch;
    const canPush = repoInfoBody.permissions?.push !== false;

    if (!canPush) {
      return {
        success: false,
        defaultBranch,
        canPush: false,
        message:
          `Token can read ${owner}/${repo} but can't push to it. For a classic token, grant the ` +
          `"repo" scope; for a fine-grained token, grant "Contents: Read and write" on this repo.`,
      };
    }

    const refRes = await gh(`${repoPath}/git/ref/heads/${encodeURIComponent(branch)}`);
    const branchExists = refRes.status === 200;

    const pagesRes = await gh(`${repoPath}/pages`);
    const pagesEnabled = pagesRes.status === 200;
    const pagesUrl = pagesEnabled ? (pagesRes.body as { html_url?: string }).html_url : undefined;

    return {
      success: true,
      defaultBranch,
      branchExists,
      canPush,
      pagesEnabled,
      pagesUrl,
      message: branchExists
        ? `Connected to ${owner}/${repo}. Branch "${branch}" exists.${pagesEnabled ? ' GitHub Pages is already enabled.' : ' GitHub Pages is not yet enabled — it will be enabled on first deploy.'}`
        : `Connected to ${owner}/${repo}. Branch "${branch}" doesn't exist yet — it will be created from "${defaultBranch}" on first deploy.`,
    };
  }

  /** Who the token belongs to, or null when GitHub rejects it (revoked, expired or wrong). */
  public async getGitHubUser(token: string): Promise<GitHubUser | null> {
    const res = await this.githubRequest(token, '/user');
    if (res.status !== 200) return null;
    const body = res.body as { login?: string; name?: string | null; avatar_url?: string; html_url?: string };
    if (!body.login) return null;
    return {
      login: body.login,
      ...(body.name ? { name: body.name } : {}),
      ...(body.avatar_url ? { avatarUrl: body.avatar_url } : {}),
      ...(body.html_url ? { htmlUrl: body.html_url } : {}),
    };
  }

  /**
   * Creates a public repo for the site with a first commit (a repo with no commits can't be
   * published to). If the name is taken, reports whether it's usable: empty, or already holding a
   * site Studio published.
   */
  public async createPagesRepo(token: string, owner: string, repo: string): Promise<GitHubRepoCreateResult> {
    const createRes = await this.githubRequest(token, '/user/repos', 'POST', {
      name: repo,
      description: 'My Webring Studio site',
      homepage: githubPagesSiteUrl(owner, repo),
      private: false,
      auto_init: true,
      has_issues: false,
      has_wiki: false,
      has_projects: false,
    });
    if (createRes.status === 201) {
      const body = createRes.body as { default_branch?: string; owner?: { login?: string }; name?: string };
      return {
        status: 'created',
        owner: body.owner?.login || owner,
        repo: body.name || repo,
        defaultBranch: body.default_branch || 'main',
      };
    }
    if (createRes.status !== 422) {
      return {
        status: 'error',
        message: `GitHub couldn't create ${owner}/${repo} (HTTP ${createRes.status})${this.githubErrorDetail(createRes.body)}`,
      };
    }
    // 422: the name is taken (or invalid); look at what's there
    const repoRes = await this.githubRequest(token, `/repos/${owner}/${repo}`);
    if (repoRes.status !== 200) {
      return { status: 'error', message: `GitHub couldn't create ${owner}/${repo}${this.githubErrorDetail(createRes.body)}` };
    }
    const info = repoRes.body as { default_branch?: string; permissions?: { push?: boolean } };
    const defaultBranch = info.default_branch || 'main';
    const contents = await this.githubRequest(
      token,
      `/repos/${owner}/${repo}/contents/?ref=${encodeURIComponent(defaultBranch)}`
    );
    const names =
      contents.status === 200 && Array.isArray(contents.body)
        ? (contents.body as Array<{ name?: string }>).map((e) => String(e.name || ''))
        : [];
    return {
      status: 'exists',
      owner,
      repo,
      defaultBranch,
      canPush: info.permissions?.push !== false,
      isEmpty: contents.status === 404 || names.every((n) => STARTER_FILE.test(n)),
      publishedByStudio: names.includes('.nojekyll') && names.includes('api'),
    };
  }

  /** The latest GitHub Pages build for the repo: whether the site has finished going live. */
  public async getPagesBuildStatus(token: string, owner: string, repo: string): Promise<PagesBuildStatus> {
    const res = await this.githubRequest(token, `/repos/${owner}/${repo}/pages/builds/latest`);
    if (res.status === 404) {
      const pages = await this.githubRequest(token, `/repos/${owner}/${repo}/pages`);
      return pages.status === 200 ? { status: 'unknown' } : { status: 'not-enabled' };
    }
    if (res.status !== 200) return { status: 'unknown' };
    const body = res.body as { status?: string; updated_at?: string; error?: { message?: string | null } };
    const updatedAt = body.updated_at ? { updatedAt: body.updated_at } : {};
    if (body.status === 'built') return { status: 'built', ...updatedAt };
    if (body.status === 'errored') {
      return { status: 'errored', message: body.error?.message || 'GitHub Pages reported a build error.' };
    }
    if (body.status === 'building' || body.status === 'queued') return { status: body.status, ...updatedAt };
    return { status: 'unknown' };
  }

  /**
   * GitHub aggressively secondary-rate-limits concurrent writes to mutating endpoints (like blob
   * creation), returning 403 with a `retry_after`/Retry-After hint rather than a scope/permission
   * error. We retry those (and raw 429s) with backoff instead of failing the whole deploy on one
   * unlucky request.
   */
  /**
   * Safely disables GitHub Pages on the previously configured repo so the old site and its
   * `/.well-known/did.json` are taken offline without deleting the user's repository.
   */
  public async unpublishGitHubPages(settings: PublishSettings): Promise<UnpublishResult> {
    const owner = (settings.githubOwner || '').trim();
    const repo = (settings.githubRepo || '').trim();
    const token = (settings.githubToken || '').trim();
    if (!owner || !repo || !token) {
      return {
        success: false,
        method: 'github',
        removedFiles: 0,
        message: 'GitHub owner, repository, and access token are required to disable the old GitHub Pages site.',
      };
    }
    try {
      const res = await this.githubRequest(token, `/repos/${owner}/${repo}/pages`, 'DELETE');
      if (res.status === 204 || res.status === 404) {
        return {
          success: true,
          method: 'github',
          removedFiles: 0,
          message:
            res.status === 404
              ? `GitHub Pages was already disabled for ${owner}/${repo}.`
              : `Disabled GitHub Pages for ${owner}/${repo} (your repository and commit history were preserved).`,
        };
      }
      return {
        success: false,
        method: 'github',
        removedFiles: 0,
        message: `Could not disable GitHub Pages for ${owner}/${repo} (HTTP ${res.status}${this.githubErrorDetail(res.body)}).`,
      };
    } catch (err: unknown) {
      return {
        success: false,
        method: 'github',
        removedFiles: 0,
        message: `Failed to disable GitHub Pages: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * Safely deletes only Studio-managed files (recorded in the publish ledger) from the previously
   * configured SFTP/FTP web host so unrelated files in the remote directory are never touched.
   */
  public async unpublishRemoteHost(settings: PublishSettings): Promise<UnpublishResult> {
    if (!settings.host?.trim() || !settings.username?.trim()) {
      return {
        success: false,
        method: 'remote',
        removedFiles: 0,
        message: 'SFTP/FTP host and username are required to remove the old web host site.',
      };
    }
    const db = this.generator.database;
    const mode = settings.protocol === 'sftp' ? 'sftp' : 'ftp';
    const port = settings.port || (mode === 'sftp' ? 22 : 21);
    const root = (settings.remotePath || '/').replace(/\/+$/, '') || '';
    const remote = (relPath: string) => `${root}/${relPath}`;
    const destination = `${mode}://${settings.username}@${settings.host}:${port}${root || '/'}`;
    const ledgerPaths = [...db.getPublishLedger(destination).keys()];
    const targets = filterSafeManagedPaths(
      ledgerPaths.length > 0 ? ledgerPaths : [...SAFE_ROOT_STUDIO_FILES]
    );

    if (mode === 'sftp') {
      const sftp = new SftpClient();
      try {
        const method = sftpAuthMethodOf(settings);
        const auth: Record<string, unknown> =
          method === 'agent'
            ? { agent: resolveSshAgent() }
            : method === 'privateKey'
              ? {
                  privateKey: fs.readFileSync(
                    settings.sftpPrivateKeyPath ||
                      (() => {
                        throw new Error('Choose a key file for SFTP in Publishing settings.');
                      })(),
                    'utf8'
                  ),
                  ...(settings.sftpKeyPassphrase ? { passphrase: settings.sftpKeyPassphrase } : {}),
                }
              : { password: settings.password || '' };
        await sftp.connect({
          host: settings.host,
          port,
          username: settings.username,
          ...auth,
          hostHash: 'sha256',
          hostVerifier: (hashedKey: string) =>
            verifyOrPinSftpHostKey(db, settings.host, port, hashedKey).accepted,
        });
        let removed = 0;
        for (const rel of targets) {
          try {
            await sftp.delete(remote(rel), true);
            removed++;
          } catch {
            // File may already be absent on the remote host
          }
        }
        await sftp.end();
        db.clearPublishLedger(destination);
        return {
          success: true,
          method: 'remote',
          removedFiles: removed,
          message: `Removed ${removed} Webring Studio file(s) from ${settings.host}:${root || '/'}.`,
        };
      } catch (err: unknown) {
        await sftp.end().catch(() => undefined);
        return {
          success: false,
          method: 'remote',
          removedFiles: 0,
          message: `SFTP cleanup failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    const client = new ftp.Client();
    try {
      await client.access(ftpAccessOptions(settings, port));
      let removed = 0;
      for (const rel of targets) {
        try {
          await client.remove(remote(rel));
          removed++;
        } catch {
          // File may already be absent
        }
      }
      client.close();
      db.clearPublishLedger(destination);
      return {
        success: true,
        method: 'remote',
        removedFiles: removed,
        message: `Removed ${removed} Webring Studio file(s) from ${settings.host}:${root || '/'}.`,
      };
    } catch (err: unknown) {
      client.close();
      return {
        success: false,
        method: 'remote',
        removedFiles: 0,
        message: `FTP cleanup failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * Queries a Community Relay Hub's `/api/ext/relay/v1/info` endpoint to verify that relay hosting
   * is enabled and read its quota / invite-code policy.
   */
  public async probeRelay(relayUrl: string): Promise<RelayInfoResult> {
    assertNetworkAllowed();
    const base = relayUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) {
      return { ok: false, message: 'Relay URL must start with https:// (or http:// for local testing).' };
    }
    try {
      const res = await fetch(`${base}/api/ext/relay/v1/info`, {
        headers: { Accept: 'application/json', 'User-Agent': 'webring-studio' },
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !data.relay) {
        return {
          ok: false,
          message: String(data.message || `Community Relay extension is not enabled at ${base} (HTTP ${res.status}).`),
        };
      }
      return {
        ok: true,
        baseUrl: String(data.baseUrl || base),
        requireInviteCode: Boolean(data.requireInviteCode),
        maxSlotBytes: Number(data.maxSlotBytes || 0),
        maxFileBytes: Number(data.maxFileBytes || 0),
        maxSlots: Number(data.maxSlots || 0),
        slotCount: Number(data.slotCount || 0),
      };
    } catch (err: unknown) {
      return {
        ok: false,
        message: `Could not reach relay at ${base}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * Sends an Ed25519-signed claim request to a Community Relay to reserve `/~<handle>/` for this
   * persona's Ed25519 public key.
   */
  public async claimRelaySlot(params: {
    relayUrl: string;
    handle: string;
    inviteCode?: string;
  }): Promise<RelayClaimResult> {
    assertNetworkAllowed();
    const base = params.relayUrl.trim().replace(/\/+$/, '');
    const handle = params.handle.trim().toLowerCase().replace(/^~+/, '');
    if (!/^https?:\/\//i.test(base)) {
      return { ok: false, message: 'Relay URL must start with https:// (or http:// for local testing).' };
    }
    if (!/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/.test(handle)) {
      return {
        ok: false,
        message: 'Handle must be 3–32 lowercase letters, digits, or hyphens (no leading/trailing hyphen).',
      };
    }
    const { publicKeyPem, privateKeyPem } = this.generator.database.getKeys();
    const payload = buildSignedRelayClaim({
      handle,
      publicKeyPem,
      privateKeyPem,
      inviteCode: params.inviteCode,
    });
    try {
      const res = await fetch(`${base}/api/ext/relay/v1/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'webring-studio',
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !data.ok) {
        return {
          ok: false,
          message: String(data.message || `Relay claim failed (HTTP ${res.status}).`),
        };
      }
      return {
        ok: true,
        alreadyClaimed: Boolean(data.alreadyClaimed),
        handle: String(data.handle || handle),
        did: String(data.did || ''),
        siteUrl: String(data.siteUrl || `${base}/${handle}`),
        quotaBytes: Number(data.quotaBytes || 0),
        usedBytes: Number(data.usedBytes || 0),
      };
    } catch (err: unknown) {
      return {
        ok: false,
        message: `Relay claim request failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * Publishes this persona's signed static site bundle to a Community Relay (`/api/ext/relay/v1/files`)
   * using delta sync + chunked Ed25519-signed batches.
   */
  public async publishToRelay(settings: PublishSettings, stagingDir: string): Promise<PublishResult> {
    assertNetworkAllowed();
    const base = (settings.relayUrl || '').trim().replace(/\/+$/, '');
    const handle = (settings.relayHandle || '').trim().toLowerCase().replace(/^~+/, '');
    if (!base || !handle) {
      return {
        success: false,
        mode: 'relay',
        destination: '',
        filesPublished: 0,
        message: 'Community Relay URL and handle are required.',
      };
    }

    const db = this.generator.database;
    const siteUrl = `${base}/${handle}`;
    // Auto-migrate any legacy `/~handle` Site URL saved before `~` was removed from relay URLs
    const currentSiteUrl = (db.getProfile().siteUrl || '').trim().replace(/\/+$/, '');
    if (currentSiteUrl.toLowerCase() === `${base}/~${handle}`.toLowerCase()) {
      db.updateProfile({ siteUrl });
    }
    const genResult = this.generator.generateToDirectory(stagingDir);
    const allStagedFiles = hashStagedFiles(stagingDir);
    // Community Relays serve static web assets + /.well-known/did.json only; skip Apache/GitHub-only
    // files (.htaccess, .nojekyll, CNAME, or any other dotfile) that relays intentionally reject.
    const files = new Map<string, string>();
    for (const [relPath, hash] of allStagedFiles) {
      const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
      if (normalized === 'CNAME') continue;
      const segments = normalized.split('/');
      const hasDisallowedDotfile = segments.some((seg, idx) => {
        if (!seg.startsWith('.')) return false;
        return !(idx === 0 && seg === '.well-known' && segments.length === 2 && segments[1] === 'did.json');
      });
      if (hasDisallowedDotfile) continue;
      files.set(normalized, hash);
    }
    const destinationKey = `relay:${base}|${handle}`;
    const ledger = db.getPublishLedger(destinationKey);
    const plan = planSync(files, ledger, []);
    const toUpload = plan.upload;
    const toRemove = plan.remove;

    if (toUpload.length === 0 && toRemove.length === 0) {
      this.generator.recordPublished(genResult.bundle);
      return {
        success: true,
        mode: 'relay',
        destination: siteUrl,
        filesPublished: 0,
        uploaded: 0,
        unchanged: plan.unchanged.length,
        removed: 0,
        message: `Community Relay (${siteUrl}) is already up to date (${plan.unchanged.length} files unchanged).`,
      };
    }

    const { publicKeyPem, privateKeyPem } = db.getKeys();
    const keyRotations = db.getKeyRotations();
    const MAX_BATCH_RAW_BYTES = 4 * 1024 * 1024; // ~5.5 MB base64 JSON per request

    const batches: Array<{ files: RelayUploadFileEntry[]; deletePaths: string[] }> = [];
    let currentFiles: RelayUploadFileEntry[] = [];
    let currentBytes = 0;

    for (const relPath of toUpload) {
      const fullPath = path.join(stagingDir, relPath);
      const raw = fs.readFileSync(fullPath);
      const sha256 = crypto.createHash('sha256').update(raw).digest('hex');
      const entry: RelayUploadFileEntry = {
        path: relPath,
        sha256,
        contentBase64: raw.toString('base64'),
      };
      if (currentFiles.length > 0 && currentBytes + raw.length > MAX_BATCH_RAW_BYTES) {
        batches.push({ files: currentFiles, deletePaths: [] });
        currentFiles = [];
        currentBytes = 0;
      }
      currentFiles.push(entry);
      currentBytes += raw.length;
    }
    if (currentFiles.length > 0 || toRemove.length > 0) {
      batches.push({ files: currentFiles, deletePaths: toRemove });
    }

    try {
      let totalUploaded = 0;
      let totalRemoved = 0;
      for (const batch of batches) {
        const payload = buildSignedRelayUpload({
          handle,
          files: batch.files,
          deletePaths: batch.deletePaths,
          privateKeyPem,
          publicKeyPem,
          keyRotations,
        });
        const res = await fetch(`${base}/api/ext/relay/v1/files`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'webring-studio',
          },
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok || !data.ok) {
          throw new Error(String(data.message || `Relay upload failed (HTTP ${res.status}).`));
        }
        totalUploaded += batch.files.length;
        totalRemoved += batch.deletePaths.length;
        for (const f of batch.files) {
          const hash = files.get(f.path);
          if (hash) db.setPublishLedgerEntry(destinationKey, f.path, hash);
        }
        for (const removed of batch.deletePaths) {
          db.setPublishLedgerEntry(destinationKey, removed, null);
        }
      }

      this.generator.recordPublished(genResult.bundle);
      const outcome = { uploaded: totalUploaded, unchanged: plan.unchanged.length, removed: totalRemoved };
      return {
        success: true,
        mode: 'relay',
        destination: siteUrl,
        filesPublished: totalUploaded,
        ...outcome,
        message: `Published to Community Relay (${siteUrl}): ${describeOutcome(outcome)}.`,
      };
    } catch (err: unknown) {
      return {
        success: false,
        mode: 'relay',
        destination: siteUrl,
        filesPublished: 0,
        message: `Community Relay publish failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * Removes previously published Studio files from a Community Relay slot when switching hosts.
   */
  public async unpublishRelay(settings: PublishSettings): Promise<UnpublishResult> {
    assertNetworkAllowed();
    const base = (settings.relayUrl || '').trim().replace(/\/+$/, '');
    const handle = (settings.relayHandle || '').trim().toLowerCase().replace(/^~+/, '');
    if (!base || !handle) {
      return { success: false, method: 'relay', removedFiles: 0, message: 'No Community Relay configured.' };
    }
    const db = this.generator.database;
    const destinationKey = `relay:${base}|${handle}`;
    const ledger = db.getPublishLedger(destinationKey);
    const deletePaths = [...ledger.keys()];
    if (deletePaths.length === 0) {
      return { success: true, method: 'relay', removedFiles: 0, message: 'No tracked relay files to remove.' };
    }
    const { publicKeyPem, privateKeyPem } = db.getKeys();
    const payload = buildSignedRelayUpload({
      handle,
      files: [],
      deletePaths,
      privateKeyPem,
      publicKeyPem,
      keyRotations: db.getKeyRotations(),
    });
    try {
      const res = await fetch(`${base}/api/ext/relay/v1/files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'webring-studio' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !data.ok) {
        return {
          success: false,
          method: 'relay',
          removedFiles: 0,
          message: String(data.message || `Relay cleanup failed (HTTP ${res.status}).`),
        };
      }
      for (const rel of deletePaths) {
        db.setPublishLedgerEntry(destinationKey, rel, null);
      }
      return {
        success: true,
        method: 'relay',
        removedFiles: Number(data.deleted ?? deletePaths.length),
        message: `Removed ${Number(data.deleted ?? deletePaths.length)} file(s) from Community Relay (${base}/${handle}).`,
      };
    } catch (err: unknown) {
      return {
        success: false,
        method: 'relay',
        removedFiles: 0,
        message: `Relay cleanup failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  private async githubRequest(
    token: string,
    urlPath: string,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET',
    body?: unknown,
    attempt = 1
  ): Promise<{ status: number; body: unknown }> {
    assertNetworkAllowed();
    const res = await fetch(`${GITHUB_API_BASE}${urlPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'webring-studio',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let parsed: unknown = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }

    const isRateLimited =
      res.status === 429 ||
      (res.status === 403 &&
        (res.headers.get('retry-after') ||
          res.headers.get('x-ratelimit-remaining') === '0' ||
          /rate limit/i.test(String((parsed as { message?: string }).message || ''))));

    if (isRateLimited && attempt < 5) {
      const retryAfterHeader = Number(res.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
        ? retryAfterHeader * 1000
        : 1000 * 2 ** attempt;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return this.githubRequest(token, urlPath, method, body, attempt + 1);
    }

    return { status: res.status, body: parsed };
  }

  /** Extracts GitHub's human-readable `message` field from a response body, if present. */
  private githubErrorDetail(body: unknown): string {
    const msg = (body as { message?: string } | null)?.message;
    return msg ? ` — ${msg}` : '';
  }
}
