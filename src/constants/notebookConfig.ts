import type {
  FontId,
  FontOption,
  InkId,
  InkOption,
  NotebookPage,
  NotebookSettings,
} from '../types/notebook';

/**
 * Shared constants, typography math, ink palettes, and first-launch
 * sample pages for LapBook.
 */

export const APP_NAME = 'LapBook';
export const APP_SUBTITLE = 'Old Book Notebook';

/** Root folder inside the user's OS `Documents` directory (Tauri FS mode). */
export const STORAGE_ROOT_FOLDER = 'OldBookNotes';

/** Debounce interval (ms) after typing stops before writing to disk. */
export const AUTO_SAVE_DEBOUNCE_MS = 500;

/** Duration (ms) of the 3D CSS page-flip animation. */
export const PAGE_FLIP_DURATION_MS = 560;

/** Maximum daily rolling backups retained inside `backups/`. */
export const MAX_BACKUP_SNAPSHOTS = 30;

/** Bounds and increment for the toolbar font-size stepper. */
export const FONT_SIZE_MIN = 18;
export const FONT_SIZE_MAX = 36;
export const FONT_SIZE_STEP = 2;
export const DEFAULT_FONT_SIZE = 24;
export const DEFAULT_FONT_ID: FontId = 'caveat';
export const DEFAULT_INK_ID: InkId = 'blue';

/**
 * The three fountain-pen inks matching the exact palette specification.
 * Royal fountain blue is active by default on launch.
 */
export const INK_OPTIONS: readonly InkOption[] = [
  {
    id: 'black',
    label: 'Black Ink',
    hex: '#1C1B1A',
    glow: 'rgba(28, 27, 26, 0.22)',
    description: 'Soft charcoal ink (Alt+1)',
    shortcutDigit: '1',
  },
  {
    id: 'blue',
    label: 'Blue Ink',
    hex: '#1B3B6F',
    glow: 'rgba(27, 59, 111, 0.26)',
    description: 'Classic royal fountain blue (Alt+2)',
    shortcutDigit: '2',
  },
  {
    id: 'red',
    label: 'Red Ink',
    hex: '#8B1E24',
    glow: 'rgba(139, 30, 36, 0.25)',
    description: 'Deep oxblood crimson ink (Alt+3)',
    shortcutDigit: '3',
  },
] as const;

/** Quick lookup map from `InkId` to its full metadata object. */
export const INK_BY_ID: Record<InkId, InkOption> = {
  black: INK_OPTIONS[0],
  blue: INK_OPTIONS[1],
  red: INK_OPTIONS[2],
};

/**
 * Five offline handwriting fonts bundled via `@fontsource/*`.
 * Each font includes a subtle `baselineOffsetAt24` adjustment because
 * cursive typefaces differ slightly in ascender/descender metrics.
 */
export const FONT_OPTIONS: readonly FontOption[] = [
  {
    id: 'caveat',
    label: 'Caveat',
    cssFamily: "'Caveat', 'Segoe Script', 'Brush Script MT', cursive",
    baselineOffsetAt24: 1,
    headingScale: 1.48,
    vibe: 'Fluid journal brush',
  },
  {
    id: 'kalam',
    label: 'Kalam',
    cssFamily: "'Kalam', 'Segoe Print', 'Comic Sans MS', cursive",
    baselineOffsetAt24: 0,
    headingScale: 1.28,
    vibe: 'Warm ballpoint print',
  },
  {
    id: 'patrick-hand',
    label: 'Patrick Hand',
    cssFamily: "'Patrick Hand', 'Segoe Print', 'Bradley Hand', cursive",
    baselineOffsetAt24: 0,
    headingScale: 1.26,
    vibe: 'Neat everyday script',
  },
  {
    id: 'shadows-into-light',
    label: 'Shadows Into Light',
    cssFamily: "'Shadows Into Light', 'Segoe Script', cursive",
    baselineOffsetAt24: 0,
    headingScale: 1.32,
    vibe: 'Airy tall handwriting',
  },
  {
    id: 'dancing-script',
    label: 'Dancing Script',
    cssFamily: "'Dancing Script', 'Segoe Script', 'Apple Chancery', cursive",
    baselineOffsetAt24: 4,
    headingScale: 1.44,
    vibe: 'Classic calligraphy',
  },
] as const;

/** Quick lookup map from `FontId` to its full metadata object. */
export const FONT_BY_ID: Record<FontId, FontOption> = {
  caveat: FONT_OPTIONS[0],
  kalam: FONT_OPTIONS[1],
  'patrick-hand': FONT_OPTIONS[2],
  'shadows-into-light': FONT_OPTIONS[3],
  'dancing-script': FONT_OPTIONS[4],
};

/**
 * Computes an exact *even integer* line height in pixels for a given font size.
 *
 * Why even integer pixels?
 * If `line-height` is fractional (e.g. `38.4px`), browsers round individual
 * lines and repeating CSS linear-gradients differently, causing handwriting
 * to gradually drift off the ruled lines after ~10 lines. Returning an even
 * integer keeps every text baseline mathematically locked to `#D6C7A9` rules.
 */
export function getLineHeightPx(fontSize: number): number {
  const clamped = Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, fontSize));
  return Math.round((clamped * 1.66) / 2) * 2;
}

/**
 * Scales a font's baseline correction gently with the active font size so
 * strokes stay seated on the rule across the entire 18px–36px range.
 */
export function getBaselineOffsetPx(fontId: FontId, fontSize: number): number {
  const option = FONT_BY_ID[fontId] ?? FONT_BY_ID[DEFAULT_FONT_ID];
  return Math.round((option.baselineOffsetAt24 * fontSize) / 24);
}

/** Default UI preferences for a fresh notebook install. */
export const DEFAULT_SETTINGS: NotebookSettings = {
  activePageId: null,
  sidebarCollapsed: false,
  candlelightMode: false,
  soundMuted: false,
  lastBackupDate: null,
};

/** Generates a filesystem-safe unique ID for a new notebook page. */
export function createPageId(): string {
  const timePart = Date.now().toString(36);
  const randPart = Math.random().toString(36).slice(2, 8);
  return `${timePart}-${randPart}`;
}

/** Formats an ISO timestamp as a quiet sepia journal date, e.g. `29 Dec 2026`. */
export function formatDateStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/** Formats a Date object as `YYYY-MM-DD` for daily rolling backup filenames. */
export function toLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Creates a clean blank page ready to be written on.
 */
export function createBlankPage(
  pageNumber: number,
  overrides: Partial<NotebookPage> = {}
): NotebookPage {
  const now = new Date().toISOString();
  return {
    id: createPageId(),
    pageNumber,
    heading: '',
    bodyHtmlOrBlocks: '',
    font: DEFAULT_FONT_ID,
    fontSize: DEFAULT_FONT_SIZE,
    inkColor: DEFAULT_INK_ID,
    headingInk: overrides.inkColor ?? DEFAULT_INK_ID,
    bookmarked: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/**
 * Starter pages seeded ONLY when a brand-new notebook has zero saved pages.
 * They showcase fountain-pen inks, offline handwriting fonts, silk ribbons,
 * and clean ruled-line spacing while serving as a welcoming quick-start guide.
 */
export function createStarterPages(): NotebookPage[] {
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
  const today = now.toISOString();

  return [
    {
      id: 'welcome-001',
      pageNumber: 1,
      heading: 'Welcome to LapBook',
      bodyHtmlOrBlocks: [
        '<div><span style="color: rgb(27, 59, 111);">Some thoughts deserve a quiet corner—no feeds, no cloud sync, just warm parchment and ink.</span></div>',
        '<div><br></div>',
        '<div><span style="color: rgb(27, 59, 111);">Pick a fountain-pen swatch above to write in <b>classic royal blue</b>, </span><span style="color: rgb(28, 27, 26);"><b>soft charcoal black</b></span><span style="color: rgb(27, 59, 111);">, or </span><span style="color: rgb(139, 30, 36);"><b>deep oxblood red</b></span><span style="color: rgb(27, 59, 111);">. Select any phrase to recolor it, or press <b>Alt+1 / 2 / 3</b> to swap ink mid-sentence.</span></div>',
        '<div><br></div>',
        '<div><span style="color: rgb(27, 59, 111);">Everything you write is auto-saved safely on this computer inside </span><span style="color: rgb(28, 27, 26);"><i>Documents/OldBookNotes/</i></span><span style="color: rgb(27, 59, 111);"> with atomic writes and daily rolling backups.</span></div>',
        '<div><br></div>',
        '<div><span style="color: rgb(27, 59, 111);"><u>Quick comforts to try:</u></span></div>',
        '<div><span style="color: rgb(27, 59, 111);">• Press <b>F11</b> for distraction-free Focus Mode.</span></div>',
        '<div><span style="color: rgb(27, 59, 111);">• Click the <b>lamp icon</b> for warm evening Candlelight.</span></div>',
        '<div><span style="color: rgb(27, 59, 111);">• Drop the <b>crimson silk ribbon</b> to bookmark important pages.</span></div>',
        '<div><span style="color: rgb(27, 59, 111);">• Press <b>Ctrl+F</b> to jump across every note instantly.</span></div>',
      ].join(''),
      font: 'caveat',
      fontSize: 24,
      inkColor: 'blue',
      headingInk: 'blue',
      bookmarked: true,
      createdAt: dayAgo,
      updatedAt: today,
    },
    {
      id: 'notes-002',
      pageNumber: 2,
      heading: 'Quiet Morning Ideas',
      bodyHtmlOrBlocks: [
        '<div><span style="color: rgb(28, 27, 26);">Sketching out a calmer desk routine before the inbox opens:</span></div>',
        '<div><br></div>',
        '<div><span style="color: rgb(27, 59, 111);">1. Twenty minutes of handwritten planning with coffee.</span></div>',
        '<div><span style="color: rgb(27, 59, 111);">2. One clear priority underlined in crimson before noon.</span></div>',
        '<div><span style="color: rgb(139, 30, 36);"><u>Reminder: keep ideas short, honest, and revisitable.</u></span></div>',
        '<div><br></div>',
        '<div><span style="color: rgb(28, 27, 26);"><i>“Write what should not be forgotten.”</i> — Isabel Allende</span></div>',
      ].join(''),
      font: 'kalam',
      fontSize: 22,
      inkColor: 'black',
      headingInk: 'black',
      bookmarked: false,
      createdAt: today,
      updatedAt: today,
    },
    {
      id: 'reading-003',
      pageNumber: 3,
      heading: 'Reading & Quotes',
      bodyHtmlOrBlocks: [
        '<div><span style="color: rgb(139, 30, 36);"><b>Shelf list for this winter:</b></span></div>',
        '<div><span style="color: rgb(27, 59, 111);">• <i>The Shadow of the Wind</i> — Carlos Ruiz Zafón</span></div>',
        '<div><span style="color: rgb(27, 59, 111);">• <i>Invisible Cities</i> — Italo Calvino</span></div>',
        '<div><span style="color: rgb(27, 59, 111);">• <i>Letters to a Young Poet</i> — Rainer Maria Rilke</span></div>',
        '<div><br></div>',
        '<div><span style="color: rgb(27, 59, 111);">Add a new page anytime with <b>Ctrl+N</b>, or click <b>+ New Page</b> on the stitched leather spine.</span></div>',
      ].join(''),
      font: 'patrick-hand',
      fontSize: 22,
      inkColor: 'blue',
      headingInk: 'blue',
      bookmarked: false,
      createdAt: today,
      updatedAt: today,
    },
  ];
}
