import { INK_OPTIONS } from '../constants/notebookConfig';
import type { InkId, NotebookPage } from '../types/notebook';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  LampIcon,
  MinimizeIcon,
  RibbonIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from './Icons';

interface FocusFloatingBarProps {
  activePage: NotebookPage;
  pageIndex: number;
  totalPages: number;
  candlelightMode: boolean;
  soundMuted: boolean;
  onSelectInk: (inkId: InkId) => void;
  onBack: () => void;
  onNext: () => void;
  onToggleBookmark: () => void;
  onToggleCandlelight: () => void;
  onToggleSound: () => void;
  onExitFocus: () => void;
}

/**
 * Minimal floating hover bar revealed when moving the cursor near the top
 * edge during Fullscreen Focus Mode, keeping only the open book page visible.
 */
export function FocusFloatingBar({
  activePage,
  pageIndex,
  totalPages,
  candlelightMode,
  soundMuted,
  onSelectInk,
  onBack,
  onNext,
  onToggleBookmark,
  onToggleCandlelight,
  onToggleSound,
  onExitFocus,
}: FocusFloatingBarProps) {
  return (
    <div className="focus-hover-zone" aria-label="Focus mode controls">
      <div className="focus-floating-bar">
        {/* Quick ink dots */}
        <div className="flex items-center gap-1.5 pr-1">
          {INK_OPTIONS.map((ink) => {
            const active = activePage.inkColor === ink.id;
            return (
              <button
                key={ink.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSelectInk(ink.id)}
                className={`w-4 h-4 rounded-full border cursor-pointer transition-transform ${
                  active ? 'scale-125 border-[#faf4e4] ring-2 ring-[#3b2c1d]/50' : 'border-white/70 opacity-80 hover:opacity-100'
                }`}
                style={{ backgroundColor: ink.hex }}
                title={ink.label}
                aria-label={ink.label}
              />
            );
          })}
        </div>

        <div className="toolbar-divider" />

        <button
          type="button"
          className="toolbar-icon-btn"
          onClick={onBack}
          disabled={pageIndex <= 0}
          aria-label="Previous page"
        >
          <ChevronLeftIcon size={14} />
        </button>

        <span
          className="text-[11.5px] font-semibold text-[#5b4933] tabular-nums select-none px-1"
          style={{ fontFamily: 'var(--serif-ui)' }}
        >
          {pageIndex + 1} / {totalPages}
        </span>

        <button
          type="button"
          className="toolbar-icon-btn"
          onClick={onNext}
          disabled={pageIndex >= totalPages - 1}
          aria-label="Next page"
        >
          <ChevronRightIcon size={14} />
        </button>

        <div className="toolbar-divider" />

        <button
          type="button"
          className="toolbar-icon-btn"
          onClick={onToggleBookmark}
          style={activePage.bookmarked ? { color: '#8b1e24' } : undefined}
          title="Toggle bookmark ribbon"
          aria-label="Toggle bookmark ribbon"
        >
          <RibbonIcon size={14} filled={activePage.bookmarked} />
        </button>

        <button
          type="button"
          className="toolbar-icon-btn"
          onClick={onToggleCandlelight}
          style={candlelightMode ? { color: '#8f4f0e' } : undefined}
          title="Toggle candlelight warmth"
          aria-label="Toggle candlelight warmth"
        >
          <LampIcon size={14} lit={candlelightMode} />
        </button>

        <button
          type="button"
          className="toolbar-icon-btn"
          onClick={onToggleSound}
          title={soundMuted ? 'Unmute sounds' : 'Mute sounds'}
          aria-label="Toggle sound effects"
        >
          {soundMuted ? <VolumeMuteIcon size={14} /> : <VolumeIcon size={14} />}
        </button>

        <div className="toolbar-divider" />

        <button
          type="button"
          onClick={onExitFocus}
          className="inline-flex items-center gap-1 h-[28px] px-2.5 rounded-full border border-[#c9b796] bg-[#ebe0c7] text-[#3c2f20] hover:bg-[#e1d2b1] text-[11.5px] font-semibold cursor-pointer"
          title="Exit Focus Mode (Esc or F11)"
        >
          <MinimizeIcon size={13} />
          <span>Exit Focus</span>
        </button>
      </div>
    </div>
  );
}
