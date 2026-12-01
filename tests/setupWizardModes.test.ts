import { describe, it, expect, afterEach } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { KeyCipher } from '../electron/security/keyVault';
import { StudioDatabase } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import { SitePublisher } from '../electron/services/publisher';
import { getSetupStatus, publishGitHubSite } from '../electron/services/setupService';
import type { ActivePersonaContext } from '../electron/services/personaManager';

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
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function makeCtx(tmpDir: string): ActivePersonaContext {
  const db = new StudioDatabase(tmpDir, 'persona.sqlite', {
    keyCipher: makeMockMachineCipher('setup-modes-test'),
  });
  const siteGenerator = new StaticSiteGenerator(db);
  const sitePublisher = new SitePublisher(siteGenerator);
  return {
    persona: { id: 'default', label: 'Default', dbFile: 'persona.sqlite', createdAt: new Date().toISOString() },
    db,
    siteGenerator,
    sitePublisher,
  } as unknown as ActivePersonaContext;
}

describe('Multi-Mode Setup Wizard (Relay / GitHub Pages / Personal Web Host)', () => {
  it('defaults brand-new personas to Community Relay (Easy) and tracks Relay progress', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-setup-relay-'));
    tempDirs.push(tmpDir);
    const ctx = makeCtx(tmpDir);

    const initial = await getSetupStatus(ctx);
    expect(initial.deployMethod).toBe('relay');
    expect(initial.nextStep).toBe('profile');
    expect(initial.steps.find((s) => s.id === 'github')?.title).toBe('Community Relay');

    // Save profile + claim relay slot
    ctx.db.updateProfile({
      displayName: 'Alex',
      siteUrl: 'https://hub.example.com/alex',
      publishSettings: {
        deployMethod: 'relay',
        relayUrl: 'https://hub.example.com',
        relayHandle: 'alex',
      },
    });
    const afterClaim = await getSetupStatus(ctx);
    expect(afterClaim.deployMethod).toBe('relay');
    expect(afterClaim.steps.find((s) => s.id === 'profile')?.state).toBe('done');
    expect(afterClaim.steps.find((s) => s.id === 'github')?.state).toBe('done');
    expect(afterClaim.steps.find((s) => s.id === 'site')?.state).toBe('done');
    expect(afterClaim.nextStep).toBe('published');

    // publishGitHubSite dispatches to relay when deployMethod === 'relay'
    let publishCalled = false;
    const pubRes = await publishGitHubSite(
      ctx,
      { userDataDir: tmpDir, tempDir: tmpDir },
      {
        publish: async () => {
          publishCalled = true;
          return { success: true, mode: 'relay', destination: 'https://hub.example.com/alex', filesPublished: 5, message: 'ok' };
        },
      }
    );
    expect(publishCalled).toBe(true);
    expect(pubRes.success).toBe(true);
    expect(pubRes.mode).toBe('relay');

    ctx.db.close();
  });

  it('tracks Personal Web Host (Advanced) progress and dispatches remote publish', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-setup-remote-'));
    tempDirs.push(tmpDir);
    const ctx = makeCtx(tmpDir);

    ctx.db.updateProfile({
      displayName: 'Jordan',
      siteUrl: 'https://jordan.example.org',
      publishSettings: {
        deployMethod: 'remote',
        protocol: 'sftp',
        host: 'sftp.jordan.example.org',
        port: 22,
        username: 'jordan',
        remotePath: '/public_html',
      },
    });

    const status = await getSetupStatus(ctx);
    expect(status.deployMethod).toBe('remote');
    expect(status.steps.find((s) => s.id === 'github')?.title).toBe('Personal Web Host');
    expect(status.steps.find((s) => s.id === 'github')?.state).toBe('done');
    expect(status.steps.find((s) => s.id === 'site')?.state).toBe('done');
    expect(status.nextStep).toBe('published');

    ctx.db.close();
  });

  it('preserves GitHub Pages (Intermediate) mode for personas with GitHub configured', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-setup-gh-'));
    tempDirs.push(tmpDir);
    const ctx = makeCtx(tmpDir);

    ctx.db.updateProfile({
      displayName: 'Sam',
      publishSettings: {
        deployMethod: 'github',
        githubOwner: 'samdev',
        githubRepo: 'samdev.github.io',
        githubToken: 'ghp_test_token',
      },
    });

    const status = await getSetupStatus(ctx, { checkGitHub: false });
    expect(status.deployMethod).toBe('github');
    expect(status.steps.find((s) => s.id === 'github')?.title).toBe('Connect GitHub');
    expect(status.steps.find((s) => s.id === 'github')?.state).toBe('done');

    ctx.db.close();
  });
});
