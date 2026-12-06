import type { PageStructure, ProfileTheme, WorkspaceIntent } from './schema';

/**
 * Sovereign Knowledge Guild Starter Presets (Phase 3 / Epic 1).
 *
 * Shifts onboarding from generic cryptographic chores to affirmative,
 * workflow-first starter templates built on existing Studio primitives
 * (Workspaces, /llms.txt, tags, multi-column layouts, and private memory notes).
 */

export type GuildPresetId =
  | 'research-guild'
  | 'ttrpg-guild'
  | 'agent-dev-guild'
  | 'personal-web';

export interface GuildCompanionPersonaTemplate {
  label: string;
  displayName: string;
  bio: string;
}

export interface GuildPresetDefinition {
  id: GuildPresetId;
  name: string;
  badge: string;
  tagline: string;
  description: string;
  workspaceIntent: WorkspaceIntent;
  defaultWorkspaceName: string;
  workspaceColor: string;
  publishLlmsTxt: boolean;
  starterTags: string[];
  suggestedTheme: ProfileTheme;
  suggestedStructure: PageStructure;
  bioPlaceholder: string;
  companionPersonas?: GuildCompanionPersonaTemplate[];
  starterMemoryNote?: {
    title: string;
    content: string;
    tags: string[];
  };
}

export const GUILD_PRESETS: GuildPresetDefinition[] = [
  {
    id: 'research-guild',
    name: 'Investigative & Academic Guild',
    badge: 'Research',
    tagline: 'Cryptographically verified research archives & shared citations.',
    description:
      'Pre-configures #research, #citation, #source, and #verified tags, enables static /llms.txt for AI-ready public indexing, and adds a source-verification working note.',
    workspaceIntent: 'community',
    defaultWorkspaceName: 'Research Archive',
    workspaceColor: '#0ea5e9',
    publishLlmsTxt: true,
    starterTags: ['research', 'citation', 'source', 'verified'],
    suggestedTheme: 'minimal-zine',
    suggestedStructure: 'sidebar-right',
    bioPlaceholder: 'Investigative researcher archiving primary sources and field citations.',
    starterMemoryNote: {
      title: 'Guild Source Verification Checklist',
      content: [
        '### Verification Protocol',
        '- Pin primary peer keys directly via Ed25519 TOFU (`Verified Ed25519`).',
        '- Treat Webring Hub listings and bridged ActivityPub/Bluesky replies as unverified leads until corroborated.',
        '- Tag published briefs with `#research`, `#citation`, `#source`, and `#verified` so peers and `/llms.txt` index them cleanly.',
      ].join('\n'),
      tags: ['working-note', 'research', 'citation', 'verified'],
    },
  },
  {
    id: 'ttrpg-guild',
    name: 'TTRPG Campaign Lore Bible',
    badge: 'Worldbuilding',
    tagline: 'Decentralized campaign bibles & multi-persona co-creation.',
    description:
      'Sets up a campaign Workspace with #lore, #campaign, #npc, and #session-notes tags, a sidebar lore layout, and optional Game Master & Lorekeeper companion personas.',
    workspaceIntent: 'hobby',
    defaultWorkspaceName: 'Campaign Lore Bible',
    workspaceColor: '#a855f7',
    publishLlmsTxt: false,
    starterTags: ['lore', 'campaign', 'npc', 'session-notes'],
    suggestedTheme: 'cozy-scrapbook',
    suggestedStructure: 'sidebar-left',
    bioPlaceholder: 'Chronicling factions, NPCs, maps, and session recaps for our tabletop campaign.',
    companionPersonas: [
      {
        label: '@gamemaster',
        displayName: 'Game Master',
        bio: 'Session recaps, encounter hooks, and canon rulings for the campaign.',
      },
      {
        label: '@lorekeeper',
        displayName: 'Lorekeeper',
        bio: 'In-world histories, NPC dossiers, faction timelines, and cross-referenced lore.',
      },
    ],
    starterMemoryNote: {
      title: 'Campaign Canon & Session Notes Template',
      content: [
        '### Session Log Format',
        '- **Session # / Date**: ',
        '- **Key NPCs & Locations**: Tag with `#npc` and `#lore`.',
        '- **Open Plot Threads**: Keep GM-only secrets here in Private Memory Notes — they never export to your public campaign site.',
      ].join('\n'),
      tags: ['working-note', 'lore', 'campaign', 'session-notes'],
    },
  },
  {
    id: 'agent-dev-guild',
    name: 'Agentic Dev Team',
    badge: 'Engineering',
    tagline: 'Local-first engineering logs, shared memory & human-steered AI agents.',
    description:
      'Configures an Agent Dev Workspace with /llms.txt enabled, #architecture and #devlog tags, and human-in-the-loop steering readiness.',
    workspaceIntent: 'agent-dev',
    defaultWorkspaceName: 'Engineering Guild',
    workspaceColor: '#6366f1',
    publishLlmsTxt: true,
    starterTags: ['architecture', 'devlog', 'decision', 'release'],
    suggestedTheme: 'cyber-terminal',
    suggestedStructure: 'sidebar-right',
    bioPlaceholder: 'Building local-first tools with human-steered AI agents and signed devlogs.',
  },
  {
    id: 'personal-web',
    name: 'Sovereign Personal Site',
    badge: 'Personal',
    tagline: 'Your own corner of the web — posts, photos, and friends you choose.',
    description:
      'A clean, lightweight personal site with simple tags, zero extra workspace chrome, and full ownership of your posts and photo albums.',
    workspaceIntent: 'social',
    defaultWorkspaceName: 'Personal Space',
    workspaceColor: '#10b981',
    publishLlmsTxt: false,
    starterTags: ['indieweb', 'notes', 'photos'],
    suggestedTheme: 'neo-webring',
    suggestedStructure: 'single',
    bioPlaceholder: 'Gardener, film photographer, tinkerer.',
  },
];

export function isGuildPresetId(value: unknown): value is GuildPresetId {
  return typeof value === 'string' && GUILD_PRESETS.some((p) => p.id === value);
}

export function getGuildPreset(id: string): GuildPresetDefinition | undefined {
  return GUILD_PRESETS.find((p) => p.id === id);
}
