import type {
  AppConfig,
  FontId,
  FontOption,
  InkId,
  InkOption,
} from '../types/notebook';

/**
 * Single typed source of truth for LapBook configuration:
 * app identity, storage paths, schema version, typography & line-height grid,
 * per-font baseline offsets, fountain-pen inks, paper theme, logical page size,
 * timing limits, and keyboard shortcuts.
 *
 * NOTE on `lineHeightPx`: 44px is divisible by 4, guaranteeing exact integer
 * physical pixels at 100% (44px), 125% (55px), and 150% (66px) Windows scaling.
 *
 * NOTE on vertical page budget:
 *   paddingTop (24) + headingHeight (44) + headingGap (16)
 *   + bodyHeight (17 * 44 = 748) + bodyBottomGap (24) + footerHeight (44) = 900px.
 */
export const APP_CONFIG: AppConfig = {
  identity: {
    appName: 'LapBook',
    appSubtitle: 'Old Book Notebook',
    productSlug: 'lapbook',
    defaultBookTitle: 'My Notebook',
    untitledBookTitle: 'Untitled Notebook',
    legacyBookTitle: 'My First Notebook',
    storageFolder: 'OldBookNotes',
    booksSubdir: 'books',
    legacyPagesSubdir: 'pages',
    backupsSubdir: 'backups',
    trashSubdir: 'trash',
    corruptedSubdir: 'corrupted',
    settingsFile: 'settings.json',
    idbName: 'lapbook_library_db',
    idbLegacyName: 'lapbook_notebook_db',
    idbVersion: 1,
    lsPrefix: 'lapbook',
    sidebarHeading: 'MY BOOKS',
  },

  schemaVersion: 3,

  timing: {
    autoSaveDebounceMs: 500,
    pageFlipDurationMs: 560,
    historyCoalesceMs: 800,
    toastDurationMs: 4800,
    maxBackupSnapshots: 30,
    maxUndoDepth: 60,
  },

  pageLayout: {
    pageWidthPx: 680,
    pageHeightPx: 900,
    marginLineLeftPx: 68,
    paddingTopPx: 24,
    paddingLeftPx: 84,
    paddingRightPx: 36,
    headingHeightPx: 44,
    headingGapPx: 16,
    lineHeightPx: 44,
    linesPerPage: 17,
    bodyBottomGapPx: 24,
    footerHeightPx: 44,
    bodyWidthPx: 560, // 680 - 84 - 36
    bodyHeightPx: 748, // 17 * 44
    baselineShiftPx: 9,
    spreadCoverPadX: 13,
    spreadCoverPadTop: 12,
    spreadCoverPadBottom: 14,
    spreadEdgeWidthMax: 14,
    minScale: 0.35,
    maxScale: 1.6,
  },

  typography: {
    fontSizeMin: 16,
    fontSizeMax: 28,
    fontSizeStep: 2,
    defaultFont: 'caveat',
    defaultFontSize: 24,
    defaultInk: 'blue',
    headingFont: 'caveat',
    headingFontSizePx: 32,
    headingInk: 'blue',
    serifUi: "'Georgia', 'Cambria', 'Times New Roman', serif",
    sansUi: "'Segoe UI', system-ui, -apple-system, sans-serif",
  },

  paperTheme: {
    deskBg: '#2a1c13',
    toolbarBg: '#f5efe0',
    toolbarBorder: '#d8cbb2',
    leatherTop: '#4a3222',
    leatherBottom: '#362317',
    leatherStitch: 'rgba(212, 184, 140, 0.34)',
    brassGold: '#d4b88c',
    brassBright: '#e8cfa4',
    parchmentBg: '#f4ecd8',
    parchmentDeep: '#e8dcc0',
    marginLine: '#e2a4a0',
    ruleLine: '#d6c7a9',
    headingRuleStroke: '#8f8677',
    sageBg: '#e7efe5',
    sageBorder: '#b8ceb4',
    sageText: '#365740',
    sepiaMuted: '#7c6b53',
  },

  inks: [
    {
      id: 'black',
      label: 'Black Ink',
      hex: '#1C1B1A',
      rgb: [28, 27, 26],
      glow: 'rgba(28, 27, 26, 0.22)',
      description: 'Soft charcoal ink (Alt+1)',
      shortcutDigit: '1',
    },
    {
      id: 'blue',
      label: 'Blue Ink',
      hex: '#1B3B6F',
      rgb: [27, 59, 111],
      glow: 'rgba(27, 59, 111, 0.26)',
      description: 'Classic royal fountain blue (Alt+2)',
      shortcutDigit: '2',
    },
    {
      id: 'red',
      label: 'Red Ink',
      hex: '#8B1E24',
      rgb: [139, 30, 36],
      glow: 'rgba(139, 30, 36, 0.25)',
      description: 'Deep oxblood crimson ink (Alt+3)',
      shortcutDigit: '3',
    },
  ],

  /**
   * Five offline handwriting fonts bundled via `@fontsource/*`.
   * Vertical metrics measured directly from font OS/2 + hhea tables so
   * `baselineOffsetAtRef` visually seats each script on the ruled line
   * while `line-height: 0` on inline spans prevents line-box inflation.
   */
  fonts: [
    {
      id: 'caveat',
      label: 'Caveat',
      cssFamily: "'Caveat', 'Segoe Script', 'Brush Script MT', cursive",
      baselineOffsetAtRef: 1,
      baselineRefSize: 24,
      vibe: 'Fluid journal brush',
    },
    {
      id: 'kalam',
      label: 'Kalam',
      cssFamily: "'Kalam', 'Segoe Print', 'Comic Sans MS', cursive",
      baselineOffsetAtRef: 1,
      baselineRefSize: 24,
      vibe: 'Warm ballpoint print',
    },
    {
      id: 'patrick-hand',
      label: 'Patrick Hand',
      cssFamily: "'Patrick Hand', 'Segoe Print', 'Bradley Hand', cursive",
      baselineOffsetAtRef: 1,
      baselineRefSize: 24,
      vibe: 'Neat everyday script',
    },
    {
      id: 'shadows-into-light',
      label: 'Shadows Into Light',
      cssFamily: "'Shadows Into Light', 'Segoe Script', cursive",
      baselineOffsetAtRef: 2,
      baselineRefSize: 24,
      vibe: 'Airy tall handwriting',
    },
    {
      id: 'dancing-script',
      label: 'Dancing Script',
      cssFamily: "'Dancing Script', 'Segoe Script', 'Apple Chancery', cursive",
      baselineOffsetAtRef: 3,
      baselineRefSize: 24,
      vibe: 'Classic calligraphy',
    },
  ],

  shortcuts: {
    toggleFullscreen: [{ key: 'F11', allowInEditable: true }],
    search: [{ key: 'f', mod: true, allowInEditable: true }],
    prevPageInEditor: [
      { key: 'PageUp', mod: true, allowInEditable: true },
      { key: 'ArrowLeft', alt: true, allowInEditable: false },
    ],
    nextPageInEditor: [
      { key: 'PageDown', mod: true, allowInEditable: true },
      { key: 'ArrowRight', alt: true, allowInEditable: false },
    ],
    prevPageOutsideEditor: [
      { key: 'ArrowLeft', allowInEditable: false },
      { key: 'PageUp', allowInEditable: false },
    ],
    nextPageOutsideEditor: [
      { key: 'ArrowRight', allowInEditable: false },
      { key: 'PageDown', allowInEditable: false },
    ],
    bold: [{ key: 'b', mod: true, allowInEditable: true }],
    italic: [{ key: 'i', mod: true, allowInEditable: true }],
    underline: [{ key: 'u', mod: true, allowInEditable: true }],
    undo: [{ key: 'z', mod: true, allowInEditable: true }],
    redo: [
      { key: 'z', mod: true, shift: true, allowInEditable: true },
      { key: 'y', mod: true, allowInEditable: true },
    ],
    ink1: [{ key: '1', alt: true, allowInEditable: true }],
    ink2: [{ key: '2', alt: true, allowInEditable: true }],
    ink3: [{ key: '3', alt: true, allowInEditable: true }],
    escape: [{ key: 'Escape', allowInEditable: true }],
  },

  bodyPlaceholder:
    'Begin writing here… every line rests on the rule and saves safely on your computer.',
};

/** Fast lookup map from `InkId` to metadata. */
export const INK_BY_ID: Readonly<Record<InkId, InkOption>> = {
  black: APP_CONFIG.inks[0],
  blue: APP_CONFIG.inks[1],
  red: APP_CONFIG.inks[2],
};

/** Fast lookup map from `FontId` to metadata. */
export const FONT_BY_ID: Readonly<Record<FontId, FontOption>> = {
  caveat: APP_CONFIG.fonts[0],
  kalam: APP_CONFIG.fonts[1],
  'patrick-hand': APP_CONFIG.fonts[2],
  'shadows-into-light': APP_CONFIG.fonts[3],
  'dancing-script': APP_CONFIG.fonts[4],
};

/** Type guard confirming a value is a configured `InkId`. */
export function isValidInkId(value: unknown): value is InkId {
  return typeof value === 'string' && value in INK_BY_ID;
}

/** Type guard confirming a value is a configured `FontId`. */
export function isValidFontId(value: unknown): value is FontId {
  return typeof value === 'string' && value in FONT_BY_ID;
}

/** Clamps a pixel font size to the single-line safe range and snaps to step. */
export function clampFontSize(size: number): number {
  const { fontSizeMin, fontSizeMax, fontSizeStep, defaultFontSize } = APP_CONFIG.typography;
  if (!Number.isFinite(size)) return defaultFontSize;
  const clamped = Math.max(fontSizeMin, Math.min(fontSizeMax, size));
  return Math.round(clamped / fontSizeStep) * fontSizeStep;
}

/** Computes a font's baseline visual offset in CSS pixels for a given font size. */
export function getBaselineOffsetPx(fontId: FontId, fontSize: number): number {
  const font = FONT_BY_ID[fontId] ?? FONT_BY_ID[APP_CONFIG.typography.defaultFont];
  const safeSize = clampFontSize(fontSize);
  return Math.round(((font.baselineOffsetAtRef * safeSize) / font.baselineRefSize) * 10) / 10;
}

/** Writes all configured theme, layout, and typography CSS variables onto `:root`. */
export function applyConfigCssVariables(root: HTMLElement = document.documentElement): void {
  const { paperTheme: t, pageLayout: l, typography: ty } = APP_CONFIG;
  const style = root.style;

  style.setProperty('--desk-bg', t.deskBg);
  style.setProperty('--toolbar-bg', t.toolbarBg);
  style.setProperty('--toolbar-border', t.toolbarBorder);
  style.setProperty('--leather-top', t.leatherTop);
  style.setProperty('--leather-bottom', t.leatherBottom);
  style.setProperty('--leather-stitch', t.leatherStitch);
  style.setProperty('--brass-gold', t.brassGold);
  style.setProperty('--brass-bright', t.brassBright);
  style.setProperty('--parchment-bg', t.parchmentBg);
  style.setProperty('--parchment-deep', t.parchmentDeep);
  style.setProperty('--margin-line', t.marginLine);
  style.setProperty('--rule-line', t.ruleLine);
  style.setProperty('--heading-rule-stroke', t.headingRuleStroke);
  style.setProperty('--sage-bg', t.sageBg);
  style.setProperty('--sage-border', t.sageBorder);
  style.setProperty('--sage-text', t.sageText);
  style.setProperty('--sepia-muted', t.sepiaMuted);

  style.setProperty('--ink-black', INK_BY_ID.black.hex);
  style.setProperty('--ink-blue', INK_BY_ID.blue.hex);
  style.setProperty('--ink-red', INK_BY_ID.red.hex);
  style.setProperty('--serif-ui', ty.serifUi);
  style.setProperty('--sans-ui', ty.sansUi);

  style.setProperty('--line-height', `${l.lineHeightPx}px`);
  style.setProperty('--page-width', `${l.pageWidthPx}px`);
  style.setProperty('--page-height', `${l.pageHeightPx}px`);
  style.setProperty('--page-margin-line-left', `${l.marginLineLeftPx}px`);
  style.setProperty('--page-pad-top', `${l.paddingTopPx}px`);
  style.setProperty('--page-pad-left', `${l.paddingLeftPx}px`);
  style.setProperty('--page-pad-right', `${l.paddingRightPx}px`);
  style.setProperty('--heading-height', `${l.headingHeightPx}px`);
  style.setProperty('--heading-gap', `${l.headingGapPx}px`);
  style.setProperty('--body-width', `${l.bodyWidthPx}px`);
  style.setProperty('--body-height', `${l.bodyHeightPx}px`);
  style.setProperty('--body-bottom-gap', `${l.bodyBottomGapPx}px`);
  style.setProperty('--footer-height', `${l.footerHeightPx}px`);
  style.setProperty('--baseline-shift', `${l.baselineShiftPx}px`);
  style.setProperty('--flip-duration', `${APP_CONFIG.timing.pageFlipDurationMs}ms`);
  style.setProperty('--heading-font-size', `${ty.headingFontSizePx}px`);
  style.setProperty('--base-font-size', `${ty.defaultFontSize}px`);
  style.setProperty('--base-font-family', FONT_BY_ID[ty.defaultFont].cssFamily);

  for (const font of APP_CONFIG.fonts) {
    style.setProperty(
      `--font-offset-${font.id}`,
      `${getBaselineOffsetPx(font.id, ty.defaultFontSize)}px`
    );
  }
}
