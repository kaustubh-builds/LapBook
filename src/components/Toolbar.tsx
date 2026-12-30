import React from 'react';
import {
  APP_NAME,
  FONT_OPTIONS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  FONT_SIZE_STEP,
  INK_OPTIONS,
} from '../constants/notebookConfig';
import type {
  ActiveFormattingState,
  FontId,
  InkId,
  NotebookPage,
  SaveStatus,
} from '../types/notebook';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  FountainNibIcon,
  LampIcon,
  MaximizeIcon,
  MinimizeIcon,
  RedoIcon,
  RibbonIcon,
  SearchIcon,
  ShieldCheckIcon,
  SidebarIcon,
  UndoIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from './Icons';

interface ToolbarProps {
  activePage: NotebookPage;
  pageIndex: number;
  totalPages: number;
  sidebarCollapsed: boolean;
  candlelightMode: boolean;
  soundMuted: boolean;
  isFullscreen: boolean;
  saveStatus: SaveStatus;
  lastSavedText: string;
  formatting: ActiveFormattingState;
  canUndo: boolean;
  canRedo: boolean;
  savePopoverOpen: boolean;
  /** Disables Next when already on a blank final page. */
  canGoNext: boolean;
  /** Optional error detail surfaced on save failure tooltip. */
  saveErrorDetail?: string | null;
  onRetrySave?: () => void;
  onToggleSidebar: () => void;
  onSelectInk: (inkId: InkId) => void;
  onSelectFont: (fontId: FontId) => void;
  onStepFontSize: (delta: number) => void;
  onFormat: (command: 'bold' | 'italic' | 'underline') => void;
  onUndo: () => void;
  onRedo: () => void;
  onBack: () => void;
  onNext: () => void;
  onToggleBookmark: () => void;
  onOpenSearch: () => void;
  onToggleSound: () => void;
  onToggleCandlelight: () => void;
  onToggleFullscreen: () => void;
  onToggleSavePopover: () => void;
}

/**
 * Top Warm Cream / Parchment Toolbar (`#F5EFE0` with `#D8CBB2` bottom rule).
 *
 * Organized cleanly into three balanced zones:
 *  - Left:   Sidebar toggle, LapBook mark, and 3 tactile fountain-pen ink swatches
 *  - Center: Offline handwriting font picker, size stepper, B/I/U, Undo/Redo
 *  - Right:  Page counter, `< Back` / `Next >`, bookmark ribbon, quick live search,
 *            ambient sound toggle, candlelight toggle, fullscreen focus, and
 *            clickable Safe Local Auto-Save badge
 */
export function Toolbar({
  activePage,
  pageIndex,
  totalPages,
  sidebarCollapsed,
  candlelightMode,
  soundMuted,
  isFullscreen,
  saveStatus,
  lastSavedText,
  formatting,
  canUndo,
  canRedo,
  canGoNext,
  saveErrorDetail,
  savePopoverOpen,
  onRetrySave,
  onToggleSidebar,
  onSelectInk,
  onSelectFont,
  onStepFontSize,
  onFormat,
  onUndo,
  onRedo,
  onBack,
  onNext,
  onToggleBookmark,
  onOpenSearch,
  onToggleSound,
  onToggleCandlelight,
  onToggleFullscreen,
  onToggleSavePopover,
}: ToolbarProps) {
  const canGoBack = pageIndex > 0;

  return (
    <header className="lapbook-toolbar" role="toolbar" aria-label="Notebook toolbar">
      {/* LEFT ZONE — Leather Cover Toggle & Fountain-Pen Ink Swatches */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          className="toolbar-icon-btn"
          data-active={!sidebarCollapsed}
          onClick={onToggleSidebar}
          title={sidebarCollapsed ? 'Show stitched leather sidebar' : 'Hide leather sidebar'}
          aria-label="Toggle pages sidebar"
        >
          <SidebarIcon size={16} />
        </button>

        <span
          className="hidden xl:inline font-semibold tracking-wider text-[12px] text-[#5c462f] select-none mr-1"
          style={{ fontFamily: 'var(--serif-ui)' }}
        >
          {APP_NAME}
        </span>

        <div className="toolbar-divider" aria-hidden="true" />

        {/* Three fountain-pen ink swatch buttons with active nib highlight */}
        <div
          className="flex items-center gap-2 px-1"
          role="radiogroup"
          aria-label="Fountain pen ink color"
        >
          {INK_OPTIONS.map((ink) => {
            const isActive = activePage.inkColor === ink.id;
            return (
              <button
                key={ink.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                data-active={isActive ? 'true' : 'false'}
                className="ink-swatch"
                style={
                  {
                    backgroundColor: ink.hex,
                    '--ink-hex': ink.hex,
                    '--ink-glow': ink.glow,
                  } as React.CSSProperties
                }
                onMouseDown={(e) => {
                  // Prevent stealing focus/selection from the active writing editor.
                  e.preventDefault();
                }}
                onClick={() => onSelectInk(ink.id)}
                title={`${ink.label} — ${ink.description}`}
                aria-label={ink.label}
              >
                {isActive && (
                  <FountainNibIcon
                    size={13}
                    className="text-[#faf4e4] drop-shadow-[0_1px_1px_rgba(0,0,0,0.45)]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* CENTER ZONE — Handwriting Font Picker, Size Stepper, B/I/U & Undo/Redo */}
      <div className="flex items-center gap-1.5 flex-nowrap shrink-0 justify-center">
        {/* Bundled offline handwriting font dropdown */}
        <label className="sr-only" htmlFor="lapbook-font-select">
          Handwriting font style
        </label>
        <select
          id="lapbook-font-select"
          value={activePage.font}
          onChange={(e) => onSelectFont(e.target.value as FontId)}
          title="Handwriting style (bundled offline)"
          className="h-[30px] max-w-[162px] rounded-md border border-[#d2c3a6] bg-[#faf5e8] px-2 text-[14px] text-[#352a1e] shadow-[inset_0_1px_2px_rgba(80,60,30,0.08)] focus:outline-none focus:border-[#1b3b6f] cursor-pointer"
          style={{
            fontFamily:
              FONT_OPTIONS.find((f) => f.id === activePage.font)?.cssFamily ??
              'inherit',
          }}
        >
          {FONT_OPTIONS.map((font) => (
            <option
              key={font.id}
              value={font.id}
              style={{ fontFamily: font.cssFamily, fontSize: '16px' }}
            >
              {font.label}
            </option>
          ))}
        </select>

        {/* Font size stepper (`-` / value / `+`) */}
        <div
          className="inline-flex items-center h-[30px] rounded-md border border-[#d2c3a6] bg-[#faf5e8] overflow-hidden"
          aria-label="Font size"
        >
          <button
            type="button"
            className="w-7 h-full inline-flex items-center justify-center text-[#4a3b2a] hover:bg-[#e9dec6] disabled:opacity-35 cursor-pointer bg-transparent border-0 text-[15px] font-semibold"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onStepFontSize(-FONT_SIZE_STEP)}
            disabled={activePage.fontSize <= FONT_SIZE_MIN}
            title="Decrease handwriting size"
            aria-label="Decrease font size"
          >
            −
          </button>
          <span
            className="min-w-[30px] text-center text-[11.5px] font-semibold text-[#4e3f2d] tabular-nums select-none"
            title="Current handwriting size in pixels"
          >
            {activePage.fontSize}
          </span>
          <button
            type="button"
            className="w-7 h-full inline-flex items-center justify-center text-[#4a3b2a] hover:bg-[#e9dec6] disabled:opacity-35 cursor-pointer bg-transparent border-0 text-[15px] font-semibold"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onStepFontSize(FONT_SIZE_STEP)}
            disabled={activePage.fontSize >= FONT_SIZE_MAX}
            title="Increase handwriting size"
            aria-label="Increase font size"
          >
            +
          </button>
        </div>

        <div className="toolbar-divider" aria-hidden="true" />

        {/* Bold / Italic / Underline buttons */}
        <div className="flex items-center gap-0.5" role="group" aria-label="Text formatting">
          <button
            type="button"
            className="toolbar-icon-btn font-bold text-[13.5px]"
            style={{ fontFamily: 'var(--serif-ui)' }}
            data-active={formatting.bold}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onFormat('bold')}
            title="Bold (Ctrl+B)"
            aria-label="Bold"
            aria-pressed={formatting.bold}
          >
            B
          </button>
          <button
            type="button"
            className="toolbar-icon-btn italic font-semibold text-[14px]"
            style={{ fontFamily: 'var(--serif-ui)' }}
            data-active={formatting.italic}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onFormat('italic')}
            title="Italic (Ctrl+I)"
            aria-label="Italic"
            aria-pressed={formatting.italic}
          >
            I
          </button>
          <button
            type="button"
            className="toolbar-icon-btn underline font-semibold text-[13.5px]"
            style={{ fontFamily: 'var(--serif-ui)' }}
            data-active={formatting.underline}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onFormat('underline')}
            title="Underline (Ctrl+U)"
            aria-label="Underline"
            aria-pressed={formatting.underline}
          >
            U
          </button>
        </div>

        <div className="toolbar-divider hidden sm:block" aria-hidden="true" />

        {/* Compact Undo / Redo snapshot controls */}
        <div className="hidden sm:flex items-center gap-0.5">
          <button
            type="button"
            className="toolbar-icon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <UndoIcon size={14} />
          </button>
          <button
            type="button"
            className="toolbar-icon-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            <RedoIcon size={14} />
          </button>
        </div>
      </div>

      {/* RIGHT ZONE — Navigation, Search, Comfort Toggles, Fullscreen & Auto-Save Badge */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Page turn navigation & counter */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            className="toolbar-icon-btn text-[12px] font-medium gap-0.5 px-1.5"
            onClick={onBack}
            disabled={!canGoBack}
            title="Previous page (Ctrl+PageUp)"
            aria-label="Previous page"
          >
            <ChevronLeftIcon size={13} />
            <span className="hidden 2xl:inline">Back</span>
          </button>

          <span
            className="px-1.5 text-[11.5px] font-semibold text-[#5b4933] tabular-nums whitespace-nowrap select-none"
            style={{ fontFamily: 'var(--serif-ui)' }}
          >
            Page {pageIndex + 1} of {totalPages}
          </span>

          <button
            type="button"
            className="toolbar-icon-btn text-[12px] font-medium gap-0.5 px-1.5"
            onClick={onNext}
            disabled={!canGoNext}
            title={
              !canGoNext
                ? 'Last page is already blank'
                : pageIndex >= totalPages - 1
                ? 'Next page — auto-creates a fresh blank page (Ctrl+PageDown)'
                : 'Next page (Ctrl+PageDown)'
            }
            aria-label="Next page"
          >
            <span className="hidden 2xl:inline">Next</span>
            <ChevronRightIcon size={13} />
          </button>
        </div>

        {/* Crimson silk ribbon bookmark toggle */}
        <button
          type="button"
          className="toolbar-icon-btn"
          data-active={activePage.bookmarked}
          onClick={onToggleBookmark}
          style={
            activePage.bookmarked
              ? {
                  color: '#8b1e24',
                  background: 'rgba(139, 30, 36, 0.11)',
                  borderColor: 'rgba(139, 30, 36, 0.35)',
                }
              : undefined
          }
          title={
            activePage.bookmarked
              ? 'Remove crimson silk bookmark ribbon'
              : 'Drop crimson silk bookmark ribbon'
          }
          aria-label="Toggle bookmark ribbon"
          aria-pressed={activePage.bookmarked}
        >
          <RibbonIcon size={15} filled={activePage.bookmarked} />
        </button>

        {/* Quick live search trigger bar */}
        <button
          type="button"
          onClick={onOpenSearch}
          className="inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-md border border-[#d2c3a6] bg-[#faf5e8] text-[12px] text-[#6d5b44] hover:border-[#b7a27d] hover:text-[#3b2f21] transition-colors cursor-pointer"
          title="Search all pages (Ctrl+F)"
          aria-label="Search notebook pages"
        >
          <SearchIcon size={13} />
          <span className="hidden lg:inline">Search</span>
        </button>

        <div className="toolbar-divider" aria-hidden="true" />

        {/* Ambient paper-turn & nib sound mute toggle */}
        <button
          type="button"
          className="toolbar-icon-btn"
          onClick={onToggleSound}
          title={
            soundMuted
              ? 'Unmute subtle paper & pen sound effects'
              : 'Mute subtle paper & pen sound effects'
          }
          aria-label={soundMuted ? 'Unmute sound effects' : 'Mute sound effects'}
          aria-pressed={!soundMuted}
        >
          {soundMuted ? <VolumeMuteIcon size={15} /> : <VolumeIcon size={15} />}
        </button>

        {/* Evening "Candlelight" warmth toggle */}
        <button
          type="button"
          className="toolbar-icon-btn"
          data-active={candlelightMode}
          onClick={onToggleCandlelight}
          style={
            candlelightMode
              ? {
                  color: '#8f4f0e',
                  background: 'rgba(217, 134, 38, 0.16)',
                  borderColor: 'rgba(180, 106, 26, 0.4)',
                }
              : undefined
          }
          title={
            candlelightMode
              ? 'Turn off evening Candlelight warmth'
              : 'Enable warm evening Candlelight mode'
          }
          aria-label="Toggle candlelight mode"
          aria-pressed={candlelightMode}
        >
          <LampIcon size={15} lit={candlelightMode} />
        </button>

        {/* Fullscreen Focus Mode toggle */}
        <button
          type="button"
          className="toolbar-icon-btn"
          onClick={onToggleFullscreen}
          title={isFullscreen ? 'Exit Focus Mode (Esc / F11)' : 'Fullscreen Focus Mode (F11)'}
          aria-label="Toggle fullscreen focus mode"
        >
          {isFullscreen ? <MinimizeIcon size={15} /> : <MaximizeIcon size={15} />}
        </button>

        {/* Safe Local Auto-Save clickable status badge */}
        <button
          type="button"
          className="save-pill"
          data-status={saveStatus}
          aria-expanded={savePopoverOpen}
          onClick={saveStatus === 'error' && onRetrySave ? onRetrySave : onToggleSavePopover}
          title={
            saveStatus === 'error'
              ? `Save failed: ${saveErrorDetail ?? 'Unknown error'}. Click to retry.`
              : 'View local folder, daily backups, exports, and trash bin'
          }
        >
          <ShieldCheckIcon size={13} />
          <span className="hidden md:inline">
            {saveStatus === 'saving'
              ? 'Saving…'
              : saveStatus === 'error'
              ? 'Save failed — retry'
              : lastSavedText}
          </span>
        </button>
      </div>
    </header>
  );
}
