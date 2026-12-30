import React, {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import {
  APP_CONFIG,
  FONT_BY_ID,
  INK_BY_ID,
} from '../config/appConfig';
import { formatDateStamp, formatDefaultPageHeading } from '../constants/notebookConfig';
import {
  PageEditor,
  type InlineTextStylePatch,
  type PageEditorHandle,
} from '../editor/PageEditor';
import type { ActiveFormattingState, NotebookPage } from '../types/notebook';
import { countPageWords } from '../utils/sanitize';

export type { InlineTextStylePatch };

export interface BookPageHandle {
  applyTextStyle: (patch: InlineTextStylePatch) => void;
  applyFormat: (command: 'bold' | 'italic' | 'underline') => void;
  focusBody: () => void;
  readFormattingState: () => ActiveFormattingState;
  getCaretPos: () => number;
}

interface BookPageProps {
  page: NotebookPage;
  pageIndex?: number;
  totalPages: number;
  spreadSide?: 'single' | 'left' | 'right';
  readOnly?: boolean;
  canGoBack?: boolean;
  canGoNext?: boolean;
  pendingFocus?: { token: number; caretPos: number } | null;
  onFocusHandled?: (token: number) => void;
  onUpdate?: (patch: Partial<NotebookPage>, recordHistory?: boolean) => void;
  onBodyChange?: (html: string, caretPos: number, recordImmediate: boolean) => void;
  onOverflowCheck?: (html: string, caretPos: number) => void;
  onBackspaceAtStart?: () => void;
  onToggleBookmark?: () => void;
  onFormattingChange?: (state: ActiveFormattingState) => void;
  onFocusSide?: () => void;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
  onCornerPrev?: () => void;
  onCornerNext?: () => void;
}

/**
 * Renders a single fixed-logical-size warm aged parchment page.
 *
 * Every visual dimension (width, height, padding, margin line, heading height,
 * body height, footer height, and `--line-height`) comes straight from
 * `APP_CONFIG.pageLayout` so windowed, fullscreen spread, and turning-leaf
 * views NEVER re-wrap text or drift off the horizontal ruled lines.
 */
export const BookPage = forwardRef<BookPageHandle, BookPageProps>(
  function BookPage(
    {
      page,
      pageIndex = page.pageNumber - 1,
      totalPages,
      spreadSide = 'single',
      readOnly = false,
      canGoBack = pageIndex > 0,
      canGoNext = true,
      pendingFocus = null,
      onFocusHandled,
      onUpdate,
      onBodyChange,
      onOverflowCheck,
      onBackspaceAtStart,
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
    const bodyEditorRef = useRef<PageEditorHandle | null>(null);
    const headingFocusedRef = useRef(false);

    const inkMeta = INK_BY_ID[page.inkColor] ?? INK_BY_ID[APP_CONFIG.typography.defaultInk];
    const headingInkMeta =
      INK_BY_ID[page.headingInk ?? APP_CONFIG.typography.headingInk] ??
      INK_BY_ID[APP_CONFIG.typography.headingInk];
    const headingFontCss = FONT_BY_ID[APP_CONFIG.typography.headingFont].cssFamily;

    const wordCount = useMemo(
      () => countPageWords(page.heading, page.bodyHtmlOrBlocks),
      [page.heading, page.bodyHtmlOrBlocks]
    );
    const dateStamp = useMemo(() => formatDateStamp(page.createdAt), [page.createdAt]);

    const focusBody = useCallback(() => {
      if (readOnly) return;
      headingFocusedRef.current = false;
      bodyEditorRef.current?.focusAt('end');
    }, [readOnly]);

    useImperativeHandle(
      ref,
      () => ({
        applyTextStyle(patch: InlineTextStylePatch) {
          if (readOnly) return;
          if (headingFocusedRef.current && patch.inkId && onUpdate) {
            onUpdate({ headingInk: patch.inkId }, true);
            return;
          }
          bodyEditorRef.current?.applyTextStyle(patch);
        },
        applyFormat(command) {
          if (readOnly) return;
          bodyEditorRef.current?.applyFormat(command);
        },
        focusBody,
        readFormattingState() {
          return (
            bodyEditorRef.current?.readFormattingState() ?? {
              bold: false,
              italic: false,
              underline: false,
              inkColor: page.inkColor,
              font: page.font,
              fontSize: page.fontSize,
            }
          );
        },
        getCaretPos() {
          return bodyEditorRef.current?.getCaretPos() ?? 1;
        },
      }),
      [focusBody, onUpdate, page.font, page.fontSize, page.inkColor, readOnly]
    );

    const handleHeadingChange = useCallback(
      (e: React.ChangeEvent<HTMLInputElement>) => {
        if (readOnly || !onUpdate) return;
        onUpdate({ heading: e.target.value }, true);
      },
      [onUpdate, readOnly]
    );

    const handleHeadingKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter' || e.key === 'ArrowDown') {
          e.preventDefault();
          headingFocusedRef.current = false;
          bodyEditorRef.current?.focusAt('start');
        }
      },
      []
    );

    const paperStyle = useMemo(
      () =>
        ({
          '--line-height': `${APP_CONFIG.pageLayout.lineHeightPx}px`,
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
        aria-label={`Page ${page.pageNumber}: ${page.heading || formatDefaultPageHeading(page.pageNumber)}`}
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

        {/* Fixed-height, zero-scrollbar page body canvas */}
        <div className="parchment-body-frame">
          <header className="page-heading-slot">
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
              placeholder={formatDefaultPageHeading(page.pageNumber)}
              aria-label="Page heading"
              style={{
                fontFamily: headingFontCss,
                fontSize: `${APP_CONFIG.typography.headingFontSizePx}px`,
                color: headingInkMeta.hex,
                caretColor: inkMeta.hex,
              }}
            />
            <svg
              viewBox="0 0 600 8"
              preserveAspectRatio="none"
              className="page-heading-rule"
              aria-hidden="true"
            >
              <path
                d="M1 4.5 C 120 2.5, 260 5.8, 390 3.8 C 480 2.2, 550 4.9, 599 3.5"
                fill="none"
                stroke={APP_CONFIG.paperTheme.headingRuleStroke}
                strokeOpacity="0.46"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </header>

          {/* Horizontal ruled lines mathematically locked to shared --line-height */}
          <div
            className="ruled-editor-wrapper"
            onClick={(e) => {
              if (!readOnly && e.target === e.currentTarget) focusBody();
            }}
          >
            <PageEditor
              ref={bodyEditorRef}
              page={page}
              readOnly={readOnly}
              pendingFocus={pendingFocus}
              onFocusHandled={onFocusHandled}
              onBodyChange={(html, caretPos, rec) => onBodyChange?.(html, caretPos, rec)}
              onOverflowCheck={(html, caretPos) => onOverflowCheck?.(html, caretPos)}
              onBackspaceAtStart={() => onBackspaceAtStart?.()}
              onFormattingChange={(state) => {
                headingFocusedRef.current = false;
                onFormattingChange?.(state);
              }}
              onFocus={() => {
                onFocusSide?.();
                headingFocusedRef.current = false;
              }}
              onUndo={onUndo}
              onRedo={onRedo}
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

        {!readOnly && canGoBack && onCornerPrev && (
          <button
            type="button"
            className="page-corner-curl page-corner-prev"
            onClick={onCornerPrev}
            title="Turn back to previous page (Ctrl+PageUp)"
            aria-label="Turn corner to previous page"
          />
        )}
        {!readOnly && canGoNext && onCornerNext && (
          <button
            type="button"
            className="page-corner-curl page-corner-next"
            onClick={onCornerNext}
            title={
              pageIndex >= totalPages - 1
                ? 'Turn past last page to create a fresh blank page (Ctrl+PageDown)'
                : 'Turn to next page (Ctrl+PageDown)'
            }
            aria-label="Turn corner to next page"
          />
        )}
      </article>
    );
  }
);
