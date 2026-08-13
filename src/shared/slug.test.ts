import { describe, expect, it } from 'vitest';
import { filenameForUrl, slugifyUrl } from './slug';

describe('slugifyUrl', () => {
  it('uses the final URL path segment and ignores query/hash', () => {
    expect(
      slugifyUrl('https://example.com/articles/How%20to_Write.html?ref=home#part'),
    ).toBe('how-to-write');
  });

  it('uses a directory for index pages and the hostname for the root', () => {
    expect(slugifyUrl('https://example.com/docs/index.html')).toBe('docs');
    expect(slugifyUrl('https://www.Example.com/')).toBe('example.com');
  });

  it('supports Unicode and protects reserved Windows names', () => {
    expect(slugifyUrl('https://example.com/Новости о CSS/')).toBe(
      'новости-о-css',
    );
    expect(slugifyUrl('https://example.com/CON.html')).toBe('page-con');
    expect(slugifyUrl('https://con/')).toBe('page-con');
  });

  it('returns a Markdown filename', () => {
    expect(filenameForUrl('https://example.com/article')).toBe('article.md');
  });
});
