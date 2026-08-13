import type { PageMetadata } from './types';

function escapeYamlString(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n')
    .replaceAll('\t', '\\t')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' ');
}

/** Build the stable, ordered YAML block written before page content. */
export function buildFrontmatter(metadata: PageMetadata): string {
  const lines = [
    '---',
    `url: "${escapeYamlString(metadata.url)}"`,
    `meta_title: "${escapeYamlString(metadata.metaTitle)}"`,
    `meta_description: "${escapeYamlString(metadata.metaDescription)}"`,
    `meta_keywords: "${escapeYamlString(metadata.metaKeywords)}"`,
    `canonical: "${escapeYamlString(metadata.canonical)}"`,
    '---',
    '',
  ];

  return `${lines.join('\n')}\n`;
}
