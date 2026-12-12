import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Download,
  Eye,
  EyeOff,
  GripVertical,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AlbumItem,
  Appearance,
  DEFAULT_LAYOUT,
  ITEM_BLOCK_KINDS,
  LayoutBlock,
  LayoutBlockType,
  LayoutRegion,
  MAX_LAYOUT_BLOCKS,
  PageStructure,
  ProfileTheme,
  SavedSiteTheme,
  SharedItem,
  THEME_LABELS,
} from '../shared/schema';
import { MarkdownField } from './MarkdownField';
import { HorizontalTabs } from './HorizontalTabs';

/**
 * Site Design: the look & feel options and the ordered content blocks of the published page.
 * Edits save automatically (debounced) and the live preview beside this panel refreshes.
 */

type DesignUpdate = { theme?: ProfileTheme; appearance?: Appearance; layout?: LayoutBlock[] };

interface SiteDesignPanelProps {
  theme: ProfileTheme;
  appearance: Appearance | undefined;
  layout: LayoutBlock[] | undefined;
  albums: AlbumItem[];
  items: SharedItem[];
  publishFriendsList: boolean;
  guestbookConfigured: boolean;
  authorName?: string;
  mediaSrc: (url: string) => string;
  onSave: (updates: DesignUpdate) => Promise<void>;
  onNotify?: (message: string) => void;
}

type ThumbShape = 'stack' | 'sidebar' | 'deck' | 'rails' | 'grid' | 'reel';

interface ThemeOption {
  id: ProfileTheme;
  group: 'classic' | 'social';
  hint: string;
  shape: ThumbShape;
  /** Page background (also used for the accent contrast check), card surface, accent and text. */
  background: string;
  surface: string;
  accent: string;
  ink: string;
  /** "Use suggested block order": block types in this order, anything else keeps its place after. */
  suggestedOrder?: LayoutBlockType[];
}

const THEMES: ThemeOption[] = [
  { id: 'neo-webring', group: 'classic', hint: 'Dark slate cards', shape: 'stack', background: '#0f172a', surface: '#1e293b', accent: '#6366f1', ink: '#f8fafc' },
  { id: 'minimal-zine', group: 'classic', hint: 'Paper & serif', shape: 'stack', background: '#fafaf9', surface: '#ffffff', accent: '#1c1917', ink: '#1c1917' },
  { id: 'cyber-terminal', group: 'classic', hint: 'Black & green', shape: 'stack', background: '#050505', surface: '#0a0f0d', accent: '#22c55e', ink: '#4ade80' },
  { id: 'cozy-scrapbook', group: 'classic', hint: 'Warm amber', shape: 'stack', background: '#fef3c7', surface: '#fffbeb', accent: '#d97706', ink: '#451a03' },
  {
    id: 'facepace', group: 'social', hint: 'Cover photo, intro sidebar, post cards', shape: 'sidebar',
    background: '#eef1f6', surface: '#ffffff', accent: '#3460d4', ink: '#1c2433',
    suggestedOrder: ['text', 'items', 'albums', 'featured', 'image', 'friends', 'contact', 'links', 'guestbook'],
  },
  {
    id: 'tweetdeck', group: 'social', hint: 'Sky blue, a column per block', shape: 'deck',
    background: '#c6e2f4', surface: '#ffffff', accent: '#2b8fd6', ink: '#22303c',
    suggestedOrder: ['items', 'albums', 'friends', 'featured', 'text', 'image', 'links', 'contact', 'guestbook'],
  },
  {
    id: 'xtraspecial', group: 'social', hint: 'Black timeline between rails', shape: 'rails',
    background: '#000000', surface: '#16181c', accent: '#3d9df2', ink: '#e9ecef',
    suggestedOrder: ['featured', 'items', 'albums', 'text', 'image', 'friends', 'links', 'contact', 'guestbook'],
  },
  {
    id: 'instapick', group: 'social', hint: 'Stats, highlights, square grid', shape: 'grid',
    background: '#ffffff', surface: '#efefef', accent: '#d6337a', ink: '#1f1f1f',
    suggestedOrder: ['albums', 'items', 'featured', 'text', 'image', 'links', 'contact', 'friends', 'guestbook'],
  },
  {
    id: 'tiktalk', group: 'social', hint: 'Dark vertical reel', shape: 'reel',
    background: '#0b0b0f', surface: '#1c1c22', accent: '#ff3b6b', ink: '#f2f2f2',
    suggestedOrder: ['items', 'albums', 'featured', 'text', 'image', 'links', 'contact', 'friends', 'guestbook'],
  },
];

/** A tiny wireframe of a theme's page arrangement, in its colours. */
function ThemeThumb({ option }: { option: ThemeOption }) {
  const box = (style: React.CSSProperties, key?: string) => (
    <div key={key} style={{ position: 'absolute', borderRadius: 2, background: option.surface, ...style }} />
  );
  const accent = (style: React.CSSProperties) => box({ background: option.accent, ...style });
  const parts: React.ReactNode[] = [];
  switch (option.shape) {
    case 'sidebar':
      parts.push(accent({ left: 0, right: 0, top: 0, height: 5, borderRadius: 0 }), box({ left: 6, right: 6, top: 8, height: 14 }));
      parts.push(<div key="av" style={{ position: 'absolute', left: 10, top: 16, width: 10, height: 10, borderRadius: 99, background: option.accent, border: `2px solid ${option.surface}` }} />);
      parts.push(box({ left: 6, width: 24, top: 25, bottom: 4 }), box({ left: 33, right: 6, top: 25, height: 16 }), box({ left: 33, right: 6, top: 44, bottom: 4 }));
      break;
    case 'deck':
      [0, 1, 2, 3].forEach((i) => parts.push(box({ left: 4 + i * 23, width: 20, top: 4, bottom: 4 }, `c${i}`)));
      parts.push(accent({ left: 4, width: 20, top: 4, height: 8 }));
      break;
    case 'rails':
      parts.push(accent({ left: 5, width: 6, top: 6, height: 6, borderRadius: 99 }), box({ left: 5, width: 14, top: 16, height: 3 }), box({ left: 5, width: 14, top: 22, height: 3 }));
      parts.push(<div key="ln" style={{ position: 'absolute', left: 24, right: 30, top: 0, bottom: 0, borderLeft: `1px solid ${option.surface}`, borderRight: `1px solid ${option.surface}` }} />);
      [0, 1, 2, 3].forEach((i) => parts.push(box({ left: 28, right: 34, top: 6 + i * 13, height: 9 }, `r${i}`)));
      parts.push(box({ right: 4, width: 22, top: 6, height: 20 }), box({ right: 4, width: 22, top: 30, height: 16 }));
      break;
    case 'grid':
      parts.push(<div key="av" style={{ position: 'absolute', left: 22, top: 5, width: 14, height: 14, borderRadius: 99, border: `2px solid ${option.accent}` }} />);
      parts.push(box({ left: 42, width: 36, top: 7, height: 3 }), box({ left: 42, width: 26, top: 13, height: 3 }));
      [0, 1, 2, 3, 4, 5].forEach((i) => parts.push(box({ left: 22 + (i % 3) * 19, width: 17, top: 24 + Math.floor(i / 3) * 19, height: 17, borderRadius: 0 }, `g${i}`)));
      break;
    case 'reel':
      parts.push(<div key="av" style={{ position: 'absolute', left: 44, top: 4, width: 10, height: 10, borderRadius: 99, background: option.accent }} />);
      parts.push(<div key="reel" style={{ position: 'absolute', left: 34, width: 30, top: 18, bottom: 3, borderRadius: 3, background: `linear-gradient(160deg, ${option.accent}, #2ee6e6)` }} />);
      [0, 1, 2].forEach((i) => parts.push(<div key={`d${i}`} style={{ position: 'absolute', left: 58, top: 36 + i * 7, width: 4, height: 4, borderRadius: 99, background: '#fff' }} />));
      break;
    default:
      parts.push(accent({ left: 6, right: 6, top: 5, height: 12 }), box({ left: 6, right: 6, top: 20, height: 10 }));
      parts.push(box({ left: 6, width: 42, top: 33, bottom: 4 }), box({ left: 50, right: 6, top: 33, bottom: 4 }));
  }
  return (
    <div className="relative w-full h-16 rounded-md overflow-hidden" style={{ background: option.background }} aria-hidden="true">
      {parts}
    </div>
  );
}

const ACCENTS = ['#6366f1', '#22d3ee', '#a855f7', '#ec4899', '#f97316', '#eab308', '#22c55e', '#ef4444'];

const BLOCK_LABELS: Record<LayoutBlockType, string> = {
  albums: 'Photo albums',
  items: 'Posts & shares',
  friends: 'Friends',
  text: 'Text',
  image: 'Image',
  links: 'Link buttons',
  featured: 'Featured',
  contact: 'Contact & elsewhere',
  guestbook: 'Guestbook',
  rings: 'Webrings',
};

const KIND_LABELS: Record<(typeof ITEM_BLOCK_KINDS)[number], string> = {
  post: 'Posts',
  like: 'Likes',
  share: 'Shares',
  recommendation: 'Recommendations',
  comment: 'Comments',
};

function newBlock(type: LayoutBlockType): LayoutBlock {
  const id = `${type}-${Math.random().toString(36).slice(2, 8)}`;
  switch (type) {
    case 'albums':
      return { id, type, visible: true, options: { style: 'grid' } };
    case 'items':
      return { id, type, visible: true, options: { kinds: ['post'], limit: 6 } };
    case 'text':
      return { id, type, visible: true, title: 'About me', options: { markdown: '' } };
    case 'image':
      return { id, type, visible: true, options: { url: '', alt: '', caption: '' } };
    case 'links':
      return { id, type, visible: true, options: { links: [{ label: '', url: '' }] } };
    case 'featured':
      return { id, type, visible: true, options: { canonicalUrl: '' } };
    case 'contact':
      return { id, type, visible: true, options: { entries: [{ label: '', url: '' }] } };
    default:
      return { id, type, visible: true, options: {} } as LayoutBlock;
  }
}

/** WCAG contrast ratio between two #rrggbb colours. */
function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const channel = (v: number) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const PAGE_STRUCTURES: Array<{ id: PageStructure; label: string; hint: string }> = [
  { id: 'single', label: 'Single column', hint: 'Full width' },
  { id: 'two-equal', label: 'Two columns', hint: '50 / 50' },
  { id: 'sidebar-right', label: 'Right sidebar', hint: 'Main + Right' },
  { id: 'sidebar-left', label: 'Left sidebar', hint: 'Left + Main' },
];

const SIDEBAR_FRIENDLY_TYPES: LayoutBlockType[] = ['friends', 'rings', 'contact', 'links', 'guestbook'];
const WIDE_BLOCK_TYPES: LayoutBlockType[] = ['albums', 'items', 'guestbook'];

/** Miniature wireframe of one of the four base page structures below the header. */
function StructureThumb({ structure, active }: { structure: PageStructure; active: boolean }) {
  const fill = active ? 'bg-indigo-400/40 border border-indigo-400/50' : 'bg-slate-700/70';
  const head = active ? 'bg-indigo-400/60' : 'bg-slate-600/80';
  return (
    <div className="h-11 rounded-md bg-slate-950/90 border border-slate-800 p-1.5 flex flex-col gap-1" aria-hidden>
      <div className={`h-2.5 rounded-[2px] ${head}`} />
      <div className="flex-1 flex gap-1">
        {structure === 'single' && <div className={`flex-1 rounded-[2px] ${fill}`} />}
        {structure === 'two-equal' && (
          <>
            <div className={`flex-1 rounded-[2px] ${fill}`} />
            <div className={`flex-1 rounded-[2px] ${fill}`} />
          </>
        )}
        {structure === 'sidebar-right' && (
          <>
            <div className={`flex-[2] rounded-[2px] ${fill}`} />
            <div className={`flex-1 rounded-[2px] ${fill}`} />
          </>
        )}
        {structure === 'sidebar-left' && (
          <>
            <div className={`flex-1 rounded-[2px] ${fill}`} />
            <div className={`flex-[2] rounded-[2px] ${fill}`} />
          </>
        )}
      </div>
    </div>
  );
}

const inputClass = 'w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs';
const selectClass = 'px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs';

export function SiteDesignPanel(props: SiteDesignPanelProps) {
  const [theme, setTheme] = useState<ProfileTheme>(props.theme);
  const [appearance, setAppearance] = useState<Appearance>(props.appearance || {});
  const [layout, setLayout] = useState<LayoutBlock[]>(props.layout ?? DEFAULT_LAYOUT);
  const [designTab, setDesignTab] = useState<'templates' | 'styling' | 'layout'>('templates');
  const [themeCategory, setThemeCategory] = useState<'all' | 'curated' | 'custom' | 'skins'>('all');
  const [builtInThemes, setBuiltInThemes] = useState<SavedSiteTheme[]>([]);
  const [customThemes, setCustomThemes] = useState<SavedSiteTheme[]>([]);
  const [showSaveThemeForm, setShowSaveThemeForm] = useState(false);
  const [saveThemeName, setSaveThemeName] = useState('');
  const [saveThemeDesc, setSaveThemeDesc] = useState('');
  const [themeNotice, setThemeNotice] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragBlockId, setDragBlockId] = useState<string | null>(null);
  const [dragOverRegion, setDragOverRegion] = useState<LayoutRegion | null>(null);
  const [seededNote, setSeededNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef<DesignUpdate>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);

  // Pick up changes made elsewhere (persona switch, MCP agent) unless the user is mid-edit
  useEffect(() => {
    if (dirty.current) return;
    setTheme(props.theme);
    setAppearance(props.appearance || {});
    setLayout(props.layout ?? DEFAULT_LAYOUT);
  }, [props.theme, props.appearance, props.layout]);

  const queueSave = (update: DesignUpdate, delay = 600) => {
    dirty.current = true;
    pending.current = { ...pending.current, ...update };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const payload = pending.current;
      pending.current = {};
      setSaving(true);
      try {
        await props.onSave(payload);
      } finally {
        setSaving(false);
        dirty.current = false;
      }
    }, delay);
  };

  const updateAppearance = (patch: Partial<Appearance>) => {
    const next = { ...appearance, ...patch };
    setAppearance(next);
    queueSave({ appearance: next }, 250);
  };

  const updateLayout = (next: LayoutBlock[], delay?: number) => {
    setLayout(next);
    queueSave({ layout: next }, delay);
  };

  const updateBlock = (id: string, change: (block: LayoutBlock) => LayoutBlock, delay?: number) => {
    updateLayout(layout.map((b) => (b.id === id ? change(b) : b)), delay);
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= layout.length || from === to) return;
    const next = [...layout];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    updateLayout(next, 200);
  };

  const themeOption = THEMES.find((t) => t.id === theme) || THEMES[0];
  const themeBackground = themeOption.background;
  const isClassicTheme = themeOption.group === 'classic';
  const activeStructure: PageStructure = appearance.pageStructure || 'single';
  const useMultiColumn = isClassicTheme && activeStructure !== 'single';

  const blockRegion = (b: LayoutBlock): LayoutRegion => (b.region === 'aside' ? 'aside' : 'main');

  const chooseStructure = (nextStructure: PageStructure) => {
    if (!isClassicTheme) return;
    const nextAppearance: Appearance = {
      ...appearance,
      pageStructure: nextStructure === 'single' ? undefined : nextStructure,
    };
    setAppearance(nextAppearance);

    // First time switching to a 2-column structure: auto-seed sidebar-friendly blocks if none are in aside yet
    if (nextStructure !== 'single' && !layout.some((b) => b.region === 'aside')) {
      let movedCount = 0;
      const seededLayout = layout.map((b) => {
        if (SIDEBAR_FRIENDLY_TYPES.includes(b.type)) {
          movedCount++;
          return { ...b, region: 'aside' as const };
        }
        return b;
      });
      if (movedCount > 0) {
        setLayout(seededLayout);
        setSeededNote(`Placed ${movedCount} compact ${movedCount === 1 ? 'block' : 'blocks'} into the secondary column to get you started. Drag or move any block freely.`);
        queueSave({ appearance: nextAppearance, layout: seededLayout }, 200);
        return;
      }
    }
    setSeededNote(null);
    queueSave({ appearance: nextAppearance }, 200);
  };

  const moveBlockToRegion = (blockId: string, targetRegion: LayoutRegion, beforeBlockId?: string) => {
    const srcIdx = layout.findIndex((b) => b.id === blockId);
    if (srcIdx === -1) return;
    const next = [...layout];
    const [moved] = next.splice(srcIdx, 1);
    const updated: LayoutBlock = { ...moved, region: targetRegion === 'aside' ? 'aside' : undefined };
    if (beforeBlockId && beforeBlockId !== blockId) {
      const targetIdx = next.findIndex((b) => b.id === beforeBlockId);
      if (targetIdx !== -1) {
        next.splice(targetIdx, 0, updated);
        updateLayout(next, 200);
        return;
      }
    }
    next.push(updated);
    updateLayout(next, 200);
  };

  const moveWithinRegion = (blockId: string, direction: -1 | 1) => {
    const block = layout.find((b) => b.id === blockId);
    if (!block) return;
    const region = blockRegion(block);
    const regionIndices = layout
      .map((b, i) => (blockRegion(b) === region ? i : -1))
      .filter((i) => i !== -1);
    const pos = regionIndices.indexOf(layout.findIndex((b) => b.id === blockId));
    const targetPos = pos + direction;
    if (pos === -1 || targetPos < 0 || targetPos >= regionIndices.length) return;
    move(regionIndices[pos], regionIndices[targetPos]);
  };

  const regionMeta: Record<LayoutRegion, { label: string; pill: string; short: string }> =
    activeStructure === 'two-equal'
      ? {
          main: { label: 'Left column', pill: '50%', short: 'Left column' },
          aside: { label: 'Right column', pill: '50%', short: 'Right column' },
        }
      : activeStructure === 'sidebar-left'
        ? {
            main: { label: 'Main column', pill: 'Right 2/3', short: 'Main' },
            aside: { label: 'Sidebar', pill: 'Left 1/3', short: 'Sidebar' },
          }
        : {
            main: { label: 'Main column', pill: 'Left 2/3', short: 'Main' },
            aside: { label: 'Sidebar', pill: 'Right 1/3', short: 'Sidebar' },
          };

  const chooseTheme = (id: ProfileTheme) => {
    setTheme(id);
    queueSave({ theme: id }, 100);
  };

  useEffect(() => {
    void window.studioApi?.listSiteThemes?.().then((res) => {
      if (res?.builtIn) setBuiltInThemes(res.builtIn);
      if (res?.custom) setCustomThemes(res.custom);
    });
  }, []);

  const applyVisualTheme = (preset: SavedSiteTheme) => {
    // Preserve layout structure, banner height, avatar shape, and interactive toggles;
    // replace strictly visual tokens cleanly with the chosen theme's palette & typography.
    const next: Appearance = {
      ...(appearance.pageStructure ? { pageStructure: appearance.pageStructure } : {}),
      ...(appearance.bannerHeight ? { bannerHeight: appearance.bannerHeight } : {}),
      ...(appearance.avatarShape ? { avatarShape: appearance.avatarShape } : {}),
      ...(appearance.interactions ? { interactions: appearance.interactions } : {}),
      ...preset.appearance,
      themeName: preset.name,
    };
    setAppearance(next);
    queueSave({ appearance: next }, 100);
    setThemeNotice(`Applied "${preset.name}" visual theme.`);
    props.onNotify?.(`Applied "${preset.name}" theme.`);
  };

  const resetCustomPalette = () => {
    const next: Appearance = { ...appearance };
    delete next.pageBg;
    delete next.pageBgSecondary;
    delete next.surfaceBg;
    delete next.headerBg;
    delete next.textColor;
    delete next.mutedTextColor;
    delete next.borderColor;
    delete next.linkColor;
    delete next.accent;
    delete next.themeName;
    setAppearance(next);
    queueSave({ appearance: next }, 100);
    setThemeNotice('Palette reset to base shell defaults.');
  };

  const handleSaveToLibrary = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = saveThemeName.trim();
    if (!trimmed || !window.studioApi?.saveSiteTheme) return;
    const res = await window.studioApi.saveSiteTheme({
      name: trimmed,
      description: saveThemeDesc.trim(),
      author: props.authorName || '',
      appearance: appearance as Record<string, unknown>,
    });
    if (res?.ok) {
      if (res.builtIn) setBuiltInThemes(res.builtIn);
      if (res.custom) setCustomThemes(res.custom);
      setSaveThemeName('');
      setSaveThemeDesc('');
      setShowSaveThemeForm(false);
      updateAppearance({ themeName: res.saved.name });
      setThemeNotice(`Saved "${res.saved.name}" to your shared Theme Library.`);
      props.onNotify?.(`Saved "${res.saved.name}" to your Theme Library.`);
    }
  };

  const handleExportTheme = async (target?: SavedSiteTheme) => {
    if (!window.studioApi?.exportSiteTheme) return;
    const res = await window.studioApi.exportSiteTheme({
      name: target?.name || appearance.themeName || `${THEME_LABELS[theme]} Custom`,
      description: target?.description || '',
      author: target?.author || props.authorName || '',
      appearance: (target?.appearance || appearance) as Record<string, unknown>,
    });
    if (res?.ok && res.filePath) {
      setThemeNotice(`Exported theme to ${res.filePath}`);
      props.onNotify?.(`Theme exported to ${res.filePath}`);
    }
  };

  const handleImportTheme = async () => {
    if (!window.studioApi?.importSiteTheme) return;
    const res = await window.studioApi.importSiteTheme({ saveToLibrary: true });
    if (res?.canceled) return;
    if (!res?.ok || !res.theme) {
      setThemeNotice(res?.error || 'Could not import theme file.');
      props.onNotify?.(res?.error || 'Could not import theme file.');
      return;
    }
    if (res.builtIn) setBuiltInThemes(res.builtIn);
    if (res.custom) setCustomThemes(res.custom);
    applyVisualTheme(
      res.saved || {
        id: 'imported',
        name: res.theme.name,
        description: res.theme.description || '',
        author: res.theme.author,
        category: 'custom',
        appearance: res.theme.appearance,
      }
    );
  };

  const handleDeleteCustomTheme = async (t: SavedSiteTheme) => {
    if (!window.studioApi?.deleteSiteTheme) return;
    const res = await window.studioApi.deleteSiteTheme(t.id);
    if (res?.custom) setCustomThemes(res.custom);
    setThemeNotice(`Removed "${t.name}" from your saved themes.`);
  };

  // Reorders blocks by the template's suggestion; nothing is added, removed or hidden
  const applySuggestedOrder = () => {
    const order = themeOption.suggestedOrder;
    if (!order) return;
    const rank = (b: LayoutBlock) => {
      const i = order.indexOf(b.type);
      return i === -1 ? order.length : i;
    };
    const next = layout.map((b, i) => ({ b, i })).sort((x, y) => rank(x.b) - rank(y.b) || x.i - y.i).map((x) => x.b);
    updateLayout(next, 200);
  };
  const effectivePageBg = appearance.pageBg || themeBackground;
  const effectiveSurfaceBg = appearance.surfaceBg || themeOption.surface;
  const effectiveText = appearance.textColor || themeOption.ink;
  const accentContrast = appearance.accent ? contrastRatio(appearance.accent, effectivePageBg) : null;
  const textOnSurfaceContrast = contrastRatio(effectiveText, effectiveSurfaceBg);
  const textOnPageContrast = contrastRatio(effectiveText, effectivePageBg);
  const hasContrastWarning =
    (accentContrast !== null && accentContrast < 3) ||
    textOnSurfaceContrast < 4.5 ||
    textOnPageContrast < 4.5;

  const autoFixTextContrast = () => {
    const whiteScore = contrastRatio('#ffffff', effectiveSurfaceBg);
    const darkScore = contrastRatio('#0f172a', effectiveSurfaceBg);
    const nextText = whiteScore >= darkScore ? '#ffffff' : '#0f172a';
    const nextMuted = whiteScore >= darkScore ? '#cbd5e1' : '#475569';
    updateAppearance({ textColor: nextText, mutedTextColor: nextMuted });
  };

  const allLibraryThemes: SavedSiteTheme[] = [
    ...customThemes,
    ...builtInThemes,
  ];
  const filteredLibraryThemes = allLibraryThemes.filter((t) => {
    if (themeCategory === 'curated') return t.category === 'curated';
    if (themeCategory === 'custom') return t.category === 'custom';
    if (themeCategory === 'skins') return t.category === 'classic' || t.category === 'social';
    return true;
  });

  const SHELL_OPTIONS: Array<{ id: ProfileTheme; label: string; hint: string; shape: ThumbShape }> = [
    { id: 'neo-webring', label: 'Classic Stack', hint: 'Standard vertical or multi-column', shape: 'stack' },
    { id: 'facepace', label: 'Sidebar Wall', hint: 'Cover photo + intro sidebar', shape: 'sidebar' },
    { id: 'tweetdeck', label: 'Column Deck', hint: 'Horizontal column per block', shape: 'deck' },
    { id: 'xtraspecial', label: '3-Column Rails', hint: 'Timeline between side rails', shape: 'rails' },
    { id: 'instapick', label: 'Photo Grid', hint: 'Highlights + square photo grid', shape: 'grid' },
    { id: 'tiktalk', label: 'Vertical Reel', hint: 'Centered vertical stream', shape: 'reel' },
  ];

  const featuredOptions = [
    ...props.items.filter((i) => i.type !== 'comment').map((i) => ({ value: i.canonicalUrl, label: `${i.type}: ${i.title}` })),
    ...props.albums.map((a) => ({ value: a.canonicalUrl, label: `album: ${a.title}` })),
  ];
  const libraryImages = props.albums.flatMap((a) =>
    a.photos.map((p) => ({ url: p.url, thumb: p.thumbUrl || p.url, label: p.caption || a.title, alt: p.altText }))
  );

  const renderBlockSettings = (block: LayoutBlock) => {
    switch (block.type) {
      case 'albums':
        return (
          <div className="space-y-2">
            <select
              aria-label="Album display style"
              className={selectClass}
              value={block.options.style}
              onChange={(e) => updateBlock(block.id, (b) => ({ ...b, options: { ...block.options, style: e.target.value as 'grid' | 'carousel' } }) as LayoutBlock, 200)}
            >
              <option value="grid">Grid</option>
              <option value="carousel">Carousel (scrolls sideways)</option>
            </select>
            <p className="text-[11px] text-slate-400">Albums to show (none ticked = all):</p>
            {props.albums.map((album) => {
              const ids = block.options.albumIds || [];
              return (
                <label key={album.id} className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    className="accent-indigo-500"
                    checked={ids.includes(album.id)}
                    onChange={(e) => {
                      const nextIds = e.target.checked ? [...ids, album.id] : ids.filter((x) => x !== album.id);
                      updateBlock(block.id, () => ({ ...block, options: { ...block.options, albumIds: nextIds } }), 200);
                    }}
                  />
                  {album.title}
                </label>
              );
            })}
          </div>
        );
      case 'items':
        return (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {ITEM_BLOCK_KINDS.map((kind) => (
                <label key={kind} className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    className="accent-indigo-500"
                    checked={block.options.kinds.includes(kind)}
                    onChange={(e) => {
                      const kinds = e.target.checked ? [...block.options.kinds, kind] : block.options.kinds.filter((k) => k !== kind);
                      if (kinds.length === 0) return;
                      updateBlock(block.id, () => ({ ...block, options: { ...block.options, kinds } }), 200);
                    }}
                  />
                  {KIND_LABELS[kind]}
                </label>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs">
              Show at most
              <input
                type="number"
                min={1}
                max={200}
                className={`${selectClass} w-20`}
                value={block.options.limit ?? ''}
                placeholder="All"
                onChange={(e) => {
                  const value = Number(e.target.value);
                  updateBlock(block.id, () => ({ ...block, options: { ...block.options, limit: value > 0 ? Math.min(200, value) : undefined } }));
                }}
              />
            </label>
          </div>
        );
      case 'friends':
        return (
          <p className="text-[11px] text-slate-400">
            {props.publishFriendsList
              ? 'Shows the friends you have marked public.'
              : 'Publishing your friends list is off (Friends & Webrings), so this block shows nothing.'}
          </p>
        );
      case 'text':
        return (
          <div className="space-y-1">
            <MarkdownField
              value={block.options.markdown}
              placeholder={'Write in Markdown: **bold**, *italic*, [links](https://...), lists, and tables:\n| Year | Event |\n|---|---|\n| 2026 | Joined the ring |'}
              onChange={(markdown) => updateBlock(block.id, () => ({ ...block, options: { markdown } }), 900)}
            />
            <p className="text-[10px] text-slate-400">Markdown, with headings, lists, links, quotes, code and tables. HTML isn't allowed.</p>
          </div>
        );
      case 'image':
        return (
          <div className="space-y-2">
            {libraryImages.length > 0 && (
              <select
                aria-label="Choose image from Media Library"
                className={`${selectClass} w-full`}
                value={libraryImages.some((i) => i.url === block.options.url) ? block.options.url : ''}
                onChange={(e) => {
                  const picked = libraryImages.find((i) => i.url === e.target.value);
                  if (picked) updateBlock(block.id, () => ({ ...block, options: { ...block.options, url: picked.url, alt: block.options.alt || picked.alt } }), 200);
                }}
              >
                <option value="">Choose from Media Library…</option>
                {libraryImages.map((img) => (
                  <option key={img.url} value={img.url}>{img.label}</option>
                ))}
              </select>
            )}
            <input className={inputClass} placeholder="Or an image URL (https://…)" value={block.options.url}
              onChange={(e) => updateBlock(block.id, () => ({ ...block, options: { ...block.options, url: e.target.value } }), 900)} />
            {block.options.url && <img src={props.mediaSrc(block.options.url)} alt="" className="w-full max-h-32 object-cover rounded-lg" />}
            <input className={inputClass} placeholder="Alt text (describe the image)" value={block.options.alt}
              onChange={(e) => updateBlock(block.id, () => ({ ...block, options: { ...block.options, alt: e.target.value } }), 900)} />
            <input className={inputClass} placeholder="Caption (optional)" value={block.options.caption}
              onChange={(e) => updateBlock(block.id, () => ({ ...block, options: { ...block.options, caption: e.target.value } }), 900)} />
            <input className={inputClass} placeholder="Link when clicked (optional)" value={block.options.link || ''}
              onChange={(e) => updateBlock(block.id, () => ({ ...block, options: { ...block.options, link: e.target.value || undefined } }), 900)} />
          </div>
        );
      case 'links':
      case 'contact': {
        const rows = block.type === 'links' ? block.options.links : block.options.entries;
        const write = (next: Array<{ label: string; url: string }>) =>
          updateBlock(
            block.id,
            () => (block.type === 'links' ? { ...block, options: { links: next } } : { ...block, options: { entries: next } }) as LayoutBlock,
            900
          );
        return (
          <div className="space-y-1.5">
            {rows.map((row, idx) => (
              <div key={idx} className="flex gap-1.5">
                <input className={inputClass} placeholder={block.type === 'contact' ? 'Email, Mastodon…' : 'Label'} value={row.label}
                  onChange={(e) => write(rows.map((r, i) => (i === idx ? { ...r, label: e.target.value } : r)))} />
                <input className={inputClass} placeholder={block.type === 'contact' ? 'mailto: or https://' : 'https://…'} value={row.url}
                  onChange={(e) => write(rows.map((r, i) => (i === idx ? { ...r, url: e.target.value } : r)))} />
                <button type="button" className="px-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs" title="Remove"
                  onClick={() => write(rows.filter((_r, i) => i !== idx))}>✕</button>
              </div>
            ))}
            <button type="button" className="text-xs text-indigo-300 hover:underline" onClick={() => write([...rows, { label: '', url: '' }])}>
              + Add {block.type === 'contact' ? 'contact' : 'link'}
            </button>
          </div>
        );
      }
      case 'featured':
        return (
          <select
            aria-label="Choose featured post or album"
            className={`${selectClass} w-full`}
            value={block.options.canonicalUrl}
            onChange={(e) => updateBlock(block.id, () => ({ ...block, options: { canonicalUrl: e.target.value } }), 200)}
          >
            <option value="">Choose a post or album…</option>
            {featuredOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label.slice(0, 80)}</option>
            ))}
          </select>
        );
      case 'rings':
        return (
          <p className="text-[11px] text-slate-400">
            Cards for the webrings your site is in (including rings you host and belong to), each
            linking to the ring's page.
          </p>
        );
      case 'guestbook':
        return (
          <p className="text-[11px] text-slate-400">
            {props.guestbookConfigured
              ? 'Visitors can open a comment thread (Giscus / Utterances) for your whole page.'
              : 'Set up Giscus or Utterances in Publish & SFTP to use a guestbook; until then this block shows nothing.'}
          </p>
        );
      default:
        return null;
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-sm">Site Design</h2>
        {saving && <span className="text-[10px] text-slate-400">Saving…</span>}
      </div>

      <HorizontalTabs
        ariaLabel="Site design sections"
        tabs={[
          { id: 'templates', label: 'Theme Library', badge: customThemes.length || undefined },
          { id: 'styling', label: 'Style Editor', alert: hasContrastWarning },
          { id: 'layout', label: 'Layout', badge: layout.length },
        ]}
        activeId={designTab}
        onChange={(id) => setDesignTab(id as 'templates' | 'styling' | 'layout')}
      />

      {/* Tab 1: Unified Theme Library */}
      {designTab === 'templates' && (
        <div className="space-y-3">
          <p className="text-[11px] text-slate-400">
            Visual themes style colors, typography, borders, and surfaces across any layout shell while keeping your top banner and avatar intact.
          </p>

          {/* Export / Import / Save actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSaveThemeName(appearance.themeName || '');
                setShowSaveThemeForm((v) => !v);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
            >
              <Save className="w-3 h-3" aria-hidden="true" />
              <span>Save Current</span>
            </button>
            <button
              type="button"
              onClick={() => void handleImportTheme()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
              <span>Import</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportTheme()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              <span>Export</span>
            </button>
          </div>

          {showSaveThemeForm && (
            <form
              onSubmit={(e) => void handleSaveToLibrary(e)}
              className="p-2.5 rounded-xl bg-slate-950 border border-indigo-500/40 space-y-2"
            >
              <p className="text-[11px] font-semibold text-indigo-300">
                Save to Shared Theme Library (available to all Personas)
              </p>
              <input
                type="text"
                required
                maxLength={80}
                value={saveThemeName}
                onChange={(e) => setSaveThemeName(e.target.value)}
                placeholder="Theme name (e.g. Acme Team Dark)"
                aria-label="Theme name"
                className={inputClass}
              />
              <input
                type="text"
                maxLength={240}
                value={saveThemeDesc}
                onChange={(e) => setSaveThemeDesc(e.target.value)}
                placeholder="Short description (optional)"
                aria-label="Theme description"
                className={inputClass}
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                >
                  Save Theme
                </button>
                <button
                  type="button"
                  onClick={() => setShowSaveThemeForm(false)}
                  className="px-2.5 py-1 rounded-lg text-[11px] text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {themeNotice && (
            <p role="status" aria-live="polite" className="text-[11px] text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 rounded-lg px-2.5 py-1.5">
              {themeNotice}
            </p>
          )}

          {/* Category filter pills */}
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter theme library">
            {(
              [
                ['all', `All (${allLibraryThemes.length})`],
                ['curated', 'Curated (7)'],
                ['custom', `Saved (${customThemes.length})`],
                ['skins', 'Classic & Social'],
              ] as const
            ).map(([cat, label]) => (
              <button
                key={cat}
                type="button"
                aria-pressed={themeCategory === cat}
                onClick={() => setThemeCategory(cat)}
                className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition ${
                  themeCategory === cat
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredLibraryThemes.length === 0 ? (
            <p className="text-[11px] text-slate-400 bg-slate-950/60 border border-slate-800 rounded-xl p-3">
              No saved custom themes yet. Customize colors in <strong>Style Editor</strong> and click <strong>Save Current</strong>, or <strong>Import</strong> a <code>.webring-theme.json</code> file.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 max-h-[28rem] overflow-y-auto pr-0.5">
              {filteredLibraryThemes.map((preset) => {
                const isSelected = appearance.themeName === preset.name;
                const bg = preset.appearance.pageBg || '#0f172a';
                const surf = preset.appearance.surfaceBg || '#1e293b';
                const txt = preset.appearance.textColor || '#f8fafc';
                const acc = preset.appearance.accent || '#6366f1';
                const brd = preset.appearance.borderColor || '#334155';
                return (
                  <div
                    key={preset.id}
                    className={`rounded-xl border p-2.5 transition ${
                      isSelected
                        ? 'border-indigo-400 bg-indigo-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => applyVisualTheme(preset)}
                        className="flex-1 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-100 truncate">{preset.name}</span>
                          {preset.category === 'custom' && (
                            <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 font-bold">
                              Saved
                            </span>
                          )}
                        </div>
                        {preset.description && (
                          <p className="text-[10px] text-slate-400 mt-0.5 line-clamp-2">{preset.description}</p>
                        )}
                      </button>

                      {/* Mini visual swatch preview */}
                      <div
                        aria-hidden="true"
                        className="flex items-center gap-0.5 p-1 rounded-md border shrink-0"
                        style={{ background: bg, borderColor: brd }}
                      >
                        <span className="w-3.5 h-3.5 rounded-sm border" style={{ background: surf, borderColor: brd }} />
                        <span className="w-3.5 h-3.5 rounded-sm" style={{ background: acc }} />
                        <span className="w-3.5 h-3.5 rounded-sm border border-black/15" style={{ background: txt }} />
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => applyVisualTheme(preset)}
                        className="text-[11px] font-semibold text-indigo-300 hover:text-indigo-200 hover:underline"
                      >
                        {isSelected ? 'Active theme' : 'Apply theme'}
                      </button>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleExportTheme(preset)}
                          title={`Export ${preset.name} as .webring-theme.json`}
                          aria-label={`Export ${preset.name}`}
                          className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800"
                        >
                          <Download className="w-3 h-3" aria-hidden="true" />
                        </button>
                        {preset.category === 'custom' && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteCustomTheme(preset)}
                            title={`Delete ${preset.name}`}
                            aria-label={`Delete ${preset.name}`}
                            className="p-1 rounded text-rose-300 hover:text-rose-200 hover:bg-slate-800"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Holistic Style Editor */}
      {designTab === 'styling' && (
        <div className="space-y-4">
          {/* Live WCAG Contrast Summary */}
          <div className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-200 inline-flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-indigo-400" aria-hidden="true" />
                <span>WCAG Contrast Check</span>
              </span>
              <button
                type="button"
                onClick={resetCustomPalette}
                className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200"
                title="Reset custom colors back to base shell defaults"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Reset colors</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span
                className={`px-2 py-0.5 rounded-full font-semibold ${
                  textOnSurfaceContrast >= 7
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : textOnSurfaceContrast >= 4.5
                      ? 'bg-cyan-500/15 text-cyan-300'
                      : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                Card text: {textOnSurfaceContrast.toFixed(1)}:1 ({textOnSurfaceContrast >= 7 ? 'AAA' : textOnSurfaceContrast >= 4.5 ? 'AA' : 'Low'})
              </span>
              <span
                className={`px-2 py-0.5 rounded-full font-semibold ${
                  textOnPageContrast >= 7
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : textOnPageContrast >= 4.5
                      ? 'bg-cyan-500/15 text-cyan-300'
                      : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                Page text: {textOnPageContrast.toFixed(1)}:1
              </span>
            </div>
            {(textOnSurfaceContrast < 4.5 || textOnPageContrast < 4.5) && (
              <button
                type="button"
                onClick={autoFixTextContrast}
                className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 underline"
              >
                Auto-fix text contrast →
              </button>
            )}
          </div>

          {/* Holistic Palette Color Pickers */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-300">Theme Colors</p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {(
                [
                  ['pageBg', 'Page background', effectivePageBg],
                  ['surfaceBg', 'Card surface', effectiveSurfaceBg],
                  ['textColor', 'Primary text', effectiveText],
                  ['mutedTextColor', 'Muted text', appearance.mutedTextColor || '#94a3b8'],
                  ['borderColor', 'Borders', appearance.borderColor || '#334155'],
                  ['accent', 'Accent', appearance.accent || themeOption.accent],
                  ['linkColor', 'Links', appearance.linkColor || appearance.accent || themeOption.accent],
                  ['headerBg', 'Header tint', appearance.headerBg || effectiveSurfaceBg],
                ] as const
              ).map(([key, label, fallback]) => (
                <label key={key} className="flex items-center justify-between gap-2 p-1.5 rounded-lg bg-slate-950/70 border border-slate-800">
                  <span className="text-[11px] text-slate-300 truncate">{label}</span>
                  <input
                    type="color"
                    aria-label={label}
                    value={fallback}
                    onChange={(e) => updateAppearance({ [key]: e.target.value } as Partial<Appearance>)}
                    className="w-7 h-6 rounded bg-transparent border border-slate-700 cursor-pointer shrink-0"
                  />
                </label>
              ))}
            </div>
            {appearance.background === 'gradient' && (
              <label className="flex items-center justify-between gap-2 p-1.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs">
                <span className="text-[11px] text-slate-300">Gradient end color</span>
                <input
                  type="color"
                  aria-label="Gradient end color"
                  value={appearance.pageBgSecondary || effectiveSurfaceBg}
                  onChange={(e) => updateAppearance({ pageBgSecondary: e.target.value })}
                  className="w-7 h-6 rounded bg-transparent border border-slate-700 cursor-pointer shrink-0"
                />
              </label>
            )}
          </div>

          {/* Quick Accent Swatches */}
          <div>
            <p className="text-xs font-semibold text-slate-300 mb-1.5">Quick accent swatches</p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => updateAppearance({ accent: undefined })}
                className={`h-7 px-2 rounded-lg text-[10px] border ${!appearance.accent ? 'border-white' : 'border-slate-700'} bg-slate-950`}
              >
                Auto
              </button>
              {ACCENTS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`Accent ${color}`}
                  onClick={() => updateAppearance({ accent: color })}
                  className={`w-7 h-7 rounded-lg border-2 ${appearance.accent === color ? 'border-white' : 'border-transparent'}`}
                  style={{ background: color }}
                />
              ))}
            </div>
            {accentContrast !== null && accentContrast < 3 && (
              <p className="text-[11px] text-amber-300 mt-1.5">
                Accent contrast on page background is low ({accentContrast.toFixed(1)}:1). Try a
                {contrastRatio(effectivePageBg, '#000000') > contrastRatio(effectivePageBg, '#ffffff') ? ' darker' : ' lighter'} shade.
              </p>
            )}
          </div>

          {/* Typography, Spacing & Surface Controls */}
          <div className="grid grid-cols-2 gap-2.5 text-xs text-slate-400">
            {(
              [
                ['font', 'Body font', [['theme', 'As theme'], ['sans', 'Sans'], ['serif', 'Serif'], ['rounded', 'Rounded'], ['mono', 'Mono']]],
                ['headingFont', 'Heading font', [['inherit', 'Same as body'], ['sans', 'Sans'], ['serif', 'Serif'], ['rounded', 'Rounded'], ['mono', 'Mono']]],
                ['fontSize', 'Text size', [['default', 'Default'], ['compact', 'Compact'], ['comfortable', 'Comfortable']]],
                ['density', 'Spacing density', [['balanced', 'Balanced'], ['compact', 'Compact'], ['spacious', 'Spacious']]],
                ['corners', 'Corners', [['rounded', 'Rounded'], ['sharp', 'Sharp'], ['soft', 'Extra soft']]],
                ['borderWidth', 'Border weight', [['thin', 'Thin (1px)'], ['none', 'None'], ['medium', 'Medium (2px)'], ['thick', 'Thick (3px)']]],
                ['shadow', 'Card shadow', [['subtle', 'Subtle'], ['none', 'Flat (none)'], ['elevated', 'Elevated']]],
                ['surface', 'Sections', [['card', 'Cards'], ['flat', 'Flat']]],
                ['background', 'Background', [['theme', 'Solid'], ['gradient', 'Gradient'], ['banner-blur', 'Blurred banner']]],
                ['bannerHeight', 'Banner height', [['medium', 'Medium'], ['short', 'Short'], ['tall', 'Tall']]],
                ['avatarShape', 'Profile photo', [['rounded', 'Rounded square'], ['circle', 'Circle']]],
                ['interactions', 'Interactive extras', [['on', 'On (lightbox, post view)'], ['off', 'Off']]],
              ] as const
            ).map(([key, label, choices]) => (
              <label key={key} className="block">
                {label}
                <select
                  className={`${selectClass} w-full mt-1 text-slate-100`}
                  value={(appearance[key] as string | undefined) || choices[0][0]}
                  onChange={(e) => updateAppearance({ [key]: e.target.value } as Partial<Appearance>)}
                >
                  {choices.map(([value, text]) => (
                    <option key={value} value={value}>{text}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Tab 3: Page Layout */}
      {designTab === 'layout' && (
        <div className="space-y-3">
          {/* Layout Shell Picker */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-slate-300">Layout shell</p>
            <p className="text-[11px] text-slate-400">
              Choose the structural arrangement of your profile. Your visual theme applies across every shell.
            </p>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Layout shell">
              {SHELL_OPTIONS.map((opt) => {
                const isShellActive =
                  opt.shape === 'stack' ? isClassicTheme : theme === opt.id;
                const thumbOpt: ThemeOption = {
                  id: opt.id,
                  group: opt.shape === 'stack' ? 'classic' : 'social',
                  hint: opt.hint,
                  shape: opt.shape,
                  background: effectivePageBg,
                  surface: effectiveSurfaceBg,
                  accent: appearance.accent || themeOption.accent,
                  ink: effectiveText,
                };
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={isShellActive}
                    onClick={() => chooseTheme(opt.id)}
                    className={`text-left p-1.5 rounded-lg border transition ${
                      isShellActive
                        ? 'border-indigo-400 bg-indigo-500/10'
                        : 'border-slate-800 hover:border-slate-600 bg-slate-950/50'
                    }`}
                  >
                    <ThemeThumb option={thumbOpt} />
                    <span className="block text-xs font-semibold text-slate-100 mt-1">{opt.label}</span>
                    <span className="block text-[10px] text-slate-400 leading-tight">{opt.hint}</span>
                  </button>
                );
              })}
            </div>
            {themeOption.suggestedOrder && (
              <button
                type="button"
                onClick={applySuggestedOrder}
                className="text-[11px] px-2.5 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-300"
              >
                Use {THEME_LABELS[theme]}&apos;s suggested block order
              </button>
            )}
          </div>

          {/* Base Structure Picker */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-300">Page structure</p>
              <span className="text-[10px] text-slate-400">Stacks on mobile</span>
            </div>
            <div
              className={`grid grid-cols-2 gap-2 ${isClassicTheme ? '' : 'opacity-50 pointer-events-none select-none'}`}
              role="radiogroup"
              aria-label="Page structure"
              aria-disabled={!isClassicTheme}
            >
              {PAGE_STRUCTURES.map((opt) => {
                const selected = activeStructure === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={!isClassicTheme}
                    onClick={() => chooseStructure(opt.id)}
                    className={`text-left p-1.5 rounded-lg border transition ${
                      selected
                        ? 'border-indigo-400 bg-indigo-500/10'
                        : 'border-slate-800 hover:border-slate-600 bg-slate-950/50'
                    }`}
                  >
                    <StructureThumb structure={opt.id} active={selected} />
                    <span className="block text-xs font-semibold text-slate-100 mt-1">{opt.label}</span>
                    <span className="block text-[10px] text-slate-400 leading-tight">{opt.hint}</span>
                  </button>
                );
              })}
            </div>
            {!isClassicTheme && (
              <p className="text-[11px] text-slate-400 bg-slate-950/70 border border-slate-800 rounded-lg px-2.5 py-1.5">
                Layout is set by <strong className="text-slate-200">{THEME_LABELS[theme]}</strong>.{' '}
                <button
                  type="button"
                  onClick={() => setDesignTab('templates')}
                  className="text-indigo-300 hover:underline font-medium"
                >
                  Switch to a Classic theme
                </button>{' '}
                to use custom column structures (your column placements are remembered).
              </p>
            )}
            {seededNote && useMultiColumn && (
              <p className="text-[11px] text-indigo-300 bg-indigo-500/10 border border-indigo-500/30 rounded-lg px-2.5 py-1.5">
                {seededNote}
              </p>
            )}
          </div>

          <p className="text-[11px] text-slate-400">
            Your banner, photo, name, bio and links stay at the top.{' '}
            {useMultiColumn
              ? 'Drag blocks between columns or use the move button to place content.'
              : 'Drag the blocks below to arrange the rest of the page.'}
          </p>

          {!useMultiColumn ? (
            <ul className="space-y-1.5">
              {layout.map((block, index) => (
                <li
                  key={block.id}
                  draggable
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) move(dragIndex, index);
                    setDragIndex(null);
                  }}
                  onDragEnd={() => setDragIndex(null)}
                  className={`rounded-xl border ${dragIndex === index ? 'border-indigo-400' : 'border-slate-800'} bg-slate-950`}
                >
                  <div className="flex items-center gap-1.5 px-2 py-1.5">
                    <GripVertical className="w-4 h-4 text-slate-400 cursor-grab shrink-0" aria-hidden />
                    <button
                      type="button"
                      onClick={() => setExpanded(expanded === block.id ? null : block.id)}
                      className={`flex-1 text-left text-xs font-medium truncate ${block.visible ? '' : 'text-slate-400 line-through'}`}
                    >
                      {block.title || BLOCK_LABELS[block.type]}
                      {block.title && <span className="text-slate-400 font-normal"> · {BLOCK_LABELS[block.type]}</span>}
                    </button>
                    <button type="button" title="Move up" disabled={index === 0} onClick={() => move(index, index - 1)} className="p-1 rounded hover:bg-slate-800 disabled:opacity-30">
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" title="Move down" disabled={index === layout.length - 1} onClick={() => move(index, index + 1)} className="p-1 rounded hover:bg-slate-800 disabled:opacity-30">
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title={block.visible ? 'Hide' : 'Show'}
                      onClick={() => updateBlock(block.id, (b) => ({ ...b, visible: !b.visible }), 100)}
                      className="p-1 rounded hover:bg-slate-800"
                    >
                      {block.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                    </button>
                    <button
                      type="button"
                      title="Remove block"
                      onClick={() => updateLayout(layout.filter((b) => b.id !== block.id), 100)}
                      className="p-1 rounded hover:bg-slate-800 text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {expanded === block.id && (
                    <div className="px-3 pb-3 pt-1 space-y-2 border-t border-slate-800">
                      <input
                        className={inputClass}
                        placeholder="Heading (leave empty for the default)"
                        value={block.title ?? ''}
                        onChange={(e) => updateBlock(block.id, (b) => ({ ...b, title: e.target.value || undefined }), 900)}
                      />
                      {renderBlockSettings(block)}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div className="space-y-3">
              {(['main', 'aside'] as const).map((region) => {
                const otherRegion: LayoutRegion = region === 'main' ? 'aside' : 'main';
                const regionBlocks = layout.filter((b) => blockRegion(b) === region);
                const meta = regionMeta[region];
                const isDropTarget = dragOverRegion === region;
                return (
                  <div
                    key={region}
                    role="region"
                    aria-label={meta.label}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverRegion !== region) setDragOverRegion(region);
                    }}
                    onDragLeave={() => {
                      if (dragOverRegion === region) setDragOverRegion(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragBlockId) moveBlockToRegion(dragBlockId, region);
                      setDragBlockId(null);
                      setDragOverRegion(null);
                    }}
                    className={`rounded-xl border p-2 space-y-1.5 transition ${
                      isDropTarget
                        ? 'border-indigo-400 bg-indigo-500/10'
                        : 'border-slate-800 bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 px-1">
                      <span className="text-[11px] font-semibold text-slate-200">{meta.label}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                        {meta.pill} · {regionBlocks.length}
                      </span>
                    </div>
                    {regionBlocks.length === 0 ? (
                      <p className="text-[11px] text-slate-400 text-center py-3 px-2 border border-dashed border-slate-800 rounded-lg">
                        Drop a block here, or use the move button on any block. Empty columns collapse automatically.
                      </p>
                    ) : (
                      <ul className="space-y-1.5">
                        {regionBlocks.map((block, rIdx) => (
                          <li
                            key={block.id}
                            draggable
                            onDragStart={(e) => {
                              e.stopPropagation();
                              setDragBlockId(block.id);
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (dragOverRegion !== region) setDragOverRegion(region);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (dragBlockId) moveBlockToRegion(dragBlockId, region, block.id);
                              setDragBlockId(null);
                              setDragOverRegion(null);
                            }}
                            onDragEnd={() => {
                              setDragBlockId(null);
                              setDragOverRegion(null);
                            }}
                            className={`rounded-xl border ${dragBlockId === block.id ? 'border-indigo-400' : 'border-slate-800'} bg-slate-950`}
                          >
                            <div className="flex items-center gap-1 px-2 py-1.5">
                              <GripVertical className="w-4 h-4 text-slate-400 cursor-grab shrink-0" aria-hidden />
                              <button
                                type="button"
                                onClick={() => setExpanded(expanded === block.id ? null : block.id)}
                                className={`flex-1 text-left text-xs font-medium truncate ${block.visible ? '' : 'text-slate-400 line-through'}`}
                              >
                                {block.title || BLOCK_LABELS[block.type]}
                                {block.title && <span className="text-slate-400 font-normal"> · {BLOCK_LABELS[block.type]}</span>}
                              </button>
                              <button
                                type="button"
                                title={`Move to ${regionMeta[otherRegion].short}`}
                                aria-label={`Move ${block.title || BLOCK_LABELS[block.type]} to ${regionMeta[otherRegion].short}`}
                                onClick={() => moveBlockToRegion(block.id, otherRegion)}
                                className="p-1 rounded hover:bg-slate-800 text-indigo-300"
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Move up"
                                disabled={rIdx === 0}
                                onClick={() => moveWithinRegion(block.id, -1)}
                                className="p-1 rounded hover:bg-slate-800 disabled:opacity-30"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title="Move down"
                                disabled={rIdx === regionBlocks.length - 1}
                                onClick={() => moveWithinRegion(block.id, 1)}
                                className="p-1 rounded hover:bg-slate-800 disabled:opacity-30"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                title={block.visible ? 'Hide' : 'Show'}
                                onClick={() => updateBlock(block.id, (b) => ({ ...b, visible: !b.visible }), 100)}
                                className="p-1 rounded hover:bg-slate-800"
                              >
                                {block.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                              </button>
                              <button
                                type="button"
                                title="Remove block"
                                onClick={() => updateLayout(layout.filter((b) => b.id !== block.id), 100)}
                                className="p-1 rounded hover:bg-slate-800 text-rose-300"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {expanded === block.id && (
                              <div className="px-3 pb-3 pt-1 space-y-2 border-t border-slate-800">
                                {region === 'aside' && activeStructure !== 'two-equal' && WIDE_BLOCK_TYPES.includes(block.type) && (
                                  <p className="text-[11px] text-slate-400">
                                    In a narrow sidebar, this block automatically stacks into a single column.
                                  </p>
                                )}
                                <input
                                  className={inputClass}
                                  placeholder="Heading (leave empty for the default)"
                                  value={block.title ?? ''}
                                  onChange={(e) => updateBlock(block.id, (b) => ({ ...b, title: e.target.value || undefined }), 900)}
                                />
                                {renderBlockSettings(block)}
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {layout.length < MAX_LAYOUT_BLOCKS && (
            <div className="flex flex-wrap items-center gap-2">
              <Plus className="w-3.5 h-3.5 text-slate-400" />
              <select
                aria-label="Add a layout block"
                className={selectClass}
                value=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  const block = newBlock(e.target.value as LayoutBlockType);
                  updateLayout([...layout, block], 100);
                  setExpanded(block.id);
                }}
              >
                <option value="">Add a block…</option>
                {(Object.keys(BLOCK_LABELS) as LayoutBlockType[]).map((type) => (
                  <option key={type} value={type}>{BLOCK_LABELS[type]}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => updateLayout(DEFAULT_LAYOUT.map((b) => ({ ...b })), 100)}
                className="ml-auto text-[11px] text-slate-400 hover:text-white"
              >
                Reset to default
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
