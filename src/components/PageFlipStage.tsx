import { useEffect, useRef, useState, type RefObject } from 'react';
import { APP_CONFIG } from '../config/appConfig';
import type { FlipTransition, PendingPageFocus } from '../hooks/useNotebook';
import type {
  ActiveFormattingState,
  NotebookPage,
  SpreadSide,
} from '../types/notebook';
import { BookPage, type BookPageHandle } from './BookPage';

interface PageFlipStageProps {
  singlePage: NotebookPage;
  singlePageIndex: number;
  leftSpreadPage: NotebookPage | null;
  rightSpreadPage: NotebookPage | null;
  leftPageIndex: number;
  rightPageIndex: number;
  totalPages: number;
  isFullscreen: boolean;
  flipTransition: FlipTransition | null;
  pendingFocus: PendingPageFocus | null;
  canGoBack: boolean;
  canGoNext: boolean;
  singlePageRef: RefObject<BookPageHandle | null>;
  leftPageRef: RefObject<BookPageHandle | null>;
  rightPageRef: RefObject<BookPageHandle | null>;
  onFocusSide: (side: SpreadSide) => void;
  onFocusHandled: (token: number) => void;
  onUpdatePage: (
    pageId: string,
    patch: Partial<NotebookPage>,
    recordHistory?: boolean
  ) => void;
  onBodyChange: (
    pageId: string,
    html: string,
    caretPos: number,
    recordImmediate: boolean
  ) => void;
  onOverflowCheck: (pageId: string, html: string, caretPos: number) => void;
  onBackspaceAtStart: (pageId: string) => void;
  onToggleBookmark: (pageId: string) => void;
  onFormattingChange: (state: ActiveFormattingState) => void;
  onUndo: () => boolean;
  onRedo: () => boolean;
  onBack: () => void;
  onNext: () => void;
}

/**
 * Hardware-accelerated 3D CSS page-turn stage with uniform viewport scaling.
 *
 * Pages ALWAYS render at their exact logical size (`pageWidthPx × pageHeightPx`)
 * and the whole stage scales smoothly via `transform: scale(s)` so text NEVER
 * re-wraps between windowed, fullscreen spread, or 100/125/150% Windows scaling.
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
  pendingFocus,
  canGoBack,
  canGoNext,
  singlePageRef,
  leftPageRef,
  rightPageRef,
  onFocusSide,
  onFocusHandled,
  onUpdatePage,
  onBodyChange,
  onOverflowCheck,
  onBackspaceAtStart,
  onToggleBookmark,
  onFormattingChange,
  onUndo,
  onRedo,
  onBack,
  onNext,
}: PageFlipStageProps) {
  const wrapperRef = useRef<HTMLElement | null>(null);
  const [stageBounds, setStageBounds] = useState({ width: 1000, height: 760 });

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const update = () => {
      const style = getComputedStyle(el);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      setStageBounds({
        width: Math.max(200, el.clientWidth - padX),
        height: Math.max(200, el.clientHeight - padY),
      });
    };

    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const layout = APP_CONFIG.pageLayout;

  if (isFullscreen && leftSpreadPage && rightSpreadPage) {
    const pagesBefore = leftPageIndex;
    const pagesAfter = Math.max(0, totalPages - rightPageIndex - 1);

    const leftDepthClass =
      pagesBefore >= 4 ? 'edge-thick' : pagesBefore >= 2 ? 'edge-medium' : 'edge-thin';
    const rightDepthClass =
      pagesAfter >= 4 ? 'edge-thick' : pagesAfter >= 2 ? 'edge-medium' : 'edge-thin';

    const leftEdgePx = pagesBefore >= 4 ? 14 : pagesBefore >= 2 ? 10 : 6;
    const rightEdgePx = pagesAfter >= 4 ? 14 : pagesAfter >= 2 ? 10 : 6;

    const logicalSpreadW =
      layout.pageWidthPx * 2 + leftEdgePx + rightEdgePx + layout.spreadCoverPadX * 2;
    const logicalSpreadH =
      layout.pageHeightPx + layout.spreadCoverPadTop + layout.spreadCoverPadBottom;

    const rawScale = Math.min(
      stageBounds.width / logicalSpreadW,
      stageBounds.height / logicalSpreadH
    );
    const scale = Math.max(layout.minScale, Math.min(layout.maxScale, rawScale));

    return (
      <main
        ref={wrapperRef}
        className="page-stage-wrapper"
        aria-label="Open two-page book spread"
      >
        <div
          className="scaled-stage-slot"
          style={{
            width: `${logicalSpreadW * scale}px`,
            height: `${logicalSpreadH * scale}px`,
          }}
        >
          <div
            className="spread-hardcover-frame"
            style={{
              width: `${logicalSpreadW}px`,
              height: `${logicalSpreadH}px`,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            <div className="spread-cover-stitch" aria-hidden="true" />
            <div
              className={`spread-edge-stack spread-edge-left ${leftDepthClass}`}
              aria-hidden="true"
            />

            <div className="spread-pages-stage">
              <div className="spread-half spread-half-left">
                <BookPage
                  ref={leftPageRef}
                  page={leftSpreadPage}
                  pageIndex={leftPageIndex}
                  totalPages={totalPages}
                  spreadSide="left"
                  canGoBack={canGoBack}
                  canGoNext={false}
                  pendingFocus={
                    pendingFocus?.pageId === leftSpreadPage.id ? pendingFocus : null
                  }
                  onFocusHandled={onFocusHandled}
                  onFocusSide={() => onFocusSide('left')}
                  onUpdate={(patch, rec) => onUpdatePage(leftSpreadPage.id, patch, rec)}
                  onBodyChange={(html, pos, rec) =>
                    onBodyChange(leftSpreadPage.id, html, pos, rec)
                  }
                  onOverflowCheck={(html, pos) =>
                    onOverflowCheck(leftSpreadPage.id, html, pos)
                  }
                  onBackspaceAtStart={() => onBackspaceAtStart(leftSpreadPage.id)}
                  onToggleBookmark={() => onToggleBookmark(leftSpreadPage.id)}
                  onFormattingChange={onFormattingChange}
                  onUndo={onUndo}
                  onRedo={onRedo}
                  onCornerPrev={onBack}
                />
              </div>

              <div className="spread-half spread-half-right">
                <BookPage
                  ref={rightPageRef}
                  page={rightSpreadPage}
                  pageIndex={rightPageIndex}
                  totalPages={totalPages}
                  spreadSide="right"
                  canGoBack={false}
                  canGoNext={canGoNext}
                  pendingFocus={
                    pendingFocus?.pageId === rightSpreadPage.id ? pendingFocus : null
                  }
                  onFocusHandled={onFocusHandled}
                  onFocusSide={() => onFocusSide('right')}
                  onUpdate={(patch, rec) => onUpdatePage(rightSpreadPage.id, patch, rec)}
                  onBodyChange={(html, pos, rec) =>
                    onBodyChange(rightSpreadPage.id, html, pos, rec)
                  }
                  onOverflowCheck={(html, pos) =>
                    onOverflowCheck(rightSpreadPage.id, html, pos)
                  }
                  onBackspaceAtStart={() => onBackspaceAtStart(rightSpreadPage.id)}
                  onToggleBookmark={() => onToggleBookmark(rightSpreadPage.id)}
                  onFormattingChange={onFormattingChange}
                  onUndo={onUndo}
                  onRedo={onRedo}
                  onCornerNext={onNext}
                />
              </div>

              <div className="spread-spine-gutter" aria-hidden="true" />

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

            <div
              className={`spread-edge-stack spread-edge-right ${rightDepthClass}`}
              aria-hidden="true"
            />
          </div>
        </div>
      </main>
    );
  }

  /* Normal windowed single-page view: fixed logical size scaled uniformly to fit. */
  const pagesAfter = Math.max(0, totalPages - singlePageIndex - 1);
  const stackClass =
    pagesAfter >= 4
      ? 'page-stack-thick'
      : pagesAfter >= 2
      ? 'page-stack-medium'
      : 'page-stack-thin';

  const logicalW = layout.pageWidthPx;
  const logicalH = layout.pageHeightPx;
  const rawScale = Math.min(stageBounds.width / logicalW, stageBounds.height / logicalH);
  const scale = Math.max(layout.minScale, Math.min(layout.maxScale, rawScale));

  return (
    <main ref={wrapperRef} className="page-stage-wrapper" aria-label="Open notebook page">
      <div
        className="scaled-stage-slot"
        style={{
          width: `${logicalW * scale}px`,
          height: `${logicalH * scale}px`,
        }}
      >
        <div
          className="normal-book-frame"
          style={{
            width: `${logicalW}px`,
            height: `${logicalH}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        >
          <div className="page-flip-perspective">
            <div className={`page-stack-back ${stackClass}`} aria-hidden="true" />

            <div className="page-sheet-slot">
              <BookPage
                ref={singlePageRef}
                page={singlePage}
                pageIndex={singlePageIndex}
                totalPages={totalPages}
                spreadSide="single"
                canGoBack={canGoBack}
                canGoNext={canGoNext}
                pendingFocus={pendingFocus?.pageId === singlePage.id ? pendingFocus : null}
                onFocusHandled={onFocusHandled}
                onUpdate={(patch, rec) => onUpdatePage(singlePage.id, patch, rec)}
                onBodyChange={(html, pos, rec) =>
                  onBodyChange(singlePage.id, html, pos, rec)
                }
                onOverflowCheck={(html, pos) =>
                  onOverflowCheck(singlePage.id, html, pos)
                }
                onBackspaceAtStart={() => onBackspaceAtStart(singlePage.id)}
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
      </div>
    </main>
  );
}
