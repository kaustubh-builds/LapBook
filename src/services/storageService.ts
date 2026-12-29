import {
  DEFAULT_SETTINGS,
  MAX_BACKUP_SNAPSHOTS,
  STORAGE_ROOT_FOLDER,
  createBlankPage,
  createBookId,
  formatDateStamp,
  toLocalDateKey,
} from '../constants/notebookConfig';
import type {
  BackupSnapshot,
  NotebookBook,
  NotebookPage,
  NotebookSettings,
  StorageInfo,
  StorageMode,
} from '../types/notebook';
import { escapeHtml, htmlToMarkdown, sanitizePageHtml } from '../utils/sanitize';

/**
 * ============================================================================
 * Safe 100% Local Multi-Book Storage Service for LapBook
 * ============================================================================
 * Storage priority:
 *  1. **Tauri v2 Desktop Filesystem** (`Documents/OldBookNotes/`):
 *       - `books/{bookId}.json`        (one self-contained file per Book/Notebook)
 *       - `backups/backup-{date}.json` (rolling daily library snapshots)
 *       - `trash/{bookId}.json`        (soft-deleted books for recovery)
 *       - `settings.json`              (UI prefs & initialization marker)
 *     Every write is **atomic**: content is flushed to a `.tmp` sibling first
 *     and renamed over the target file so power loss cannot corrupt a book.
 *
 *  2. **Browser IndexedDB Fallback** (`lapbook_notebook_db`, v2):
 *     Provides durable offline storage with automatic v1 -> v2 migration of
 *     any legacy single-notebook pages into a book called "My First Notebook".
 *
 *  3. **localStorage Fallback** (only if IndexedDB is blocked).
 * ============================================================================
 */

const BOOKS_DIR = `${STORAGE_ROOT_FOLDER}/books`;
const LEGACY_PAGES_DIR = `${STORAGE_ROOT_FOLDER}/pages`;
const BACKUPS_DIR = `${STORAGE_ROOT_FOLDER}/backups`;
const TRASH_DIR = `${STORAGE_ROOT_FOLDER}/trash`;
const SETTINGS_PATH = `${STORAGE_ROOT_FOLDER}/settings.json`;

/**
 * IndexedDB database configuration.
 * Using a dedicated v2 database (`lapbook_library_db`) avoids `onblocked`
 * upgrade deadlocks whenever another browser tab still holds the legacy
 * `lapbook_notebook_db` (v1) connection open. Legacy pages are read cleanly
 * in read-only mode (no version arg) and migrated once into a Book.
 */
const IDB_NAME = 'lapbook_library_db';
const IDB_LEGACY_NAME = 'lapbook_notebook_db';
const IDB_VERSION = 1;
const STORE_BOOKS = 'books';
const STORE_LEGACY_PAGES = 'pages';
const STORE_TRASH = 'trash';
const STORE_BACKUPS = 'backups';
const STORE_META = 'meta';

/** localStorage tertiary fallback keys. */
const LS_BOOKS_KEY = 'lapbook_books_v2';
const LS_LEGACY_PAGES_KEY = 'lapbook_pages_v1';
const LS_TRASH_KEY = 'lapbook_trash_books_v2';
const LS_BACKUPS_KEY = 'lapbook_backups_v2';
const LS_SETTINGS_KEY = 'lapbook_settings_v2';
const LS_INIT_KEY = 'lapbook_initialized_v2';

interface StoredMeta {
  settings: NotebookSettings;
  initialized: boolean;
}

/** Detects whether the app is running inside the native Tauri v2 WebView. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Strips any unexpected path characters so IDs are 100% filesystem-safe. */
function safeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '');
}

/** Builds a clean filename slug from a book or page title. */
function slugifyTitle(title: string, fallback: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return slug || fallback;
}

/** Normalizes a page object loaded from disk or browser storage. */
function normalizePage(raw: Partial<NotebookPage>, pageNumber: number): NotebookPage {
  const now = new Date().toISOString();
  const ink = raw.inkColor ?? 'blue';
  return {
    id: safeId(raw.id || `pg-${pageNumber}`),
    pageNumber,
    heading:
      typeof raw.heading === 'string' && raw.heading.trim().length > 0
        ? raw.heading
        : `page-${pageNumber}`,
    bodyHtmlOrBlocks:
      typeof raw.bodyHtmlOrBlocks === 'string' ? sanitizePageHtml(raw.bodyHtmlOrBlocks) : '',
    font: raw.font ?? 'caveat',
    fontSize: typeof raw.fontSize === 'number' ? raw.fontSize : 24,
    inkColor: ink,
    headingInk: raw.headingInk ?? 'blue',
    bookmarked: Boolean(raw.bookmarked),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
  };
}

/** Ensures a loaded book always has valid ordered pages and consistent spread indices. */
function normalizeBook(raw: Partial<NotebookBook>, fallbackIdx: number): NotebookBook {
  const now = new Date().toISOString();
  const rawPages = Array.isArray(raw.pages) ? raw.pages : [];
  const pages =
    rawPages.length > 0
      ? rawPages
          .map((p, idx) => normalizePage(p, idx + 1))
          .sort((a, b) => a.pageNumber - b.pageNumber)
          .map((p, idx) => ({ ...p, pageNumber: idx + 1 }))
      : [createBlankPage(1), createBlankPage(2)];

  const maxIdx = Math.max(0, pages.length - 1);
  const rawPageIdx =
    typeof raw.currentPageIndex === 'number'
      ? raw.currentPageIndex
      : typeof raw.currentSpreadIndex === 'number'
      ? raw.currentSpreadIndex * 2
      : 0;
  const currentPageIndex = Math.max(0, Math.min(maxIdx, rawPageIdx));

  return {
    id: safeId(raw.id || `bk-${fallbackIdx}`),
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : `Notebook ${fallbackIdx}`,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
    currentPageIndex,
    currentSpreadIndex: Math.floor(currentPageIndex / 2),
    pages,
    ...(raw.deletedAt ? { deletedAt: raw.deletedAt } : {}),
  };
}

/* ============================================================================
 * Tauri v2 Local Filesystem Backend (`Documents/OldBookNotes/`)
 * ========================================================================== */

async function getTauriFs() {
  return import('@tauri-apps/plugin-fs');
}

async function ensureTauriDirectories(): Promise<void> {
  const { BaseDirectory, mkdir } = await getTauriFs();
  const opts = { baseDir: BaseDirectory.Document, recursive: true };
  await mkdir(STORAGE_ROOT_FOLDER, opts);
  await mkdir(BOOKS_DIR, opts);
  await mkdir(BACKUPS_DIR, opts);
  await mkdir(TRASH_DIR, opts);
}

/**
 * Atomic write helper for Tauri filesystem storage.
 * Writes serialized content to `<targetPath>.tmp`, then renames it into place.
 */
async function atomicWriteTextFile(targetPath: string, content: string): Promise<void> {
  const { BaseDirectory, writeTextFile, rename, remove, exists } = await getTauriFs();
  const tempPath = `${targetPath}.tmp`;
  const docOpt = { baseDir: BaseDirectory.Document };

  try {
    await writeTextFile(tempPath, content, docOpt);
    await rename(tempPath, targetPath, {
      oldPathBaseDir: BaseDirectory.Document,
      newPathBaseDir: BaseDirectory.Document,
    });
  } catch (err) {
    try {
      if (await exists(tempPath, docOpt)) {
        await remove(tempPath, docOpt);
      }
    } catch {
      // Ignore cleanup error and rethrow original failure.
    }
    throw err;
  }
}

async function tauriReadJsonDir<T>(
  dirPath: string,
  filterFn: (name: string) => boolean
): Promise<T[]> {
  const { BaseDirectory, readDir, readTextFile, exists } = await getTauriFs();
  if (!(await exists(dirPath, { baseDir: BaseDirectory.Document }))) {
    return [];
  }

  const entries = await readDir(dirPath, { baseDir: BaseDirectory.Document });
  const results: T[] = [];

  for (const entry of entries) {
    if (!entry.name || !filterFn(entry.name)) continue;
    try {
      const text = await readTextFile(`${dirPath}/${entry.name}`, {
        baseDir: BaseDirectory.Document,
      });
      results.push(JSON.parse(text) as T);
    } catch (err) {
      console.warn(`[LapBook] Skipping unreadable file ${dirPath}/${entry.name}:`, err);
    }
  }

  return results;
}

/* ============================================================================
 * Browser IndexedDB Fallback Backend (v2 with automatic v1 migration)
 * ========================================================================== */

let idbPromise: Promise<IDBDatabase> | null = null;
let idbUnavailable = false;

function openIndexedDb(): Promise<IDBDatabase> {
  if (idbUnavailable || typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable'));
  }

  if (!idbPromise) {
    idbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let settled = false;
      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        idbUnavailable = true;
        idbPromise = null;
        reject(err instanceof Error ? err : new Error('Failed to open IndexedDB'));
      };

      // Safety guard ensures the splash screen can never hang indefinitely.
      const timeoutId = window.setTimeout(() => {
        fail(new Error('IndexedDB open timed out'));
      }, 2000);

      const request = indexedDB.open(IDB_NAME, IDB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_BOOKS)) {
          db.createObjectStore(STORE_BOOKS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_TRASH)) {
          db.createObjectStore(STORE_TRASH, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
          db.createObjectStore(STORE_BACKUPS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META);
        }
      };

      request.onblocked = () => {
        fail(new Error('IndexedDB open blocked by another tab'));
      };

      request.onsuccess = () => {
        if (settled) {
          request.result.close();
          return;
        }
        settled = true;
        window.clearTimeout(timeoutId);
        const db = request.result;
        // Close cleanly if a newer version of LapBook ever upgrades this DB in another tab.
        db.onversionchange = () => {
          db.close();
          idbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        fail(request.error ?? new Error('Failed to open IndexedDB'));
      };
    });
  }

  return idbPromise;
}

/**
 * Reads any pages from the legacy `lapbook_notebook_db` database WITHOUT
 * requesting a version upgrade so open v1 tabs never block migration.
 */
async function readLegacyIndexedDbPages(): Promise<NotebookPage[]> {
  if (typeof indexedDB === 'undefined') return [];

  return new Promise<NotebookPage[]>((resolve) => {
    let settled = false;
    const done = (pages: NotebookPage[]) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(pages);
    };

    const timer = window.setTimeout(() => done([]), 1200);

    try {
      // Check `indexedDB.databases()` first when available so we don't create an empty legacy DB.
      const openLegacy = () => {
        const req = indexedDB.open(IDB_LEGACY_NAME);
        req.onerror = () => done([]);
        req.onblocked = () => done([]);
        req.onsuccess = () => {
          const legacyDb = req.result;
          if (!legacyDb.objectStoreNames.contains(STORE_LEGACY_PAGES)) {
            legacyDb.close();
            done([]);
            return;
          }
          try {
            const tx = legacyDb.transaction(STORE_LEGACY_PAGES, 'readonly');
            const getReq = tx.objectStore(STORE_LEGACY_PAGES).getAll();
            getReq.onsuccess = () => {
              const rows = Array.isArray(getReq.result) ? (getReq.result as NotebookPage[]) : [];
              legacyDb.close();
              done(rows);
            };
            getReq.onerror = () => {
              legacyDb.close();
              done([]);
            };
          } catch {
            legacyDb.close();
            done([]);
          }
        };
      };

      if (typeof indexedDB.databases === 'function') {
        void indexedDB
          .databases()
          .then((list) => {
            if (list.some((info) => info.name === IDB_LEGACY_NAME)) {
              openLegacy();
            } else {
              done([]);
            }
          })
          .catch(() => done([]));
      } else {
        openLegacy();
      }
    } catch {
      done([]);
    }
  });
}

function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve([]);
      return;
    }
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

function idbPut<T>(db: IDBDatabase, storeName: string, value: T, key?: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    if (key !== undefined) store.put(value, key);
    else store.put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve();
      return;
    }
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbClear(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve();
      return;
    }
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbGetKey<T>(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

/* ============================================================================
 * localStorage Tertiary Fallback Helpers
 * ========================================================================== */

function lsRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function lsWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`[LapBook] localStorage write failed for ${key}:`, err);
  }
}

/* ============================================================================
 * Unified Multi-Book Storage Service API
 * ========================================================================== */

export class StorageService {
  private mode: StorageMode = isTauriRuntime() ? 'tauri-fs' : 'indexeddb';
  private initialized = false;

  async init(): Promise<StorageMode> {
    if (this.initialized) return this.mode;

    if (isTauriRuntime()) {
      try {
        await ensureTauriDirectories();
        this.mode = 'tauri-fs';
        this.initialized = true;
        return this.mode;
      } catch (err) {
        console.warn('[LapBook] Tauri FS init failed, falling back to browser storage:', err);
      }
    }

    try {
      await openIndexedDb();
      this.mode = 'indexeddb';
    } catch {
      this.mode = 'localstorage';
    }

    this.initialized = true;
    return this.mode;
  }

  getMode(): StorageMode {
    return this.mode;
  }

  getLocationLabel(): string {
    if (this.mode === 'tauri-fs') return `Documents/${STORAGE_ROOT_FOLDER}/books/`;
    if (this.mode === 'indexeddb') return `Browser IndexedDB (${IDB_NAME})`;
    return 'Browser localStorage (Fallback)';
  }

  /** Loads UI settings plus whether starter books have already been seeded. */
  async loadMeta(): Promise<StoredMeta> {
    await this.init();

    if (this.mode === 'tauri-fs') {
      const { BaseDirectory, exists, readTextFile } = await getTauriFs();
      if (!(await exists(SETTINGS_PATH, { baseDir: BaseDirectory.Document }))) {
        return { settings: { ...DEFAULT_SETTINGS }, initialized: false };
      }
      try {
        const parsed = JSON.parse(
          await readTextFile(SETTINGS_PATH, { baseDir: BaseDirectory.Document })
        ) as Partial<StoredMeta & NotebookSettings & { activePageId?: string }>;
        return {
          settings: {
            ...DEFAULT_SETTINGS,
            ...(parsed.settings ?? {}),
            ...(parsed.activeBookId ? { activeBookId: parsed.activeBookId } : {}),
          },
          initialized: Boolean(parsed.initialized),
        };
      } catch {
        return { settings: { ...DEFAULT_SETTINGS }, initialized: false };
      }
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      const settings = await idbGetKey<Partial<NotebookSettings>>(db, STORE_META, 'settings');
      const initialized = await idbGetKey<boolean>(db, STORE_META, 'books_initialized');
      return {
        settings: { ...DEFAULT_SETTINGS, ...(settings ?? {}) },
        initialized: Boolean(initialized),
      };
    }

    return {
      settings: { ...DEFAULT_SETTINGS, ...lsRead<Partial<NotebookSettings>>(LS_SETTINGS_KEY, {}) },
      initialized: lsRead<boolean>(LS_INIT_KEY, false),
    };
  }

  async saveMeta(settings: NotebookSettings, initialized = true): Promise<void> {
    await this.init();

    if (this.mode === 'tauri-fs') {
      const payload: StoredMeta = { settings, initialized };
      await atomicWriteTextFile(SETTINGS_PATH, JSON.stringify(payload, null, 2));
      return;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, STORE_META, settings, 'settings');
      await idbPut(db, STORE_META, initialized, 'books_initialized');
      return;
    }

    lsWrite(LS_SETTINGS_KEY, settings);
    lsWrite(LS_INIT_KEY, initialized);
  }

  /**
   * Loads all active books ordered by creation time.
   * Automatically migrates any legacy single-notebook `pages/` into a new
   * `"My First Notebook"` book file if `books/` is empty.
   */
  async loadBooks(): Promise<NotebookBook[]> {
    await this.init();
    let rawBooks: NotebookBook[] = [];

    if (this.mode === 'tauri-fs') {
      rawBooks = await tauriReadJsonDir<NotebookBook>(
        BOOKS_DIR,
        (name) => name.endsWith('.json') && !name.endsWith('.tmp')
      );

      // One-time migration from legacy `pages/page-*.json`.
      if (rawBooks.length === 0) {
        const legacyPages = await tauriReadJsonDir<NotebookPage>(
          LEGACY_PAGES_DIR,
          (name) => name.startsWith('page-') && name.endsWith('.json')
        );
        if (legacyPages.length > 0) {
          const migrated = this.wrapLegacyPagesIntoBook(legacyPages);
          await this.saveBook(migrated);
          rawBooks = [migrated];
        }
      }
    } else if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      rawBooks = await idbGetAll<NotebookBook>(db, STORE_BOOKS);

      // One-time non-blocking migration from legacy `lapbook_notebook_db` v1 `pages` store.
      if (rawBooks.length === 0) {
        const legacyPages = await readLegacyIndexedDbPages();
        if (legacyPages.length > 0) {
          const migrated = this.wrapLegacyPagesIntoBook(legacyPages);
          await idbPut(db, STORE_BOOKS, migrated);
          rawBooks = [migrated];
        }
      }
    } else {
      rawBooks = lsRead<NotebookBook[]>(LS_BOOKS_KEY, []);
      if (rawBooks.length === 0) {
        const legacyPages = lsRead<NotebookPage[]>(LS_LEGACY_PAGES_KEY, []);
        if (legacyPages.length > 0) {
          const migrated = this.wrapLegacyPagesIntoBook(legacyPages);
          lsWrite(LS_BOOKS_KEY, [migrated]);
          rawBooks = [migrated];
        }
      }
    }

    return rawBooks
      .map((book, idx) => normalizeBook(book, idx + 1))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** Helper converting legacy flat pages into a complete even-length book. */
  private wrapLegacyPagesIntoBook(legacyPages: NotebookPage[]): NotebookBook {
    const pages = legacyPages
      .map((p, idx) => normalizePage(p, idx + 1))
      .sort((a, b) => a.pageNumber - b.pageNumber)
      .map((p, idx) => ({ ...p, pageNumber: idx + 1 }));

    // Ensure at least 2 pages so fullscreen spreads open cleanly right away.
    if (pages.length % 2 === 1) {
      const last = pages[pages.length - 1];
      pages.push(
        createBlankPage(pages.length + 1, {
          font: last.font,
          fontSize: last.fontSize,
          inkColor: last.inkColor,
          headingInk: last.inkColor,
        })
      );
    }

    const now = new Date().toISOString();
    return {
      id: createBookId(),
      title: 'My First Notebook',
      createdAt: pages[0]?.createdAt ?? now,
      updatedAt: now,
      currentPageIndex: 0,
      currentSpreadIndex: 0,
      pages,
    };
  }

  /** Atomically writes a single book to `books/{bookId}.json` (or browser fallback). */
  async saveBook(book: NotebookBook): Promise<void> {
    await this.init();
    const cleanBook = normalizeBook(book, 1);

    if (this.mode === 'tauri-fs') {
      await atomicWriteTextFile(
        `${BOOKS_DIR}/${cleanBook.id}.json`,
        JSON.stringify(cleanBook, null, 2)
      );
      return;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, STORE_BOOKS, cleanBook);
      return;
    }

    const books = lsRead<NotebookBook[]>(LS_BOOKS_KEY, []);
    const idx = books.findIndex((b) => b.id === cleanBook.id);
    if (idx >= 0) books[idx] = cleanBook;
    else books.push(cleanBook);
    lsWrite(LS_BOOKS_KEY, books);
  }

  async saveAllBooks(books: NotebookBook[]): Promise<void> {
    await this.init();
    if (this.mode === 'tauri-fs') {
      for (const book of books) {
        await this.saveBook(book);
      }
      return;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbClear(db, STORE_BOOKS);
      for (const book of books) {
        await idbPut(db, STORE_BOOKS, normalizeBook(book, 1));
      }
      return;
    }

    lsWrite(
      LS_BOOKS_KEY,
      books.map((b, i) => normalizeBook(b, i + 1))
    );
  }

  /** Soft-deletes a book safely into `trash/{bookId}.json` for one-click recovery. */
  async moveBookToTrash(book: NotebookBook): Promise<NotebookBook> {
    await this.init();
    const trashed: NotebookBook = {
      ...normalizeBook(book, 1),
      deletedAt: new Date().toISOString(),
    };

    if (this.mode === 'tauri-fs') {
      const { BaseDirectory, exists, remove } = await getTauriFs();
      // Always write into trash FIRST so failure cannot lose a book.
      await atomicWriteTextFile(
        `${TRASH_DIR}/${trashed.id}.json`,
        JSON.stringify(trashed, null, 2)
      );
      const activePath = `${BOOKS_DIR}/${trashed.id}.json`;
      if (await exists(activePath, { baseDir: BaseDirectory.Document })) {
        await remove(activePath, { baseDir: BaseDirectory.Document });
      }
      return trashed;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, STORE_TRASH, trashed);
      await idbDelete(db, STORE_BOOKS, trashed.id);
      return trashed;
    }

    const books = lsRead<NotebookBook[]>(LS_BOOKS_KEY, []).filter((b) => b.id !== trashed.id);
    const trash = lsRead<NotebookBook[]>(LS_TRASH_KEY, []).filter((b) => b.id !== trashed.id);
    trash.unshift(trashed);
    lsWrite(LS_BOOKS_KEY, books);
    lsWrite(LS_TRASH_KEY, trash);
    return trashed;
  }

  /** Lists soft-deleted books newest-first (ignoring legacy single-page trash items). */
  async loadTrash(): Promise<NotebookBook[]> {
    await this.init();
    let items: Array<Partial<NotebookBook>> = [];

    if (this.mode === 'tauri-fs') {
      items = await tauriReadJsonDir<Partial<NotebookBook>>(
        TRASH_DIR,
        (name) => name.endsWith('.json') && !name.endsWith('.tmp')
      );
    } else if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      items = await idbGetAll<Partial<NotebookBook>>(db, STORE_TRASH);
    } else {
      items = lsRead<Array<Partial<NotebookBook>>>(LS_TRASH_KEY, []);
    }

    return items
      .filter((item): item is NotebookBook => Array.isArray(item.pages))
      .map((b, i) => normalizeBook(b, i + 1))
      .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));
  }

  /** Restores a trashed book safely back into `books/`. */
  async restoreBookFromTrash(book: NotebookBook): Promise<NotebookBook> {
    await this.init();
    const { deletedAt: _removed, ...rest } = book;
    const restored: NotebookBook = {
      ...normalizeBook(rest, 1),
      updatedAt: new Date().toISOString(),
    };

    if (this.mode === 'tauri-fs') {
      const { BaseDirectory, exists, remove } = await getTauriFs();
      await atomicWriteTextFile(
        `${BOOKS_DIR}/${restored.id}.json`,
        JSON.stringify(restored, null, 2)
      );
      const trashPath = `${TRASH_DIR}/${restored.id}.json`;
      if (await exists(trashPath, { baseDir: BaseDirectory.Document })) {
        await remove(trashPath, { baseDir: BaseDirectory.Document });
      }
      return restored;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, STORE_BOOKS, restored);
      await idbDelete(db, STORE_TRASH, restored.id);
      return restored;
    }

    const trash = lsRead<NotebookBook[]>(LS_TRASH_KEY, []).filter((b) => b.id !== restored.id);
    const books = lsRead<NotebookBook[]>(LS_BOOKS_KEY, []);
    books.push(restored);
    lsWrite(LS_TRASH_KEY, trash);
    lsWrite(LS_BOOKS_KEY, books);
    return restored;
  }

  async permanentlyDeleteTrashBook(bookId: string): Promise<void> {
    await this.init();
    const id = safeId(bookId);

    if (this.mode === 'tauri-fs') {
      const { BaseDirectory, exists, remove } = await getTauriFs();
      const trashPath = `${TRASH_DIR}/${id}.json`;
      if (await exists(trashPath, { baseDir: BaseDirectory.Document })) {
        await remove(trashPath, { baseDir: BaseDirectory.Document });
      }
      return;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbDelete(db, STORE_TRASH, id);
      return;
    }

    lsWrite(
      LS_TRASH_KEY,
      lsRead<NotebookBook[]>(LS_TRASH_KEY, []).filter((b) => b.id !== id)
    );
  }

  async emptyTrash(): Promise<void> {
    const items = await this.loadTrash();
    for (const item of items) {
      await this.permanentlyDeleteTrashBook(item.id);
    }
  }

  /** Loads rolling library backup snapshots newest-first. */
  async loadBackups(): Promise<BackupSnapshot[]> {
    await this.init();
    let rawList: Array<Partial<BackupSnapshot & { pages?: NotebookPage[] }>> = [];

    if (this.mode === 'tauri-fs') {
      rawList = await tauriReadJsonDir<Partial<BackupSnapshot & { pages?: NotebookPage[] }>>(
        BACKUPS_DIR,
        (name) => name.startsWith('backup-') && name.endsWith('.json')
      );
    } else if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      rawList = await idbGetAll<Partial<BackupSnapshot & { pages?: NotebookPage[] }>>(
        db,
        STORE_BACKUPS
      );
    } else {
      rawList = lsRead<Array<Partial<BackupSnapshot & { pages?: NotebookPage[] }>>>(
        LS_BACKUPS_KEY,
        []
      );
    }

    // Upgrade legacy single-notebook backups seamlessly in-memory for recovery.
    return rawList
      .map((snap): BackupSnapshot | null => {
        if (!snap.id || !snap.createdAt) return null;
        if (Array.isArray(snap.books)) {
          const books = snap.books.map((b, i) => normalizeBook(b, i + 1));
          return {
            id: snap.id,
            label: snap.label || `Backup — ${formatDateStamp(snap.createdAt)}`,
            createdAt: snap.createdAt,
            bookCount: books.length,
            totalPages: books.reduce((sum, b) => sum + b.pages.length, 0),
            books,
          };
        }
        if (Array.isArray(snap.pages) && snap.pages.length > 0) {
          const wrapped = this.wrapLegacyPagesIntoBook(snap.pages);
          return {
            id: snap.id,
            label: `${snap.label || 'Legacy backup'} (single book)`,
            createdAt: snap.createdAt,
            bookCount: 1,
            totalPages: wrapped.pages.length,
            books: [wrapped],
          };
        }
        return null;
      })
      .filter((s): s is BackupSnapshot => s !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Saves a rolling daily (or manual timestamped) backup snapshot of all books. */
  async createBackup(books: NotebookBook[], manual = false): Promise<BackupSnapshot> {
    await this.init();
    const now = new Date();
    const dateKey = toLocalDateKey(now);
    const timeKey = `${String(now.getHours()).padStart(2, '0')}${String(
      now.getMinutes()
    ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;

    const id = manual ? `manual-${dateKey}-${timeKey}` : dateKey;
    const totalPages = books.reduce((sum, b) => sum + b.pages.length, 0);
    const snapshot: BackupSnapshot = {
      id,
      label: manual
        ? `Manual snapshot — ${formatDateStamp(now.toISOString())} ${now.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })}`
        : `Daily backup — ${formatDateStamp(now.toISOString())}`,
      createdAt: now.toISOString(),
      bookCount: books.length,
      totalPages,
      books,
    };

    if (this.mode === 'tauri-fs') {
      await atomicWriteTextFile(
        `${BACKUPS_DIR}/backup-${id}.json`,
        JSON.stringify(snapshot, null, 2)
      );
      const all = await this.loadBackups();
      if (all.length > MAX_BACKUP_SNAPSHOTS) {
        const { BaseDirectory, remove } = await getTauriFs();
        for (const old of all.slice(MAX_BACKUP_SNAPSHOTS)) {
          try {
            await remove(`${BACKUPS_DIR}/backup-${safeId(old.id)}.json`, {
              baseDir: BaseDirectory.Document,
            });
          } catch {
            // Non-critical pruning error
          }
        }
      }
      return snapshot;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, STORE_BACKUPS, snapshot);
      const all = await this.loadBackups();
      for (const old of all.slice(MAX_BACKUP_SNAPSHOTS)) {
        await idbDelete(db, STORE_BACKUPS, old.id);
      }
      return snapshot;
    }

    const list = lsRead<BackupSnapshot[]>(LS_BACKUPS_KEY, []).filter((b) => b.id !== id);
    list.unshift(snapshot);
    lsWrite(LS_BACKUPS_KEY, list.slice(0, MAX_BACKUP_SNAPSHOTS));
    return snapshot;
  }

  async getStorageInfo(bookCount: number, pageCount: number): Promise<StorageInfo> {
    await this.init();
    const [backups, trash] = await Promise.all([this.loadBackups(), this.loadTrash()]);
    return {
      mode: this.mode,
      locationLabel: this.getLocationLabel(),
      bookCount,
      pageCount,
      backupCount: backups.length,
      trashCount: trash.length,
    };
  }

  /* ==========================================================================
   * Export Helpers (Single Page, Current Book, Full Library)
   * ======================================================================== */

  private async saveTextExport(
    filename: string,
    content: string,
    extension: string,
    filterName: string
  ): Promise<boolean> {
    if (isTauriRuntime()) {
      try {
        const { save } = await import('@tauri-apps/plugin-dialog');
        const { writeTextFile } = await getTauriFs();
        const selectedPath = await save({
          defaultPath: filename,
          filters: [{ name: filterName, extensions: [extension] }],
        });
        if (!selectedPath) return false;
        await writeTextFile(selectedPath, content);
        return true;
      } catch (err) {
        console.warn('[LapBook] Native save dialog failed, using browser download:', err);
      }
    }

    const mime =
      extension === 'json'
        ? 'application/json;charset=utf-8'
        : 'text/markdown;charset=utf-8';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return true;
  }

  async exportPageAsMarkdown(bookTitle: string, page: NotebookPage): Promise<boolean> {
    const heading = page.heading.trim() || `Page ${page.pageNumber}`;
    const md = [
      `# ${heading}`,
      '',
      `> **${bookTitle}** · Page ${page.pageNumber} · Created ${formatDateStamp(page.createdAt)}`,
      '',
      htmlToMarkdown(page.bodyHtmlOrBlocks),
      '',
    ].join('\n');

    return this.saveTextExport(
      `lapbook-${slugifyTitle(bookTitle, 'book')}-p${page.pageNumber}.md`,
      md,
      'md',
      'Markdown Document'
    );
  }

  async exportBookAsMarkdown(book: NotebookBook): Promise<boolean> {
    const sections = book.pages.map((page) => {
      const heading = page.heading.trim() || `Untitled Page ${page.pageNumber}`;
      return [
        `## Page ${page.pageNumber} — ${heading}`,
        '',
        `*${formatDateStamp(page.createdAt)}${page.bookmarked ? ' · ★ Bookmarked' : ''}*`,
        '',
        htmlToMarkdown(page.bodyHtmlOrBlocks),
      ].join('\n');
    });

    const md = [
      `# ${book.title}`,
      '',
      `Exported from LapBook · ${formatDateStamp(new Date().toISOString())} · ${book.pages.length} pages`,
      '',
      '---',
      '',
      sections.join('\n\n---\n\n'),
      '',
    ].join('\n');

    return this.saveTextExport(
      `lapbook-${slugifyTitle(book.title, 'book')}-${toLocalDateKey()}.md`,
      md,
      'md',
      'Markdown Document'
    );
  }

  async exportLibraryAsJson(books: NotebookBook[]): Promise<boolean> {
    const payload = {
      app: 'LapBook',
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      bookCount: books.length,
      totalPages: books.reduce((sum, b) => sum + b.pages.length, 0),
      books,
    };
    return this.saveTextExport(
      `lapbook-library-backup-${toLocalDateKey()}.json`,
      JSON.stringify(payload, null, 2),
      'json',
      'JSON Backup'
    );
  }

  exportAsPrintablePdf(pages: NotebookPage[], docTitle: string): void {
    const sections = pages
      .map((page) => {
        const title = escapeHtml(page.heading.trim() || `Page ${page.pageNumber}`);
        const date = escapeHtml(formatDateStamp(page.createdAt));
        const safeBody = sanitizePageHtml(page.bodyHtmlOrBlocks);
        return `
          <article class="print-page">
            <header class="print-header">
              <h1>${title}</h1>
              <span class="print-meta">Page ${page.pageNumber} · ${date}</span>
            </header>
            <div class="print-body">${safeBody || '<p class="empty">(Blank page)</p>'}</div>
          </article>
        `;
      })
      .join('');

    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(docTitle)}</title>
    <style>
      @page { margin: 16mm 18mm; }
      body { font-family: Georgia, 'Times New Roman', serif; color: #1c1b1a; background: #fff; margin: 0; padding: 0; }
      .print-page { page-break-after: always; border-left: 2px solid #e2a4a0; padding-left: 16px; min-height: 230mm; }
      .print-page:last-child { page-break-after: auto; }
      .print-header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #d6c7a9; padding-bottom: 6px; margin-bottom: 14px; }
      .print-header h1 { margin: 0; font-size: 22px; color: #1b3b6f; }
      .print-meta { font-size: 11px; color: #7c6b53; }
      .print-body {
        font-size: 14px;
        line-height: 28px;
        background-image: repeating-linear-gradient(to bottom, transparent 0px, transparent 27px, #e8dfcb 27px, #e8dfcb 28px);
      }
      .print-body div, .print-body p { margin: 0; min-height: 28px; }
      .empty { color: #8c7b64; font-style: italic; }
    </style>
  </head>
  <body>${sections}</body>
</html>`;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const frameWin = iframe.contentWindow;
    if (!frameWin) {
      iframe.remove();
      window.print();
      return;
    }

    frameWin.document.open();
    frameWin.document.write(html);
    frameWin.document.close();

    window.setTimeout(() => {
      frameWin.focus();
      frameWin.print();
      window.setTimeout(() => iframe.remove(), 1200);
    }, 150);
  }
}

/** Singleton storage instance shared across the app. */
export const storageService = new StorageService();
