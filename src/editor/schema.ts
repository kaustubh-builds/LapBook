import {
  DOMParser as PMDOMParser,
  DOMSerializer,
  Fragment,
  Schema,
  type Mark,
  type MarkType,
  type Node as PMNode,
} from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import {
  APP_CONFIG,
  FONT_BY_ID,
  INK_BY_ID,
  clampFontSize,
} from '../config/appConfig';
import type { ActiveFormattingState, FontId, InkId } from '../types/notebook';
import {
  matchColorToInkId,
  matchFontFamilyToId,
  parseClampedFontSize,
  sanitizePageHtml,
} from '../utils/sanitize';

/**
 * ProseMirror schema tailored specifically for ruled parchment pages.
 *
 * Separate atomic inline marks (`ink`, `font`, `fontSize`, `bold`, `italic`,
 * `underline`) ensure that changing one property on a selection or caret
 * NEVER alters any other property or retroactively mutates existing text.
 */
export const pageSchema = new Schema({
  nodes: {
    doc: {
      content: 'block+',
    },
    paragraph: {
      content: 'inline*',
      group: 'block',
      parseDOM: [{ tag: 'p' }, { tag: 'div' }],
      toDOM() {
        return ['p', 0];
      },
    },
    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      parseDOM: [{ tag: 'br' }],
      toDOM() {
        return ['br'];
      },
    },
    text: {
      group: 'inline',
    },
  },
  marks: {
    bold: {
      inclusive: true,
      parseDOM: [
        { tag: 'strong' },
        { tag: 'b', getAttrs: (node) => ((node as HTMLElement).style.fontWeight !== 'normal' ? null : false) },
        {
          style: 'font-weight',
          getAttrs: (value) =>
            /^(bold(er)?|[6-9]00)$/i.test(String(value).trim()) ? null : false,
        },
      ],
      toDOM() {
        return ['strong', 0];
      },
    },
    italic: {
      inclusive: true,
      parseDOM: [
        { tag: 'em' },
        { tag: 'i' },
        {
          style: 'font-style',
          getAttrs: (value) => (/^(italic|oblique)$/i.test(String(value).trim()) ? null : false),
        },
      ],
      toDOM() {
        return ['em', 0];
      },
    },
    underline: {
      inclusive: true,
      parseDOM: [
        { tag: 'u' },
        {
          style: 'text-decoration',
          getAttrs: (value) => (String(value).toLowerCase().includes('underline') ? null : false),
        },
      ],
      toDOM() {
        return ['u', 0];
      },
    },
    ink: {
      inclusive: true,
      attrs: {
        inkColor: { default: APP_CONFIG.typography.defaultInk as InkId },
      },
      parseDOM: [
        {
          tag: 'span[data-ink]',
          getAttrs: (dom) => {
            const raw = (dom as HTMLElement).getAttribute('data-ink') ?? '';
            const matched = matchColorToInkId(raw);
            return matched ? { inkColor: matched } : false;
          },
        },
        {
          tag: 'font[color]',
          getAttrs: (dom) => {
            const raw = (dom as HTMLElement).getAttribute('color') ?? '';
            const matched = matchColorToInkId(raw);
            return matched ? { inkColor: matched } : false;
          },
        },
        {
          style: 'color',
          getAttrs: (value) => {
            const matched = matchColorToInkId(String(value));
            return matched ? { inkColor: matched } : false;
          },
        },
      ],
      toDOM(mark) {
        const inkId = (mark.attrs.inkColor as InkId) ?? APP_CONFIG.typography.defaultInk;
        const meta = INK_BY_ID[inkId] ?? INK_BY_ID[APP_CONFIG.typography.defaultInk];
        return ['span', { 'data-ink': meta.id, style: `color: ${meta.hex};` }, 0];
      },
    },
    font: {
      inclusive: true,
      attrs: {
        font: { default: APP_CONFIG.typography.defaultFont as FontId },
      },
      parseDOM: [
        {
          tag: 'span[data-font]',
          getAttrs: (dom) => {
            const raw = (dom as HTMLElement).getAttribute('data-font') ?? '';
            const matched = matchFontFamilyToId(raw);
            return matched ? { font: matched } : false;
          },
        },
        {
          style: 'font-family',
          getAttrs: (value) => {
            const matched = matchFontFamilyToId(String(value));
            return matched ? { font: matched } : false;
          },
        },
      ],
      toDOM(mark) {
        const fontId = (mark.attrs.font as FontId) ?? APP_CONFIG.typography.defaultFont;
        const meta = FONT_BY_ID[fontId] ?? FONT_BY_ID[APP_CONFIG.typography.defaultFont];
        return [
          'span',
          { 'data-font': meta.id, style: `font-family: ${meta.cssFamily};` },
          0,
        ];
      },
    },
    fontSize: {
      inclusive: true,
      attrs: {
        size: { default: APP_CONFIG.typography.defaultFontSize },
      },
      parseDOM: [
        {
          tag: 'span[data-size]',
          getAttrs: (dom) => {
            const raw = (dom as HTMLElement).getAttribute('data-size') ?? '';
            const n = Number(raw);
            return Number.isFinite(n) ? { size: clampFontSize(n) } : false;
          },
        },
        {
          style: 'font-size',
          getAttrs: (value) => {
            const parsed = parseClampedFontSize(String(value));
            return parsed !== null ? { size: parsed } : false;
          },
        },
      ],
      toDOM(mark) {
        const size = clampFontSize(Number(mark.attrs.size));
        return ['span', { 'data-size': String(size), style: `font-size: ${size}px;` }, 0];
      },
    },
  },
});

const serializer = DOMSerializer.fromSchema(pageSchema);
const pmParser = PMDOMParser.fromSchema(pageSchema);

/** Creates an empty single-paragraph ProseMirror document. */
export function createEmptyDoc(): PMNode {
  return pageSchema.node('doc', null, [pageSchema.node('paragraph')]);
}

/** Parses sanitized (or legacy v1/v2) HTML into a validated ProseMirror `doc`. */
export function htmlToDoc(rawHtml: string): PMNode {
  const safe = sanitizePageHtml(rawHtml);
  if (!safe.trim()) return createEmptyDoc();

  if (typeof document === 'undefined') {
    return createEmptyDoc();
  }

  const container = document.createElement('div');
  container.innerHTML = safe;
  const doc = pmParser.parse(container, { preserveWhitespace: 'full' });
  return doc.childCount > 0 ? doc : createEmptyDoc();
}

/** Serializes a ProseMirror `doc` to clean canonical HTML for disk persistence. */
export function docToHtml(doc: PMNode): string {
  if (isDocEmpty(doc)) return '';
  if (typeof document === 'undefined') return '';

  const div = document.createElement('div');
  const frag = serializer.serializeFragment(doc.content);
  div.appendChild(frag);
  // ProseMirror emits trailing <br class="ProseMirror-trailingBreak"> only in EditorView, not DOMSerializer.
  return div.innerHTML;
}

/** Serializes a ProseMirror `doc` into an existing DOM container for measurement. */
export function renderDocIntoContainer(doc: PMNode, container: HTMLElement): void {
  container.replaceChildren();
  const frag = serializer.serializeFragment(doc.content);
  container.appendChild(frag);
  // Empty paragraphs collapse to 0px height in static HTML unless given a <br>.
  container.querySelectorAll('p').forEach((p) => {
    if (p.childNodes.length === 0) {
      p.appendChild(document.createElement('br'));
    }
  });
}

/** Returns true if a ProseMirror doc contains no visible characters across all paragraphs. */
export function isDocEmpty(doc: PMNode): boolean {
  if (doc.childCount === 0) return true;
  if (doc.childCount > 1) {
    // Multiple paragraphs count as non-empty if any has text or break.
    let hasContent = false;
    doc.descendants((node) => {
      if (node.isText && (node.text?.length ?? 0) > 0) {
        hasContent = true;
        return false;
      }
      if (node.type === pageSchema.nodes.hard_break) {
        hasContent = true;
        return false;
      }
      return true;
    });
    return !hasContent;
  }
  const first = doc.firstChild;
  return !first || first.content.size === 0;
}

/** Returns the last valid inline caret position inside a document. */
export function getDocEndCaretPos(doc: PMNode): number {
  return Math.max(1, doc.content.size - 1);
}

/** Returns true if a caret is positioned at the very start of the page document. */
export function isCaretAtDocStart(state: EditorState): boolean {
  return state.selection.empty && state.selection.from === 1;
}

/** Builds a clean set of marks matching the requested pen style seed. */
export function buildPenMarks(style: {
  inkColor: InkId;
  font: FontId;
  fontSize: number;
}): Mark[] {
  return [
    pageSchema.marks.ink.create({ inkColor: style.inkColor }),
    pageSchema.marks.font.create({ font: style.font }),
    pageSchema.marks.fontSize.create({ size: clampFontSize(style.fontSize) }),
  ];
}

/** Reads the active formatting and pen state at the current selection/caret. */
export function readActiveEditorState(
  state: EditorState,
  fallback: { inkColor: InkId; font: FontId; fontSize: number }
): ActiveFormattingState {
  const { from, $from, empty } = state.selection;
  const marks: readonly Mark[] = empty
    ? state.storedMarks ?? $from.marks()
    : state.doc.resolve(Math.min(from + 1, state.doc.content.size)).marks();

  const has = (type: MarkType) => Boolean(type.isInSet(marks));
  const inkMark = pageSchema.marks.ink.isInSet(marks);
  const fontMark = pageSchema.marks.font.isInSet(marks);
  const sizeMark = pageSchema.marks.fontSize.isInSet(marks);

  return {
    bold: has(pageSchema.marks.bold),
    italic: has(pageSchema.marks.italic),
    underline: has(pageSchema.marks.underline),
    inkColor: (inkMark?.attrs.inkColor as InkId | undefined) ?? fallback.inkColor,
    font: (fontMark?.attrs.font as FontId | undefined) ?? fallback.font,
    fontSize:
      typeof sizeMark?.attrs.size === 'number'
        ? clampFontSize(sizeMark.attrs.size)
        : fallback.fontSize,
  };
}

/**
 * Applies a mark (`ink`, `font`, or `fontSize`) strictly to the current
 * selection, or arms it in `storedMarks` when the caret is collapsed.
 */
export function applyStyleMarkTransaction(
  state: EditorState,
  markType: MarkType,
  attrs: Record<string, unknown>,
  preserveDefaults?: { inkColor: InkId; font: FontId; fontSize: number }
): Transaction {
  const tr = state.tr;
  const mark = markType.create(attrs);

  if (state.selection.empty) {
    // Preserve existing active marks (bold/italic/underline/other style marks) while replacing only target markType.
    const current = state.storedMarks ?? state.selection.$from.marks();
    let nextMarks = markType.removeFromSet(current);
    if (preserveDefaults) {
      if (
        markType !== pageSchema.marks.ink &&
        !pageSchema.marks.ink.isInSet(nextMarks)
      ) {
        nextMarks = pageSchema.marks.ink
          .create({ inkColor: preserveDefaults.inkColor })
          .addToSet(nextMarks);
      }
      if (
        markType !== pageSchema.marks.font &&
        !pageSchema.marks.font.isInSet(nextMarks)
      ) {
        nextMarks = pageSchema.marks.font
          .create({ font: preserveDefaults.font })
          .addToSet(nextMarks);
      }
      if (
        markType !== pageSchema.marks.fontSize &&
        !pageSchema.marks.fontSize.isInSet(nextMarks)
      ) {
        nextMarks = pageSchema.marks.fontSize
          .create({ size: clampFontSize(preserveDefaults.fontSize) })
          .addToSet(nextMarks);
      }
    }
    nextMarks = mark.addToSet(nextMarks);
    tr.setStoredMarks(nextMarks);
    return tr;
  }

  const { from, to } = state.selection;
  tr.removeMark(from, to, markType);
  tr.addMark(from, to, mark);
  return tr;
}

/** Toggles `bold`, `italic`, or `underline` strictly on selection or caret. */
export function toggleInlineMarkTransaction(
  state: EditorState,
  command: 'bold' | 'italic' | 'underline'
): Transaction {
  const markType = pageSchema.marks[command];
  const tr = state.tr;

  if (state.selection.empty) {
    const active = state.storedMarks ?? state.selection.$from.marks();
    if (markType.isInSet(active)) {
      tr.removeStoredMark(markType);
    } else {
      tr.addStoredMark(markType.create());
    }
    return tr;
  }

  const { from, to } = state.selection;
  if (state.doc.rangeHasMark(from, to, markType)) {
    tr.removeMark(from, to, markType);
  } else {
    tr.addMark(from, to, markType.create());
  }
  return tr;
}

/** Creates a plain-text Fragment stamped with explicit pen marks (used for Tab / plain paste). */
export function createStyledTextFragment(
  text: string,
  style: { inkColor: InkId; font: FontId; fontSize: number }
): Fragment {
  const marks = buildPenMarks(style);
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length === 1) {
    return Fragment.from(pageSchema.text(text, marks));
  }
  const paragraphs = lines.map((line) =>
    line.length > 0
      ? pageSchema.node('paragraph', null, [pageSchema.text(line, marks)])
      : pageSchema.node('paragraph')
  );
  return Fragment.fromArray(paragraphs);
}
