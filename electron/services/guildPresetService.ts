import { PersonaManager } from './personaManager';
import {
  getGuildPreset,
  GuildPresetId,
} from '../../src/shared/guildPresets';

export interface ApplyGuildPresetInput {
  presetId: GuildPresetId;
  createWorkspace?: boolean;
  workspaceName?: string;
  createCompanionPersonas?: boolean;
}

export interface ApplyGuildPresetResult {
  presetId: GuildPresetId;
  presetName: string;
  publishLlmsTxt: boolean;
  tagsAdded: string[];
  workspaceId?: string;
  workspaceName?: string;
  createdPersonas: Array<{ id: string; label: string; displayName: string }>;
  createdNoteId?: string;
}

/**
 * Non-destructively applies a Knowledge Guild Starter Preset to the active persona
 * (and optionally creates a Workspace and companion personas).
 */
export function applyGuildPreset(
  personaManager: PersonaManager,
  input: ApplyGuildPresetInput
): ApplyGuildPresetResult {
  const preset = getGuildPreset(input.presetId);
  if (!preset) {
    throw new Error(`Unknown guild preset: ${String(input.presetId)}`);
  }

  const activeCtx = personaManager.getActiveContext();
  const activePersonaId = activeCtx.persona.id;
  const profile = activeCtx.db.getProfile();

  // 1. Merge starter tags into profile.interests non-destructively
  const existingInterests = Array.isArray(profile.interests) ? profile.interests : [];
  const lowerExisting = new Set(existingInterests.map((t) => t.trim().toLowerCase()));
  const tagsAdded: string[] = [];
  const mergedInterests = [...existingInterests];
  for (const tag of preset.starterTags) {
    const clean = tag.trim().toLowerCase();
    if (clean && !lowerExisting.has(clean)) {
      lowerExisting.add(clean);
      mergedInterests.push(clean);
      tagsAdded.push(clean);
    }
  }

  // 2. Update profile publishSettings (/llms.txt) + interests + suggested layout structure
  const currentAppearance = profile.appearance || {};
  activeCtx.db.updateProfile({
    interests: mergedInterests,
    theme: profile.theme || preset.suggestedTheme,
    appearance: {
      ...currentAppearance,
      pageStructure: currentAppearance.pageStructure || preset.suggestedStructure,
    },
    publishSettings: {
      ...profile.publishSettings,
      publishLlmsTxt: preset.publishLlmsTxt
        ? true
        : Boolean(profile.publishSettings.publishLlmsTxt),
    },
  });

  // 3. Optional starter private memory note (idempotent by title)
  let createdNoteId: string | undefined;
  if (preset.starterMemoryNote) {
    const existingNotes = activeCtx.db.listMemoryNotes({ limit: 200 });
    const alreadyExists = existingNotes.some(
      (n) => n.title.trim().toLowerCase() === preset.starterMemoryNote!.title.trim().toLowerCase()
    );
    if (!alreadyExists) {
      const note = activeCtx.db.createMemoryNote({
        title: preset.starterMemoryNote.title,
        content: preset.starterMemoryNote.content,
        tags: preset.starterMemoryNote.tags,
        authorKind: 'human',
        pinned: true,
      });
      createdNoteId = note.id;
    }
  }

  // 4. Optional Workspace creation & companion persona scaffolding
  let workspaceId: string | undefined;
  let workspaceName: string | undefined;
  const createdPersonas: Array<{ id: string; label: string; displayName: string }> = [];

  const shouldCreateWorkspace =
    input.createWorkspace ?? (preset.id !== 'personal-web');

  if (shouldCreateWorkspace) {
    const targetName = (input.workspaceName || '').trim() || preset.defaultWorkspaceName;
    const wsRes = personaManager.createWorkspace({
      name: targetName,
      intent: preset.workspaceIntent,
      description: preset.tagline,
      color: preset.workspaceColor,
      memberPersonaIds: [activePersonaId],
    });
    const ws = wsRes.created;
    workspaceId = ws.id;
    workspaceName = ws.name;

    if (input.createCompanionPersonas && preset.companionPersonas?.length) {
      const existingLabels = new Set(
        personaManager.listPersonas().personas.map((p) => p.label.trim().toLowerCase())
      );
      for (const comp of preset.companionPersonas) {
        if (existingLabels.has(comp.label.trim().toLowerCase())) continue;
        personaManager.createPersona({
          label: comp.label,
          displayName: comp.displayName,
          bio: comp.bio,
          workspaceIds: [ws.id],
        });
        const newlyCreated = personaManager.getActiveContext();
        newlyCreated.db.updateProfile({
          interests: [...preset.starterTags],
          publishSettings: {
            ...newlyCreated.db.getProfile().publishSettings,
            publishLlmsTxt: preset.publishLlmsTxt,
          },
        });
        createdPersonas.push({
          id: newlyCreated.persona.id,
          label: newlyCreated.persona.label,
          displayName: newlyCreated.persona.displayName,
        });
      }
      // Restore the originally active persona so the user isn't unexpectedly switched away
      personaManager.switchPersona(activePersonaId);
    }
  }

  return {
    presetId: preset.id,
    presetName: preset.name,
    publishLlmsTxt: preset.publishLlmsTxt,
    tagsAdded,
    workspaceId,
    workspaceName,
    createdPersonas,
    createdNoteId,
  };
}
