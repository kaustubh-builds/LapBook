import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import {
  DEFAULT_FONT_ID,
  DEFAULT_FONT_SIZE,
  DEFAULT_INK_ID,
  FONT_BY_ID,
  INK_BY_ID,
  formatDateStamp,
  getLineHeightPx,
} from '../constants/notebookConfig';
import { soundEffects } from '../services/soundEffects';
import type {
  ActiveFormattingState,
  FontId,
  InkId,
  NotebookPage,
} from '../types/notebook';
import { countPageWords, sanitizePageHtml } from '../utils/sanitize';

/** Partial inline style patch applied ONLY to selected text or future typed characters. */
export interface InlineTextStylePatch {
  inkId?: InkId;
  fontId?: FontId;
  fontSize?: number;
}

export interface BookPageHandle {
  /** Applies ink color, font family, and/or font size strictly to selection or new text. */
  applyTextStyle: (patch: InlineTextStylePatch) => void;
  /** Toggles bold, italic, or underline inside the active writing selection. */
  applyFormat: (command: 'bold' | 'italic' | 'underline') => void;
  /** Focuses the lined writing surface at the saved caret or end of the page. */
  focusBody: () => void;
  /** Reads the current B/I/U toggle state around the caret. */
  readFormattingState: () => ActiveFormattingState;
}

interface BookPageProps {
  page: NotebookPage;
  pageIndex?: number;
  totalPages: number;
  /** Identifies single-page view vs left/right halves of the fullscreen open spread. */
  spreadSide?: 'single' | 'left' | 'right';
  /** Non-interactive mode used for the animated turning leaf inside `PageFlipStage`. */
  readOnly?: boolean;
  onUpdate?: (patch: Partial<NotebookPage>, recordHistory?: boolean) => void;
  onToggleBookmark?: () => void;
  onFormattingChange?: (state: ActiveFormattingState) => void;
  onFocusSide?: () => void;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
  onCornerPrev?: () => void;
  onCornerNext?: () => void;
}

/** Fixed base container defaults — NEVER bound to active toolbar pen state! */
const BASE_FONT_CSS = FONT_BY_ID[DEFAULT_FONT_ID].cssFamily;
const BASE_FONT_SIZE_PX = DEFAULT_FONT_SIZE;
const BASE_LINE_HEIGHT_PX = getLineHeightPx(DEFAULT_FONT_SIZE); // 40px stable rule cadence
const BASE_INK_HEX = INK_BY_ID[DEFAULT_INK_ID].hex;

/** Compares two CSS colors (`#hex` or `rgb(...)`) within slight rounding tolerance. */
function colorsMatchHex(cssColor: string, targetHex: string): boolean {
  const clean = cssColor.replace(/\s+/g, '').toLowerCase();
  const hex = targetHex.toLowerCase();
  if (clean === hex) return true;

  const match = clean.match(/^rgb\((\d+),(\d+),(\d+)\)$/);
  if (!match) return false;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const tr = parseInt(hex.slice(1, 3), 16);
  const tg = parseInt(hex.slice(3, 5), 16);
  const tb = parseInt(hex.slice(5, 7), 16);
  return Math.abs(r - tr) <= 2 && Math.abs(g - tg) <= 2 && Math.abs(b - tb) <= 2;
}

/** Extracts the primary family name (lowercase, unquoted) for matching computed `fontFamily`. */
function primaryFontName(fontFamilyCss: string): string {
  const first = fontFamilyCss.split(',')[0] ?? '';
  return first.replace(/['"]/g, '').trim().toLowerCase();
}

interface ComputedCssStylePatch {
  color?: string;
  fontFamily?: string;
  fontSize?: string;
}

/**
 * Deterministically applies inline `color`, `font-family`, and/or `font-size`
 * strictly to every text slice inside `range`, leaving all other existing text
 * on the page 100% untouched.
 *
 * Unlike `document.execCommand`, direct Text-node splitting preserves `<b>`,
 * `<i>`, `<u>`, and any unchanged inline properties (e.g. changing font on a
 * Red phrase keeps it Red; changing ink on a 28px Kalam phrase keeps it 28px Kalam).
 */
function applyStyleToRange(
  root: HTMLElement,
  range: Range,
  cssPatch: ComputedCssStylePatch
): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const slices: Array<{ node: Text; start: number; end: number }> = [];

  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    if (textNode.nodeValue && textNode.nodeValue.length > 0 && range.intersectsNode(textNode)) {
      const start = textNode === range.startContainer ? range.startOffset : 0;
      const end = textNode === range.endContainer ? range.endOffset : textNode.nodeValue.length;
      if (end > start) {
        slices.push({ node: textNode, start, end });
      }
    }
    current = walker.nextNode();
  }

  if (slices.length === 0) return null;

  let firstNode: Node | null = null;
  let lastNode: Node | null = null;

  for (const slice of slices) {
    let targetTextNode = slice.node;

    if (slice.end < targetTextNode.nodeValue!.length) {
      targetTextNode.splitText(slice.end);
    }
    if (slice.start > 0) {
      targetTextNode = targetTextNode.splitText(slice.start);
    }

    const parent = targetTextNode.parentElement;
    if (
      parent &&
      parent !== root &&
      parent.tagName.toLowerCase() === 'span' &&
      parent.childNodes.length === 1
    ) {
      if (cssPatch.color) parent.style.color = cssPatch.color;
      if (cssPatch.fontFamily) parent.style.fontFamily = cssPatch.fontFamily;
      if (cssPatch.fontSize) parent.style.fontSize = cssPatch.fontSize;
      if (!firstNode) firstNode = parent;
      lastNode = parent;
    } else {
      const span = document.createElement('span');
      if (cssPatch.color) span.style.color = cssPatch.color;
      if (cssPatch.fontFamily) span.style.fontFamily = cssPatch.fontFamily;
      if (cssPatch.fontSize) span.style.fontSize = cssPatch.fontSize;
      targetTextNode.parentNode?.insertBefore(span, targetTextNode);
      span.appendChild(targetTextNode);
      if (!firstNode) firstNode = span;
      lastNode = span;
    }
  }

  if (firstNode && lastNode) {
    const updated = document.createRange();
    updated.setStartBefore(firstNode);
    updated.setEndAfter(lastNode);
    return updated;
  }
  return null;
}

/**
 * Renders a single warm aged parchment page.
 *
 * Key architecture invariant (No Global Style Leak):
 *  - `.ruled-editor` uses **fixed base styles** (`Caveat`, `24px`, `#1B3B6F`)
 *    and a **locked 40px horizontal rule step** (`BASE_LINE_HEIGHT_PX`).
 *  - Switching the toolbar's ink color, font family, or font size NEVER
 *    retroactively mutates previously written text; it updates only:
 *      1. The live `caret-color` indicator
 *      2. Currently highlighted text (via inline `<span>` marks)
 *      3. Newly typed characters inserted at the caret!
 */
export const BookPage = forwardRef<BookPageHandle, BookPageProps>(
  function BookPage(
    {
      page,
      pageIndex = page.pageNumber - 1,
      totalPages,
      spreadSide = 'single',
      readOnly = false,
      onUpdate,
      onToggleBookmark,
      onFormattingChange,
      onFocusSide,
      onUndo,
      onRedo,
      onCornerPrev,
      onCornerNext,
    },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const lastSyncedRef = useRef<{ id: string; html: string }>({ id: '', html: '' });

    /** Synchronous pen-in-hand refs so rapid toolbar clicks → typing never lag behind renders. */
    const activeInkRef = useRef<InkId>(page.inkColor);
    const activeFontRef = useRef<FontId>(page.font);
    const activeFontSizeRef = useRef<number>(page.fontSize);
    /** True immediately after picking ink/font/size with a collapsed caret. */
    const styleArmedRef = useRef<boolean>(false);
    const headingFocusedRef = useRef<boolean>(false);
    const lastHistoryPushRef = useRef<number>(0);

    useEffect(() => {
      activeInkRef.current = page.inkColor;
      activeFontRef.current = page.font;
      activeFontSizeRef.current = page.fontSize;
    }, [page.id, page.inkColor, page.font, page.fontSize]);

    const inkMeta = INK_BY_ID[page.inkColor] ?? INK_BY_ID.blue;
    const headingInkMeta = INK_BY_ID[page.headingInk ?? 'blue'] ?? INK_BY_ID.blue;

    const wordCount = useMemo(
      () => countPageWords(page.heading, page.bodyHtmlOrBlocks),
      [page.heading, page.bodyHtmlOrBlocks]
    );
    const dateStamp = useMemo(() => formatDateStamp(page.createdAt), [page.createdAt]);

    /** Syncs sanitized HTML into `contentEditable` only when changed externally (page flip / undo). */
    useEffect(() => {
      const el = editorRef.current;
      if (!el) return;

      const samePage = lastSyncedRef.current.id === page.id;
      const sameHtml = lastSyncedRef.current.html === page.bodyHtmlOrBlocks;

      if (!samePage || !sameHtml) {
        el.innerHTML = page.bodyHtmlOrBlocks;
        lastSyncedRef.current = { id: page.id, html: page.bodyHtmlOrBlocks };
        if (!samePage) {
          savedRangeRef.current = null;
          styleArmedRef.current = false;
          headingFocusedRef.current = false;
        }
      }
    }, [page.id, page.bodyHtmlOrBlocks]);

    const readFormattingState = useCallback((): ActiveFormattingState => {
      if (readOnly || typeof document === 'undefined') {
        return { bold: false, italic: false, underline: false };
      }
      try {
        return {
          bold: document.queryCommandState('bold'),
          italic: document.queryCommandState('italic'),
          underline: document.queryCommandState('underline'),
        };
      } catch {
        return { bold: false, italic: false, underline: false };
      }
    }, [readOnly]);

    const captureSelection = useCallback(() => {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (el.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
        onFormattingChange?.(readFormattingState());
      }
    }, [onFormattingChange, readFormattingState]);

    /** Preserves live selection when already inside editor; restores `savedRangeRef` otherwise. */
    const ensureEditorSelection = useCallback((): Selection | null => {
      const el = editorRef.current;
      if (!el) return null;

      const sel = window.getSelection();
      if (
        sel &&
        sel.rangeCount > 0 &&
        el.contains(sel.getRangeAt(0).commonAncestorContainer)
      ) {
        if (document.activeElement !== el) el.focus({ preventScroll: true });
        return sel;
      }

      el.focus({ preventScroll: true });
      if (!sel) return null;

      if (savedRangeRef.current && el.contains(savedRangeRef.current.commonAncestorContainer)) {
        sel.removeAllRanges();
        sel.addRange(savedRangeRef.current);
      } else {
        const endRange = document.createRange();
        endRange.selectNodeContents(el);
        endRange.collapse(false);
        sel.removeAllRanges();
        sel.addRange(endRange);
      }
      return sel;
    }, []);

    const emitBodyChange = useCallback(
      (recordHistory: boolean) => {
        const el = editorRef.current;
        if (!el || !onUpdate) return;
        const clean = sanitizePageHtml(el.innerHTML);
        lastSyncedRef.current = { id: page.id, html: clean };
        onUpdate({ bodyHtmlOrBlocks: clean }, recordHistory);
      },
      [onUpdate, page.id]
    );

    /**
     * Applies ink color, font family, and/or font size strictly to:
     *  - The heading ink (when focus is inside the heading and ink changed)
     *  - Highlighted body text via inline `<span>` marks (when selection is non-collapsed)
     *  - Future typed text at the caret via `styleArmedRef` (when collapsed)
     */
    const applyTextStyle = useCallback(
      (patch: InlineTextStylePatch) => {
        if (readOnly) return;

        if (patch.inkId) activeInkRef.current = patch.inkId;
        if (patch.fontId) activeFontRef.current = patch.fontId;
        if (patch.fontSize !== undefined) activeFontSizeRef.current = patch.fontSize;

        if (headingFocusedRef.current && patch.inkId && onUpdate) {
          onUpdate({ headingInk: patch.inkId }, true);
          return;
        }

        const cssPatch: ComputedCssStylePatch = {};
        if (patch.inkId) cssPatch.color = INK_BY_ID[patch.inkId].hex;
        if (patch.fontId) cssPatch.fontFamily = FONT_BY_ID[patch.fontId].cssFamily;
        if (patch.fontSize !== undefined) cssPatch.fontSize = `${patch.fontSize}px`;

        const el = editorRef.current;
        const sel = ensureEditorSelection();
        if (!el || !sel || sel.rangeCount === 0) {
          styleArmedRef.current = true;
          return;
        }

        if (!sel.isCollapsed) {
          const range = sel.getRangeAt(0);
          const updatedRange = applyStyleToRange(el, range, cssPatch);
          if (updatedRange) {
            sel.removeAllRanges();
            sel.addRange(updatedRange);
            savedRangeRef.current = updatedRange.cloneRange();
          }
          styleArmedRef.current = false;
          emitBodyChange(true);
        } else {
          // Collapsed caret: leave ALL existing text untouched, arm active pen style for next keystroke!
          styleArmedRef.current = true;
          captureSelection();
        }
      },
      [captureSelection, emitBodyChange, ensureEditorSelection, onUpdate, readOnly]
    );

    const applyFormat = useCallback(
      (command: 'bold' | 'italic' | 'underline') => {
        if (readOnly) return;
        ensureEditorSelection();
        document.execCommand('styleWithCSS', false, 'false');
        document.execCommand(command, false);
        captureSelection();
        emitBodyChange(true);
      },
      [captureSelection, emitBodyChange, ensureEditorSelection, readOnly]
    );

    const focusBody = useCallback(() => {
      if (readOnly) return;
      headingFocusedRef.current = false;
      ensureEditorSelection();
    }, [ensureEditorSelection, readOnly]);

    useImperativeHandle(
      ref,
      () => ({
        applyTextStyle,
        applyFormat,
        focusBody,
        readFormattingState,
      }),
      [applyTextStyle, applyFormat, focusBody, readFormattingState]
    );

    /** Builds a clean inline `<span>` carrying the full active pen state (color, font, size). */
    const buildActiveSpan = useCallback((text: string): { span: HTMLSpanElement; textNode: Text } => {
      const inkHex = INK_BY_ID[activeInkRef.current]?.hex ?? BASE_INK_HEX;
      const fontCss = FONT_BY_ID[activeFontRef.current]?.cssFamily ?? BASE_FONT_CSS;
      const sizePx = activeFontSizeRef.current || BASE_FONT_SIZE_PX;

      const span = document.createElement('span');
      span.style.color = inkHex;
      span.style.fontFamily = fontCss;
      span.style.fontSize = `${sizePx}px`;
      const textNode = document.createTextNode(text);
      span.appendChild(textNode);
      return { span, textNode };
    }, []);

    /** Checks whether the caret's computed style already matches the active pen tool. */
    const caretMatchesActiveStyle = useCallback((sel: Selection): boolean => {
      const anchorNode = sel.anchorNode;
      const anchorEl =
        anchorNode?.nodeType === Node.ELEMENT_NODE
          ? (anchorNode as HTMLElement)
          : anchorNode?.parentElement;
      if (!anchorEl || anchorEl === editorRef.current) return false;

      const computed = getComputedStyle(anchorEl);
      const targetHex = INK_BY_ID[activeInkRef.current]?.hex ?? BASE_INK_HEX;
      const targetFontPrimary = primaryFontName(
        FONT_BY_ID[activeFontRef.current]?.cssFamily ?? BASE_FONT_CSS
      );
      const targetSizePx = activeFontSizeRef.current || BASE_FONT_SIZE_PX;

      const colorOk = colorsMatchHex(computed.color, targetHex);
      const fontOk = primaryFontName(computed.fontFamily) === targetFontPrimary;
      const sizeOk = Math.abs(parseFloat(computed.fontSize) - targetSizePx) <= 0.6;
      return colorOk && fontOk && sizeOk;
    }, []);

    /** Inserts text wrapped in the active pen's color + font-family + font-size `<span>`. */
    const insertStyledText = useCallback(
      (text: string): boolean => {
        const el = editorRef.current;
        const sel = window.getSelection();
        if (!el || !sel || sel.rangeCount === 0) return false;

        const range = sel.getRangeAt(0);
        if (!el.contains(range.commonAncestorContainer)) return false;

        if (!range.collapsed) {
          range.deleteContents();
        }

        const { span, textNode } = buildActiveSpan(text);
        range.insertNode(span);

        // Keep caret strictly INSIDE the new text node so following keystrokes continue in the same span.
        const nextRange = document.createRange();
        nextRange.setStart(textNode, textNode.length);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);

        styleArmedRef.current = false;
        captureSelection();
        soundEffects.playPenScratch();

        const now = Date.now();
        const shouldRecord = now - lastHistoryPushRef.current > 1800;
        if (shouldRecord) lastHistoryPushRef.current = now;
        emitBodyChange(shouldRecord);
        return true;
      },
      [buildActiveSpan, captureSelection, emitBodyChange]
    );

    const handleBeforeInput = useCallback(
      (e: React.FormEvent<HTMLDivElement>) => {
        if (readOnly) return;
        const native = e.nativeEvent as InputEvent;
        if (
          (native.inputType !== 'insertText' && native.inputType !== 'insertReplacementText') ||
          !native.data
        ) {
          return;
        }

        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;

        if (styleArmedRef.current || !sel.isCollapsed || !caretMatchesActiveStyle(sel)) {
          e.preventDefault();
          insertStyledText(native.data);
        }
      },
      [caretMatchesActiveStyle, insertStyledText, readOnly]
    );

    /** Handles normal typing + safety net for IME/composition input bypassing `beforeinput`. */
    const handleInput = useCallback(() => {
      if (readOnly) return;
      const el = editorRef.current;
      const sel = window.getSelection();

      if (
        styleArmedRef.current &&
        el &&
        sel &&
        sel.rangeCount > 0 &&
        sel.isCollapsed &&
        sel.anchorNode?.nodeType === Node.TEXT_NODE
      ) {
        const textNode = sel.anchorNode as Text;
        const parent = textNode.parentElement;
        if (parent && el.contains(parent) && !caretMatchesActiveStyle(sel)) {
          const offset = sel.anchorOffset;
          const span = document.createElement('span');
          span.style.color = INK_BY_ID[activeInkRef.current]?.hex ?? BASE_INK_HEX;
          span.style.fontFamily = FONT_BY_ID[activeFontRef.current]?.cssFamily ?? BASE_FONT_CSS;
          span.style.fontSize = `${activeFontSizeRef.current || BASE_FONT_SIZE_PX}px`;
          parent.insertBefore(span, textNode);
          span.appendChild(textNode);
          const restored = document.createRange();
          restored.setStart(textNode, Math.min(offset, textNode.length));
          restored.collapse(true);
          sel.removeAllRanges();
          sel.addRange(restored);
          styleArmedRef.current = false;
        }
      }

      soundEffects.playPenScratch();
      captureSelection();

      const now = Date.now();
      const shouldRecord = now - lastHistoryPushRef.current > 1800;
      if (shouldRecord) lastHistoryPushRef.current = now;
      emitBodyChange(shouldRecord);
    }, [captureSelection, caretMatchesActiveStyle, emitBodyChange, readOnly]);

    /** Strips external HTML on paste and stamps plain text with the active pen style. */
    const handlePaste = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (readOnly) return;
        e.preventDefault();
        const plain = e.clipboardData.getData('text/plain');
        if (!plain) return;
        insertStyledText(plain);
      },
      [insertStyledText, readOnly]
    );

    const handleEditorKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (readOnly) return;
        const mod = e.ctrlKey || e.metaKey;

        if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') {
          if (onUndo?.()) e.preventDefault();
          return;
        }
        if (mod && ((e.shiftKey && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'y')) {
          if (onRedo?.()) e.preventDefault();
          return;
        }

        if (e.key === 'Tab') {
          e.preventDefault();
          insertStyledText('    ');
        }
      },
      [insertStyledText, onRedo, onUndo, readOnly]
    );

    const handleHeadingChange = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        if (readOnly || !onUpdate) return;
        const now = Date.now();
        const shouldRecord = now - lastHistoryPushRef.current > 1500;
        if (shouldRecord) lastHistoryPushRef.current = now;
        onUpdate({ heading: e.target.value }, shouldRecord);
      },
      [onUpdate, readOnly]
    );

    const handleHeadingKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          focusBody();
        }
      },
      [focusBody]
    );

    /** Locked baseline cadence ensures mixing fonts/sizes on one page never shifts the rules. */
    const paperStyle = useMemo(
      () =>
        ({
          '--rule-step': `${BASE_LINE_HEIGHT_PX}px`,
          '--baseline-offset': '1px',
          '--active-ink': inkMeta.hex,
        }) as React.CSSProperties,
      [inkMeta.hex]
    );

    return (
      <article
        className={`parchment-page ${
          spreadSide === 'left'
            ? 'parchment-spread-left'
            : spreadSide === 'right'
            ? 'parchment-spread-right'
            : ''
        }`}
        style={paperStyle}
        aria-label={`Page ${page.pageNumber}: ${page.heading || `page-${page.pageNumber}`}`}
        onMouseDown={readOnly ? undefined : onFocusSide}
      >
        <div className="parchment-margin-line" aria-hidden="true" />

        <button
          type="button"
          key={page.bookmarked ? `ribbon-${page.id}` : 'ribbon-off'}
          className={`silk-ribbon ${page.bookmarked ? 'silk-ribbon-sway' : ''}`}
          data-visible={page.bookmarked ? 'true' : 'false'}
          onClick={readOnly ? undefined : onToggleBookmark}
          tabIndex={readOnly || !page.bookmarked ? -1 : 0}
          title={page.bookmarked ? 'Remove bookmark ribbon' : 'Bookmark this page'}
          aria-label="Crimson silk bookmark ribbon"
        >
          <div className="silk-ribbon-cloth" />
        </button>

        <div className="parchment-scroll">
          {/* Dedicated bold fountain-blue heading (`page-1`, `page-2`, …) above subtle grey rule */}
          <header className="mb-3 pr-8">
            <input
              type="text"
              className="page-heading-input"
              value={page.heading}
              onChange={handleHeadingChange}
              onKeyDown={handleHeadingKeyDown}
              onFocus={() => {
                onFocusSide?.();
                headingFocusedRef.current = true;
              }}
              onBlur={() => {
                headingFocusedRef.current = false;
              }}
              readOnly={readOnly}
              tabIndex={readOnly ? -1 : 0}
              placeholder={`page-${page.pageNumber}`}
              aria-label="Page heading"
              style={{
                fontFamily: BASE_FONT_CSS,
                fontSize: '34px',
                color: headingInkMeta.hex,
                caretColor: inkMeta.hex,
              }}
            />
            {/* Subtle grey underline accent rule beneath the heading */}
            <svg
              viewBox="0 0 600 10"
              preserveAspectRatio="none"
              className="block w-full h-[8px] -mt-0.5 pointer-events-none select-none"
              aria-hidden="true"
            >
              <path
                d="M1 5.5 C 120 3.5, 260 6.8, 390 4.8 C 480 3.2, 550 5.9, 599 4.5"
                fill="none"
                stroke="#8f8677"
                strokeOpacity="0.46"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </header>

          {/* Horizontal ruled lines mathematically locked to fixed 40px cadence */}
          <div
            className="ruled-editor-wrapper"
            onClick={(e) => {
              if (!readOnly && e.target === e.currentTarget) focusBody();
            }}
          >
            <div
              ref={editorRef}
              className="ruled-editor"
              contentEditable={!readOnly}
              suppressContentEditableWarning
              spellCheck
              role={readOnly ? undefined : 'textbox'}
              aria-multiline={readOnly ? undefined : true}
              aria-label="Notebook page body"
              data-placeholder="Begin writing here… every line rests on the rule and saves safely on your computer."
              /* Fixed defaults prevent retroactive global leaks when changing ink, font, or size! */
              style={{
                fontFamily: BASE_FONT_CSS,
                fontSize: `${BASE_FONT_SIZE_PX}px`,
                color: BASE_INK_HEX,
                caretColor: inkMeta.hex,
              }}
              onBeforeInput={handleBeforeInput}
              onInput={handleInput}
              onPaste={handlePaste}
              onKeyDown={handleEditorKeyDown}
              onKeyUp={captureSelection}
              onMouseUp={captureSelection}
              onBlur={captureSelection}
              onFocus={() => {
                onFocusSide?.();
                headingFocusedRef.current = false;
                captureSelection();
              }}
            />
          </div>
        </div>

        <footer className="parchment-footer">
          <span className="flex items-center gap-3">
            {dateStamp && <span>{dateStamp}</span>}
            <span className="opacity-50">•</span>
            <span>
              {wordCount} {wordCount === 1 ? 'word' : 'words'}
            </span>
          </span>
          <span className="italic">
            Page {page.pageNumber} of {totalPages}
          </span>
        </footer>

        {!readOnly && pageIndex > 0 && onCornerPrev && (
          <button
            type="button"
            className="page-corner-curl page-corner-prev"
            onClick={onCornerPrev}
            title="Turn back to previous page (Ctrl+←)"
            aria-label="Turn corner to previous page"
          />
        )}
        {!readOnly && onCornerNext && (
          <button
            type="button"
            className="page-corner-curl page-corner-next"
            onClick={onCornerNext}
            title={
              pageIndex >= totalPages - 1
                ? 'Turn past last page to create a fresh blank page (Ctrl+→)'
                : 'Turn to next page (Ctrl+→)'
            }
            aria-label="Turn corner to next page"
          />
        )}
      </article>
    );
  }
);
