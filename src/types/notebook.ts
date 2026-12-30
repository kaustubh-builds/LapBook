/**
 * Core strict TypeScript data models for the journal application.
 *
 * All persisted JSON documents (`books/{bookId}.json`, `backups/*.json`,
 * `trash/*.json`, `settings.json`) include a `schemaVersion` so migrations
 * and corruption recovery remain deterministic across releases.
 */

/** Identifiers for the configured fountain-pen ink swatches. */
export type InkId = 'black' | 'blue' | 'red';

/** Identifiers for the bundled offline handwriting typefaces. */
export type FontId =
  | 'caveat'
  | 'kalam'
  | 'patrick-hand'
  | 'shadows-into-light'
  | 'dancing-script';

/** Metadata describing one fountain-pen ink swatch. */
export interface InkOption {
  readonly id: InkId;
  readonly label: string;
  /** Exact hex pigment color used for text, caret, and ink-drop indicators. */
  readonly hex: string;
  /** RGB triple used for palette matching when sanitizing pasted HTML. */
  readonly rgb: readonly [number, number, number];
  /** Lighter translucent tint used for soft hover bleed halos. */
  readonly glow: string;
  /** Short description shown in tooltips. */
  readonly description: string;
  /** Alt + <number> shortcut key for instant switching. */
  readonly shortcutDigit: '1' | '2' | '3';
}

/** Metadata describing one offline handwriting font. */
export interface FontOption {
  readonly id: FontId;
  readonly label: string;
  /** CSS font-family stack ending with local fallback fonts. */
  readonly cssFamily: string;
  /**
   * Subtle vertical offset (in pixels at reference size) so each font's
   * baseline rests visually *on* the horizontal ruled line without changing
   * line-box height (`position: relative; top: ...`).
   */
  readonly baselineOffsetAtRef: number;
  /** Reference pixel size at which `baselineOffsetAtRef` was tuned. */
  readonly baselineRefSize: number;
  /** Short character note shown in the font selector menu. */
  readonly vibe: string;
}

/** Visual theme color tokens driving CSS custom properties. */
export interface PaperThemeConfig {
  readonly deskBg: string;
  readonly toolbarBg: string;
  readonly toolbarBorder: string;
  readonly leatherTop: string;
  readonly leatherBottom: string;
  readonly leatherStitch: string;
  readonly brassGold: string;
  readonly brassBright: string;
  readonly parchmentBg: string;
  readonly parchmentDeep: string;
  readonly marginLine: string;
  readonly ruleLine: string;
  readonly headingRuleStroke: string;
  readonly sageBg: string;
  readonly sageBorder: string;
  readonly sageText: string;
  readonly sepiaMuted: string;
}

/** Fixed logical page geometry shared across windowed, fullscreen, and spread modes. */
export interface PageLayoutConfig {
  readonly pageWidthPx: number;
  readonly pageHeightPx: number;
  readonly marginLineLeftPx: number;
  readonly paddingTopPx: number;
  readonly paddingLeftPx: number;
  readonly paddingRightPx: number;
  readonly headingHeightPx: number;
  readonly headingGapPx: number;
  readonly lineHeightPx: number;
  readonly linesPerPage: number;
  readonly bodyBottomGapPx: number;
  readonly footerHeightPx: number;
  readonly bodyWidthPx: number;
  readonly bodyHeightPx: number;
  readonly baselineShiftPx: number;
  readonly spreadCoverPadX: number;
  readonly spreadCoverPadTop: number;
  readonly spreadCoverPadBottom: number;
  readonly spreadEdgeWidthMax: number;
  readonly minScale: number;
  readonly maxScale: number;
}

/** Typography bounds and defaults for the ruled-line editor. */
export interface TypographyConfig {
  readonly fontSizeMin: number;
  readonly fontSizeMax: number;
  readonly fontSizeStep: number;
  readonly defaultFont: FontId;
  readonly defaultFontSize: number;
  readonly defaultInk: InkId;
  readonly headingFont: FontId;
  readonly headingFontSizePx: number;
  readonly headingInk: InkId;
  readonly serifUi: string;
  readonly sansUi: string;
}

/** Single keyboard shortcut binding definition. */
export interface ShortcutBinding {
  readonly key: string;
  readonly mod?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly allowInEditable?: boolean;
}

/** Full typed shortcut map used by both keyboard handler and tooltips. */
export interface ShortcutsConfig {
  readonly toggleFullscreen: readonly ShortcutBinding[];
  readonly search: readonly ShortcutBinding[];
  readonly prevPageInEditor: readonly ShortcutBinding[];
  readonly nextPageInEditor: readonly ShortcutBinding[];
  readonly prevPageOutsideEditor: readonly ShortcutBinding[];
  readonly nextPageOutsideEditor: readonly ShortcutBinding[];
  readonly bold: readonly ShortcutBinding[];
  readonly italic: readonly ShortcutBinding[];
  readonly underline: readonly ShortcutBinding[];
  readonly undo: readonly ShortcutBinding[];
  readonly redo: readonly ShortcutBinding[];
  readonly ink1: readonly ShortcutBinding[];
  readonly ink2: readonly ShortcutBinding[];
  readonly ink3: readonly ShortcutBinding[];
  readonly escape: readonly ShortcutBinding[];
}

/** Storage paths, identifiers, and app metadata. */
export interface AppIdentityConfig {
  readonly appName: string;
  readonly appSubtitle: string;
  readonly productSlug: string;
  readonly defaultBookTitle: string;
  readonly untitledBookTitle: string;
  readonly legacyBookTitle: string;
  readonly storageFolder: string;
  readonly booksSubdir: string;
  readonly legacyPagesSubdir: string;
  readonly backupsSubdir: string;
  readonly trashSubdir: string;
  readonly corruptedSubdir: string;
  readonly settingsFile: string;
  readonly idbName: string;
  readonly idbLegacyName: string;
  readonly idbVersion: number;
  readonly lsPrefix: string;
  readonly sidebarHeading: string;
}

/** Timing and retention limits. */
export interface AppTimingConfig {
  readonly autoSaveDebounceMs: number;
  readonly pageFlipDurationMs: number;
  readonly historyCoalesceMs: number;
  readonly toastDurationMs: number;
  readonly maxBackupSnapshots: number;
  readonly maxUndoDepth: number;
}

/** Master application configuration type. */
export interface AppConfig {
  readonly identity: AppIdentityConfig;
  readonly schemaVersion: number;
  readonly timing: AppTimingConfig;
  readonly pageLayout: PageLayoutConfig;
  readonly typography: TypographyConfig;
  readonly paperTheme: PaperThemeConfig;
  readonly inks: readonly InkOption[];
  readonly fonts: readonly FontOption[];
  readonly shortcuts: ShortcutsConfig;
  readonly bodyPlaceholder: string;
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
   * Sanitized semantic inline HTML (`<p>`, `<strong>`, `<em>`, `<u>`, `<br>`,
   * validated `<span data-ink/data-font/data-size>`).
   */
  bodyHtmlOrBlocks: string;
  /** Last active handwriting style selected on this page (for caret/new pages). */
  font: FontId;
  /** Last active font size in CSS pixels clamped to `[fontSizeMin, fontSizeMax]`. */
  fontSize: number;
  /** Last active fountain-pen ink color held in hand on this page. */
  inkColor: InkId;
  /** Ink color specifically for the bold heading slot above the first rule. */
  headingInk?: InkId;
  /** Whether the crimson silk ribbon bookmark is dropped on this page. */
  bookmarked: boolean;
  /** ISO-8601 timestamp when the page was first created. */
  createdAt: string;
  /** ISO-8601 timestamp of the latest saved edit. */
  updatedAt: string;
}

/**
 * Top-level Book / Notebook persisted at `{storageFolder}/books/{id}.json`.
 */
export interface NotebookBook {
  /** Current storage schema version (`APP_CONFIG.schemaVersion`). */
  schemaVersion?: number;
  /** Filesystem-safe unique book ID (lowercase letters, digits, hyphens). */
  id: string;
  /** Display title shown in the leather sidebar and fullscreen bar. */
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

/** User interface preferences persisted in `settings.json` / browser storage. */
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

/** Snapshot stored under `{storageFolder}/backups/`. */
export interface BackupSnapshot {
  schemaVersion?: number;
  id: string;
  label: string;
  createdAt: string;
  bookCount: number;
  totalPages: number;
  books: NotebookBook[];
}

/** Metadata returned alongside `loadBooks()` when migrations or recovery occur. */
export interface RecoveryNotice {
  readonly fileName: string;
  readonly bookId: string;
  readonly recovered: boolean;
  readonly backupLabel?: string;
  readonly reason: string;
}

/** Structured result returned by `storageService.loadBooksWithReport()`. */
export interface BookLoadResult {
  readonly books: NotebookBook[];
  readonly migratedCount: number;
  readonly preMigrationBackupCreated: boolean;
  readonly recoveryNotices: readonly RecoveryNotice[];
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

/** Book-level Undo/Redo snapshot capturing multi-page pagination changes safely. */
export interface BookHistorySnapshot {
  readonly bookId: string;
  readonly pages: NotebookPage[];
  readonly currentPageIndex: number;
  readonly activePageId: string;
  readonly caretPos: number | null;
}

/** Active inline text formatting and pen state reflected in the toolbar. */
export interface ActiveFormattingState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  inkColor?: InkId;
  font?: FontId;
  fontSize?: number;
}
