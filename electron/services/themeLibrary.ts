import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  Appearance,
  SavedSiteTheme,
  SITE_THEME_PACKAGE_FORMAT,
  SITE_THEME_PACKAGE_VERSION,
  SiteThemePackage,
  SiteThemePackageSchema,
  VisualAppearance,
  VisualAppearanceSchema,
} from '../../src/shared/schema';

export const SAVED_THEMES_FILE = 'saved-themes.json';

/**
 * Curated holistic visual presets + built-in classic/social visual skins in one unified catalog.
 */
export const BUILT_IN_SITE_THEMES: SavedSiteTheme[] = [
  // 7 Curated Visual Presets
  {
    id: 'preset-high-contrast',
    name: 'High-Contrast Accessible',
    description: 'WCAG AAA contrast (7:1+), crisp high-visibility borders, and comfortable typography.',
    category: 'curated',
    appearance: {
      pageBg: '#000000',
      surfaceBg: '#0b0f19',
      headerBg: '#0b0f19',
      textColor: '#ffffff',
      mutedTextColor: '#e2e8f0',
      borderColor: '#ffffff',
      accent: '#38bdf8',
      linkColor: '#7dd3fc',
      font: 'sans',
      headingFont: 'sans',
      fontSize: 'comfortable',
      density: 'spacious',
      corners: 'rounded',
      borderWidth: 'medium',
      shadow: 'none',
      surface: 'card',
      background: 'theme',
    },
  },
  {
    id: 'preset-team-clean-slate',
    name: 'Team Clean Slate',
    description: 'Crisp neutral slate & indigo palette built for standardized team and professional profiles.',
    category: 'curated',
    appearance: {
      pageBg: '#f1f5f9',
      surfaceBg: '#ffffff',
      headerBg: '#ffffff',
      textColor: '#0f172a',
      mutedTextColor: '#475569',
      borderColor: '#cbd5e1',
      accent: '#4f46e5',
      linkColor: '#4338ca',
      font: 'sans',
      headingFont: 'sans',
      fontSize: 'default',
      density: 'balanced',
      corners: 'rounded',
      borderWidth: 'thin',
      shadow: 'subtle',
      surface: 'card',
      background: 'theme',
    },
  },
  {
    id: 'preset-editorial-ink',
    name: 'Editorial Ink',
    description: 'Warm archival paper with deep charcoal ink and serif display headings.',
    category: 'curated',
    appearance: {
      pageBg: '#faf8f4',
      surfaceBg: '#ffffff',
      headerBg: '#f5f0e6',
      textColor: '#1c1917',
      mutedTextColor: '#57534e',
      borderColor: '#d6d3d1',
      accent: '#9a3412',
      linkColor: '#9a3412',
      font: 'sans',
      headingFont: 'serif',
      fontSize: 'comfortable',
      density: 'spacious',
      corners: 'sharp',
      borderWidth: 'thin',
      shadow: 'none',
      surface: 'card',
      background: 'theme',
    },
  },
  {
    id: 'preset-midnight-cyan',
    name: 'Midnight Cyan',
    description: 'Deep navy gradient canvas with translucent slate surfaces and electric cyan accents.',
    category: 'curated',
    appearance: {
      pageBg: '#090d16',
      pageBgSecondary: '#0f172a',
      surfaceBg: '#111827',
      headerBg: '#0f172a',
      textColor: '#f8fafc',
      mutedTextColor: '#94a3b8',
      borderColor: '#1e293b',
      accent: '#22d3ee',
      linkColor: '#67e8f9',
      font: 'sans',
      headingFont: 'sans',
      fontSize: 'default',
      density: 'balanced',
      corners: 'rounded',
      borderWidth: 'thin',
      shadow: 'elevated',
      surface: 'card',
      background: 'gradient',
    },
  },
  {
    id: 'preset-newspaper',
    name: 'Newspaper',
    description: 'Classic broadsheet newsprint with sharp ink rules and timeless serif typography.',
    category: 'curated',
    appearance: {
      pageBg: '#f4f1ea',
      surfaceBg: '#fbf9f5',
      headerBg: '#ece7dc',
      textColor: '#141414',
      mutedTextColor: '#4a4a4a',
      borderColor: '#262626',
      accent: '#8b1e1e',
      linkColor: '#1d4ed8',
      font: 'serif',
      headingFont: 'serif',
      fontSize: 'default',
      density: 'compact',
      corners: 'sharp',
      borderWidth: 'thin',
      shadow: 'none',
      surface: 'card',
      background: 'theme',
    },
  },
  {
    id: 'preset-whiteboard',
    name: 'Whiteboard',
    description: 'Bright dry-erase white canvas with cool slate borders and marker-blue highlights.',
    category: 'curated',
    appearance: {
      pageBg: '#ffffff',
      surfaceBg: '#f8fafc',
      headerBg: '#ffffff',
      textColor: '#0f172a',
      mutedTextColor: '#475569',
      borderColor: '#cbd5e1',
      accent: '#2563eb',
      linkColor: '#1d4ed8',
      font: 'rounded',
      headingFont: 'rounded',
      fontSize: 'default',
      density: 'balanced',
      corners: 'soft',
      borderWidth: 'thin',
      shadow: 'none',
      surface: 'card',
      background: 'theme',
    },
  },
  {
    id: 'preset-chalkboard',
    name: 'Chalkboard',
    description: 'Matte slate-green blackboard with chalk-white text and warm chalk-yellow accents.',
    category: 'curated',
    appearance: {
      pageBg: '#1a2822',
      surfaceBg: '#22342c',
      headerBg: '#16221d',
      textColor: '#f1f5f0',
      mutedTextColor: '#b8c7be',
      borderColor: '#4b6358',
      accent: '#facc15',
      linkColor: '#fde047',
      font: 'rounded',
      headingFont: 'rounded',
      fontSize: 'default',
      density: 'balanced',
      corners: 'rounded',
      borderWidth: 'medium',
      shadow: 'none',
      surface: 'card',
      background: 'theme',
    },
  },

  // Classic Built-In Skins
  {
    id: 'builtin-neo-webring',
    name: 'Neo Webring',
    description: 'Classic dark slate cards with vibrant indigo accents.',
    category: 'classic',
    recommendedShellTheme: 'neo-webring',
    appearance: {
      pageBg: '#0f172a',
      surfaceBg: '#1e293b',
      textColor: '#f8fafc',
      mutedTextColor: '#94a3b8',
      borderColor: '#334155',
      accent: '#6366f1',
      linkColor: '#818cf8',
      font: 'sans',
      corners: 'rounded',
      borderWidth: 'thin',
      shadow: 'subtle',
      surface: 'card',
    },
  },
  {
    id: 'builtin-minimal-zine',
    name: 'Minimal Zine',
    description: 'Clean stone paper aesthetic with understated serif accents.',
    category: 'classic',
    recommendedShellTheme: 'minimal-zine',
    appearance: {
      pageBg: '#fafaf9',
      surfaceBg: '#ffffff',
      textColor: '#1c1917',
      mutedTextColor: '#57534e',
      borderColor: '#e7e5e4',
      accent: '#1c1917',
      linkColor: '#292524',
      font: 'serif',
      corners: 'sharp',
      borderWidth: 'thin',
      shadow: 'none',
      surface: 'card',
    },
  },
  {
    id: 'builtin-cyber-terminal',
    name: 'Cyber Terminal',
    description: 'Phosphor-green monospace terminal aesthetic on deep black.',
    category: 'classic',
    recommendedShellTheme: 'cyber-terminal',
    appearance: {
      pageBg: '#050505',
      surfaceBg: '#0a0f0d',
      textColor: '#4ade80',
      mutedTextColor: '#22c55e',
      borderColor: '#14532d',
      accent: '#22c55e',
      linkColor: '#86efac',
      font: 'mono',
      headingFont: 'mono',
      corners: 'sharp',
      borderWidth: 'thin',
      shadow: 'none',
      surface: 'card',
    },
  },
  {
    id: 'builtin-cozy-scrapbook',
    name: 'Cozy Scrapbook',
    description: 'Warm amber cream pages with rich espresso ink.',
    category: 'classic',
    recommendedShellTheme: 'cozy-scrapbook',
    appearance: {
      pageBg: '#fef3c7',
      surfaceBg: '#fffbeb',
      textColor: '#451a03',
      mutedTextColor: '#92400e',
      borderColor: '#fcd34d',
      accent: '#d97706',
      linkColor: '#b45309',
      font: 'rounded',
      corners: 'soft',
      borderWidth: 'thin',
      shadow: 'subtle',
      surface: 'card',
    },
  },

  // Social Built-In Skins
  {
    id: 'builtin-facepace',
    name: 'Facepace Blue',
    description: 'Crisp social wall palette with soft cool gray canvas and cobalt blue accents.',
    category: 'social',
    recommendedShellTheme: 'facepace',
    appearance: {
      pageBg: '#eef1f6',
      surfaceBg: '#ffffff',
      textColor: '#1c2433',
      mutedTextColor: '#5b6474',
      borderColor: '#dfe3ea',
      accent: '#3460d4',
      linkColor: '#254fb8',
      font: 'sans',
      corners: 'rounded',
      borderWidth: 'thin',
      shadow: 'subtle',
      surface: 'card',
    },
  },
  {
    id: 'builtin-tweetdeck',
    name: 'Tweetdeck Sky',
    description: 'Airy sky-blue backdrop with bright white columns and cerulean accents.',
    category: 'social',
    recommendedShellTheme: 'tweetdeck',
    appearance: {
      pageBg: '#c6e2f4',
      surfaceBg: '#ffffff',
      textColor: '#22303c',
      mutedTextColor: '#536471',
      borderColor: '#d0e2ee',
      accent: '#2b8fd6',
      linkColor: '#1d74b5',
      font: 'sans',
      corners: 'rounded',
      borderWidth: 'thin',
      shadow: 'subtle',
      surface: 'card',
    },
  },
  {
    id: 'builtin-xtraspecial',
    name: 'XtraSpecial Noir',
    description: 'True black timeline with charcoal surfaces and crisp sky-blue accents.',
    category: 'social',
    recommendedShellTheme: 'xtraspecial',
    appearance: {
      pageBg: '#000000',
      surfaceBg: '#16181c',
      textColor: '#e9ecef',
      mutedTextColor: '#8b98a5',
      borderColor: '#2f3336',
      accent: '#3d9df2',
      linkColor: '#60b0f7',
      font: 'sans',
      corners: 'rounded',
      borderWidth: 'thin',
      shadow: 'none',
      surface: 'card',
    },
  },
  {
    id: 'builtin-instapick',
    name: 'Instapick Studio',
    description: 'Gallery-white canvas with soft neutral cards and vibrant magenta highlights.',
    category: 'social',
    recommendedShellTheme: 'instapick',
    appearance: {
      pageBg: '#ffffff',
      surfaceBg: '#f6f6f6',
      textColor: '#1f1f1f',
      mutedTextColor: '#6b6b6b',
      borderColor: '#e5e5e5',
      accent: '#d6337a',
      linkColor: '#be185d',
      font: 'sans',
      corners: 'rounded',
      borderWidth: 'thin',
      shadow: 'none',
      surface: 'card',
    },
  },
  {
    id: 'builtin-tiktalk',
    name: 'TikTalk Neon',
    description: 'Deep midnight stage with dark graphite cards and electric rose accents.',
    category: 'social',
    recommendedShellTheme: 'tiktalk',
    appearance: {
      pageBg: '#0b0b0f',
      surfaceBg: '#1c1c22',
      textColor: '#f2f2f2',
      mutedTextColor: '#a1a1aa',
      borderColor: '#2e2e38',
      accent: '#ff3b6b',
      linkColor: '#ff658c',
      font: 'sans',
      corners: 'soft',
      borderWidth: 'thin',
      shadow: 'elevated',
      surface: 'card',
    },
  },
];

/** Extracts only the strictly visual tokens from an Appearance object (never layout/banner/avatar). */
export function extractVisualAppearance(appearance: Appearance | undefined): VisualAppearance {
  const parsed = VisualAppearanceSchema.safeParse(appearance || {});
  if (!parsed.success) return {};
  const cleaned: VisualAppearance = {};
  for (const [key, val] of Object.entries(parsed.data)) {
    if (val !== undefined) {
      (cleaned as Record<string, unknown>)[key] = val;
    }
  }
  return cleaned;
}

export function serializeThemePackage(input: {
  name: string;
  description?: string;
  author?: string;
  appearance: Appearance | VisualAppearance;
}): string {
  const pkg: SiteThemePackage = SiteThemePackageSchema.parse({
    format: SITE_THEME_PACKAGE_FORMAT,
    schemaVersion: SITE_THEME_PACKAGE_VERSION,
    name: input.name.trim() || 'Custom Webring Theme',
    description: (input.description || '').trim(),
    author: (input.author || '').trim(),
    createdAt: new Date().toISOString(),
    appearance: extractVisualAppearance(input.appearance),
  });
  return JSON.stringify(pkg, null, 2);
}

export function parseThemePackage(rawJson: string): { ok: true; theme: SiteThemePackage } | { ok: false; error: string } {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Theme file is not valid JSON.' };
  }
  const parsed = SiteThemePackageSchema.safeParse(decoded);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: `Invalid .webring-theme.json file${issue ? ` (${issue.path.join('.') || 'root'}: ${issue.message})` : ''}.`,
    };
  }
  return { ok: true, theme: parsed.data };
}

function readCustomThemesFile(userDataDir: string): SavedSiteTheme[] {
  const filePath = path.join(userDataDir, SAVED_THEMES_FILE);
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    if (!Array.isArray(raw)) return [];
    const results: SavedSiteTheme[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : '';
      const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim().slice(0, 80) : '';
      if (!id || !name) continue;
      results.push({
        id,
        name,
        description: typeof rec.description === 'string' ? rec.description.slice(0, 240) : '',
        author: typeof rec.author === 'string' ? rec.author.slice(0, 80) : '',
        category: 'custom',
        createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
        appearance: extractVisualAppearance((rec.appearance as Appearance) || {}),
      });
    }
    return results;
  } catch {
    return [];
  }
}

function writeCustomThemesFile(userDataDir: string, themes: SavedSiteTheme[]): void {
  fs.mkdirSync(userDataDir, { recursive: true });
  const filePath = path.join(userDataDir, SAVED_THEMES_FILE);
  fs.writeFileSync(filePath, JSON.stringify(themes, null, 2), 'utf8');
}

export function listSiteThemes(userDataDir: string): { builtIn: SavedSiteTheme[]; custom: SavedSiteTheme[] } {
  return {
    builtIn: BUILT_IN_SITE_THEMES,
    custom: readCustomThemesFile(userDataDir),
  };
}

export function saveCustomSiteTheme(
  userDataDir: string,
  input: {
    id?: string;
    name: string;
    description?: string;
    author?: string;
    appearance: Appearance | VisualAppearance;
  }
): SavedSiteTheme {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('Theme name is required.');
  const custom = readCustomThemesFile(userDataDir);
  const existingIdx = input.id
    ? custom.findIndex((t) => t.id === input.id)
    : custom.findIndex((t) => t.name.toLowerCase() === name.toLowerCase());
  const entry: SavedSiteTheme = {
    id: existingIdx >= 0 ? custom[existingIdx].id : `custom-${crypto.randomBytes(4).toString('hex')}`,
    name,
    description: (input.description || '').trim().slice(0, 240),
    author: (input.author || '').trim().slice(0, 80),
    category: 'custom',
    createdAt: new Date().toISOString(),
    appearance: extractVisualAppearance(input.appearance),
  };
  if (existingIdx >= 0) {
    custom[existingIdx] = entry;
  } else {
    custom.unshift(entry);
  }
  writeCustomThemesFile(userDataDir, custom);
  return entry;
}

export function deleteCustomSiteTheme(userDataDir: string, themeId: string): boolean {
  const custom = readCustomThemesFile(userDataDir);
  const next = custom.filter((t) => t.id !== themeId);
  if (next.length === custom.length) return false;
  writeCustomThemesFile(userDataDir, next);
  return true;
}
