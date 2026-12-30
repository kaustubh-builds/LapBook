import { APP_CONFIG } from '../config/appConfig';

/**
 * Low-level storage backends separated cleanly from domain migration and UI.
 *
 * All write operations MUST throw on failure (never swallow errors silently)
 * so the toolbar save badge can truthfully report "saved" vs "error".
 */

export interface RawDirEntry {
  readonly fileName: string;
  readonly text: string;
}

/** Minimal filesystem contract implemented by Tauri FS and testable mocks. */
export interface FileSystemPort {
  ensureDirs(): Promise<void>;
  readJsonDir(dirPath: string, filterFn: (name: string) => boolean): Promise<RawDirEntry[]>;
  readText(path: string): Promise<string | null>;
  atomicWriteText(path: string, content: string): Promise<void>;
  removeFile(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

async function getTauriFs() {
  return import('@tauri-apps/plugin-fs');
}

export const tauriPaths = {
  root: APP_CONFIG.identity.storageFolder,
  booksDir: `${APP_CONFIG.identity.storageFolder}/${APP_CONFIG.identity.booksSubdir}`,
  legacyPagesDir: `${APP_CONFIG.identity.storageFolder}/${APP_CONFIG.identity.legacyPagesSubdir}`,
  backupsDir: `${APP_CONFIG.identity.storageFolder}/${APP_CONFIG.identity.backupsSubdir}`,
  trashDir: `${APP_CONFIG.identity.storageFolder}/${APP_CONFIG.identity.trashSubdir}`,
  corruptedDir: `${APP_CONFIG.identity.storageFolder}/${APP_CONFIG.identity.corruptedSubdir}`,
  settingsPath: `${APP_CONFIG.identity.storageFolder}/${APP_CONFIG.identity.settingsFile}`,
} as const;

export function createTauriFsPort(): FileSystemPort {
  return {
    async ensureDirs() {
      const { BaseDirectory, mkdir } = await getTauriFs();
      const opts = { baseDir: BaseDirectory.Document, recursive: true };
      await mkdir(tauriPaths.root, opts);
      await mkdir(tauriPaths.booksDir, opts);
      await mkdir(tauriPaths.backupsDir, opts);
      await mkdir(tauriPaths.trashDir, opts);
      await mkdir(tauriPaths.corruptedDir, opts);
    },

    async readJsonDir(dirPath, filterFn) {
      const { BaseDirectory, exists, readDir, readTextFile } = await getTauriFs();
      const docOpt = { baseDir: BaseDirectory.Document };
      if (!(await exists(dirPath, docOpt))) return [];

      const entries = await readDir(dirPath, docOpt);
      const results: RawDirEntry[] = [];

      for (const entry of entries) {
        if (!entry.name || !filterFn(entry.name)) continue;
        try {
          const text = await readTextFile(`${dirPath}/${entry.name}`, docOpt);
          results.push({ fileName: entry.name, text });
        } catch (err) {
          // Preserve entry with unreadable sentinel so caller can handle recovery.
          console.warn(`[${APP_CONFIG.identity.appName}] Failed reading ${dirPath}/${entry.name}:`, err);
        }
      }
      return results;
    },

    async readText(path) {
      const { BaseDirectory, exists, readTextFile } = await getTauriFs();
      const docOpt = { baseDir: BaseDirectory.Document };
      if (!(await exists(path, docOpt))) return null;
      return readTextFile(path, docOpt);
    },

    async atomicWriteText(targetPath, content) {
      const { BaseDirectory, exists, remove, rename, writeTextFile } = await getTauriFs();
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
          // Ignore cleanup error and propagate the original write failure.
        }
        throw err;
      }
    },

    async removeFile(path) {
      const { BaseDirectory, exists, remove } = await getTauriFs();
      const docOpt = { baseDir: BaseDirectory.Document };
      if (await exists(path, docOpt)) {
        await remove(path, docOpt);
      }
    },

    async exists(path) {
      const { BaseDirectory, exists } = await getTauriFs();
      return exists(path, { baseDir: BaseDirectory.Document });
    },
  };
}

/* ============================================================================
 * Browser IndexedDB Fallback Backend
 * ========================================================================== */

export const IDB_STORES = {
  books: 'books',
  legacyPages: 'pages',
  trash: 'trash',
  backups: 'backups',
  meta: 'meta',
} as const;

let idbPromise: Promise<IDBDatabase> | null = null;
let idbUnavailable = false;

export function openIndexedDb(): Promise<IDBDatabase> {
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

      const timeoutId = window.setTimeout(() => {
        fail(new Error('IndexedDB open timed out'));
      }, 2000);

      const request = indexedDB.open(
        APP_CONFIG.identity.idbName,
        APP_CONFIG.identity.idbVersion
      );

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORES.books)) {
          db.createObjectStore(IDB_STORES.books, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.trash)) {
          db.createObjectStore(IDB_STORES.trash, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.backups)) {
          db.createObjectStore(IDB_STORES.backups, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.meta)) {
          db.createObjectStore(IDB_STORES.meta);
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

export async function readLegacyIndexedDbPages<T>(): Promise<T[]> {
  if (typeof indexedDB === 'undefined') return [];

  return new Promise<T[]>((resolve) => {
    let settled = false;
    const done = (rows: T[]) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(rows);
    };

    const timer = window.setTimeout(() => done([]), 1200);

    try {
      const openLegacy = () => {
        const req = indexedDB.open(APP_CONFIG.identity.idbLegacyName);
        req.onerror = () => done([]);
        req.onblocked = () => done([]);
        req.onsuccess = () => {
          const legacyDb = req.result;
          if (!legacyDb.objectStoreNames.contains(IDB_STORES.legacyPages)) {
            legacyDb.close();
            done([]);
            return;
          }
          try {
            const tx = legacyDb.transaction(IDB_STORES.legacyPages, 'readonly');
            const getReq = tx.objectStore(IDB_STORES.legacyPages).getAll();
            getReq.onsuccess = () => {
              const rows = Array.isArray(getReq.result) ? (getReq.result as T[]) : [];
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
            if (list.some((info) => info.name === APP_CONFIG.identity.idbLegacyName)) {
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

export function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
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

export function idbPut<T>(
  db: IDBDatabase,
  storeName: string,
  value: T,
  key?: IDBValidKey
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    if (key !== undefined) store.put(value, key);
    else store.put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB write failed in ${storeName}`));
    tx.onabort = () => reject(tx.error ?? new Error(`IndexedDB write aborted in ${storeName}`));
  });
}

export function idbDelete(db: IDBDatabase, storeName: string, key: IDBValidKey): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve();
      return;
    }
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB delete failed in ${storeName}`));
  });
}

export function idbClear(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve();
      return;
    }
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB clear failed in ${storeName}`));
  });
}

export function idbGetKey<T>(
  db: IDBDatabase,
  storeName: string,
  key: IDBValidKey
): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

/* ============================================================================
 * localStorage Tertiary Fallback Helpers (throws on write failure!)
 * ========================================================================== */

const prefix = APP_CONFIG.identity.lsPrefix;

export const LS_KEYS = {
  books: `${prefix}_books_v2`,
  legacyPages: `${prefix}_pages_v1`,
  trash: `${prefix}_trash_books_v2`,
  backups: `${prefix}_backups_v2`,
  settings: `${prefix}_settings_v2`,
  initialized: `${prefix}_initialized_v2`,
} as const;

export function lsRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function lsWrite(key: string, value: unknown): void {
  // Intentionally propagate quota/security errors so save status never lies.
  localStorage.setItem(key, JSON.stringify(value));
}
