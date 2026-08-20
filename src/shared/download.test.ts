import { beforeEach, describe, expect, it, vi } from 'vitest';
import { relativeDownloadFilename, waitForDownloadCompletion } from './download';

describe('download lifecycle helper', () => {
  let changedListener: ((delta: chrome.downloads.DownloadDelta) => void) | undefined;
  const removeListener = vi.fn();
  const search = vi.fn();

  beforeEach(() => {
    changedListener = undefined;
    removeListener.mockReset();
    search.mockReset().mockResolvedValue([{ id: 7, state: 'in_progress' }]);
    vi.stubGlobal('chrome', {
      downloads: {
        onChanged: {
          addListener: vi.fn((listener) => {
            changedListener = listener;
          }),
          removeListener,
        },
        search,
      },
    });
  });

  it('returns the Downloads-relative name after conflict uniquification', () => {
    expect(relativeDownloadFilename(
      '/Users/test/Downloads/articles/report (1).md',
      'articles/report.md',
    )).toBe('articles/report (1).md');
    expect(relativeDownloadFilename(
      'C:\\Users\\test\\Downloads\\report (2).md',
      'report.md',
    )).toBe('report (2).md');
    expect(relativeDownloadFilename(undefined, 'report.md')).toBe('report.md');
  });

  it('resolves on completion and removes the listener', async () => {
    const promise = waitForDownloadCompletion(7);
    changedListener?.({ id: 7, state: { current: 'complete' } });

    await expect(promise).resolves.toBeUndefined();
    expect(removeListener).toHaveBeenCalledTimes(1);
  });

  it('rejects interrupted downloads and still removes the listener', async () => {
    const promise = waitForDownloadCompletion(7);
    changedListener?.({ id: 7, state: { current: 'interrupted' } });

    await expect(promise).rejects.toThrow('DOWNLOAD_INTERRUPTED');
    expect(removeListener).toHaveBeenCalledTimes(1);
  });

  it('handles completion observed by the initial search before an event', async () => {
    search.mockResolvedValueOnce([{ id: 7, state: 'complete' }]);

    await expect(waitForDownloadCompletion(7)).resolves.toBeUndefined();
    expect(removeListener).toHaveBeenCalledTimes(1);
  });
});
