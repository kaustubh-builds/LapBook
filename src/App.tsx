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
 * LapBook — Root Application Shell.
 *
 * Composes:
 *  - Top warm parchment `Toolbar` (collapses cleanly in Fullscreen Focus Mode)
 *  - Minimal top hover pill bar (`FocusFloatingBar`) in Fullscreen Focus Mode
 *  - Stitched saddle-brown `LeatherSidebar` (docks as left hover drawer in fullscreen)
 *  - Hardware-accelerated 3D `PageFlipStage` framed as an open book spread in fullscreen
 *  - Live `SearchModal` (`Ctrl+F`), `SaveInfoPopover` (backups/exports/trash),
 *    optional Evening Candlelight amber overlay, and transient Undo toast.
 */
export default function App() {
  const nb = useNotebook();
  const pageRef = useRef<BookPageHandle | null>(null);
  const drawerCloseTimerRef = useRef<number | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [savePopoverOpen, setSavePopoverOpen] = useState(false);
  /** Controls the left-edge `MY PAGES` overlay drawer inside Fullscreen Focus Mode. */
  const [focusSidebarOpen, setFocusSidebarOpen] = useState(false);
  const [formatting, setFormatting] = useState<ActiveFormattingState>({
    bold: false,
    italic: false,
    underline: false,
  });

  // Always start fullscreen with the leather drawer tucked away cleanly.
  useEffect(() => {
    if (!nb.isFullscreen) {
      setFocusSidebarOpen(false);
    }
  }, [nb.isFullscreen]);

  useEffect(() => {
    return () => {
      if (drawerCloseTimerRef.current !== null) {
        window.clearTimeout(drawerCloseTimerRef.current);
      }
    };
  }, []);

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
    // Brief grace delay prevents accidental tucking as the pointer crosses the border.
    drawerCloseTimerRef.current = window.setTimeout(() => {
      setFocusSidebarOpen(false);
      drawerCloseTimerRef.current = null;
    }, 180);
  }, []);

  /** Selects a fountain-pen ink color, recoloring selection or arming next typed text. */
  const handleSelectInk = useCallback(
    (inkId: InkId) => {
      soundEffects.playInkSelect();
      nb.updateActivePage({ inkColor: inkId }, false);
      pageRef.current?.applyInkColor(inkId);
    },
    [nb]
  );

  const handleSelectFont = useCallback(
    (fontId: FontId) => {
      nb.updateActivePage({ font: fontId }, true);
    },
    [nb]
  );

  const handleStepFontSize = useCallback(
    (delta: number) => {
      if (!nb.activePage) return;
      const next = Math.max(
        FONT_SIZE_MIN,
        Math.min(FONT_SIZE_MAX, nb.activePage.fontSize + delta * (FONT_SIZE_STEP / 2))
      );
      if (next !== nb.activePage.fontSize) {
        nb.updateActivePage({ fontSize: next }, true);
      }
    },
    [nb]
  );

  const handleFormat = useCallback((cmd: 'bold' | 'italic' | 'underline') => {
    pageRef.current?.applyFormat(cmd);
    if (pageRef.current) {
      setFormatting(pageRef.current.readFormattingState());
    }
  }, []);

  /**
   * Global keyboard shortcut listener:
   *  - F11:                        Toggle Fullscreen Focus Mode
   *  - Esc:                        Close Search -> Popover -> Focus Drawer -> Exit Fullscreen
   *  - Ctrl+N:                     Create a new blank page (with 3D flip)
   *  - Ctrl+F:                     Open quick live search
   *  - Ctrl+B / Ctrl+I / Ctrl+U:   Bold / Italic / Underline inside body
   *  - Alt+1 / Alt+2 / Alt+3:      Switch Black / Blue / Red fountain ink
   *  - Ctrl+ArrowLeft / Right:     ALWAYS turn pages (even while writing in heading/body)
   *  - Ctrl+PageUp / PageDown:     ALWAYS turn pages
   *  - Alt+ArrowLeft / Right:      ALWAYS turn pages
   *  - ArrowLeft/Right, PgUp/PgDn: Turn pages when NOT focused inside editor/heading/search;
   *                                inside inputs, ArrowLeft/Right keep moving text caret normally.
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

      // Leave keyboard arrows to the Search modal when it owns focus.
      if (searchOpen) return;

      // Instant ink switching with Alt+1 (Black), Alt+2 (Blue), Alt+3 (Red)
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

      if (mod && key === 'n') {
        e.preventDefault();
        void nb.createNewPage();
        return;
      }

      if (mod && key === 'f') {
        e.preventDefault();
        setSavePopoverOpen(false);
        setSearchOpen(true);
        return;
      }

      // Formatting shortcuts work smoothly inside the notebook page body.
      if (mod && (key === 'b' || key === 'i' || key === 'u') && target?.isContentEditable) {
        e.preventDefault();
        handleFormat(key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline');
        return;
      }

      // Page-turn navigation:
      // 1) Ctrl+ArrowLeft / Ctrl+ArrowRight and Ctrl+PageUp / Ctrl+PageDown
      //    ALWAYS flip pages with the 3D animation (even while writing).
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

      // 2) Plain ArrowLeft / ArrowRight / PageUp / PageDown flip pages when focus
      //    is outside text inputs so cursor movement while editing stays natural.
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

  // Brief warm parchment splash while storage initializes.
  if (nb.loading || !nb.activePage) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#2a1c13] text-[#d4b88c]">
        <div className="text-center space-y-2">
          <div
            className="text-2xl font-bold tracking-widest"
            style={{ fontFamily: 'var(--serif-ui)' }}
          >
            LAPBOOK
          </div>
          <p className="text-xs opacity-75 m-0">Opening your notebook…</p>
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
        {/* Top parchment toolbar collapses out of view during Fullscreen Focus Mode */}
        {!nb.isFullscreen && (
          <Toolbar
            activePage={nb.activePage}
            pageIndex={Math.max(0, nb.activeIndex)}
            totalPages={nb.pages.length}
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
            onUndo={() => void nb.undoActivePage()}
            onRedo={() => void nb.redoActivePage()}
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

        {/* Minimal auto-hiding top hover pill bar in Fullscreen Focus Mode */}
        {nb.isFullscreen && (
          <FocusFloatingBar
            activePage={nb.activePage}
            pageIndex={Math.max(0, nb.activeIndex)}
            totalPages={nb.pages.length}
            onSelectInk={handleSelectInk}
            onBack={nb.goBack}
            onNext={nb.goNext}
            onExitFocus={() => void nb.toggleFullscreen(false)}
          />
        )}

        {/* Left-edge hover zone & MY PAGES grip tab during Fullscreen Focus Mode */}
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
                title="Hover or click to open MY PAGES without leaving fullscreen"
                aria-label="Open saved pages drawer"
              >
                <span className="focus-left-edge-label">MY PAGES</span>
                <ChevronRightIcon size={12} />
              </button>
            )}

            <LeatherSidebar
              pages={nb.pages}
              activePageId={nb.activePage.id}
              collapsed={false}
              overlayMode
              overlayOpen={focusSidebarOpen}
              onSelectPage={(id) => {
                nb.navigateToPage(id);
                setFocusSidebarOpen(false);
              }}
              onNewPage={() => {
                void nb.createNewPage();
                setFocusSidebarOpen(false);
              }}
              onToggleBookmark={(id) => void nb.toggleBookmark(id)}
              onDeletePage={(id) => void nb.deletePage(id)}
              onToggleCollapse={() => setFocusSidebarOpen(false)}
            />
          </div>
        )}

        {/* Main open-book workspace: stitched leather spine + aged parchment stage */}
        <div className="book-workspace">
          {!nb.isFullscreen && (
            <LeatherSidebar
              pages={nb.pages}
              activePageId={nb.activePage.id}
              collapsed={nb.settings.sidebarCollapsed}
              onSelectPage={(id) => nb.navigateToPage(id)}
              onNewPage={() => void nb.createNewPage()}
              onToggleBookmark={(id) => void nb.toggleBookmark(id)}
              onDeletePage={(id) => void nb.deletePage(id)}
              onToggleCollapse={() => nb.updateSettings({ sidebarCollapsed: true })}
            />
          )}

          {/* Subtle leather pull-tab appears when normal sidebar is tucked away */}
          {!nb.isFullscreen && nb.settings.sidebarCollapsed && (
            <button
              type="button"
              onClick={() => nb.updateSettings({ sidebarCollapsed: false })}
              className="fixed left-0 top-1/2 -translate-y-1/2 z-30 flex items-center justify-center w-6 h-16 rounded-r-lg border border-l-0 border-[#d4b88c]/45 bg-[#3e291b] text-[#d4b88c] hover:w-7 hover:bg-[#4a3222] shadow-lg transition-all cursor-pointer"
              title="Open stitched leather sidebar"
              aria-label="Expand pages sidebar"
            >
              <ChevronRightIcon size={14} />
            </button>
          )}

          {/* 3D CSS Page-Flip Stage (framed as a complete hardcover spread in fullscreen) */}
          <PageFlipStage
            ref={pageRef}
            activePage={nb.activePage}
            pageIndex={Math.max(0, nb.activeIndex)}
            totalPages={nb.pages.length}
            isFullscreen={nb.isFullscreen}
            flipTransition={nb.flipTransition}
            onUpdate={nb.updateActivePage}
            onToggleBookmark={() => void nb.toggleBookmark()}
            onFormattingChange={setFormatting}
            onUndo={nb.undoActivePage}
            onRedo={nb.redoActivePage}
            onBack={nb.goBack}
            onNext={nb.goNext}
          />
        </div>
      </div>

      {/* Evening "Candlelight" amber warmth filter layer */}
      <div className="candlelight-overlay" aria-hidden="true" />

      {/* Live search modal (Ctrl+F) */}
      <SearchModal
        open={searchOpen}
        pages={nb.pages}
        activePageId={nb.activePage.id}
        onClose={() => setSearchOpen(false)}
        onJumpToPage={(id) => nb.navigateToPage(id)}
      />

      {/* Safe Local Auto-Save popover: folder path, backups, exports, trash bin */}
      <SaveInfoPopover
        open={savePopoverOpen}
        activePage={nb.activePage}
        pages={nb.pages}
        trash={nb.trash}
        backups={nb.backups}
        storageInfo={nb.storageInfo}
        onClose={() => setSavePopoverOpen(false)}
        onCreateBackup={nb.createManualBackup}
        onRestoreBackup={nb.restoreBackupSnapshot}
        onRestoreTrash={(page) => nb.restoreTrashedPage(page, true)}
        onDeleteTrashPermanently={nb.permanentlyDeleteTrash}
        onEmptyTrash={nb.emptyTrash}
        onNotify={(msg) => nb.showToast(msg)}
      />

      {/* Subtle transient toast with optional one-click Undo action */}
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
