import { describe, expect, it } from 'vitest';
import { extractMetadata } from './metadata';

describe('extractMetadata', () => {
  it('extracts the five frontmatter fields and resolves canonical URLs', () => {
    document.head.innerHTML = `
      <title>Document title</title>
      <meta name="title" content="Meta title">
      <meta name="description" content="Description">
      <meta name="keywords" content="one, two, three">
      <link rel="canonical" href="/articles/page">
    `;

    expect(extractMetadata(document, 'https://example.test/articles/page?ref=1'))
      .toEqual({
        url: 'https://example.test/articles/page?ref=1',
        metaTitle: 'Meta title',
        metaDescription: 'Description',
        metaKeywords: 'one, two, three',
        canonical: 'https://example.test/articles/page',
      });
  });

  it('uses title and Open Graph description fallbacks', () => {
    document.head.innerHTML = `
      <title>Fallback title</title>
      <meta property="og:description" content="Open Graph description">
    `;

    expect(extractMetadata(document, 'https://example.test/')).toMatchObject({
      metaTitle: 'Fallback title',
      metaDescription: 'Open Graph description',
      metaKeywords: '',
      canonical: '',
    });
  });

  it('keeps missing fields as empty strings and rejects unsafe canonical URLs', () => {
    document.head.innerHTML = `
      <link rel="canonical" href="javascript:alert(1)">
    `;

    expect(extractMetadata(document, 'https://example.test/')).toEqual({
      url: 'https://example.test/',
      metaTitle: '',
      metaDescription: '',
      metaKeywords: '',
      canonical: '',
    });
  });

  it('resolves canonical URLs against the document base URI when provided', () => {
    document.head.innerHTML = `
      <base href="https://cdn.example.test/articles/">
      <link rel="canonical" href="shakshuka">
    `;

    expect(
      extractMetadata(
        document,
        'https://example.test/recipes/shakshuka?ref=home',
        document.baseURI,
      ).canonical,
    ).toBe('https://cdn.example.test/articles/shakshuka');
  });
});
