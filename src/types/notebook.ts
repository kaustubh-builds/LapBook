/**
 * Core data models for LapBook — Old Book Notebook.
 *
 * Keeping all domain interfaces in a single module guarantees that
 * the React UI, undo/redo history stack, search engine, and both
 * storage backends (Tauri local filesystem + browser IndexedDB fallback)
 * share an identical JSON schema.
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

/**
 * Schema persisted to `Documents/OldBookNotes/pages/page-{id}.json`
 * (and mirrored inside IndexedDB when running outside Tauri).
 */
export interface NotebookPage {
  /** Filesystem-safe unique ID (lowercase letters, digits, hyphens). */
  id: string;
  /** 1-based display order shown in the sidebar and page counter. */
  pageNumber: number;
  /** Dedicated bold heading displayed above the first ruled line. */
  heading: string;
  /**
   * Sanitized inline HTML holding text, line breaks, ink colors,
   * bold, italic, and underline formatting.
   * Note: named `bodyHtmlOrBlocks` for strict schema parity with disk backups.
   */
  bodyHtmlOrBlocks: string;
  /** Active handwriting style for this page. */
  font: FontId;
  /** Font size in CSS pixels (stepped cleanly in 2px increments). */
  fontSize: number;
  /** Default / currently active fountain-pen ink color held in hand on this page. */
  inkColor: InkId;
  /** Optional ink color specifically for the bold heading slot above the first rule. */
  headingInk?: InkId;
  /** Whether the crimson silk ribbon bookmark is dropped on this page. */
  bookmarked: boolean;
  /** ISO-8601 timestamp when the page was first created. */
  createdAt: string;
  /** ISO-8601 timestamp of the latest saved edit. */
  updatedAt: string;
  /** Optional ISO-8601 timestamp populated only when moved into `trash/`. */
  deletedAt?: string;
}

/** User interface preferences persisted in `settings.json` / localStorage. */
export interface NotebookSettings {
  activePageId: string | null;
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
  pageCount: number;
  pages: NotebookPage[];
}

/** Current auto-save lifecycle indicator shown in the top toolbar pill. */
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

/** Which storage layer is currently active at runtime. */
export type StorageMode = 'tauri-fs' | 'indexeddb' | 'localstorage';

/** Summary metadata returned by the storage service for the safety popover. */
export interface StorageInfo {
  mode: StorageMode;
  locationLabel: string;
  pageCount: number;
  backupCount: number;
  trashCount: number;
}

/** Direction of the 3D CSS page-turn transition. */
export type FlipDirection = 'forward' | 'backward';

/** Snapshot state for in-memory Undo/Redo of page edits and page structure. */
export interface PageHistoryEntry {
  heading: string;
  bodyHtmlOrBlocks: string;
  font: FontId;
  fontSize: number;
  inkColor: InkId;
}

/** Active inline text formatting state reflected in the toolbar buttons. */
export interface ActiveFormattingState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
}
