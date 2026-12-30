import { APP_CONFIG } from '../config/appConfig';
import type { ShortcutBinding } from '../types/notebook';

/**
 * Pure keyboard event classifier driven by `APP_CONFIG.shortcuts`.
 *
 * Guarantees:
 *  - Plain `ArrowLeft` / `ArrowRight` / `PageUp` / `PageDown` NEVER flip pages
 *    when focus is in `<input>`, `<textarea>`, `<select>`, or any
 *    `contenteditable` element (including nested children inside one).
 *  - `Ctrl+ArrowLeft` / `Ctrl+ArrowRight` keep native word-jump inside editors.
 *  - `Ctrl+PageUp` / `Ctrl+PageDown` turn pages even while typing.
 *  - All navigation shortcuts ignore IME composition, held-key repeats, and
 *    events fired during an active 3D flip animation.
 */

export interface KeyboardEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  target: EventTarget | null;
}

export type GlobalShortcutAction =
  | 'toggle-fullscreen'
  | 'escape'
  | 'open-search'
  | 'ink-1'
  | 'ink-2'
  | 'ink-3'
  | 'format-bold'
  | 'format-italic'
  | 'format-underline'
  | 'prev-page'
  | 'next-page'
  | null;

export interface ShortcutContext {
  searchOpen: boolean;
  isFlipping: boolean;
  activeElement?: Element | null;
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function asElement(target: EventTarget | null | undefined): Element | null {
  if (!target) return null;
  if (typeof Node !== 'undefined' && target instanceof Node) {
    return target.nodeType === Node.ELEMENT_NODE
      ? (target as Element)
      : target.parentElement;
  }
  if (typeof target === 'object' && 'tagName' in target) {
    return target as Element;
  }
  return null;
}

/** Returns true if `target` (or any ancestor) is a contenteditable surface. */
export function isInContentEditable(target: EventTarget | null | undefined): boolean {
  const el = asElement(target);
  if (!el) return false;

  if ('isContentEditable' in el && Boolean((el as HTMLElement).isContentEditable)) {
    return true;
  }

  let cur: Element | null = el;
  while (cur) {
    const attr = cur.getAttribute?.('contenteditable');
    if (attr !== null && attr !== undefined) {
      const normalized = attr.toLowerCase();
      if (normalized === '' || normalized === 'true' || normalized === 'plaintext-only') {
        return true;
      }
      if (normalized === 'false') {
        return false;
      }
    }
    cur = cur.parentElement ?? null;
  }

  return false;
}

/**
 * Returns true if the keyboard event originates from an input, textarea,
 * select, or any contenteditable region (checking both `event.target` and
 * `document.activeElement` as a fallback).
 */
export function isEditableTarget(
  target: EventTarget | null | undefined,
  activeElement?: Element | null
): boolean {
  const candidates = [asElement(target), activeElement ?? null];
  for (const el of candidates) {
    if (!el) continue;
    const tag = el.tagName?.toUpperCase() ?? '';
    if (EDITABLE_TAGS.has(tag)) return true;
    if (isInContentEditable(el)) return true;
  }
  return false;
}

/** Returns true if the keyboard event belongs to an active IME composition session. */
export function isImeComposing(event: KeyboardEventLike): boolean {
  return Boolean(event.isComposing) || event.keyCode === 229 || event.key === 'Process';
}

/** Checks whether a keyboard event matches a single typed `ShortcutBinding`. */
export function matchesBinding(
  event: KeyboardEventLike,
  binding: ShortcutBinding,
  editable: boolean
): boolean {
  if (editable && !binding.allowInEditable) return false;

  const mod = event.ctrlKey || event.metaKey;
  const wantMod = Boolean(binding.mod);
  const wantShift = Boolean(binding.shift);
  const wantAlt = Boolean(binding.alt);

  if (mod !== wantMod) return false;
  if (event.shiftKey !== wantShift) return false;
  if (event.altKey !== wantAlt) return false;

  return event.key.toLowerCase() === binding.key.toLowerCase();
}

function matchesAny(
  event: KeyboardEventLike,
  bindings: readonly ShortcutBinding[],
  editable: boolean
): boolean {
  return bindings.some((b) => matchesBinding(event, b, editable));
}

/**
 * Resolves the high-level global shortcut action for a `keydown` event,
 * returning `null` when the browser/editor should handle the key natively.
 */
export function resolveGlobalShortcut(
  event: KeyboardEventLike,
  ctx: ShortcutContext
): GlobalShortcutAction {
  // Never hijack keys while an IME composition window is open.
  if (isImeComposing(event)) return null;

  const s = APP_CONFIG.shortcuts;
  const fallbackActive =
    ctx.activeElement !== undefined
      ? ctx.activeElement
      : typeof document !== 'undefined'
      ? document.activeElement
      : null;

  const editable = isEditableTarget(event.target, fallbackActive);
  const inRichEditor =
    isInContentEditable(event.target) || isInContentEditable(fallbackActive);
  const repeat = Boolean(event.repeat);

  // Escape works even while typing or repeating to close overlays cleanly.
  if (matchesAny(event, s.escape, editable)) {
    return repeat ? null : 'escape';
  }

  // While the search modal is open, let it own all remaining keystrokes.
  if (ctx.searchOpen) return null;

  if (matchesAny(event, s.toggleFullscreen, editable)) {
    return repeat || ctx.isFlipping ? null : 'toggle-fullscreen';
  }

  if (matchesAny(event, s.search, editable)) {
    return repeat ? null : 'open-search';
  }

  if (matchesAny(event, s.ink1, editable)) return repeat ? null : 'ink-1';
  if (matchesAny(event, s.ink2, editable)) return repeat ? null : 'ink-2';
  if (matchesAny(event, s.ink3, editable)) return repeat ? null : 'ink-3';

  if (inRichEditor) {
    if (matchesAny(event, s.bold, true)) return repeat ? null : 'format-bold';
    if (matchesAny(event, s.italic, true)) return repeat ? null : 'format-italic';
    if (matchesAny(event, s.underline, true)) return repeat ? null : 'format-underline';
  }

  // Block held-key repeats and navigation triggers during a page-flip animation.
  if (repeat || ctx.isFlipping) return null;

  if (
    matchesAny(event, s.prevPageInEditor, editable) ||
    matchesAny(event, s.prevPageOutsideEditor, editable)
  ) {
    return 'prev-page';
  }

  if (
    matchesAny(event, s.nextPageInEditor, editable) ||
    matchesAny(event, s.nextPageOutsideEditor, editable)
  ) {
    return 'next-page';
  }

  return null;
}

export function isUndoShortcut(event: KeyboardEventLike): boolean {
  if (isImeComposing(event)) return false;
  return matchesAny(event, APP_CONFIG.shortcuts.undo, true);
}

export function isRedoShortcut(event: KeyboardEventLike): boolean {
  if (isImeComposing(event)) return false;
  return matchesAny(event, APP_CONFIG.shortcuts.redo, true);
}
