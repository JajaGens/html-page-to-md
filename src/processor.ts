/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { extractMetadata } from './shared/metadata';
import { getMarkdownStats } from './shared/markdown';
import {
  MAX_DOCUMENT_MARKUP_LENGTH,
  MAX_DOCUMENT_NODES,
  MAX_DOCUMENT_TEXT_LENGTH,
  MAX_MARKDOWN_LENGTH,
  MAX_SANITIZED_HTML_LENGTH,
  RESOURCE_LIMIT_ERROR,
} from './shared/limits';
import type { ProcessedPage, SelectionState } from './shared/types';

const UNSAFE_PROTOCOLS = /^(?:javascript|vbscript):/iu;
const ALLOWED_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);
const ALLOWED_RESOURCE_PROTOCOLS = new Set(['http:', 'https:', 'data:']);

// These selectors describe browser/page chrome, not any particular website.
const TECHNICAL_ELEMENTS_SELECTOR =
  'script, style, noscript, template, object, embed, canvas, iframe';
const BOILERPLATE_ELEMENTS_SELECTOR = [
  'nav',
  'aside',
  'footer',
  'dialog',
  'form',
  '[role="navigation"]',
  '[role="complementary"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="search"]',
  '[aria-hidden="true"]',
  '[hidden]',
  '[inert]',
].join(', ');
const CONTENT_BLOCK_SELECTOR =
  'p, li, pre, blockquote, table, figure, h1, h2, h3, h4, h5, h6, dt, dd';
const SEMANTIC_CONTENT_BOUNDARY_SELECTOR =
  'article, [itemprop="articleBody"], [role="article"]';
const AUXILIARY_HINT =
  /(?:comment|discussion|related|recommend|similar|share|social|rating|sidebar|breadcrumb|advert|promo|sponsor|newsletter|subscribe|navigation|menu|cookie|privacy|login|sign[ -]?in)/iu;
const BREADCRUMB_HINT = /(?:breadcrumb|bread[-_ ]?crumb)/iu;
const CTA_IDENTITY_HINT =
  /(?:^|[-_ ])(?:cta|call[-_ ]?to[-_ ]?action|button|action|share|social|shopping|purchase|checkout|cart|balance|subscribe|newsletter|download|continue|back|return|buy|order)(?:$|[-_ ])/iu;
const CTA_TEXT_HINT =
  /^(?:к\s+покупк(?:ам|е)|поделиться|проверить\s+баланс|вернуться\s+к\s+покупкам|назад\s+к\s+покупкам|в\s+корзину|купить(?:\s+сейчас)?|заказать|оформить\s+заказ|подписаться|читать\s+далее|узнать\s+больше|share|share\s+this|check\s+balance|back\s+to\s+shopping|back\s+to\s+store|continue\s+shopping|add\s+to\s+cart|buy\s+now|shop\s+now|order\s+now|subscribe|read\s+more|learn\s+more|download)(?:[.!…:：!?])?$/iu;
const ANCHOR_MARKER_ATTRIBUTE = 'data-page-to-markdown-anchor';
const MAX_ANCESTOR_CANDIDATES = 24;
const HEADING_EXCLUDED_CONTEXT_SELECTOR = [
  'nav',
  'aside',
  'footer',
  'dialog',
  '[role="navigation"]',
  '[role="complementary"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="search"]',
  '[aria-hidden="true"]',
  '[hidden]',
  '[inert]',
].join(', ');
const VISUALLY_HIDDEN_HINT =
  /(?:^|[-_ ])(?:sr[-_ ]?only|screen[-_ ]?reader|visually[-_ ]?hidden|offscreen)(?:$|[-_ ])/iu;

function normalizedText(root: ParentNode): string {
  return root.textContent?.replace(/\s+/gu, ' ').trim() ?? '';
}

function documentBaseUrl(document: Document): string {
  return document.baseURI || document.location?.href || '';
}

function assertNodeWithinResourceBudget(root: Node): void {
  const stack: Node[] = [root];
  let nodeCount = 0;
  let textLength = 0;
  let markupLength = 0;

  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;

    nodeCount += 1;
    if (nodeCount > MAX_DOCUMENT_NODES) {
      throw new Error(RESOURCE_LIMIT_ERROR);
    }

    if (node.nodeType === 3 || node.nodeType === 4 || node.nodeType === 8) {
      textLength += node.nodeValue?.length ?? 0;
      if (textLength > MAX_DOCUMENT_TEXT_LENGTH) {
        throw new Error(RESOURCE_LIMIT_ERROR);
      }
    }

    if (node.nodeType === 1) {
      const element = node as Element;
      markupLength += element.tagName.length + 5;
      for (const attribute of Array.from(element.attributes)) {
        markupLength += attribute.name.length + attribute.value.length + 4;
      }
      if (markupLength > MAX_DOCUMENT_MARKUP_LENGTH) {
        throw new Error(RESOURCE_LIMIT_ERROR);
      }
    }

    for (let child = node.lastChild; child; child = child.previousSibling) {
      stack.push(child);
    }
  }
}

function assertDocumentWithinResourceBudget(document: Document): void {
  assertNodeWithinResourceBudget(document);
}

function normalizedHeadingText(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function headingTokens(value: string): string[] {
  return normalizedHeadingText(value).split(' ').filter(Boolean);
}

/**
 * Compare headings in the same spirit as Readability's title matching, but
 * allow a page H1 to be a shorter version of a document title containing a
 * site name or a category suffix.
 */
function headingSimilarity(left: string, right: string): number {
  const normalizedLeft = normalizedHeadingText(left);
  const normalizedRight = normalizedHeadingText(right);
  if (!normalizedLeft || !normalizedRight) return 0;
  if (normalizedLeft === normalizedRight) return 1;

  const leftTokens = headingTokens(left);
  const rightTokens = headingTokens(right);
  const leftSet = new Set(leftTokens);
  const rightSet = new Set(rightTokens);
  const overlap = [...leftSet].filter((token) => rightSet.has(token)).length;
  if (!overlap) return 0;

  const smaller = Math.min(leftSet.size, rightSet.size);
  const larger = Math.max(leftSet.size, rightSet.size);
  const containment = overlap / smaller;
  const jaccard = overlap / larger;

  // A one-word heading must not match any longer title merely because that
  // word occurs in it, unless it is an exact normalized substring.
  if (smaller === 1 && containment < 1) return jaccard;
  return containment * 0.7 + jaccard * 0.3;
}

function textLength(root: ParentNode): number {
  return normalizedText(root).length;
}

function anchorsWithin(root: ParentNode): HTMLAnchorElement[] {
  const rootElement = root as HTMLElement;
  const ownAnchor =
    rootElement.tagName?.toLowerCase() === 'a'
      ? [rootElement as HTMLAnchorElement]
      : [];
  return [...ownAnchor, ...Array.from(root.querySelectorAll<HTMLAnchorElement>('a'))];
}

function linkTextLength(root: ParentNode): number {
  return anchorsWithin(root).reduce(
    (total, link) => total + textLength(link),
    0,
  );
}

function linkDensity(root: ParentNode): number {
  const length = textLength(root);
  return length ? linkTextLength(root) / length : 0;
}

function elementIdentity(element: Element): string {
  return `${element.id} ${element.getAttribute('class') ?? ''} ${element.getAttribute('aria-label') ?? ''}`;
}

function hasContentHeading(element: HTMLElement): boolean {
  return (
    Boolean(element.querySelector('h1, h2, h3')) && linkDensity(element) < 0.35
  );
}

function isAuxiliaryElement(element: HTMLElement): boolean {
  if (element.matches(BOILERPLATE_ELEMENTS_SELECTOR)) return true;
  if (AUXILIARY_HINT.test(elementIdentity(element))) return true;

  const heading = element.querySelector('h1, h2, h3, h4, h5, h6');
  return Boolean(heading && AUXILIARY_HINT.test(normalizedText(heading)));
}

function removeTechnicalElements(root: ParentNode): void {
  const rootElement = root as HTMLElement;
  if (rootElement.tagName?.toLowerCase() === 'svg') {
    rootElement.remove();
    return;
  }

  root.querySelectorAll(TECHNICAL_ELEMENTS_SELECTOR).forEach((element) => {
    element.remove();
  });
  // Inline SVG is intentionally excluded from Markdown. A page-controlled
  // SVG can carry executable-looking XML attributes such as xlink:href, and
  // downstream Markdown viewers may allow raw SVG even when the extension
  // itself does not execute it.
  root.querySelectorAll('svg').forEach((element) => element.remove());
}

function removeBoilerplateElements(root: ParentNode): void {
  root.querySelectorAll(BOILERPLATE_ELEMENTS_SELECTOR).forEach((element) => {
    // A footer outside the article is usually site chrome, but HTML authors
    // also use <article><footer> for sources, author notes, disclosures and
    // other content that belongs to the document itself. Keep that content
    // when the footer is inside an explicit semantic content boundary.
    if (
      element.matches('footer') &&
      element.closest(SEMANTIC_CONTENT_BOUNDARY_SELECTOR)
    ) {
      return;
    }
    element.remove();
  });

  root.querySelectorAll('header').forEach((element) => {
    // Keep a header that contains a real content heading; discard a
    // link-heavy header that is part of the site's global chrome.
    if (!hasContentHeading(element)) element.remove();
  });

  root
    .querySelectorAll('button, input, select, textarea, [role="button"]')
    .forEach((element) => element.remove());
}

function firstContentHeading(root: HTMLElement): HTMLHeadingElement | null {
  return (
    Array.from(
      root.querySelectorAll<HTMLHeadingElement>('h1, h2, h3, h4, h5, h6'),
    ).find(isUsableHeading) ?? null
  );
}

function hasMeaningfulBlockBetween(
  before: HTMLElement,
  after: HTMLElement,
  root: HTMLElement,
): boolean {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'p, li, pre, blockquote, table, figure, h1, h2, h3, h4, h5, h6, dt, dd',
    ),
  ).some(
    (block) =>
      !before.contains(block) &&
      !after.contains(block) &&
      isFollowingNode(before, block) &&
      isFollowingNode(block, after) &&
      normalizedText(block).length > 0,
  );
}

function isNearContentHeading(element: HTMLElement, root: HTMLElement): boolean {
  const heading = firstContentHeading(root);
  if (!heading || element.contains(heading)) return false;

  const isBeforeHeading = isFollowingNode(element, heading);
  const isAfterHeading = isFollowingNode(heading, element);
  if (!isBeforeHeading && !isAfterHeading) return false;

  return !hasMeaningfulBlockBetween(
    isBeforeHeading ? element : heading,
    isBeforeHeading ? heading : element,
    root,
  );
}

function breadcrumbIdentity(element: HTMLElement): string {
  const itemType = element.getAttribute('itemtype') ?? '';
  const ariaLabel = element.getAttribute('aria-label') ?? '';
  return `${elementIdentity(element)} ${itemType} ${ariaLabel}`;
}

function isBreadcrumbElement(element: HTMLElement): boolean {
  if (element.matches('h1, h2, h3, h4, h5, h6, p, table, figure, pre')) {
    return false;
  }

  const text = normalizedText(element);
  const anchors = anchorsWithin(element);
  if (anchors.length < 2 || text.length === 0 || text.length > 320) return false;
  if (element.querySelector('p, pre, blockquote, table, figure')) return false;

  const identity = breadcrumbIdentity(element);
  const hasSemanticHint =
    BREADCRUMB_HINT.test(identity) ||
    /breadcrumblist/iu.test(element.getAttribute('itemtype') ?? '') ||
    element.querySelector('[aria-current]') !== null;
  const hasSeparator = /(?:›|»|→|\s>\s|\s[|·•/]\s)/u.test(text);
  const isOrderedLinkTrail =
    element.matches('ol') && anchors.length >= 2 &&
    Array.from(element.children).every((child) => child.matches('li'));

  // A normal list of links is useful article content. Require either an
  // explicit breadcrumb signal or a breadcrumb-like separator/ordered trail.
  if (!hasSemanticHint && !hasSeparator && !isOrderedLinkTrail) return false;

  return linkDensity(element) >= 0.55;
}

function removeBreadcrumbs(root: HTMLElement): void {
  const matches = Array.from(root.querySelectorAll<HTMLElement>('*')).filter(
    (element) => isBreadcrumbElement(element) && isNearContentHeading(element, root),
  );
  // Prefer the outermost matching wrapper, so removing a breadcrumb does not
  // leave an empty container or separator fragments behind.
  const candidates = matches.filter(
    (element) => !matches.some((ancestor) => ancestor !== element && ancestor.contains(element)),
  );
  candidates.forEach((element) => element.remove());

  // Readability may omit the source H1. In that case an explicitly marked
  // breadcrumb is still safe to remove while it remains before the first
  // narrative paragraph.
  if (!firstContentHeading(root)) {
    Array.from(root.querySelectorAll<HTMLElement>('*'))
      .filter(
        (element) =>
          isBreadcrumbElement(element) &&
          BREADCRUMB_HINT.test(breadcrumbIdentity(element)) &&
          !Array.from(root.querySelectorAll<HTMLElement>('p')).some(
            (paragraph) =>
              isFollowingNode(paragraph, element) &&
              isNarrativeParagraph(paragraph),
          ),
      )
      .filter(
        (element, _, all) =>
          !all.some(
            (ancestor) => ancestor !== element && ancestor.contains(element),
          ),
      )
      .forEach((element) => element.remove());
  }
}

function isStandaloneCtaLink(link: HTMLAnchorElement, root: HTMLElement): boolean {
  const text = normalizedText(link);
  if (!text || text.length > 120 || linkDensity(link) < 0.9) return false;

  const parent = link.parentElement;
  if (!parent || parent === root) return false;

  const parentText = normalizedText(parent);
  if (parentText !== text) return false;

  const actionHint =
    CTA_TEXT_HINT.test(text) ||
    link.getAttribute('role') === 'button' ||
    CTA_IDENTITY_HINT.test(elementIdentity(link)) ||
    CTA_IDENTITY_HINT.test(elementIdentity(parent));
  return actionHint;
}

function removeEmptyContainers(element: HTMLElement, root: HTMLElement): void {
  let current: HTMLElement | null = element;
  while (
    current &&
    current !== root &&
    normalizedText(current).length === 0 &&
    current.children.length === 0
  ) {
    const parent: HTMLElement | null = current.parentElement;
    current.remove();
    current = parent;
  }
}

function removeStandaloneCtaLinks(root: HTMLElement): void {
  Array.from(root.querySelectorAll<HTMLAnchorElement>('a'))
    .filter((link) => isStandaloneCtaLink(link, root))
    .forEach((link) => {
      const parent = link.parentElement;
      link.remove();
      if (parent) removeEmptyContainers(parent, root);
    });
}

function destinationKey(link: HTMLAnchorElement, baseUrl: string): string | null {
  const href = link.getAttribute('href')?.trim();
  if (!href) return null;

  try {
    return new URL(href, baseUrl).href.split('#', 1)[0] ?? null;
  } catch {
    return null;
  }
}

function unwrapAnchor(link: HTMLAnchorElement): void {
  const parent = link.parentNode;
  if (!parent) return;
  while (link.firstChild) parent.insertBefore(link.firstChild, link);
  link.remove();
}

function cardLinkScore(link: HTMLAnchorElement): number {
  const text = normalizedText(link);
  const hasImage = link.querySelector('img') !== null;
  // A textual product/title link is more useful than a second image-only
  // link. Unwrapping the latter preserves the image while eliminating a
  // duplicate destination in Markdown.
  return text.length * 4 + (hasImage ? 1 : 0);
}

function deduplicateCardItemLinks(item: HTMLElement, baseUrl: string): void {
  const groups = new Map<string, HTMLAnchorElement[]>();
  anchorsWithin(item).forEach((link) => {
    const key = destinationKey(link, baseUrl);
    if (!key) return;
    const group = groups.get(key) ?? [];
    group.push(link);
    groups.set(key, group);
  });

  groups.forEach((links) => {
    if (links.length < 2) return;
    const keeper = [...links].sort(
      (left, right) => cardLinkScore(right) - cardLinkScore(left),
    )[0];
    links.forEach((link) => {
      if (link !== keeper && link.parentElement) unwrapAnchor(link);
    });
  });
}

function removeRepeatedCardLinks(root: HTMLElement, baseUrl: string): void {
  const seenItems = new Set<HTMLElement>();
  findCardClusters(root)
    .sort((left, right) => depthOf(right.element) - depthOf(left.element))
    .forEach((cluster) => {
      cluster.items.forEach((item) => {
        if (seenItems.has(item) || !item.parentElement) return;
        seenItems.add(item);
        deduplicateCardItemLinks(item, baseUrl);
      });
    });
}

function removeNavigationNoise(root: HTMLElement, baseUrl: string): void {
  removeBreadcrumbs(root);
  removeStandaloneCtaLinks(root);
  removeRepeatedCardLinks(root, baseUrl);
}

function removeEmptyHeadings(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6').forEach((heading) => {
    const parent = heading.parentElement;
    if (!parent) return;

    const hasContent = Array.from(parent.children).some(
      (child) => child !== heading && normalizedText(child).length > 0,
    );
    if (!hasContent && parent !== root) parent.remove();
  });
}

function normalizeUrl(
  value: string,
  baseUrl: string,
  allowedProtocols: Set<string>,
): string | null {
  const raw = value.trim();
  if (!raw || UNSAFE_PROTOCOLS.test(raw)) return null;

  try {
    const url = new URL(raw, baseUrl);
    if (!allowedProtocols.has(url.protocol)) return null;
    if (
      url.protocol === 'data:' &&
      !/^data:image\/(?:avif|bmp|gif|jpe?g|png|webp);/iu.test(raw)
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}

interface SrcsetCandidate {
  url: string;
  width?: number;
  density?: number;
  order: number;
}

const SRCSET_DESCRIPTOR_RE = /^(?:(\d+(?:\.\d+)?)w|(\d+(?:\.\d+)?)x)$/iu;
const MAX_SRCSET_LENGTH = 32 * 1024;

function looksLikeSrcsetUrlStart(value: string): boolean {
  return /^(?:[a-z][a-z\d+.-]*:|\/\/|\/|\.\.?\/)/iu.test(value);
}

/**
 * Split a srcset without treating the comma in a data URL as a candidate
 * separator. A comma followed by whitespace is the normal HTML spelling;
 * descriptor-terminated candidates also allow the compact `1x,next.jpg`
 * form. Ambiguous malformed input is left in one candidate and will be
 * rejected by the descriptor parser rather than guessed unsafely.
 */
function splitSrcsetCandidates(value: string): string[] {
  if (value.length > MAX_SRCSET_LENGTH) return [];

  const candidates: string[] = [];
  let start = 0;

  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== ',') continue;

    const beforeComma = value.slice(start, index);
    const afterComma = value.slice(index + 1);
    const next = afterComma.trimStart();
    const commaHasWhitespaceAfter = /^\s/u.test(afterComma);
    const previousHasDescriptor =
      /\s+\d+(?:\.\d+)?[wx]\s*$/iu.test(beforeComma);

    if (
      commaHasWhitespaceAfter ||
      previousHasDescriptor ||
      looksLikeSrcsetUrlStart(next)
    ) {
      if (beforeComma.trim()) candidates.push(beforeComma.trim());
      start = index + 1;
    }
  }

  const last = value.slice(start).trim();
  if (last) candidates.push(last);
  return candidates;
}

function parseSrcsetCandidate(
  value: string,
  order: number,
): Omit<SrcsetCandidate, 'url'> & { rawUrl: string } | null {
  const tokens = value.trim().split(/\s+/u);
  if (!tokens[0] || tokens.length > 2) return null;

  const rawUrl = tokens[0];
  const descriptor = tokens[1];
  if (!descriptor) return { rawUrl, order };

  const match = SRCSET_DESCRIPTOR_RE.exec(descriptor);
  if (!match) return null;

  const width = match[1] ? Number(match[1]) : undefined;
  const density = match[2] ? Number(match[2]) : undefined;
  const valueNumber = width ?? density;
  if (!valueNumber || !Number.isFinite(valueNumber) || valueNumber <= 0) {
    return null;
  }

  return { rawUrl, width, density, order };
}

function selectSafeSrcsetSource(value: string, baseUrl: string): string | null {
  const candidates: SrcsetCandidate[] = [];
  splitSrcsetCandidates(value).forEach((candidate, order) => {
    const parsed = parseSrcsetCandidate(candidate, order);
    if (!parsed) return;

    const url = normalizeUrl(
      parsed.rawUrl,
      baseUrl,
      ALLOWED_RESOURCE_PROTOCOLS,
    );
    if (!url) return;

    candidates.push({
      url,
      width: parsed.width,
      density: parsed.density,
      order: parsed.order,
    });
  });

  if (!candidates.length) return null;

  // For a Markdown export there is no browser viewport to select a
  // responsive candidate. Prefer the highest declared resolution, while
  // keeping source order as the deterministic tie-breaker. A descriptor-less
  // candidate is used only when no responsive descriptor was provided.
  const widthCandidates = candidates.filter(
    (candidate): candidate is SrcsetCandidate & { width: number } =>
      typeof candidate.width === 'number',
  );
  if (widthCandidates.length) {
    return [...widthCandidates].sort(
      (left, right) => right.width - left.width || left.order - right.order,
    )[0]?.url ?? null;
  }

  const densityCandidates = candidates.filter(
    (candidate): candidate is SrcsetCandidate & { density: number } =>
      typeof candidate.density === 'number',
  );
  if (densityCandidates.length) {
    return [...densityCandidates].sort(
      (left, right) =>
        right.density - left.density || left.order - right.order,
    )[0]?.url ?? null;
  }

  return candidates[0]?.url ?? null;
}

function tableRows(table: HTMLTableElement): HTMLTableRowElement[] {
  return Array.from(table.rows);
}

/** Match the header-row rule used by turndown-plugin-gfm. */
function isMarkdownTableHeaderRow(
  row: HTMLTableRowElement | null | undefined,
): boolean {
  if (!row) return false;
  const parent = row.parentElement;
  if (!parent) return false;
  if (parent.matches('thead')) return true;

  const isFirstChild = parent.firstElementChild === row;
  const isTableOrFirstTbody =
    parent.matches('table') ||
    (parent.matches('tbody') &&
      (!parent.previousElementSibling ||
        parent.previousElementSibling.matches('thead')));
  return (
    isFirstChild &&
    isTableOrFirstTbody &&
    Array.from(row.children).every((cell) => cell.matches('th'))
  );
}

function hasMarkdownTableHeader(table: HTMLTableElement): boolean {
  return isMarkdownTableHeaderRow(tableRows(table)[0]);
}

/**
 * GFM keeps headerless tables as raw outerHTML. Convert them to simple lists
 * before Turndown so useful tabular text remains exportable without allowing
 * page-controlled HTML attributes to reach a downstream Markdown renderer.
 */
function normalizeUnsafeTables(root: HTMLElement): void {
  const rootTable = root.matches('table') ? [root as HTMLTableElement] : [];
  const tables = [
    ...rootTable,
    ...Array.from(root.querySelectorAll<HTMLTableElement>('table')),
  ].sort((left, right) => depthOf(right) - depthOf(left));

  tables.forEach((table) => {
    if (!table.parentElement || hasMarkdownTableHeader(table)) return;

    const list = table.ownerDocument.createElement('ul');
    tableRows(table).forEach((row) => {
      const cells = Array.from(row.children).filter((cell) =>
        cell.matches('th, td'),
      );
      if (!cells.length) return;

      const item = table.ownerDocument.createElement('li');
      cells.forEach((cell, index) => {
        if (index > 0) {
          item.appendChild(table.ownerDocument.createTextNode(' — '));
        }
        Array.from(cell.childNodes).forEach((child) => {
          item.appendChild(child.cloneNode(true));
        });
      });

      if (normalizedText(item) || item.querySelector('img')) {
        list.appendChild(item);
      }
    });

    if (list.children.length) {
      table.replaceWith(list);
      return;
    }

    const text = normalizedText(table);
    if (text) {
      const paragraph = table.ownerDocument.createElement('p');
      paragraph.textContent = text;
      table.replaceWith(paragraph);
    } else {
      table.remove();
    }
  });
}

const SAFE_EXPORT_ATTRIBUTES = new Set([
  // Link/image title attributes are intentionally omitted: Turndown's
  // Markdown title serializer cannot safely encode arbitrary backslashes and
  // line breaks supplied by a page.
  'alt',
  'class',
  'colspan',
  'dir',
  'href',
  'lang',
  'rowspan',
  'src',
  'start',
  ANCHOR_MARKER_ATTRIBUTE,
]);

function encodeMarkdownAttributeText(value: string): string {
  return value.replace(/[<>]/gu, (character) =>
    character === '<' ? '&lt;' : '&gt;',
  );
}

function sanitizeContent(root: HTMLElement, baseUrl: string): void {
  removeTechnicalElements(root);
  removeBoilerplateElements(root);
  removeEmptyHeadings(root);
  removeNavigationNoise(root, baseUrl);

  const elements: HTMLElement[] = [
    root,
    ...Array.from(root.querySelectorAll<HTMLElement>('*')),
  ];

  elements.forEach((element) => {
    const href = element.matches('a') ? element.getAttribute('href') : null;
    if (href !== null) {
      const normalized = normalizeUrl(href, baseUrl, ALLOWED_LINK_PROTOCOLS);
      if (normalized) element.setAttribute('href', normalized);
      else element.removeAttribute('href');
    }

    const source = element.matches('img') ? element.getAttribute('src') : null;
    const normalizedSource = source === null
      ? null
      : normalizeUrl(source, baseUrl, ALLOWED_RESOURCE_PROTOCOLS);
    const srcset = element.getAttribute('srcset');
    const normalizedSrcset =
      element.matches('img') && srcset !== null
        ? selectSafeSrcsetSource(srcset, baseUrl)
        : null;

    if (normalizedSource) {
      element.setAttribute('src', normalizedSource);
    } else if (normalizedSrcset) {
      // Use srcset as a safe fallback for responsive images that do not have
      // a usable src. The raw srcset is always removed below.
      element.setAttribute('src', normalizedSrcset);
    } else if (source !== null) {
      element.removeAttribute('src');
    }

    element.removeAttribute('srcset');
    element.removeAttribute('style');

    for (const attributeName of ['alt']) {
      const value = element.getAttribute(attributeName);
      if (value !== null) {
        element.setAttribute(
          attributeName,
          encodeMarkdownAttributeText(value),
        );
      }
    }

    const start = element.getAttribute('start');
    if (start !== null && !/^\d+$/u.test(start)) {
      element.removeAttribute('start');
    }

    const align = element.getAttribute('align');
    if (align !== null && !/^(?:left|right|center)$/iu.test(align)) {
      element.removeAttribute('align');
    }

    for (const attributeName of ['colspan', 'rowspan']) {
      const value = element.getAttribute(attributeName);
      if (value !== null && !/^\d+$/u.test(value)) {
        element.removeAttribute(attributeName);
      }
    }

    Array.from(element.attributes).forEach((attribute) => {
      if (!SAFE_EXPORT_ATTRIBUTES.has(attribute.name.toLowerCase())) {
        element.removeAttribute(attribute.name);
      }
    });
  });

  normalizeUnsafeTables(root);
}

interface ContentStats {
  text: number;
  links: number;
  density: number;
  blocks: number;
  headings: number;
  images: number;
  paragraphs: number;
  narrativeParagraphs: number;
}

interface ExpansionProfile {
  stats: ContentStats;
  cardClusters: CardCluster[];
}

interface CardCluster {
  element: HTMLElement;
  items: HTMLElement[];
  itemCount: number;
  textLength: number;
  averageCardTextLength: number;
  shortItemRatio: number;
  linkDensity: number;
  imageCount: number;
  paragraphCount: number;
  distinctDestinationUrls: number;
  signature: string;
}

interface ReadabilityExtraction {
  root: HTMLElement;
  title: string;
}

interface HeadingCandidate {
  element: HTMLHeadingElement;
  text: string;
  score: number;
  order: number;
}

function contentStats(root: ParentNode): ContentStats {
  const text = textLength(root);
  const links = linkTextLength(root);
  const rootElement = root as HTMLElement;
  const paragraphs = [
    ...(rootElement.tagName?.toLowerCase() === 'p' ? [rootElement] : []),
    ...Array.from(root.querySelectorAll<HTMLElement>('p')),
  ];
  const narrativeParagraphs = paragraphs.filter(isNarrativeParagraph).length;
  return {
    text,
    links,
    density: text ? links / text : 0,
    blocks: root.querySelectorAll(CONTENT_BLOCK_SELECTOR).length,
    headings: root.querySelectorAll('h1, h2, h3, h4, h5, h6').length,
    images: root.querySelectorAll('img').length,
    paragraphs: paragraphs.length,
    narrativeParagraphs,
  };
}

function cloneAndSanitize(element: HTMLElement, baseUrl: string): HTMLElement {
  const clone = element.cloneNode(true) as HTMLElement;
  sanitizeContent(clone, baseUrl);
  return clone;
}

function isNarrativeParagraph(element: HTMLElement): boolean {
  const text = normalizedText(element);
  if (text.length < 20 || element.closest('a')) return false;
  if (linkDensity(element) > 0.75) return false;

  // A paragraph should read like prose, not like a label/value row or a
  // collection of controls. The punctuation check is intentionally broad so
  // it works with different languages and writing styles.
  return /[.!?…;:]/u.test(text) || text.split(/\s+/u).length >= 14;
}

function isTextualParagraph(element: HTMLElement): boolean {
  const text = normalizedText(element);
  return (
    text.length >= 10 &&
    !element.closest('a') &&
    linkDensity(element) <= 0.75
  );
}

function cardStructuralSignature(element: HTMLElement): string {
  // Optional badges, prices, and action controls often make the exact child
  // count differ between cards. Compare a coarse first-level shape instead
  // of requiring byte-for-byte identical markup.
  const directChildren = [...new Set(
    Array.from(element.children)
      .slice(0, 16)
      .map((child) => child.tagName.toLowerCase()),
  )]
    .sort()
    .join(',');
  const linkCount = anchorsWithin(element).length;
  const links = linkCount >= 2 ? 'a2' : linkCount > 0 ? 'a1' : '';
  const imageCount =
    (element.tagName.toLowerCase() === 'img' ? 1 : 0) +
    element.querySelectorAll('img').length;
  const images = imageCount >= 2 ? 'i2' : imageCount > 0 ? 'i1' : '';
  const paragraphs = element.querySelectorAll('p').length > 0 ? 'p' : '';
  return `${element.tagName.toLowerCase()}|${directChildren}|${links}${images}${paragraphs}`;
}

function isCardLikeElement(element: HTMLElement): boolean {
  const text = normalizedText(element);
  if (!text || text.length > 600) return false;

  const links = anchorsWithin(element);
  const images =
    (element.tagName.toLowerCase() === 'img' ? 1 : 0) +
    element.querySelectorAll('img').length;
  if (!links.length && !images) return false;

  return images > 0 || (linkDensity(element) >= 0.35 && text.length <= 320);
}

function destinationUrlKeys(element: HTMLElement): string[] {
  const baseUrl = element.ownerDocument.baseURI || globalThis.location?.href;
  return anchorsWithin(element)
    .map((link) => link.getAttribute('href')?.trim())
    .filter((href): href is string => Boolean(href))
    .map((href) => {
      try {
        return new URL(href, baseUrl).href.split('#', 1)[0] ?? href;
      } catch {
        return href;
      }
    });
}

function cardClusterMetrics(
  element: HTMLElement,
  items: HTMLElement[],
  signature: string,
): CardCluster {
  const itemTextLengths = items.map((item) => textLength(item));
  const shortItems = itemTextLengths.filter((length) => length <= 420).length;
  const destinations = new Set(items.flatMap(destinationUrlKeys));
  const paragraphCount = Array.from(element.querySelectorAll('p')).filter(
    (paragraph) => !items.some((item) => item.contains(paragraph)),
  ).length;

  return {
    element,
    items,
    itemCount: items.length,
    textLength: textLength(element),
    averageCardTextLength:
      itemTextLengths.reduce((total, length) => total + length, 0) /
      Math.max(1, itemTextLengths.length),
    shortItemRatio: shortItems / Math.max(1, itemTextLengths.length),
    linkDensity: linkDensity(element),
    imageCount: element.querySelectorAll('img').length,
    // Paragraphs inside a card are part of the card payload, not ordinary
    // prose between cards. Count only paragraphs outside repeated items.
    paragraphCount,
    distinctDestinationUrls: destinations.size,
    signature,
  };
}

/**
 * Classify a repeated card group using several independent structural
 * signals. No class names or words from a particular site are used here.
 *
 * The first two checks are deliberately hard requirements. The remaining
 * checks describe the common shape of a recommendation/catalog grid, while
 * allowing image-free link cards when their link density is unambiguous.
 */
function isRecommendationCluster(cluster: CardCluster): boolean {
  if (cluster.itemCount < 3) return false;
  if (cluster.distinctDestinationUrls < 3) return false;
  if (cluster.shortItemRatio < 2 / 3) return false;
  if (cluster.averageCardTextLength > 420) return false;
  if (cluster.linkDensity < 0.45) return false;

  const sparseParagraphLimit = Math.max(
    1,
    Math.floor(cluster.itemCount * 0.25),
  );
  if (cluster.paragraphCount > sparseParagraphLimit) return false;

  const imageRatio = cluster.imageCount / cluster.itemCount;
  const hasStrongVisualSignal =
    cluster.imageCount >= 3 || imageRatio >= 0.5;
  const hasStrongLinkSignal = cluster.linkDensity >= 0.72;
  if (!hasStrongVisualSignal && !hasStrongLinkSignal) return false;

  // A plain navigation/list of links is not a card grid. Image-bearing list
  // items can still be cards, but text-only <ul>/<ol> lists are kept.
  const isPlainList =
    cluster.element.matches('ul, ol') &&
    cluster.items.every((item) => item.matches('li')) &&
    cluster.imageCount === 0;
  if (isPlainList) return false;

  return true;
}

/**
 * Find repeated link/image items inside a subtree. This is deliberately a
 * structural signal: recommendation grids can use any language and any
 * class names, while prose lists and article paragraphs do not normally have
 * several sibling items with the same card shape and different destinations.
 */
function findCardClusters(root: HTMLElement): CardCluster[] {
  const containers = [
    root,
    ...Array.from(root.querySelectorAll<HTMLElement>('*')),
  ];
  const clusters: CardCluster[] = [];

  containers.forEach((container) => {
    const groups = new Map<string, HTMLElement[]>();
    Array.from(container.children)
      .filter((child): child is HTMLElement => child instanceof HTMLElement)
      .filter(isCardLikeElement)
      .forEach((child) => {
        const signature = cardStructuralSignature(child);
        const group = groups.get(signature) ?? [];
        group.push(child);
        groups.set(signature, group);
      });

    groups.forEach((items, signature) => {
      if (items.length < 3) return;

      const cluster = cardClusterMetrics(container, items, signature);

      // A repeated set of cards must point to multiple destinations. This
      // prevents a row of repeated controls or duplicated markup from being
      // treated as a recommendation section.
      if (cluster.distinctDestinationUrls < 3) return;

      clusters.push(cluster);
    });
  });

  return clusters;
}

function isFollowingNode(before: HTMLElement, after: HTMLElement): boolean {
  // DOCUMENT_POSITION_FOLLOWING is 4. Use the numeric constant so this
  // helper also works in the lightweight DOM used by unit tests.
  return Boolean(before.compareDocumentPosition(after) & 4);
}

function expansionProfile(element: HTMLElement): ExpansionProfile {
  return {
    stats: contentStats(element),
    cardClusters: findCardClusters(element),
  };
}

function hasNarrativeParagraphAfter(
  element: HTMLElement,
  root: HTMLElement,
): boolean {
  return Array.from(root.querySelectorAll<HTMLElement>('p')).some(
    (paragraph) =>
      !element.contains(paragraph) &&
      isFollowingNode(element, paragraph) &&
      isNarrativeParagraph(paragraph),
  );
}

function hasNarrativeParagraphBefore(
  element: HTMLElement,
  root: HTMLElement,
): boolean {
  return Array.from(root.querySelectorAll<HTMLElement>('p')).some(
    (paragraph) =>
      !element.contains(paragraph) &&
      isFollowingNode(paragraph, element) &&
      isNarrativeParagraph(paragraph),
  );
}

function hasNarrativeParagraphBetween(
  before: HTMLElement,
  after: HTMLElement,
  root: HTMLElement,
): boolean {
  return Array.from(root.querySelectorAll<HTMLElement>('p')).some(
    (paragraph) =>
      !before.contains(paragraph) &&
      !after.contains(paragraph) &&
      isFollowingNode(before, paragraph) &&
      isFollowingNode(paragraph, after) &&
      isNarrativeParagraph(paragraph),
  );
}

function isInsideExplicitSemanticBoundary(element: HTMLElement): boolean {
  return Boolean(element.closest(SEMANTIC_CONTENT_BOUNDARY_SELECTOR));
}

function hasArticleBoundaryAfter(
  cluster: CardCluster,
  root: HTMLElement,
): boolean {
  return Array.from(
    root.querySelectorAll<HTMLElement>(SEMANTIC_CONTENT_BOUNDARY_SELECTOR),
  ).some(
    (boundary) =>
      !cluster.element.contains(boundary) &&
      isFollowingNode(cluster.element, boundary),
  );
}

function isTrailingRecommendationCluster(
  cluster: CardCluster,
  root: HTMLElement,
): boolean {
  if (!isRecommendationCluster(cluster)) return false;

  // An explicit article-like boundary is an authorial signal that its card
  // grid belongs to the page. An explicit boundary followed by another
  // article-like boundary is the exception: the cluster sits between content
  // components and may be an external recommendation block.
  if (
    isInsideExplicitSemanticBoundary(cluster.element) &&
    !hasArticleBoundaryAfter(cluster, root)
  ) {
    return false;
  }

  return (
    hasNarrativeParagraphBefore(cluster.element, root) &&
    !hasNarrativeParagraphAfter(cluster.element, root)
  );
}

function precedingHeadingForCluster(
  cluster: CardCluster,
  root: HTMLElement,
): HTMLHeadingElement | null {
  const headings = Array.from(
    root.querySelectorAll<HTMLHeadingElement>('h1, h2, h3, h4, h5, h6'),
  ).filter(
    (heading) =>
      !cluster.element.contains(heading) &&
      isUsableHeading(heading) &&
      isFollowingNode(heading, cluster.element) &&
      !hasNarrativeParagraphBetween(heading, cluster.element, root),
  );

  // DOM order is stable in a document, and the last heading before the
  // cluster is the only one that can label that cluster without crossing a
  // prose block.
  headings.reverse();
  return headings[0] ?? null;
}

function hasMeaningfulContentOutside(
  container: HTMLElement,
  excluded: HTMLElement,
  heading: HTMLHeadingElement | null,
): boolean {
  const blocks = Array.from(
    container.querySelectorAll<HTMLElement>(CONTENT_BLOCK_SELECTOR),
  );

  return blocks.some(
    (block) =>
      block !== heading &&
      !excluded.contains(block) &&
      !block.contains(excluded) &&
      (block.tagName.toLowerCase() !== 'p' ||
        normalizedText(block).length >= 20),
  );
}

function removeClusterWithHeading(
  cluster: CardCluster,
  root: HTMLElement,
): void {
  const element = cluster.element;
  // `root` is an intentionally detached sanitized clone, so `isConnected`
  // is false even while the node is perfectly valid and removable.
  if (!element.parentElement) return;

  const heading = precedingHeadingForCluster(cluster, root);
  let current: HTMLElement | null = element.parentElement;

  // If a section/div consists of the heading and this card grid, remove the
  // whole section. This prevents an orphaned heading in the Markdown.
  while (current && current !== root) {
    if (
      heading &&
      current.contains(heading) &&
      !hasMeaningfulContentOutside(current, element, heading)
    ) {
      current.remove();
      return;
    }
    current = current.parentElement;
  }

  element.remove();
  if (heading?.parentElement) heading.remove();
}

/**
 * Remove only trailing recommendation grids. A card grid inside the semantic
 * boundary is retained when prose continues after it; a grid after the last
 * prose block is treated as a trailing recommendation, even if a CMS placed
 * it inside the same outer <article> element.
 */
function removeTrailingRecommendationContent(root: HTMLElement): void {
  const allClusters = expansionProfile(root).cardClusters;
  const candidates = allClusters
    .filter((cluster) => isTrailingRecommendationCluster(cluster, root))
    .sort((left, right) => depthOf(right.element) - depthOf(left.element));

  candidates.forEach((cluster) => removeClusterWithHeading(cluster, root));
  removeEmptyHeadings(root);
}

function completeBoundaryContent(
  boundary: HTMLElement,
  baseline: ContentStats,
  baseUrl: string,
): HTMLElement | null {
  const candidate = cloneAndSanitize(boundary, baseUrl);
  // Check that the source boundary contains what Readability selected before
  // pruning a trailing recommendation grid. Otherwise a large card tail can
  // make the post-pruning candidate look artificially too small and force us
  // back to the unpruned Readability result.
  const unprunedStats = contentStats(candidate);
  if (unprunedStats.text < baseline.text * 0.9) return null;

  removeTrailingRecommendationContent(candidate);
  const profile = expansionProfile(candidate);

  if (!candidate.querySelector('h1, h2, h3')) return null;
  if (profile.stats.narrativeParagraphs === 0) return null;
  return candidate;
}

function depthOf(element: HTMLElement): number {
  let depth = 0;
  let current: HTMLElement | null = element;
  while (current) {
    depth += 1;
    current = current.parentElement;
  }
  return depth;
}

function textSamples(root: ParentNode): string[] {
  const value = normalizedText(root);
  const offsets = [
    0,
    Math.floor(value.length * 0.35),
    Math.max(0, value.length - 160),
  ];

  return offsets
    .map((offset) => value.slice(offset, offset + 160))
    .filter(
      (sample, index, all) => sample.length >= 40 && all.indexOf(sample) === index,
    );
}

function parseWithReadability(source: Document): ReadabilityExtraction | null {
  try {
    const article = new Readability(source, {
      keepClasses: true,
    }).parse();

    if (article?.content?.trim()) {
      const container = source.createElement('div');
      container.innerHTML = article.content;
      return {
        root: container,
        title: article.title?.trim() ?? '',
      };
    }
  } catch {
    // The structural fallback below handles malformed or unusual documents.
  }

  return null;
}

function isHiddenHeading(element: HTMLElement): boolean {
  if (
    element.matches(
      '[hidden], [inert], [aria-hidden="true"], [role="presentation"], [role="none"]',
    ) ||
    element.closest(HEADING_EXCLUDED_CONTEXT_SELECTOR)
  ) {
    return true;
  }

  const style = element.getAttribute('style') ?? '';
  if (
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|content-visibility\s*:\s*hidden)/iu.test(
      style,
    )
  ) {
    return true;
  }

  const classAndId = `${element.id} ${typeof element.className === 'string' ? element.className : ''}`;
  if (VISUALLY_HIDDEN_HINT.test(classAndId)) return true;

  try {
    const computed = globalThis.getComputedStyle?.(element);
    if (
      computed &&
      (computed.display === 'none' || computed.visibility === 'hidden')
    ) {
      return true;
    }
  } catch {
    // Some DOM implementations do not provide computed styles.
  }

  return false;
}

function isGlobalHeaderHeading(element: HTMLElement): boolean {
  const header = element.closest('header');
  if (!header) return false;

  // An article/main header is part of the content component. A header outside
  // those scopes is generally branding or browser/page chrome.
  return !element.closest(
    'main, article, [itemprop="articleBody"], [role="article"]',
  );
}

function isUsableHeading(element: HTMLHeadingElement): boolean {
  const text = normalizedText(element);
  if (!text || text.length > 500) return false;
  if (isHiddenHeading(element) || isGlobalHeaderHeading(element)) return false;

  const identity = elementIdentity(element);
  if (AUXILIARY_HINT.test(identity) || AUXILIARY_HINT.test(text)) return false;

  return true;
}

function ancestorChain(element: HTMLElement): HTMLElement[] {
  const chain: HTMLElement[] = [];
  let current: HTMLElement | null = element;
  while (current) {
    chain.push(current);
    current = current.parentElement;
  }
  return chain;
}

function commonAncestor(
  left: HTMLElement,
  right: HTMLElement,
): HTMLElement | null {
  const rightAncestors = new Set(ancestorChain(right));
  return ancestorChain(left).find((ancestor) => rightAncestors.has(ancestor)) ?? null;
}

function headingScopeScore(
  heading: HTMLHeadingElement,
  anchor: HTMLElement | null,
): number {
  if (!anchor) {
    return heading.closest('main') ? 40 : 0;
  }

  let score = 0;
  const headingBoundary = heading.closest<HTMLElement>(
    SEMANTIC_CONTENT_BOUNDARY_SELECTOR,
  );
  const anchorBoundary = anchor.closest<HTMLElement>(
    SEMANTIC_CONTENT_BOUNDARY_SELECTOR,
  );

  if (headingBoundary && headingBoundary === anchorBoundary) score += 120;
  else if (headingBoundary || anchorBoundary) score -= 45;

  const headingMain = heading.closest('main');
  const anchorMain = anchor.closest('main');
  if (headingMain && headingMain === anchorMain) score += 55;
  else if (headingMain || anchorMain) score -= 20;

  const common = commonAncestor(heading, anchor);
  if (common && common !== heading.ownerDocument.body) {
    score += 20;
    if (common.matches('main, article, section')) score += 10;
  }

  // A heading that is close to the selected content is more trustworthy than
  // a distant H1 elsewhere in the same document.
  let current: HTMLElement | null = heading.parentElement;
  let distance = 0;
  while (current && distance < 8) {
    if (current.contains(anchor)) {
      score += Math.max(0, 24 - distance * 3);
      break;
    }
    current = current.parentElement;
    distance += 1;
  }

  return score;
}

function headingTextScore(
  headingText: string,
  preferredTitle: string,
  documentTitle: string,
): number {
  return (
    headingSimilarity(headingText, preferredTitle) * 35 +
    headingSimilarity(headingText, documentTitle) * 10
  );
}

function extractPrimaryHeading(
  sourceDocument: Document,
  content: HTMLElement,
  readabilityTitle: string,
): string {
  const contentAnchor = findReadabilityAnchor(sourceDocument, content);
  const preferredTitle = readabilityTitle.trim() || sourceDocument.title.trim();
  const documentTitle = sourceDocument.title.trim();
  const candidates: HeadingCandidate[] = [];

  sourceDocument.querySelectorAll<HTMLHeadingElement>('h1').forEach(
    (element, order) => {
      if (!isUsableHeading(element)) return;
      const text = normalizedText(element);
      candidates.push({
        element,
        text,
        order,
        score:
          headingScopeScore(element, contentAnchor) +
          headingTextScore(text, preferredTitle, documentTitle),
      });
    },
  );

  candidates.sort(
    (left, right) => right.score - left.score || left.order - right.order,
  );

  // Prefer a real, usable H1. This is deliberately independent from the
  // Readability result: Readability may remove or demote the page H1 while
  // cleaning the article body.
  if (candidates[0]) return candidates[0].text;

  // Mozilla Readability already has a battle-tested title heuristic that
  // handles common site-name separators. Use it before the raw document title
  // when no usable H1 exists.
  return preferredTitle;
}

function replaceHeadingTag(
  element: HTMLHeadingElement,
  tagName: 'h1' | 'h2',
): HTMLHeadingElement {
  if (element.tagName.toLowerCase() === tagName) return element;

  const replacement = element.ownerDocument.createElement(tagName);
  Array.from(element.attributes).forEach((attribute) => {
    replacement.setAttribute(attribute.name, attribute.value);
  });
  while (element.firstChild) replacement.appendChild(element.firstChild);
  element.replaceWith(replacement);
  return replacement;
}

function findMatchingContentHeading(
  root: HTMLElement,
  headingText: string,
): HTMLHeadingElement | null {
  const headings = Array.from(
    root.querySelectorAll<HTMLHeadingElement>('h1, h2, h3, h4, h5, h6'),
  );
  headings.sort((left, right) => {
    const leftScore = headingSimilarity(normalizedText(left), headingText);
    const rightScore = headingSimilarity(normalizedText(right), headingText);
    return rightScore - leftScore;
  });

  const best = headings[0];
  return best && headingSimilarity(normalizedText(best), headingText) >= 0.72
    ? best
    : null;
}

/**
 * Put exactly one primary H1 into the exported content. Readability commonly
 * changes the original H1 to H2, so matching is performed by normalized text
 * and the matching node is promoted instead of adding a duplicate.
 */
function ensurePrimaryHeading(
  root: HTMLElement,
  headingText: string,
): void {
  const normalized = headingText.trim();
  if (!normalized) return;

  let primary = findMatchingContentHeading(root, normalized);
  if (primary) {
    primary = replaceHeadingTag(primary, 'h1');
  } else {
    primary = root.ownerDocument.createElement('h1');
    primary.textContent = normalized;
    root.insertBefore(primary, root.firstChild);
  }

  const allH1 = Array.from(root.querySelectorAll<HTMLHeadingElement>('h1'));
  allH1.forEach((heading) => {
    if (heading === primary) return;

    if (headingSimilarity(normalizedText(heading), normalized) >= 0.9) {
      heading.remove();
    } else {
      replaceHeadingTag(heading, 'h2');
    }
  });
}

function scopedDocument(
  sourceDocument: Document,
  root: HTMLElement,
): Document {
  const document = sourceDocument.implementation.createHTMLDocument(
    sourceDocument.title,
  );
  document.body.appendChild(root.cloneNode(true));
  return document;
}

function findReadabilityAnchor(
  sourceDocument: Document,
  readabilityContent: HTMLElement,
): HTMLElement | null {
  const targetText = textLength(readabilityContent);
  if (targetText < 40 || !sourceDocument.body) return null;

  const elements = Array.from(
    sourceDocument.body.querySelectorAll<HTMLElement>('*'),
  );
  const exactMatches = elements.filter(
    (element) => textLength(element) === targetText,
  );

  if (exactMatches.length) {
    exactMatches.sort((left, right) => depthOf(right) - depthOf(left));
    return exactMatches[0] ?? null;
  }

  const samples = textSamples(readabilityContent);
  if (!samples.length) return null;

  const matches = elements.filter((element) => {
    const sourceText = normalizedText(element);
    return samples.some(
      (sample) =>
        sourceText.length >= sample.length && sourceText.includes(sample),
    );
  });

  if (!matches.length) return null;

  // Choose a deep source element so its ancestors can be tested one by one.
  // This is important when Readability combines a title/introduction with a
  // dense instruction block but omits a short section between them.
  matches.sort((left, right) => depthOf(right) - depthOf(left));
  return matches[0] ?? null;
}

function findSemanticBoundary(
  anchor: HTMLElement,
): HTMLElement | null {
  return anchor.closest<HTMLElement>(SEMANTIC_CONTENT_BOUNDARY_SELECTOR);
}

function findSemanticBoundaryForContent(
  sourceDocument: Document,
  content: HTMLElement,
): HTMLElement | null {
  const baseline = textLength(content);
  if (baseline < 40) return null;

  const samples = textSamples(content);
  const candidates = Array.from(
    sourceDocument.querySelectorAll<HTMLElement>(
      SEMANTIC_CONTENT_BOUNDARY_SELECTOR,
    ),
  )
    .map((element) => {
      const text = normalizedText(element);
      const overlap = samples.filter((sample) => text.includes(sample)).length;
      return {
        element,
        text: text.length,
        overlap,
        depth: depthOf(element),
      };
    })
    .filter(({ text, overlap }) => {
      if (!overlap || text < 40) return false;
      const relativeSize = text / baseline;
      return relativeSize >= (baseline < 600 ? 0.25 : 0.2);
    });

  candidates.sort(
    (left, right) =>
      left.text - right.text ||
      right.overlap - left.overlap ||
      right.depth - left.depth,
  );

  return candidates[0]?.element ?? null;
}

function findMarkedElement(
  root: HTMLElement,
  marker: string,
): HTMLElement | null {
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))];
  return (
    elements.find(
      (element) =>
        element.getAttribute(ANCHOR_MARKER_ATTRIBUTE) === marker,
    ) ?? null
  );
}

function findMarkedBranch(
  candidate: HTMLElement,
  marker: string,
): HTMLElement | null {
  const marked = findMarkedElement(candidate, marker);
  if (!marked) return null;

  let branch = marked;
  while (branch.parentElement && branch.parentElement !== candidate) {
    branch = branch.parentElement;
  }
  return branch.parentElement === candidate ? branch : null;
}

function removeAnchorMarker(root: HTMLElement, marker: string): void {
  findMarkedElement(root, marker)?.removeAttribute(ANCHOR_MARKER_ATTRIBUTE);
}

function sourceBranchForCandidate(
  anchor: HTMLElement,
  candidate: HTMLElement,
): HTMLElement | null {
  let branch: HTMLElement | null = anchor;
  while (branch?.parentElement && branch.parentElement !== candidate) {
    branch = branch.parentElement;
  }
  return branch?.parentElement === candidate ? branch : null;
}

function siblingContainer(
  candidate: HTMLElement,
  branch: HTMLElement,
): HTMLElement {
  const container = candidate.ownerDocument.createElement('div');
  Array.from(candidate.children)
    .filter((child) => child !== branch)
    .forEach((child) => container.appendChild(child.cloneNode(true)));
  return container;
}

function hasForbiddenTrailingSibling(
  sourceCandidate: HTMLElement,
  sourceBranch: HTMLElement,
  baseUrl: string,
): boolean {
  return Array.from(sourceCandidate.children)
    .filter((child): child is HTMLElement => child instanceof HTMLElement)
    .filter((child) => child !== sourceBranch)
    .filter((child) => isFollowingNode(sourceBranch, child))
    .some((child) => {
      // A source script can sit after the article in the DOM and contain a
      // large JSON/text payload. It is removed by sanitizeContent and must not
      // make an otherwise valid content boundary look like a noisy tail.
      if (child.matches(TECHNICAL_ELEMENTS_SELECTOR)) return false;
      if (isAuxiliaryElement(child)) return true;

      const cleaned = cloneAndSanitize(child, baseUrl);
      const profile = expansionProfile(cleaned);
      if (profile.cardClusters.some(isRecommendationCluster)) return true;

      // A trailing block without prose is not a continuation of the article.
      // It may still be a useful structured block when it precedes the chosen
      // branch, but after the branch it is overwhelmingly likely to be UI,
      // recommendations, or a footer-like tail.
      return profile.stats.text > 0 && profile.stats.narrativeParagraphs === 0;
    });
}

function isMeaningfulExpansion(
  candidate: HTMLElement,
  branch: HTMLElement,
  boundary: HTMLElement,
  baseline: ContentStats,
  baseUrl: string,
): boolean {
  const candidateProfile = expansionProfile(candidate);
  const branchContent = cloneAndSanitize(branch, baseUrl);
  const branchProfile = expansionProfile(branchContent);
  const added = siblingContainer(candidate, branch);
  const addedProfile = expansionProfile(added);
  const minimumGain = Math.max(40, Math.round(baseline.text * 0.03));
  const addedText = addedProfile.stats.text;

  // The candidate must still contain the content Readability selected. This
  // prevents a deep child such as the last step of a recipe from winning just
  // because its neighbouring paragraphs look like prose.
  if (candidateProfile.stats.text < baseline.text * 0.9) return false;

  // The recovered component must stay inside a page-defined semantic boundary
  // or a boundary anchored by the page H1. The heading does not need to be a
  // direct child of the candidate: many CMSs keep the heading in a sibling
  // header while the article body is split into several rows.
  const hasBoundaryHeading = [
    ...(boundary.matches('h1, h2, h3') ? [boundary] : []),
    ...Array.from(boundary.querySelectorAll<HTMLHeadingElement>('h1, h2, h3')),
  ].some((element) => isUsableHeading(element as HTMLHeadingElement));
  if (
    !boundary.matches(SEMANTIC_CONTENT_BOUNDARY_SELECTOR) &&
    !hasBoundaryHeading
  ) {
    return false;
  }

  if (addedText < minimumGain) return false;

  // Expansion is only useful when the omitted part has real prose. This
  // prevents a large collection of labels, links, or product cards from
  // being promoted to article content merely because it increases the text
  // length.
  if (
    addedProfile.stats.narrativeParagraphs === 0 &&
    !added.querySelector('h1, h2, h3, h4, h5, h6')
  ) {
    return false;
  }

  // A recommendation/catalog grid is a structural false positive even when
  // its heading is in an unknown language. Clusters inside the selected
  // branch are allowed; clusters in the added siblings are not.
  if (
    candidateProfile.cardClusters.some(
      (cluster) =>
        isRecommendationCluster(cluster) &&
        !branch.contains(cluster.element) &&
        isFollowingNode(branch, cluster.element),
    )
  ) {
    return false;
  }

  if (
    addedProfile.stats.text > 0 &&
    addedProfile.stats.narrativeParagraphs > 0
  ) {
    if (addedProfile.stats.density > 0.6) return false;
  }

  // Either Readability selected a dense child of a larger prose component,
  // or it omitted an ordinary prose section next to the selected branch.
  // Both are valid expansions; a card-only or link-only sibling is not.
  return (
    addedProfile.stats.paragraphs > 0 &&
    branchProfile.stats.paragraphs > 0 &&
    Array.from(added.querySelectorAll<HTMLElement>('p')).some(
      isTextualParagraph,
    )
  );
}

function isSafeExpansionBoundary(
  candidate: HTMLElement,
  boundary: HTMLElement,
): boolean {
  if (candidate === boundary) return true;

  // Do not let the recovery walk cross an explicit semantic boundary. For
  // pages without <article>, an inferred boundary may be a broad wrapper;
  // in that case only allow the immediate parent and stop before global page
  // chrome or unrelated sections are reached.
  return candidate.contains(boundary) || boundary.contains(candidate);
}

function inferContentBoundary(
  sourceDocument: Document,
  anchor: HTMLElement,
): HTMLElement | null {
  const headings = Array.from(
    sourceDocument.querySelectorAll<HTMLHeadingElement>('h1'),
  ).filter(isUsableHeading);

  const candidates = headings
    .map((heading) => ({
      heading,
      boundary: commonAncestor(heading, anchor),
    }))
    .filter(
      ({ boundary }) =>
        Boolean(
          boundary &&
            boundary !== sourceDocument.body &&
            boundary !== sourceDocument.documentElement &&
            !boundary.matches(BOILERPLATE_ELEMENTS_SELECTOR),
        ),
    )
    .sort((left, right) => {
      const leftDepth = left.boundary ? depthOf(left.boundary) : 0;
      const rightDepth = right.boundary ? depthOf(right.boundary) : 0;
      return rightDepth - leftDepth;
    });

  if (candidates[0]?.boundary) return candidates[0].boundary;

  const main = anchor.closest<HTMLElement>('main');
  return main && main !== sourceDocument.body ? main : null;
}

/**
 * Recover sibling sections that belong to the same DOM content component as
 * the Readability result. The search is bounded by an explicit article
 * boundary when one exists, so related articles/comments outside it are not
 * merged into the export.
 */
function findExpandedContent(
  sourceDocument: Document,
  readabilityContent: HTMLElement,
  baseUrl: string,
): HTMLElement | null {
  const anchor = findReadabilityAnchor(sourceDocument, readabilityContent);
  if (!anchor) return null;

  const boundary =
    findSemanticBoundary(anchor) ?? inferContentBoundary(sourceDocument, anchor);
  if (!boundary || boundary === anchor) return null;

  const baseline = contentStats(readabilityContent);
  const boundaryContent = completeBoundaryContent(boundary, baseline, baseUrl);
  if (boundaryContent) return boundaryContent;

  const marker = `p2m-${Math.random().toString(36).slice(2)}`;
  anchor.setAttribute(ANCHOR_MARKER_ATTRIBUTE, marker);

  let candidate: HTMLElement | null = anchor.parentElement;
  let checked = 0;

  while (
    candidate &&
    candidate !== sourceDocument.body &&
    candidate !== sourceDocument.documentElement &&
    checked < MAX_ANCESTOR_CANDIDATES
  ) {
    if (!isSafeExpansionBoundary(candidate, boundary)) break;
    const cleanedCandidate = cloneAndSanitize(candidate, baseUrl);
    const branch = findMarkedBranch(cleanedCandidate, marker);
    const sourceBranch = sourceBranchForCandidate(anchor, candidate);
    if (
      branch &&
      sourceBranch &&
      !hasForbiddenTrailingSibling(candidate, sourceBranch, baseUrl) &&
      isMeaningfulExpansion(
        cleanedCandidate,
        branch,
        boundary,
        baseline,
        baseUrl,
      )
    ) {
      removeAnchorMarker(cleanedCandidate, marker);
      anchor.removeAttribute(ANCHOR_MARKER_ATTRIBUTE);
      return cleanedCandidate;
    }

    if (candidate === boundary) break;
    candidate = candidate.parentElement;
    checked += 1;
  }

  anchor.removeAttribute(ANCHOR_MARKER_ATTRIBUTE);
  return null;
}

function fallbackContent(document: Document): HTMLElement | null {
  const root =
    document.querySelector<HTMLElement>('article') ??
    document.querySelector<HTMLElement>('main') ??
    document.body;

  if (!root) return null;
  return cloneAndSanitize(root, documentBaseUrl(document));
}

function extractHtml(document: Document): string {
  const baseUrl = documentBaseUrl(document);

  // Readability mutates the document it receives. Keep a pristine sanitized
  // clone for anchor/boundary analysis and a second clone for parsing.
  const documentClone = document.cloneNode(true) as Document;
  removeTechnicalElements(documentClone);
  const readabilityDocument = documentClone.cloneNode(true) as Document;
  const fullContent = parseWithReadability(readabilityDocument);

  let contentRoot: HTMLElement | null = null;
  let readabilityTitle = '';
  if (fullContent) {
    const boundary = findSemanticBoundaryForContent(
      documentClone,
      fullContent.root,
    );
    const scopedContent = boundary
      ? parseWithReadability(scopedDocument(documentClone, boundary))
      : null;

    // A semantic boundary is a stronger scope than the whole document, but
    // only use it if Readability found a substantial result inside it. This
    // avoids replacing a full-page result with an unrelated tiny <article>.
    const scopedIsSubstantial = Boolean(
      scopedContent &&
        textLength(scopedContent.root) >=
          Math.max(40, textLength(fullContent.root) * 0.5),
    );
    const primaryContent = scopedIsSubstantial && scopedContent
      ? scopedContent
      : fullContent;
    readabilityTitle = primaryContent.title || fullContent.title;
    contentRoot = cloneAndSanitize(primaryContent.root, baseUrl);

    contentRoot =
      findExpandedContent(
        documentClone,
        contentRoot,
        baseUrl,
      ) ?? contentRoot;
  }

  contentRoot ??= fallbackContent(documentClone);
  if (!contentRoot) throw new Error('NO_CONTENT');

  sanitizeContent(contentRoot, baseUrl);
  if (!textLength(contentRoot)) throw new Error('NO_CONTENT');

  ensurePrimaryHeading(
    contentRoot,
    extractPrimaryHeading(documentClone, contentRoot, readabilityTitle),
  );

  const html = contentRoot.innerHTML;
  if (html.length > MAX_SANITIZED_HTML_LENGTH) {
    throw new Error(RESOURCE_LIMIT_ERROR);
  }
  return html;
}

const HIGHLIGHTED_CODE_BLOCK_RE = /highlight-(?:text|source)-([a-z0-9]+)/u;

function safeHighlightedCodeBlockRule(): TurndownService.Rule {
  return {
    filter: (node) => {
      const firstChild = node.firstChild;
      return (
        node.nodeName === 'DIV' &&
        HIGHLIGHTED_CODE_BLOCK_RE.test(node.className) &&
        firstChild?.nodeName === 'PRE'
      );
    },
    replacement: (_content, node, options) => {
      const className = node.className || '';
      const language = HIGHLIGHTED_CODE_BLOCK_RE.exec(className)?.[1] ?? '';
      const code = node.firstChild?.textContent ?? '';
      const fenceChar = options.fence?.startsWith('~') ? '~' : '`';
      const fencePattern = new RegExp(`${fenceChar}{3,}`, 'gu');
      let fenceSize = 3;

      for (const match of code.matchAll(fencePattern)) {
        fenceSize = Math.max(fenceSize, match[0].length + 1);
      }

      const fence = fenceChar.repeat(fenceSize);
      const normalizedCode = code.replace(/\r?\n$/u, '');
      return `\n\n${fence}${language}\n${normalizedCode}\n${fence}\n\n`;
    },
  };
}

function convertToMarkdown(html: string): string {
  if (html.length > MAX_SANITIZED_HTML_LENGTH) {
    throw new Error(RESOURCE_LIMIT_ERROR);
  }

  const container = document.createElement('div');
  container.innerHTML = html;

  const turndown = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
    linkStyle: 'inlined',
  });
  const defaultEscape = turndown.escape.bind(turndown);
  turndown.escape = (value: string): string =>
    defaultEscape(value).replace(/[<>]/gu, (character) =>
      character === '<' ? '&lt;' : '&gt;',
    );
  turndown.use(gfm);
  // turndown-plugin-gfm's highlighted-code rule uses a fixed triple-backtick
  // fence. Override it after registering GFM so page-controlled code cannot
  // close the fence and turn following text into Markdown or raw HTML/SVG.
  turndown.addRule('safeHighlightedCodeBlock', safeHighlightedCodeBlockRule());

  const markdown = turndown.turndown(container).trim();
  if (!markdown) throw new Error('NO_CONTENT');
  if (markdown.length > MAX_MARKDOWN_LENGTH) {
    throw new Error(RESOURCE_LIMIT_ERROR);
  }
  return `${markdown}\n`;
}

function getCurrentSelection(): Selection | null {
  try {
    return globalThis.getSelection?.() ?? null;
  } catch {
    return null;
  }
}

function selectionContainer(document: Document): HTMLElement | null {
  const selection = getCurrentSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }

  const range = selection.getRangeAt(0);
  if (!document.contains(range.commonAncestorContainer)) return null;

  const container = document.createElement('div');
  const fragment = range.cloneContents();
  assertNodeWithinResourceBudget(fragment);
  container.appendChild(fragment);
  return container;
}

export function getSelectionState(): SelectionState {
  assertDocumentWithinResourceBudget(document);
  const container = selectionContainer(document);
  if (!container) return { hasSelection: false, textLength: 0 };

  const textLength = normalizedText(container).length;
  return {
    hasSelection: textLength > 0 || container.querySelector('img, table, pre, ul, ol') !== null,
    textLength,
  };
}

function processSelectionHtml(document: Document): string {
  const container = selectionContainer(document);
  if (!container) throw new Error('NO_SELECTION');

  sanitizeContent(container, documentBaseUrl(document));
  if (
    !textLength(container) &&
    !container.querySelector('img, table, pre, ul, ol, blockquote')
  ) {
    throw new Error('NO_SELECTION');
  }

  return container.innerHTML;
}

function processedPage(
  metadata: ReturnType<typeof extractMetadata>,
  markdown: string,
  mode: ProcessedPage['mode'],
): ProcessedPage {
  return {
    metadata,
    markdown,
    stats: getMarkdownStats(markdown),
    mode,
  };
}

/** Entry point executed once in the active tab's isolated world. */
export function processCurrentPage(): ProcessedPage {
  assertDocumentWithinResourceBudget(document);
  const pageUrl = document.location.href;
  const metadata = extractMetadata(document, pageUrl, documentBaseUrl(document));
  const html = extractHtml(document);
  const markdown = convertToMarkdown(html);
  return {
    ...processedPage(metadata, markdown, 'page'),
  };
}

/** Export only the user's current DOM selection without adding the page H1. */
export function processCurrentSelection(): ProcessedPage {
  assertDocumentWithinResourceBudget(document);
  const pageUrl = document.location.href;
  const metadata = extractMetadata(document, pageUrl, documentBaseUrl(document));
  const markdown = convertToMarkdown(processSelectionHtml(document));
  return processedPage(metadata, markdown, 'selection');
}
