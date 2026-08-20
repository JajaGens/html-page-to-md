/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { assertBatchOutputWithinLimit } from './limits';
import { dateToken, validateSubfolder } from './settings';
import type { BatchOutputMode, BatchReportItem, ExportSettings } from './types';

export interface BatchOutputEntry {
  /** Bare filename (no folder) used inside zip archives. */
  name: string;
  /** Full markdown file content including frontmatter. */
  content: string;
}

export interface ZipEntry {
  name: string;
  content: string;
}

export interface BatchContentStore {
  entries: Map<number, BatchOutputEntry>;
  totalLength: number;
}

const PAGE_SEPARATOR = '\n\n---\n\n';

export function createBatchContentStore(): BatchContentStore {
  return { entries: new Map(), totalLength: 0 };
}

/** Track aggregated page content in service worker memory only. */
export function addBatchContent(
  store: BatchContentStore,
  index: number,
  entry: BatchOutputEntry,
): void {
  assertBatchOutputWithinLimit(store.totalLength + entry.content.length);
  store.entries.set(index, entry);
  store.totalLength += entry.content.length;
}

export function storeEntries(store: BatchContentStore): BatchOutputEntry[] {
  return [...store.entries.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, entry]) => entry);
}

/**
 * Concatenate per-page markdown files (frontmatter included) in tab order.
 * Each page keeps its own frontmatter; pages are separated by a thematic
 * break so page boundaries stay visible both to humans and to models.
 */
export function buildCombinedMarkdown(entries: BatchOutputEntry[]): string {
  const combined = entries.map((entry) => entry.content).join(PAGE_SEPARATOR);
  assertBatchOutputWithinLimit(combined.length);
  return combined;
}

function uniquifyName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  let counter = 2;
  let candidate = `${base}-${counter}${extension}`;
  while (taken.has(candidate)) {
    counter += 1;
    candidate = `${base}-${counter}${extension}`;
  }
  return candidate;
}

/** Keep page data as plain text when the report is opened by a Markdown viewer. */
function escapeReportValue(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/[\\`*_\[\]{}()#+!|<>~-]/gu, '\\$&')
    .trim();
}

function buildReportFile(failedItems: BatchReportItem[]): string {
  const lines = failedItems.map((item) => {
    const label = item.title || item.url || `Tab ${item.tabId}`;
    // `errorKey` is for popup localization; the Markdown report must remain
    // readable when opened outside the extension.
    const reason = item.error || item.errorKey || 'unknown error';
    const safeLabel = escapeReportValue(label);
    const safeUrl = item.url ? ` (${escapeReportValue(item.url)})` : '';
    return `- ${safeLabel}${safeUrl} — ${escapeReportValue(reason)}`;
  });
  return `# Batch export report\n\n${lines.join('\n')}\n`;
}

/** Build the zip member list: one .md per page plus a report for failures. */
export function buildZipEntries(
  entries: BatchOutputEntry[],
  failedItems: BatchReportItem[],
): ZipEntry[] {
  // Keep the report's canonical name when it is present. A page can legally
  // be named `_report.md`, so reserve the name before uniquifying page files.
  const taken = new Set<string>(failedItems.length ? ['_report.md'] : []);
  const files: ZipEntry[] = entries.map((entry) => {
    const name = uniquifyName(entry.name, taken);
    taken.add(name);
    return { name, content: entry.content };
  });
  if (failedItems.length) {
    files.push({ name: '_report.md', content: buildReportFile(failedItems) });
  }
  return files;
}

/** Download path for the single combined/zip batch artifact. */
export function batchOutputPath(
  settings: ExportSettings,
  mode: Extract<BatchOutputMode, 'combined' | 'zip'>,
  date = new Date(),
): string {
  const folder = validateSubfolder(settings.batchSubfolder).value ?? '';
  const name = mode === 'combined'
    ? `combined-${dateToken(date)}.md`
    : `pages-${dateToken(date)}.zip`;
  return folder ? `${folder}/${name}` : name;
}
