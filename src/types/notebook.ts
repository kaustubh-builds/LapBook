/**
 * Core data models for LapBook — Old Book Notebook (Multi-Book Edition).
 *
 * Every Book / Notebook is persisted as a self-contained JSON document inside
 * `Documents/OldBookNotes/books/{bookId}.json` (and mirrored inside IndexedDB
 * when running outside Tauri). Keeping all interfaces here guarantees strict
 * schema parity across the React UI, undo/redo stacks, cross-book search,
 * backups, trash recovery, and both storage backends.
 */

/** Identifiers for the three tactile fountain-pen ink swatches. */
export type InkId = 'black' | 'blue' | 'red';

/** Identifiers for the five bundled offline handwriting typefaces. */
export type FontId =
  | 'caveat'
  | 'kalam'
  | 'patrick-hand'
  | 'shadows-into-light'
  | 'dancing-script';

/** Metadata describing one fountain-pen ink swatch. */
export interface InkOption {
  id: InkId;
  label: string;
  /** Exact hex pigment color used for text, caret, and ink-drop indicators. */
  hex: string;
  /** Lighter translucent tint used for soft hover bleed halos. */
  glow: string;
  /** Short description shown in tooltips. */
  description: string;
  /** Alt + <number> shortcut key for instant switching. */
  shortcutDigit: '1' | '2' | '3';
}

/** Metadata describing one offline handwriting font. */
export interface FontOption {
  id: FontId;
  label: string;
  /** CSS font-family stack ending with local fallback fonts. */
  cssFamily: string;
  /**
   * Subtle vertical offset (in pixels at 24px base size) so each font's
   * baseline sits naturally *on* the horizontal ruled line rather than
   * floating above or dipping below it.
   */
  baselineOffsetAt24: number;
  /** Slightly scales the dedicated heading slot for visual balance. */
  headingScale: number;
  /** Short character note shown in the font selector menu. */
  vibe: string;
}

/** Single ruled parchment page inside a `NotebookBook`. */
export interface NotebookPage {
  /** Filesystem-safe unique page ID. */
  id: string;
  /** 1-based page number inside its parent book. */
  pageNumber: number;
  /** Dedicated bold heading displayed above the first ruled line. */
  heading: string;
  /**
   * Sanitized inline HTML holding text, line breaks, ink colors,
   * bold, italic, and underline formatting.
   */
  bodyHtmlOrBlocks: string;
  /** Active handwriting style for this page. */
  font: FontId;
  /** Font size in CSS pixels (stepped cleanly in 2px increments). */
  fontSize: number;
  /** Currently selected fountain-pen ink color held in hand on this page. */
  inkColor: InkId;
  /** Optional ink color specifically for the bold heading slot above the first rule. */
  headingInk?: InkId;
  /** Whether the crimson silk ribbon bookmark is dropped on this page. */
  bookmarked: boolean;
  /** ISO-8601 timestamp when the page was first created. */
  createdAt: string;
  /** ISO-8601 timestamp of the latest saved edit. */
  updatedAt: string;
}

/**
 * Top-level Book / Notebook persisted at `Documents/OldBookNotes/books/{id}.json`.
 */
export interface NotebookBook {
  /** Filesystem-safe unique book ID (lowercase letters, digits, hyphens). */
  id: string;
  /** Display title shown in the `MY BOOKS` leather sidebar and fullscreen bar. */
  title: string;
  /** ISO-8601 timestamp when this book was created. */
  createdAt: string;
  /** ISO-8601 timestamp of the latest page edit, rename, or navigation. */
  updatedAt: string;
  /**
   * 0-based index of the currently open spread in fullscreen two-page view
   * (`0` = pages 1–2, `1` = pages 3–4, etc.).
   */
  currentSpreadIndex: number;
  /**
   * 0-based active page index in single-page normal view.
   * Kept synchronized with `currentSpreadIndex` (`Math.floor(idx / 2)`).
   */
  currentPageIndex: number;
  /** Ordered array of pages belonging strictly to this book. */
  pages: NotebookPage[];
  /** Optional ISO-8601 timestamp populated only when moved into `trash/`. */
  deletedAt?: string;
}

/** User interface preferences persisted in `settings.json` / localStorage. */
export interface NotebookSettings {
  /** Book currently open on the desk. */
  activeBookId: string | null;
  sidebarCollapsed: boolean;
  /** Warm amber desk-lamp dim mode to lower blue light during evening writing. */
  candlelightMode: boolean;
  /** Mutes synthesized Web Audio page-turn and fountain-pen sounds. */
  soundMuted: boolean;
  /** ISO date string (`YYYY-MM-DD`) of the latest automatic daily backup. */
  lastBackupDate: string | null;
}

/** Snapshot stored under `Documents/OldBookNotes/backups/`. */
export interface BackupSnapshot {
  id: string;
  label: string;
  createdAt: string;
  bookCount: number;
  totalPages: number;
  books: NotebookBook[];
}

/** Current auto-save lifecycle indicator shown in the top toolbar pill. */
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

/** Which storage layer is currently active at runtime. */
export type StorageMode = 'tauri-fs' | 'indexeddb' | 'localstorage';

/** Summary metadata returned by the storage service for the safety popover. */
export interface StorageInfo {
  mode: StorageMode;
  locationLabel: string;
  bookCount: number;
  pageCount: number;
  backupCount: number;
  trashCount: number;
}

/** Direction of the 3D CSS page-turn transition. */
export type FlipDirection = 'forward' | 'backward';

/** Which half of the fullscreen two-page spread currently holds editing focus. */
export type SpreadSide = 'left' | 'right';

/** Snapshot state for in-memory Undo/Redo of page edits. */
export interface PageHistoryEntry {
  heading: string;
  bodyHtmlOrBlocks: string;
  font: FontId;
  fontSize: number;
  inkColor: InkId;
  headingInk?: InkId;
}

/** Active inline text formatting state reflected in the toolbar buttons. */
export interface ActiveFormattingState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
}
