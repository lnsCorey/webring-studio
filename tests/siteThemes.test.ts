import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppearanceSchema } from '../src/shared/schema';
import { StudioDatabase } from '../electron/db/database';
import { StaticSiteGenerator } from '../electron/services/siteGenerator';
import {
  BUILT_IN_SITE_THEMES,
  deleteCustomSiteTheme,
  extractVisualAppearance,
  listSiteThemes,
  parseThemePackage,
  saveCustomSiteTheme,
  serializeThemePackage,
} from '../electron/services/themeLibrary';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-themes-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Holistic Site Design themes & portable .webring-theme.json', () => {
  it('validates holistic color/typography tokens and safely drops CSS injection attempts', () => {
    const parsed = AppearanceSchema.parse({
      pageBg: '#090d16',
      surfaceBg: '#111827',
      textColor: '#f8fafc',
      mutedTextColor: '#94a3b8',
      borderColor: '#1e293b',
      accent: '#22d3ee',
      linkColor: '#67e8f9',
      headingFont: 'serif',
      fontSize: 'comfortable',
      density: 'spacious',
      borderWidth: 'medium',
      shadow: 'elevated',
      // Injection attempts must be dropped cleanly
      headerBg: 'red; background: url(https://evil.example)',
    });

    expect(parsed.pageBg).toBe('#090d16');
    expect(parsed.surfaceBg).toBe('#111827');
    expect(parsed.textColor).toBe('#f8fafc');
    expect(parsed.headingFont).toBe('serif');
    expect(parsed.fontSize).toBe('comfortable');
    expect(parsed.density).toBe('spacious');
    expect(parsed.borderWidth).toBe('medium');
    expect(parsed.shadow).toBe('elevated');
    expect(parsed.headerBg).toBeUndefined();
  });

  it('includes all 7 required curated presets plus classic & social skins', () => {
    const names = BUILT_IN_SITE_THEMES.map((t) => t.name);
    for (const required of [
      'High-Contrast Accessible',
      'Team Clean Slate',
      'Editorial Ink',
      'Midnight Cyan',
      'Newspaper',
      'Whiteboard',
      'Chalkboard',
    ]) {
      expect(names).toContain(required);
    }
  });

  it('exports and imports strictly visual .webring-theme.json without leaking layout or personal data', () => {
    const json = serializeThemePackage({
      name: 'Acme Engineering',
      description: 'Standardized team palette',
      author: 'Corey Lines',
      appearance: {
        pageBg: '#f1f5f9',
        surfaceBg: '#ffffff',
        textColor: '#0f172a',
        borderColor: '#cbd5e1',
        accent: '#4f46e5',
        headingFont: 'sans',
        density: 'balanced',
        // Non-visual / layout fields must be stripped on export
        pageStructure: 'sidebar-right',
        bannerHeight: 'tall',
        avatarShape: 'circle',
      },
    });

    expect(json).not.toContain('sidebar-right');
    expect(json).not.toContain('bannerHeight');
    expect(json).not.toContain('avatarShape');

    const imported = parseThemePackage(json);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.theme.name).toBe('Acme Engineering');
      expect(imported.theme.appearance.pageBg).toBe('#f1f5f9');
      expect(imported.theme.appearance.accent).toBe('#4f46e5');
    }

    // Rejects invalid format cleanly
    expect(parseThemePackage('not-json').ok).toBe(false);
    expect(parseThemePackage(JSON.stringify({ format: 'wrong', name: 'Bad', appearance: {} })).ok).toBe(false);
  });

  it('persists shared custom themes across personas and deletes cleanly', () => {
    const dir = makeTempDir();
    const initial = listSiteThemes(dir);
    expect(initial.custom).toEqual([]);
    expect(initial.builtIn.length).toBeGreaterThanOrEqual(16);

    const saved = saveCustomSiteTheme(dir, {
      name: 'Team Dark',
      description: 'Shared across personas',
      appearance: { pageBg: '#0b1020', surfaceBg: '#161f33', textColor: '#f8fafc', accent: '#38bdf8' },
    });
    expect(saved.category).toBe('custom');
    expect(listSiteThemes(dir).custom.map((t) => t.name)).toEqual(['Team Dark']);

    // Re-saving same name updates in place rather than duplicating
    saveCustomSiteTheme(dir, {
      name: 'Team Dark',
      appearance: { pageBg: '#090d16', accent: '#22d3ee' },
    });
    expect(listSiteThemes(dir).custom.length).toBe(1);
    expect(listSiteThemes(dir).custom[0].appearance.accent).toBe('#22d3ee');

    expect(deleteCustomSiteTheme(dir, saved.id)).toBe(true);
    expect(listSiteThemes(dir).custom).toEqual([]);
  });

  it('emits SSR CSS custom properties and modifier attributes in buildStandaloneProfileHtml', () => {
    const dir = makeTempDir();
    const db = new StudioDatabase(path.join(dir, 'studio.sqlite'));
    try {
      db.updateProfile({
        displayName: 'Theme Tester',
        theme: 'facepace',
        appearance: extractVisualAppearance({
          pageBg: '#1a2822',
          surfaceBg: '#22342c',
          textColor: '#f1f5f0',
          mutedTextColor: '#b8c7be',
          borderColor: '#4b6358',
          accent: '#facc15',
          linkColor: '#fde047',
          headingFont: 'rounded',
          fontSize: 'comfortable',
          density: 'spacious',
          borderWidth: 'medium',
          shadow: 'none',
        }),
      });
      const bundle = db.buildSignedSiteBundle({ publish: true });
      const html = new StaticSiteGenerator(db).buildStandaloneProfileHtml(bundle);

      expect(html).toContain('data-custom-palette');
      expect(html).toContain('--wr-page-bg: #1a2822');
      expect(html).toContain('--wr-surface-bg: #22342c');
      expect(html).toContain('--wr-text: #f1f5f0');
      expect(html).toContain('--wr-border: #4b6358');
      expect(html).toContain('data-heading-font="rounded"');
      expect(html).toContain('data-font-size="comfortable"');
      expect(html).toContain('data-density="spacious"');
      expect(html).toContain('data-border-width="medium"');
      expect(html).toContain('data-shadow="none"');
    } finally {
      db.close();
    }
  });
});
