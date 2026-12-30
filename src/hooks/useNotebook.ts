import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APP_CONFIG, clampFontSize } from '../config/appConfig';
import {
  AUTO_SAVE_DEBOUNCE_MS,
  DEFAULT_FONT_ID,
  DEFAULT_FONT_SIZE,
  DEFAULT_INK_ID,
  DEFAULT_SETTINGS,
  MAX_UNDO_DEPTH,
  PAGE_FLIP_DURATION_MS,
  createBlankPage,
  createNewBook,
  createStarterBooks,
  toLocalDateKey,
} from '../constants/notebookConfig';
import { domPageMeasurer } from '../editor/domMeasurer';
import {
  isTrailingPageBlank,
  paginateForwardFromIndex,
  paginateWholeBook,
  pullBackFromPage,
} from '../editor/pagination';
import { soundEffects } from '../services/soundEffects';
import { isTauriRuntime, storageService } from '../services/storageService';
import type {
  BackupSnapshot,
  BookHistorySnapshot,
  FlipDirection,
  NotebookBook,
  NotebookPage,
  NotebookSettings,
  SaveStatus,
  SpreadSide,
  StorageInfo,
} from '../types/notebook';

/** In-flight 3D page-turn animation rendered by `PageFlipStage`. */
export interface FlipTransition {
  token: number;
  direction: FlipDirection;
  mode: 'single' | 'spread';
  frontPage: NotebookPage;
  backPage?: NotebookPage;
}

/** One-shot focus/caret restoration instruction forwarded to `PageEditor`. */
export interface PendingPageFocus {
  token: number;
  pageId: string;
  caretPos: number;
}

/** Temporary notification toast (e.g., Undo delete, corruption recovery, save errors). */
export interface NotebookToast {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

function clonePages(pages: readonly NotebookPage[]): NotebookPage[] {
  return pages.map((p) => ({ ...p }));
}

function makeHistorySnapshot(
  book: NotebookBook,
  activePageId: string,
  caretPos: number | null
): BookHistorySnapshot {
  return {
    bookId: book.id,
    pages: clonePages(book.pages),
    currentPageIndex: book.currentPageIndex,
    activePageId,
    caretPos,
  };
}

/**
 * Central multi-book state controller.
 *
 * Manages:
 *  - Multi-book library with schemaVersion migration & corruption recovery
 *  - Book-level Undo/Redo capturing cross-page pagination changes & carets
 *  - Fixed logical page overflow cascading & Backspace pull-back
 *  - Blocking page turns during active flip animations & never spawning
 *    blank trailing pages when the last page (or spread) is already blank
 *  - Truthful atomic saving (`saved` ONLY after write resolves, `error` on fail)
 *  - Pending save flushing on book switch, Tauri window close, and browser unload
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
    locationLabel: storageService.getLocationLabel(),
    bookCount: 0,
    pageCount: 0,
    backupCount: 0,
    trashCount: 0,
  });
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [lastSavedText, setLastSavedText] = useState<string>('Ready');
  const [saveErrorDetail, setSaveErrorDetail] = useState<string | null>(null);
  const [flipTransition, setFlipTransition] = useState<FlipTransition | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toast, setToast] = useState<NotebookToast | null>(null);
  const [pendingFocus, setPendingFocus] = useState<PendingPageFocus | null>(null);
  const [historyState, setHistoryState] = useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  });

  const booksRef = useRef<NotebookBook[]>([]);
  const activeBookIdRef = useRef<string | null>(null);
  const activeSideRef = useRef<SpreadSide>('left');
  const settingsRef = useRef<NotebookSettings>(DEFAULT_SETTINGS);
  const isFullscreenRef = useRef(false);
  const isFlippingRef = useRef(false);
  const browserEnteredFsRef = useRef(false);

  const saveTimerRef = useRef<number | null>(null);
  const flipTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flipTokenRef = useRef(0);
  const focusTokenRef = useRef(0);

  /** Latest dirty books awaiting disk persistence, keyed by `book.id`. */
  const pendingBooksRef = useRef<Map<string, NotebookBook>>(new Map());
  const pendingMetaRef = useRef<NotebookSettings | null>(null);
  const lastHistoryPushRef = useRef<number>(0);

  /** Book-level Undo/Redo stacks keyed by `book.id`. */
  const undoStacksRef = useRef<Map<string, BookHistorySnapshot[]>>(new Map());
  const redoStacksRef = useRef<Map<string, BookHistorySnapshot[]>>(new Map());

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

  const queueFocus = useCallback((pageId: string, caretPos: number) => {
    focusTokenRef.current += 1;
    setPendingFocus({
      token: focusTokenRef.current,
      pageId,
      caretPos,
    });
  }, []);

  const clearPendingFocus = useCallback((token: number) => {
    setPendingFocus((prev) => (prev && prev.token === token ? null : prev));
  }, []);

  const showToast = useCallback(
    (message: string, actionLabel?: string, onAction?: () => void) => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      setToast({ id: Date.now(), message, actionLabel, onAction });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, APP_CONFIG.timing.toastDurationMs);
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

  const syncHistoryState = useCallback((bookId: string | null) => {
    if (!bookId) {
      setHistoryState({ canUndo: false, canRedo: false });
      return;
    }
    const canUndo = (undoStacksRef.current.get(bookId)?.length ?? 0) > 0;
    const canRedo = (redoStacksRef.current.get(bookId)?.length ?? 0) > 0;
    setHistoryState((prev) =>
      prev.canUndo === canUndo && prev.canRedo === canRedo ? prev : { canUndo, canRedo }
    );
  }, []);

  const pushHistory = useCallback(
    (book: NotebookBook, activePageId: string, caretPos: number | null, force = false) => {
      const now = Date.now();
      if (!force && now - lastHistoryPushRef.current < APP_CONFIG.timing.historyCoalesceMs) {
        return;
      }
      lastHistoryPushRef.current = now;
      const stack = undoStacksRef.current.get(book.id) ?? [];
      stack.push(makeHistorySnapshot(book, activePageId, caretPos));
      if (stack.length > MAX_UNDO_DEPTH) stack.shift();
      undoStacksRef.current.set(book.id, stack);
      redoStacksRef.current.set(book.id, []);
      syncHistoryState(book.id);
    },
    [syncHistoryState]
  );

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
        const sep = resolvedPath.includes('\\') ? '\\' : '/';
        info.locationLabel = `${resolvedPath}${sep}${APP_CONFIG.identity.booksSubdir}`;
      } catch {
        // Keep configured fallback label.
      }
    }

    setStorageInfo(info);
  }, []);

  /**
   * Saves a single book and updates the toolbar status badge truthfully:
   * `"saved"` is set ONLY after the underlying atomic write resolves.
   */
  const persistBookNow = useCallback(
    async (book: NotebookBook, successLabel = 'Saved locally'): Promise<boolean> => {
      setSaveStatus('saving');
      setLastSavedText('Saving…');
      setSaveErrorDetail(null);

      try {
        await storageService.saveBook(book);
        // Only clear from dirty map if no newer revision arrived while saving.
        if (pendingBooksRef.current.get(book.id) === book) {
          pendingBooksRef.current.delete(book.id);
        }
        setSaveStatus('saved');
        setLastSavedText(successLabel);
        return true;
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        console.error(`[${APP_CONFIG.identity.appName}] Failed to save book:`, err);
        pendingBooksRef.current.set(book.id, book);
        setSaveStatus('error');
        setLastSavedText('Save failed — retry');
        setSaveErrorDetail(detail);
        return false;
      }
    },
    []
  );

  /** Flushes all pending debounced book & settings writes atomically to disk. */
  const flushPendingSave = useCallback(async (): Promise<boolean> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const dirtyBooks = Array.from(pendingBooksRef.current.values());
    const dirtyMeta = pendingMetaRef.current;

    if (dirtyBooks.length === 0 && !dirtyMeta) return true;

    let allOk = true;

    for (const book of dirtyBooks) {
      const ok = await persistBookNow(book, 'Saved locally just now');
      if (!ok) allOk = false;
    }

    if (dirtyMeta) {
      try {
        await storageService.saveMeta(dirtyMeta, true);
        if (pendingMetaRef.current === dirtyMeta) {
          pendingMetaRef.current = null;
        }
      } catch (err) {
        allOk = false;
        console.warn(`[${APP_CONFIG.identity.appName}] Failed to save settings:`, err);
      }
    }

    return allOk;
  }, [persistBookNow]);

  /** Schedules a debounced atomic save after typing stops. */
  const scheduleSave = useCallback(
    (book: NotebookBook) => {
      pendingBooksRef.current.set(book.id, book);
      setSaveStatus('saving');
      setLastSavedText('Saving…');
      setSaveErrorDetail(null);

      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingSave();
      }, AUTO_SAVE_DEBOUNCE_MS);
    },
    [flushPendingSave]
  );

  const updateSettings = useCallback((patch: Partial<NotebookSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      settingsRef.current = next;
      pendingMetaRef.current = next;
      if (patch.soundMuted !== undefined) soundEffects.setMuted(patch.soundMuted);
      void storageService
        .saveMeta(next, true)
        .then(() => {
          if (pendingMetaRef.current === next) pendingMetaRef.current = null;
        })
        .catch((err) => {
          console.warn(`[${APP_CONFIG.identity.appName}] Failed to save settings:`, err);
        });
      return next;
    });
  }, []);

  /** Replaces a book inside React state + latest ref. */
  const commitBookInMemory = useCallback((updatedBook: NotebookBook): NotebookBook[] => {
    const list = booksRef.current;
    const idx = list.findIndex((b) => b.id === updatedBook.id);
    if (idx === -1) return list;
    const nextList = [...list];
    nextList[idx] = updatedBook;
    booksRef.current = nextList;
    setBooks(nextList);
    return nextList;
  }, []);

  /** Bootstraps books, performs schema migration/recovery, daily backup, and font-ready pagination check. */
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      try {
        await storageService.init();
        const meta = await storageService.loadMeta();
        const loadResult = await storageService.loadBooksWithReport();
        let loadedBooks = loadResult.books;

        if (!meta.initialized && loadedBooks.length === 0) {
          loadedBooks = createStarterBooks();
          await storageService.saveAllBooks(loadedBooks);
          await storageService.saveMeta(
            { ...meta.settings, activeBookId: loadedBooks[0].id },
            true
          );
        } else if (loadedBooks.length === 0) {
          const fresh = createNewBook(APP_CONFIG.identity.defaultBookTitle);
          loadedBooks = [fresh];
          await storageService.saveBook(fresh);
          await storageService.saveMeta({ ...meta.settings, activeBookId: fresh.id }, true);
        } else if (!meta.initialized) {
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
            console.warn(`[${APP_CONFIG.identity.appName}] Daily backup skipped:`, err);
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
        setSaveStatus('saved');
        setLastSavedText('Saved locally');
        await refreshStoragePanels(loadedBooks);

        if (loadResult.recoveryNotices.length > 0) {
          const recovered = loadResult.recoveryNotices.filter((n) => n.recovered);
          const unrecovered = loadResult.recoveryNotices.filter((n) => !n.recovered);
          if (recovered.length > 0) {
            showToast(
              `Recovered "${recovered[0].bookId}" from backup (${recovered[0].backupLabel}).`
            );
          } else if (unrecovered.length > 0) {
            showToast(
              `Corrupted file "${unrecovered[0].fileName}" moved to corrupted/ (no backup matched).`
            );
          }
        }

        // Explicitly load ALL bundled handwriting fonts before measuring pagination
        // so fallback system fonts can never cause false page splits on cold start.
        if (typeof document !== 'undefined' && document.fonts?.load) {
          const loads: Promise<unknown>[] = [];
          for (const font of APP_CONFIG.fonts) {
            loads.push(document.fonts.load(`400 ${APP_CONFIG.typography.defaultFontSize}px "${font.label}"`));
            if (font.id === 'caveat' || font.id === 'kalam' || font.id === 'dancing-script') {
              loads.push(document.fonts.load(`700 ${APP_CONFIG.typography.defaultFontSize}px "${font.label}"`));
            }
          }
          await Promise.allSettled(loads);
          await document.fonts.ready;
        }
        if (cancelled) return;

        let paginationChanged = false;
        const checkedBooks: NotebookBook[] = [];
        for (const book of booksRef.current) {
          const paged = paginateWholeBook(book.pages, domPageMeasurer);
          if (paged.changed) {
            paginationChanged = true;
            const updated: NotebookBook = {
              ...book,
              pages: paged.pages,
              currentPageIndex: Math.min(book.currentPageIndex, paged.pages.length - 1),
              currentSpreadIndex: Math.floor(
                Math.min(book.currentPageIndex, paged.pages.length - 1) / 2
              ),
              updatedAt: new Date().toISOString(),
            };
            checkedBooks.push(updated);
            await persistBookNow(updated, 'Saved locally');
          } else {
            checkedBooks.push(book);
          }
        }
        if (paginationChanged && !cancelled) {
          booksRef.current = checkedBooks;
          setBooks(checkedBooks);
        }
      } catch (err) {
        console.error(`[${APP_CONFIG.identity.appName}] Startup error:`, err);
        const detail = err instanceof Error ? err.message : String(err);
        const fallback = createStarterBooks();
        if (!cancelled) {
          setBooks(fallback);
          setActiveBookId(fallback[0].id);
          booksRef.current = fallback;
          activeBookIdRef.current = fallback[0].id;
          setSaveStatus('error');
          setLastSavedText('Storage read warning');
          setSaveErrorDetail(detail);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
    };
  }, [persistBookNow, refreshStoragePanels, showToast]);

  /** Flush pending saves reliably on Tauri window close, exit, pagehide, and unload. */
  useEffect(() => {
    const flushSyncFallback = () => {
      if (pendingBooksRef.current.size > 0 || pendingMetaRef.current) {
        void flushPendingSave();
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushSyncFallback();
      }
    };

    window.addEventListener('beforeunload', flushSyncFallback);
    window.addEventListener('pagehide', flushSyncFallback);
    document.addEventListener('visibilitychange', onVisibilityChange);

    let unlistenClose: (() => void) | null = null;
    let closingNow = false;

    if (isTauriRuntime()) {
      void import('@tauri-apps/api/window')
        .then(async ({ getCurrentWindow }) => {
          const appWindow = getCurrentWindow();
          unlistenClose = await appWindow.onCloseRequested(async (event) => {
            if (closingNow) return;
            if (pendingBooksRef.current.size > 0 || pendingMetaRef.current) {
              event.preventDefault();
              closingNow = true;
              try {
                await flushPendingSave();
              } finally {
                await appWindow.destroy();
              }
            }
          });
        })
        .catch((err) => {
          console.warn(`[${APP_CONFIG.identity.appName}] Close listener unavailable:`, err);
        });
    }

    return () => {
      window.removeEventListener('beforeunload', flushSyncFallback);
      window.removeEventListener('pagehide', flushSyncFallback);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (unlistenClose) unlistenClose();
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (flipTimerRef.current !== null) window.clearTimeout(flipTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, [flushPendingSave]);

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

  /** Ensures an even page count when opening the fullscreen two-page spread. */
  const ensureSpreadPair = useCallback((book: NotebookBook): NotebookBook => {
    if (book.pages.length % 2 === 0) return book;
    const last = book.pages[book.pages.length - 1];
    const extra = createBlankPage(book.pages.length + 1, {
      font: last?.font ?? DEFAULT_FONT_ID,
      fontSize: last?.fontSize ?? DEFAULT_FONT_SIZE,
      inkColor: last?.inkColor ?? DEFAULT_INK_ID,
      headingInk: APP_CONFIG.typography.headingInk,
    });
    return {
      ...book,
      pages: [...book.pages, extra],
      updatedAt: new Date().toISOString(),
    };
  }, []);

  const toggleFullscreen = useCallback(
    async (forceState?: boolean) => {
      if (isFlippingRef.current) return;
      const next = forceState ?? !isFullscreenRef.current;

      if (next) {
        const current = booksRef.current.find((b) => b.id === activeBookIdRef.current);
        if (current && current.pages.length % 2 === 1) {
          const paired = ensureSpreadPair(current);
          commitBookInMemory(paired);
          void persistBookNow(paired, 'Saved locally');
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
          console.warn(`[${APP_CONFIG.identity.appName}] Tauri fullscreen failed:`, err);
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
    [commitBookInMemory, ensureSpreadPair, persistBookNow]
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

  const focusedPage = useMemo(() => {
    if (!activeBook) return null;
    if (!isFullscreen) return activeSinglePage;
    return activeSide === 'right' && rightSpreadPage ? rightSpreadPage : leftSpreadPage;
  }, [activeBook, activeSide, activeSinglePage, isFullscreen, leftSpreadPage, rightSpreadPage]);

  /** Whether forward navigation is permitted (never creates a second blank trailing page). */
  const canGoNext = useMemo(() => {
    if (!activeBook) return false;
    if (isFullscreen) {
      const lastSpread = Math.floor((activeBook.pages.length - 1) / 2);
      if (currentSpreadIndex < lastSpread) return true;
      return !isTrailingPageBlank(activeBook.pages, true);
    }
    if (currentPageIndex < activeBook.pages.length - 1) return true;
    return !isTrailingPageBlank(activeBook.pages, false);
  }, [activeBook, currentPageIndex, currentSpreadIndex, isFullscreen]);

  const canGoBack = useMemo(() => {
    return isFullscreen ? currentSpreadIndex > 0 : currentPageIndex > 0;
  }, [currentPageIndex, currentSpreadIndex, isFullscreen]);

  const isFlipping = Boolean(flipTransition);

  /** Triggers a manual 3D flip overlay that locks repeated navigation until complete. */
  const startFlipAnimation = useCallback((transition: Omit<FlipTransition, 'token'>) => {
    if (flipTimerRef.current !== null) window.clearTimeout(flipTimerRef.current);
    flipTokenRef.current += 1;
    isFlippingRef.current = true;
    soundEffects.playPageFlip(transition.direction);
    setFlipTransition({ ...transition, token: flipTokenRef.current });
    flipTimerRef.current = window.setTimeout(() => {
      isFlippingRef.current = false;
      setFlipTransition(null);
      flipTimerRef.current = null;
    }, PAGE_FLIP_DURATION_MS);
  }, []);

  /** Navigates backward one page (windowed) or one full spread (fullscreen). */
  const goBack = useCallback(() => {
    if (isFlippingRef.current) return;
    const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
    if (!book) return;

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
      commitBookInMemory(updated);
      setActiveSide('left');
      void persistBookNow(updated, 'Saved locally');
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
    commitBookInMemory(updated);
    void persistBookNow(updated, 'Saved locally');
  }, [commitBookInMemory, flushPendingSave, persistBookNow, startFlipAnimation]);

  /**
   * Navigates forward one page (windowed) or one spread (fullscreen).
   * Auto-creates a blank page/spread past the end ONLY if the trailing page/spread
   * already contains content — never spawns consecutive blank trailing pages.
   */
  const goNext = useCallback(() => {
    if (isFlippingRef.current) return;
    const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
    if (!book) return;

    const lastStyle = book.pages[book.pages.length - 1];
    const styleSeed = {
      font: lastStyle?.font ?? DEFAULT_FONT_ID,
      fontSize: clampFontSize(lastStyle?.fontSize ?? DEFAULT_FONT_SIZE),
      inkColor: lastStyle?.inkColor ?? DEFAULT_INK_ID,
      headingInk: APP_CONFIG.typography.headingInk,
    };

    if (isFullscreenRef.current) {
      const curSpread = Math.floor(book.currentPageIndex / 2);
      const nextSpread = curSpread + 1;
      const nextLeftIdx = nextSpread * 2;
      const needsNewSpread = nextLeftIdx >= book.pages.length;

      if (needsNewSpread && isTrailingPageBlank(book.pages, true)) {
        return;
      }

      void flushPendingSave();
      const nextPages = [...book.pages];
      while (nextPages.length <= nextLeftIdx + 1) {
        nextPages.push(createBlankPage(nextPages.length + 1, styleSeed));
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
      commitBookInMemory(updated);
      setActiveSide('left');
      void persistBookNow(updated, needsNewSpread ? 'New spread added' : 'Saved locally');
      return;
    }

    const targetIdx = book.currentPageIndex + 1;
    const needsNewPage = targetIdx >= book.pages.length;

    if (needsNewPage && isTrailingPageBlank(book.pages, false)) {
      return;
    }

    void flushPendingSave();
    const nextPages = [...book.pages];
    if (needsNewPage) {
      nextPages.push(createBlankPage(nextPages.length + 1, styleSeed));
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
    commitBookInMemory(updated);
    void persistBookNow(updated, needsNewPage ? 'New page added' : 'Saved locally');
  }, [commitBookInMemory, flushPendingSave, persistBookNow, startFlipAnimation]);

  /** Updates page metadata/body cleanly and schedules debounced atomic save. */
  const updatePageById = useCallback(
    (
      pageId: string,
      patch: Partial<NotebookPage>,
      recordHistory = false,
      caretPos: number | null = null
    ) => {
      const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
      if (!book) return;
      const pIdx = book.pages.findIndex((p) => p.id === pageId);
      if (pIdx === -1) return;

      if (recordHistory) {
        pushHistory(book, pageId, caretPos, false);
      }

      const existing = book.pages[pIdx];
      const nextPatch: Partial<NotebookPage> = {
        ...patch,
        ...(patch.fontSize !== undefined ? { fontSize: clampFontSize(patch.fontSize) } : {}),
      };

      const nextPages = [...book.pages];
      nextPages[pIdx] = {
        ...existing,
        ...nextPatch,
        updatedAt: new Date().toISOString(),
      };

      const updatedBook: NotebookBook = {
        ...book,
        pages: nextPages,
        updatedAt: new Date().toISOString(),
      };
      commitBookInMemory(updatedBook);
      scheduleSave(updatedBook);
    },
    [commitBookInMemory, pushHistory, scheduleSave]
  );

  /** Updates body HTML directly from ProseMirror with accurate caret history. */
  const updatePageBody = useCallback(
    (pageId: string, html: string, caretPos: number, recordImmediate: boolean) => {
      const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
      if (!book) return;
      const pIdx = book.pages.findIndex((p) => p.id === pageId);
      if (pIdx === -1) return;

      pushHistory(book, pageId, caretPos, recordImmediate);

      const nextPages = [...book.pages];
      nextPages[pIdx] = {
        ...nextPages[pIdx],
        bodyHtmlOrBlocks: html,
        updatedAt: new Date().toISOString(),
      };

      const updatedBook: NotebookBook = {
        ...book,
        pages: nextPages,
        updatedAt: new Date().toISOString(),
      };
      commitBookInMemory(updatedBook);
      scheduleSave(updatedBook);
    },
    [commitBookInMemory, pushHistory, scheduleSave]
  );

  /**
   * Cascades overflowing content from `pageId` forward across subsequent pages,
   * creating new pages if needed, while preserving formatting and caret position.
   */
  const handlePageOverflow = useCallback(
    (pageId: string, html: string, caretPos: number) => {
      const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
      if (!book) return;
      const pIdx = book.pages.findIndex((p) => p.id === pageId);
      if (pIdx === -1) return;

      const workingPages = clonePages(book.pages);
      workingPages[pIdx] = {
        ...workingPages[pIdx],
        bodyHtmlOrBlocks: html,
        updatedAt: new Date().toISOString(),
      };

      const res = paginateForwardFromIndex(workingPages, pIdx, caretPos, domPageMeasurer);
      if (!res.changed) return;

      // Ensure even page pair when in fullscreen spread view.
      let finalPages = res.pages;
      if (isFullscreenRef.current && finalPages.length % 2 === 1) {
        const last = finalPages[finalPages.length - 1];
        finalPages = [
          ...finalPages,
          createBlankPage(finalPages.length + 1, {
            font: last.font,
            fontSize: last.fontSize,
            inkColor: last.inkColor,
            headingInk: APP_CONFIG.typography.headingInk,
          }),
        ];
      }

      const targetIdx = Math.max(0, Math.min(finalPages.length - 1, res.focusTarget.pageIndex));
      const updatedBook: NotebookBook = {
        ...book,
        pages: finalPages,
        currentPageIndex: isFullscreenRef.current
          ? Math.floor(targetIdx / 2) * 2
          : targetIdx,
        currentSpreadIndex: Math.floor(targetIdx / 2),
        updatedAt: new Date().toISOString(),
      };

      commitBookInMemory(updatedBook);
      if (isFullscreenRef.current) {
        setActiveSide(targetIdx % 2 === 1 ? 'right' : 'left');
      }
      if (res.focusTarget.pageId !== pageId) {
        soundEffects.playPageFlip('forward');
      }
      queueFocus(res.focusTarget.pageId, res.focusTarget.caretPos);
      scheduleSave(updatedBook);
    },
    [commitBookInMemory, queueFocus, scheduleSave]
  );

  /**
   * Handles Backspace at the start of a page: returns focus to the previous page
   * and pulls back text from the current page if it fits.
   */
  const handleBackspaceAtStart = useCallback(
    (pageId: string) => {
      const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
      if (!book) return;
      const pIdx = book.pages.findIndex((p) => p.id === pageId);
      if (pIdx <= 0) return;

      pushHistory(book, pageId, 1, true);

      const res = pullBackFromPage(book.pages, pIdx, domPageMeasurer);
      let finalPages = res.pages;
      if (isFullscreenRef.current && finalPages.length % 2 === 1) {
        const last = finalPages[finalPages.length - 1];
        finalPages = [
          ...finalPages,
          createBlankPage(finalPages.length + 1, {
            font: last.font,
            fontSize: last.fontSize,
            inkColor: last.inkColor,
            headingInk: APP_CONFIG.typography.headingInk,
          }),
        ];
      }

      const targetIdx = Math.max(0, Math.min(finalPages.length - 1, res.focusTarget.pageIndex));
      const updatedBook: NotebookBook = {
        ...book,
        pages: finalPages,
        currentPageIndex: isFullscreenRef.current
          ? Math.floor(targetIdx / 2) * 2
          : targetIdx,
        currentSpreadIndex: Math.floor(targetIdx / 2),
        updatedAt: new Date().toISOString(),
      };

      commitBookInMemory(updatedBook);
      if (isFullscreenRef.current) {
        setActiveSide(targetIdx % 2 === 1 ? 'right' : 'left');
      }
      queueFocus(res.focusTarget.pageId, res.focusTarget.caretPos);
      if (res.changed) {
        scheduleSave(updatedBook);
      }
    },
    [commitBookInMemory, pushHistory, queueFocus, scheduleSave]
  );

  const updateFocusedPage = useCallback(
    (patch: Partial<NotebookPage>, recordHistory = false) => {
      const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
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

  /** Book-level Undo restoring multi-page pagination changes and caret position. */
  const undoFocusedPage = useCallback(() => {
    const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
    if (!book) return false;
    const stack = undoStacksRef.current.get(book.id);
    if (!stack || stack.length === 0) return false;

    const previous = stack.pop()!;
    const redoStack = redoStacksRef.current.get(book.id) ?? [];
    redoStack.push(
      makeHistorySnapshot(
        book,
        focusedPage?.id ?? book.pages[0].id,
        null
      )
    );
    if (redoStack.length > MAX_UNDO_DEPTH) redoStack.shift();
    redoStacksRef.current.set(book.id, redoStack);
    syncHistoryState(book.id);

    const safeIdx = Math.max(0, Math.min(previous.pages.length - 1, previous.currentPageIndex));
    const updatedBook: NotebookBook = {
      ...book,
      pages: clonePages(previous.pages),
      currentPageIndex: safeIdx,
      currentSpreadIndex: Math.floor(safeIdx / 2),
      updatedAt: new Date().toISOString(),
    };
    commitBookInMemory(updatedBook);
    if (isFullscreenRef.current) {
      const pageIdx = updatedBook.pages.findIndex((p) => p.id === previous.activePageId);
      if (pageIdx >= 0) {
        setActiveSide(pageIdx % 2 === 1 ? 'right' : 'left');
      }
    }
    if (previous.caretPos !== null) {
      queueFocus(previous.activePageId, previous.caretPos);
    }
    scheduleSave(updatedBook);
    return true;
  }, [commitBookInMemory, focusedPage?.id, queueFocus, scheduleSave, syncHistoryState]);

  /** Book-level Redo restoring multi-page pagination changes and caret position. */
  const redoFocusedPage = useCallback(() => {
    const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
    if (!book) return false;
    const redoStack = redoStacksRef.current.get(book.id);
    if (!redoStack || redoStack.length === 0) return false;

    const nextSnap = redoStack.pop()!;
    const undoStack = undoStacksRef.current.get(book.id) ?? [];
    undoStack.push(
      makeHistorySnapshot(book, focusedPage?.id ?? book.pages[0].id, null)
    );
    if (undoStack.length > MAX_UNDO_DEPTH) undoStack.shift();
    undoStacksRef.current.set(book.id, undoStack);
    syncHistoryState(book.id);

    const safeIdx = Math.max(0, Math.min(nextSnap.pages.length - 1, nextSnap.currentPageIndex));
    const updatedBook: NotebookBook = {
      ...book,
      pages: clonePages(nextSnap.pages),
      currentPageIndex: safeIdx,
      currentSpreadIndex: Math.floor(safeIdx / 2),
      updatedAt: new Date().toISOString(),
    };
    commitBookInMemory(updatedBook);
    if (isFullscreenRef.current) {
      const pageIdx = updatedBook.pages.findIndex((p) => p.id === nextSnap.activePageId);
      if (pageIdx >= 0) {
        setActiveSide(pageIdx % 2 === 1 ? 'right' : 'left');
      }
    }
    if (nextSnap.caretPos !== null) {
      queueFocus(nextSnap.activePageId, nextSnap.caretPos);
    }
    scheduleSave(updatedBook);
    return true;
  }, [commitBookInMemory, focusedPage?.id, queueFocus, scheduleSave, syncHistoryState]);

  const canUndo = historyState.canUndo;
  const canRedo = historyState.canRedo;

  const toggleBookmark = useCallback(
    async (pageId?: string) => {
      const book = booksRef.current.find((b) => b.id === activeBookIdRef.current);
      if (!book) return;

      const fallbackIdx = isFullscreenRef.current
        ? Math.floor(book.currentPageIndex / 2) * 2 + (activeSideRef.current === 'right' ? 1 : 0)
        : book.currentPageIndex;
      const pIdx = pageId ? book.pages.findIndex((p) => p.id === pageId) : fallbackIdx;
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
      commitBookInMemory(updatedBook);
      await persistBookNow(updatedBook, nextBookmarked ? 'Page bookmarked' : 'Bookmark removed');
    },
    [commitBookInMemory, persistBookNow]
  );

  /* ==========================================================================
   * Book Library Management
   * ======================================================================== */

  const selectBook = useCallback(
    async (bookId: string) => {
      if (bookId === activeBookIdRef.current || isFlippingRef.current) return;
      await flushPendingSave();

      const idx = booksRef.current.findIndex((b) => b.id === bookId);
      if (idx === -1) return;

      let targetBook = booksRef.current[idx];
      if (isFullscreenRef.current && targetBook.pages.length % 2 === 1) {
        targetBook = ensureSpreadPair(targetBook);
        commitBookInMemory(targetBook);
        void persistBookNow(targetBook, 'Saved locally');
      }

      soundEffects.playPageFlip('forward');
      setActiveBookId(bookId);
      activeBookIdRef.current = bookId;
      syncHistoryState(bookId);
      setActiveSide('left');
      updateSettings({ activeBookId: bookId });
    },
    [commitBookInMemory, ensureSpreadPair, flushPendingSave, persistBookNow, syncHistoryState, updateSettings]
  );

  const jumpToBookPage = useCallback(
    async (bookId: string, pageIndex: number) => {
      await flushPendingSave();
      const target = booksRef.current.find((b) => b.id === bookId);
      if (!target) return;

      const clampedIdx = Math.max(0, Math.min(target.pages.length - 1, pageIndex));
      let updated: NotebookBook = {
        ...target,
        currentPageIndex: clampedIdx,
        currentSpreadIndex: Math.floor(clampedIdx / 2),
        updatedAt: new Date().toISOString(),
      };
      if (isFullscreenRef.current && updated.pages.length % 2 === 1) {
        updated = ensureSpreadPair(updated);
      }

      commitBookInMemory(updated);
      soundEffects.playPageFlip('forward');
      setActiveBookId(bookId);
      activeBookIdRef.current = bookId;
      syncHistoryState(bookId);
      setActiveSide(clampedIdx % 2 === 1 && isFullscreenRef.current ? 'right' : 'left');
      updateSettings({ activeBookId: bookId });
      void persistBookNow(updated, 'Saved locally');
    },
    [commitBookInMemory, ensureSpreadPair, flushPendingSave, persistBookNow, syncHistoryState, updateSettings]
  );

  const createBook = useCallback(
    async (title: string) => {
      await flushPendingSave();
      const currentBook = booksRef.current.find((b) => b.id === activeBookIdRef.current);
      const lastPage = currentBook?.pages[currentBook.pages.length - 1];

      const book = createNewBook(title, {
        font: lastPage?.font ?? DEFAULT_FONT_ID,
        fontSize: clampFontSize(lastPage?.fontSize ?? DEFAULT_FONT_SIZE),
        inkColor: lastPage?.inkColor ?? DEFAULT_INK_ID,
      });

      const ok = await persistBookNow(book, 'Book created');
      if (!ok) {
        showToast('Could not save new book to disk.');
        return;
      }

      const nextList = [...booksRef.current, book];
      setBooks(nextList);
      booksRef.current = nextList;

      soundEffects.playPageFlip('forward');
      setActiveBookId(book.id);
      activeBookIdRef.current = book.id;
      syncHistoryState(book.id);
      setActiveSide('left');
      updateSettings({ activeBookId: book.id });
      await refreshStoragePanels(nextList);
      showToast(`Created "${book.title}"`);
    },
    [flushPendingSave, persistBookNow, refreshStoragePanels, showToast, syncHistoryState, updateSettings]
  );

  const renameBook = useCallback(
    async (bookId: string, rawTitle: string) => {
      const title = rawTitle.trim();
      if (!title) return;

      const existing = booksRef.current.find((b) => b.id === bookId);
      if (!existing || existing.title === title) return;

      const updated: NotebookBook = {
        ...existing,
        title,
        updatedAt: new Date().toISOString(),
      };
      commitBookInMemory(updated);
      await persistBookNow(updated, 'Book renamed');
    },
    [commitBookInMemory, persistBookNow]
  );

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
        syncHistoryState(restored.id);
        updateSettings({ activeBookId: restored.id });
      }
      showToast(`Restored "${restored.title}"`);
    },
    [flushPendingSave, refreshStoragePanels, showToast, syncHistoryState, updateSettings]
  );

  const deleteBook = useCallback(
    async (bookId: string) => {
      await flushPendingSave();
      const list = booksRef.current;
      const idx = list.findIndex((b) => b.id === bookId);
      if (idx === -1) return;

      const target = list[idx];
      const trashed = await storageService.moveBookToTrash(target);
      let remaining = list.filter((b) => b.id !== bookId);

      if (remaining.length === 0) {
        const fresh = createNewBook(APP_CONFIG.identity.defaultBookTitle);
        await storageService.saveBook(fresh);
        remaining = [fresh];
      }

      setBooks(remaining);
      booksRef.current = remaining;

      if (activeBookIdRef.current === bookId) {
        const nextActive = remaining[Math.max(0, Math.min(idx, remaining.length - 1))];
        setActiveBookId(nextActive.id);
        activeBookIdRef.current = nextActive.id;
        syncHistoryState(nextActive.id);
        setActiveSide('left');
        updateSettings({ activeBookId: nextActive.id });
      }

      await refreshStoragePanels(remaining);
      showToast(`Moved "${target.title}" to Trash`, 'Undo', () => {
        void restoreTrashedBook(trashed, true);
      });
    },
    [flushPendingSave, refreshStoragePanels, restoreTrashedBook, showToast, syncHistoryState, updateSettings]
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
      undoStacksRef.current.clear();
      redoStacksRef.current.clear();
      setBooks(snapshot.books);
      booksRef.current = snapshot.books;
      setActiveBookId(snapshot.books[0].id);
      activeBookIdRef.current = snapshot.books[0].id;
      syncHistoryState(snapshot.books[0].id);
      setActiveSide('left');
      updateSettings({ activeBookId: snapshot.books[0].id });
      await refreshStoragePanels(snapshot.books);
      showToast(`Restored backup (${snapshot.books.length} books)`);
    },
    [flushPendingSave, refreshStoragePanels, showToast, syncHistoryState, updateSettings]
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
    saveErrorDetail,
    flipTransition,
    isFlipping,
    isFullscreen,
    toast,
    pendingFocus,
    canGoBack,
    canGoNext,
    canUndo,
    canRedo,
    clearPendingFocus,
    dismissToast,
    showToast,
    updateSettings,
    updatePageById,
    updatePageBody,
    handlePageOverflow,
    handleBackspaceAtStart,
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
