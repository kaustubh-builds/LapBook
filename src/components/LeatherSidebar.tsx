import React, { useEffect, useMemo, useRef, useState } from 'react';
import { APP_CONFIG } from '../config/appConfig';
import type { NotebookBook } from '../types/notebook';
import {
  BookIcon,
  ChevronLeftIcon,
  MoreDotsIcon,
  PlusIcon,
  RibbonIcon,
  TrashIcon,
} from './Icons';

interface LeatherSidebarProps {
  books: NotebookBook[];
  activeBookId: string | null;
  collapsed: boolean;
  /** When true, mounts as a floating hover drawer in Fullscreen Focus Mode. */
  overlayMode?: boolean;
  /** Controls slide-in visibility when `overlayMode` is active. */
  overlayOpen?: boolean;
  onSelectBook: (bookId: string) => void;
  onCreateBook: (title: string) => void;
  onRenameBook: (bookId: string, newTitle: string) => void;
  onDeleteBook: (bookId: string) => void;
  onToggleCollapse: () => void;
}

/**
 * Stitched dark saddle-brown leather spine panel (`#4A3222` to `#362317`)
 * displaying **`MY BOOKS`** — each item represents a separate local notebook
 * persisted at `Documents/OldBookNotes/books/{bookId}.json`.
 *
 * Zero `+ New Page` button lives here: pages are created automatically when
 * turning past the final page of a book with Right Arrow / `Next >`.
 * The bottom **`+ New Book`** button opens a clean inline input to name and
 * create a brand-new 2-page notebook spread immediately.
 */
export function LeatherSidebar({
  books,
  activeBookId,
  collapsed,
  overlayMode = false,
  overlayOpen = false,
  onSelectBook,
  onCreateBook,
  onRenameBook,
  onDeleteBook,
  onToggleCollapse,
}: LeatherSidebarProps) {
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [menuBookId, setMenuBookId] = useState<string | null>(null);
  const [renamingBookId, setRenamingBookId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const createInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const activeItemRef = useRef<HTMLDivElement | null>(null);

  const totalPagesAcrossLibrary = useMemo(
    () => books.reduce((sum, b) => sum + b.pages.length, 0),
    [books]
  );

  useEffect(() => {
    if (creating) {
      window.setTimeout(() => createInputRef.current?.focus(), 20);
    }
  }, [creating]);

  useEffect(() => {
    if (renamingBookId) {
      window.setTimeout(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      }, 20);
    }
  }, [renamingBookId]);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: 'smooth',
    });
  }, [activeBookId]);

  // Close overflow menu when clicking anywhere outside.
  useEffect(() => {
    if (!menuBookId) return;
    const onClick = () => setMenuBookId(null);
    window.addEventListener('click', onClick);
    return () => window.removeEventListener('click', onClick);
  }, [menuBookId]);

  const submitCreateBook = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTitle.trim();
    if (!cleaned) return;
    onCreateBook(cleaned);
    setNewTitle('');
    setCreating(false);
  };

  const commitRename = (bookId: string) => {
    const cleaned = renameDraft.trim();
    if (cleaned) onRenameBook(bookId, cleaned);
    setRenamingBookId(null);
  };

  const isHidden = overlayMode ? !overlayOpen : collapsed;

  return (
    <aside
      className={`leather-sidebar ${overlayMode ? 'leather-sidebar-overlay' : ''}`}
      data-open={overlayMode ? (overlayOpen ? 'true' : 'false') : undefined}
      style={
        !overlayMode && collapsed
          ? {
              width: 0,
              minWidth: 0,
              opacity: 0,
              pointerEvents: 'none',
            }
          : undefined
      }
      aria-label="My notebook library"
      aria-hidden={isHidden}
    >
      {/* Vertical spine ridge detail near the right binding edge */}
      <div className="leather-spine-ridge" aria-hidden="true" />

      {/* Header with brass "MY BOOKS" embossing */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-5 pb-3 border-b border-[#d4b88c]/20">
        <div>
          <h2 className="leather-header-title m-0">{APP_CONFIG.identity.sidebarHeading}</h2>
          <p className="text-[11px] text-[#cbb696]/72 mt-0.5 mb-0">
            {books.length} {books.length === 1 ? 'book' : 'books'} ·{' '}
            {totalPagesAcrossLibrary}{' '}
            {totalPagesAcrossLibrary === 1 ? 'page' : 'pages'}
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-[#d4b88c]/25 bg-black/15 text-[#d4b88c] hover:bg-[#d4b88c]/20 hover:text-[#f2dfc0] transition-colors cursor-pointer"
          title={overlayMode ? 'Hide books drawer' : 'Tuck leather sidebar away'}
          aria-label={overlayMode ? 'Hide books drawer' : 'Collapse books sidebar'}
        >
          <ChevronLeftIcon size={14} />
        </button>
      </div>

      {/* Scrollable shelf of separate books / notebooks */}
      <nav className="leather-scroll relative z-10 flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-1.5">
        {books.map((book) => {
          const isActive = book.id === activeBookId;
          const isRenaming = renamingBookId === book.id;
          const hasBookmark = book.pages.some((p) => p.bookmarked);

          return (
            <div
              key={book.id}
              ref={isActive ? activeItemRef : null}
              className="group relative"
            >
              {isRenaming ? (
                <div className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-[#d4b88c]/55 bg-black/30">
                  <BookIcon size={14} className="text-[#d4b88c] shrink-0" />
                  <input
                    ref={renameInputRef}
                    type="text"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRename(book.id);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setRenamingBookId(null);
                      }
                    }}
                    onBlur={() => commitRename(book.id)}
                    maxLength={60}
                    aria-label="Rename book"
                    className="w-full bg-transparent border-0 outline-none text-[13px] text-[#fff2d9] font-medium"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => onSelectBook(book.id)}
                  className="leather-page-item pr-11 items-center"
                >
                  <span
                    className={`inline-flex items-center justify-center w-7 h-7 rounded-md shrink-0 border ${
                      isActive
                        ? 'bg-[#d4b88c]/28 text-[#fff0d4] border-[#d4b88c]/55'
                        : 'bg-black/22 text-[#d4b88c]/82 border-[#d4b88c]/18'
                    }`}
                  >
                    <BookIcon size={14} />
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-[13.5px] font-medium text-[#f6ebd7]">
                      <span className="truncate">{book.title}</span>
                      {hasBookmark && (
                        <RibbonIcon
                          size={10}
                          filled
                          className="text-[#e05259] shrink-0"
                        />
                      )}
                    </span>
                    <span className="block text-[11px] text-[#c7b190]/72 mt-0.5 tabular-nums">
                      {book.pages.length} {book.pages.length === 1 ? 'page' : 'pages'}
                    </span>
                  </span>
                </button>
              )}

              {/* Subtle hover overflow menu (`...`) for Rename / Move to Trash */}
              {!isRenaming && (
                <div className="absolute right-2 top-1/2 -translate-y-1/2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuBookId((cur) => (cur === book.id ? null : book.id));
                    }}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded text-[#d4b88c]/75 hover:text-[#fff0d4] hover:bg-black/30 transition-all cursor-pointer bg-transparent border-0"
                    title="Book options (rename or trash)"
                    aria-label={`Options for ${book.title}`}
                    aria-expanded={menuBookId === book.id}
                  >
                    <MoreDotsIcon size={14} />
                  </button>

                  {menuBookId === book.id && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="parchment-popover absolute right-0 top-8 z-50 w-40 rounded-lg py-1 text-[12px] overflow-hidden"
                      role="menu"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuBookId(null);
                          setRenameDraft(book.title);
                          setRenamingBookId(book.id);
                        }}
                        className="w-full text-left px-3 py-1.5 hover:bg-[#e5d9be] text-[#2f261c] cursor-pointer bg-transparent border-0 font-medium"
                      >
                        Rename Book
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuBookId(null);
                          onDeleteBook(book.id);
                        }}
                        className="w-full flex items-center gap-1.5 text-left px-3 py-1.5 hover:bg-[#f2dede] text-[#8b1e24] cursor-pointer bg-transparent border-0 font-medium"
                      >
                        <TrashIcon size={12} />
                        Move to Trash
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Bottom `+ New Book` inline creator — NO manual `+ New Page` button exists */}
      <div className="relative z-10 p-3.5 pt-2.5 border-t border-[#d4b88c]/20 bg-black/15">
        {creating ? (
          <form onSubmit={submitCreateBook} className="space-y-2">
            <input
              ref={createInputRef}
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setCreating(false);
                  setNewTitle('');
                }
              }}
              placeholder="Name your new book…"
              maxLength={60}
              aria-label="New book title"
              className="w-full px-2.5 py-1.5 rounded-md border border-[#d4b88c]/55 bg-[#2a1c13] text-[13px] text-[#f8eedb] placeholder:text-[#bfa888]/65 outline-none focus:border-[#e8cfa4]"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="submit"
                disabled={!newTitle.trim()}
                className="flex-1 py-1.5 rounded-md border border-[#d4b88c]/55 bg-[#d4b88c]/25 text-[#fff2d8] hover:bg-[#d4b88c]/38 disabled:opacity-45 text-[12px] font-semibold cursor-pointer"
              >
                Create Book
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setNewTitle('');
                }}
                className="px-2.5 py-1.5 rounded-md border border-[#d4b88c]/22 bg-transparent text-[#cbb696] hover:text-[#f5e7ce] text-[12px] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="leather-new-btn"
            title="Create a brand-new book with 2 blank pages"
          >
            <PlusIcon size={15} />
            <span>New Book</span>
          </button>
        )}
      </div>
    </aside>
  );
}
