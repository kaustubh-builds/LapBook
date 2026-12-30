import { describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../config/appConfig';
import { createBlankPage } from '../constants/notebookConfig';
import {
  findBookInBackups,
  isValidRawBook,
  migrateLegacyPagesToBook,
  needsBookMigration,
  normalizeBook,
} from '../storage/migration';
import type { BackupSnapshot, NotebookPage } from '../types/notebook';
import { sanitizePageHtml } from '../utils/sanitize';

describe('sanitization and schema migration', () => {
  it('sanitizes dangerous pasted HTML and strips disallowed fonts and external tags', () => {
    const malicious =
      '<script>alert(1)</script><style>body{display:none}</style>' +
      '<img src="https://evil.example/x.png" onerror="alert(2)">' +
      '<div onclick="evil()"><span style="font-family: \'Comic Sans MS\'; font-size: 99px; color: #8B1E24;">Safe <b>bold</b></span></div>' +
      '<iframe src="https://example.com"></iframe>';

    const clean = sanitizePageHtml(malicious);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<style');
    expect(clean).not.toContain('<img');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('Comic Sans');
    expect(clean).not.toContain('https://');
    expect(clean).toContain('data-ink="red"');
    expect(clean).toContain(`data-size="${APP_CONFIG.typography.fontSizeMax}"`);
    expect(clean).toContain('<strong>bold</strong>');
  });

  it('normalizes invalid font/ink ids, clamps sizes, and upgrades schemaVersion', () => {
    const raw = {
      id: 'legacy-book!!',
      title: '  Old Notes  ',
      pages: [
        {
          id: 'p1',
          pageNumber: 1,
          heading: '',
          bodyHtmlOrBlocks: '<div>Hello</div>',
          font: 'unknown-font' as never,
          fontSize: 72,
          inkColor: 'neon-green' as never,
          headingInk: 'purple' as never,
          bookmarked: true,
        },
      ],
    };

    expect(needsBookMigration(raw)).toBe(true);
    const normalized = normalizeBook(raw as unknown as Parameters<typeof normalizeBook>[0], 1);
    expect(normalized.schemaVersion).toBe(APP_CONFIG.schemaVersion);
    expect(normalized.id).toBe('legacy-book');
    expect(normalized.title).toBe('Old Notes');
    expect(normalized.pages[0].heading).toBe('page-1');
    expect(normalized.pages[0].font).toBe(APP_CONFIG.typography.defaultFont);
    expect(normalized.pages[0].inkColor).toBe(APP_CONFIG.typography.defaultInk);
    expect(normalized.pages[0].headingInk).toBe(APP_CONFIG.typography.headingInk);
    expect(normalized.pages[0].fontSize).toBe(APP_CONFIG.typography.fontSizeMax);
    expect(normalized.pages[0].bodyHtmlOrBlocks).toBe('<p>Hello</p>');
  });

  it('validates books strictly and rejects corrupted shapes', () => {
    expect(isValidRawBook(null)).toBe(false);
    expect(isValidRawBook({ id: 'abc', pages: [] })).toBe(false);
    expect(isValidRawBook({ id: 'abc', pages: [{ bodyHtmlOrBlocks: 42 }] })).toBe(false);
    expect(isValidRawBook({ id: 'abc', pages: [{ bodyHtmlOrBlocks: '<p>ok</p>' }] })).toBe(true);
  });

  it('migrates legacy v1 flat pages into an even-length v3 book', () => {
    const legacyPages: NotebookPage[] = [
      {
        id: 'pg-a',
        pageNumber: 1,
        heading: 'Opening',
        bodyHtmlOrBlocks: '<div>First entry</div>',
        font: 'kalam',
        fontSize: 22,
        inkColor: 'black',
        bookmarked: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const migrated = migrateLegacyPagesToBook(legacyPages);
    expect(migrated.schemaVersion).toBe(APP_CONFIG.schemaVersion);
    expect(migrated.pages).toHaveLength(2);
    expect(migrated.pages[0].heading).toBe('Opening');
    expect(migrated.pages[0].bodyHtmlOrBlocks).toBe('<p>First entry</p>');
    expect(migrated.pages[1].heading).toBe('page-2');
  });

  it('recovers a book from the newest valid backup snapshot', () => {
    const older: BackupSnapshot = {
      id: '2026-12-01',
      label: 'Older',
      createdAt: '2026-12-01T10:00:00.000Z',
      bookCount: 1,
      totalPages: 1,
      books: [
        normalizeBook(
          { id: 'journal', title: 'Journal', pages: [createBlankPage(1, { id: 'p1', bodyHtmlOrBlocks: '<p>old</p>' })] },
          1
        ),
      ],
    };
    const newer: BackupSnapshot = {
      id: '2026-12-20',
      label: 'Newer',
      createdAt: '2026-12-20T10:00:00.000Z',
      bookCount: 1,
      totalPages: 1,
      books: [
        normalizeBook(
          { id: 'journal', title: 'Journal', pages: [createBlankPage(1, { id: 'p1', bodyHtmlOrBlocks: '<p>fresh</p>' })] },
          1
        ),
      ],
    };

    const hit = findBookInBackups('journal', [older, newer]);
    expect(hit).not.toBeNull();
    expect(hit!.backup.label).toBe('Newer');
    expect(hit!.book.pages[0].bodyHtmlOrBlocks).toBe('<p>fresh</p>');
  });
});
