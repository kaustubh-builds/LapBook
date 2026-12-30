import React from 'react';
import { INK_OPTIONS } from '../constants/notebookConfig';
import type { InkId, NotebookPage } from '../types/notebook';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FountainNibIcon,
  MinimizeIcon,
} from './Icons';

interface FocusFloatingBarProps {
  bookTitle: string;
  focusedPage: NotebookPage;
  leftPageNumber: number;
  rightPageNumber: number;
  totalPages: number;
  canGoBack: boolean;
  canGoNext: boolean;
  onSelectInk: (inkId: InkId) => void;
  onBack: () => void;
  onNext: () => void;
  onExitFocus: () => void;
}

/**
 * Minimal auto-hiding floating pill bar revealed when hovering near the top
 * edge during Fullscreen Open Two-Page Spread mode.
 *
 * Displays only: Black/Blue/Red ink swatches, `< Back`, Book Title &
 * `Page X–Y of Z`, `Next >`, and `Exit Fullscreen (Esc)`.
 */
export function FocusFloatingBar({
  bookTitle,
  focusedPage,
  leftPageNumber,
  rightPageNumber,
  totalPages,
  canGoBack,
  canGoNext,
  onSelectInk,
  onBack,
  onNext,
  onExitFocus,
}: FocusFloatingBarProps) {
  return (
    <div className="focus-hover-zone" aria-label="Fullscreen spread controls">
      <div className="focus-floating-bar">
        {/* Ink swatches (Black / Blue / Red) — preserves selection via onMouseDown */}
        <div
          className="flex items-center gap-2 pr-1 shrink-0"
          role="radiogroup"
          aria-label="Fountain pen ink color"
        >
          {INK_OPTIONS.map((ink) => {
            const active = focusedPage.inkColor === ink.id;
            return (
              <button
                key={ink.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-active={active ? 'true' : 'false'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSelectInk(ink.id)}
                className="ink-swatch"
                style={
                  {
                    width: '24px',
                    height: '24px',
                    backgroundColor: ink.hex,
                    '--ink-hex': ink.hex,
                    '--ink-glow': ink.glow,
                  } as React.CSSProperties
                }
                title={`${ink.label} — ${ink.description}`}
                aria-label={ink.label}
              >
                {active && (
                  <FountainNibIcon
                    size={11}
                    className="text-[#faf4e4] drop-shadow-[0_1px_1px_rgba(0,0,0,0.45)]"
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="toolbar-divider" aria-hidden="true" />

        {/* `< Back` */}
        <button
          type="button"
          className="toolbar-icon-btn text-[12px] font-medium gap-1 px-2 shrink-0"
          onClick={onBack}
          disabled={!canGoBack}
          title="Previous spread (Ctrl+PageUp)"
          aria-label="Previous spread"
        >
          <ChevronLeftIcon size={13} />
          <span>Back</span>
        </button>

        {/* Book title & `Page X–Y of Z` */}
        <span
          className="text-[12px] font-semibold text-[#5b4933] tabular-nums select-none px-1.5 whitespace-nowrap max-w-[260px] truncate"
          style={{ fontFamily: 'var(--serif-ui)' }}
          title={`${bookTitle} — Page ${leftPageNumber}–${rightPageNumber} of ${totalPages}`}
        >
          {bookTitle} · Page {leftPageNumber}–{rightPageNumber} of {totalPages}
        </span>

        {/* `Next >` (disabled when last spread is already blank) */}
        <button
          type="button"
          className="toolbar-icon-btn text-[12px] font-medium gap-1 px-2 shrink-0"
          onClick={onNext}
          disabled={!canGoNext}
          title={
            !canGoNext
              ? 'Last spread is already blank'
              : 'Next spread — creates new pages automatically at the end (Ctrl+PageDown)'
          }
          aria-label="Next spread"
        >
          <span>Next</span>
          <ChevronRightIcon size={13} />
        </button>

        <div className="toolbar-divider" aria-hidden="true" />

        {/* Exit Fullscreen (Esc) */}
        <button
          type="button"
          onClick={onExitFocus}
          className="inline-flex items-center gap-1.5 h-[28px] px-3 rounded-full border border-[#c9b796] bg-[#ebe0c7] text-[#3c2f20] hover:bg-[#e1d2b1] text-[11.5px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
          title="Exit Fullscreen (Esc or F11)"
        >
          <MinimizeIcon size={13} />
          <span>Exit Fullscreen (Esc)</span>
        </button>
      </div>
    </div>
  );
}
