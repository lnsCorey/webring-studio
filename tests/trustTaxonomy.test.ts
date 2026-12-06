import { describe, expect, it } from 'vitest';
import {
  classifyTrustLevel,
  formatUntrustedPeerEnvelope,
  getTrustModel,
  SYNDICATION_TRUST_DISCLOSURE,
  TrustLevel,
} from '../src/shared/trust';

describe('Trust Taxonomy & Degraded Trust Boundaries (Phase 1 / Epic 3)', () => {
  it('classifies Ed25519 verified peer items as native-verified with Solid Cryptographic Seal', () => {
    const model = classifyTrustLevel({ kind: 'peer', verifiedSignature: true });
    expect(model.level).toBe('native-verified');
    expect(model.tone).toBe('emerald');
    expect(model.icon).toBe('seal');
    expect(model.tooltip).toContain('Ed25519');
  });

  it('classifies unverified peer items and key mismatches as unverified-key-mismatch', () => {
    const unverified = classifyTrustLevel({ kind: 'peer', verifiedSignature: false });
    expect(unverified.level).toBe('unverified-key-mismatch');
    expect(unverified.tone).toBe('rose');
    expect(unverified.icon).toBe('alert');

    // Key change warning must always override a positive signature flag
    const mismatch = classifyTrustLevel({
      kind: 'peer',
      verifiedSignature: true,
      keyChangedWarning: true,
    });
    expect(mismatch.level).toBe('unverified-key-mismatch');
  });

  it('distinguishes Hub directory hints from verified peers', () => {
    const hint = classifyTrustLevel({ kind: 'hub', verifiedSignature: false });
    expect(hint.level).toBe('hub-hint');
    expect(hint.tone).toBe('sky');
    expect(hint.envelopeTag).toContain('UNTRUSTED_PEER_DATA');
    expect(hint.envelopeTag).toContain('HUB_HINT');

    const verifiedFriendOnHub = classifyTrustLevel({ kind: 'hub', verifiedSignature: true });
    expect(verifiedFriendOnHub.level).toBe('native-verified');
  });

  it('classifies ActivityPub and Bluesky bridges as amber Hollow Globe honor-system content', () => {
    const ap = classifyTrustLevel({ kind: 'activitypub', verifiedSignature: true });
    expect(ap.level).toBe('bridge-activitypub');
    expect(ap.tone).toBe('amber');
    expect(ap.icon).toBe('globe');
    expect(ap.tooltip).toContain('voluntary honor system');
    expect(ap.envelopeTag).toContain('BRIDGED_HONOR_SYSTEM');

    const bsky = classifyTrustLevel({ kind: 'bluesky', verifiedSignature: true });
    expect(bsky.level).toBe('bridge-atproto');
    expect(bsky.tone).toBe('amber');
    expect(bsky.icon).toBe('globe');
    expect(bsky.tooltip).toContain('voluntary honor system');
    expect(bsky.envelopeTag).toContain('ATPROTO');
  });

  it('formats explicit MCP untrusted peer envelopes for every trust level', () => {
    const levels: TrustLevel[] = [
      'native-verified',
      'hub-hint',
      'bridge-activitypub',
      'bridge-atproto',
      'unverified-key-mismatch',
    ];
    for (const lvl of levels) {
      const m = getTrustModel(lvl);
      const env = formatUntrustedPeerEnvelope(lvl, 'https://example.org');
      expect(env).toContain(m.envelopeTag);
      expect(env).toContain('https://example.org');
    }
  });

  it('provides explicit Delete(Tombstone) honor-system disclosure copy for syndication', () => {
    expect(SYNDICATION_TRUST_DISCLOSURE.shortNotice).toContain('Delete(Tombstone)');
    expect(SYNDICATION_TRUST_DISCLOSURE.activitypubNotice).toContain('Delete(Tombstone)');
    expect(SYNDICATION_TRUST_DISCLOSURE.blueskyNotice).toContain('honor-system');
  });
});
