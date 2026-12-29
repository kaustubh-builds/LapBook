import { forwardRef } from 'react';
import type { FlipTransition } from '../hooks/useNotebook';
import type { ActiveFormattingState, NotebookPage } from '../types/notebook';
import { BookPage, type BookPageHandle } from './BookPage';

interface PageFlipStageProps {
  activePage: NotebookPage;
  totalPages: number;
  flipTransition: FlipTransition | null;
  onUpdate: (patch: Partial<NotebookPage>, recordHistory?: boolean) => void;
  onToggleBookmark: () => void;
  onFormattingChange: (state: ActiveFormattingState) => void;
  onUndo: () => boolean;
  onRedo: () => boolean;
}

/**
 * Hardware-accelerated 3D CSS page-turn stage.
 *
 * How flicker-free turning works:
 *  - Underneath sits the thick stacked-paper edge shadow (`page-stack-back`).
 *  - Directly on top sits the live, editable `activePage` already swapped into
 *    the stationary slot so there is zero layout jump or caret flash when the
 *    animation finishes.
 *  - During a turn (~560ms), a read-only leaf snapshot (`page-turn-leaf`)
 *    rotates in 3D space around the left spine (`transform-origin: left center`):
 *      * Forward turn: peels right-to-left (`0deg -> -178deg`) showing the
 *        outgoing page on the front and textured parchment back as it folds.
 *      * Backward turn: sweeps left-to-right (`-178deg -> 0deg`) delivering the
 *        previous page back onto the open stack.
 */
export const PageFlipStage = forwardRef<BookPageHandle, PageFlipStageProps>(
  function PageFlipStage(
    {
      activePage,
      totalPages,
      flipTransition,
      onUpdate,
      onToggleBookmark,
      onFormattingChange,
      onUndo,
      onRedo,
    },
    ref
  ) {
    return (
      <main className="page-stage-wrapper" aria-label="Open notebook page">
        <div className="page-flip-perspective">
          {/* Layered cream paper stack edge beneath the current sheet */}
          <div className="page-stack-back" aria-hidden="true" />

          {/* Live interactive parchment sheet */}
          <div className="page-sheet-slot">
            <BookPage
              ref={ref}
              page={activePage}
              totalPages={totalPages}
              onUpdate={onUpdate}
              onToggleBookmark={onToggleBookmark}
              onFormattingChange={onFormattingChange}
              onUndo={onUndo}
              onRedo={onRedo}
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
      </main>
    );
  }
);
