import { forwardRef } from 'react';
import type { FlipTransition } from '../hooks/useNotebook';
import type { ActiveFormattingState, NotebookPage } from '../types/notebook';
import { BookPage, type BookPageHandle } from './BookPage';

interface PageFlipStageProps {
  activePage: NotebookPage;
  pageIndex: number;
  totalPages: number;
  isFullscreen: boolean;
  flipTransition: FlipTransition | null;
  onUpdate: (patch: Partial<NotebookPage>, recordHistory?: boolean) => void;
  onToggleBookmark: () => void;
  onFormattingChange: (state: ActiveFormattingState) => void;
  onUndo: () => boolean;
  onRedo: () => boolean;
  onBack: () => void;
  onNext: () => void;
}

/**
 * Hardware-accelerated 3D CSS page-turn stage.
 *
 * Normal mode: renders the active parchment sheet beside the open stitched
 * leather sidebar with dynamic right-hand stacked-paper depth.
 *
 * Fullscreen / Focus Mode: frames the active notebook inside a **complete open
 * hardcover leather folio** — dark stitched leather cover peeking gently out
 * behind the pages, a subtle left stack of turned-back pages, and a realistic
 * curved center spine shadow — centered calmly over a deep desk vignette.
 */
export const PageFlipStage = forwardRef<BookPageHandle, PageFlipStageProps>(
  function PageFlipStage(
    {
      activePage,
      pageIndex,
      totalPages,
      isFullscreen,
      flipTransition,
      onUpdate,
      onToggleBookmark,
      onFormattingChange,
      onUndo,
      onRedo,
      onBack,
      onNext,
    },
    ref
  ) {
    const pagesAfter = Math.max(0, totalPages - pageIndex - 1);
    const pagesBefore = Math.max(0, pageIndex);

    // Subtle visual stack depth proportional to remaining sheets ahead/behind.
    const stackClass =
      pagesAfter >= 4
        ? 'page-stack-thick'
        : pagesAfter >= 2
        ? 'page-stack-medium'
        : 'page-stack-thin';

    return (
      <main className="page-stage-wrapper" aria-label="Open notebook page">
        <div className={isFullscreen ? 'focus-book-frame' : 'normal-book-frame'}>
          {/* Decorative stitched leather backing visible in Fullscreen open-book spread */}
          {isFullscreen && (
            <div className="focus-leather-stitch" aria-hidden="true" />
          )}

          {/* Subtle turned-back left parchment edge suggesting the opposite half of the open book */}
          {isFullscreen && (
            <div
              className="focus-left-spread-leaf"
              data-has-prev={pagesBefore > 0 ? 'true' : 'false'}
              onClick={pagesBefore > 0 ? onBack : undefined}
              title={pagesBefore > 0 ? 'Click to turn back to previous page (Ctrl+←)' : undefined}
              aria-hidden="true"
            >
              <div className="focus-left-spread-lines" />
              <div className="focus-left-spread-depth" />
              {pagesBefore > 0 && (
                <span className="focus-left-page-tab">{pageIndex}</span>
              )}
            </div>
          )}

          {/* Center binding valley shadow between left folio wing and active writing sheet */}
          {isFullscreen && <div className="focus-spine-gutter" aria-hidden="true" />}

          <div className="page-flip-perspective">
            {/* Layered cream paper stack edge beneath the current sheet */}
            <div className={`page-stack-back ${stackClass}`} aria-hidden="true" />

            {/* Live interactive parchment sheet */}
            <div className="page-sheet-slot">
              <BookPage
                ref={ref}
                page={activePage}
                pageIndex={pageIndex}
                totalPages={totalPages}
                onUpdate={onUpdate}
                onToggleBookmark={onToggleBookmark}
                onFormattingChange={onFormattingChange}
                onUndo={onUndo}
                onRedo={onRedo}
                onCornerPrev={onBack}
                onCornerNext={onNext}
              />

              {/* Dynamic spine shadow cast across the stationary page during a flip */}
              {flipTransition && (
                <div
                  key={`shadow-${flipTransition.token}`}
                  className="page-spine-shadow flip-shadow-anim"
                  aria-hidden="true"
                />
              )}
            </div>

            {/* Animated 3D turning leaf overlaid above the stationary page */}
            {flipTransition && (
              <div
                key={`leaf-${flipTransition.token}`}
                className={`page-turn-leaf ${
                  flipTransition.direction === 'forward'
                    ? 'flip-anim-forward'
                    : 'flip-anim-backward'
                }`}
                aria-hidden="true"
              >
                {/* Front face displaying the page content */}
                <div className="page-turn-face">
                  <BookPage
                    page={flipTransition.leafPage}
                    pageIndex={flipTransition.leafPage.pageNumber - 1}
                    totalPages={totalPages}
                    readOnly
                  />
                  {/* Corner curl sheen modulated through the turn arc */}
                  <div className="page-turn-sheen flip-sheen-anim" />
                </div>

                {/* Reverse parchment side seen briefly mid-turn */}
                <div className="page-turn-face page-turn-back" />
              </div>
            )}
          </div>
        </div>
      </main>
    );
  }
);
