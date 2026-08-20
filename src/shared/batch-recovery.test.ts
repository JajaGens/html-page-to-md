import { describe, expect, it } from 'vitest';
import { isExactDownloadPath, selectDownloadCandidate } from './batch-recovery';
import type { BatchItemCheckpoint } from './types';

const checkpoint: BatchItemCheckpoint = {
  index: 0,
  tabId: 10,
  filename: 'articles/report.md',
  startedAt: Date.parse('2026-08-19T10:00:00.000Z'),
  phase: 'downloading',
};

const download = (id: number, filename: string, startTime = '2026-08-19T10:00:01.000Z') => ({
  id,
  filename,
  startTime,
  state: 'complete',
} as chrome.downloads.DownloadItem);

describe('batch download recovery', () => {
  it('matches conflictAction=uniquify without accepting another folder', () => {
    expect(isExactDownloadPath(
      '/Users/test/Downloads/articles/report (1).md',
      'articles/report.md',
    )).toBe(true);
    expect(isExactDownloadPath(
      '/Users/test/Downloads/other/report (1).md',
      'articles/report.md',
    )).toBe(false);
  });

  it('recovers by download path and start time when no id was persisted', () => {
    expect(selectDownloadCandidate([
      download(7, '/Users/test/Downloads/articles/report (1).md'),
    ], checkpoint, checkpoint.startedAt)).toMatchObject({
      status: 'found',
      item: { id: 7 },
    });
    expect(selectDownloadCandidate([
      download(7, '/Users/test/Downloads/articles/report.md', '2026-08-18T10:00:01.000Z'),
    ], checkpoint, checkpoint.startedAt)).toEqual({ status: 'none' });
  });

  it('refuses ambiguous candidates instead of silently downloading again', () => {
    expect(selectDownloadCandidate([
      download(7, '/Users/test/Downloads/articles/report.md'),
      download(8, '/Users/test/Downloads/articles/report (1).md'),
    ], checkpoint, checkpoint.startedAt)).toEqual({ status: 'ambiguous' });
  });
});
