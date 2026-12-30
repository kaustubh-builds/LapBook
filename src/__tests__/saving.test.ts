import { describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../config/appConfig';
import { createBlankPage, createNewBook } from '../constants/notebookConfig';
import { StorageService } from '../services/storageService';
import { tauriPaths, type FileSystemPort, type RawDirEntry } from '../storage/adapters';

function createMemoryFsPort(options?: { failOnWritePath?: string }): {
  port: FileSystemPort;
  files: Map<string, string>;
  writeLog: string[];
} {
  const files = new Map<string, string>();
  const writeLog: string[] = [];

  const port: FileSystemPort = {
    async ensureDirs() {},
    async readJsonDir(dirPath, filterFn) {
      const prefix = `${dirPath}/`;
      const out: RawDirEntry[] = [];
      for (const [key, value] of files.entries()) {
        if (!key.startsWith(prefix)) continue;
        const name = key.slice(prefix.length);
        if (!name.includes('/') && filterFn(name)) {
          out.push({ fileName: name, text: value });
        }
      }
      return out;
    },
    async readText(path) {
      return files.get(path) ?? null;
    },
    async atomicWriteText(path, content) {
      writeLog.push(path);
      if (options?.failOnWritePath && path.includes(options.failOnWritePath)) {
        throw new Error('Disk full');
      }
      files.set(path, content);
    },
    async removeFile(path) {
      files.delete(path);
    },
    async exists(path) {
      return files.has(path);
    },
  };

  return { port, files, writeLog };
}

describe('StorageService atomic saving, backups, migration, and recovery', () => {
  it('writes books atomically with schemaVersion and propagates write errors', async () => {
    const mem = createMemoryFsPort();
    const service = new StorageService(mem.port);

    const book = createNewBook('Field Notes');
    await service.saveBook(book);

    const storedRaw = mem.files.get(`${tauriPaths.booksDir}/${book.id}.json`);
    expect(storedRaw).toBeDefined();
    const parsed = JSON.parse(storedRaw!);
    expect(parsed.schemaVersion).toBe(APP_CONFIG.schemaVersion);
    expect(parsed.title).toBe('Field Notes');

    const failMem = createMemoryFsPort({ failOnWritePath: book.id });
    const failingService = new StorageService(failMem.port);
    await expect(failingService.saveBook(book)).rejects.toThrow('Disk full');
  });

  it('creates a pre-migration backup before upgrading legacy v2 books', async () => {
    const mem = createMemoryFsPort();
    const legacyBook = {
      id: 'old-journal',
      title: 'Old Journal',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      currentPageIndex: 0,
      currentSpreadIndex: 0,
      pages: [createBlankPage(1, { bodyHtmlOrBlocks: '<div>Legacy line</div>' })],
    };
    mem.files.set(
      `${tauriPaths.booksDir}/old-journal.json`,
      JSON.stringify(legacyBook)
    );

    const service = new StorageService(mem.port);
    const result = await service.loadBooksWithReport();

    expect(result.preMigrationBackupCreated).toBe(true);
    expect(result.migratedCount).toBe(1);
    expect(result.books[0].schemaVersion).toBe(APP_CONFIG.schemaVersion);
    expect(result.books[0].pages[0].bodyHtmlOrBlocks).toBe('<p>Legacy line</p>');

    const backupKeys = Array.from(mem.files.keys()).filter((k) =>
      k.startsWith(`${tauriPaths.backupsDir}/backup-pre-migration-v2-books-`)
    );
    expect(backupKeys).toHaveLength(1);
    // Pre-migration backup occurred BEFORE overwriting the book file.
    const backupWriteIdx = mem.writeLog.findIndex((p) => p === backupKeys[0]);
    const bookWriteIdx = mem.writeLog.findIndex(
      (p) => p === `${tauriPaths.booksDir}/old-journal.json`
    );
    expect(backupWriteIdx).toBeGreaterThanOrEqual(0);
    expect(backupWriteIdx).toBeLessThan(bookWriteIdx);
  });

  it('quarantines corrupted book JSON and recovers it from the newest backup', async () => {
    const mem = createMemoryFsPort();
    const service = new StorageService(mem.port);

    const goodBook = createNewBook('Diary');
    goodBook.id = 'diary';
    goodBook.pages[0].bodyHtmlOrBlocks = '<p>Safe backup memory</p>';
    await service.createBackup([goodBook], false);

    // Corrupt the live book file.
    mem.files.set(`${tauriPaths.booksDir}/diary.json`, '{ broken json !!!');

    const result = await service.loadBooksWithReport();
    expect(result.recoveryNotices).toHaveLength(1);
    expect(result.recoveryNotices[0].recovered).toBe(true);
    expect(result.books).toHaveLength(1);
    expect(result.books[0].pages[0].bodyHtmlOrBlocks).toBe('<p>Safe backup memory</p>');

    const quarantined = Array.from(mem.files.keys()).filter((k) =>
      k.startsWith(`${tauriPaths.corruptedDir}/diary.`)
    );
    expect(quarantined).toHaveLength(1);
  });

  it('soft-deletes to trash before removing the active book and restores cleanly', async () => {
    const mem = createMemoryFsPort();
    const service = new StorageService(mem.port);
    const book = createNewBook('Travel Log');

    await service.saveBook(book);
    const trashed = await service.moveBookToTrash(book);

    expect(mem.files.has(`${tauriPaths.booksDir}/${book.id}.json`)).toBe(false);
    expect(mem.files.has(`${tauriPaths.trashDir}/${book.id}.json`)).toBe(true);

    const restored = await service.restoreBookFromTrash(trashed);
    expect(restored.deletedAt).toBeUndefined();
    expect(mem.files.has(`${tauriPaths.booksDir}/${book.id}.json`)).toBe(true);
    expect(mem.files.has(`${tauriPaths.trashDir}/${book.id}.json`)).toBe(false);
  });

  it('serializes concurrent saves so the latest revision wins on disk', async () => {
    const order: string[] = [];
    const files = new Map<string, string>();
    const port: FileSystemPort = {
      async ensureDirs() {},
      async readJsonDir() {
        return [];
      },
      async readText(path) {
        return files.get(path) ?? null;
      },
      async atomicWriteText(path, content) {
        const parsed = JSON.parse(content) as { title: string };
        // Delay the first write intentionally to verify serialization.
        if (parsed.title === 'First') {
          await new Promise((r) => setTimeout(r, 30));
        }
        order.push(parsed.title);
        files.set(path, content);
      },
      async removeFile() {},
      async exists() {
        return false;
      },
    };

    const service = new StorageService(port);
    const first = createNewBook('First');
    const second = { ...first, title: 'Second' };

    await Promise.all([service.saveBook(first), service.saveBook(second)]);
    expect(order).toEqual(['First', 'Second']);
    const finalParsed = JSON.parse(files.get(`${tauriPaths.booksDir}/${first.id}.json`)!);
    expect(finalParsed.title).toBe('Second');
  });
});
