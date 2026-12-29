import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AUTO_SAVE_DEBOUNCE_MS,
  DEFAULT_FONT_ID,
  DEFAULT_FONT_SIZE,
  DEFAULT_INK_ID,
  DEFAULT_SETTINGS,
  PAGE_FLIP_DURATION_MS,
  createBlankPage,
  createStarterPages,
  toLocalDateKey,
} from '../constants/notebookConfig';
import { soundEffects } from '../services/soundEffects';
import { isTauriRuntime, storageService } from '../services/storageService';
import type {
  BackupSnapshot,
  FlipDirection,
  FontId,
  InkId,
  NotebookPage,
  NotebookSettings,
  PageHistoryEntry,
  SaveStatus,
  StorageInfo,
} from '../types/notebook';

/**
 * Represents an in-flight 3D page-turn animation rendered by `PageFlipStage`.
 */
export interface FlipTransition {
  /** Monotonic counter so React restarts CSS animations cleanly on rapid flips. */
  token: number;
  direction: FlipDirection;
  /** Stationary snapshot of the page peeling away (forward) or arriving (backward). */
  leafPage: NotebookPage;
}

/** Temporary notification toast (e.g. one-click Undo after deleting a page). */
export interface NotebookToast {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

const MAX_UNDO_DEPTH = 50;

function extractHistoryEntry(page: NotebookPage): PageHistoryEntry {
  return {
    heading: page.heading,
    bodyHtmlOrBlocks: page.bodyHtmlOrBlocks,
    font: page.font,
    fontSize: page.fontSize,
    inkColor: page.inkColor,
  };
}

/**
 * Central state controller for LapBook.
 *
 * Encapsulates:
 *  - Initial load + starter-page seeding + daily rolling backup trigger
 *  - Debounced atomic auto-save (`500ms` after typing stops)
 *  - Smooth 3D page-flip orchestration (`560ms`)
 *  - Per-page Undo / Redo snapshot stacks
 *  - Safe Trash Bin move / restore / permanent removal
 *  - Fullscreen Focus Mode using Tauri's native window API (with browser fallback)
 *  - Storage health summary & toast feedback
 */
export function useNotebook() {
  const [loading, setLoading] = useState(true);
  const [pages, setPages] = useState<NotebookPage[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [settings, setSettings] = useState<NotebookSettings>(DEFAULT_SETTINGS);
  const [trash, setTrash] = useState<NotebookPage[]>([]);
  const [backups, setBackups] = useState<BackupSnapshot[]>([]);
  const [storageInfo, setStorageInfo] = useState<StorageInfo>({
    mode: isTauriRuntime() ? 'tauri-fs' : 'indexeddb',
    locationLabel: isTauriRuntime() ? 'Documents/OldBookNotes/' : 'Browser IndexedDB',
    pageCount: 0,
    backupCount: 0,
    trashCount: 0,
  });
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [lastSavedText, setLastSavedText] = useState<string>('Safe Local Auto-Save');
  const [flipTransition, setFlipTransition] = useState<FlipTransition | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const isFullscreenRef = useRef(false);
  /** Tracks whether the browser natively entered Fullscreen API so `fullscreenchange` only exits when real. */
  const browserEnteredFsRef = useRef(false);
  const [toast, setToast] = useState<NotebookToast | null>(null);

  /** Latest refs prevent stale closures inside debounced timers and shortcuts. */
  const pagesRef = useRef<NotebookPage[]>([]);
  const activePageIdRef = useRef<string | null>(null);
  const settingsRef = useRef<NotebookSettings>(DEFAULT_SETTINGS);
  const saveTimerRef = useRef<number | null>(null);
  const flipTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flipTokenRef = useRef(0);
  const pendingPageToSaveRef = useRef<NotebookPage | null>(null);

  /** Undo / Redo stacks keyed by `page.id`. */
  const undoStacksRef = useRef<Map<string, PageHistoryEntry[]>>(new Map());
  const redoStacksRef = useRef<Map<string, PageHistoryEntry[]>>(new Map());
  const [historyVersion, setHistoryVersion] = useState(0);

  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);
  useEffect(() => {
    activePageIdRef.current = activePageId;
  }, [activePageId]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    isFullscreenRef.current = isFullscreen;
  }, [isFullscreen]);

  const showToast = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: Date.now(), message, actionLabel, onAction });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, 4600);
    },
    []
  );

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  /** Refreshes backup, trash, and storage summary counts for the popover. */
  const refreshStoragePanels = useCallback(async (currentPageCount?: number) => {
    const [loadedTrash, loadedBackups] = await Promise.all([
      storageService.loadTrash(),
      storageService.loadBackups(),
    ]);
    setTrash(loadedTrash);
    setBackups(loadedBackups);
    const info = await storageService.getStorageInfo(
      currentPageCount ?? pagesRef.current.length
    );

    // Ask the Rust backend for the exact OS path when running inside Tauri.
    if (isTauriRuntime()) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const resolvedPath = await invoke<string>('get_notes_directory');
        info.locationLabel = resolvedPath;
      } catch {
        // Keep the friendly default label if the command is unavailable.
      }
    }

    setStorageInfo(info);
  }, []);

  /** Immediately flushes any debounced page edit sitting in memory. */
  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const pending = pendingPageToSaveRef.current;
    if (!pending) return;
    pendingPageToSaveRef.current = null;

    setSaveStatus('saving');
    setLastSavedText('Saving…');
    try {
      await storageService.savePage(pending);
      setSaveStatus('saved');
      setLastSavedText('Saved locally just now');
    } catch (err) {
      console.error('[LapBook] Failed to save page:', err);
      setSaveStatus('error');
      setLastSavedText('Save issue — retry');
    }
  }, []);

  /** Schedules an atomic save 500ms after the user stops typing. */
  const scheduleSave = useCallback(
    (page: NotebookPage) => {
      pendingPageToSaveRef.current = page;
      setSaveStatus('saving');
      setLastSavedText('Saving…');

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }

      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave();
      }, AUTO_SAVE_DEBOUNCE_MS);
    },
    [flushPendingSave]
  );

  /** Persists UI preferences safely without blocking typing. */
  const updateSettings = useCallback((patch: Partial<NotebookSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (patch.soundMuted !== undefined) {
        soundEffects.setMuted(patch.soundMuted);
      }
      void storageService.saveMeta(next, true).catch((err) => {
        console.warn('[LapBook] Failed to persist settings:', err);
      });
      return next;
    });
  }, []);

  /** Initial boot: read pages/settings, seed first-run notebook, run daily backup. */
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      try {
        await storageService.init();
        const meta = await storageService.loadMeta();
        let loadedPages = await storageService.loadPages();

        // Seed welcoming heirloom pages ONLY on the very first run.
        if (!meta.initialized && loadedPages.length === 0) {
          loadedPages = createStarterPages();
          await storageService.saveAllPages(loadedPages);
          await storageService.saveMeta(
            { ...meta.settings, activePageId: loadedPages[0].id },
            true
          );
        } else if (loadedPages.length === 0) {
          // Guarantee the open book always displays at least one writable sheet.
          const blank = createBlankPage(1);
          loadedPages = [blank];
          await storageService.savePage(blank);
        }

        const todayKey = toLocalDateKey();
        let nextSettings = meta.settings;
        soundEffects.setMuted(nextSettings.soundMuted);

        // Automatic daily rolling backup snapshot.
        if (nextSettings.lastBackupDate !== todayKey && loadedPages.length > 0) {
          try {
            await storageService.createBackup(loadedPages, false);
            nextSettings = { ...nextSettings, lastBackupDate: todayKey };
            await storageService.saveMeta(nextSettings, true);
          } catch (err) {
            console.warn('[LapBook] Automatic daily backup skipped:', err);
          }
        }

        const preferredId = nextSettings.activePageId;
        const resolvedActiveId =
          loadedPages.some((p) => p.id === preferredId)
            ? preferredId
            : loadedPages[0].id;

        if (cancelled) return;
        setPages(loadedPages);
        setActivePageId(resolvedActiveId);
        setSettings(nextSettings);
        pagesRef.current = loadedPages;
        activePageIdRef.current = resolvedActiveId;
        settingsRef.current = nextSettings;
        await refreshStoragePanels(loadedPages.length);
      } catch (err) {
        console.error('[LapBook] Startup error:', err);
        const fallback = createStarterPages();
        if (!cancelled) {
          setPages(fallback);
          setActivePageId(fallback[0].id);
          setSaveStatus('error');
          setLastSavedText('Storage read warning');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [refreshStoragePanels]);

  /** Flush any pending save before closing the window or refreshing. */
  useEffect(() => {
    const onBeforeUnload = () => {
      if (pendingPageToSaveRef.current) {
        void storageService.savePage(pendingPageToSaveRef.current);
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (flipTimerRef.current !== null) window.clearTimeout(flipTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  /** Keep fullscreen UI state synchronized when the user exits native browser fullscreen via Esc. */
  useEffect(() => {
    const handleBrowserFullscreen = () => {
      if (isTauriRuntime()) return;
      if (document.fullscreenElement) {
        browserEnteredFsRef.current = true;
        isFullscreenRef.current = true;
        setIsFullscreen(true);
      } else if (browserEnteredFsRef.current) {
        // Only exit focus mode if the browser genuinely entered native fullscreen earlier.
        browserEnteredFsRef.current = false;
        isFullscreenRef.current = false;
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleBrowserFullscreen);
    return () => document.removeEventListener('fullscreenchange', handleBrowserFullscreen);
  }, []);

  /**
   * Toggles Fullscreen "Whole Book" Focus Mode.
   * Updates in-app spread state *immediately* so focus mode works reliably in
   * Tauri desktop, standard browsers, and sandboxed/embedded WebViews alike,
   * while requesting OS/browser fullscreen cleanly alongside it.
   */
  const toggleFullscreen = useCallback(async (forceState?: boolean) => {
    const next = forceState ?? !isFullscreenRef.current;
    isFullscreenRef.current = next;
    setIsFullscreen(next);

    if (isTauriRuntime()) {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        await win.setFullscreen(next);
      } catch (err) {
        console.warn('[LapBook] Tauri fullscreen failed; keeping in-app focus mode:', err);
      }
      return;
    }

    // Best-effort browser Fullscreen API — never blocks or reverts the in-app Whole Book view.
    try {
      const hasNativeFs = Boolean(document.fullscreenElement);
      if (next && !hasNativeFs && document.documentElement.requestFullscreen) {
        void document.documentElement.requestFullscreen().catch(() => {
          browserEnteredFsRef.current = false;
        });
      } else if (!next && hasNativeFs && document.exitFullscreen) {
        browserEnteredFsRef.current = false;
        void document.exitFullscreen().catch(() => {
          // Ignore exit rejection gracefully.
        });
      }
    } catch {
      browserEnteredFsRef.current = false;
    }
  }, []);

  const activeIndex = useMemo(
    () => pages.findIndex((p) => p.id === activePageId),
    [pages, activePageId]
  );

  const activePage = activeIndex >= 0 ? pages[activeIndex] : pages[0] ?? null;

  /**
   * Transitions to another page with a realistic 3D CSS page-turn leaf.
   * Flushes any unsaved edits first so zero characters are lost mid-flip.
   */
  const navigateToPage = useCallback(
    (targetId: string, explicitDirection?: FlipDirection) => {
      const list = pagesRef.current;
      const currentId = activePageIdRef.current;
      if (!currentId || currentId === targetId) return;

      const fromIdx = list.findIndex((p) => p.id === currentId);
      const toIdx = list.findIndex((p) => p.id === targetId);
      if (toIdx === -1) return;

      void flushPendingSave();

      const direction: FlipDirection =
        explicitDirection ?? (toIdx > fromIdx ? 'forward' : 'backward');
      const fromPage = fromIdx >= 0 ? list[fromIdx] : null;
      const toPage = list[toIdx];

      soundEffects.playPageFlip(direction);

      if (fromPage) {
        if (flipTimerRef.current !== null) {
          window.clearTimeout(flipTimerRef.current);
        }
        flipTokenRef.current += 1;
        // Forward turns peel the outgoing page away; backward turns sweep the target page back onto the stack.
        setFlipTransition({
          token: flipTokenRef.current,
          direction,
          leafPage: direction === 'forward' ? fromPage : toPage,
        });
        flipTimerRef.current = window.setTimeout(() => {
          setFlipTransition(null);
          flipTimerRef.current = null;
        }, PAGE_FLIP_DURATION_MS);
      }

      setActivePageId(targetId);
      activePageIdRef.current = targetId;
      updateSettings({ activePageId: targetId });
    },
    [flushPendingSave, updateSettings]
  );

  const goBack = useCallback(() => {
    const list = pagesRef.current;
    const idx = list.findIndex((p) => p.id === activePageIdRef.current);
    if (idx > 0) {
      navigateToPage(list[idx - 1].id, 'backward');
    }
  }, [navigateToPage]);

  const goNext = useCallback(() => {
    const list = pagesRef.current;
    const idx = list.findIndex((p) => p.id === activePageIdRef.current);
    if (idx >= 0 && idx < list.length - 1) {
      navigateToPage(list[idx + 1].id, 'forward');
    }
  }, [navigateToPage]);

  /** Applies an edit to the active page, optionally recording an Undo snapshot. */
  const updateActivePage = useCallback(
    (patch: Partial<NotebookPage>, recordHistory = false) => {
      const currentId = activePageIdRef.current;
      if (!currentId) return;

      const list = pagesRef.current;
      const idx = list.findIndex((p) => p.id === currentId);
      if (idx === -1) return;

      const existing = list[idx];
      if (recordHistory) {
        const stack = undoStacksRef.current.get(currentId) ?? [];
        stack.push(extractHistoryEntry(existing));
        if (stack.length > MAX_UNDO_DEPTH) stack.shift();
        undoStacksRef.current.set(currentId, stack);
        redoStacksRef.current.set(currentId, []);
        setHistoryVersion((v) => v + 1);
      }

      const updated: NotebookPage = {
        ...existing,
        ...patch,
        updatedAt: new Date().toISOString(),
      };

      const nextList = [...list];
      nextList[idx] = updated;
      setPages(nextList);
      pagesRef.current = nextList;
      scheduleSave(updated);
    },
    [scheduleSave]
  );

  /** Undoes the latest recorded snapshot change on the current page. */
  const undoActivePage = useCallback(() => {
    const currentId = activePageIdRef.current;
    if (!currentId) return false;
    const stack = undoStacksRef.current.get(currentId);
    if (!stack || stack.length === 0) return false;

    const list = pagesRef.current;
    const idx = list.findIndex((p) => p.id === currentId);
    if (idx === -1) return false;

    const current = list[idx];
    const previous = stack.pop()!;
    const redoStack = redoStacksRef.current.get(currentId) ?? [];
    redoStack.push(extractHistoryEntry(current));
    redoStacksRef.current.set(currentId, redoStack);
    setHistoryVersion((v) => v + 1);

    const restored: NotebookPage = {
      ...current,
      ...previous,
      updatedAt: new Date().toISOString(),
    };
    const nextList = [...list];
    nextList[idx] = restored;
    setPages(nextList);
    pagesRef.current = nextList;
    scheduleSave(restored);
    return true;
  }, [scheduleSave]);

  /** Redoes a previously undone snapshot change on the current page. */
  const redoActivePage = useCallback(() => {
    const currentId = activePageIdRef.current;
    if (!currentId) return false;
    const redoStack = redoStacksRef.current.get(currentId);
    if (!redoStack || redoStack.length === 0) return false;

    const list = pagesRef.current;
    const idx = list.findIndex((p) => p.id === currentId);
    if (idx === -1) return false;

    const current = list[idx];
    const nextSnap = redoStack.pop()!;
    const undoStack = undoStacksRef.current.get(currentId) ?? [];
    undoStack.push(extractHistoryEntry(current));
    undoStacksRef.current.set(currentId, undoStack);
    setHistoryVersion((v) => v + 1);

    const restored: NotebookPage = {
      ...current,
      ...nextSnap,
      updatedAt: new Date().toISOString(),
    };
    const nextList = [...list];
    nextList[idx] = restored;
    setPages(nextList);
    pagesRef.current = nextList;
    scheduleSave(restored);
    return true;
  }, [scheduleSave]);

  const canUndo = useMemo(() => {
    void historyVersion;
    if (!activePageId) return false;
    return (undoStacksRef.current.get(activePageId)?.length ?? 0) > 0;
  }, [activePageId, historyVersion]);

  const canRedo = useMemo(() => {
    void historyVersion;
    if (!activePageId) return false;
    return (redoStacksRef.current.get(activePageId)?.length ?? 0) > 0;
  }, [activePageId, historyVersion]);

  /** Creates a new blank page inheriting the current handwriting font & ink comfort. */
  const createNewPage = useCallback(async () => {
    await flushPendingSave();
    const list = pagesRef.current;
    const current = list.find((p) => p.id === activePageIdRef.current);

    const chosenInk = current?.inkColor ?? (DEFAULT_INK_ID as InkId);
    const newPage = createBlankPage(list.length + 1, {
      font: current?.font ?? (DEFAULT_FONT_ID as FontId),
      fontSize: current?.fontSize ?? DEFAULT_FONT_SIZE,
      inkColor: chosenInk,
      headingInk: chosenInk,
    });

    const nextList = [...list, newPage];
    setPages(nextList);
    pagesRef.current = nextList;
    await storageService.savePage(newPage);
    setStorageInfo((prev) => ({ ...prev, pageCount: nextList.length }));

    navigateToPage(newPage.id, 'forward');
  }, [flushPendingSave, navigateToPage]);

  /** Toggles the crimson silk ribbon bookmark on the active (or specified) page. */
  const toggleBookmark = useCallback(
    async (pageId?: string) => {
      const targetId = pageId ?? activePageIdRef.current;
      if (!targetId) return;
      const list = pagesRef.current;
      const idx = list.findIndex((p) => p.id === targetId);
      if (idx === -1) return;

      const nextBookmarked = !list[idx].bookmarked;
      soundEffects.playRibbonToggle(nextBookmarked);

      const updated: NotebookPage = {
        ...list[idx],
        bookmarked: nextBookmarked,
        updatedAt: new Date().toISOString(),
      };
      const nextList = [...list];
      nextList[idx] = updated;
      setPages(nextList);
      pagesRef.current = nextList;
      await storageService.savePage(updated);
      setSaveStatus('saved');
      setLastSavedText(nextBookmarked ? 'Page bookmarked' : 'Bookmark removed');
    },
    []
  );

  /** Restores a page from the local Trash Bin back into the notebook. */
  const restoreTrashedPage = useCallback(
    async (trashedPage: NotebookPage, jumpToRestored = true) => {
      await flushPendingSave();
      const nextNumber = pagesRef.current.length + 1;
      const restored = await storageService.restoreFromTrash(trashedPage, nextNumber);
      const nextList = [...pagesRef.current, restored].map((p, i) => ({
        ...p,
        pageNumber: i + 1,
      }));
      setPages(nextList);
      pagesRef.current = nextList;
      await refreshStoragePanels(nextList.length);
      if (jumpToRestored) {
        navigateToPage(restored.id, 'forward');
      }
      showToast(`Restored "${restored.heading || `Page ${restored.pageNumber}`}"`);
    },
    [flushPendingSave, navigateToPage, refreshStoragePanels, showToast]
  );

  /** Soft-deletes a page into `trash/` and offers an immediate Undo toast. */
  const deletePage = useCallback(
    async (pageId: string) => {
      await flushPendingSave();
      const list = pagesRef.current;
      const idx = list.findIndex((p) => p.id === pageId);
      if (idx === -1) return;

      const target = list[idx];
      const trashed = await storageService.movePageToTrash(target);
      let remaining = list.filter((p) => p.id !== pageId);

      // Keep the book open with at least one writable sheet.
      if (remaining.length === 0) {
        const blank = createBlankPage(1);
        await storageService.savePage(blank);
        remaining = [blank];
      } else {
        remaining = remaining.map((p, i) => ({ ...p, pageNumber: i + 1 }));
        await storageService.saveAllPages(remaining);
      }

      setPages(remaining);
      pagesRef.current = remaining;

      if (activePageIdRef.current === pageId) {
        const nextActive = remaining[Math.max(0, Math.min(idx, remaining.length - 1))];
        setActivePageId(nextActive.id);
        activePageIdRef.current = nextActive.id;
        updateSettings({ activePageId: nextActive.id });
      }

      await refreshStoragePanels(remaining.length);
      showToast(
        `Moved "${target.heading || `Page ${target.pageNumber}`}" to Trash`,
        'Undo',
        () => {
          void restoreTrashedPage(trashed, true);
        }
      );
    },
    [flushPendingSave, refreshStoragePanels, restoreTrashedPage, showToast, updateSettings]
  );

  const permanentlyDeleteTrash = useCallback(
    async (pageId: string) => {
      await storageService.permanentlyDeleteTrashItem(pageId);
      await refreshStoragePanels(pagesRef.current.length);
    },
    [refreshStoragePanels]
  );

  const emptyTrash = useCallback(async () => {
    await storageService.emptyTrash();
    await refreshStoragePanels(pagesRef.current.length);
    showToast('Trash bin emptied');
  }, [refreshStoragePanels, showToast]);

  const createManualBackup = useCallback(async () => {
    await flushPendingSave();
    await storageService.createBackup(pagesRef.current, true);
    await refreshStoragePanels(pagesRef.current.length);
    showToast('Local backup snapshot created');
  }, [flushPendingSave, refreshStoragePanels, showToast]);

  const restoreBackupSnapshot = useCallback(
    async (snapshot: BackupSnapshot) => {
      if (!snapshot.pages.length) return;
      await flushPendingSave();
      // Always take a safety snapshot of current pages before replacing them.
      await storageService.createBackup(pagesRef.current, true);
      const normalized = snapshot.pages.map((p, i) => ({ ...p, pageNumber: i + 1 }));
      await storageService.saveAllPages(normalized);
      setPages(normalized);
      pagesRef.current = normalized;
      setActivePageId(normalized[0].id);
      activePageIdRef.current = normalized[0].id;
      updateSettings({ activePageId: normalized[0].id });
      await refreshStoragePanels(normalized.length);
      showToast(`Restored backup (${normalized.length} pages)`);
    },
    [flushPendingSave, refreshStoragePanels, showToast, updateSettings]
  );

  return {
    loading,
    pages,
    activePage,
    activeIndex,
    settings,
    trash,
    backups,
    storageInfo,
    saveStatus,
    lastSavedText,
    flipTransition,
    isFullscreen,
    toast,
    canUndo,
    canRedo,
    dismissToast,
    showToast,
    updateSettings,
    updateActivePage,
    flushPendingSave,
    navigateToPage,
    goBack,
    goNext,
    createNewPage,
    toggleBookmark,
    deletePage,
    restoreTrashedPage,
    permanentlyDeleteTrash,
    emptyTrash,
    createManualBackup,
    restoreBackupSnapshot,
    refreshStoragePanels,
    toggleFullscreen,
    undoActivePage,
    redoActivePage,
  };
}
