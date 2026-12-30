import { baseKeymap } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { DOMParser as PMDOMParser, Slice, type Node as PMNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { APP_CONFIG, FONT_BY_ID, INK_BY_ID, clampFontSize } from '../config/appConfig';
import { soundEffects } from '../services/soundEffects';
import type { ActiveFormattingState, FontId, InkId, NotebookPage } from '../types/notebook';
import { isRedoShortcut, isUndoShortcut } from '../utils/keyboard';
import { sanitizePageHtml } from '../utils/sanitize';
import { domPageMeasurer } from './domMeasurer';
import {
  applyStyleMarkTransaction,
  buildPenMarks,
  createStyledTextFragment,
  docToHtml,
  getDocEndCaretPos,
  htmlToDoc,
  isCaretAtDocStart,
  pageSchema,
  readActiveEditorState,
  toggleInlineMarkTransaction,
} from './schema';

export interface InlineTextStylePatch {
  inkId?: InkId;
  fontId?: FontId;
  fontSize?: number;
}

export interface PageEditorHandle {
  applyTextStyle: (patch: InlineTextStylePatch) => void;
  applyFormat: (command: 'bold' | 'italic' | 'underline') => void;
  focusAt: (caretPos?: number | 'start' | 'end') => void;
  readFormattingState: () => ActiveFormattingState;
  getCaretPos: () => number;
}

interface PageEditorProps {
  page: NotebookPage;
  readOnly?: boolean;
  /** Optional one-shot focus target pushed after pagination/undo/redo. */
  pendingFocus?: { token: number; caretPos: number } | null;
  onFocusHandled?: (token: number) => void;
  onBodyChange: (html: string, caretPos: number, recordImmediate: boolean) => void;
  onOverflowCheck: (html: string, caretPos: number) => void;
  onBackspaceAtStart: () => void;
  onFormattingChange?: (state: ActiveFormattingState) => void;
  onFocus?: () => void;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
}

/**
 * Thin React wrapper around a ProseMirror `EditorView` for one fixed logical page.
 *
 * Key invariants:
 *  - Fixed base font/size/ink on the container; ALL user styles are stored as
 *    inline ProseMirror marks (`ink`, `font`, `fontSize`, `bold`, `italic`,
 *    `underline`) so changing toolbar state NEVER mutates existing text.
 *  - Pasted HTML is strictly sanitized via `sanitizePageHtml` before insertion.
 *  - Plain `ArrowLeft`/`ArrowRight` and `Ctrl+ArrowLeft`/`Ctrl+ArrowRight` stay
 *    100% native inside ProseMirror for normal cursor and word navigation.
 *  - Pressing `Backspace` at position 1 calls `onBackspaceAtStart` to return to
 *    the previous page and pull text back if it fits.
 *  - Zero inner scrollbars and disabled `scrollToSelection`.
 */
export const PageEditor = forwardRef<PageEditorHandle, PageEditorProps>(
  function PageEditor(
    {
      page,
      readOnly = false,
      pendingFocus = null,
      onFocusHandled,
      onBodyChange,
      onOverflowCheck,
      onBackspaceAtStart,
      onFormattingChange,
      onFocus,
      onUndo,
      onRedo,
    },
    ref
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const lastSyncedRef = useRef<{ id: string; html: string }>({ id: '', html: '' });
    const penRef = useRef<{ inkColor: InkId; font: FontId; fontSize: number }>({
      inkColor: page.inkColor,
      font: page.font,
      fontSize: page.fontSize,
    });
    const handledFocusTokenRef = useRef<number>(-1);
    const composingRef = useRef(false);

    // Keep callback refs fresh so ProseMirror plugins never hold stale closures.
    const callbacksRef = useRef({
      onBodyChange,
      onOverflowCheck,
      onBackspaceAtStart,
      onFormattingChange,
      onFocus,
      onUndo,
      onRedo,
    });
    callbacksRef.current = {
      onBodyChange,
      onOverflowCheck,
      onBackspaceAtStart,
      onFormattingChange,
      onFocus,
      onUndo,
      onRedo,
    };

    const mountedStyleId = page.id;
    useEffect(() => {
      penRef.current = {
        inkColor: page.inkColor,
        font: page.font,
        fontSize: page.fontSize,
      };
    }, [mountedStyleId, page.inkColor, page.font, page.fontSize]);

    const applyInitialStoredMarks = (state: EditorState): EditorState => {
      const marks = buildPenMarks(penRef.current);
      return state.apply(state.tr.setStoredMarks(marks));
    };

    const emitStateReport = (view: EditorView) => {
      callbacksRef.current.onFormattingChange?.(
        readActiveEditorState(view.state, penRef.current)
      );
    };

    // Mount ProseMirror EditorView once per editable component instance.
    useEffect(() => {
      const container = mountRef.current;
      if (!container || readOnly) return;

      const initialDoc = htmlToDoc(page.bodyHtmlOrBlocks);
      const initialState = EditorState.create({
        doc: initialDoc,
        schema: pageSchema,
        plugins: [
          keymap({
            'Mod-z': () => Boolean(callbacksRef.current.onUndo?.()),
            'Mod-Shift-z': () => Boolean(callbacksRef.current.onRedo?.()),
            'Mod-y': () => Boolean(callbacksRef.current.onRedo?.()),
            Tab: (state, dispatch) => {
              if (!dispatch) return true;
              const frag = createStyledTextFragment('    ', penRef.current);
              dispatch(state.tr.replaceSelectionWith(frag.firstChild!, false).scrollIntoView());
              return true;
            },
            Backspace: (state) => {
              if (isCaretAtDocStart(state)) {
                callbacksRef.current.onBackspaceAtStart();
                return true;
              }
              return false;
            },
          }),
          keymap(baseKeymap),
        ],
      });

      const view = new EditorView(container, {
        state: applyInitialStoredMarks(initialState),
        editable: () => !readOnly,
        attributes: {
          class: 'ruled-editor',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': 'Notebook page body',
          spellcheck: 'true',
          'data-placeholder': APP_CONFIG.bodyPlaceholder,
        },
        handleScrollToSelection: () => true, // Disable inner scrolling completely.
        transformPastedHTML: (html) => sanitizePageHtml(html),
        clipboardTextParser: (text) => {
          const frag = createStyledTextFragment(text, penRef.current);
          const doc = pageSchema.node(
            'doc',
            null,
            frag.childCount > 0 && frag.firstChild?.isBlock
              ? frag
              : [pageSchema.node('paragraph', null, frag)]
          );
          return doc.slice(0);
        },
        handleDOMEvents: {
          focus: () => {
            callbacksRef.current.onFocus?.();
            emitStateReport(view);
            return false;
          },
          compositionstart: () => {
            composingRef.current = true;
            return false;
          },
          compositionend: () => {
            composingRef.current = false;
            const html = docToHtml(view.state.doc);
            lastSyncedRef.current = { id: lastSyncedRef.current.id, html };
            if (!domPageMeasurer.fitsOnPage(view.state.doc)) {
              callbacksRef.current.onOverflowCheck(html, view.state.selection.from);
            }
            return false;
          },
          keydown: (_v, event) => {
            if (isUndoShortcut(event)) {
              if (callbacksRef.current.onUndo?.()) {
                event.preventDefault();
                return true;
              }
            } else if (isRedoShortcut(event)) {
              if (callbacksRef.current.onRedo?.()) {
                event.preventDefault();
                return true;
              }
            }
            return false;
          },
        },
        handlePaste: (v, event) => {
          const rawHtml = event.clipboardData?.getData('text/html') ?? '';
          const rawText = event.clipboardData?.getData('text/plain') ?? '';
          if (!rawHtml && !rawText) return false;

          event.preventDefault();
          const tr = v.state.tr;

          if (rawHtml) {
            const safe = sanitizePageHtml(rawHtml);
            const tmp = document.createElement('div');
            tmp.innerHTML = safe;
            const parsedDoc = PMDOMParser.fromSchema(pageSchema).parse(tmp, {
              preserveWhitespace: 'full',
            });
            const isSingleInline = parsedDoc.childCount === 1;
            const slice = new Slice(
              parsedDoc.content,
              isSingleInline ? 1 : 0,
              isSingleInline ? 1 : 0
            );
            tr.replaceSelection(slice);
          } else {
            const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
            const marks = buildPenMarks(penRef.current);
            if (lines.length === 1) {
              tr.insertText(lines[0]);
              const end = tr.selection.from;
              const start = end - lines[0].length;
              for (const mark of marks) {
                tr.addMark(start, end, mark);
              }
            } else {
              const paras = lines.map((line) =>
                line.length > 0
                  ? pageSchema.node('paragraph', null, [pageSchema.text(line, marks)])
                  : pageSchema.node('paragraph')
              );
              const pasteDoc = pageSchema.node('doc', null, paras);
              tr.replaceSelection(new Slice(pasteDoc.content, 1, 1));
            }
          }

          tr.setMeta('lapbookRecordHistory', true);
          v.dispatch(tr);
          return true;
        },
        dispatchTransaction: (tr) => {
          const prevDoc = view.state.doc;
          const nextState = view.state.apply(tr);
          view.updateState(nextState);
          emitStateReport(view);

          if (tr.docChanged) {
            const isMetaExternal = Boolean(tr.getMeta('lapbookExternalSync'));
            if (!isMetaExternal) {
              const html = docToHtml(nextState.doc);
              lastSyncedRef.current = { id: lastSyncedRef.current.id, html };
              const recordImmediate =
                Boolean(tr.getMeta('lapbookRecordHistory')) ||
                Math.abs(nextState.doc.content.size - prevDoc.content.size) > 12;
              if (!composingRef.current) {
                soundEffects.playPenScratch();
              }
              callbacksRef.current.onBodyChange(html, nextState.selection.from, recordImmediate);
              if (!composingRef.current && !domPageMeasurer.fitsOnPage(nextState.doc)) {
                callbacksRef.current.onOverflowCheck(html, nextState.selection.from);
              }
            }
          }
        },
      });

      // Keep container font/color strictly fixed at base defaults to prevent global style leaks.
      view.dom.style.fontFamily = FONT_BY_ID[APP_CONFIG.typography.defaultFont].cssFamily;
      view.dom.style.fontSize = `${APP_CONFIG.typography.defaultFontSize}px`;
      view.dom.style.color = INK_BY_ID[APP_CONFIG.typography.defaultInk].hex;
      view.dom.style.caretColor = INK_BY_ID[page.inkColor]?.hex ?? INK_BY_ID.blue.hex;

      viewRef.current = view;
      lastSyncedRef.current = { id: page.id, html: page.bodyHtmlOrBlocks };
      emitStateReport(view);

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // Mount once per component slot; page swaps sync cleanly via the effect below.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [readOnly]);

    // Sync caret pigment color indicator without mutating text spans.
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dom.style.caretColor = INK_BY_ID[page.inkColor]?.hex ?? INK_BY_ID.blue.hex;
    }, [page.inkColor]);

    // Sync document when switching pages, undoing/redoing, or after pagination updates.
    useEffect(() => {
      const view = viewRef.current;
      if (!view || readOnly) return;

      const samePage = lastSyncedRef.current.id === page.id;
      const sameHtml = lastSyncedRef.current.html === page.bodyHtmlOrBlocks;

      if (!samePage || !sameHtml) {
        const nextDoc: PMNode = htmlToDoc(page.bodyHtmlOrBlocks);
        const clampedPos = samePage
          ? Math.max(1, Math.min(getDocEndCaretPos(nextDoc), view.state.selection.from))
          : 1;

        const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, nextDoc.content);
        tr.setSelection(TextSelection.create(tr.doc, clampedPos));
        tr.setMeta('lapbookExternalSync', true);
        tr.setStoredMarks(buildPenMarks(penRef.current));
        view.dispatch(tr);

        lastSyncedRef.current = { id: page.id, html: page.bodyHtmlOrBlocks };
        emitStateReport(view);
      }
    }, [page.id, page.bodyHtmlOrBlocks, readOnly]);

    // Apply one-shot focus & caret placement after pagination cascade, pullback, or Undo/Redo.
    useEffect(() => {
      const view = viewRef.current;
      if (!view || readOnly || !pendingFocus) return;
      if (handledFocusTokenRef.current === pendingFocus.token) return;
      handledFocusTokenRef.current = pendingFocus.token;

      const clamped = Math.max(
        1,
        Math.min(getDocEndCaretPos(view.state.doc), pendingFocus.caretPos)
      );
      const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, clamped));
      tr.setMeta('lapbookExternalSync', true);
      view.dispatch(tr);
      view.focus();
      emitStateReport(view);
      onFocusHandled?.(pendingFocus.token);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pendingFocus, page.id, page.bodyHtmlOrBlocks, readOnly]);

    useImperativeHandle(
      ref,
      () => ({
        applyTextStyle(patch: InlineTextStylePatch) {
          const view = viewRef.current;
          if (!view || readOnly) return;

          if (patch.inkId) penRef.current.inkColor = patch.inkId;
          if (patch.fontId) penRef.current.font = patch.fontId;
          if (patch.fontSize !== undefined) {
            penRef.current.fontSize = clampFontSize(patch.fontSize);
          }

          if (patch.inkId) {
            view.dom.style.caretColor = INK_BY_ID[patch.inkId].hex;
            const tr = applyStyleMarkTransaction(
              view.state,
              pageSchema.marks.ink,
              { inkColor: patch.inkId },
              penRef.current
            );
            tr.setMeta('lapbookRecordHistory', true);
            view.dispatch(tr);
          }
          if (patch.fontId) {
            const tr = applyStyleMarkTransaction(
              view.state,
              pageSchema.marks.font,
              { font: patch.fontId },
              penRef.current
            );
            tr.setMeta('lapbookRecordHistory', true);
            view.dispatch(tr);
          }
          if (patch.fontSize !== undefined) {
            const tr = applyStyleMarkTransaction(
              view.state,
              pageSchema.marks.fontSize,
              { size: clampFontSize(patch.fontSize) },
              penRef.current
            );
            tr.setMeta('lapbookRecordHistory', true);
            view.dispatch(tr);
          }

          view.focus();
          emitStateReport(view);
        },

        applyFormat(command) {
          const view = viewRef.current;
          if (!view || readOnly) return;
          const tr = toggleInlineMarkTransaction(view.state, command);
          tr.setMeta('lapbookRecordHistory', true);
          view.dispatch(tr);
          view.focus();
          emitStateReport(view);
        },

        focusAt(caretPos = 'end') {
          const view = viewRef.current;
          if (!view || readOnly) return;
          const pos =
            caretPos === 'start'
              ? 1
              : caretPos === 'end'
              ? getDocEndCaretPos(view.state.doc)
              : Math.max(1, Math.min(getDocEndCaretPos(view.state.doc), caretPos));
          const tr = view.state.tr.setSelection(TextSelection.create(view.state.doc, pos));
          tr.setMeta('lapbookExternalSync', true);
          view.dispatch(tr);
          view.focus();
          emitStateReport(view);
        },

        readFormattingState() {
          const view = viewRef.current;
          if (!view) {
            return {
              bold: false,
              italic: false,
              underline: false,
              inkColor: penRef.current.inkColor,
              font: penRef.current.font,
              fontSize: penRef.current.fontSize,
            };
          }
          return readActiveEditorState(view.state, penRef.current);
        },

        getCaretPos() {
          return viewRef.current?.state.selection.from ?? 1;
        },
      }),
      [readOnly]
    );

    if (readOnly) {
      return (
        <div
          className="ruled-editor"
          style={{
            fontFamily: FONT_BY_ID[APP_CONFIG.typography.defaultFont].cssFamily,
            fontSize: `${APP_CONFIG.typography.defaultFontSize}px`,
            color: INK_BY_ID[APP_CONFIG.typography.defaultInk].hex,
          }}
          dangerouslySetInnerHTML={{ __html: sanitizePageHtml(page.bodyHtmlOrBlocks) }}
        />
      );
    }

    return <div ref={mountRef} className="ruled-editor-mount" />;
  }
);
