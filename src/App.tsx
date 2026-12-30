import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookPageHandle } from './components/BookPage';
import { FocusFloatingBar } from './components/FocusFloatingBar';
import { ChevronRightIcon } from './components/Icons';
import { LeatherSidebar } from './components/LeatherSidebar';
import { PageFlipStage } from './components/PageFlipStage';
import { SaveInfoPopover } from './components/SaveInfoPopover';
import { SearchModal } from './components/SearchModal';
import { Toolbar } from './components/Toolbar';
import { APP_CONFIG, clampFontSize } from './config/appConfig';
import { useNotebook } from './hooks/useNotebook';
import { soundEffects } from './services/soundEffects';
import type { ActiveFormattingState, FontId, InkId } from './types/notebook';
import { resolveGlobalShortcut } from './utils/keyboard';

/**
 * Root Application Shell.
 *
 * Composes the warm parchment `Toolbar`, auto-hiding `FocusFloatingBar`,
 * stitched leather sidebar, scaled 3D `PageFlipStage`, cross-book
 * `SearchModal`, `SaveInfoPopover`, Candlelight overlay, and Undo/Recovery toast.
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

  const effectiveFocusSidebarOpen = nb.isFullscreen && focusSidebarOpen;

  useEffect(() => {
    return () => {
      if (drawerCloseTimerRef.current !== null) {
        window.clearTimeout(drawerCloseTimerRef.current);
      }
    };
  }, []);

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

  const handleSelectInk = useCallback(
    (inkId: InkId) => {
      soundEffects.playInkSelect();
      nb.updateFocusedPage({ inkColor: inkId }, false);
      getFocusedPageHandle()?.applyTextStyle({ inkId });
    },
    [getFocusedPageHandle, nb]
  );

  const handleSelectFont = useCallback(
    (fontId: FontId) => {
      nb.updateFocusedPage({ font: fontId }, false);
      getFocusedPageHandle()?.applyTextStyle({ fontId });
    },
    [getFocusedPageHandle, nb]
  );

  const handleStepFontSize = useCallback(
    (delta: number) => {
      if (!nb.focusedPage) return;
      const next = clampFontSize(nb.focusedPage.fontSize + delta);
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
   * Config-driven global keyboard dispatch:
   *  - Plain ArrowLeft/ArrowRight ignored in inputs, textareas, selects,
   *    contenteditable (including nested children), and during IME composition.
   *  - Ctrl+ArrowLeft/Right preserved for native word-jump inside editors.
   *  - Ctrl+PageUp/PageDown turn pages even while typing.
   *  - Held-key repeats and navigation during active flip animation ignored.
   */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolveGlobalShortcut(e, {
        searchOpen,
        isFlipping: nb.isFlipping,
        activeElement: document.activeElement,
      });

      if (!action) return;

      switch (action) {
        case 'toggle-fullscreen':
          e.preventDefault();
          void nb.toggleFullscreen();
          break;
        case 'escape':
          if (searchOpen) {
            setSearchOpen(false);
          } else if (savePopoverOpen) {
            setSavePopoverOpen(false);
          } else if (nb.isFullscreen && effectiveFocusSidebarOpen) {
            setFocusSidebarOpen(false);
          } else if (nb.isFullscreen) {
            setFocusSidebarOpen(false);
            void nb.toggleFullscreen(false);
          }
          break;
        case 'open-search':
          e.preventDefault();
          setSavePopoverOpen(false);
          setSearchOpen(true);
          break;
        case 'ink-1':
          e.preventDefault();
          handleSelectInk('black');
          break;
        case 'ink-2':
          e.preventDefault();
          handleSelectInk('blue');
          break;
        case 'ink-3':
          e.preventDefault();
          handleSelectInk('red');
          break;
        case 'format-bold':
          e.preventDefault();
          handleFormat('bold');
          break;
        case 'format-italic':
          e.preventDefault();
          handleFormat('italic');
          break;
        case 'format-underline':
          e.preventDefault();
          handleFormat('underline');
          break;
        case 'prev-page':
          e.preventDefault();
          nb.goBack();
          break;
        case 'next-page':
          e.preventDefault();
          nb.goNext();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [effectiveFocusSidebarOpen, handleFormat, handleSelectInk, nb, savePopoverOpen, searchOpen]);

  if (nb.loading || !nb.activeBook || !nb.activeSinglePage || !nb.focusedPage) {
    return (
      <div
        className="w-full h-full flex items-center justify-center text-[#d4b88c]"
        style={{ backgroundColor: APP_CONFIG.paperTheme.deskBg }}
      >
        <div className="text-center space-y-2">
          <div
            className="text-2xl font-bold tracking-widest uppercase"
            style={{ fontFamily: 'var(--serif-ui)' }}
          >
            {APP_CONFIG.identity.appName}
          </div>
          <p className="text-xs opacity-75 m-0">Opening your bookshelf…</p>
        </div>
      </div>
    );
  }

  // Reflect live inline marks at the caret in the toolbar without changing stored page defaults.
  const toolbarPageView = {
    ...nb.focusedPage,
    inkColor: formatting.inkColor ?? nb.focusedPage.inkColor,
    font: formatting.font ?? nb.focusedPage.font,
    fontSize: formatting.fontSize ?? nb.focusedPage.fontSize,
  };

  return (
    <div
      className={`w-full h-full ${nb.settings.candlelightMode ? 'candlelight-active' : ''} ${
        nb.isFullscreen ? 'focus-mode' : ''
      }`}
    >
      <div className="lapbook-shell">
        {!nb.isFullscreen && (
          <Toolbar
            activePage={toolbarPageView}
            pageIndex={nb.currentPageIndex}
            totalPages={nb.activeBook.pages.length}
            sidebarCollapsed={nb.settings.sidebarCollapsed}
            candlelightMode={nb.settings.candlelightMode}
            soundMuted={nb.settings.soundMuted}
            isFullscreen={nb.isFullscreen}
            saveStatus={nb.saveStatus}
            lastSavedText={nb.lastSavedText}
            saveErrorDetail={nb.saveErrorDetail}
            formatting={formatting}
            canUndo={nb.canUndo}
            canRedo={nb.canRedo}
            canGoNext={nb.canGoNext}
            savePopoverOpen={savePopoverOpen}
            onRetrySave={() => void nb.flushPendingSave()}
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

        {nb.isFullscreen && (
          <FocusFloatingBar
            bookTitle={nb.activeBook.title}
            focusedPage={toolbarPageView}
            leftPageNumber={nb.leftPageIndex + 1}
            rightPageNumber={nb.rightPageIndex + 1}
            totalPages={nb.activeBook.pages.length}
            canGoBack={nb.canGoBack}
            canGoNext={nb.canGoNext}
            onSelectInk={handleSelectInk}
            onBack={nb.goBack}
            onNext={nb.goNext}
            onExitFocus={() => void nb.toggleFullscreen(false)}
          />
        )}

        {nb.isFullscreen && (
          <div
            className="focus-left-edge-zone"
            onMouseEnter={openFocusSidebar}
            onMouseLeave={scheduleCloseFocusSidebar}
          >
            {!effectiveFocusSidebarOpen && (
              <button
                type="button"
                onClick={openFocusSidebar}
                className="focus-left-edge-tab"
                title="Hover or click to switch books without leaving fullscreen"
                aria-label={`Open ${APP_CONFIG.identity.sidebarHeading} drawer`}
              >
                <span className="focus-left-edge-label">{APP_CONFIG.identity.sidebarHeading}</span>
                <ChevronRightIcon size={12} />
              </button>
            )}

            <LeatherSidebar
              books={nb.books}
              activeBookId={nb.activeBook.id}
              collapsed={false}
              overlayMode
              overlayOpen={effectiveFocusSidebarOpen}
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
              title={`Open ${APP_CONFIG.identity.sidebarHeading} sidebar`}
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
            pendingFocus={nb.pendingFocus}
            canGoBack={nb.canGoBack}
            canGoNext={nb.canGoNext}
            singlePageRef={singlePageRef}
            leftPageRef={leftPageRef}
            rightPageRef={rightPageRef}
            onFocusSide={nb.setActiveSide}
            onFocusHandled={nb.clearPendingFocus}
            onUpdatePage={nb.updatePageById}
            onBodyChange={nb.updatePageBody}
            onOverflowCheck={nb.handlePageOverflow}
            onBackspaceAtStart={nb.handleBackspaceAtStart}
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
