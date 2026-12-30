import {
  APP_CONFIG,
  FONT_BY_ID,
  INK_BY_ID,
  clampFontSize,
  isValidFontId,
  isValidInkId,
} from '../config/appConfig';
import type { FontId, InkId, NotebookPage } from '../types/notebook';

/**
 * Strict HTML sanitization, legacy HTML normalization, plain-text extraction,
 * word counting, blank-page detection, and Markdown export helpers.
 *
 * Security & layout invariants:
 *  - Drops executable/external tags (`script`, `style`, `iframe`, `object`,
 *    `embed`, `svg`, `math`, `img`, `link`, `meta`, `base`, `form`).
 *  - Strips all event attributes (`on*`), links, URLs, and arbitrary CSS.
 *  - Allows only configured bundled fonts, ink palette pigments, and clamped
 *    pixel font sizes within `[fontSizeMin, fontSizeMax]`.
 *  - Converts legacy `<div>` / `<font>` content into clean `<p>` + `<span>`.
 */

const DROPPED_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'img',
  'video',
  'audio',
  'source',
  'noscript',
  'template',
]);

const ALLOWED_TAGS = new Set([
  'b',
  'strong',
  'i',
  'em',
  'u',
  'span',
  'font',
  'br',
  'div',
  'p',
]);

const ALLOWED_FONT_SIZE_PATTERN = /^(\d{1,3}(?:\.\d+)?)px$/i;
const AUTO_HEADING_PATTERN = /^page-\d+$/i;

const NAMED_COLORS: Readonly<Record<string, readonly [number, number, number]>> = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  blue: [0, 0, 255],
  navy: [0, 0, 128],
  royalblue: [65, 105, 225],
  darkblue: [0, 0, 139],
  red: [255, 0, 0],
  crimson: [220, 20, 60],
  darkred: [139, 0, 0],
  maroon: [128, 0, 0],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
};

function parseCssColorToRgb(raw: string): readonly [number, number, number] | null {
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;

  if (clean in NAMED_COLORS) return NAMED_COLORS[clean];

  const shortHex = clean.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (shortHex) {
    return [
      parseInt(shortHex[1] + shortHex[1], 16),
      parseInt(shortHex[2] + shortHex[2], 16),
      parseInt(shortHex[3] + shortHex[3], 16),
    ];
  }

  const fullHex = clean.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i);
  if (fullHex) {
    return [
      parseInt(fullHex[1], 16),
      parseInt(fullHex[2], 16),
      parseInt(fullHex[3], 16),
    ];
  }

  const rgbMatch = clean.match(
    /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/
  );
  if (rgbMatch) {
    return [
      Math.min(255, Number(rgbMatch[1])),
      Math.min(255, Number(rgbMatch[2])),
      Math.min(255, Number(rgbMatch[3])),
    ];
  }

  return null;
}

/** Maps a CSS color string to the closest configured `InkId`, or null if invalid. */
export function matchColorToInkId(raw: string): InkId | null {
  const clean = raw.trim();
  if (!clean) return null;
  if (isValidInkId(clean)) return clean;

  const rgb = parseCssColorToRgb(clean);
  if (!rgb) return null;

  const [r, g, b] = rgb;
  // Exact or near-exact match against configured inks first.
  for (const ink of APP_CONFIG.inks) {
    if (
      Math.abs(r - ink.rgb[0]) <= 6 &&
      Math.abs(g - ink.rgb[1]) <= 6 &&
      Math.abs(b - ink.rgb[2]) <= 6
    ) {
      return ink.id;
    }
  }

  // Very light text pasted from dark-mode websites stays legible as black ink.
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  if (luminance > 200) return 'black';

  // Neutral grayscale / dark tones map to charcoal black.
  if (Math.abs(r - g) < 28 && Math.abs(g - b) < 28 && Math.abs(r - b) < 28) {
    return 'black';
  }

  // Clearly blue- or red-dominant hues map to the matching fountain ink.
  if (b - Math.max(r, g) > 22) return 'blue';
  if (r - Math.max(g, b) > 28) return 'red';

  return 'black';
}

/** Extracts the configured `FontId` if `rawFontFamily` starts with one of our bundled fonts. */
export function matchFontFamilyToId(rawFontFamily: string): FontId | null {
  const clean = rawFontFamily.trim();
  if (!clean) return null;
  if (isValidFontId(clean)) return clean;

  const first = clean.split(',')[0]?.replace(/['"]/g, '').trim().toLowerCase() ?? '';
  if (!first) return null;

  for (const font of APP_CONFIG.fonts) {
    const labelLower = font.label.toLowerCase();
    const idLower = font.id.toLowerCase();
    if (first === labelLower || first === idLower) {
      return font.id;
    }
  }
  return null;
}

/** Parses and clamps a CSS pixel font-size to the single-line safe range. */
export function parseClampedFontSize(raw: string): number | null {
  const match = raw.trim().match(ALLOWED_FONT_SIZE_PATTERN);
  if (!match) return null;
  return clampFontSize(Number(match[1]));
}

/**
 * Sanitizes an arbitrary HTML fragment using the browser's `DOMParser`.
 * Produces clean, safe semantic HTML (`<p>`, `<strong>`, `<em>`, `<u>`, `<br>`,
 * validated `<span data-ink/data-font/data-size>`).
 */
export function sanitizePageHtml(rawHtml: string): string {
  if (!rawHtml) return '';

  if (typeof DOMParser === 'undefined') {
    return rawHtml
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${rawHtml}</body>`, 'text/html');

  const cleanNode = (node: Node): Node | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent ?? '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (DROPPED_TAGS.has(tag)) {
      return null;
    }

    // Unwrap disallowed structural/inline tags while keeping harmless text.
    if (!ALLOWED_TAGS.has(tag)) {
      const fragment = document.createDocumentFragment();
      el.childNodes.forEach((child) => {
        const cleaned = cleanNode(child);
        if (cleaned) fragment.appendChild(cleaned);
      });
      return fragment;
    }

    // Normalize legacy tags into canonical semantic elements.
    let normalizedTag = tag;
    if (tag === 'font') normalizedTag = 'span';
    else if (tag === 'div') normalizedTag = 'p';
    else if (tag === 'b') normalizedTag = 'strong';
    else if (tag === 'i') normalizedTag = 'em';

    const safeEl = document.createElement(normalizedTag);

    // Inline formatting carried via style attributes (e.g. from Word/Docs paste)
    const rawColor =
      el.getAttribute('data-ink') ??
      (tag === 'font' ? el.getAttribute('color') : el.style.color) ??
      '';
    const matchedInk = matchColorToInkId(rawColor);
    if (matchedInk && normalizedTag === 'span') {
      safeEl.setAttribute('data-ink', matchedInk);
      safeEl.style.color = INK_BY_ID[matchedInk].hex;
    } else if (matchedInk && normalizedTag !== 'br') {
      safeEl.style.color = INK_BY_ID[matchedInk].hex;
    }

    const rawFont = el.getAttribute('data-font') ?? el.style.fontFamily ?? '';
    const matchedFont = matchFontFamilyToId(rawFont);
    if (matchedFont && normalizedTag === 'span') {
      safeEl.setAttribute('data-font', matchedFont);
      safeEl.style.fontFamily = FONT_BY_ID[matchedFont].cssFamily;
    }

    const rawSize =
      el.getAttribute('data-size') != null
        ? `${el.getAttribute('data-size')}px`
        : el.style.fontSize ?? '';
    const matchedSize = parseClampedFontSize(rawSize);
    if (matchedSize !== null && normalizedTag === 'span') {
      safeEl.setAttribute('data-size', String(matchedSize));
      safeEl.style.fontSize = `${matchedSize}px`;
    }

    const fontWeight = el.style.fontWeight?.trim().toLowerCase();
    const needsBold =
      fontWeight === 'bold' ||
      fontWeight === 'bolder' ||
      fontWeight === '600' ||
      fontWeight === '700' ||
      fontWeight === '800' ||
      fontWeight === '900';

    const fontStyle = el.style.fontStyle?.trim().toLowerCase();
    const needsItalic = fontStyle === 'italic' || fontStyle === 'oblique';

    const textDec = el.style.textDecoration?.trim().toLowerCase();
    const needsUnderline = Boolean(textDec && textDec.includes('underline'));

    const childrenFragment = document.createDocumentFragment();
    el.childNodes.forEach((child) => {
      const cleaned = cleanNode(child);
      if (cleaned) childrenFragment.appendChild(cleaned);
    });

    // Skip empty meaningless wrapper spans with no attributes.
    if (
      normalizedTag === 'span' &&
      !safeEl.getAttribute('data-ink') &&
      !safeEl.getAttribute('data-font') &&
      !safeEl.getAttribute('data-size') &&
      !needsBold &&
      !needsItalic &&
      !needsUnderline
    ) {
      return childrenFragment;
    }

    let inner: Node = childrenFragment;
    if (needsUnderline && normalizedTag !== 'u') {
      const u = document.createElement('u');
      u.appendChild(inner);
      inner = u;
    }
    if (needsItalic && normalizedTag !== 'em') {
      const em = document.createElement('em');
      em.appendChild(inner);
      inner = em;
    }
    if (needsBold && normalizedTag !== 'strong') {
      const strong = document.createElement('strong');
      strong.appendChild(inner);
      inner = strong;
    }

    safeEl.appendChild(inner);

    // Strip redundant `<br>` inside otherwise empty `<p><br></p>`.
    if (
      normalizedTag === 'p' &&
      safeEl.childNodes.length === 1 &&
      safeEl.firstChild?.nodeType === Node.ELEMENT_NODE &&
      (safeEl.firstChild as HTMLElement).tagName.toLowerCase() === 'br'
    ) {
      safeEl.innerHTML = '';
    }

    return safeEl;
  };

  const container = document.createElement('div');
  doc.body.childNodes.forEach((child) => {
    const cleaned = cleanNode(child);
    if (cleaned) container.appendChild(cleaned);
  });

  // Remove empty inline spans that carry no text or break.
  container.querySelectorAll('span').forEach((span) => {
    if (!span.textContent && !span.querySelector('br')) {
      span.remove();
    }
  });

  return container.innerHTML;
}

/**
 * Extracts readable plain text from sanitized page HTML while preserving
 * line breaks for search indexing, blank detection, and word counts.
 */
export function htmlToPlainText(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    return html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(div|p)>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/[\u200b\u00a0]/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const withBreaks = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p)>/gi, '\n');

  const doc = new DOMParser().parseFromString(`<body>${withBreaks}</body>`, 'text/html');
  return (doc.body.textContent ?? '')
    .replace(/\u200b/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Returns true if a heading matches the default generated `page-N` label. */
export function isAutoGeneratedHeading(heading: string): boolean {
  const trimmed = heading.trim();
  return trimmed.length === 0 || AUTO_HEADING_PATTERN.test(trimmed);
}

/** Returns true if a page has no user-written body text and no custom heading. */
export function isPageBlank(page: Pick<NotebookPage, 'heading' | 'bodyHtmlOrBlocks'>): boolean {
  const bodyText = htmlToPlainText(page.bodyHtmlOrBlocks).replace(/\s+/g, '');
  if (bodyText.length > 0) return false;
  return isAutoGeneratedHeading(page.heading);
}

/** Returns true if only the body HTML contains no visible text. */
export function isBodyHtmlEmpty(bodyHtml: string): boolean {
  return htmlToPlainText(bodyHtml).replace(/\s+/g, '').length === 0;
}

/**
 * Counts words across the heading and body text for the sepia page footer.
 */
export function countPageWords(heading: string, bodyHtml: string): number {
  const combined = `${heading} ${htmlToPlainText(bodyHtml)}`.trim();
  if (!combined) return 0;
  return combined.split(/\s+/).filter(Boolean).length;
}

/**
 * Converts a page's sanitized HTML body into clean, readable Markdown syntax
 * preserving bold, italic, underline, and paragraph line breaks.
 */
export function htmlToMarkdown(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') return htmlToPlainText(html);

  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');

  const renderNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent ?? '';
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'br') return '\n';

    const inner = Array.from(el.childNodes).map(renderNode).join('');

    if (tag === 'b' || tag === 'strong') return inner.trim() ? `**${inner}**` : inner;
    if (tag === 'i' || tag === 'em') return inner.trim() ? `*${inner}*` : inner;
    if (tag === 'u') return inner.trim() ? `<u>${inner}</u>` : inner;
    if (tag === 'div' || tag === 'p') return `${inner}\n`;
    return inner;
  };

  return Array.from(doc.body.childNodes)
    .map(renderNode)
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Escapes HTML special characters when generating printable HTML reports.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
