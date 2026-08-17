import { describe, expect, it } from 'vitest';
import {
  BATCH_MAX_TABS,
  normalizeBatchJobState,
  normalizeBatchReport,
  normalizeBatchTabIds,
} from './batch';

describe('batch export helpers', () => {
  it('deduplicates, rejects invalid ids and caps the selection', () => {
    expect(normalizeBatchTabIds([4, 4, -1, 2.5, Number.NaN, '8', 7])).toEqual([4, 7]);

    const ids = normalizeBatchTabIds(Array.from({ length: BATCH_MAX_TABS + 5 }, (_, i) => i));
    expect(ids).toHaveLength(BATCH_MAX_TABS);
    expect(ids.at(-1)).toBe(BATCH_MAX_TABS - 1);
  });

  it('returns an empty selection for malformed input', () => {
    expect(normalizeBatchTabIds(null)).toEqual([]);
    expect(normalizeBatchTabIds({ tabIds: [1, 2] })).toEqual([]);
  });

  it('normalizes a stored report and bounds its dynamic fields', () => {
    const report = normalizeBatchReport({
      jobId: 'job-1',
      createdAt: 123,
      total: 2,
      succeeded: 999,
      failed: 999,
      items: [
        {
          tabId: 11,
          title: '<title>',
          url: 'https://example.com/a',
          ok: true,
          filename: 'a.md',
        },
        {
          tabId: 12,
          title: 'Broken',
          url: 'https://example.com/b',
          ok: false,
          error: 'Page unavailable',
          errorKey: 'errorGeneric',
        },
        { tabId: 'invalid', ok: true },
      ],
    });

    expect(report).toEqual({
      jobId: 'job-1',
      createdAt: 123,
      total: 2,
      succeeded: 1,
      failed: 1,
      items: [
        {
          tabId: 11,
          title: '<title>',
          url: 'https://example.com/a',
          ok: true,
          filename: 'a.md',
        },
        {
          tabId: 12,
          title: 'Broken',
          url: 'https://example.com/b',
          ok: false,
          error: 'Page unavailable',
          errorKey: 'errorGeneric',
        },
      ],
    });
  });

  it('rejects a stored value without report items', () => {
    expect(normalizeBatchReport({ jobId: 'missing-items' })).toBeNull();
  });

  it('normalizes a resumable job and migrates its settings', () => {
    const job = normalizeBatchJobState({
      jobId: 'job-2',
      createdAt: 456,
      tabIds: [21, 22, 22, -1],
      nextIndex: 1,
      completed: 1,
      items: [
        { tabId: 21, title: 'Done', url: 'https://example.com/done', ok: true },
        null,
      ],
      settings: { filenameTemplate: '{slug}.md', subfolder: '' },
    });

    expect(job).toMatchObject({
      jobId: 'job-2',
      createdAt: 456,
      tabIds: [21, 22],
      nextIndex: 1,
      completed: 1,
      succeeded: 1,
      failed: 0,
      settings: {
        version: 1,
        filenameTemplate: '{slug}.md',
        subfolder: '',
        batchSubfolder: 'batch',
      },
    });
    expect(job?.items).toHaveLength(2);
  });

  it('preserves aggregate output recovery phase and artifact name', () => {
    const job = normalizeBatchJobState({
      jobId: 'job-output',
      createdAt: 789,
      tabIds: [31, 32],
      nextIndex: 2,
      completed: 2,
      items: [
        { tabId: 31, title: 'First', url: 'https://example.com/1', ok: true },
        { tabId: 32, title: 'Second', url: 'https://example.com/2', ok: true },
      ],
      outputPhase: 'complete',
      outputFile: 'batch/combined-2026-08-17.md',
      settings: {
        filenameTemplate: '{slug}.md',
        subfolder: '',
        batchSubfolder: 'batch',
        batchOutput: 'combined',
      },
    });

    expect(job?.outputPhase).toBe('complete');
    expect(job?.outputFile).toBe('batch/combined-2026-08-17.md');
  });
});
