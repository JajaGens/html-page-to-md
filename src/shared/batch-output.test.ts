import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  addBatchContent,
  batchOutputPath,
  buildCombinedMarkdown,
  buildZipEntries,
  createBatchContentStore,
  storeEntries,
} from './batch-output';
import { BATCH_OUTPUT_LIMIT_ERROR, MAX_BATCH_OUTPUT_LENGTH } from './limits';
import type { BatchReportItem } from './types';

const entry = (name: string, content: string) => ({ name, content });

describe('batch output helpers', () => {
  it('combines page files in order with a separator and frontmatter intact', () => {
    const combined = buildCombinedMarkdown([
      entry('a.md', '---\nurl: "https://example.com/a"\n---\n\nAlpha body'),
      entry('b.md', '---\nurl: "https://example.com/b"\n---\n\nBeta body'),
    ]);

    expect(combined).toBe(
      '---\nurl: "https://example.com/a"\n---\n\nAlpha body'
      + '\n\n---\n\n'
      + '---\nurl: "https://example.com/b"\n---\n\nBeta body',
    );
  });

  it('returns an empty combined file for no entries', () => {
    expect(buildCombinedMarkdown([])).toBe('');
  });

  it('enforces the aggregated batch output limit', () => {
    const store = createBatchContentStore();
    addBatchContent(store, 0, entry('a.md', 'a'.repeat(1024)));
    addBatchContent(store, 1, entry('b.md', 'b'.repeat(1024)));
    expect(storeEntries(store).map((item) => item.name)).toEqual(['a.md', 'b.md']);
    expect(store.totalLength).toBe(2048);

    expect(() => addBatchContent(
      store,
      2,
      entry('c.md', 'c'.repeat(MAX_BATCH_OUTPUT_LENGTH)),
    )).toThrow(BATCH_OUTPUT_LIMIT_ERROR);
    expect(store.entries.has(2)).toBe(false);
    expect(store.totalLength).toBe(2048);
  });

  it('deduplicates zip entry names with numeric suffixes', () => {
    const files = buildZipEntries([
      entry('article.md', 'one'),
      entry('article.md', 'two'),
      entry('article.md', 'three'),
      entry('note.txt.md', 'four'),
    ], []);

    expect(files.map((file) => file.name)).toEqual([
      'article.md',
      'article-2.md',
      'article-3.md',
      'note.txt.md',
    ]);
  });

  it('appends a report file for failed pages only', () => {
    const failed: BatchReportItem[] = [{
      tabId: 3,
      title: 'Broken page',
      url: 'https://example.com/broken',
      ok: false,
      error: 'Page unavailable',
      errorKey: 'errorGeneric',
    }];

    const withoutFailures = buildZipEntries([entry('a.md', 'Alpha')], []);
    expect(withoutFailures.map((file) => file.name)).toEqual(['a.md']);

    const withFailures = buildZipEntries([entry('a.md', 'Alpha')], failed);
    expect(withFailures.map((file) => file.name)).toEqual(['a.md', '_report.md']);
    expect(withFailures[1]?.content).toContain('# Batch export report');
    expect(withFailures[1]?.content).toContain('Broken page (https://example.com/broken)');
    expect(withFailures[1]?.content).toContain('Page unavailable');
    expect(withFailures[1]?.content).not.toContain('errorGeneric');
  });

  it('reserves the report name when a page is also named _report.md', () => {
    const files = buildZipEntries([
      entry('_report.md', 'page content'),
      entry('_report-2.md', 'another page'),
    ], [{
      tabId: 3,
      title: 'Broken page',
      url: 'https://example.com/broken',
      ok: false,
      error: 'Page unavailable',
    }]);

    expect(files.map((file) => file.name)).toEqual([
      '_report-2.md',
      '_report-2-2.md',
      '_report.md',
    ]);
    expect(files[0]?.content).toBe('page content');
    expect(files[2]?.content).toContain('# Batch export report');
  });

  it('escapes report metadata and keeps each failure on one Markdown line', () => {
    const files = buildZipEntries([], [{
      tabId: 7,
      title: '**Injected**\n- fake success',
      url: 'https://example.com/a) [fake](javascript:alert(1))',
      ok: false,
      error: '`danger`\n# fake heading',
    }]);
    const report = files[0]?.content ?? '';

    expect(report).toContain('- \\*\\*Injected\\*\\* \\- fake success');
    expect(report).toContain('https://example.com/a\\) \\[fake\\]\\(javascript:alert\\(1\\)\\)');
    expect(report).toContain('\\`danger\\` \\# fake heading');
    expect(report).not.toContain('\n- fake success');
    expect(report).not.toContain('\n# fake heading');
  });

  it('produces a ZIP payload that round-trips with Markdown members', () => {
    const files = buildZipEntries([
      entry('first.md', '# First'),
      entry('second.md', '# Second'),
    ], []);
    const archive = zipSync(
      Object.fromEntries(files.map((file) => [file.name, strToU8(file.content)])),
    );
    const unpacked = unzipSync(archive);

    expect(Object.keys(unpacked).sort()).toEqual(['first.md', 'second.md']);
    expect(strFromU8(unpacked['first.md'] as Uint8Array)).toBe('# First');
    expect(strFromU8(unpacked['second.md'] as Uint8Array)).toBe('# Second');
  });

  it('places batch artifacts inside the batch subfolder', () => {
    const settings = {
      version: 1,
      filenameTemplate: '{slug}.md',
      subfolder: '',
      batchSubfolder: 'batch',
      batchOutput: 'zip',
    } as const;

    expect(batchOutputPath(settings, 'combined', new Date(2026, 7, 13))).toBe(
      'batch/combined-2026-08-13.md',
    );
    expect(batchOutputPath(settings, 'zip', new Date(2026, 7, 13))).toBe(
      'batch/pages-2026-08-13.zip',
    );
    expect(batchOutputPath(
      { ...settings, batchSubfolder: '' },
      'zip',
      new Date(2026, 7, 13),
    )).toBe('pages-2026-08-13.zip');
  });
});
