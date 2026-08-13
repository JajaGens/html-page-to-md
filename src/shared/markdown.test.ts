import { describe, expect, it } from 'vitest';
import { getMarkdownStats, markdownPreview } from './markdown';

describe('markdown helpers', () => {
  it('counts Unicode characters and headings without the terminal newline', () => {
    const markdown = '# Заголовок\n\nТекст 😀\n\n```md\n# Не заголовок\n```\n';

    expect(getMarkdownStats(markdown)).toEqual({
      characters: Array.from(markdown.slice(0, -1)).length,
      headings: 1,
    });
  });

  it('returns the first 24 lines and an ellipsis for longer content', () => {
    const markdown = Array.from({ length: 26 }, (_, index) => `line ${index + 1}`).join(
      '\n',
    );

    expect(markdownPreview(markdown)).toBe(
      `${Array.from({ length: 24 }, (_, index) => `line ${index + 1}`).join('\n')}\n…`,
    );
  });

  it('returns the complete short preview', () => {
    expect(markdownPreview('one\ntwo\n')).toBe('one\ntwo');
    expect(markdownPreview('')).toBe('');
  });
});
