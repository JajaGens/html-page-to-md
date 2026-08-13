const EXTENSION_RE = /\.(?:html?|php|aspx?|jsp)$/iu;
const RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  ...Array.from({ length: 9 }, (_, index) => `COM${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `LPT${index + 1}`),
]);

export function protectReservedName(value: string): string {
  const baseName = value.split('.')[0] ?? value;
  return RESERVED_NAMES.has(baseName.toLocaleUpperCase())
    ? `page-${value}`
    : value;
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function cleanSlug(value: string): string {
  const slug = decodeSegment(value)
    .replace(EXTENSION_RE, '')
    .replace(/[._]+/gu, '-')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-|-$/gu, '')
    .toLocaleLowerCase();

  if (!slug) return '';
  return protectReservedName(slug.slice(0, 120).replace(/-$/u, ''));
}

/** Return a filesystem-safe base name derived from the page URL. */
export function slugifyUrl(pageUrl: string): string {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return 'untitled';
  }

  const pathSegments = url.pathname
    .split('/')
    .filter(Boolean);
  const lastSegment = pathSegments.at(-1) ?? '';
  const decodedLastSegment = decodeSegment(lastSegment);
  const isIndex = /^index(?:\.(?:html?|php|aspx?|jsp))?$/iu.test(
    decodedLastSegment,
  );

  if (lastSegment && !isIndex) {
    const slug = cleanSlug(lastSegment);
    if (slug) return slug;
  }

  if (pathSegments.length > 1) {
    const directorySlug = cleanSlug(pathSegments.at(-2) ?? '');
    if (directorySlug) return directorySlug;
  }

  const hostname = url.hostname.replace(/^www\./iu, '').toLocaleLowerCase();
  const safeHostname = hostname
    .replace(/[^\p{L}\p{N}.-]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-|-$/gu, '')
    .slice(0, 120)
    .replace(/-$/u, '');
  return protectReservedName(safeHostname) || 'untitled';
}

export function filenameForUrl(pageUrl: string): string {
  return `${slugifyUrl(pageUrl)}.md`;
}
