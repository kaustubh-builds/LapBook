import type { RefObject } from 'react';
import type { FlipTransition } from '../hooks/useNotebook';
import type {
  ActiveFormattingState,
  NotebookPage,
  SpreadSide,
} from '../types/notebook';
import { BookPage, type BookPageHandle } from './BookPage';

interface PageFlipStageProps {
  /** Active single page shown in normal windowed view. */
  singlePage: NotebookPage;
  singlePageIndex: number;
  /** Left/right pair shown side-by-side in Fullscreen Two-Page Hardcover Spread mode. */
  leftSpreadPage: NotebookPage | null;
  rightSpreadPage: NotebookPage | null;
  leftPageIndex: number;
  rightPageIndex: number;
  totalPages: number;
  isFullscreen: boolean;
  flipTransition: FlipTransition | null;
  singlePageRef: RefObject<BookPageHandle | null>;
  leftPageRef: RefObject<BookPageHandle | null>;
  rightPageRef: RefObject<BookPageHandle | null>;
  onFocusSide: (side: SpreadSide) => void;
  onUpdatePage: (
    pageId: string,
    patch: Partial<NotebookPage>,
    recordHistory?: boolean
  ) => void;
  onToggleBookmark: (pageId: string) => void;
  onFormattingChange: (state: ActiveFormattingState) => void;
  onUndo: () => boolean;
  onRedo: () => boolean;
  onBack: () => void;
  onNext: () => void;
}

/**
 * Hardware-accelerated 3D CSS page-turn stage supporting two authentic modes:
 *
 * 1. **Normal Mode:** Single warm parchment sheet beside the `MY BOOKS` leather
 *    sidebar with layered paper thickness proportional to remaining pages.
 * 2. **Fullscreen Mode:** Complete top-down **open two-page hardcover spread**:
 *      - Crisp dark leather hardcover border peeking around all four edges
 *      - Layered grey-cream stacked page edges on both left and right sides
 *      - Soft curved center spine gutter shadow where pages N and N+1 meet
 *      - Independently editable left and right ruled parchment sheets
 *      - 3D spread peel animations pivoting cleanly along the center seam!
 */
export function PageFlipStage({
  singlePage,
  singlePageIndex,
  leftSpreadPage,
  rightSpreadPage,
  leftPageIndex,
  rightPageIndex,
  totalPages,
  isFullscreen,
  flipTransition,
  singlePageRef,
  leftPageRef,
  rightPageRef,
  onFocusSide,
  onUpdatePage,
  onToggleBookmark,
  onFormattingChange,
  onUndo,
  onRedo,
  onBack,
  onNext,
}: PageFlipStageProps) {
  if (isFullscreen && leftSpreadPage && rightSpreadPage) {
    const pagesBefore = leftPageIndex;
    const pagesAfter = Math.max(0, totalPages - rightPageIndex - 1);

    const leftDepthClass =
      pagesBefore >= 4 ? 'edge-thick' : pagesBefore >= 2 ? 'edge-medium' : 'edge-thin';
    const rightDepthClass =
      pagesAfter >= 4 ? 'edge-thick' : pagesAfter >= 2 ? 'edge-medium' : 'edge-thin';

    return (
      <main className="page-stage-wrapper" aria-label="Open two-page book spread">
        <div className="spread-hardcover-frame">
          {/* Subtle brass dashed stitching along the outer leather hardcover rim */}
          <div className="spread-cover-stitch" aria-hidden="true" />

          {/* Left outer grey-cream stacked paper edges */}
          <div className={`spread-edge-stack spread-edge-left ${leftDepthClass}`} aria-hidden="true" />

          {/* Open book interior containing two side-by-side editable sheets + spine gutter */}
          <div className="spread-pages-stage">
            {/* LEFT PAGE (N) */}
            <div className="spread-half spread-half-left">
              <BookPage
                ref={leftPageRef}
                page={leftSpreadPage}
                pageIndex={leftPageIndex}
                totalPages={totalPages}
                spreadSide="left"
                onFocusSide={() => onFocusSide('left')}
                onUpdate={(patch, rec) => onUpdatePage(leftSpreadPage.id, patch, rec)}
                onToggleBookmark={() => onToggleBookmark(leftSpreadPage.id)}
                onFormattingChange={onFormattingChange}
                onUndo={onUndo}
                onRedo={onRedo}
                onCornerPrev={onBack}
              />
            </div>

            {/* RIGHT PAGE (N + 1) */}
            <div className="spread-half spread-half-right">
              <BookPage
                ref={rightPageRef}
                page={rightSpreadPage}
                pageIndex={rightPageIndex}
                totalPages={totalPages}
                spreadSide="right"
                onFocusSide={() => onFocusSide('right')}
                onUpdate={(patch, rec) => onUpdatePage(rightSpreadPage.id, patch, rec)}
                onToggleBookmark={() => onToggleBookmark(rightSpreadPage.id)}
                onFormattingChange={onFormattingChange}
                onUndo={onUndo}
                onRedo={onRedo}
                onCornerNext={onNext}
              />
            </div>

            {/* Soft curved center spine valley shadow between pages N and N+1 */}
            <div className="spread-spine-gutter" aria-hidden="true" />

            {/* 3D Animated Turning Leaf over the center seam */}
            {flipTransition && flipTransition.mode === 'spread' && (
              <div
                key={`spread-leaf-${flipTransition.token}`}
                className={`spread-turn-leaf ${
                  flipTransition.direction === 'forward'
                    ? 'spread-turn-forward'
                    : 'spread-turn-backward'
                }`}
                aria-hidden="true"
              >
                <div className="page-turn-face">
                  <BookPage
                    page={flipTransition.frontPage}
                    pageIndex={flipTransition.frontPage.pageNumber - 1}
                    totalPages={totalPages}
                    spreadSide={flipTransition.direction === 'forward' ? 'right' : 'left'}
                    readOnly
                  />
                  <div className="page-turn-sheen flip-sheen-anim" />
                </div>

                <div className="page-turn-face page-turn-back">
                  {flipTransition.backPage && (
                    <BookPage
                      page={flipTransition.backPage}
                      pageIndex={flipTransition.backPage.pageNumber - 1}
                      totalPages={totalPages}
                      spreadSide={flipTransition.direction === 'forward' ? 'left' : 'right'}
                      readOnly
                    />
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right outer grey-cream stacked paper edges */}
          <div className={`spread-edge-stack spread-edge-right ${rightDepthClass}`} aria-hidden="true" />
        </div>
      </main>
    );
  }

  /* Normal windowed single-page view */
  const pagesAfter = Math.max(0, totalPages - singlePageIndex - 1);
  const stackClass =
    pagesAfter >= 4
      ? 'page-stack-thick'
      : pagesAfter >= 2
      ? 'page-stack-medium'
      : 'page-stack-thin';

  return (
    <main className="page-stage-wrapper" aria-label="Open notebook page">
      <div className="normal-book-frame">
        <div className="page-flip-perspective">
          <div className={`page-stack-back ${stackClass}`} aria-hidden="true" />

          <div className="page-sheet-slot">
            <BookPage
              ref={singlePageRef}
              page={singlePage}
              pageIndex={singlePageIndex}
              totalPages={totalPages}
              spreadSide="single"
              onUpdate={(patch, rec) => onUpdatePage(singlePage.id, patch, rec)}
              onToggleBookmark={() => onToggleBookmark(singlePage.id)}
              onFormattingChange={onFormattingChange}
              onUndo={onUndo}
              onRedo={onRedo}
              onCornerPrev={onBack}
              onCornerNext={onNext}
            />

            {flipTransition && flipTransition.mode === 'single' && (
              <div
                key={`shadow-${flipTransition.token}`}
                className="page-spine-shadow flip-shadow-anim"
                aria-hidden="true"
              />
            )}
          </div>

          {flipTransition && flipTransition.mode === 'single' && (
            <div
              key={`leaf-${flipTransition.token}`}
              className={`page-turn-leaf ${
                flipTransition.direction === 'forward'
                  ? 'flip-anim-forward'
                  : 'flip-anim-backward'
              }`}
              aria-hidden="true"
            >
              <div className="page-turn-face">
                <BookPage
                  page={flipTransition.frontPage}
                  pageIndex={flipTransition.frontPage.pageNumber - 1}
                  totalPages={totalPages}
                  readOnly
                />
                <div className="page-turn-sheen flip-sheen-anim" />
              </div>

              <div className="page-turn-face page-turn-back" />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
