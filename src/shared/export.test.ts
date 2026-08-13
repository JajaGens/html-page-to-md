import { describe, expect, it } from 'vitest';
import { buildMarkdownFile } from './export';
import {
  MAX_MARKDOWN_FILE_LENGTH,
  RESOURCE_LIMIT_ERROR,
} from './limits';
import type { ProcessedPage } from './types';

const metadata = {
  url: 'https://example.test/article',
  metaTitle: 'Article',
  metaDescription: '',
  metaKeywords: '',
  canonical: 'https://example.test/article',
};

function processed(markdown: string): ProcessedPage {
  return {
    metadata,
    markdown,
    stats: { characters: markdown.length, headings: 0 },
    mode: 'page',
  };
}

describe('buildMarkdownFile resource budget', () => {
  it('rejects a Markdown file larger than the export budget', () => {
    expect(() => buildMarkdownFile(processed('x'.repeat(MAX_MARKDOWN_FILE_LENGTH))))
      .toThrow(RESOURCE_LIMIT_ERROR);
  });

  it('keeps a normal Markdown file exportable', () => {
    expect(buildMarkdownFile(processed('# Article\n\nContent.\n')))
      .toContain('# Article');
  });
});
