import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AUTO_SAVE_DEBOUNCE_MS,
  DEFAULT_FONT_ID,
  DEFAULT_FONT_SIZE,
  DEFAULT_INK_ID,
  DEFAULT_SETTINGS,
  PAGE_FLIP_DURATION_MS,
  createBlankPage,
  createNewBook,
  createStarterBooks,
  toLocalDateKey,
} from '../constants/notebookConfig';
import { soundEffects } from '../services/soundEffects';
import { isTauriRuntime, storageService } from '../services/storageService';
import type {
  BackupSnapshot,
  FlipDirection,
  NotebookBook,
  NotebookPage,
  NotebookSettings,
  PageHistoryEntry,
  SaveStatus,
  SpreadSide,
  StorageInfo,
} from '../types/notebook';

/**
 * Represents an in-flight 3D page-turn animation rendered by `PageFlipStage`.
 */
export interface FlipTransition {
  /** Monotonic counter so React restarts CSS animations cleanly on rapid turns. */
  token: number;
  direction: FlipDirection;
  mode: 'single' | 'spread';
  /** Face shown on the front of the rotating leaf. */
  frontPage: NotebookPage;
  /** Optional reverse face shown mid-turn during a two-page spread flip. */
  backPage?: NotebookPage;
}

/** Temporary notification toast (e.g., one-click Undo after moving a book to Trash). */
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
    headingInk: page.headingInk,
  };
}

/**
 * Central multi-book state controller for LapBook.
 *
 * Manages:
 *  - Multi-book library (`books/{bookId}.json` + seamless legacy migration)
 *  - Automatic page / spread creation when turning past the last page
 *  - Side-by-side two-page spread tracking (`left` / `right` active focus)
 *  - Debounced atomic auto-save (`500ms`)
 *  - Per-page Undo / Redo snapshot stacks
 *  - Safe Trash Bin for deleted books with one-click Restore
 *  - Fullscreen "Whole Book" Focus Mode (Tauri native + non-blocking browser fallback)
 */
export function useNotebook() {
  const [loading, setLoading] = useState(true);
  const [books, setBooks] = useState<NotebookBook[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [activeSide, setActiveSide] = useState<SpreadSide>('left');
  const [settings, setSettings] = useState<NotebookSettings>(DEFAULT_SETTINGS);
  const [trash, setTrash] = useState<NotebookBook[]>([]);
  const [backups, setBackups] = useState<BackupSnapshot[]>([]);
  const [storageInfo, setStorageInfo] = useState<StorageInfo>({
    mode: isTauriRuntime() ? 'tauri-fs' : 'indexeddb',
    locationLabel: isTauriRuntime() ? 'Documents/OldBookNotes/books/' : 'Browser IndexedDB',
    bookCount: 0,
    pageCount: 0,
    backupCount: 0,
    trashCount: 0,
  });
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [lastSavedText, setLastSavedText] = useState<string>('Safe Local Auto-Save');
  const [flipTransition, setFlipTransition] = useState<FlipTransition | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toast, setToast] = useState<NotebookToast | null>(null);

  /** Latest refs prevent stale closures inside debounced timers and shortcuts. */
  const booksRef = useRef<NotebookBook[]>([]);
  const activeBookIdRef = useRef<string | null>(null);
  const activeSideRef = useRef<SpreadSide>('left');
  const settingsRef = useRef<NotebookSettings>(DEFAULT_SETTINGS);
  const isFullscreenRef = useRef(false);
  const browserEnteredFsRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const flipTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flipTokenRef = useRef(0);
  const pendingBookToSaveRef = useRef<NotebookBook | null>(null);

  /** Undo / Redo stacks keyed by `page.id`. */
  const undoStacksRef = useRef<Map<string, PageHistoryEntry[]>>(new Map());
  const redoStacksRef = useRef<Map<string, PageHistoryEntry[]>>(new Map());
  const [historyVersion, setHistoryVersion] = useState(0);

  useEffect(() => {
    booksRef.current = books;
  }, [books]);
  useEffect(() => {
    activeBookIdRef.current = activeBookId;
  }, [activeBookId]);
  useEffect(() => {
    activeSideRef.current = activeSide;
  }, [activeSide]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    isFullscreenRef.current = isFullscreen;
  }, [isFullscreen]);

  const showToast = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void) => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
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
  const refreshStoragePanels = useCallback(async (overrideBooks?: NotebookBook[]) => {
    const list = overrideBooks ?? booksRef.current;
    const totalPages = list.reduce((sum, b) => sum + b.pages.length, 0);
    const [loadedTrash, loadedBackups] = await Promise.all([
      storageService.loadTrash(),
      storageService.loadBackups(),
    ]);
    setTrash(loadedTrash);
    setBackups(loadedBackups);
    const info = await storageService.getStorageInfo(list.length, totalPages);

    if (isTauriRuntime()) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const resolvedPath = await invoke<string>('get_notes_directory');
        info.locationLabel = `${resolvedPath}\\books`;
      } catch {
        // Keep friendly fallback label.
      }
    }

    setStorageInfo(info);
  }, []);

  /** Flushes any pending debounced book write atomically to disk. */
  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const pending = pendingBookToSaveRef.current;
    if (!pending) return;
    pendingBookToSaveRef.current = null;

    setSaveStatus('saving');
    setLastSavedText('Saving…');
    try {
      await storageService.saveBook(pending);
      setSaveStatus('saved');
      setLastSavedText('Saved locally just now');
    } catch (err) {
      console.error('[LapBook] Failed to save book:', err);
      setSaveStatus('error');
      setLastSavedText('Save issue — retry');
    }
  }, []);

  /** Schedules an atomic save 500ms after the latest edit stops. */
  const scheduleSave = useCallback(
    (book: NotebookBook) => {
      pendingBookToSaveRef.current = book;
      setSaveStatus('saving');
      setLastSavedText('Saving…');

      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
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
      if (patch.soundMuted !== undefined) soundEffects.setMuted(patch.soundMuted);
      void storageService.saveMeta(next, true).catch((err) => {
        console.warn('[LapBook] Failed to save settings:', err);
      });
      return next;
    });
  }, []);

  /** Bootstraps books, performs automatic legacy migration, and takes daily backup. */
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      try {
        await storageService.init();
        const meta = await storageService.loadMeta();
        let loadedBooks = await storageService.loadBooks();

        if (!meta.initialized && loadedBooks.length === 0) {
          loadedBooks = createStarterBooks();
          await storageService.saveAllBooks(loadedBooks);
          await storageService.saveMeta(
            { ...meta.settings, activeBookId: loadedBooks[0].id },
            true
          );
        } else if (loadedBooks.length === 0) {
          const fresh = createNewBook('My Notebook');
          loadedBooks = [fresh];
          await storageService.saveBook(fresh);
          await storageService.saveMeta({ ...meta.settings, activeBookId: fresh.id }, true);
        } else if (!meta.initialized) {
          // Legacy pages were migrated into `loadedBooks`; mark initialized.
          await storageService.saveMeta(
            { ...meta.settings, activeBookId: loadedBooks[0].id },
            true
          );
        }

        const todayKey = toLocalDateKey();
        let nextSettings = meta.settings;
        soundEffects.setMuted(nextSettings.soundMuted);

        if (nextSettings.lastBackupDate !== todayKey && loadedBooks.length > 0) {
          try {
            await storageService.createBackup(loadedBooks, false);
            nextSettings = { ...nextSettings, lastBackupDate: todayKey };
            await storageService.saveMeta(nextSettings, true);
          } catch (err) {
            console.warn('[LapBook] Daily backup skipped:', err);
          }
        }

        const resolvedBookId = loadedBooks.some((b) => b.id === nextSettings.activeBookId)
          ? nextSettings.activeBookId
          : loadedBooks[0].id;

        if (cancelled) return;
        setBooks(loadedBooks);
        setActiveBookId(resolvedBookId);
        setSettings(nextSettings);
        booksRef.current = loadedBooks;
        activeBookIdRef.current = resolvedBookId;
        settingsRef.current = nextSettings;
        await refreshStoragePanels(loadedBooks);
      } catch (err) {
        console.error('[LapBook] Startup error:', err);
        const fallback = createStarterBooks();
        if (!cancelled) {
          setBooks(fallback);
          setActiveBookId(fallback[0].id);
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

  /** Flush pending writes on unload / cleanup. */
  useEffect(() => {
    const onBeforeUnload = () => {
      if (pendingBookToSaveRef.current) {
        void storageService.saveBook(pendingBookToSaveRef.current);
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

  /** Sync with native browser fullscreen exits. */
  useEffect(() => {
    const handleBrowserFullscreen = () => {
      if (isTauriRuntime()) return;
      if (document.fullscreenElement) {
        browserEnteredFsRef.current = true;
        isFullscreenRef.current = true;
        setIsFullscreen(true);
      } else if (browserEnteredFsRef.current) {
        browserEnteredFsRef.current = false;
        isFullscreenRef.current = false;
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleBrowserFullscreen);
    return () => document.removeEventListener('fullscreenchange', handleBrowserFullscreen);
  }, []);

  /**
   * Ensures the active book has an even page count when entering Fullscreen
   * two-page spread mode so both left (`N`) and right (`N+1`) pages are writable.
   */
  const ensureSpreadPair = useCallback((book: NotebookBook): NotebookBook => {
    if (book.pages.length % 2 === 0) return book;
    const last = book.pages[book.pages.length - 1];
    const extra = createBlankPage(book.pages.length + 1, {
      font: last?.font ?? DEFAULT_FONT_ID,
      fontSize: last?.fontSize ?? DEFAULT_FONT_SIZE,
      inkColor: last?.inkColor ?? DEFAULT_INK_ID,
      headingInk: last?.inkColor ?? DEFAULT_INK_ID,
    });
    return {
      ...book,
      pages: [...book.pages, extra],
      updatedAt: new Date().toISOString(),
    };
  }, []);

  /** Toggles Fullscreen Two-Page Spread Focus Mode immediately & cleanly. */
  const toggleFullscreen = useCallback(
    async (forceState?: boolean) => {
      const next = forceState ?? !isFullscreenRef.current;

      // Guarantee even page pair when opening the two-page hardcover spread.
      if (next) {
        const list = booksRef.current;
        const bIdx = list.findIndex((b) => b.id === activeBookIdRef.current);
        if (bIdx >= 0 && list[bIdx].pages.length % 2 === 1) {
          const paired = ensureSpreadPair(list[bIdx]);
          const nextList = [...list];
          nextList[bIdx] = paired;
          setBooks(nextList);
          booksRef.current = nextList;
          void storageService.saveBook(paired);
        }
        setActiveSide('left');
      }

      isFullscreenRef.current = next;
      setIsFullscreen(next);

      if (isTauriRuntime()) {
        try {
          const { getCurrentWindow } = await import('@tauri-apps/api/window');
          await getCurrentWindow().setFullscreen(next);
        } catch (err) {
          console.warn('[LapBook] Tauri fullscreen failed; keeping in-app spread:', err);
        }
        return;
      }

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
    },
    [ensureSpreadPair]
  );

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) ?? books[0] ?? null,
    [books, activeBookId]
  );

  const currentPageIndex = activeBook
    ? Math.max(0, Math.min(activeBook.pages.length - 1, activeBook.currentPageIndex))
    : 0;
  const currentSpreadIndex = Math.floor(currentPageIndex / 2);
  const leftPageIndex = currentSpreadIndex * 2;
  const rightPageIndex = leftPageIndex + 1;

  const activeSinglePage = activeBook?.pages[currentPageIndex] ?? null;
  const leftSpreadPage = activeBook?.pages[leftPageIndex] ?? null;
  const rightSpreadPage = activeBook?.pages[rightPageIndex] ?? null;

  /** Page that receives toolbar ink, font, size, B/I/U, undo/redo, and bookmark actions. */
  const focusedPage = useMemo(() => {
    if (!activeBook) return null;
    if (!isFullscreen) return activeSinglePage;
    return activeSide === 'right' && rightSpreadPage ? rightSpreadPage : leftSpreadPage;
  }, [activeBook, activeSide, activeSinglePage, isFullscreen, leftSpreadPage, rightSpreadPage]);

  /** Triggers a 3D flip overlay lasting `PAGE_FLIP_DURATION_MS`. */
  const startFlipAnimation = useCallback((transition: Omit<FlipTransition, 'token'>) => {
    if (flipTimerRef.current !== null) window.clearTimeout(flipTimerRef.current);
    flipTokenRef.current += 1;
    soundEffects.playPageFlip(transition.direction);
    setFlipTransition({ ...transition, token: flipTokenRef.current });
    flipTimerRef.current = window.setTimeout(() => {
      setFlipTransition(null);
      flipTimerRef.current = null;
    }, PAGE_FLIP_DURATION_MS);
  }, []);

  /**
   * Navigates backward one page (normal mode) or one full spread (fullscreen).
   */
  const goBack = useCallback(() => {
    const list = booksRef.current;
    const bIdx = list.findIndex((b) => b.id === activeBookIdRef.current);
    if (bIdx === -1) return;
    const book = list[bIdx];

    if (isFullscreenRef.current) {
      const curSpread = Math.floor(book.currentPageIndex / 2);
      if (curSpread <= 0) return;

      void flushPendingSave();
      const targetSpread = curSpread - 1;
      const targetLeftIdx = targetSpread * 2;

      const leavingLeft = book.pages[curSpread * 2];
      const arrivingRight = book.pages[targetLeftIdx + 1];
      if (leavingLeft) {
        startFlipAnimation({
          direction: 'backward',
          mode: 'spread',
          frontPage: leavingLeft,
          backPage: arrivingRight,
        });
      }

      const updated: NotebookBook = {
        ...book,
        currentPageIndex: targetLeftIdx,
        currentSpreadIndex: targetSpread,
        updatedAt: new Date().toISOString(),
      };
      const nextList = [...list];
      nextList[bIdx] = updated;
      setBooks(nextList);
      booksRef.current = nextList;
      setActiveSide('left');
      void storageService.saveBook(updated);
      return;
    }

    if (book.currentPageIndex <= 0) return;
    void flushPendingSave();
    const targetIdx = book.currentPageIndex - 1;
    const arrivingPage = book.pages[targetIdx];

    if (arrivingPage) {
      startFlipAnimation({
        direction: 'backward',
        mode: 'single',
        frontPage: arrivingPage,
      });
    }

    const updated: NotebookBook = {
      ...book,
      currentPageIndex: targetIdx,
      currentSpreadIndex: Math.floor(targetIdx / 2),
      updatedAt: new Date().toISOString(),
    };
    const nextList = [...list];
    nextList[bIdx] = updated;
    setBooks(nextList);
    booksRef.current = nextList;
    void storageService.saveBook(updated);
  }, [flushPendingSave, startFlipAnimation]);

  /**
   * Navigates forward one page (normal mode) or one full spread (fullscreen).
   *
   * **Auto-Create Magic:** When already on the last page/spread of the current
   * book, seamlessly appends 1 blank page (normal mode) or 2 blank pages (a new
   * left/right spread in fullscreen), saves atomically, and flips right into it!
   */
  const goNext = useCallback(() => {
    const list = booksRef.current;
    const bIdx = list.findIndex((b) => b.id === activeBookIdRef.current);
    if (bIdx === -1) return;
    const book = list[bIdx];
    const lastStyle = book.pages[book.pages.length - 1];
    const styleSeed = {
      font: lastStyle?.font ?? DEFAULT_FONT_ID,
      fontSize: lastStyle?.fontSize ?? DEFAULT_FONT_SIZE,
      inkColor: lastStyle?.inkColor ?? DEFAULT_INK_ID,
      headingInk: lastStyle?.inkColor ?? DEFAULT_INK_ID,
    };

    void flushPendingSave();

    if (isFullscreenRef.current) {
      const curSpread = Math.floor(book.currentPageIndex / 2);
      const nextSpread = curSpread + 1;
      const nextLeftIdx = nextSpread * 2;
      let nextPages = [...book.pages];
      let createdNewSpread = false;

      while (nextPages.length <= nextLeftIdx + 1) {
        nextPages.push(createBlankPage(nextPages.length + 1, styleSeed));
        createdNewSpread = true;
      }

      const leavingRight = book.pages[curSpread * 2 + 1] ?? book.pages[curSpread * 2];
      const arrivingLeft = nextPages[nextLeftIdx];
      if (leavingRight) {
        startFlipAnimation({
          direction: 'forward',
          mode: 'spread',
          frontPage: leavingRight,
          backPage: arrivingLeft,
        });
      }

      const updated: NotebookBook = {
        ...book,
        pages: nextPages,
        currentPageIndex: nextLeftIdx,
        currentSpreadIndex: nextSpread,
        updatedAt: new Date().toISOString(),
      };
      const nextList = [...list];
      nextList[bIdx] = updated;
      setBooks(nextList);
      booksRef.current = nextList;
      setActiveSide('left');
      void storageService.saveBook(updated);
      setSaveStatus('saved');
      setLastSavedText(createdNewSpread ? 'New spread added' : 'Saved locally just now');
      return;
    }

    // Normal single-page view: append a blank page automatically past the final page.
    let nextPages = [...book.pages];
    const targetIdx = book.currentPageIndex + 1;
    let createdNewPage = false;
    if (targetIdx >= nextPages.length) {
      nextPages.push(createBlankPage(nextPages.length + 1, styleSeed));
      createdNewPage = true;
    }

    const leavingPage = book.pages[book.currentPageIndex];
    if (leavingPage) {
      startFlipAnimation({
        direction: 'forward',
        mode: 'single',
        frontPage: leavingPage,
      });
    }

    const updated: NotebookBook = {
      ...book,
      pages: nextPages,
      currentPageIndex: targetIdx,
      currentSpreadIndex: Math.floor(targetIdx / 2),
      updatedAt: new Date().toISOString(),
    };
    const nextList = [...list];
    nextList[bIdx] = updated;
    setBooks(nextList);
    booksRef.current = nextList;
    void storageService.saveBook(updated);
    setSaveStatus('saved');
    setLastSavedText(createdNewPage ? 'New page added' : 'Saved locally just now');
  }, [flushPendingSave, startFlipAnimation]);

  /** Updates a specific page inside the active book, recording Undo snapshots cleanly. */
  const updatePageById = useCallback(
    (pageId: string, patch: Partial<NotebookPage>, recordHistory = false) => {
      const list = booksRef.current;
      const bIdx = list.findIndex((b) => b.id === activeBookIdRef.current);
      if (bIdx === -1) return;
      const book = list[bIdx];
      const pIdx = book.pages.findIndex((p) => p.id === pageId);
      if (pIdx === -1) return;

      const existing = book.pages[pIdx];
      if (recordHistory) {
        const stack = undoStacksRef.current.get(pageId) ?? [];
        stack.push(extractHistoryEntry(existing));
        if (stack.length > MAX_UNDO_DEPTH) stack.shift();
        undoStacksRef.current.set(pageId, stack);
        redoStacksRef.current.set(pageId, []);
        setHistoryVersion((v) => v + 1);
      }

      const updatedPage: NotebookPage = {
        ...existing,
        ...patch,
        updatedAt: new Date().toISOString(),
      };
      const nextPages = [...book.pages];
      nextPages[pIdx] = updatedPage;

      const updatedBook: NotebookBook = {
        ...book,
        pages: nextPages,
        updatedAt: new Date().toISOString(),
      };
      const nextList = [...list];
      nextList[bIdx] = updatedBook;
      setBooks(nextList);
      booksRef.current = nextList;
      scheduleSave(updatedBook);
    },
    [scheduleSave]
  );

  /** Updates whichever page currently holds focus (normal page or left/right spread side). */
  const updateFocusedPage = useCallback(
    (patch: Partial<NotebookPage>, recordHistory = false) => {
      const list = booksRef.current;
      const book = list.find((b) => b.id === activeBookIdRef.current);
      if (!book) return;

      const targetIdx = isFullscreenRef.current
        ? Math.floor(book.currentPageIndex / 2) * 2 + (activeSideRef.current === 'right' ? 1 : 0)
        : book.currentPageIndex;
      const target = book.pages[targetIdx] ?? book.pages[0];
      if (!target) return;
      updatePageById(target.id, patch, recordHistory);
    },
    [updatePageById]
  );

  const undoFocusedPage = useCallback(() => {
    const target = focusedPage;
    if (!target) return false;
    const stack = undoStacksRef.current.get(target.id);
    if (!stack || stack.length === 0) return false;

    const previous = stack.pop()!;
    const redoStack = redoStacksRef.current.get(target.id) ?? [];
    redoStack.push(extractHistoryEntry(target));
    redoStacksRef.current.set(target.id, redoStack);
    setHistoryVersion((v) => v + 1);

    updatePageById(target.id, previous, false);
    return true;
  }, [focusedPage, updatePageById]);

  const redoFocusedPage = useCallback(() => {
    const target = focusedPage;
    if (!target) return false;
    const redoStack = redoStacksRef.current.get(target.id);
    if (!redoStack || redoStack.length === 0) return false;

    const nextSnap = redoStack.pop()!;
    const undoStack = undoStacksRef.current.get(target.id) ?? [];
    undoStack.push(extractHistoryEntry(target));
    undoStacksRef.current.set(target.id, undoStack);
    setHistoryVersion((v) => v + 1);

    updatePageById(target.id, nextSnap, false);
    return true;
  }, [focusedPage, updatePageById]);

  const canUndo = useMemo(() => {
    void historyVersion;
    if (!focusedPage) return false;
    return (undoStacksRef.current.get(focusedPage.id)?.length ?? 0) > 0;
  }, [focusedPage, historyVersion]);

  const canRedo = useMemo(() => {
    void historyVersion;
    if (!focusedPage) return false;
    return (redoStacksRef.current.get(focusedPage.id)?.length ?? 0) > 0;
  }, [focusedPage, historyVersion]);

  /** Toggles the crimson silk ribbon bookmark on the specified or currently focused page. */
  const toggleBookmark = useCallback(async (pageId?: string) => {
    const list = booksRef.current;
    const bIdx = list.findIndex((b) => b.id === activeBookIdRef.current);
    if (bIdx === -1) return;
    const book = list[bIdx];

    const fallbackIdx = isFullscreenRef.current
      ? Math.floor(book.currentPageIndex / 2) * 2 + (activeSideRef.current === 'right' ? 1 : 0)
      : book.currentPageIndex;
    const pIdx = pageId
      ? book.pages.findIndex((p) => p.id === pageId)
      : fallbackIdx;
    if (pIdx < 0 || pIdx >= book.pages.length) return;

    const nextBookmarked = !book.pages[pIdx].bookmarked;
    soundEffects.playRibbonToggle(nextBookmarked);

    const nextPages = [...book.pages];
    nextPages[pIdx] = {
      ...nextPages[pIdx],
      bookmarked: nextBookmarked,
      updatedAt: new Date().toISOString(),
    };

    const updatedBook: NotebookBook = {
      ...book,
      pages: nextPages,
      updatedAt: new Date().toISOString(),
    };
    const nextList = [...list];
    nextList[bIdx] = updatedBook;
    setBooks(nextList);
    booksRef.current = nextList;
    await storageService.saveBook(updatedBook);
    setSaveStatus('saved');
    setLastSavedText(nextBookmarked ? 'Page bookmarked' : 'Bookmark removed');
  }, []);

  /* ==========================================================================
   * Book Library Management (`MY BOOKS` sidebar)
   * ======================================================================== */

  /** Switches directly to another book on the leather spine shelf. */
  const selectBook = useCallback(
    async (bookId: string) => {
      if (bookId === activeBookIdRef.current) return;
      await flushPendingSave();

      const list = booksRef.current;
      const idx = list.findIndex((b) => b.id === bookId);
      if (idx === -1) return;

      let targetBook = list[idx];
      if (isFullscreenRef.current && targetBook.pages.length % 2 === 1) {
        targetBook = ensureSpreadPair(targetBook);
        const nextList = [...list];
        nextList[idx] = targetBook;
        setBooks(nextList);
        booksRef.current = nextList;
        void storageService.saveBook(targetBook);
      }

      soundEffects.playPageFlip('forward');
      setActiveBookId(bookId);
      activeBookIdRef.current = bookId;
      setActiveSide('left');
      updateSettings({ activeBookId: bookId });
    },
    [ensureSpreadPair, flushPendingSave, updateSettings]
  );

  /** Jumps straight to a specific book + page (used by cross-book live search). */
  const jumpToBookPage = useCallback(
    async (bookId: string, pageIndex: number) => {
      await flushPendingSave();
      const list = booksRef.current;
      const bIdx = list.findIndex((b) => b.id === bookId);
      if (bIdx === -1) return;

      let target = list[bIdx];
      const clampedIdx = Math.max(0, Math.min(target.pages.length - 1, pageIndex));
      const nextSpread = Math.floor(clampedIdx / 2);

      const updated: NotebookBook = {
        ...target,
        currentPageIndex: clampedIdx,
        currentSpreadIndex: nextSpread,
        updatedAt: new Date().toISOString(),
      };
      const ensured =
        isFullscreenRef.current && updated.pages.length % 2 === 1
          ? ensureSpreadPair(updated)
          : updated;

      const nextList = [...list];
      nextList[bIdx] = ensured;
      setBooks(nextList);
      booksRef.current = nextList;

      soundEffects.playPageFlip('forward');
      setActiveBookId(bookId);
      activeBookIdRef.current = bookId;
      setActiveSide(clampedIdx % 2 === 1 && isFullscreenRef.current ? 'right' : 'left');
      updateSettings({ activeBookId: bookId });
      void storageService.saveBook(ensured);
    },
    [ensureSpreadPair, flushPendingSave, updateSettings]
  );

  /** Creates a brand-new book with 2 blank pages (left/right spread) and opens it. */
  const createBook = useCallback(
    async (title: string) => {
      await flushPendingSave();
      const currentBook = booksRef.current.find((b) => b.id === activeBookIdRef.current);
      const lastPage = currentBook?.pages[currentBook.pages.length - 1];

      const book = createNewBook(title, {
        font: lastPage?.font ?? DEFAULT_FONT_ID,
        fontSize: lastPage?.fontSize ?? DEFAULT_FONT_SIZE,
        inkColor: lastPage?.inkColor ?? DEFAULT_INK_ID,
      });

      const nextList = [...booksRef.current, book];
      setBooks(nextList);
      booksRef.current = nextList;
      await storageService.saveBook(book);

      soundEffects.playPageFlip('forward');
      setActiveBookId(book.id);
      activeBookIdRef.current = book.id;
      setActiveSide('left');
      updateSettings({ activeBookId: book.id });
      await refreshStoragePanels(nextList);
      showToast(`Created "${book.title}"`);
    },
    [flushPendingSave, refreshStoragePanels, showToast, updateSettings]
  );

  /** Renames any book in the library cleanly and writes atomically. */
  const renameBook = useCallback(async (bookId: string, rawTitle: string) => {
    const title = rawTitle.trim();
    if (!title) return;

    const list = booksRef.current;
    const idx = list.findIndex((b) => b.id === bookId);
    if (idx === -1 || list[idx].title === title) return;

    const updated: NotebookBook = {
      ...list[idx],
      title,
      updatedAt: new Date().toISOString(),
    };
    const nextList = [...list];
    nextList[idx] = updated;
    setBooks(nextList);
    booksRef.current = nextList;
    await storageService.saveBook(updated);
    setSaveStatus('saved');
    setLastSavedText('Book renamed');
  }, []);

  /** Restores a soft-deleted book from `trash/` back into the library. */
  const restoreTrashedBook = useCallback(
    async (trashedBook: NotebookBook, switchToBook = true) => {
      await flushPendingSave();
      const restored = await storageService.restoreBookFromTrash(trashedBook);
      const nextList = [...booksRef.current, restored];
      setBooks(nextList);
      booksRef.current = nextList;
      await refreshStoragePanels(nextList);
      if (switchToBook) {
        setActiveBookId(restored.id);
        activeBookIdRef.current = restored.id;
        updateSettings({ activeBookId: restored.id });
      }
      showToast(`Restored "${restored.title}"`);
    },
    [flushPendingSave, refreshStoragePanels, showToast, updateSettings]
  );

  /** Soft-deletes a book into `trash/{bookId}.json` with an immediate Undo toast. */
  const deleteBook = useCallback(
    async (bookId: string) => {
      await flushPendingSave();
      const list = booksRef.current;
      const idx = list.findIndex((b) => b.id === bookId);
      if (idx === -1) return;

      const target = list[idx];
      const trashed = await storageService.moveBookToTrash(target);
      let remaining = list.filter((b) => b.id !== bookId);

      // Keep the desk warm with at least one writable notebook.
      if (remaining.length === 0) {
        const fresh = createNewBook('My Notebook');
        await storageService.saveBook(fresh);
        remaining = [fresh];
      }

      setBooks(remaining);
      booksRef.current = remaining;

      if (activeBookIdRef.current === bookId) {
        const nextActive = remaining[Math.max(0, Math.min(idx, remaining.length - 1))];
        setActiveBookId(nextActive.id);
        activeBookIdRef.current = nextActive.id;
        setActiveSide('left');
        updateSettings({ activeBookId: nextActive.id });
      }

      await refreshStoragePanels(remaining);
      showToast(`Moved "${target.title}" to Trash`, 'Undo', () => {
        void restoreTrashedBook(trashed, true);
      });
    },
    [flushPendingSave, refreshStoragePanels, restoreTrashedBook, showToast, updateSettings]
  );

  const permanentlyDeleteTrash = useCallback(
    async (bookId: string) => {
      await storageService.permanentlyDeleteTrashBook(bookId);
      await refreshStoragePanels();
    },
    [refreshStoragePanels]
  );

  const emptyTrash = useCallback(async () => {
    await storageService.emptyTrash();
    await refreshStoragePanels();
    showToast('Trash bin emptied');
  }, [refreshStoragePanels, showToast]);

  const createManualBackup = useCallback(async () => {
    await flushPendingSave();
    await storageService.createBackup(booksRef.current, true);
    await refreshStoragePanels();
    showToast('Library snapshot created');
  }, [flushPendingSave, refreshStoragePanels, showToast]);

  const restoreBackupSnapshot = useCallback(
    async (snapshot: BackupSnapshot) => {
      if (!snapshot.books.length) return;
      await flushPendingSave();
      await storageService.createBackup(booksRef.current, true);
      await storageService.saveAllBooks(snapshot.books);
      setBooks(snapshot.books);
      booksRef.current = snapshot.books;
      setActiveBookId(snapshot.books[0].id);
      activeBookIdRef.current = snapshot.books[0].id;
      setActiveSide('left');
      updateSettings({ activeBookId: snapshot.books[0].id });
      await refreshStoragePanels(snapshot.books);
      showToast(`Restored backup (${snapshot.books.length} books)`);
    },
    [flushPendingSave, refreshStoragePanels, showToast, updateSettings]
  );

  return {
    loading,
    books,
    activeBook,
    activeSide,
    setActiveSide,
    currentPageIndex,
    currentSpreadIndex,
    leftPageIndex,
    rightPageIndex,
    activeSinglePage,
    leftSpreadPage,
    rightSpreadPage,
    focusedPage,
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
    updatePageById,
    updateFocusedPage,
    flushPendingSave,
    selectBook,
    jumpToBookPage,
    createBook,
    renameBook,
    deleteBook,
    restoreTrashedBook,
    permanentlyDeleteTrash,
    emptyTrash,
    goBack,
    goNext,
    toggleBookmark,
    createManualBackup,
    restoreBackupSnapshot,
    refreshStoragePanels,
    toggleFullscreen,
    undoFocusedPage,
    redoFocusedPage,
  };
}
