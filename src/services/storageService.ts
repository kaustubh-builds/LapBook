import {
  DEFAULT_SETTINGS,
  MAX_BACKUP_SNAPSHOTS,
  STORAGE_ROOT_FOLDER,
  formatDateStamp,
  toLocalDateKey,
} from '../constants/notebookConfig';
import type {
  BackupSnapshot,
  NotebookPage,
  NotebookSettings,
  StorageInfo,
  StorageMode,
} from '../types/notebook';
import { escapeHtml, htmlToMarkdown, sanitizePageHtml } from '../utils/sanitize';

/**
 * ============================================================================
 * Safe 100% Local Storage Service for LapBook
 * ============================================================================
 * Storage priority:
 *  1. **Tauri v2 Desktop Filesystem** (`Documents/OldBookNotes/`):
 *       - `pages/page-{id}.json`       (one file per page)
 *       - `backups/backup-{date}.json` (rolling daily snapshots)
 *       - `trash/page-{id}.json`       (soft-deleted pages for recovery)
 *       - `settings.json`              (UI prefs & initialization marker)
 *     Every write is **atomic**: content is flushed to a `.tmp` sibling first
 *     and renamed over the target file so power loss cannot corrupt a note.
 *
 *  2. **Browser IndexedDB Fallback** (active during `vite dev` / web preview):
 *     Provides durable structured offline storage using the exact same API.
 *
 *  3. **localStorage Fallback** (if IndexedDB is unavailable in strict mode).
 * ============================================================================
 */

const PAGES_DIR = `${STORAGE_ROOT_FOLDER}/pages`;
const BACKUPS_DIR = `${STORAGE_ROOT_FOLDER}/backups`;
const TRASH_DIR = `${STORAGE_ROOT_FOLDER}/trash`;
const SETTINGS_PATH = `${STORAGE_ROOT_FOLDER}/settings.json`;

/** IndexedDB database configuration for browser dev preview. */
const IDB_NAME = 'lapbook_notebook_db';
const IDB_VERSION = 1;
const STORE_PAGES = 'pages';
const STORE_TRASH = 'trash';
const STORE_BACKUPS = 'backups';
const STORE_META = 'meta';

/** localStorage keys used only as a tertiary fallback if IDB is blocked. */
const LS_PAGES_KEY = 'lapbook_pages_v1';
const LS_TRASH_KEY = 'lapbook_trash_v1';
const LS_BACKUPS_KEY = 'lapbook_backups_v1';
const LS_SETTINGS_KEY = 'lapbook_settings_v1';
const LS_INIT_KEY = 'lapbook_initialized_v1';

interface StoredMeta {
  settings: NotebookSettings;
  initialized: boolean;
}

/** Detects whether the app is running inside the native Tauri v2 WebView. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Strips any unexpected path characters so page IDs are 100% filesystem-safe. */
function safeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '');
}

/** Builds a clean filename slug from a page heading. */
function slugifyHeading(heading: string, fallback: string): string {
  const slug = heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || fallback;
}

/** Normalizes a parsed page object read from disk or IndexedDB. */
function normalizePage(raw: Partial<NotebookPage>, fallbackIndex: number): NotebookPage {
  const now = new Date().toISOString();
  return {
    id: safeId(raw.id || `page-${fallbackIndex}`),
    pageNumber: typeof raw.pageNumber === 'number' && raw.pageNumber > 0 ? raw.pageNumber : fallbackIndex,
    heading: typeof raw.heading === 'string' ? raw.heading : '',
    bodyHtmlOrBlocks:
      typeof raw.bodyHtmlOrBlocks === 'string' ? sanitizePageHtml(raw.bodyHtmlOrBlocks) : '',
    font: raw.font ?? 'caveat',
    fontSize: typeof raw.fontSize === 'number' ? raw.fontSize : 24,
    inkColor: raw.inkColor ?? 'blue',
    ...(raw.headingInk ? { headingInk: raw.headingInk } : {}),
    bookmarked: Boolean(raw.bookmarked),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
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
  await mkdir(PAGES_DIR, opts);
  await mkdir(BACKUPS_DIR, opts);
  await mkdir(TRASH_DIR, opts);
}

/**
 * Atomic write helper for Tauri filesystem storage.
 * Writes serialized content to `<targetPath>.tmp`, then renames it into place.
 * If writing or renaming fails, cleans up the temp file so disk stays tidy.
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
    // Attempt best-effort cleanup of the leftover `.tmp` file.
    try {
      if (await exists(tempPath, docOpt)) {
        await remove(tempPath, docOpt);
      }
    } catch {
      // Ignore cleanup failure and rethrow the original write error.
    }
    throw err;
  }
}

async function tauriReadJsonArray<T>(
  dirPath: string,
  prefix: string,
  sortFn: (a: T, b: T) => number
): Promise<T[]> {
  const { BaseDirectory, readDir, readTextFile } = await getTauriFs();
  const entries = await readDir(dirPath, { baseDir: BaseDirectory.Document });
  const results: T[] = [];

  for (const entry of entries) {
    if (!entry.name || !entry.name.startsWith(prefix) || !entry.name.endsWith('.json')) {
      continue;
    }
    try {
      const text = await readTextFile(`${dirPath}/${entry.name}`, {
        baseDir: BaseDirectory.Document,
      });
      const parsed = JSON.parse(text) as T;
      results.push(parsed);
    } catch (err) {
      // Log and skip any unreadable file rather than crashing the entire notebook.
      console.warn(`[LapBook] Skipping unreadable file ${dirPath}/${entry.name}:`, err);
    }
  }

  return results.sort(sortFn);
}

/* ============================================================================
 * Browser IndexedDB Fallback Backend
 * ========================================================================== */

let idbPromise: Promise<IDBDatabase> | null = null;
let idbUnavailable = false;

function openIndexedDb(): Promise<IDBDatabase> {
  if (idbUnavailable || typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable'));
  }

  if (!idbPromise) {
    idbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_PAGES)) {
          db.createObjectStore(STORE_PAGES, { keyPath: 'id' });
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

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        idbUnavailable = true;
        reject(request.error ?? new Error('Failed to open IndexedDB'));
      };
    });
  }

  return idbPromise;
}

function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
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
    if (key !== undefined) {
      store.put(value, key);
    } else {
      store.put(value);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbClear(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise((resolve, reject) => {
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
 * Unified Storage Service API
 * ========================================================================== */

export class StorageService {
  private mode: StorageMode = isTauriRuntime() ? 'tauri-fs' : 'indexeddb';
  private initialized = false;

  /** Initializes folders or IndexedDB once at startup and reports active mode. */
  async init(): Promise<StorageMode> {
    if (this.initialized) return this.mode;

    if (isTauriRuntime()) {
      try {
        await ensureTauriDirectories();
        this.mode = 'tauri-fs';
        this.initialized = true;
        return this.mode;
      } catch (err) {
        console.warn('[LapBook] Tauri filesystem init failed, falling back to browser storage:', err);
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
    if (this.mode === 'tauri-fs') return `Documents/${STORAGE_ROOT_FOLDER}/`;
    if (this.mode === 'indexeddb') return `Browser IndexedDB (${IDB_NAME})`;
    return 'Browser localStorage (Fallback)';
  }

  /** Loads UI settings plus whether starter pages have already been seeded. */
  async loadMeta(): Promise<StoredMeta> {
    await this.init();

    if (this.mode === 'tauri-fs') {
      const { BaseDirectory, exists, readTextFile } = await getTauriFs();
      const hasSettings = await exists(SETTINGS_PATH, { baseDir: BaseDirectory.Document });
      if (!hasSettings) {
        return { settings: { ...DEFAULT_SETTINGS }, initialized: false };
      }
      try {
        const parsed = JSON.parse(
          await readTextFile(SETTINGS_PATH, { baseDir: BaseDirectory.Document })
        ) as Partial<StoredMeta & NotebookSettings>;
        const settings: NotebookSettings = {
          ...DEFAULT_SETTINGS,
          ...(parsed.settings ?? parsed),
        };
        return {
          settings,
          initialized: parsed.initialized ?? true,
        };
      } catch {
        return { settings: { ...DEFAULT_SETTINGS }, initialized: false };
      }
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      const settings = await idbGetKey<NotebookSettings>(db, STORE_META, 'settings');
      const initialized = await idbGetKey<boolean>(db, STORE_META, 'initialized');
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
      await idbPut(db, STORE_META, initialized, 'initialized');
      return;
    }

    lsWrite(LS_SETTINGS_KEY, settings);
    lsWrite(LS_INIT_KEY, initialized);
  }

  /** Loads all active notebook pages ordered cleanly by `pageNumber`. */
  async loadPages(): Promise<NotebookPage[]> {
    await this.init();
    let rawPages: NotebookPage[] = [];

    if (this.mode === 'tauri-fs') {
      rawPages = await tauriReadJsonArray<NotebookPage>(
        PAGES_DIR,
        'page-',
        (a, b) => a.pageNumber - b.pageNumber
      );
    } else if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      rawPages = await idbGetAll<NotebookPage>(db, STORE_PAGES);
    } else {
      rawPages = lsRead<NotebookPage[]>(LS_PAGES_KEY, []);
    }

    return rawPages
      .map((p, idx) => normalizePage(p, idx + 1))
      .sort((a, b) => a.pageNumber - b.pageNumber || a.createdAt.localeCompare(b.createdAt))
      .map((p, idx) => ({ ...p, pageNumber: idx + 1 }));
  }

  /** Atomically writes a single page to `pages/page-{id}.json` (or browser fallback). */
  async savePage(page: NotebookPage): Promise<void> {
    await this.init();
    const cleanPage: NotebookPage = {
      ...page,
      id: safeId(page.id),
      bodyHtmlOrBlocks: sanitizePageHtml(page.bodyHtmlOrBlocks),
    };

    if (this.mode === 'tauri-fs') {
      await atomicWriteTextFile(
        `${PAGES_DIR}/page-${cleanPage.id}.json`,
        JSON.stringify(cleanPage, null, 2)
      );
      return;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, STORE_PAGES, cleanPage);
      return;
    }

    const pages = lsRead<NotebookPage[]>(LS_PAGES_KEY, []);
    const idx = pages.findIndex((p) => p.id === cleanPage.id);
    if (idx >= 0) {
      pages[idx] = cleanPage;
    } else {
      pages.push(cleanPage);
    }
    lsWrite(LS_PAGES_KEY, pages);
  }

  /** Persists a full ordered list of pages (used after renumbering or restore). */
  async saveAllPages(pages: NotebookPage[]): Promise<void> {
    await this.init();
    if (this.mode === 'tauri-fs') {
      for (const page of pages) {
        await this.savePage(page);
      }
      return;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbClear(db, STORE_PAGES);
      for (const page of pages) {
        await idbPut(db, STORE_PAGES, {
          ...page,
          id: safeId(page.id),
          bodyHtmlOrBlocks: sanitizePageHtml(page.bodyHtmlOrBlocks),
        });
      }
      return;
    }

    lsWrite(
      LS_PAGES_KEY,
      pages.map((p) => ({
        ...p,
        id: safeId(p.id),
        bodyHtmlOrBlocks: sanitizePageHtml(p.bodyHtmlOrBlocks),
      }))
    );
  }

  /** Moves a deleted page safely into `trash/` instead of erasing it permanently. */
  async movePageToTrash(page: NotebookPage): Promise<NotebookPage> {
    await this.init();
    const trashedPage: NotebookPage = {
      ...page,
      id: safeId(page.id),
      deletedAt: new Date().toISOString(),
    };

    if (this.mode === 'tauri-fs') {
      const { BaseDirectory, exists, remove } = await getTauriFs();
      // Write into trash FIRST so a failure never loses the page.
      await atomicWriteTextFile(
        `${TRASH_DIR}/page-${trashedPage.id}.json`,
        JSON.stringify(trashedPage, null, 2)
      );
      const activePath = `${PAGES_DIR}/page-${trashedPage.id}.json`;
      if (await exists(activePath, { baseDir: BaseDirectory.Document })) {
        await remove(activePath, { baseDir: BaseDirectory.Document });
      }
      return trashedPage;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, STORE_TRASH, trashedPage);
      await idbDelete(db, STORE_PAGES, trashedPage.id);
      return trashedPage;
    }

    const pages = lsRead<NotebookPage[]>(LS_PAGES_KEY, []).filter((p) => p.id !== trashedPage.id);
    const trash = lsRead<NotebookPage[]>(LS_TRASH_KEY, []).filter((p) => p.id !== trashedPage.id);
    trash.unshift(trashedPage);
    lsWrite(LS_PAGES_KEY, pages);
    lsWrite(LS_TRASH_KEY, trash);
    return trashedPage;
  }

  /** Lists all soft-deleted pages newest-first. */
  async loadTrash(): Promise<NotebookPage[]> {
    await this.init();
    let items: NotebookPage[] = [];

    if (this.mode === 'tauri-fs') {
      items = await tauriReadJsonArray<NotebookPage>(TRASH_DIR, 'page-', (a, b) =>
        (b.deletedAt ?? '').localeCompare(a.deletedAt ?? '')
      );
    } else if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      items = await idbGetAll<NotebookPage>(db, STORE_TRASH);
    } else {
      items = lsRead<NotebookPage[]>(LS_TRASH_KEY, []);
    }

    return items.sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));
  }

  /** Restores a trashed page back into `pages/` at the supplied page number. */
  async restoreFromTrash(page: NotebookPage, newPageNumber: number): Promise<NotebookPage> {
    await this.init();
    const { deletedAt: _removed, ...rest } = page;
    const restored: NotebookPage = {
      ...rest,
      id: safeId(page.id),
      pageNumber: newPageNumber,
      updatedAt: new Date().toISOString(),
    };

    if (this.mode === 'tauri-fs') {
      const { BaseDirectory, exists, remove } = await getTauriFs();
      await atomicWriteTextFile(
        `${PAGES_DIR}/page-${restored.id}.json`,
        JSON.stringify(restored, null, 2)
      );
      const trashPath = `${TRASH_DIR}/page-${restored.id}.json`;
      if (await exists(trashPath, { baseDir: BaseDirectory.Document })) {
        await remove(trashPath, { baseDir: BaseDirectory.Document });
      }
      return restored;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, STORE_PAGES, restored);
      await idbDelete(db, STORE_TRASH, restored.id);
      return restored;
    }

    const trash = lsRead<NotebookPage[]>(LS_TRASH_KEY, []).filter((p) => p.id !== restored.id);
    const pages = lsRead<NotebookPage[]>(LS_PAGES_KEY, []);
    pages.push(restored);
    lsWrite(LS_TRASH_KEY, trash);
    lsWrite(LS_PAGES_KEY, pages);
    return restored;
  }

  /** Permanently removes one page from the trash bin. */
  async permanentlyDeleteTrashItem(pageId: string): Promise<void> {
    await this.init();
    const id = safeId(pageId);

    if (this.mode === 'tauri-fs') {
      const { BaseDirectory, exists, remove } = await getTauriFs();
      const trashPath = `${TRASH_DIR}/page-${id}.json`;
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

    const trash = lsRead<NotebookPage[]>(LS_TRASH_KEY, []).filter((p) => p.id !== id);
    lsWrite(LS_TRASH_KEY, trash);
  }

  /** Permanently empties all pages currently in `trash/`. */
  async emptyTrash(): Promise<void> {
    await this.init();
    const items = await this.loadTrash();
    for (const item of items) {
      await this.permanentlyDeleteTrashItem(item.id);
    }
  }

  /** Loads rolling backup snapshots newest-first. */
  async loadBackups(): Promise<BackupSnapshot[]> {
    await this.init();
    let snapshots: BackupSnapshot[] = [];

    if (this.mode === 'tauri-fs') {
      snapshots = await tauriReadJsonArray<BackupSnapshot>(BACKUPS_DIR, 'backup-', (a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
    } else if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      snapshots = await idbGetAll<BackupSnapshot>(db, STORE_BACKUPS);
    } else {
      snapshots = lsRead<BackupSnapshot[]>(LS_BACKUPS_KEY, []);
    }

    return snapshots.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * Saves a rolling daily (or manual timestamped) backup snapshot and
   * automatically prunes older snapshots beyond `MAX_BACKUP_SNAPSHOTS`.
   */
  async createBackup(pages: NotebookPage[], manual = false): Promise<BackupSnapshot> {
    await this.init();
    const now = new Date();
    const dateKey = toLocalDateKey(now);
    const timeKey = `${String(now.getHours()).padStart(2, '0')}${String(
      now.getMinutes()
    ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;

    const id = manual ? `manual-${dateKey}-${timeKey}` : dateKey;
    const snapshot: BackupSnapshot = {
      id,
      label: manual
        ? `Manual snapshot — ${formatDateStamp(now.toISOString())} ${now.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })}`
        : `Daily backup — ${formatDateStamp(now.toISOString())}`,
      createdAt: now.toISOString(),
      pageCount: pages.length,
      pages,
    };

    if (this.mode === 'tauri-fs') {
      await atomicWriteTextFile(
        `${BACKUPS_DIR}/backup-${id}.json`,
        JSON.stringify(snapshot, null, 2)
      );
      // Prune snapshots older than MAX_BACKUP_SNAPSHOTS.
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

  /** Summarizes active storage health for the Safe Local Auto-Save popover. */
  async getStorageInfo(pageCount: number): Promise<StorageInfo> {
    await this.init();
    const [backups, trash] = await Promise.all([this.loadBackups(), this.loadTrash()]);
    return {
      mode: this.mode,
      locationLabel: this.getLocationLabel(),
      pageCount,
      backupCount: backups.length,
      trashCount: trash.length,
    };
  }

  /* ==========================================================================
   * Export Helpers (Markdown, JSON Backup, Clean Printable PDF)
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
        console.warn('[LapBook] Native save dialog failed, falling back to browser download:', err);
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

  async exportPageAsMarkdown(page: NotebookPage): Promise<boolean> {
    const title = page.heading.trim() || `Page ${page.pageNumber}`;
    const md = [
      `# ${title}`,
      '',
      `> Page ${page.pageNumber} · Created ${formatDateStamp(page.createdAt)} · Updated ${formatDateStamp(page.updatedAt)}`,
      '',
      htmlToMarkdown(page.bodyHtmlOrBlocks),
      '',
    ].join('\n');

    const file = `lapbook-page-${page.pageNumber}-${slugifyHeading(title, 'note')}.md`;
    return this.saveTextExport(file, md, 'md', 'Markdown Document');
  }

  async exportNotebookAsMarkdown(pages: NotebookPage[]): Promise<boolean> {
    const sections = pages.map((page) => {
      const title = page.heading.trim() || `Untitled Page ${page.pageNumber}`;
      return [
        `## Page ${page.pageNumber} — ${title}`,
        '',
        `*${formatDateStamp(page.createdAt)}${page.bookmarked ? ' · ★ Bookmarked' : ''}*`,
        '',
        htmlToMarkdown(page.bodyHtmlOrBlocks),
      ].join('\n');
    });

    const md = [
      '# LapBook — Old Book Notebook',
      '',
      `Exported ${formatDateStamp(new Date().toISOString())} · ${pages.length} pages`,
      '',
      '---',
      '',
      sections.join('\n\n---\n\n'),
      '',
    ].join('\n');

    return this.saveTextExport(
      `lapbook-notebook-${toLocalDateKey()}.md`,
      md,
      'md',
      'Markdown Document'
    );
  }

  async exportNotebookAsJson(pages: NotebookPage[]): Promise<boolean> {
    const payload = {
      app: 'LapBook',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      pageCount: pages.length,
      pages,
    };
    return this.saveTextExport(
      `lapbook-backup-${toLocalDateKey()}.json`,
      JSON.stringify(payload, null, 2),
      'json',
      'JSON Backup'
    );
  }

  /**
   * Opens a clean hidden print frame styled like warm ruled parchment so the
   * user can print or choose "Save as PDF" for either a single page or the
   * entire LapBook notebook without pulling in a heavy PDF library.
   */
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
      body {
        font-family: Georgia, 'Times New Roman', serif;
        color: #1c1b1a;
        background: #fff;
        margin: 0;
        padding: 0;
      }
      .print-page {
        page-break-after: always;
        border-left: 2px solid #e2a4a0;
        padding-left: 16px;
        min-height: 230mm;
      }
      .print-page:last-child { page-break-after: auto; }
      .print-header {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        border-bottom: 1px solid #d6c7a9;
        padding-bottom: 6px;
        margin-bottom: 14px;
      }
      .print-header h1 {
        margin: 0;
        font-size: 22px;
        color: #1b3b6f;
      }
      .print-meta { font-size: 11px; color: #7c6b53; }
      .print-body {
        font-size: 14px;
        line-height: 28px;
        background-image: repeating-linear-gradient(
          to bottom,
          transparent 0px,
          transparent 27px,
          #e8dfcb 27px,
          #e8dfcb 28px
        );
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

    // Give layout a moment to settle before invoking the native print/PDF dialog.
    window.setTimeout(() => {
      frameWin.focus();
      frameWin.print();
      window.setTimeout(() => iframe.remove(), 1200);
    }, 150);
  }
}

/** Singleton storage instance shared across the app. */
export const storageService = new StorageService();
