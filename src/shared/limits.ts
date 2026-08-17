/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

// These budgets bound page-controlled work before cloning/conversion and keep
// generated files small enough for the popup, service worker, and offscreen
// download paths to handle predictably.
export const MAX_DOCUMENT_NODES = 100_000;
export const MAX_DOCUMENT_TEXT_LENGTH = 4 * 1024 * 1024;
export const MAX_DOCUMENT_MARKUP_LENGTH = 8 * 1024 * 1024;
export const MAX_SANITIZED_HTML_LENGTH = 6 * 1024 * 1024;
export const MAX_MARKDOWN_LENGTH = 4 * 1024 * 1024;
export const MAX_MARKDOWN_FILE_LENGTH = 4 * 1024 * 1024;
export const MAX_BATCH_OUTPUT_LENGTH = 32 * 1024 * 1024;

export const RESOURCE_LIMIT_ERROR = 'RESOURCE_LIMIT';
export const BATCH_OUTPUT_LIMIT_ERROR = 'BATCH_OUTPUT_LIMIT';

export function assertMarkdownBodyWithinLimit(markdown: string): void {
  if (markdown.length > MAX_MARKDOWN_LENGTH) {
    throw new Error(RESOURCE_LIMIT_ERROR);
  }
}

export function assertMarkdownFileWithinLimit(content: string): void {
  if (content.length > MAX_MARKDOWN_FILE_LENGTH) {
    throw new Error(RESOURCE_LIMIT_ERROR);
  }
}

/**
 * Bounds aggregated batch output (combined markdown or zip input) so the
 * payload stays safe for extension messaging and offscreen blob creation.
 */
export function assertBatchOutputWithinLimit(totalLength: number): void {
  if (totalLength > MAX_BATCH_OUTPUT_LENGTH) {
    throw new Error(BATCH_OUTPUT_LIMIT_ERROR);
  }
}
