import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_LOADING_ERROR, TAB_LOAD_TIMEOUT_MS, waitForTabReady } from './tab-processing';

function stubTabsGet(statuses: string[]): ReturnType<typeof vi.fn> {
  let call = 0;
  return vi.fn(async () => {
    const status = statuses[Math.min(call, statuses.length - 1)];
    call += 1;
    return { id: 7, status };
  });
}

describe('waitForTabReady', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('returns immediately when the tab is already complete', async () => {
    const get = stubTabsGet(['complete']);
    vi.stubGlobal('chrome', { tabs: { get } });

    await expect(waitForTabReady(7)).resolves.toMatchObject({ id: 7, status: 'complete' });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('polls a loading tab until it completes', async () => {
    const get = stubTabsGet(['loading', 'loading', 'complete']);
    vi.stubGlobal('chrome', { tabs: { get } });

    const pending = waitForTabReady(7);
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(300);
    await expect(pending).resolves.toMatchObject({ status: 'complete' });
    expect(get).toHaveBeenCalledTimes(3);
  });

  it('throws the page loading error once the timeout expires', async () => {
    const get = stubTabsGet(['loading']);
    vi.stubGlobal('chrome', { tabs: { get } });

    const pending = waitForTabReady(7, 900);
    const assertion = expect(pending).rejects.toThrow(PAGE_LOADING_ERROR);
    await vi.advanceTimersByTimeAsync(1200);
    await assertion;
  });

  it('honors the default timeout constant', () => {
    expect(TAB_LOAD_TIMEOUT_MS).toBe(15_000);
  });

  it('propagates a closed tab error from chrome.tabs.get', async () => {
    const get = vi.fn(async () => {
      throw new Error('No tab with id: 7.');
    });
    vi.stubGlobal('chrome', { tabs: { get } });

    await expect(waitForTabReady(7)).rejects.toThrow('No tab with id: 7.');
  });
});
