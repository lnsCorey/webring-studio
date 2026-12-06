import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getGuildPreset, GUILD_PRESETS } from '../src/shared/guildPresets';
import { applyGuildPreset } from '../electron/services/guildPresetService';
import { PersonaManager } from '../electron/services/personaManager';

const tempDirs: string[] = [];
const managers: PersonaManager[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-guild-preset-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (managers.length) {
    try {
      managers.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('Knowledge Guild Onboarding Presets (Phase 3 / Epic 1)', () => {
  it('defines affirmative, workflow-first presets including Research Guild and TTRPG Lore Bible', () => {
    expect(GUILD_PRESETS.length).toBeGreaterThanOrEqual(4);
    const research = getGuildPreset('research-guild');
    expect(research?.publishLlmsTxt).toBe(true);
    expect(research?.starterTags).toEqual(
      expect.arrayContaining(['research', 'citation', 'source', 'verified'])
    );
    expect(research?.tagline).toContain('verified research archives');

    const ttrpg = getGuildPreset('ttrpg-guild');
    expect(ttrpg?.starterTags).toEqual(
      expect.arrayContaining(['lore', 'campaign', 'npc', 'session-notes'])
    );
    expect(ttrpg?.companionPersonas?.map((p) => p.label)).toEqual([
      '@gamemaster',
      '@lorekeeper',
    ]);
  });

  it('applies Investigative / Academic Guild preset non-destructively and enables /llms.txt', () => {
    const pm = new PersonaManager(createTempDir());
    managers.push(pm);
    const active = pm.getActiveContext();
    active.db.updateProfile({
      displayName: 'Dr. Rivera',
      bio: 'Existing bio should not be overwritten.',
      interests: ['climate'],
    });

    const res = applyGuildPreset(pm, {
      presetId: 'research-guild',
      createWorkspace: true,
    });

    expect(res.publishLlmsTxt).toBe(true);
    expect(res.workspaceId).toBeTruthy();
    expect(res.createdNoteId).toBeTruthy();

    const updatedProfile = pm.getActiveContext().db.getProfile();
    expect(updatedProfile.bio).toBe('Existing bio should not be overwritten.');
    expect(updatedProfile.publishSettings.publishLlmsTxt).toBe(true);
    expect(updatedProfile.interests).toEqual(
      expect.arrayContaining(['climate', 'research', 'citation', 'source', 'verified'])
    );

    // Re-applying is idempotent for starter memory note
    const res2 = applyGuildPreset(pm, {
      presetId: 'research-guild',
      createWorkspace: false,
    });
    expect(res2.createdNoteId).toBeUndefined();
    expect(res2.tagsAdded).toHaveLength(0);
  });

  it('applies TTRPG Campaign Lore Bible preset with Workspace and @gamemaster / @lorekeeper personas', () => {
    const pm = new PersonaManager(createTempDir());
    managers.push(pm);
    const originalId = pm.getActiveContext().persona.id;

    const res = applyGuildPreset(pm, {
      presetId: 'ttrpg-guild',
      createWorkspace: true,
      workspaceName: 'Sunless Citadel Campaign',
      createCompanionPersonas: true,
    });

    expect(res.workspaceName).toBe('Sunless Citadel Campaign');
    expect(res.createdPersonas).toHaveLength(2);
    expect(res.createdPersonas.map((p) => p.label)).toEqual(['@gamemaster', '@lorekeeper']);

    // Active persona should be restored to the original persona
    expect(pm.getActiveContext().persona.id).toBe(originalId);

    // All 3 personas (original + 2 companions) belong to the new Workspace
    const { workspaces } = pm.listWorkspaces();
    const ws = workspaces.find((w) => w.id === res.workspaceId);
    expect(ws?.personaCount).toBe(3);
  });
});
