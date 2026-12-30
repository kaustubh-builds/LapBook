import {
  APP_CONFIG,
  FONT_BY_ID,
  INK_BY_ID,
  clampFontSize,
} from '../config/appConfig';
import type {
  NotebookBook,
  NotebookPage,
  NotebookSettings,
} from '../types/notebook';

/**
 * Ergonomic helpers and factories derived directly from `APP_CONFIG`.
 * Zero duplicated magic numbers, names, fonts, or colors live here.
 */

export const APP_NAME = APP_CONFIG.identity.appName;
export const APP_SUBTITLE = APP_CONFIG.identity.appSubtitle;
export const STORAGE_ROOT_FOLDER = APP_CONFIG.identity.storageFolder;
export const AUTO_SAVE_DEBOUNCE_MS = APP_CONFIG.timing.autoSaveDebounceMs;
export const PAGE_FLIP_DURATION_MS = APP_CONFIG.timing.pageFlipDurationMs;
export const MAX_BACKUP_SNAPSHOTS = APP_CONFIG.timing.maxBackupSnapshots;
export const MAX_UNDO_DEPTH = APP_CONFIG.timing.maxUndoDepth;

export const FONT_SIZE_MIN = APP_CONFIG.typography.fontSizeMin;
export const FONT_SIZE_MAX = APP_CONFIG.typography.fontSizeMax;
export const FONT_SIZE_STEP = APP_CONFIG.typography.fontSizeStep;
export const DEFAULT_FONT_SIZE = APP_CONFIG.typography.defaultFontSize;
export const DEFAULT_FONT_ID = APP_CONFIG.typography.defaultFont;
export const DEFAULT_INK_ID = APP_CONFIG.typography.defaultInk;

export const INK_OPTIONS = APP_CONFIG.inks;
export const FONT_OPTIONS = APP_CONFIG.fonts;
export { FONT_BY_ID, INK_BY_ID, clampFontSize };

/** Default UI preferences for a fresh installation. */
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

/** Builds the default auto-generated page heading (`page-1`, `page-2`, ...). */
export function formatDefaultPageHeading(pageNumber: number): string {
  return `page-${pageNumber}`;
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

/** Creates a clean blank parchment page with default heading `page-{N}`. */
export function createBlankPage(
  pageNumber: number,
  overrides: Partial<NotebookPage> = {}
): NotebookPage {
  const now = new Date().toISOString();
  const ink = overrides.inkColor ?? DEFAULT_INK_ID;
  const fontSize = clampFontSize(overrides.fontSize ?? DEFAULT_FONT_SIZE);
  return {
    id: overrides.id ?? createPageId(),
    pageNumber,
    heading: overrides.heading ?? formatDefaultPageHeading(pageNumber),
    bodyHtmlOrBlocks: overrides.bodyHtmlOrBlocks ?? '',
    font: overrides.font ?? DEFAULT_FONT_ID,
    fontSize,
    inkColor: ink,
    headingInk: overrides.headingInk ?? APP_CONFIG.typography.headingInk,
    bookmarked: overrides.bookmarked ?? false,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

/** Creates a brand-new book initialized with 2 blank pages (one spread). */
export function createNewBook(
  title: string,
  styleSeed?: Partial<Pick<NotebookPage, 'font' | 'fontSize' | 'inkColor'>>
): NotebookBook {
  const now = new Date().toISOString();
  const font = styleSeed?.font ?? DEFAULT_FONT_ID;
  const fontSize = clampFontSize(styleSeed?.fontSize ?? DEFAULT_FONT_SIZE);
  const inkColor = styleSeed?.inkColor ?? DEFAULT_INK_ID;

  return {
    schemaVersion: APP_CONFIG.schemaVersion,
    id: createBookId(),
    title: title.trim() || APP_CONFIG.identity.untitledBookTitle,
    createdAt: now,
    updatedAt: now,
    currentSpreadIndex: 0,
    currentPageIndex: 0,
    pages: [
      createBlankPage(1, { font, fontSize, inkColor }),
      createBlankPage(2, { font, fontSize, inkColor }),
    ],
  };
}

function styledSpan(
  text: string,
  opts: { ink: 'black' | 'blue' | 'red'; font: keyof typeof FONT_BY_ID; size: number }
): string {
  const inkMeta = INK_BY_ID[opts.ink];
  const fontMeta = FONT_BY_ID[opts.font];
  const size = clampFontSize(opts.size);
  return `<span data-ink="${opts.ink}" data-font="${opts.font}" data-size="${size}" style="color: ${inkMeta.hex}; font-family: ${fontMeta.cssFamily}; font-size: ${size}px;">${text}</span>`;
}

/**
 * Starter multi-book library seeded ONLY on a brand-new install with no saved
 * books or legacy pages.
 */
export function createStarterBooks(): NotebookBook[] {
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
  const today = now.toISOString();
  const folderLabel = `Documents/${APP_CONFIG.identity.storageFolder}/${APP_CONFIG.identity.booksSubdir}/`;

  const dailyJournal: NotebookBook = {
    schemaVersion: APP_CONFIG.schemaVersion,
    id: 'daily-journal',
    title: 'Daily Journal',
    createdAt: dayAgo,
    updatedAt: today,
    currentSpreadIndex: 0,
    currentPageIndex: 0,
    pages: [
      createBlankPage(1, {
        id: 'welcome-001',
        font: 'caveat',
        fontSize: 24,
        inkColor: 'blue',
        headingInk: 'blue',
        bookmarked: true,
        createdAt: dayAgo,
        updatedAt: today,
        bodyHtmlOrBlocks: [
          `<p>${styledSpan('Some thoughts deserve a quiet corner—no feeds, no cloud sync, just warm parchment and ink.', { ink: 'blue', font: 'caveat', size: 24 })}</p>`,
          '<p></p>',
          `<p>${styledSpan('Pick a fountain-pen swatch above to write in ', { ink: 'blue', font: 'caveat', size: 24 })}${styledSpan('<strong>classic royal blue</strong>', { ink: 'blue', font: 'caveat', size: 24 })}${styledSpan(', ', { ink: 'blue', font: 'caveat', size: 24 })}${styledSpan('<strong>soft charcoal black</strong>', { ink: 'black', font: 'caveat', size: 24 })}${styledSpan(', or ', { ink: 'blue', font: 'caveat', size: 24 })}${styledSpan('<strong>deep oxblood red</strong>', { ink: 'red', font: 'caveat', size: 24 })}${styledSpan('. Changing ink, font, or size only affects selected or newly typed text.', { ink: 'blue', font: 'caveat', size: 24 })}</p>`,
          '<p></p>',
          `<p>${styledSpan('Each book on the leather spine saves locally at ', { ink: 'blue', font: 'caveat', size: 24 })}${styledSpan(`<em>${folderLabel}</em>`, { ink: 'black', font: 'caveat', size: 24 })}${styledSpan(' with atomic writes and daily backups.', { ink: 'blue', font: 'caveat', size: 24 })}</p>`,
          '<p></p>',
          `<p>${styledSpan('<u>Effortless page turns:</u>', { ink: 'blue', font: 'caveat', size: 24 })}</p>`,
          `<p>${styledSpan('• Use <strong>Ctrl+PageDown</strong> (or <strong>Next &gt;</strong>) to turn pages while typing.', { ink: 'blue', font: 'caveat', size: 24 })}</p>`,
          `<p>${styledSpan('• Press <strong>F11</strong> to open the full two-page hardcover spread.', { ink: 'blue', font: 'caveat', size: 24 })}</p>`,
        ].join(''),
      }),
      createBlankPage(2, {
        id: 'notes-002',
        font: 'kalam',
        fontSize: 22,
        inkColor: 'black',
        headingInk: 'blue',
        createdAt: today,
        updatedAt: today,
        bodyHtmlOrBlocks: [
          `<p>${styledSpan('Sketching out a calmer desk routine before the inbox opens:', { ink: 'black', font: 'kalam', size: 22 })}</p>`,
          '<p></p>',
          `<p>${styledSpan('1. Twenty minutes of handwritten planning with coffee.', { ink: 'blue', font: 'kalam', size: 22 })}</p>`,
          `<p>${styledSpan('2. One clear priority underlined in crimson before noon.', { ink: 'blue', font: 'kalam', size: 22 })}</p>`,
          `<p>${styledSpan('<u>Reminder: keep ideas short, honest, and revisitable.</u>', { ink: 'red', font: 'kalam', size: 22 })}</p>`,
          '<p></p>',
          `<p>${styledSpan('<em>“Write what should not be forgotten.”</em> — Isabel Allende', { ink: 'black', font: 'kalam', size: 22 })}</p>`,
        ].join(''),
      }),
      createBlankPage(3, {
        id: 'reading-003',
        font: 'patrick-hand',
        fontSize: 22,
        inkColor: 'blue',
        headingInk: 'blue',
        createdAt: today,
        updatedAt: today,
        bodyHtmlOrBlocks: [
          `<p>${styledSpan('<strong>Shelf list for this winter:</strong>', { ink: 'red', font: 'patrick-hand', size: 22 })}</p>`,
          `<p>${styledSpan('• <em>The Shadow of the Wind</em> — Carlos Ruiz Zafón', { ink: 'blue', font: 'patrick-hand', size: 22 })}</p>`,
          `<p>${styledSpan('• <em>Invisible Cities</em> — Italo Calvino', { ink: 'blue', font: 'patrick-hand', size: 22 })}</p>`,
          `<p>${styledSpan('• <em>Letters to a Young Poet</em> — Rainer Maria Rilke', { ink: 'blue', font: 'patrick-hand', size: 22 })}</p>`,
          '<p></p>',
          `<p>${styledSpan('Keep typing past the last ruled line and text flows straight onto the next page.', { ink: 'blue', font: 'patrick-hand', size: 22 })}</p>`,
        ].join(''),
      }),
      createBlankPage(4, {
        id: 'blank-004',
        font: 'caveat',
        fontSize: 24,
        inkColor: 'blue',
        headingInk: 'blue',
        createdAt: today,
        updatedAt: today,
      }),
    ],
  };

  const ideasBook: NotebookBook = {
    schemaVersion: APP_CONFIG.schemaVersion,
    id: 'ideas-sketches',
    title: 'Ideas & Sketches',
    createdAt: today,
    updatedAt: today,
    currentSpreadIndex: 0,
    currentPageIndex: 0,
    pages: [
      createBlankPage(1, {
        id: 'sparks-001',
        font: 'kalam',
        fontSize: 22,
        inkColor: 'blue',
        headingInk: 'blue',
        createdAt: today,
        updatedAt: today,
        bodyHtmlOrBlocks: [
          `<p>${styledSpan('A separate volume for rough notes, project sketches, and late-night thoughts.', { ink: 'black', font: 'kalam', size: 22 })}</p>`,
          '<p></p>',
          `<p>${styledSpan('• Keep each notebook focused on a single chapter of life.', { ink: 'red', font: 'kalam', size: 22 })}</p>`,
          `<p>${styledSpan('• Press <strong>Ctrl+F</strong> to search across all books on your shelf instantly.', { ink: 'blue', font: 'kalam', size: 22 })}</p>`,
        ].join(''),
      }),
      createBlankPage(2, {
        id: 'sparks-002',
        font: 'kalam',
        fontSize: 22,
        inkColor: 'blue',
        headingInk: 'blue',
        createdAt: today,
        updatedAt: today,
      }),
    ],
  };

  return [dailyJournal, ideasBook];
}
