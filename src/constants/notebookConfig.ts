import type {
  FontId,
  FontOption,
  InkId,
  InkOption,
  NotebookBook,
  NotebookPage,
  NotebookSettings,
} from '../types/notebook';

/**
 * Shared constants, typography math, ink palettes, and multi-book starter
 * library for LapBook — Old Book Notebook.
 */

export const APP_NAME = 'LapBook';
export const APP_SUBTITLE = 'Old Book Notebook';

/** Root folder inside the user's OS `Documents` directory (Tauri FS mode). */
export const STORAGE_ROOT_FOLDER = 'OldBookNotes';

/** Debounce interval (ms) after typing stops before writing a book to disk. */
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
 * Each font includes a subtle `baselineOffsetAt24` adjustment so cursive
 * strokes rest naturally *on* the horizontal ruled lines across 18px–36px.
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
 * Eliminates subpixel cumulative drift between handwriting baselines and the
 * CSS repeating linear-gradient horizontal rules (`#D6C7A9`).
 */
export function getLineHeightPx(fontSize: number): number {
  const clamped = Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, fontSize));
  return Math.round((clamped * 1.66) / 2) * 2;
}

/** Scales a font's baseline correction gently with active font size. */
export function getBaselineOffsetPx(fontId: FontId, fontSize: number): number {
  const option = FONT_BY_ID[fontId] ?? FONT_BY_ID[DEFAULT_FONT_ID];
  return Math.round((option.baselineOffsetAt24 * fontSize) / 24);
}

/** Default UI preferences for a fresh LapBook installation. */
export const DEFAULT_SETTINGS: NotebookSettings = {
  activeBookId: null,
  sidebarCollapsed: false,
  candlelightMode: false,
  soundMuted: false,
  lastBackupDate: null,
};

/** Generates a filesystem-safe unique ID for a new page or book. */
export function createUniqueId(prefix = 'id'): string {
  const timePart = Date.now().toString(36);
  const randPart = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${timePart}-${randPart}`;
}

export function createPageId(): string {
  return createUniqueId('pg');
}

export function createBookId(): string {
  return createUniqueId('bk');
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

/** Creates a single clean blank parchment page defaulting heading to `page-{N}` in bold fountain blue. */
export function createBlankPage(
  pageNumber: number,
  overrides: Partial<NotebookPage> = {}
): NotebookPage {
  const now = new Date().toISOString();
  const ink = overrides.inkColor ?? DEFAULT_INK_ID;
  return {
    id: createPageId(),
    pageNumber,
    heading: overrides.heading ?? `page-${pageNumber}`,
    bodyHtmlOrBlocks: '',
    font: DEFAULT_FONT_ID,
    fontSize: DEFAULT_FONT_SIZE,
    inkColor: ink,
    headingInk: overrides.headingInk ?? DEFAULT_INK_ID,
    bookmarked: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

/**
 * Creates a brand-new Book / Notebook initialized with 2 blank pages (a full
 * left/right spread ready immediately for both normal and fullscreen views).
 */
export function createNewBook(
  title: string,
  styleSeed?: Partial<Pick<NotebookPage, 'font' | 'fontSize' | 'inkColor'>>
): NotebookBook {
  const now = new Date().toISOString();
  const font = styleSeed?.font ?? DEFAULT_FONT_ID;
  const fontSize = styleSeed?.fontSize ?? DEFAULT_FONT_SIZE;
  const inkColor = styleSeed?.inkColor ?? DEFAULT_INK_ID;

  return {
    id: createBookId(),
    title: title.trim() || 'Untitled Notebook',
    createdAt: now,
    updatedAt: now,
    currentSpreadIndex: 0,
    currentPageIndex: 0,
    pages: [
      createBlankPage(1, { font, fontSize, inkColor, headingInk: DEFAULT_INK_ID }),
      createBlankPage(2, { font, fontSize, inkColor, headingInk: DEFAULT_INK_ID }),
    ],
  };
}

/**
 * Starter multi-book library seeded ONLY on a brand-new install with no saved
 * books or legacy pages. Contains 2 books with even page counts so fullscreen
 * two-page spreads open seamlessly right out of the box.
 */
export function createStarterBooks(): NotebookBook[] {
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
  const today = now.toISOString();

  const dailyJournal: NotebookBook = {
    id: 'daily-journal',
    title: 'Daily Journal',
    createdAt: dayAgo,
    updatedAt: today,
    currentSpreadIndex: 0,
    currentPageIndex: 0,
    pages: [
      {
        id: 'welcome-001',
        pageNumber: 1,
        heading: 'page-1',
        bodyHtmlOrBlocks: [
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;">Some thoughts deserve a quiet corner—no feeds, no cloud sync, just warm parchment and ink.</span></div>`,
          '<div><br></div>',
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;">Pick a fountain-pen swatch above to write in <b>classic royal blue</b>, </span><span style="color: rgb(28, 27, 26); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;"><b>soft charcoal black</b></span><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;">, or </span><span style="color: rgb(139, 30, 36); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;"><b>deep oxblood red</b></span><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;">. Changing ink, font, or size only affects newly typed or selected text!</span></div>`,
          '<div><br></div>',
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;">Each book on the leather spine saves locally at </span><span style="color: rgb(28, 27, 26); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;"><i>Documents/OldBookNotes/books/</i></span><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;"> with atomic writes and daily backups.</span></div>`,
          '<div><br></div>',
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;"><u>Effortless page turns:</u></span></div>`,
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;">• Turn with <b>Next &gt;</b> or <b>Ctrl+→</b> — reaching the end auto-creates a fresh blank page!</span></div>`,
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.caveat.cssFamily}; font-size: 24px;">• Press <b>F11</b> to open the full two-page hardcover spread.</span></div>`,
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
        heading: 'page-2',
        bodyHtmlOrBlocks: [
          `<div><span style="color: rgb(28, 27, 26); font-family: ${FONT_BY_ID.kalam.cssFamily}; font-size: 22px;">Sketching out a calmer desk routine before the inbox opens:</span></div>`,
          '<div><br></div>',
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.kalam.cssFamily}; font-size: 22px;">1. Twenty minutes of handwritten planning with coffee.</span></div>`,
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.kalam.cssFamily}; font-size: 22px;">2. One clear priority underlined in crimson before noon.</span></div>`,
          `<div><span style="color: rgb(139, 30, 36); font-family: ${FONT_BY_ID.kalam.cssFamily}; font-size: 22px;"><u>Reminder: keep ideas short, honest, and revisitable.</u></span></div>`,
          '<div><br></div>',
          `<div><span style="color: rgb(28, 27, 26); font-family: ${FONT_BY_ID.kalam.cssFamily}; font-size: 22px;"><i>“Write what should not be forgotten.”</i> — Isabel Allende</span></div>`,
        ].join(''),
        font: 'kalam',
        fontSize: 22,
        inkColor: 'black',
        headingInk: 'blue',
        bookmarked: false,
        createdAt: today,
        updatedAt: today,
      },
      {
        id: 'reading-003',
        pageNumber: 3,
        heading: 'page-3',
        bodyHtmlOrBlocks: [
          `<div><span style="color: rgb(139, 30, 36); font-family: ${FONT_BY_ID['patrick-hand'].cssFamily}; font-size: 22px;"><b>Shelf list for this winter:</b></span></div>`,
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID['patrick-hand'].cssFamily}; font-size: 22px;">• <i>The Shadow of the Wind</i> — Carlos Ruiz Zafón</span></div>`,
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID['patrick-hand'].cssFamily}; font-size: 22px;">• <i>Invisible Cities</i> — Italo Calvino</span></div>`,
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID['patrick-hand'].cssFamily}; font-size: 22px;">• <i>Letters to a Young Poet</i> — Rainer Maria Rilke</span></div>`,
          '<div><br></div>',
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID['patrick-hand'].cssFamily}; font-size: 22px;">Turn past the final page with <b>→</b> anytime to add fresh sheets automatically.</span></div>`,
        ].join(''),
        font: 'patrick-hand',
        fontSize: 22,
        inkColor: 'blue',
        headingInk: 'blue',
        bookmarked: false,
        createdAt: today,
        updatedAt: today,
      },
      createBlankPage(4, {
        id: 'blank-004',
        font: 'caveat',
        fontSize: 24,
        inkColor: 'blue',
        headingInk: 'blue',
      }),
    ],
  };

  const ideasBook: NotebookBook = {
    id: 'ideas-sketches',
    title: 'Ideas & Sketches',
    createdAt: today,
    updatedAt: today,
    currentSpreadIndex: 0,
    currentPageIndex: 0,
    pages: [
      {
        id: 'sparks-001',
        pageNumber: 1,
        heading: 'page-1',
        bodyHtmlOrBlocks: [
          `<div><span style="color: rgb(28, 27, 26); font-family: ${FONT_BY_ID.kalam.cssFamily}; font-size: 22px;">A separate volume for rough notes, project sketches, and late-night thoughts.</span></div>`,
          '<div><br></div>',
          `<div><span style="color: rgb(139, 30, 36); font-family: ${FONT_BY_ID.kalam.cssFamily}; font-size: 22px;">• Keep each notebook focused on a single chapter of life.</span></div>`,
          `<div><span style="color: rgb(27, 59, 111); font-family: ${FONT_BY_ID.kalam.cssFamily}; font-size: 22px;">• Press <b>Ctrl+F</b> to search across all books on your shelf instantly.</span></div>`,
        ].join(''),
        font: 'kalam',
        fontSize: 22,
        inkColor: 'blue',
        headingInk: 'blue',
        bookmarked: false,
        createdAt: today,
        updatedAt: today,
      },
      createBlankPage(2, {
        id: 'sparks-002',
        font: 'kalam',
        fontSize: 22,
        inkColor: 'blue',
        headingInk: 'blue',
      }),
    ],
  };

  return [dailyJournal, ideasBook];
}
