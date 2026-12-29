import { useEffect, useMemo, useRef, useState } from 'react';
import type { NotebookPage } from '../types/notebook';
import { htmlToPlainText } from '../utils/sanitize';
import {
  ChevronLeftIcon,
  PlusIcon,
  RibbonIcon,
  TrashIcon,
} from './Icons';

interface LeatherSidebarProps {
  pages: NotebookPage[];
  activePageId: string | null;
  collapsed: boolean;
  /** When true, mounts as a floating hover drawer in Fullscreen Focus Mode. */
  overlayMode?: boolean;
  /** Controls slide-in visibility when `overlayMode` is active. */
  overlayOpen?: boolean;
  onSelectPage: (pageId: string) => void;
  onNewPage: () => void;
  onToggleBookmark: (pageId: string) => void;
  onDeletePage: (pageId: string) => void;
  onToggleCollapse: () => void;
}

/**
 * Stitched dark saddle-brown leather spine panel (`#4A3222` to `#362317`).
 * Features muted gold/brass typography (`MY PAGES`), a bookmark quick-filter,
 * scrollable page list with active highlight and crimson/gold ribbon markers,
 * automatic scroll-into-view when turning pages via keyboard, and a `+ New Page`
 * button at the bottom.
 *
 * Also doubles as a smooth slide-out overlay drawer along the left edge during
 * Fullscreen Focus Mode so you can jump pages without leaving fullscreen.
 */
export function LeatherSidebar({
  pages,
  activePageId,
  collapsed,
  overlayMode = false,
  overlayOpen = false,
  onSelectPage,
  onNewPage,
  onToggleBookmark,
  onDeletePage,
  onToggleCollapse,
}: LeatherSidebarProps) {
  const [filterBookmarked, setFilterBookmarked] = useState(false);
  const activeItemRef = useRef<HTMLDivElement | null>(null);

  const bookmarkedCount = useMemo(
    () => pages.filter((p) => p.bookmarked).length,
    [pages]
  );

  const visiblePages = useMemo(
    () => (filterBookmarked ? pages.filter((p) => p.bookmarked) : pages),
    [filterBookmarked, pages]
  );

  // Keep the highlighted page gently scrolled into view after keyboard flips.
  useEffect(() => {
    activeItemRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: 'smooth',
    });
  }, [activePageId]);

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
      aria-label="Saved notebook pages"
      aria-hidden={isHidden}
    >
      {/* Subtle dark binding ridge along the right edge where pages meet the spine */}
      <div className="leather-spine-ridge" aria-hidden="true" />

      {/* Header row with brass "MY PAGES" embossing and tuck-away button */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-5 pb-3 border-b border-[#d4b88c]/20">
        <div>
          <h2 className="leather-header-title m-0">MY PAGES</h2>
          <p className="text-[11px] text-[#cbb696]/70 mt-0.5 mb-0">
            {pages.length} {pages.length === 1 ? 'sheet' : 'sheets'}
            {bookmarkedCount > 0 ? ` · ${bookmarkedCount} pinned` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-[#d4b88c]/25 bg-black/15 text-[#d4b88c] hover:bg-[#d4b88c]/20 hover:text-[#f2dfc0] transition-colors cursor-pointer"
          title={overlayMode ? 'Hide drawer' : 'Tuck leather sidebar away'}
          aria-label={overlayMode ? 'Hide pages drawer' : 'Collapse sidebar'}
        >
          <ChevronLeftIcon size={14} />
        </button>
      </div>

      {/* Compact filter chips appear when the user has at least one bookmarked page */}
      {bookmarkedCount > 0 && (
        <div className="relative z-10 flex items-center gap-1.5 px-3.5 pt-2.5 pb-1">
          <button
            type="button"
            onClick={() => setFilterBookmarked(false)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer border ${
              !filterBookmarked
                ? 'bg-[#d4b88c]/25 text-[#f3e1bf] border-[#d4b88c]/45'
                : 'bg-transparent text-[#ccb899]/75 border-transparent hover:text-[#f3e1bf]'
            }`}
          >
            All ({pages.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterBookmarked(true)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer border ${
              filterBookmarked
                ? 'bg-[#8b1e24]/55 text-[#f8dfd6] border-[#d4b88c]/45'
                : 'bg-transparent text-[#ccb899]/75 border-transparent hover:text-[#f3e1bf]'
            }`}
          >
            <RibbonIcon size={11} filled />
            Pinned ({bookmarkedCount})
          </button>
        </div>
      )}

      {/* Scrollable page index */}
      <nav className="leather-scroll relative z-10 flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-1.5">
        {visiblePages.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-[#ccb899]/70 italic">
            No bookmarked pages yet. Click the ribbon icon on any page to pin it here.
          </div>
        ) : (
          visiblePages.map((page) => {
            const isActive = page.id === activePageId;
            const title = page.heading.trim() || 'Untitled Page';
            const snippet = htmlToPlainText(page.bodyHtmlOrBlocks).slice(0, 48);

            return (
              <div
                key={page.id}
                ref={isActive ? activeItemRef : null}
                className="group relative"
                onContextMenu={(e) => {
                  // Right-clicking any index item toggles its bookmark ribbon swiftly.
                  e.preventDefault();
                  onToggleBookmark(page.id);
                }}
                title="Click to open · Right-click to toggle bookmark"
              >
                <button
                  type="button"
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => onSelectPage(page.id)}
                  className="leather-page-item pr-12"
                >
                  <span
                    className={`mt-0.5 inline-flex items-center justify-center min-w-[22px] h-[20px] px-1 rounded text-[10.5px] font-semibold tabular-nums border ${
                      isActive
                        ? 'bg-[#d4b88c]/30 text-[#fff0d4] border-[#d4b88c]/55'
                        : 'bg-black/20 text-[#d4b88c]/85 border-[#d4b88c]/20'
                    }`}
                  >
                    {page.pageNumber}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium truncate text-[#f6ebd7]">
                      {title}
                    </span>
                    <span className="block text-[11px] truncate text-[#c7b190]/68 mt-0.5">
                      {snippet || 'Blank parchment sheet'}
                    </span>
                  </span>
                </button>

                {/* Bookmark ribbon marker + subtle hover delete-to-trash button */}
                <div className="absolute right-2 top-2.5 flex items-center gap-1">
                  {page.bookmarked && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleBookmark(page.id);
                      }}
                      className="text-[#e05259] hover:text-[#ff7b82] transition-colors cursor-pointer bg-transparent border-0 p-0.5"
                      title="Bookmarked (click to unpin)"
                      aria-label={`Remove bookmark from page ${page.pageNumber}`}
                    >
                      <RibbonIcon size={13} filled />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeletePage(page.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded text-[#d4b88c]/60 hover:text-[#f29e9a] hover:bg-black/25 transition-all cursor-pointer bg-transparent border-0"
                    title="Move page to Safe Trash Bin"
                    aria-label={`Move page ${page.pageNumber} to trash`}
                  >
                    <TrashIcon size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </nav>

      {/* Bottom `+ New Page` button embossed in warm brass */}
      <div className="relative z-10 p-3.5 pt-2.5 border-t border-[#d4b88c]/20 bg-black/15">
        <button
          type="button"
          onClick={onNewPage}
          className="leather-new-btn"
          title="Add a new parchment page (Ctrl+N)"
        >
          <PlusIcon size={15} />
          <span>New Page</span>
        </button>
      </div>
    </aside>
  );
}
