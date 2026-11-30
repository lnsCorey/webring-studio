import { describe, it, expect, afterEach } from 'vitest';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { KeyCipher } from '../electron/security/keyVault';
import { StudioDatabase } from '../electron/db/database';
import {
  buildDidDocument,
  createKeyRotationCertificate,
  createSocialRecoveryPolicy,
  createSocialRecoveryRequest,
  generateIdentityKeyPair,
  signSocialRecoveryAsGuardian,
  siteUrlToDidWeb,
  SocialRecoveryCertificate,
  verifyKeyRotationChain,
  verifySocialRecoveryCertificate,
} from '../src/shared/schema';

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
      // ignore cleanup error
    }
  }
});

describe('M-of-N Social Recovery Protocol (Phase C)', () => {
  const aliceUrl = 'https://alice.example.com';
  const aliceDid = siteUrlToDidWeb(aliceUrl);

  function setupGuardians() {
    const g1 = { siteUrl: 'https://bob.example.com', keys: generateIdentityKeyPair() };
    const g2 = { siteUrl: 'https://carol.example.com', keys: generateIdentityKeyPair() };
    const g3 = { siteUrl: 'https://dave.example.com', keys: generateIdentityKeyPair() };
    const rogue = { siteUrl: 'https://mallory.example.com', keys: generateIdentityKeyPair() };
    return { g1, g2, g3, rogue };
  }

  it('verifies a valid 2-of-3 SocialRecoveryCertificate and advances TOFU chain', () => {
    const oldKeys = generateIdentityKeyPair();
    const newKeys = generateIdentityKeyPair();
    const { g1, g2, g3 } = setupGuardians();

    const policy = createSocialRecoveryPolicy({
      siteUrl: aliceUrl,
      threshold: 2,
      guardians: [
        { did: siteUrlToDidWeb(g1.siteUrl), siteUrl: g1.siteUrl, publicKeyPem: g1.keys.publicKeyPem, publicKeyFingerprint: '', displayName: 'Bob' },
        { did: siteUrlToDidWeb(g2.siteUrl), siteUrl: g2.siteUrl, publicKeyPem: g2.keys.publicKeyPem, publicKeyFingerprint: '', displayName: 'Carol' },
        { did: siteUrlToDidWeb(g3.siteUrl), siteUrl: g3.siteUrl, publicKeyPem: g3.keys.publicKeyPem, publicKeyFingerprint: '', displayName: 'Dave' },
      ],
      ownerPrivateKeyPem: oldKeys.privateKeyPem,
    });

    const req = createSocialRecoveryRequest({
      siteUrl: aliceUrl,
      oldPublicKeyPem: oldKeys.publicKeyPem,
      newPublicKeyPem: newKeys.publicKeyPem,
    });

    const sig1 = signSocialRecoveryAsGuardian({
      request: req,
      guardianSiteUrl: g1.siteUrl,
      guardianPublicKeyPem: g1.keys.publicKeyPem,
      guardianPrivateKeyPem: g1.keys.privateKeyPem,
    });
    const sig3 = signSocialRecoveryAsGuardian({
      request: req,
      guardianSiteUrl: g3.siteUrl,
      guardianPublicKeyPem: g3.keys.publicKeyPem,
      guardianPrivateKeyPem: g3.keys.privateKeyPem,
    });

    const cert: SocialRecoveryCertificate = {
      type: 'webring-social-recovery',
      did: aliceDid,
      siteUrl: aliceUrl,
      oldPublicKeyPem: oldKeys.publicKeyPem,
      newPublicKeyPem: newKeys.publicKeyPem,
      requestedAt: req.requestedAt,
      policy,
      signatures: [sig1, sig3],
    };

    expect(
      verifySocialRecoveryCertificate({
        cert,
        did: aliceDid,
        siteUrl: aliceUrl,
        pinnedPublicKeyPem: oldKeys.publicKeyPem,
      })
    ).toBe(true);
    expect(
      verifyKeyRotationChain({
        did: aliceDid,
        siteUrl: aliceUrl,
        pinnedPublicKeyPem: oldKeys.publicKeyPem,
        targetPublicKeyPem: newKeys.publicKeyPem,
        certificates: [cert],
      })
    ).toBe(true);

    // Subsequent standard key rotation after social recovery also chains cleanly
    const thirdKeys = generateIdentityKeyPair();
    const normalRot = createKeyRotationCertificate({
      siteUrl: aliceUrl,
      oldPublicKeyPem: newKeys.publicKeyPem,
      oldPrivateKeyPem: newKeys.privateKeyPem,
      newPublicKeyPem: thirdKeys.publicKeyPem,
    });
    expect(
      verifyKeyRotationChain({
        did: aliceDid,
        siteUrl: aliceUrl,
        pinnedPublicKeyPem: oldKeys.publicKeyPem,
        targetPublicKeyPem: thirdKeys.publicKeyPem,
        certificates: [cert, normalRot],
      })
    ).toBe(true);
  });

  it('rejects under-threshold (1-of-3), duplicate guardian signatures, forged policy, and rogue guardians', () => {
    const oldKeys = generateIdentityKeyPair();
    const newKeys = generateIdentityKeyPair();
    const { g1, g2, g3, rogue } = setupGuardians();

    const policy = createSocialRecoveryPolicy({
      siteUrl: aliceUrl,
      threshold: 2,
      guardians: [
        { did: siteUrlToDidWeb(g1.siteUrl), siteUrl: g1.siteUrl, publicKeyPem: g1.keys.publicKeyPem, publicKeyFingerprint: '' },
        { did: siteUrlToDidWeb(g2.siteUrl), siteUrl: g2.siteUrl, publicKeyPem: g2.keys.publicKeyPem, publicKeyFingerprint: '' },
        { did: siteUrlToDidWeb(g3.siteUrl), siteUrl: g3.siteUrl, publicKeyPem: g3.keys.publicKeyPem, publicKeyFingerprint: '' },
      ],
      ownerPrivateKeyPem: oldKeys.privateKeyPem,
    });

    const req = createSocialRecoveryRequest({
      siteUrl: aliceUrl,
      oldPublicKeyPem: oldKeys.publicKeyPem,
      newPublicKeyPem: newKeys.publicKeyPem,
    });

    const sig1 = signSocialRecoveryAsGuardian({
      request: req,
      guardianSiteUrl: g1.siteUrl,
      guardianPublicKeyPem: g1.keys.publicKeyPem,
      guardianPrivateKeyPem: g1.keys.privateKeyPem,
    });
    const rogueSig = signSocialRecoveryAsGuardian({
      request: req,
      guardianSiteUrl: rogue.siteUrl,
      guardianPublicKeyPem: rogue.keys.publicKeyPem,
      guardianPrivateKeyPem: rogue.keys.privateKeyPem,
    });

    const baseCert: SocialRecoveryCertificate = {
      type: 'webring-social-recovery',
      did: aliceDid,
      siteUrl: aliceUrl,
      oldPublicKeyPem: oldKeys.publicKeyPem,
      newPublicKeyPem: newKeys.publicKeyPem,
      requestedAt: req.requestedAt,
      policy,
      signatures: [sig1],
    };

    // 1. Under threshold (1 of 2 required)
    expect(
      verifySocialRecoveryCertificate({
        cert: baseCert,
        did: aliceDid,
        siteUrl: aliceUrl,
        pinnedPublicKeyPem: oldKeys.publicKeyPem,
      })
    ).toBe(false);

    // 2. Duplicate guardian signature from same guardian
    expect(
      verifySocialRecoveryCertificate({
        cert: { ...baseCert, signatures: [sig1, sig1] },
        did: aliceDid,
        siteUrl: aliceUrl,
        pinnedPublicKeyPem: oldKeys.publicKeyPem,
      })
    ).toBe(false);

    // 3. Unauthorized rogue guardian + 1 valid guardian
    expect(
      verifySocialRecoveryCertificate({
        cert: { ...baseCert, signatures: [sig1, rogueSig] },
        did: aliceDid,
        siteUrl: aliceUrl,
        pinnedPublicKeyPem: oldKeys.publicKeyPem,
      })
    ).toBe(false);

    // 4. Forged policy signed by attacker instead of oldKeys
    const forgedPolicy = createSocialRecoveryPolicy({
      siteUrl: aliceUrl,
      threshold: 1,
      guardians: [
        { did: siteUrlToDidWeb(rogue.siteUrl), siteUrl: rogue.siteUrl, publicKeyPem: rogue.keys.publicKeyPem, publicKeyFingerprint: '' },
      ],
      ownerPrivateKeyPem: rogue.keys.privateKeyPem,
    });
    expect(
      verifySocialRecoveryCertificate({
        cert: { ...baseCert, policy: forgedPolicy, signatures: [rogueSig] },
        did: aliceDid,
        siteUrl: aliceUrl,
        pinnedPublicKeyPem: oldKeys.publicKeyPem,
      })
    ).toBe(false);
  });

  it('embeds recoveryPolicy in did.json and completes end-to-end DB workflow across replacement device & peer TOFU pin', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-social-recovery-'));
    tempDirs.push(tmpDir);

    // Alice's original laptop
    const aliceOldDb = new StudioDatabase(tmpDir, 'alice-old.sqlite', {
      keyCipher: makeMockMachineCipher('alice-old-laptop'),
    });
    aliceOldDb.updateProfile({ displayName: 'Alice', siteUrl: aliceUrl });
    const aliceOldKeys = aliceOldDb.getKeys();

    // Two guardian friends (Bob & Carol)
    const bobDb = new StudioDatabase(tmpDir, 'bob.sqlite', {
      keyCipher: makeMockMachineCipher('bob-laptop'),
    });
    bobDb.updateProfile({ displayName: 'Bob', siteUrl: 'https://bob.example.com' });
    const bobKeys = bobDb.getKeys();

    const carolDb = new StudioDatabase(tmpDir, 'carol.sqlite', {
      keyCipher: makeMockMachineCipher('carol-laptop'),
    });
    carolDb.updateProfile({ displayName: 'Carol', siteUrl: 'https://carol.example.com' });
    const carolKeys = carolDb.getKeys();

    // Alice adds Bob & Carol as friends with pinned keys
    aliceOldDb.addOrUpdateFriend({
      displayName: 'Bob',
      handle: 'bob',
      siteUrl: 'https://bob.example.com',
      did: siteUrlToDidWeb('https://bob.example.com'),
      pinnedPublicKeyPem: bobKeys.publicKeyPem,
      keyStatus: 'pinned',
      visibility: 'public',
    });
    aliceOldDb.addOrUpdateFriend({
      displayName: 'Carol',
      handle: 'carol',
      siteUrl: 'https://carol.example.com',
      did: siteUrlToDidWeb('https://carol.example.com'),
      pinnedPublicKeyPem: carolKeys.publicKeyPem,
      keyStatus: 'pinned',
      visibility: 'public',
    });

    // Alice configures a 2-of-2 recovery policy
    const policy = aliceOldDb.setSocialRecoveryPolicy(2, [
      'https://bob.example.com',
      'https://carol.example.com',
    ]);
    expect(policy.threshold).toBe(2);
    expect(policy.guardians).toHaveLength(2);

    // Verify did.json includes recoveryPolicy
    const didDoc = buildDidDocument(aliceUrl, aliceOldKeys.publicKeyPem, undefined, undefined, undefined, policy);
    expect(didDoc.recoveryPolicy?.threshold).toBe(2);

    // Bob previously pinned Alice's old key
    expect(bobDb.pinSiteKey(aliceUrl, aliceDid, aliceOldKeys.publicKeyPem)).toBe('pinned');

    // --- Disaster strikes! Alice gets a brand-new laptop with a brand-new key ---
    const aliceNewDb = new StudioDatabase(tmpDir, 'alice-new.sqlite', {
      keyCipher: makeMockMachineCipher('alice-new-laptop'),
    });
    aliceNewDb.updateProfile({ displayName: 'Alice', siteUrl: aliceUrl });
    const aliceNewKeys = aliceNewDb.getKeys();

    // Alice creates a recovery request on her new laptop
    const req = aliceNewDb.createSocialRecoveryRequestForLostKey(aliceOldKeys.publicKeyPem);

    // Bob and Carol each co-sign Alice's request in their own Studio instances
    const bobSig = bobDb.coSignFriendRecoveryRequest(req);
    const carolSig = carolDb.coSignFriendRecoveryRequest(req);

    // Alice assembles and applies the SocialRecoveryCertificate
    const cert: SocialRecoveryCertificate = {
      type: 'webring-social-recovery',
      did: req.did,
      siteUrl: req.siteUrl,
      oldPublicKeyPem: req.oldPublicKeyPem,
      newPublicKeyPem: req.newPublicKeyPem,
      requestedAt: req.requestedAt,
      policy,
      signatures: [bobSig, carolSig],
    };

    const applied = aliceNewDb.applySocialRecoveryCertificate(cert);
    expect(applied.rotationCount).toBe(1);
    expect(aliceNewDb.getKeyRotations()).toHaveLength(1);

    // When Bob next crawls Alice's site, pinSiteKey advances automatically via the SocialRecoveryCertificate!
    const pinResult = bobDb.pinSiteKey(aliceUrl, aliceDid, aliceNewKeys.publicKeyPem, aliceNewDb.getKeyRotations());
    expect(pinResult).toBe('pinned');
    expect(bobDb.getSiteKey(aliceUrl)?.publicKeyPem.trim()).toBe(aliceNewKeys.publicKeyPem.trim());

    aliceOldDb.close();
    aliceNewDb.close();
    bobDb.close();
    carolDb.close();
  });
});
