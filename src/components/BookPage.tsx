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
  /** Applies a fountain-pen ink color to selected text or future typed characters. */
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
  totalPages: number;
  /** Non-interactive mode used for the animated turning leaf inside `PageFlipStage`. */
  readOnly?: boolean;
  onUpdate?: (patch: Partial<NotebookPage>, recordHistory?: boolean) => void;
  onToggleBookmark?: () => void;
  onFormattingChange?: (state: ActiveFormattingState) => void;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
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
 * Renders a single warm aged parchment page with:
 *  - radial edge vignette & pure-CSS/SVG fiber grain
 *  - thin vertical pink-red margin rule (`#E2A4A0`)
 *  - mathematically locked horizontal ruled lines (`#D6C7A9`)
 *  - bold heading slot with subtle hand-drawn underline accent
 *  - animated crimson silk ribbon bookmark
 *  - custom fountain-pen colored caret matching the active ink
 *  - quiet sepia footer displaying date stamp, page number, and word count
 */
export const BookPage = forwardRef<BookPageHandle, BookPageProps>(
  function BookPage(
    {
      page,
      totalPages,
      readOnly = false,
      onUpdate,
      onToggleBookmark,
      onFormattingChange,
      onUndo,
      onRedo,
    },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const savedRangeRef = useRef<Range | null>(null);
    /** Tracks which page id + HTML snapshot was last pushed into the DOM to stop caret jumps. */
    const lastSyncedRef = useRef<{ id: string; html: string }>({ id: '', html: '' });
    /** Remembers an ink chosen while collapsed so the very next typed character uses it. */
    const pendingTypingInkRef = useRef<InkId | null>(null);
    /** Batches undo snapshots nicely every pause rather than per single keystroke. */
    const lastHistoryPushRef = useRef<number>(0);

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

    /** Restores the last saved editor selection (useful after clicking toolbar controls). */
    const restoreSelection = useCallback((): Selection | null => {
      const el = editorRef.current;
      if (!el) return null;
      el.focus({ preventScroll: true });
      const sel = window.getSelection();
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

    /** Applies an ink color to highlighted text, or arms it for newly typed characters. */
    const applyInkColor = useCallback(
      (inkId: InkId) => {
        if (readOnly) return;
        const targetInk = INK_BY_ID[inkId];
        const sel = restoreSelection();

        if (sel && !sel.isCollapsed) {
          document.execCommand('styleWithCSS', false, 'true');
          document.execCommand('foreColor', false, targetInk.hex);
          pendingTypingInkRef.current = null;
          captureSelection();
          emitBodyChange(true);
        } else {
          // Arm ink so the very next typed character inherits this exact pigment.
          pendingTypingInkRef.current = inkId;
          try {
            document.execCommand('styleWithCSS', false, 'true');
            document.execCommand('foreColor', false, targetInk.hex);
          } catch {
            // `handleBeforeInput` guarantees ink coloring even if execCommand is ignored.
          }
          captureSelection();
        }
      },
      [captureSelection, emitBodyChange, readOnly, restoreSelection]
    );

    /** Applies Bold, Italic, or Underline cleanly to the active selection. */
    const applyFormat = useCallback(
      (command: 'bold' | 'italic' | 'underline') => {
        if (readOnly) return;
        restoreSelection();
        document.execCommand('styleWithCSS', false, 'false');
        document.execCommand(command, false);
        captureSelection();
        emitBodyChange(true);
      },
      [captureSelection, emitBodyChange, readOnly, restoreSelection]
    );

    const focusBody = useCallback(() => {
      if (readOnly) return;
      restoreSelection();
    }, [readOnly, restoreSelection]);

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

    /** Ensures newly typed text always carries the selected fountain-pen ink color. */
    const handleBeforeInput = useCallback(
      (e: React.FormEvent<HTMLDivElement>) => {
        if (readOnly) return;
        const native = e.nativeEvent as InputEvent;
        if (native.inputType !== 'insertText' || !native.data) return;

        const targetInkId = pendingTypingInkRef.current ?? page.inkColor;
        const targetHex = INK_BY_ID[targetInkId].hex;

        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return;

        // Inspect computed color at the caret to decide if a new colored span is needed.
        const anchorNode = sel.anchorNode;
        const anchorEl =
          anchorNode?.nodeType === Node.ELEMENT_NODE
            ? (anchorNode as HTMLElement)
            : anchorNode?.parentElement;
        const currentColor = anchorEl ? getComputedStyle(anchorEl).color : '';

        if (pendingTypingInkRef.current || (currentColor && !colorsMatchHex(currentColor, targetHex))) {
          e.preventDefault();
          const range = sel.getRangeAt(0);
          const span = document.createElement('span');
          span.style.color = targetHex;
          span.textContent = native.data;
          range.insertNode(span);

          // Place caret immediately after the newly written ink glyph.
          const nextRange = document.createRange();
          nextRange.setStartAfter(span.firstChild ?? span);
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
        }
      },
      [captureSelection, emitBodyChange, page.inkColor, readOnly]
    );

    /** Handles normal typing, syncing sanitized state and playing gentle paper-nib whisper. */
    const handleInput = useCallback(() => {
      if (readOnly) return;
      soundEffects.playPenScratch();
      captureSelection();

      const now = Date.now();
      const shouldRecord = now - lastHistoryPushRef.current > 1800;
      if (shouldRecord) lastHistoryPushRef.current = now;
      emitBodyChange(shouldRecord);
    }, [captureSelection, emitBodyChange, readOnly]);

    /**
     * Strips external HTML formatting on paste so web snippets cannot bring
     * foreign fonts, background colors, or line heights that misalign the rules.
     */
    const handlePaste = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (readOnly) return;
        e.preventDefault();
        const plain = e.clipboardData.getData('text/plain');
        if (!plain) return;

        const targetHex = INK_BY_ID[pendingTypingInkRef.current ?? page.inkColor].hex;
        document.execCommand('styleWithCSS', false, 'true');
        document.execCommand('foreColor', false, targetHex);
        document.execCommand('insertText', false, plain);
        pendingTypingInkRef.current = null;
        emitBodyChange(true);
      },
      [emitBodyChange, page.inkColor, readOnly]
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

        // Pressing Enter in the heading moves smoothly onto the ruled body.
        if (e.key === 'Tab') {
          e.preventDefault();
          document.execCommand('insertText', false, '    ');
          emitBodyChange(false);
        }
      },
      [emitBodyChange, onRedo, onUndo, readOnly]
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
        className="parchment-page"
        style={paperStyle}
        aria-label={`Page ${page.pageNumber}: ${page.heading || 'Untitled'}`}
      >
        {/* Thin vertical pink-red margin line running top-to-bottom */}
        <div className="parchment-margin-line" aria-hidden="true" />

        {/* Drop-down crimson silk ribbon bookmark */}
        <button
          type="button"
          className="silk-ribbon"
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
              readOnly={readOnly}
              tabIndex={readOnly ? -1 : 0}
              placeholder="Give this page a title…"
              aria-label="Page heading"
              style={{
                fontFamily: fontMeta.cssFamily,
                fontSize: `${headingFontSize}px`,
                color: headingInkMeta.hex,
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
              }}
              onBeforeInput={handleBeforeInput}
              onInput={handleInput}
              onPaste={handlePaste}
              onKeyDown={handleEditorKeyDown}
              onKeyUp={captureSelection}
              onMouseUp={captureSelection}
              onFocus={captureSelection}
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
      </article>
    );
  }
);
