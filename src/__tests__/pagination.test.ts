import type { Node as PMNode } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { APP_CONFIG } from '../config/appConfig';
import { createBlankPage } from '../constants/notebookConfig';
import {
  findBestSplitPos,
  isTrailingPageBlank,
  paginateForwardFromIndex,
  pullBackFromPage,
  type PageMeasurer,
} from '../editor/pagination';
import { docToHtml, htmlToDoc } from '../editor/schema';
import { htmlToPlainText } from '../utils/sanitize';

/**
 * Deterministic mock measurer modeling a fixed-line page:
 * each paragraph occupies `max(1, ceil(text.length / charsPerLine))` lines.
 */
function createLineMeasurer(maxLines: number, charsPerLine = 20): PageMeasurer {
  const countLines = (doc: PMNode): number => {
    let total = 0;
    doc.forEach((child) => {
      const len = child.textContent.length;
      total += Math.max(1, Math.ceil(len / charsPerLine));
    });
    return total;
  };
  const fitsOnPage = (doc: PMNode) => countLines(doc) <= maxLines;
  return {
    fitsOnPage,
    findSplitPos: (doc) => findBestSplitPos(doc, fitsOnPage),
  };
}

describe('pagination engine', () => {
  it('cascades overflowing paragraphs across multiple pages while preserving marks and creating pages', () => {
    const measurer = createLineMeasurer(3, 40);
    const p1 = createBlankPage(1, {
      bodyHtmlOrBlocks: [
        '<p><span data-ink="red" style="color: #8B1E24;"><strong>Line 1</strong></span></p>',
        '<p>Line 2</p>',
        '<p>Line 3</p>',
        '<p><span data-font="kalam" style="font-family: \'Kalam\', cursive;"><em>Line 4</em></span></p>',
        '<p><u>Line 5</u></p>',
        '<p>Line 6</p>',
        '<p>Line 7</p>',
      ].join(''),
    });

    const result = paginateForwardFromIndex([p1], 0, null, measurer);
    expect(result.changed).toBe(true);
    expect(result.pages).toHaveLength(3);
    expect(result.pages[0].heading).toBe('page-1');
    expect(result.pages[1].heading).toBe('page-2');
    expect(result.pages[2].heading).toBe('page-3');

    // Formatting marks survive the split intact.
    expect(result.pages[0].bodyHtmlOrBlocks).toContain('data-ink="red"');
    expect(result.pages[0].bodyHtmlOrBlocks).toContain('<strong>');
    expect(result.pages[0].bodyHtmlOrBlocks).toContain('Line 1');
    expect(result.pages[1].bodyHtmlOrBlocks).toContain('data-font="kalam"');
    expect(result.pages[1].bodyHtmlOrBlocks).toContain('<em>');
    expect(result.pages[1].bodyHtmlOrBlocks).toContain('Line 4');
    expect(result.pages[1].bodyHtmlOrBlocks).toContain('<u>Line 5</u>');
    expect(htmlToPlainText(result.pages[2].bodyHtmlOrBlocks)).toBe('Line 7');
  });

  it('maps caret accurately into the next page when typing causes overflow', () => {
    const measurer = createLineMeasurer(2, 10);
    const page1 = createBlankPage(1, {
      bodyHtmlOrBlocks: '<p>Hello there friend now</p>',
    });
    const doc = htmlToDoc(page1.bodyHtmlOrBlocks);
    const endCaret = doc.content.size - 1;

    const result = paginateForwardFromIndex([page1], 0, endCaret, measurer);
    expect(result.changed).toBe(true);
    expect(result.pages).toHaveLength(2);
    expect(result.focusTarget.pageIndex).toBe(1);
    expect(result.focusTarget.pageId).toBe(result.pages[1].id);
    const page2Doc = htmlToDoc(result.pages[1].bodyHtmlOrBlocks);
    expect(result.focusTarget.caretPos).toBe(page2Doc.content.size - 1);
  });

  it('splits a single long unbroken word without losing characters or looping', () => {
    const measurer = createLineMeasurer(2, 10);
    const megaWord = 'A'.repeat(45);
    const page1 = createBlankPage(1, {
      bodyHtmlOrBlocks: `<p>${megaWord}</p>`,
    });

    const result = paginateForwardFromIndex([page1], 0, 46, measurer);
    expect(result.changed).toBe(true);
    expect(result.pages.length).toBe(3);

    const combined = result.pages
      .map((p) => htmlToPlainText(p.bodyHtmlOrBlocks).replace(/\s+/g, ''))
      .join('');
    expect(combined).toBe(megaWord);
  });

  it('pulls entire next page back on Backspace at page start when it fits', () => {
    const measurer = createLineMeasurer(4, 30);
    const p1 = createBlankPage(1, { bodyHtmlOrBlocks: '<p>First line</p>' });
    const p2 = createBlankPage(2, { bodyHtmlOrBlocks: '<p> second half</p>' });

    const result = pullBackFromPage([p1, p2], 1, measurer);
    expect(result.changed).toBe(true);
    expect(result.pages).toHaveLength(1);
    expect(result.focusTarget.pageIndex).toBe(0);
    expect(htmlToPlainText(result.pages[0].bodyHtmlOrBlocks)).toBe('First line second half');
  });

  it('pulls only the fitting slice back on Backspace when next page partially fits', () => {
    const measurer = createLineMeasurer(2, 10);
    const p1 = createBlankPage(1, { bodyHtmlOrBlocks: '<p>One two</p>' });
    const p2 = createBlankPage(2, {
      bodyHtmlOrBlocks: '<p> three four five six seven eight</p>',
    });

    const result = pullBackFromPage([p1, p2], 1, measurer);
    expect(result.changed).toBe(true);
    expect(result.pages).toHaveLength(2);
    expect(result.focusTarget.pageIndex).toBe(0);

    const combined =
      htmlToPlainText(result.pages[0].bodyHtmlOrBlocks) +
      ' ' +
      htmlToPlainText(result.pages[1].bodyHtmlOrBlocks);
    expect(combined.replace(/\s+/g, ' ').trim()).toBe('One two three four five six seven eight');
  });

  it('preserves custom headings during renumbering and refuses to stack trailing blank pages', () => {
    const measurer = createLineMeasurer(1, 20);
    const p1 = createBlankPage(1, { bodyHtmlOrBlocks: '<p>Line A</p><p>Line B</p>' });
    const p2 = createBlankPage(2, { heading: 'Chapter Two', bodyHtmlOrBlocks: '<p>Existing</p>' });

    const res = paginateForwardFromIndex([p1, p2], 0, null, measurer);
    expect(res.pages.some((p) => p.heading === 'Chapter Two')).toBe(true);

    const blankOnly = [createBlankPage(1)];
    expect(isTrailingPageBlank(blankOnly, false)).toBe(true);

    const blankSpread = [createBlankPage(1), createBlankPage(2)];
    expect(isTrailingPageBlank(blankSpread, true)).toBe(true);

    const filledSpread = [
      createBlankPage(1, { bodyHtmlOrBlocks: '<p>Hello</p>' }),
      createBlankPage(2),
    ];
    expect(isTrailingPageBlank(filledSpread, true)).toBe(false);
  });

  it('round-trips legacy v1 HTML spans cleanly into ProseMirror schema', () => {
    const legacyHtml =
      '<div><span style="color: rgb(139, 30, 36); font-family: \'Dancing Script\', cursive; font-size: 36px;"><b>Vintage</b></span></div>';
    const doc = htmlToDoc(legacyHtml);
    const out = docToHtml(doc);
    expect(out).toContain('data-ink="red"');
    expect(out).toContain('data-font="dancing-script"');
    // Extreme legacy 36px size clamped cleanly to single-line max.
    expect(out).toContain(`data-size="${APP_CONFIG.typography.fontSizeMax}"`);
    expect(out).toContain('<strong>');
    expect(out).toContain('Vintage');
  });

  it('keeps fixed page geometry exact and line-height divisible by 4 for 100/125/150% scaling', () => {
    const l = APP_CONFIG.pageLayout;
    expect(l.lineHeightPx % 4).toBe(0);
    expect(l.bodyHeightPx).toBe(l.linesPerPage * l.lineHeightPx);
    expect(l.bodyWidthPx).toBe(l.pageWidthPx - l.paddingLeftPx - l.paddingRightPx);
    expect(
      l.paddingTopPx +
        l.headingHeightPx +
        l.headingGapPx +
        l.bodyHeightPx +
        l.bodyBottomGapPx +
        l.footerHeightPx
    ).toBe(l.pageHeightPx);
  });
});
