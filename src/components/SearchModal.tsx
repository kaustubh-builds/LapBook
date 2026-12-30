import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatDateStamp } from '../constants/notebookConfig';
import type { NotebookBook, NotebookPage } from '../types/notebook';
import { htmlToPlainText } from '../utils/sanitize';
import { CloseIcon, RibbonIcon, SearchIcon } from './Icons';

interface SearchModalProps {
  open: boolean;
  books: NotebookBook[];
  activeBookId: string | null;
  activePageId: string | null;
  onClose: () => void;
  onJumpToBookPage: (bookId: string, pageIndex: number) => void;
}

interface SearchHit {
  book: NotebookBook;
  page: NotebookPage;
  pageIndex: number;
  title: string;
  snippet: string;
  score: number;
}

/** Highlights matching query text cleanly inside React nodes without HTML injection. */
function HighlightedText({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;
  const safeQuery = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${safeQuery})`, 'gi'));
  return (
    <>
      {parts.map((part, idx) =>
        part.toLowerCase() === trimmed.toLowerCase() ? (
          <mark
            key={idx}
            className="bg-[#f2d688] text-[#2a1f12] rounded px-0.5 font-semibold"
          >
            {part}
          </mark>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        )
      )}
    </>
  );
}

/** Extracts a concise context window centered around the first search match. */
function buildSnippet(plain: string, query: string): string {
  const clean = plain.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Blank parchment sheet';
  const trimmedQ = query.trim().toLowerCase();
  if (!trimmedQ) return clean.slice(0, 120);

  const matchIdx = clean.toLowerCase().indexOf(trimmedQ);
  if (matchIdx === -1) return clean.slice(0, 120);

  const start = Math.max(0, matchIdx - 36);
  const end = Math.min(clean.length, matchIdx + trimmedQ.length + 74);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${
    end < clean.length ? '…' : ''
  }`;
}

/**
 * Instant live search across EVERY book and page in the local LapBook library,
 * with a Bookmarked filter tab and full keyboard navigation (↑ ↓ Enter Esc).
 */
export function SearchModal(props: SearchModalProps) {
  if (!props.open) return null;
  return <SearchModalDialog {...props} />;
}

function SearchModalDialog({
  books,
  activeBookId,
  activePageId,
  onClose,
  onJumpToBookPage,
}: SearchModalProps) {
  const [query, setQuery] = useState('');
  const [onlyBookmarked, setOnlyBookmarked] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, []);

  const results = useMemo<SearchHit[]>(() => {
    const q = query.trim().toLowerCase();
    const hits: SearchHit[] = [];

    for (const book of books) {
      book.pages.forEach((page, pageIndex) => {
        if (onlyBookmarked && !page.bookmarked) return;
        const plain = htmlToPlainText(page.bodyHtmlOrBlocks);
        const title = page.heading.trim() || `Untitled Page ${page.pageNumber}`;
        const matchesBook = book.title.toLowerCase().includes(q);
        const matchesTitle = title.toLowerCase().includes(q);
        const matchesBody = plain.toLowerCase().includes(q);

        if (!q || matchesBook || matchesTitle || matchesBody) {
          hits.push({
            book,
            page,
            pageIndex,
            title,
            snippet: buildSnippet(plain, q),
            score: matchesTitle ? 3 : matchesBody ? 2 : matchesBook ? 1 : 0,
          });
        }
      });
    }

    return hits.sort(
      (a, b) =>
        b.score - a.score ||
        a.book.title.localeCompare(b.book.title) ||
        a.page.pageNumber - b.page.pageNumber
    );
  }, [books, onlyBookmarked, query]);

  const safeSelectedIdx =
    results.length === 0 ? 0 : Math.min(selectedIdx, results.length - 1);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(Math.max(0, results.length - 1), i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && results[safeSelectedIdx]) {
      e.preventDefault();
      const hit = results[safeSelectedIdx];
      onJumpToBookPage(hit.book.id, hit.pageIndex);
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-80 flex items-start justify-center pt-[11vh] px-4 bg-[#1c120b]/55 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Search all books and pages"
      onKeyDown={handleKeyDown}
    >
      <div className="parchment-popover w-full max-w-[590px] rounded-xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#d6c7a9]">
          <SearchIcon size={17} className="text-[#7c6b53] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            placeholder="Search across all books, headings, or notes…"
            className="flex-1 bg-transparent border-0 outline-none text-[15px] text-[#2c2217] placeholder:text-[#8c7b64]/70"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[#7c6b53] hover:text-[#2c2217] hover:bg-[#e5dac2] cursor-pointer bg-transparent border-0"
            aria-label="Close search"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="flex items-center justify-between px-4 py-2 bg-[#efe6d0]/70 border-b border-[#dcd0b6] text-[12px]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setOnlyBookmarked(false);
                setSelectedIdx(0);
              }}
              className={`px-2.5 py-0.5 rounded-full border cursor-pointer transition-colors ${
                !onlyBookmarked
                  ? 'bg-[#1b3b6f] text-[#faf4e4] border-[#1b3b6f]'
                  : 'bg-transparent text-[#5e4d39] border-[#cfc0a3] hover:bg-[#e6dac0]'
              }`}
            >
              All Books
            </button>
            <button
              type="button"
              onClick={() => {
                setOnlyBookmarked(true);
                setSelectedIdx(0);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border cursor-pointer transition-colors ${
                onlyBookmarked
                  ? 'bg-[#8b1e24] text-[#faf4e4] border-[#8b1e24]'
                  : 'bg-transparent text-[#5e4d39] border-[#cfc0a3] hover:bg-[#e6dac0]'
              }`}
            >
              <RibbonIcon size={11} filled />
              Bookmarked
            </button>
          </div>
          <span className="text-[#7c6b53]">
            {results.length} {results.length === 1 ? 'match' : 'matches'}
          </span>
        </div>

        <ul className="max-h-[340px] overflow-y-auto m-0 p-2 list-none space-y-1">
          {results.length === 0 ? (
            <li className="py-10 text-center text-[13.5px] italic text-[#7c6b53]">
              No matching notes found across your books.
            </li>
          ) : (
            results.map((hit, idx) => {
              const isSelected = idx === safeSelectedIdx;
              const isCurrent =
                hit.book.id === activeBookId && hit.page.id === activePageId;
              return (
                <li key={`${hit.book.id}-${hit.page.id}`}>
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => {
                      onJumpToBookPage(hit.book.id, hit.pageIndex);
                      onClose();
                    }}
                    className={`w-full text-left px-3.5 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#e6dac0] border-[#c4b18d]'
                        : 'bg-transparent border-transparent hover:bg-[#ede3cb]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-[#4a3222] text-[#f0e0c4] shrink-0 max-w-[130px] truncate">
                          <HighlightedText text={hit.book.title} query={query} />
                        </span>
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#d9cbb0] text-[#4a3b2a] tabular-nums shrink-0">
                          p.{hit.page.pageNumber}
                        </span>
                        <span
                          className="text-[14px] font-bold text-[#1b3b6f] truncate"
                          style={{ fontFamily: 'var(--serif-ui)' }}
                        >
                          <HighlightedText text={hit.title} query={query} />
                        </span>
                        {hit.page.bookmarked && (
                          <RibbonIcon
                            size={12}
                            filled
                            className="text-[#8b1e24] shrink-0"
                          />
                        )}
                      </div>
                      <span className="text-[11px] text-[#7c6b53] shrink-0">
                        {isCurrent ? 'Open now' : formatDateStamp(hit.page.createdAt)}
                      </span>
                    </div>
                    <p className="m-0 mt-1 text-[12.5px] text-[#4f4233] line-clamp-2 leading-snug">
                      <HighlightedText text={hit.snippet} query={query} />
                    </p>
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <div className="flex items-center justify-between px-4 py-2 text-[11px] text-[#7c6b53] border-t border-[#dcd0b6] bg-[#efe6d0]/55">
          <span>↑ ↓ to navigate · Enter to open book & page</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
}
