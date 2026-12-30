import { APP_CONFIG } from '../config/appConfig';
import {
  DEFAULT_SETTINGS,
  MAX_BACKUP_SNAPSHOTS,
  formatDateStamp,
  toLocalDateKey,
} from '../constants/notebookConfig';
import {
  IDB_STORES,
  LS_KEYS,
  type FileSystemPort,
  createTauriFsPort,
  idbClear,
  idbDelete,
  idbGetAll,
  idbGetKey,
  idbPut,
  lsRead,
  lsWrite,
  openIndexedDb,
  readLegacyIndexedDbPages,
  tauriPaths,
} from '../storage/adapters';
import {
  bookIdFromFileName,
  createRecoveryNotice,
  findBookInBackups,
  isValidRawBook,
  migrateLegacyPagesToBook,
  needsBookMigration,
  normalizeBook,
  safeId,
} from '../storage/migration';
import type {
  BackupSnapshot,
  BookLoadResult,
  NotebookBook,
  NotebookPage,
  NotebookSettings,
  RecoveryNotice,
  StorageInfo,
  StorageMode,
} from '../types/notebook';
import { escapeHtml, htmlToMarkdown, sanitizePageHtml } from '../utils/sanitize';

/**
 * Unified 100% offline local storage service.
 *
 * Safety guarantees:
 *  1. Atomic `.tmp` -> `rename` writes in Tauri FS mode.
 *  2. Serialized write queue preventing out-of-order overwrites.
 *  3. `schemaVersion` on every persisted book, backup, and settings file.
 *  4. Automatic pre-migration backups before upgrading legacy v1/v2 data.
 *  5. Corrupted book preservation (`corrupted/`) and automatic recovery from
 *     the newest valid backup snapshot.
 *  6. Write errors ALWAYS propagate so the UI never reports false "saved".
 */

interface StoredMeta {
  schemaVersion?: number;
  settings: NotebookSettings;
  initialized: boolean;
}

/** Detects whether the app is running inside the native Tauri v2 WebView. */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function slugifyTitle(title: string, fallback: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return slug || fallback;
}

function buildTimestampKey(now: Date = new Date()): string {
  const dateKey = toLocalDateKey(now);
  const timeKey = `${String(now.getHours()).padStart(2, '0')}${String(
    now.getMinutes()
  ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  return `${dateKey}-${timeKey}`;
}

export class StorageService {
  private mode: StorageMode = isTauriRuntime() ? 'tauri-fs' : 'indexeddb';
  private initialized = false;
  private fsPort: FileSystemPort;
  /** Per-target promise chain serializing concurrent atomic writes. */
  private writeChains = new Map<string, Promise<void>>();

  constructor(customFsPort?: FileSystemPort) {
    this.fsPort = customFsPort ?? createTauriFsPort();
    if (customFsPort) {
      this.mode = 'tauri-fs';
    }
  }

  private enqueueWrite(key: string, task: () => Promise<void>): Promise<void> {
    const previous = this.writeChains.get(key) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    this.writeChains.set(key, next);
    void next
      .finally(() => {
        if (this.writeChains.get(key) === next) {
          this.writeChains.delete(key);
        }
      })
      .catch(() => undefined);
    return next;
  }

  async init(): Promise<StorageMode> {
    if (this.initialized) return this.mode;

    if (this.mode === 'tauri-fs' || isTauriRuntime()) {
      try {
        await this.fsPort.ensureDirs();
        this.mode = 'tauri-fs';
        this.initialized = true;
        return this.mode;
      } catch (err) {
        console.warn(
          `[${APP_CONFIG.identity.appName}] Tauri FS init failed, falling back to browser storage:`,
          err
        );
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
    const { storageFolder, booksSubdir, idbName } = APP_CONFIG.identity;
    if (this.mode === 'tauri-fs') return `Documents/${storageFolder}/${booksSubdir}/`;
    if (this.mode === 'indexeddb') return `Browser IndexedDB (${idbName})`;
    return 'Browser localStorage (Fallback)';
  }

  async loadMeta(): Promise<StoredMeta> {
    await this.init();

    if (this.mode === 'tauri-fs') {
      const raw = await this.fsPort.readText(tauriPaths.settingsPath);
      if (!raw) {
        return {
          schemaVersion: APP_CONFIG.schemaVersion,
          settings: { ...DEFAULT_SETTINGS },
          initialized: false,
        };
      }
      try {
        const parsed = JSON.parse(raw) as Partial<StoredMeta & NotebookSettings>;
        return {
          schemaVersion:
            typeof parsed.schemaVersion === 'number'
              ? parsed.schemaVersion
              : APP_CONFIG.schemaVersion,
          settings: {
            ...DEFAULT_SETTINGS,
            ...(parsed.settings ?? {}),
            ...(parsed.activeBookId ? { activeBookId: parsed.activeBookId } : {}),
          },
          initialized: Boolean(parsed.initialized),
        };
      } catch {
        return {
          schemaVersion: APP_CONFIG.schemaVersion,
          settings: { ...DEFAULT_SETTINGS },
          initialized: false,
        };
      }
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      const settings = await idbGetKey<Partial<NotebookSettings>>(
        db,
        IDB_STORES.meta,
        'settings'
      );
      const initialized = await idbGetKey<boolean>(db, IDB_STORES.meta, 'books_initialized');
      return {
        schemaVersion: APP_CONFIG.schemaVersion,
        settings: { ...DEFAULT_SETTINGS, ...(settings ?? {}) },
        initialized: Boolean(initialized),
      };
    }

    return {
      schemaVersion: APP_CONFIG.schemaVersion,
      settings: {
        ...DEFAULT_SETTINGS,
        ...lsRead<Partial<NotebookSettings>>(LS_KEYS.settings, {}),
      },
      initialized: lsRead<boolean>(LS_KEYS.initialized, false),
    };
  }

  async saveMeta(settings: NotebookSettings, initialized = true): Promise<void> {
    await this.init();

    return this.enqueueWrite('__meta__', async () => {
      if (this.mode === 'tauri-fs') {
        const payload: StoredMeta = {
          schemaVersion: APP_CONFIG.schemaVersion,
          settings,
          initialized,
        };
        await this.fsPort.atomicWriteText(
          tauriPaths.settingsPath,
          JSON.stringify(payload, null, 2)
        );
        return;
      }

      if (this.mode === 'indexeddb') {
        const db = await openIndexedDb();
        await idbPut(db, IDB_STORES.meta, settings, 'settings');
        await idbPut(db, IDB_STORES.meta, initialized, 'books_initialized');
        return;
      }

      lsWrite(LS_KEYS.settings, settings);
      lsWrite(LS_KEYS.initialized, initialized);
    });
  }

  /**
   * Loads books with full schema validation, pre-migration backup, and
   * automatic corruption recovery from the newest valid backup snapshot.
   */
  async loadBooksWithReport(): Promise<BookLoadResult> {
    await this.init();
    const recoveryNotices: RecoveryNotice[] = [];
    let migratedCount = 0;
    let preMigrationBackupCreated = false;
    const books: NotebookBook[] = [];

    if (this.mode === 'tauri-fs') {
      const entries = await this.fsPort.readJsonDir(
        tauriPaths.booksDir,
        (name) => name.endsWith('.json') && !name.endsWith('.tmp')
      );

      const needsMigrationRaw: Array<{ fileName: string; raw: unknown }> = [];
      const corruptedEntries: Array<{ fileName: string; text: string; reason: string }> = [];

      for (const entry of entries) {
        try {
          const parsed: unknown = JSON.parse(entry.text);
          if (!isValidRawBook(parsed)) {
            corruptedEntries.push({
              fileName: entry.fileName,
              text: entry.text,
              reason: 'Invalid book schema or missing pages array',
            });
            continue;
          }
          if (needsBookMigration(parsed)) {
            needsMigrationRaw.push({ fileName: entry.fileName, raw: parsed });
          }
          books.push(normalizeBook(parsed, books.length + 1));
        } catch {
          corruptedEntries.push({
            fileName: entry.fileName,
            text: entry.text,
            reason: 'Corrupted or unreadable JSON',
          });
        }
      }

      // Recover corrupted books from the newest valid backup after preserving raw bytes.
      if (corruptedEntries.length > 0) {
        const backups = await this.loadBackups();
        const stamp = buildTimestampKey();

        for (const bad of corruptedEntries) {
          const badId = bookIdFromFileName(bad.fileName) || 'unknown';
          const quarantinePath = `${tauriPaths.corruptedDir}/${safeId(bad.fileName.replace(/\.json$/i, ''))}.${stamp}.bak`;
          try {
            await this.fsPort.atomicWriteText(quarantinePath, bad.text);
          } catch (err) {
            console.warn(`[${APP_CONFIG.identity.appName}] Could not quarantine corrupt file:`, err);
          }

          const recovered = findBookInBackups(badId, backups);
          if (recovered) {
            await this.saveBook(recovered.book);
            books.push(recovered.book);
            recoveryNotices.push(
              createRecoveryNotice(bad.fileName, recovered.book.id, bad.reason, recovered.backup.label)
            );
          } else {
            recoveryNotices.push(createRecoveryNotice(bad.fileName, badId, bad.reason));
          }
        }
      }

      // Pre-migration backup before upgrading v2 books -> current schemaVersion.
      if (needsMigrationRaw.length > 0) {
        try {
          await this.writePreMigrationBackup(
            'v2-books',
            needsMigrationRaw.map((item) => item.raw)
          );
          preMigrationBackupCreated = true;
        } catch (err) {
          console.warn(`[${APP_CONFIG.identity.appName}] Pre-migration backup failed:`, err);
        }
        // Only write migrated books if backup succeeded so originals are never overwritten unbacked-up.
        if (preMigrationBackupCreated) {
          for (const book of books) {
            const wasLegacy = needsMigrationRaw.some(
              (item) =>
                typeof item.raw === 'object' &&
                item.raw !== null &&
                'id' in item.raw &&
                safeId(String((item.raw as { id: unknown }).id)) === book.id
            );
            if (wasLegacy) {
              await this.saveBook(book);
              migratedCount += 1;
            }
          }
        }
      }

      // One-time migration from legacy v1 `pages/page-*.json`.
      if (books.length === 0) {
        const legacyEntries = await this.fsPort.readJsonDir(
          tauriPaths.legacyPagesDir,
          (name) => name.startsWith('page-') && name.endsWith('.json')
        );
        const legacyPages: NotebookPage[] = [];
        for (const entry of legacyEntries) {
          try {
            legacyPages.push(JSON.parse(entry.text) as NotebookPage);
          } catch {
            // Skip unreadable legacy page file while keeping original file intact.
          }
        }
        if (legacyPages.length > 0) {
          try {
            await this.writePreMigrationBackup('v1-pages', legacyPages);
            preMigrationBackupCreated = true;
          } catch (err) {
            console.warn(`[${APP_CONFIG.identity.appName}] Legacy pre-migration backup failed:`, err);
          }
          const migrated = migrateLegacyPagesToBook(legacyPages);
          await this.saveBook(migrated);
          books.push(migrated);
          migratedCount += 1;
        }
      }
    } else if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      const rawBooks = await idbGetAll<unknown>(db, IDB_STORES.books);
      const legacyRaw = rawBooks.filter((b) => isValidRawBook(b) && needsBookMigration(b));

      if (legacyRaw.length > 0) {
        await this.writePreMigrationBackup('v2-books', legacyRaw);
        preMigrationBackupCreated = true;
      }

      for (const raw of rawBooks) {
        if (isValidRawBook(raw)) {
          const normalized = normalizeBook(raw, books.length + 1);
          books.push(normalized);
          if (needsBookMigration(raw)) {
            await idbPut(db, IDB_STORES.books, normalized);
            migratedCount += 1;
          }
        }
      }

      if (books.length === 0) {
        const legacyPages = await readLegacyIndexedDbPages<NotebookPage>();
        if (legacyPages.length > 0) {
          await this.writePreMigrationBackup('v1-pages', legacyPages);
          preMigrationBackupCreated = true;
          const migrated = migrateLegacyPagesToBook(legacyPages);
          await idbPut(db, IDB_STORES.books, migrated);
          books.push(migrated);
          migratedCount += 1;
        }
      }
    } else {
      const rawBooks = lsRead<unknown[]>(LS_KEYS.books, []);
      const valid = rawBooks.filter(isValidRawBook);
      const needsMig = valid.filter(needsBookMigration);

      if (needsMig.length > 0) {
        await this.writePreMigrationBackup('v2-books', needsMig);
        preMigrationBackupCreated = true;
      }

      for (const raw of valid) {
        books.push(normalizeBook(raw, books.length + 1));
      }
      if (needsMig.length > 0) {
        lsWrite(LS_KEYS.books, books);
        migratedCount = needsMig.length;
      }

      if (books.length === 0) {
        const legacyPages = lsRead<NotebookPage[]>(LS_KEYS.legacyPages, []);
        if (legacyPages.length > 0) {
          await this.writePreMigrationBackup('v1-pages', legacyPages);
          preMigrationBackupCreated = true;
          const migrated = migrateLegacyPagesToBook(legacyPages);
          lsWrite(LS_KEYS.books, [migrated]);
          books.push(migrated);
          migratedCount = 1;
        }
      }
    }

    books.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { books, migratedCount, preMigrationBackupCreated, recoveryNotices };
  }

  /** Convenience wrapper returning just the normalized books array. */
  async loadBooks(): Promise<NotebookBook[]> {
    const res = await this.loadBooksWithReport();
    return res.books;
  }

  private async writePreMigrationBackup(tag: string, rawPayload: unknown[]): Promise<void> {
    const now = new Date();
    const id = `pre-migration-${safeId(tag)}-${buildTimestampKey(now)}`;
    const snapshot = {
      schemaVersion: APP_CONFIG.schemaVersion,
      id,
      label: `Pre-migration backup (${tag}) — ${formatDateStamp(now.toISOString())}`,
      createdAt: now.toISOString(),
      rawPayload,
    };

    if (this.mode === 'tauri-fs') {
      await this.fsPort.atomicWriteText(
        `${tauriPaths.backupsDir}/backup-${id}.json`,
        JSON.stringify(snapshot, null, 2)
      );
      return;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, IDB_STORES.backups, snapshot);
      return;
    }

    const list = lsRead<unknown[]>(LS_KEYS.backups, []);
    list.unshift(snapshot);
    lsWrite(LS_KEYS.backups, list.slice(0, MAX_BACKUP_SNAPSHOTS + 5));
  }

  /** Atomically writes a single book (serialized to prevent out-of-order overwrites). */
  async saveBook(book: NotebookBook): Promise<void> {
    await this.init();
    const cleanBook = normalizeBook(book, 1);

    return this.enqueueWrite(`book:${cleanBook.id}`, async () => {
      if (this.mode === 'tauri-fs') {
        await this.fsPort.atomicWriteText(
          `${tauriPaths.booksDir}/${cleanBook.id}.json`,
          JSON.stringify(cleanBook, null, 2)
        );
        return;
      }

      if (this.mode === 'indexeddb') {
        const db = await openIndexedDb();
        await idbPut(db, IDB_STORES.books, cleanBook);
        return;
      }

      const books = lsRead<NotebookBook[]>(LS_KEYS.books, []);
      const idx = books.findIndex((b) => b.id === cleanBook.id);
      if (idx >= 0) books[idx] = cleanBook;
      else books.push(cleanBook);
      lsWrite(LS_KEYS.books, books);
    });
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
      await idbClear(db, IDB_STORES.books);
      for (const book of books) {
        await idbPut(db, IDB_STORES.books, normalizeBook(book, 1));
      }
      return;
    }

    lsWrite(
      LS_KEYS.books,
      books.map((b, i) => normalizeBook(b, i + 1))
    );
  }

  async moveBookToTrash(book: NotebookBook): Promise<NotebookBook> {
    await this.init();
    const trashed: NotebookBook = {
      ...normalizeBook(book, 1),
      deletedAt: new Date().toISOString(),
    };

    if (this.mode === 'tauri-fs') {
      await this.fsPort.atomicWriteText(
        `${tauriPaths.trashDir}/${trashed.id}.json`,
        JSON.stringify(trashed, null, 2)
      );
      await this.fsPort.removeFile(`${tauriPaths.booksDir}/${trashed.id}.json`);
      return trashed;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, IDB_STORES.trash, trashed);
      await idbDelete(db, IDB_STORES.books, trashed.id);
      return trashed;
    }

    const books = lsRead<NotebookBook[]>(LS_KEYS.books, []).filter((b) => b.id !== trashed.id);
    const trash = lsRead<NotebookBook[]>(LS_KEYS.trash, []).filter((b) => b.id !== trashed.id);
    trash.unshift(trashed);
    lsWrite(LS_KEYS.books, books);
    lsWrite(LS_KEYS.trash, trash);
    return trashed;
  }

  async loadTrash(): Promise<NotebookBook[]> {
    await this.init();
    let items: unknown[] = [];

    if (this.mode === 'tauri-fs') {
      const entries = await this.fsPort.readJsonDir(
        tauriPaths.trashDir,
        (name) => name.endsWith('.json') && !name.endsWith('.tmp')
      );
      for (const entry of entries) {
        try {
          items.push(JSON.parse(entry.text));
        } catch {
          // Ignore corrupt trash entry.
        }
      }
    } else if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      items = await idbGetAll<unknown>(db, IDB_STORES.trash);
    } else {
      items = lsRead<unknown[]>(LS_KEYS.trash, []);
    }

    return items
      .filter(isValidRawBook)
      .map((b, i) => normalizeBook(b, i + 1))
      .sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));
  }

  async restoreBookFromTrash(book: NotebookBook): Promise<NotebookBook> {
    await this.init();
    const { deletedAt: _removed, ...rest } = book;
    const restored: NotebookBook = {
      ...normalizeBook(rest, 1),
      updatedAt: new Date().toISOString(),
    };

    if (this.mode === 'tauri-fs') {
      await this.fsPort.atomicWriteText(
        `${tauriPaths.booksDir}/${restored.id}.json`,
        JSON.stringify(restored, null, 2)
      );
      await this.fsPort.removeFile(`${tauriPaths.trashDir}/${restored.id}.json`);
      return restored;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, IDB_STORES.books, restored);
      await idbDelete(db, IDB_STORES.trash, restored.id);
      return restored;
    }

    const trash = lsRead<NotebookBook[]>(LS_KEYS.trash, []).filter((b) => b.id !== restored.id);
    const books = lsRead<NotebookBook[]>(LS_KEYS.books, []);
    books.push(restored);
    lsWrite(LS_KEYS.trash, trash);
    lsWrite(LS_KEYS.books, books);
    return restored;
  }

  async permanentlyDeleteTrashBook(bookId: string): Promise<void> {
    await this.init();
    const id = safeId(bookId);

    if (this.mode === 'tauri-fs') {
      await this.fsPort.removeFile(`${tauriPaths.trashDir}/${id}.json`);
      return;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbDelete(db, IDB_STORES.trash, id);
      return;
    }

    lsWrite(
      LS_KEYS.trash,
      lsRead<NotebookBook[]>(LS_KEYS.trash, []).filter((b) => b.id !== id)
    );
  }

  async emptyTrash(): Promise<void> {
    const items = await this.loadTrash();
    for (const item of items) {
      await this.permanentlyDeleteTrashBook(item.id);
    }
  }

  async loadBackups(): Promise<BackupSnapshot[]> {
    await this.init();
    let rawList: unknown[] = [];

    if (this.mode === 'tauri-fs') {
      const entries = await this.fsPort.readJsonDir(
        tauriPaths.backupsDir,
        (name) => name.startsWith('backup-') && name.endsWith('.json') && !name.endsWith('.tmp')
      );
      for (const entry of entries) {
        try {
          rawList.push(JSON.parse(entry.text));
        } catch {
          // Ignore corrupt backup snapshot while checking remaining snapshots.
        }
      }
    } else if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      rawList = await idbGetAll<unknown>(db, IDB_STORES.backups);
    } else {
      rawList = lsRead<unknown[]>(LS_KEYS.backups, []);
    }

    return rawList
      .map((item): BackupSnapshot | null => {
        if (typeof item !== 'object' || item === null) return null;
        const snap = item as Partial<BackupSnapshot & { pages?: NotebookPage[] }>;
        if (!snap.id || !snap.createdAt) return null;

        if (Array.isArray(snap.books)) {
          const validBooks = snap.books.filter(isValidRawBook).map((b, i) => normalizeBook(b, i + 1));
          return {
            schemaVersion: snap.schemaVersion ?? APP_CONFIG.schemaVersion,
            id: snap.id,
            label: snap.label || `Backup — ${formatDateStamp(snap.createdAt)}`,
            createdAt: snap.createdAt,
            bookCount: validBooks.length,
            totalPages: validBooks.reduce((sum, b) => sum + b.pages.length, 0),
            books: validBooks,
          };
        }

        if (Array.isArray(snap.pages) && snap.pages.length > 0) {
          const wrapped = migrateLegacyPagesToBook(snap.pages);
          return {
            schemaVersion: APP_CONFIG.schemaVersion,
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

  async createBackup(books: NotebookBook[], manual = false): Promise<BackupSnapshot> {
    await this.init();
    const now = new Date();
    const dateKey = toLocalDateKey(now);
    const id = manual ? `manual-${buildTimestampKey(now)}` : dateKey;
    const normalized = books.map((b, i) => normalizeBook(b, i + 1));
    const totalPages = normalized.reduce((sum, b) => sum + b.pages.length, 0);

    const snapshot: BackupSnapshot = {
      schemaVersion: APP_CONFIG.schemaVersion,
      id,
      label: manual
        ? `Manual snapshot — ${formatDateStamp(now.toISOString())} ${now.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })}`
        : `Daily backup — ${formatDateStamp(now.toISOString())}`,
      createdAt: now.toISOString(),
      bookCount: normalized.length,
      totalPages,
      books: normalized,
    };

    if (this.mode === 'tauri-fs') {
      await this.fsPort.atomicWriteText(
        `${tauriPaths.backupsDir}/backup-${id}.json`,
        JSON.stringify(snapshot, null, 2)
      );
      const all = (await this.loadBackups()).filter((s) => !s.id.startsWith('pre-migration-'));
      for (const old of all.slice(MAX_BACKUP_SNAPSHOTS)) {
        try {
          await this.fsPort.removeFile(`${tauriPaths.backupsDir}/backup-${safeId(old.id)}.json`);
        } catch {
          // Non-critical pruning error
        }
      }
      return snapshot;
    }

    if (this.mode === 'indexeddb') {
      const db = await openIndexedDb();
      await idbPut(db, IDB_STORES.backups, snapshot);
      const all = (await this.loadBackups()).filter((s) => !s.id.startsWith('pre-migration-'));
      for (const old of all.slice(MAX_BACKUP_SNAPSHOTS)) {
        await idbDelete(db, IDB_STORES.backups, old.id);
      }
      return snapshot;
    }

    const list = lsRead<BackupSnapshot[]>(LS_KEYS.backups, []).filter((b) => b.id !== id);
    list.unshift(snapshot);
    lsWrite(LS_KEYS.backups, list.slice(0, MAX_BACKUP_SNAPSHOTS));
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
   * Export Helpers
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
        const { writeTextFile } = await import('@tauri-apps/plugin-fs');
        const selectedPath = await save({
          defaultPath: filename,
          filters: [{ name: filterName, extensions: [extension] }],
        });
        if (!selectedPath) return false;
        await writeTextFile(selectedPath, content);
        return true;
      } catch (err) {
        console.warn(`[${APP_CONFIG.identity.appName}] Native save dialog failed:`, err);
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
    const slug = APP_CONFIG.identity.productSlug;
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
      `${slug}-${slugifyTitle(bookTitle, 'book')}-p${page.pageNumber}.md`,
      md,
      'md',
      'Markdown Document'
    );
  }

  async exportBookAsMarkdown(book: NotebookBook): Promise<boolean> {
    const { appName, productSlug } = APP_CONFIG.identity;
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
      `Exported from ${appName} · ${formatDateStamp(new Date().toISOString())} · ${book.pages.length} pages`,
      '',
      '---',
      '',
      sections.join('\n\n---\n\n'),
      '',
    ].join('\n');

    return this.saveTextExport(
      `${productSlug}-${slugifyTitle(book.title, 'book')}-${toLocalDateKey()}.md`,
      md,
      'md',
      'Markdown Document'
    );
  }

  async exportLibraryAsJson(books: NotebookBook[]): Promise<boolean> {
    const { appName, productSlug } = APP_CONFIG.identity;
    const payload = {
      app: appName,
      schemaVersion: APP_CONFIG.schemaVersion,
      exportedAt: new Date().toISOString(),
      bookCount: books.length,
      totalPages: books.reduce((sum, b) => sum + b.pages.length, 0),
      books,
    };
    return this.saveTextExport(
      `${productSlug}-library-backup-${toLocalDateKey()}.json`,
      JSON.stringify(payload, null, 2),
      'json',
      'JSON Backup'
    );
  }

  exportAsPrintablePdf(pages: NotebookPage[], docTitle: string): void {
    const { marginLine, ruleLine, sepiaMuted, headingRuleStroke } = APP_CONFIG.paperTheme;
    const inkBlue = APP_CONFIG.inks.find((i) => i.id === 'blue')?.hex ?? '#1b3b6f';
    const inkBlack = APP_CONFIG.inks.find((i) => i.id === 'black')?.hex ?? '#1c1b1a';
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
      body { font-family: ${APP_CONFIG.typography.serifUi}; color: ${inkBlack}; background: #fff; margin: 0; padding: 0; }
      .print-page { page-break-after: always; border-left: 2px solid ${marginLine}; padding-left: 16px; min-height: 230mm; }
      .print-page:last-child { page-break-after: auto; }
      .print-header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid ${headingRuleStroke}; padding-bottom: 6px; margin-bottom: 14px; }
      .print-header h1 { margin: 0; font-size: 22px; color: ${inkBlue}; }
      .print-meta { font-size: 11px; color: ${sepiaMuted}; }
      .print-body {
        font-size: 14px;
        line-height: 28px;
        background-image: repeating-linear-gradient(to bottom, transparent 0px, transparent 27px, ${ruleLine} 27px, ${ruleLine} 28px);
      }
      .print-body div, .print-body p { margin: 0; min-height: 28px; }
      .print-body span { line-height: 0; }
      .empty { color: ${sepiaMuted}; font-style: italic; }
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
