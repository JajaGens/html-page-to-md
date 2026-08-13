import type { PageMetadata } from './types';

function firstMetaContent(
  document: Document,
  selector: string,
): string {
  const element = document.querySelector<HTMLMetaElement>(selector);
  return element?.getAttribute('content')?.trim() ?? '';
}

function canonicalUrl(document: Document, pageUrl: string): string {
  const link = Array.from(
    document.querySelectorAll<HTMLLinkElement>('link[rel]'),
  ).find(
    (candidate) =>
      candidate.relList.contains('canonical') ||
      candidate
        .getAttribute('rel')
        ?.split(/\s+/u)
        .some((token: string) => token.toLowerCase() === 'canonical'),
  );

  const href = link?.getAttribute('href');
  if (!href) return '';

  try {
    const value = new URL(href, pageUrl);
    return value.protocol === 'http:' || value.protocol === 'https:'
      ? value.href
      : '';
  } catch {
    return '';
  }
}

/** Extract the five metadata fields required by the Markdown frontmatter. */
export function extractMetadata(
  document: Document,
  pageUrl = document.location?.href ?? '',
  baseUrl = pageUrl,
): PageMetadata {
  const metaTitle =
    firstMetaContent(document, 'meta[name="title" i]') ||
    document.title.trim();

  const metaDescription =
    firstMetaContent(document, 'meta[name="description" i]') ||
    firstMetaContent(document, 'meta[property="og:description" i]');

  // Keywords are intentionally kept as one string. Consumers can decide how
  // to parse the value, while the exported page remains faithful to the DOM.
  const metaKeywords =
    document
      .querySelector<HTMLMetaElement>('meta[name="keywords" i]')
      ?.getAttribute('content') ?? '';

  return {
    url: pageUrl,
    metaTitle,
    metaDescription,
    metaKeywords,
    canonical: canonicalUrl(document, baseUrl),
  };
}
