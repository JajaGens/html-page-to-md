/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { buildFrontmatter } from './frontmatter';
import {
  assertMarkdownBodyWithinLimit,
  assertMarkdownFileWithinLimit,
} from './limits';
import { downloadPath } from './settings';
import type { ExportSettings, PageMetadata, ProcessedPage } from './types';

export function buildMarkdownFile(processed: ProcessedPage): string {
  assertMarkdownBodyWithinLimit(processed.markdown);
  const content = `${buildFrontmatter(processed.metadata)}${processed.markdown}`;
  assertMarkdownFileWithinLimit(content);
  return content;
}

export function outputPath(
  metadata: PageMetadata,
  settings: ExportSettings,
  date = new Date(),
): string {
  return downloadPath(metadata, settings, date);
}
