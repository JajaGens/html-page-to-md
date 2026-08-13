import { describe, expect, it } from 'vitest';
import { buildFrontmatter } from './frontmatter';

describe('buildFrontmatter', () => {
  it('writes fields in the required order and safely escapes YAML strings', () => {
    const output = buildFrontmatter({
      url: 'https://example.test/page?x=1',
      metaTitle: 'Title: "quoted"',
      metaDescription: 'Line one\nLine two',
      metaKeywords: 'alpha, beta',
      canonical: 'https://example.test/page',
    });

    expect(output).toBe(
      '---\n' +
        'url: "https://example.test/page?x=1"\n' +
        'meta_title: "Title: \\\"quoted\\\""\n' +
        'meta_description: "Line one\\nLine two"\n' +
        'meta_keywords: "alpha, beta"\n' +
        'canonical: "https://example.test/page"\n' +
        '---\n\n',
    );
  });
});
