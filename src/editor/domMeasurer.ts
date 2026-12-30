import type { Node as PMNode } from 'prosemirror-model';
import { APP_CONFIG, FONT_BY_ID } from '../config/appConfig';
import { findBestSplitPos, type PageMeasurer } from './pagination';
import { renderDocIntoContainer } from './schema';

/**
 * Offscreen DOM layout measurer locked to the exact fixed logical page column
 * width (`bodyWidthPx`) and body height (`bodyHeightPx`) defined in `APP_CONFIG`.
 *
 * Uses the exact same `.ruled-editor` CSS class, font stack, font size,
 * `--line-height`, word-wrap, and inline mark rendering as the live page view.
 * Immune to viewport scaling (`transform: scale(...)`) and Windows DPI!
 */
class DomPageMeasurer implements PageMeasurer {
  private host: HTMLDivElement | null = null;
  private editorEl: HTMLDivElement | null = null;

  private ensureHost(): HTMLDivElement {
    if (this.editorEl && this.host && document.body.contains(this.host)) {
      return this.editorEl;
    }

    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.position = 'fixed';
    host.style.left = '-99999px';
    host.style.top = '0';
    host.style.width = `${APP_CONFIG.pageLayout.bodyWidthPx}px`;
    host.style.visibility = 'hidden';
    host.style.pointerEvents = 'none';
    host.style.contain = 'layout style';
    host.style.setProperty('--line-height', `${APP_CONFIG.pageLayout.lineHeightPx}px`);
    host.style.setProperty('--baseline-shift', '0px');

    const editor = document.createElement('div');
    editor.className = 'ruled-editor ruled-editor-measurer';
    editor.style.width = `${APP_CONFIG.pageLayout.bodyWidthPx}px`;
    editor.style.minHeight = '0px';
    editor.style.height = 'auto';
    editor.style.maxHeight = 'none';
    editor.style.overflow = 'visible';
    editor.style.transform = 'none';
    editor.style.fontFamily = FONT_BY_ID[APP_CONFIG.typography.defaultFont].cssFamily;
    editor.style.fontSize = `${APP_CONFIG.typography.defaultFontSize}px`;
    editor.style.lineHeight = `${APP_CONFIG.pageLayout.lineHeightPx}px`;

    host.appendChild(editor);
    document.body.appendChild(host);

    this.host = host;
    this.editorEl = editor;
    return editor;
  }

  fitsOnPage(doc: PMNode): boolean {
    if (typeof document === 'undefined') return true;
    const container = this.ensureHost();
    renderDocIntoContainer(doc, container);
    const height = container.scrollHeight;
    // Half-pixel tolerance absorbs harmless floating rounding at 125%/150% DPR.
    return height <= APP_CONFIG.pageLayout.bodyHeightPx + 0.5;
  }

  findSplitPos(doc: PMNode): number {
    return findBestSplitPos(doc, (candidate) => this.fitsOnPage(candidate));
  }
}

export const domPageMeasurer: PageMeasurer = new DomPageMeasurer();
