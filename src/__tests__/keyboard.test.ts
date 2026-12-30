import { describe, expect, it } from 'vitest';
import {
  isEditableTarget,
  resolveGlobalShortcut,
  type KeyboardEventLike,
} from '../utils/keyboard';

function makeEvent(
  overrides: Partial<KeyboardEventLike> & { key: string }
): KeyboardEventLike {
  return {
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    isComposing: false,
    keyCode: 0,
    target: document.body,
    ...overrides,
  };
}

describe('keyboard shortcut handling', () => {
  it('ignores plain ArrowLeft and ArrowRight inside input, textarea, select, and contenteditable', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const nestedSpan = document.createElement('span');
    editable.appendChild(nestedSpan);
    document.body.append(input, textarea, select, editable);

    for (const target of [input, textarea, select, editable, nestedSpan]) {
      expect(isEditableTarget(target, target)).toBe(true);
      expect(
        resolveGlobalShortcut(makeEvent({ key: 'ArrowLeft', target }), {
          searchOpen: false,
          isFlipping: false,
          activeElement: target,
        })
      ).toBeNull();
      expect(
        resolveGlobalShortcut(makeEvent({ key: 'ArrowRight', target }), {
          searchOpen: false,
          isFlipping: false,
          activeElement: target,
        })
      ).toBeNull();
    }

    input.remove();
    textarea.remove();
    select.remove();
    editable.remove();
  });

  it('preserves Ctrl+Arrow word-jump inside editable elements', () => {
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.appendChild(editable);

    expect(
      resolveGlobalShortcut(makeEvent({ key: 'ArrowLeft', ctrlKey: true, target: editable }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: editable,
      })
    ).toBeNull();
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'ArrowRight', ctrlKey: true, target: editable }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: editable,
      })
    ).toBeNull();

    editable.remove();
  });

  it('turns pages with Ctrl+PageUp and Ctrl+PageDown while typing', () => {
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.appendChild(editable);

    expect(
      resolveGlobalShortcut(makeEvent({ key: 'PageUp', ctrlKey: true, target: editable }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: editable,
      })
    ).toBe('prev-page');
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'PageDown', ctrlKey: true, target: editable }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: editable,
      })
    ).toBe('next-page');

    editable.remove();
  });

  it('turns pages with plain ArrowLeft/ArrowRight when outside editable controls', () => {
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'ArrowLeft', target: document.body }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: document.body,
      })
    ).toBe('prev-page');
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'ArrowRight', target: document.body }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: document.body,
      })
    ).toBe('next-page');
  });

  it('ignores shortcuts during IME composition', () => {
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    document.body.appendChild(editable);

    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'PageDown', ctrlKey: true, isComposing: true, target: editable }),
        { searchOpen: false, isFlipping: false, activeElement: editable }
      )
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'ArrowRight', keyCode: 229, target: document.body }),
        { searchOpen: false, isFlipping: false, activeElement: document.body }
      )
    ).toBeNull();
    expect(
      resolveGlobalShortcut(
        makeEvent({ key: 'Escape', isComposing: true, target: editable }),
        { searchOpen: false, isFlipping: false, activeElement: editable }
      )
    ).toBeNull();

    editable.remove();
  });

  it('ignores held-key repeats and navigation input during a flip animation', () => {
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'ArrowRight', repeat: true }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: document.body,
      })
    ).toBeNull();
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'PageDown', ctrlKey: true, repeat: true }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: document.body,
      })
    ).toBeNull();
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'ArrowRight' }), {
        searchOpen: false,
        isFlipping: true,
        activeElement: document.body,
      })
    ).toBeNull();
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'PageDown', ctrlKey: true }), {
        searchOpen: false,
        isFlipping: true,
        activeElement: document.body,
      })
    ).toBeNull();
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'F11' }), {
        searchOpen: false,
        isFlipping: true,
        activeElement: document.body,
      })
    ).toBeNull();
  });

  it('allows Ctrl+B/I/U only inside contenteditable including nested children', () => {
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const child = document.createElement('strong');
    editable.appendChild(child);
    document.body.appendChild(editable);

    expect(
      resolveGlobalShortcut(makeEvent({ key: 'b', ctrlKey: true, target: child }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: child,
      })
    ).toBe('format-bold');
    expect(
      resolveGlobalShortcut(makeEvent({ key: 'i', ctrlKey: true, target: document.body }), {
        searchOpen: false,
        isFlipping: false,
        activeElement: document.body,
      })
    ).toBeNull();

    editable.remove();
  });
});
