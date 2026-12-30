import { useState } from 'react';
import { APP_CONFIG } from '../config/appConfig';
import { formatDateStamp } from '../constants/notebookConfig';
import { storageService } from '../services/storageService';
import type {
  BackupSnapshot,
  NotebookBook,
  NotebookPage,
  StorageInfo,
} from '../types/notebook';
import {
  CloseIcon,
  DownloadIcon,
  RestoreIcon,
  ShieldCheckIcon,
  TrashIcon,
} from './Icons';

interface SaveInfoPopoverProps {
  open: boolean;
  activeBook: NotebookBook;
  activePage: NotebookPage;
  books: NotebookBook[];
  trash: NotebookBook[];
  backups: BackupSnapshot[];
  storageInfo: StorageInfo;
  onClose: () => void;
  onCreateBackup: () => Promise<void>;
  onRestoreBackup: (snapshot: BackupSnapshot) => Promise<void>;
  onRestoreTrash: (book: NotebookBook) => Promise<void>;
  onDeleteTrashPermanently: (bookId: string) => Promise<void>;
  onEmptyTrash: () => Promise<void>;
  onNotify: (msg: string) => void;
}

type PopoverTab = 'storage' | 'backups' | 'trash';

/**
 * Popover anchored beneath the sage-green `Safe Local Auto-Save` badge.
 * Exposes local folder status (`books/`), single-page / current-book / full-library
 * exports, rolling daily backup snapshots, and the Safe Trash Bin for deleted books.
 */
export function SaveInfoPopover({
  open,
  activeBook,
  activePage,
  books,
  trash,
  backups,
  storageInfo,
  onClose,
  onCreateBackup,
  onRestoreBackup,
  onRestoreTrash,
  onDeleteTrashPermanently,
  onEmptyTrash,
  onNotify,
}: SaveInfoPopoverProps) {
  const [tab, setTab] = useState<PopoverTab>('storage');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-75"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="parchment-popover absolute top-[58px] right-3 w-[396px] max-w-[calc(100vw-24px)] rounded-xl overflow-hidden"
        role="dialog"
        aria-label="Local storage, backups, exports, and trash bin"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#d6c7a9]">
          <div className="flex items-center gap-2 text-[#365740]">
            <ShieldCheckIcon size={16} />
            <div>
              <h3
                className="m-0 text-[14px] font-bold leading-tight"
                style={{ fontFamily: 'var(--serif-ui)' }}
              >
                Safe 100% Local Storage
              </h3>
              <p className="m-0 text-[11px] text-[#5e6e60]">
                {storageInfo.mode === 'tauri-fs'
                  ? 'Atomic .tmp → rename per-book files'
                  : 'Browser offline preview fallback active'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[#7c6b53] hover:text-[#2c2217] hover:bg-[#e5dac2] cursor-pointer bg-transparent border-0"
            aria-label="Close popover"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="flex border-b border-[#d6c7a9] bg-[#efe5ce]/70 text-[12px] font-semibold">
          {(
            [
              { id: 'storage', label: 'Export & Info' },
              { id: 'backups', label: `Backups (${backups.length})` },
              { id: 'trash', label: `Trash (${trash.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex-1 py-2 border-0 border-b-2 transition-colors cursor-pointer bg-transparent ${
                tab === item.id
                  ? 'border-[#1b3b6f] text-[#1b3b6f]'
                  : 'border-transparent text-[#6f5e48] hover:text-[#352a1e]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="p-4 max-h-[380px] overflow-y-auto space-y-3 text-[12.5px]">
          {tab === 'storage' && (
            <>
              <div className="rounded-lg border border-[#d6c7a9] bg-[#faf5e8] p-3">
                <div className="text-[11px] uppercase tracking-wider font-semibold text-[#7c6b53]">
                  Storage Location
                </div>
                <div className="mt-1 font-mono text-[11.5px] text-[#2e241a] break-all">
                  {storageInfo.locationLabel}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[#5e5140]">
                  <span>
                    {storageInfo.bookCount}{' '}
                    {storageInfo.bookCount === 1 ? 'book' : 'books'}
                  </span>
                  <span>•</span>
                  <span>
                    {storageInfo.pageCount}{' '}
                    {storageInfo.pageCount === 1 ? 'page' : 'pages'}
                  </span>
                  <span>•</span>
                  <span>
                    {storageInfo.backupCount}{' '}
                    {storageInfo.backupCount === 1 ? 'backup' : 'backups'}
                  </span>
                  <span>•</span>
                  <span>{storageInfo.trashCount} in trash</span>
                </div>
                {storageInfo.mode !== 'tauri-fs' && (
                  <p className="m-0 mt-2 text-[11px] text-[#6d5b44] leading-snug">
                    Running in browser preview mode. In the packaged Tauri desktop
                    app, each book saves straight to{' '}
                    <code>
                      Documents/{APP_CONFIG.identity.storageFolder}/{APP_CONFIG.identity.booksSubdir}/{'{bookId}'}.json
                    </code>.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-[11px] uppercase tracking-wider font-semibold text-[#7c6b53]">
                  Export Current Page
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      storageService.exportAsPrintablePdf(
                        [activePage],
                        `${activeBook.title} — Page ${activePage.pageNumber}`
                      );
                      onNotify('Opened printable PDF view for current page');
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md border border-[#cbb99a] bg-[#faf5e8] text-[#352a1e] hover:bg-[#ebe0c6] cursor-pointer font-medium"
                  >
                    <DownloadIcon size={13} />
                    PDF / Print
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const saved = await storageService.exportPageAsMarkdown(
                          activeBook.title,
                          activePage
                        );
                        if (saved) onNotify('Exported current page as Markdown');
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-md border border-[#cbb99a] bg-[#faf5e8] text-[#352a1e] hover:bg-[#ebe0c6] cursor-pointer font-medium"
                  >
                    <DownloadIcon size={13} />
                    Markdown (.md)
                  </button>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <div className="text-[11px] uppercase tracking-wider font-semibold text-[#7c6b53]">
                  Export Book / Library
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      storageService.exportAsPrintablePdf(
                        activeBook.pages,
                        activeBook.title
                      );
                      onNotify(`Opened printable PDF for "${activeBook.title}"`);
                    }}
                    className="px-2 py-2 rounded-md border border-[#cbb99a] bg-[#faf5e8] text-[#352a1e] hover:bg-[#ebe0c6] cursor-pointer font-medium text-[11.5px]"
                  >
                    Book PDF
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const saved = await storageService.exportBookAsMarkdown(activeBook);
                        if (saved) onNotify(`Exported "${activeBook.title}" as Markdown`);
                      })
                    }
                    className="px-2 py-2 rounded-md border border-[#cbb99a] bg-[#faf5e8] text-[#352a1e] hover:bg-[#ebe0c6] cursor-pointer font-medium text-[11.5px]"
                  >
                    Book .md
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const saved = await storageService.exportLibraryAsJson(books);
                        if (saved) onNotify('Exported entire library JSON backup');
                      })
                    }
                    className="px-2 py-2 rounded-md border border-[#cbb99a] bg-[#faf5e8] text-[#352a1e] hover:bg-[#ebe0c6] cursor-pointer font-medium text-[11.5px]"
                  >
                    All .json
                  </button>
                </div>
              </div>
            </>
          )}

          {tab === 'backups' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="m-0 text-[11.5px] text-[#5e5140]">
                  Rolling daily snapshots keep up to {APP_CONFIG.timing.maxBackupSnapshots} days safely.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(onCreateBackup)}
                  className="shrink-0 px-2.5 py-1.5 rounded-md border border-[#365740]/40 bg-[#e7efe5] text-[#2e4d37] hover:bg-[#d8e6d5] font-semibold text-[11.5px] cursor-pointer"
                >
                  + Snapshot
                </button>
              </div>

              {backups.length === 0 ? (
                <p className="py-6 text-center italic text-[#7c6b53] m-0">
                  No snapshots yet. Click “+ Snapshot” above anytime.
                </p>
              ) : (
                <ul className="m-0 p-0 list-none space-y-1.5">
                  {backups.map((snap) => (
                    <li
                      key={snap.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#d6c7a9] bg-[#faf5e8] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold text-[#352a1e] truncate">
                          {snap.label}
                        </div>
                        <div className="text-[11px] text-[#7c6b53]">
                          {snap.bookCount} {snap.bookCount === 1 ? 'book' : 'books'} ·{' '}
                          {snap.totalPages} {snap.totalPages === 1 ? 'page' : 'pages'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(async () => {
                            await onRestoreBackup(snap);
                            onClose();
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#1b3b6f]/35 text-[#1b3b6f] hover:bg-[#1b3b6f]/10 text-[11px] font-semibold cursor-pointer bg-transparent shrink-0"
                      >
                        <RestoreIcon size={12} />
                        Restore
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {tab === 'trash' && (
            <>
              <div className="flex items-center justify-between gap-2">
                <p className="m-0 text-[11.5px] text-[#5e5140]">
                  Deleted books stay safely recoverable here.
                </p>
                {trash.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(onEmptyTrash)}
                    className="shrink-0 px-2.5 py-1 rounded-md border border-[#8b1e24]/35 bg-[#f7e4e4] text-[#8b1e24] hover:bg-[#eed2d2] font-semibold text-[11px] cursor-pointer"
                  >
                    Empty Trash
                  </button>
                )}
              </div>

              {trash.length === 0 ? (
                <p className="py-6 text-center italic text-[#7c6b53] m-0">
                  Trash bin is empty.
                </p>
              ) : (
                <ul className="m-0 p-0 list-none space-y-1.5">
                  {trash.map((book) => (
                    <li
                      key={book.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#d6c7a9] bg-[#faf5e8] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-[#352a1e] truncate">
                          {book.title}
                        </div>
                        <div className="text-[11px] text-[#7c6b53]">
                          {book.pages.length} {book.pages.length === 1 ? 'page' : 'pages'} · Removed{' '}
                          {book.deletedAt ? formatDateStamp(book.deletedAt) : 'recently'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              await onRestoreTrash(book);
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#365740]/40 text-[#365740] hover:bg-[#e7efe5] text-[11px] font-semibold cursor-pointer bg-transparent"
                        >
                          <RestoreIcon size={12} />
                          Restore
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              await onDeleteTrashPermanently(book.id);
                            })
                          }
                          className="p-1 rounded text-[#8b1e24]/75 hover:text-[#8b1e24] hover:bg-[#f7e4e4] cursor-pointer bg-transparent border-0"
                          title="Delete permanently"
                          aria-label="Delete book permanently"
                        >
                          <TrashIcon size={13} />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
