/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { buildFrontmatter } from './frontmatter';
import { downloadPath } from './settings';
import type { ExportSettings, PageMetadata, ProcessedPage } from './types';

export function buildMarkdownFile(processed: ProcessedPage): string {
  return `${buildFrontmatter(processed.metadata)}${processed.markdown}`;
}

export function outputPath(
  metadata: PageMetadata,
  settings: ExportSettings,
  date = new Date(),
): string {
  return downloadPath(metadata, settings, date);
}
