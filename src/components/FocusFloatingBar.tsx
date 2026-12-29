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
  activePage: NotebookPage;
  pageIndex: number;
  totalPages: number;
  onSelectInk: (inkId: InkId) => void;
  onBack: () => void;
  onNext: () => void;
  onExitFocus: () => void;
}

/**
 * Minimal auto-hiding floating pill bar revealed when hovering near the top
 * edge during Fullscreen / Focus Mode.
 *
 * Strictly displays only the requested distraction-free essentials:
 *   - Ink swatches (Black / Blue / Red) with nib highlight
 *   - `< Back` / `Next >`
 *   - Page indicator (`Page X of Y`)
 *   - `Exit Fullscreen (Esc)`
 */
export function FocusFloatingBar({
  activePage,
  pageIndex,
  totalPages,
  onSelectInk,
  onBack,
  onNext,
  onExitFocus,
}: FocusFloatingBarProps) {
  return (
    <div className="focus-hover-zone" aria-label="Fullscreen controls">
      <div className="focus-floating-bar">
        {/* Ink swatches (Black / Blue / Red) — `onMouseDown` preserves editor selection */}
        <div
          className="flex items-center gap-2 pr-1"
          role="radiogroup"
          aria-label="Fountain pen ink color"
        >
          {INK_OPTIONS.map((ink) => {
            const active = activePage.inkColor === ink.id;
            return (
              <button
                key={ink.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-active={active ? 'true' : 'false'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSelectInk(ink.id)}
                className="ink-swatch w-6 h-6"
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

        {/* `< Back` / Page Indicator / `Next >` */}
        <button
          type="button"
          className="toolbar-icon-btn text-[12px] font-medium gap-1 px-2"
          onClick={onBack}
          disabled={pageIndex <= 0}
          title="Previous page (Ctrl+←)"
          aria-label="Previous page"
        >
          <ChevronLeftIcon size={13} />
          <span>Back</span>
        </button>

        <span
          className="text-[12px] font-semibold text-[#5b4933] tabular-nums select-none px-1.5 whitespace-nowrap"
          style={{ fontFamily: 'var(--serif-ui)' }}
        >
          Page {pageIndex + 1} of {totalPages}
        </span>

        <button
          type="button"
          className="toolbar-icon-btn text-[12px] font-medium gap-1 px-2"
          onClick={onNext}
          disabled={pageIndex >= totalPages - 1}
          title="Next page (Ctrl+→)"
          aria-label="Next page"
        >
          <span>Next</span>
          <ChevronRightIcon size={13} />
        </button>

        <div className="toolbar-divider" aria-hidden="true" />

        {/* Exit Fullscreen (Esc) */}
        <button
          type="button"
          onClick={onExitFocus}
          className="inline-flex items-center gap-1.5 h-[28px] px-3 rounded-full border border-[#c9b796] bg-[#ebe0c7] text-[#3c2f20] hover:bg-[#e1d2b1] text-[11.5px] font-semibold cursor-pointer whitespace-nowrap"
          title="Exit Fullscreen (Esc or F11)"
        >
          <MinimizeIcon size={13} />
          <span>Exit Fullscreen (Esc)</span>
        </button>
      </div>
    </div>
  );
}
