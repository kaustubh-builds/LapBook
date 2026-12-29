import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookPageHandle } from './components/BookPage';
import { FocusFloatingBar } from './components/FocusFloatingBar';
import { ChevronRightIcon } from './components/Icons';
import { LeatherSidebar } from './components/LeatherSidebar';
import { PageFlipStage } from './components/PageFlipStage';
import { SaveInfoPopover } from './components/SaveInfoPopover';
import { SearchModal } from './components/SearchModal';
import { Toolbar } from './components/Toolbar';
import {
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  FONT_SIZE_STEP,
} from './constants/notebookConfig';
import { useNotebook } from './hooks/useNotebook';
import { soundEffects } from './services/soundEffects';
import type { ActiveFormattingState, FontId, InkId } from './types/notebook';

/**
 * LapBook — Multi-Book Root Application Shell.
 *
 * Composes:
 *  - Top warm parchment `Toolbar` (collapses cleanly in Fullscreen mode)
 *  - Auto-hiding minimal floating top bar (`FocusFloatingBar`) in Fullscreen
 *  - Stitched leather **`MY BOOKS`** spine sidebar (docks as left hover drawer in Fullscreen)
 *  - Hardware-accelerated 3D `PageFlipStage`:
 *      * Single writable parchment sheet in normal view
 *      * Realistic top-down open two-page hardcover spread in Fullscreen
 *  - Cross-book `SearchModal` (`Ctrl+F`), `SaveInfoPopover` (backups/exports/trash),
 *    optional Evening Candlelight amber overlay, and transient Undo toast.
 */
export default function App() {
  const nb = useNotebook();
  const singlePageRef = useRef<BookPageHandle | null>(null);
  const leftPageRef = useRef<BookPageHandle | null>(null);
  const rightPageRef = useRef<BookPageHandle | null>(null);
  const drawerCloseTimerRef = useRef<number | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [savePopoverOpen, setSavePopoverOpen] = useState(false);
  const [focusSidebarOpen, setFocusSidebarOpen] = useState(false);
  const [formatting, setFormatting] = useState<ActiveFormattingState>({
    bold: false,
    italic: false,
    underline: false,
  });

  useEffect(() => {
    if (!nb.isFullscreen) setFocusSidebarOpen(false);
  }, [nb.isFullscreen]);

  useEffect(() => {
    return () => {
      if (drawerCloseTimerRef.current !== null) {
        window.clearTimeout(drawerCloseTimerRef.current);
      }
    };
  }, []);

  /** Returns the handle for whichever page currently holds editing focus. */
  const getFocusedPageHandle = useCallback((): BookPageHandle | null => {
    if (!nb.isFullscreen) return singlePageRef.current;
    return nb.activeSide === 'right' ? rightPageRef.current : leftPageRef.current;
  }, [nb.activeSide, nb.isFullscreen]);

  const openFocusSidebar = useCallback(() => {
    if (drawerCloseTimerRef.current !== null) {
      window.clearTimeout(drawerCloseTimerRef.current);
      drawerCloseTimerRef.current = null;
    }
    setFocusSidebarOpen(true);
  }, []);

  const scheduleCloseFocusSidebar = useCallback(() => {
    if (drawerCloseTimerRef.current !== null) {
      window.clearTimeout(drawerCloseTimerRef.current);
    }
    drawerCloseTimerRef.current = window.setTimeout(() => {
      setFocusSidebarOpen(false);
      drawerCloseTimerRef.current = null;
    }, 180);
  }, []);

  /** Selects a fountain-pen ink color strictly for selection or future typed text. */
  const handleSelectInk = useCallback(
    (inkId: InkId) => {
      soundEffects.playInkSelect();
      nb.updateFocusedPage({ inkColor: inkId }, false);
      getFocusedPageHandle()?.applyTextStyle({ inkId });
    },
    [getFocusedPageHandle, nb]
  );

  /** Selects a handwriting font strictly for selection or future typed text (no global leak). */
  const handleSelectFont = useCallback(
    (fontId: FontId) => {
      nb.updateFocusedPage({ font: fontId }, false);
      getFocusedPageHandle()?.applyTextStyle({ fontId });
    },
    [getFocusedPageHandle, nb]
  );

  /** Steps handwriting size strictly for selection or future typed text (no global leak). */
  const handleStepFontSize = useCallback(
    (delta: number) => {
      if (!nb.focusedPage) return;
      const next = Math.max(
        FONT_SIZE_MIN,
        Math.min(FONT_SIZE_MAX, nb.focusedPage.fontSize + delta * (FONT_SIZE_STEP / 2))
      );
      if (next !== nb.focusedPage.fontSize) {
        nb.updateFocusedPage({ fontSize: next }, false);
        getFocusedPageHandle()?.applyTextStyle({ fontSize: next });
      }
    },
    [getFocusedPageHandle, nb]
  );

  const handleFormat = useCallback(
    (cmd: 'bold' | 'italic' | 'underline') => {
      const handle = getFocusedPageHandle();
      handle?.applyFormat(cmd);
      if (handle) setFormatting(handle.readFormattingState());
    },
    [getFocusedPageHandle]
  );

  /**
   * Global keyboard shortcuts:
   *  - F11:                        Toggle Fullscreen Two-Page Hardcover Spread
   *  - Esc:                        Close Search -> Popover -> Books Drawer -> Exit Fullscreen
   *  - Ctrl+F:                     Cross-book live search
   *  - Ctrl+B / I / U:             Bold / Italic / Underline inside body
   *  - Alt+1 / Alt+2 / Alt+3:      Switch Black / Blue / Red ink
   *  - Ctrl+ArrowLeft / Right:     ALWAYS turn pages/spreads (auto-creates past end!)
   *  - Ctrl+PageUp / PageDown:     ALWAYS turn pages/spreads
   *  - Alt+ArrowLeft / Right:      ALWAYS turn pages/spreads
   *  - ArrowLeft/Right, PgUp/PgDn: Turn pages/spreads when NOT inside an input/editor
   *                                (inside editor, plain arrows move cursor normally).
   */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() ?? '';
      const isEditable =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (e.key === 'F11') {
        e.preventDefault();
        void nb.toggleFullscreen();
        return;
      }

      if (e.key === 'Escape') {
        if (searchOpen) {
          setSearchOpen(false);
          return;
        }
        if (savePopoverOpen) {
          setSavePopoverOpen(false);
          return;
        }
        if (nb.isFullscreen && focusSidebarOpen) {
          setFocusSidebarOpen(false);
          return;
        }
        if (nb.isFullscreen) {
          void nb.toggleFullscreen(false);
        }
        return;
      }

      if (searchOpen) return;

      if (e.altKey && !mod) {
        if (e.key === '1') {
          e.preventDefault();
          handleSelectInk('black');
          return;
        }
        if (e.key === '2') {
          e.preventDefault();
          handleSelectInk('blue');
          return;
        }
        if (e.key === '3') {
          e.preventDefault();
          handleSelectInk('red');
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          nb.goBack();
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          nb.goNext();
          return;
        }
      }

      if (mod && key === 'f') {
        e.preventDefault();
        setSavePopoverOpen(false);
        setSearchOpen(true);
        return;
      }

      if (mod && (key === 'b' || key === 'i' || key === 'u') && target?.isContentEditable) {
        e.preventDefault();
        handleFormat(key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline');
        return;
      }

      // Turning past the final page/spread via Ctrl+ArrowRight auto-creates fresh pages.
      if (mod && !e.shiftKey && !e.altKey) {
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          nb.goBack();
          return;
        }
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          nb.goNext();
          return;
        }
      }

      if (!mod && !e.altKey && !e.shiftKey && !isEditable) {
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          nb.goBack();
          return;
        }
        if (e.key === 'ArrowRight' || e.key === 'PageDown') {
          e.preventDefault();
          nb.goNext();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusSidebarOpen, handleFormat, handleSelectInk, nb, savePopoverOpen, searchOpen]);

  if (nb.loading || !nb.activeBook || !nb.activeSinglePage || !nb.focusedPage) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#2a1c13] text-[#d4b88c]">
        <div className="text-center space-y-2">
          <div
            className="text-2xl font-bold tracking-widest"
            style={{ fontFamily: 'var(--serif-ui)' }}
          >
            LAPBOOK
          </div>
          <p className="text-xs opacity-75 m-0">Opening your bookshelf…</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`w-full h-full ${nb.settings.candlelightMode ? 'candlelight-active' : ''} ${
        nb.isFullscreen ? 'focus-mode' : ''
      }`}
    >
      <div className="lapbook-shell">
        {!nb.isFullscreen && (
          <Toolbar
            activePage={nb.focusedPage}
            pageIndex={nb.currentPageIndex}
            totalPages={nb.activeBook.pages.length}
            sidebarCollapsed={nb.settings.sidebarCollapsed}
            candlelightMode={nb.settings.candlelightMode}
            soundMuted={nb.settings.soundMuted}
            isFullscreen={nb.isFullscreen}
            saveStatus={nb.saveStatus}
            lastSavedText={nb.lastSavedText}
            formatting={formatting}
            canUndo={nb.canUndo}
            canRedo={nb.canRedo}
            savePopoverOpen={savePopoverOpen}
            onToggleSidebar={() =>
              nb.updateSettings({ sidebarCollapsed: !nb.settings.sidebarCollapsed })
            }
            onSelectInk={handleSelectInk}
            onSelectFont={handleSelectFont}
            onStepFontSize={handleStepFontSize}
            onFormat={handleFormat}
            onUndo={() => void nb.undoFocusedPage()}
            onRedo={() => void nb.redoFocusedPage()}
            onBack={nb.goBack}
            onNext={nb.goNext}
            onToggleBookmark={() => void nb.toggleBookmark()}
            onOpenSearch={() => {
              setSavePopoverOpen(false);
              setSearchOpen(true);
            }}
            onToggleSound={() =>
              nb.updateSettings({ soundMuted: !nb.settings.soundMuted })
            }
            onToggleCandlelight={() =>
              nb.updateSettings({ candlelightMode: !nb.settings.candlelightMode })
            }
            onToggleFullscreen={() => void nb.toggleFullscreen()}
            onToggleSavePopover={() => {
              setSavePopoverOpen((prev) => {
                const next = !prev;
                if (next) void nb.refreshStoragePanels();
                return next;
              });
            }}
          />
        )}

        {/* Minimal auto-hiding top hover pill bar in Fullscreen Two-Page Spread mode */}
        {nb.isFullscreen && (
          <FocusFloatingBar
            bookTitle={nb.activeBook.title}
            focusedPage={nb.focusedPage}
            leftPageNumber={nb.leftPageIndex + 1}
            rightPageNumber={nb.rightPageIndex + 1}
            totalPages={nb.activeBook.pages.length}
            canGoBack={nb.currentSpreadIndex > 0}
            onSelectInk={handleSelectInk}
            onBack={nb.goBack}
            onNext={nb.goNext}
            onExitFocus={() => void nb.toggleFullscreen(false)}
          />
        )}

        {/* Left-edge hover zone & MY BOOKS overlay drawer in Fullscreen mode */}
        {nb.isFullscreen && (
          <div
            className="focus-left-edge-zone"
            onMouseEnter={openFocusSidebar}
            onMouseLeave={scheduleCloseFocusSidebar}
          >
            {!focusSidebarOpen && (
              <button
                type="button"
                onClick={openFocusSidebar}
                className="focus-left-edge-tab"
                title="Hover or click to switch books without leaving fullscreen"
                aria-label="Open MY BOOKS drawer"
              >
                <span className="focus-left-edge-label">MY BOOKS</span>
                <ChevronRightIcon size={12} />
              </button>
            )}

            <LeatherSidebar
              books={nb.books}
              activeBookId={nb.activeBook.id}
              collapsed={false}
              overlayMode
              overlayOpen={focusSidebarOpen}
              onSelectBook={(id) => {
                void nb.selectBook(id);
                setFocusSidebarOpen(false);
              }}
              onCreateBook={(title) => {
                void nb.createBook(title);
                setFocusSidebarOpen(false);
              }}
              onRenameBook={(id, title) => void nb.renameBook(id, title)}
              onDeleteBook={(id) => void nb.deleteBook(id)}
              onToggleCollapse={() => setFocusSidebarOpen(false)}
            />
          </div>
        )}

        <div className="book-workspace">
          {!nb.isFullscreen && (
            <LeatherSidebar
              books={nb.books}
              activeBookId={nb.activeBook.id}
              collapsed={nb.settings.sidebarCollapsed}
              onSelectBook={(id) => void nb.selectBook(id)}
              onCreateBook={(title) => void nb.createBook(title)}
              onRenameBook={(id, title) => void nb.renameBook(id, title)}
              onDeleteBook={(id) => void nb.deleteBook(id)}
              onToggleCollapse={() => nb.updateSettings({ sidebarCollapsed: true })}
            />
          )}

          {!nb.isFullscreen && nb.settings.sidebarCollapsed && (
            <button
              type="button"
              onClick={() => nb.updateSettings({ sidebarCollapsed: false })}
              className="fixed left-0 top-1/2 -translate-y-1/2 z-30 flex items-center justify-center w-6 h-16 rounded-r-lg border border-l-0 border-[#d4b88c]/45 bg-[#3e291b] text-[#d4b88c] hover:w-7 hover:bg-[#4a3222] shadow-lg transition-all cursor-pointer"
              title="Open MY BOOKS sidebar"
              aria-label="Expand books sidebar"
            >
              <ChevronRightIcon size={14} />
            </button>
          )}

          <PageFlipStage
            singlePage={nb.activeSinglePage}
            singlePageIndex={nb.currentPageIndex}
            leftSpreadPage={nb.leftSpreadPage}
            rightSpreadPage={nb.rightSpreadPage}
            leftPageIndex={nb.leftPageIndex}
            rightPageIndex={nb.rightPageIndex}
            totalPages={nb.activeBook.pages.length}
            isFullscreen={nb.isFullscreen}
            flipTransition={nb.flipTransition}
            singlePageRef={singlePageRef}
            leftPageRef={leftPageRef}
            rightPageRef={rightPageRef}
            onFocusSide={nb.setActiveSide}
            onUpdatePage={nb.updatePageById}
            onToggleBookmark={(pageId) => void nb.toggleBookmark(pageId)}
            onFormattingChange={setFormatting}
            onUndo={nb.undoFocusedPage}
            onRedo={nb.redoFocusedPage}
            onBack={nb.goBack}
            onNext={nb.goNext}
          />
        </div>
      </div>

      <div className="candlelight-overlay" aria-hidden="true" />

      <SearchModal
        open={searchOpen}
        books={nb.books}
        activeBookId={nb.activeBook.id}
        activePageId={nb.focusedPage.id}
        onClose={() => setSearchOpen(false)}
        onJumpToBookPage={(bookId, pageIdx) => void nb.jumpToBookPage(bookId, pageIdx)}
      />

      <SaveInfoPopover
        open={savePopoverOpen}
        activeBook={nb.activeBook}
        activePage={nb.focusedPage}
        books={nb.books}
        trash={nb.trash}
        backups={nb.backups}
        storageInfo={nb.storageInfo}
        onClose={() => setSavePopoverOpen(false)}
        onCreateBackup={nb.createManualBackup}
        onRestoreBackup={nb.restoreBackupSnapshot}
        onRestoreTrash={(book) => nb.restoreTrashedBook(book, true)}
        onDeleteTrashPermanently={nb.permanentlyDeleteTrash}
        onEmptyTrash={nb.emptyTrash}
        onNotify={(msg) => nb.showToast(msg)}
      />

      {nb.toast && (
        <div
          key={nb.toast.id}
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-6 z-85 flex items-center gap-3 px-4 py-2.5 rounded-lg border border-[#d4b88c]/45 bg-[#3b271a] text-[#f5ead6] shadow-2xl text-[13px]"
        >
          <span>{nb.toast.message}</span>
          {nb.toast.actionLabel && nb.toast.onAction && (
            <button
              type="button"
              onClick={() => {
                nb.toast?.onAction?.();
                nb.dismissToast();
              }}
              className="px-2.5 py-0.5 rounded bg-[#d4b88c] text-[#2c1d13] font-semibold text-[12px] hover:bg-[#e5cba2] cursor-pointer border-0"
            >
              {nb.toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
