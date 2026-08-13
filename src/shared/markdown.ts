import type { MarkdownStats } from './types';

const MAX_PREVIEW_LINES = 24;
const ATX_HEADING_RE = /^ {0,3}#{1,6}\s+\S.*$/u;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/u;

/** Return the body without the terminal line break used by exported Markdown. */
export function markdownBody(markdown: string): string {
  return markdown.replace(/\n+$/u, '');
}

/** Count Unicode code points and ATX headings outside fenced code blocks. */
export function getMarkdownStats(markdown: string): MarkdownStats {
  const body = markdownBody(markdown);
  const lines = body ? body.split('\n') : [];
  let headings = 0;
  let fence: string | null = null;

  for (const line of lines) {
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1]?.[0];
      if (!fence) fence = marker ?? null;
      else if (marker === fence && fenceMatch[1]?.length >= 3) fence = null;
      continue;
    }

    if (!fence && ATX_HEADING_RE.test(line)) headings += 1;
  }

  return {
    characters: Array.from(body).length,
    headings,
  };
}

/** Build a safe plain-text preview of the first exported Markdown lines. */
export function markdownPreview(
  markdown: string,
  maxLines = MAX_PREVIEW_LINES,
): string {
  const body = markdownBody(markdown);
  if (!body) return '';

  const lines = body.split('\n');
  const truncated = lines.length > maxLines;
  const preview = lines.slice(0, maxLines).join('\n');
  return truncated ? `${preview}\n…` : preview;
}

export { MAX_PREVIEW_LINES };
