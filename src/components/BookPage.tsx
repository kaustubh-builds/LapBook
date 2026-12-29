import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import {
  FONT_BY_ID,
  INK_BY_ID,
  formatDateStamp,
  getBaselineOffsetPx,
  getLineHeightPx,
} from '../constants/notebookConfig';
import { soundEffects } from '../services/soundEffects';
import type {
  ActiveFormattingState,
  InkId,
  NotebookPage,
} from '../types/notebook';
import { countPageWords, sanitizePageHtml } from '../utils/sanitize';

export interface BookPageHandle {
  /** Applies a fountain-pen ink color to selected text, heading, or future typed characters. */
  applyInkColor: (inkId: InkId) => void;
  /** Toggles bold, italic, or underline inside the active writing selection. */
  applyFormat: (command: 'bold' | 'italic' | 'underline') => void;
  /** Focuses the lined writing surface at the end of the page. */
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

/**
 * Checks whether a CSS color string approximately matches an ink swatch hex.
 * Used to avoid inserting redundant nested color spans on every keystroke.
 */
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

/**
 * Deterministically recolors every selected text slice inside `range` using
 * direct DOM node wrapping instead of Chromium's inconsistent `execCommand('foreColor')`.
 *
 * Why this fixes Red Ink (`#8B1E24`) failing to recolor selected text:
 *  - `execCommand('foreColor')` can wrap an outer span around an existing
 *    `<span style="color: rgb(27, 59, 111);">`, letting the inner blue span
 *    win CSS specificity and leaving text blue.
 *  - Wrapping each isolated leaf text node directly (inside any `<b>/<i>/<u>`)
 *    guarantees the new ink color ALWAYS wins specificity while preserving
 *    bold, italic, underline, and multi-line selections cleanly.
 */
function applyColorToRange(
  root: HTMLElement,
  range: Range,
  targetHex: string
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

  let firstColored: Node | null = null;
  let lastColored: Node | null = null;

  for (const slice of slices) {
    let targetTextNode = slice.node;

    // Split off trailing unselected text first so `start` offset stays valid.
    if (slice.end < targetTextNode.nodeValue!.length) {
      targetTextNode.splitText(slice.end);
    }
    // Split off leading unselected text so `targetTextNode` contains only selected chars.
    if (slice.start > 0) {
      targetTextNode = targetTextNode.splitText(slice.start);
    }

    const parent = targetTextNode.parentElement;
    // Reuse an existing dedicated color `<span>` when it wraps only this text node.
    if (
      parent &&
      parent !== root &&
      parent.tagName.toLowerCase() === 'span' &&
      parent.childNodes.length === 1 &&
      !parent.style.fontWeight &&
      !parent.style.fontStyle &&
      !parent.style.textDecoration
    ) {
      parent.style.color = targetHex;
      if (!firstColored) firstColored = parent;
      lastColored = parent;
    } else {
      const span = document.createElement('span');
      span.style.color = targetHex;
      targetTextNode.parentNode?.insertBefore(span, targetTextNode);
      span.appendChild(targetTextNode);
      if (!firstColored) firstColored = span;
      lastColored = span;
    }
  }

  // Re-select the recolored text span cleanly so the user sees immediate confirmation.
  if (firstColored && lastColored) {
    const updated = document.createRange();
    updated.setStartBefore(firstColored);
    updated.setEndAfter(lastColored);
    return updated;
  }
  return null;
}

/**
 * Renders a single warm aged parchment page with:
 *  - radial edge vignette & pure-CSS/SVG fiber grain
 *  - thin vertical pink-red margin rule (`#E2A4A0`)
 *  - mathematically locked horizontal ruled lines (`#D6C7A9`)
 *  - bold heading slot with subtle hand-drawn underline accent
 *  - animated crimson silk ribbon bookmark (with gentle settle sway)
 *  - custom fountain-pen colored caret matching the active ink
 *  - tactile hover page-corner curl triggers at the bottom corners
 *  - quiet sepia footer displaying date stamp, page number, and word count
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
    /** Tracks which page id + HTML snapshot was last pushed into the DOM to stop caret jumps. */
    const lastSyncedRef = useRef<{ id: string; html: string }>({ id: '', html: '' });
    /** Synchronous ref for the currently selected fountain-pen ink (never lags behind renders). */
    const activeInkRef = useRef<InkId>(page.inkColor);
    /** Remembers an ink chosen while collapsed so the very next typed character uses it. */
    const pendingTypingInkRef = useRef<InkId | null>(null);
    /** Tracks whether the user is currently editing the bold heading input. */
    const headingFocusedRef = useRef<boolean>(false);
    /** Batches undo snapshots nicely every pause rather than per single keystroke. */
    const lastHistoryPushRef = useRef<number>(0);

    // Keep ref synced whenever the active page or ink prop changes.
    useEffect(() => {
      activeInkRef.current = page.inkColor;
    }, [page.id, page.inkColor]);

    const fontMeta = FONT_BY_ID[page.font] ?? FONT_BY_ID.caveat;
    const inkMeta = INK_BY_ID[page.inkColor] ?? INK_BY_ID.blue;
    /**
     * Heading keeps its own ink color (`headingInk`) so dipping the fountain pen
     * in a new ink color for the body never magically recolors existing titles.
     * Un-spanned legacy body lines fall back cleanly to classic royal blue (or `headingInk`).
     */
    const headingInkMeta = INK_BY_ID[page.headingInk ?? 'blue'] ?? INK_BY_ID.blue;
    const lineHeightPx = getLineHeightPx(page.fontSize);
    const baselineOffsetPx = getBaselineOffsetPx(page.font, page.fontSize);
    const headingFontSize = Math.round(page.fontSize * fontMeta.headingScale);

    const wordCount = useMemo(
      () => countPageWords(page.heading, page.bodyHtmlOrBlocks),
      [page.heading, page.bodyHtmlOrBlocks]
    );

    const dateStamp = useMemo(() => formatDateStamp(page.createdAt), [page.createdAt]);

    /** Synchronizes sanitized HTML into the `contentEditable` node only when externally changed. */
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
          pendingTypingInkRef.current = null;
          headingFocusedRef.current = false;
        }
      }
    }, [page.id, page.bodyHtmlOrBlocks]);

    /** Reads whether the caret sits inside bold, italic, or underlined text. */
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

    /** Stores the current selection if it resides inside this page's body editor. */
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

    /**
     * Preserves the active live selection when it is already inside the editor,
     * falling back to `savedRangeRef` (or end-of-page) only when focus left it.
     */
    const ensureEditorSelection = useCallback((): Selection | null => {
      const el = editorRef.current;
      if (!el) return null;

      const sel = window.getSelection();
      if (
        sel &&
        sel.rangeCount > 0 &&
        el.contains(sel.getRangeAt(0).commonAncestorContainer)
      ) {
        if (document.activeElement !== el) {
          el.focus({ preventScroll: true });
        }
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

    /** Emits updated HTML from the editor back to `useNotebook`. */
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
     * Applies a fountain-pen ink color:
     *  1. Updates `activeInkRef` synchronously so immediate keystrokes match.
     *  2. If focus is inside the bold heading, recolors `headingInk` as well.
     *  3. If text is highlighted in the body, wraps each selected text slice
     *     deterministically in `<span style="color: targetHex">` (fixing Red Ink).
     *  4. If selection is collapsed, arms `pendingTypingInkRef` so newly typed
     *     characters always come out in the exact chosen pigment.
     */
    const applyInkColor = useCallback(
      (inkId: InkId) => {
        if (readOnly) return;
        activeInkRef.current = inkId;
        const targetInk = INK_BY_ID[inkId];

        if (headingFocusedRef.current && onUpdate) {
          onUpdate({ headingInk: inkId }, true);
          return;
        }

        const el = editorRef.current;
        const sel = ensureEditorSelection();
        if (!el || !sel || sel.rangeCount === 0) {
          pendingTypingInkRef.current = inkId;
          return;
        }

        if (!sel.isCollapsed) {
          const range = sel.getRangeAt(0);
          const recoloredRange = applyColorToRange(el, range, targetInk.hex);
          if (recoloredRange) {
            sel.removeAllRanges();
            sel.addRange(recoloredRange);
            savedRangeRef.current = recoloredRange.cloneRange();
          }
          pendingTypingInkRef.current = null;
          emitBodyChange(true);
        } else {
          // Arm ink strictly so the next typed character creates a fresh colored span.
          pendingTypingInkRef.current = inkId;
          captureSelection();
        }
      },
      [captureSelection, emitBodyChange, ensureEditorSelection, onUpdate, readOnly]
    );

    /** Applies Bold, Italic, or Underline cleanly to the active selection. */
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
        applyInkColor,
        applyFormat,
        focusBody,
        readFormattingState,
      }),
      [applyInkColor, applyFormat, focusBody, readFormattingState]
    );

    /**
     * Inserts `text` at the current collapsed range wrapped inside an explicit
     * `<span style="color: targetHex">`, guaranteeing exact ink pigment regardless
     * of surrounding span colors or browser defaults.
     */
    const insertColoredText = useCallback(
      (text: string, targetHex: string): boolean => {
        const el = editorRef.current;
        const sel = window.getSelection();
        if (!el || !sel || sel.rangeCount === 0) return false;

        const range = sel.getRangeAt(0);
        if (!el.contains(range.commonAncestorContainer)) return false;

        if (!range.collapsed) {
          range.deleteContents();
        }

        const span = document.createElement('span');
        span.style.color = targetHex;
        const textNode = document.createTextNode(text);
        span.appendChild(textNode);
        range.insertNode(span);

        // Place caret strictly *inside* the new colored text node so subsequent
        // characters naturally continue inside the exact same ink span.
        const nextRange = document.createRange();
        nextRange.setStart(textNode, textNode.length);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);

        pendingTypingInkRef.current = null;
        captureSelection();
        soundEffects.playPenScratch();

        const now = Date.now();
        const shouldRecord = now - lastHistoryPushRef.current > 1800;
        if (shouldRecord) lastHistoryPushRef.current = now;
        emitBodyChange(shouldRecord);
        return true;
      },
      [captureSelection, emitBodyChange]
    );

    /** Ensures newly typed text always carries the selected fountain-pen ink color. */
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

        const targetInkId = pendingTypingInkRef.current ?? activeInkRef.current;
        const targetHex = INK_BY_ID[targetInkId].hex;

        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;

        // Inspect computed color at the caret to decide if a new colored span is required.
        const anchorNode = sel.anchorNode;
        const anchorEl =
          anchorNode?.nodeType === Node.ELEMENT_NODE
            ? (anchorNode as HTMLElement)
            : anchorNode?.parentElement;
        const currentColor = anchorEl ? getComputedStyle(anchorEl).color : '';

        if (
          pendingTypingInkRef.current ||
          !sel.isCollapsed ||
          !currentColor ||
          !colorsMatchHex(currentColor, targetHex)
        ) {
          e.preventDefault();
          insertColoredText(native.data, targetHex);
        }
      },
      [insertColoredText, readOnly]
    );

    /**
     * Handles normal typing, syncing sanitized state and gently guarding against
     * any IME/composition input that bypassed `beforeinput` with the wrong color.
     */
    const handleInput = useCallback(() => {
      if (readOnly) return;
      const el = editorRef.current;
      const targetInkId = pendingTypingInkRef.current ?? activeInkRef.current;
      const targetHex = INK_BY_ID[targetInkId].hex;

      // Safety net for inputs/IMEs that skip `beforeinput`: recolor an unstyled text node on the fly.
      const sel = window.getSelection();
      if (el && sel && sel.rangeCount > 0 && sel.isCollapsed && sel.anchorNode?.nodeType === Node.TEXT_NODE) {
        const textNode = sel.anchorNode as Text;
        const parent = textNode.parentElement;
        if (
          pendingTypingInkRef.current &&
          parent &&
          el.contains(parent) &&
          !colorsMatchHex(getComputedStyle(parent).color, targetHex)
        ) {
          const offset = sel.anchorOffset;
          const span = document.createElement('span');
          span.style.color = targetHex;
          parent.insertBefore(span, textNode);
          span.appendChild(textNode);
          const restored = document.createRange();
          restored.setStart(textNode, Math.min(offset, textNode.length));
          restored.collapse(true);
          sel.removeAllRanges();
          sel.addRange(restored);
          pendingTypingInkRef.current = null;
        }
      }

      soundEffects.playPenScratch();
      captureSelection();

      const now = Date.now();
      const shouldRecord = now - lastHistoryPushRef.current > 1800;
      if (shouldRecord) lastHistoryPushRef.current = now;
      emitBodyChange(shouldRecord);
    }, [captureSelection, emitBodyChange, readOnly]);

    /**
     * Strips external HTML formatting on paste so web snippets cannot bring
     * foreign fonts, background colors, or line heights that misalign the rules,
     * and stamps pasted plain text with the currently active fountain ink color.
     */
    const handlePaste = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (readOnly) return;
        e.preventDefault();
        const plain = e.clipboardData.getData('text/plain');
        if (!plain) return;

        const targetHex = INK_BY_ID[pendingTypingInkRef.current ?? activeInkRef.current].hex;
        if (!insertColoredText(plain, targetHex)) {
          document.execCommand('styleWithCSS', false, 'true');
          document.execCommand('foreColor', false, targetHex);
          document.execCommand('insertText', false, plain);
          pendingTypingInkRef.current = null;
          emitBodyChange(true);
        }
      },
      [emitBodyChange, insertColoredText, readOnly]
    );

    /** Keyboard shortcuts scoped directly inside the handwriting editor. */
    const handleEditorKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (readOnly) return;
        const mod = e.ctrlKey || e.metaKey;

        if (mod && !e.shiftKey && e.key.toLowerCase() === 'z') {
          if (onUndo?.()) {
            e.preventDefault();
          }
          return;
        }
        if (mod && ((e.shiftKey && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'y')) {
          if (onRedo?.()) {
            e.preventDefault();
          }
          return;
        }

        if (e.key === 'Tab') {
          e.preventDefault();
          const targetHex = INK_BY_ID[pendingTypingInkRef.current ?? activeInkRef.current].hex;
          if (!insertColoredText('    ', targetHex)) {
            document.execCommand('insertText', false, '    ');
            emitBodyChange(false);
          }
        }
      },
      [emitBodyChange, insertColoredText, onRedo, onUndo, readOnly]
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

    /** Dynamic CSS variables lock horizontal rules and fountain caret to active font/ink. */
    const paperStyle = useMemo(
      () =>
        ({
          '--rule-step': `${lineHeightPx}px`,
          '--baseline-offset': `${baselineOffsetPx}px`,
          '--active-ink': inkMeta.hex,
        }) as React.CSSProperties,
      [baselineOffsetPx, inkMeta.hex, lineHeightPx]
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
        aria-label={`Page ${page.pageNumber}: ${page.heading || 'Untitled'}`}
        onMouseDown={readOnly ? undefined : onFocusSide}
      >
        {/* Thin vertical pink-red margin line running top-to-bottom */}
        <div className="parchment-margin-line" aria-hidden="true" />

        {/* Drop-down crimson silk ribbon bookmark */}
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

        {/* Scrollable writing surface containing heading slot + ruled body */}
        <div className="parchment-scroll">
          {/* Dedicated bold heading above the first ruled line */}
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
              placeholder="Give this page a title…"
              aria-label="Page heading"
              style={{
                fontFamily: fontMeta.cssFamily,
                fontSize: `${headingFontSize}px`,
                color: headingInkMeta.hex,
                caretColor: inkMeta.hex,
              }}
            />
            {/* Subtle hand-drawn SVG underline flourish beneath the heading */}
            <svg
              viewBox="0 0 600 10"
              preserveAspectRatio="none"
              className="block w-full h-[8px] -mt-0.5 pointer-events-none select-none"
              aria-hidden="true"
            >
              <path
                d="M1 5.5 C 120 2.8, 260 7.6, 390 4.6 C 480 2.5, 550 6.2, 599 4.2"
                fill="none"
                stroke={headingInkMeta.hex}
                strokeOpacity="0.28"
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            </svg>
          </header>

          {/* Horizontal ruled lines mathematically locked to line-height */}
          <div
            className="ruled-editor-wrapper"
            onClick={(e) => {
              // Clicking blank lines beneath existing text places caret nicely inside the editor.
              if (!readOnly && e.target === e.currentTarget) {
                focusBody();
              }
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
              style={{
                fontFamily: fontMeta.cssFamily,
                fontSize: `${page.fontSize}px`,
                /* Keep existing un-spanned text stable; active pen ink colors caret & new characters. */
                color: headingInkMeta.hex,
                caretColor: inkMeta.hex,
              }}
              onBeforeInput={handleBeforeInput}
              onInput={handleInput}
              onPaste={handlePaste}
              onKeyDown={handleEditorKeyDown}
              onKeyUp={captureSelection}
              onMouseUp={captureSelection}
              onFocus={() => {
                onFocusSide?.();
                headingFocusedRef.current = false;
                captureSelection();
              }}
            />
          </div>
        </div>

        {/* Quiet faded sepia footer with creation date, page number, and word count */}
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

        {/* Subtle tactile corner-curl triggers (bottom-right always creates/turns next page!) */}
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
