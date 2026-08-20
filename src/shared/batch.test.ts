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

  it('keeps report counters consistent and preserves aggregate output errors', () => {
    expect(normalizeBatchReport({
      jobId: 'job-output-error',
      createdAt: 123,
      total: 50,
      succeeded: 50,
      failed: 0,
      items: [
        { tabId: 1, title: 'Done', url: 'https://example.com/1', ok: true },
      ],
      outputError: 'Could not create output',
      outputErrorKey: 'errorDownload',
    })).toMatchObject({
      total: 1,
      succeeded: 1,
      failed: 0,
      outputError: 'Could not create output',
      outputErrorKey: 'errorDownload',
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

  it('normalizes an in-flight aggregate download checkpoint', () => {
    const job = normalizeBatchJobState({
      jobId: 'job-downloading',
      createdAt: 789,
      tabIds: [31],
      nextIndex: 1,
      items: [{ tabId: 31, title: 'Done', url: 'https://example.com/1', ok: true }],
      outputPhase: 'downloading',
      outputFile: 'batch/pages-2026-08-17.zip',
      outputStartedAt: 1_000,
      outputDownloadId: 17,
      settings: {
        filenameTemplate: '{slug}.md',
        subfolder: '',
        batchSubfolder: 'batch',
        batchOutput: 'zip',
      },
    });

    expect(job).toMatchObject({
      outputPhase: 'downloading',
      outputFile: 'batch/pages-2026-08-17.zip',
      outputDownloadId: 17,
      outputStartedAt: 1_000,
    });
  });

  it('derives the resume index from durable results when workers finish out of order', () => {
    const job = normalizeBatchJobState({
      jobId: 'job-out-of-order',
      createdAt: 999,
      tabIds: [41, 42, 43],
      // The dispatcher had already handed out all three indexes, but only the
      // second item was persisted before the worker stopped.
      nextIndex: 3,
      completed: 3,
      items: [
        null,
        { tabId: 42, title: 'Second', url: 'https://example.com/2', ok: true },
        null,
      ],
      settings: { filenameTemplate: '{slug}.md', subfolder: '' },
    });

    expect(job?.nextIndex).toBe(0);
    expect(job?.completed).toBe(1);
    expect(job?.succeeded).toBe(1);
    expect(job?.failed).toBe(0);
  });

  it('normalizes durable item checkpoints and drops stale finalized checkpoints', () => {
    const job = normalizeBatchJobState({
      jobId: 'job-checkpoints',
      createdAt: 999,
      tabIds: [51, 52, 53],
      items: [
        null,
        { tabId: 52, title: 'Done', url: 'https://example.com/done', ok: true },
        null,
      ],
      checkpoints: [
        {
          index: 0,
          tabId: 51,
          filename: 'batch/first.md',
          startedAt: 1_000,
          phase: 'downloading',
          downloadId: 77,
        },
        {
          index: 1,
          tabId: 52,
          filename: 'batch/stale.md',
          startedAt: 1_000,
          phase: 'downloading',
          downloadId: 78,
        },
        {
          index: 2,
          tabId: 53,
          filename: 'batch/third.md',
          startedAt: 1_000,
          phase: 'processing',
        },
      ],
      settings: { filenameTemplate: '{slug}.md', subfolder: '' },
    });

    expect(job?.checkpoints).toEqual([
      {
        index: 0,
        tabId: 51,
        filename: 'batch/first.md',
        startedAt: 1_000,
        phase: 'downloading',
        downloadId: 77,
      },
      null,
      {
        index: 2,
        tabId: 53,
        filename: 'batch/third.md',
        startedAt: 1_000,
        phase: 'processing',
      },
    ]);
  });

  it('ignores malformed checkpoints instead of restoring unsafe work', () => {
    const job = normalizeBatchJobState({
      jobId: 'job-invalid-checkpoint',
      createdAt: 999,
      tabIds: [61],
      items: [null],
      checkpoints: [{
        index: 1,
        tabId: 61,
        filename: '../outside.md',
        startedAt: -1,
        phase: 'downloading',
      }],
      settings: { filenameTemplate: '{slug}.md', subfolder: '' },
    });

    expect(job?.checkpoints).toEqual([null]);
  });
});
