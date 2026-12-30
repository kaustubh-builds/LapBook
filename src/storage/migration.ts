import {
  APP_CONFIG,
  clampFontSize,
  isValidFontId,
  isValidInkId,
} from '../config/appConfig';
import {
  createBlankPage,
  createBookId,
  formatDefaultPageHeading,
} from '../constants/notebookConfig';
import type {
  BackupSnapshot,
  NotebookBook,
  NotebookPage,
  RecoveryNotice,
} from '../types/notebook';
import { sanitizePageHtml } from '../utils/sanitize';

/**
 * Pure schema validation, migration, and backup-based recovery helpers.
 *
 * Schema history:
 *  - v1: flat legacy `pages/page-*.json` array
 *  - v2: per-book `books/{bookId}.json` without `schemaVersion`
 *  - v3: current schema with `schemaVersion: 3`, sanitized `<p>` HTML,
 *        validated font/ink identifiers, and clamped single-line font sizes
 */

/** Strips any unexpected path characters so IDs are 100% filesystem-safe. */
export function safeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '');
}

/** Returns true if `value` is a non-null plain object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Detects whether a raw parsed book payload needs migration to current schema. */
export function needsBookMigration(raw: unknown): boolean {
  if (!isRecord(raw)) return false;
  const ver = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 2;
  return ver < APP_CONFIG.schemaVersion;
}

/** Strictly validates whether a parsed JSON value looks like a usable page. */
export function isValidRawPage(raw: unknown): raw is Partial<NotebookPage> {
  if (!isRecord(raw)) return false;
  if (raw.bodyHtmlOrBlocks !== undefined && typeof raw.bodyHtmlOrBlocks !== 'string') {
    return false;
  }
  if (raw.heading !== undefined && typeof raw.heading !== 'string') {
    return false;
  }
  return true;
}

/** Strictly validates whether a parsed JSON value looks like a usable book. */
export function isValidRawBook(raw: unknown): raw is Partial<NotebookBook> & { pages: unknown[] } {
  if (!isRecord(raw)) return false;
  if (typeof raw.id !== 'string' || safeId(raw.id).length === 0) return false;
  if (!Array.isArray(raw.pages) || raw.pages.length === 0) return false;
  return raw.pages.every(isValidRawPage);
}

/** Normalizes and validates one page object into the current v3 schema. */
export function normalizePage(raw: Partial<NotebookPage>, pageNumber: number): NotebookPage {
  const now = new Date().toISOString();
  const safeFont = isValidFontId(raw.font) ? raw.font : APP_CONFIG.typography.defaultFont;
  const safeInk = isValidInkId(raw.inkColor) ? raw.inkColor : APP_CONFIG.typography.defaultInk;
  const safeHeadingInk = isValidInkId(raw.headingInk)
    ? raw.headingInk
    : APP_CONFIG.typography.headingInk;
  const safeFontSize = clampFontSize(
    typeof raw.fontSize === 'number' ? raw.fontSize : APP_CONFIG.typography.defaultFontSize
  );
  const rawHeading = typeof raw.heading === 'string' ? raw.heading.trim() : '';

  return {
    id: safeId(typeof raw.id === 'string' && raw.id.trim() ? raw.id : `pg-${pageNumber}`),
    pageNumber,
    heading: rawHeading.length > 0 ? rawHeading : formatDefaultPageHeading(pageNumber),
    bodyHtmlOrBlocks:
      typeof raw.bodyHtmlOrBlocks === 'string' ? sanitizePageHtml(raw.bodyHtmlOrBlocks) : '',
    font: safeFont,
    fontSize: safeFontSize,
    inkColor: safeInk,
    headingInk: safeHeadingInk,
    bookmarked: Boolean(raw.bookmarked),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
  };
}

/** Normalizes and validates a book object into the current v3 schema. */
export function normalizeBook(raw: Partial<NotebookBook>, fallbackIdx: number): NotebookBook {
  const now = new Date().toISOString();
  const rawPages = Array.isArray(raw.pages) ? raw.pages.filter(isValidRawPage) : [];
  const pages =
    rawPages.length > 0
      ? rawPages
          .map((p, idx) => normalizePage(p, typeof p.pageNumber === 'number' ? p.pageNumber : idx + 1))
          .sort((a, b) => a.pageNumber - b.pageNumber)
          .map((p, idx) => ({ ...p, pageNumber: idx + 1 }))
      : [createBlankPage(1), createBlankPage(2)];

  const maxIdx = Math.max(0, pages.length - 1);
  const rawPageIdx =
    typeof raw.currentPageIndex === 'number' && Number.isFinite(raw.currentPageIndex)
      ? Math.floor(raw.currentPageIndex)
      : typeof raw.currentSpreadIndex === 'number' && Number.isFinite(raw.currentSpreadIndex)
      ? Math.floor(raw.currentSpreadIndex) * 2
      : 0;
  const currentPageIndex = Math.max(0, Math.min(maxIdx, rawPageIdx));

  const title =
    typeof raw.title === 'string' && raw.title.trim().length > 0
      ? raw.title.trim()
      : `Notebook ${fallbackIdx}`;

  return {
    schemaVersion: APP_CONFIG.schemaVersion,
    id: safeId(typeof raw.id === 'string' && raw.id.trim() ? raw.id : `bk-${fallbackIdx}`),
    title,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
    currentPageIndex,
    currentSpreadIndex: Math.floor(currentPageIndex / 2),
    pages,
    ...(typeof raw.deletedAt === 'string' ? { deletedAt: raw.deletedAt } : {}),
  };
}

/** Converts flat legacy v1 pages into a valid even-length v3 book. */
export function migrateLegacyPagesToBook(legacyPages: NotebookPage[]): NotebookBook {
  const validPages = legacyPages.filter(isValidRawPage);
  const pages = validPages
    .map((p, idx) => normalizePage(p, typeof p.pageNumber === 'number' ? p.pageNumber : idx + 1))
    .sort((a, b) => a.pageNumber - b.pageNumber)
    .map((p, idx) => ({ ...p, pageNumber: idx + 1 }));

  if (pages.length === 0) {
    pages.push(createBlankPage(1), createBlankPage(2));
  } else if (pages.length % 2 === 1) {
    const last = pages[pages.length - 1];
    pages.push(
      createBlankPage(pages.length + 1, {
        font: last.font,
        fontSize: last.fontSize,
        inkColor: last.inkColor,
        headingInk: last.headingInk ?? APP_CONFIG.typography.headingInk,
      })
    );
  }

  const now = new Date().toISOString();
  return {
    schemaVersion: APP_CONFIG.schemaVersion,
    id: createBookId(),
    title: APP_CONFIG.identity.legacyBookTitle,
    createdAt: pages[0]?.createdAt ?? now,
    updatedAt: now,
    currentPageIndex: 0,
    currentSpreadIndex: 0,
    pages,
  };
}

/** Attempts to recover a corrupted book by searching backups newest-first. */
export function findBookInBackups(
  bookId: string,
  backups: readonly BackupSnapshot[]
): { book: NotebookBook; backup: BackupSnapshot } | null {
  const sorted = [...backups].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const targetId = safeId(bookId);

  for (const snap of sorted) {
    const match = snap.books.find((b) => safeId(b.id) === targetId && isValidRawBook(b));
    if (match) {
      return {
        book: normalizeBook(match, 1),
        backup: snap,
      };
    }
  }
  return null;
}

/** Extracts a book ID hint from a filename such as `daily-journal.json`. */
export function bookIdFromFileName(fileName: string): string {
  return safeId(fileName.replace(/\.json$/i, ''));
}

/** Builds a user-readable recovery notice. */
export function createRecoveryNotice(
  fileName: string,
  bookId: string,
  reason: string,
  backupLabel?: string
): RecoveryNotice {
  return {
    fileName,
    bookId,
    recovered: Boolean(backupLabel),
    backupLabel,
    reason,
  };
}
