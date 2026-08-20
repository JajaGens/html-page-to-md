/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

import { browserApi } from './browser-api';

export const DOWNLOAD_WAIT_TIMEOUT_MS = 120_000;

export function relativeDownloadFilename(actual: string | undefined, requested: string): string {
  if (!actual) return requested;
  const normalizedActual = actual.replaceAll('\\', '/');
  const normalizedRequested = requested.replaceAll('\\', '/');
  const slash = normalizedRequested.lastIndexOf('/');
  if (slash < 0) return normalizedActual.split('/').at(-1) || requested;

  const folder = normalizedRequested.slice(0, slash);
  const marker = `/${folder}/`;
  const markerIndex = normalizedActual.lastIndexOf(marker);
  if (markerIndex >= 0) {
    return `${folder}/${normalizedActual.slice(markerIndex + marker.length)}`;
  }
  return normalizedActual.split('/').at(-1) || requested;
}

export async function getDownloadItem(
  downloadId: number,
): Promise<chrome.downloads.DownloadItem | undefined> {
  const items = await browserApi.downloads.search({ id: downloadId });
  return items[0];
}

/**
 * Wait until Chromium has consumed a Blob URL. `downloads.download()` only
 * creates the download item; revoking the URL immediately can truncate large
 * Markdown files. The search closes the race where the item completed before
 * the change listener was attached.
 */
export async function waitForDownloadCompletion(
  downloadId: number,
  timeoutMs = DOWNLOAD_WAIT_TIMEOUT_MS,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      finish(new Error('DOWNLOAD_TIMEOUT'));
    }, timeoutMs);

    const cleanup = (): void => {
      clearTimeout(timeoutId);
      browserApi.downloads.onChanged.removeListener(onChanged);
    };

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };

    const onChanged = (delta: chrome.downloads.DownloadDelta): void => {
      if (delta.id !== downloadId) return;
      if (delta.state?.current === 'complete') finish();
      else if (delta.state?.current === 'interrupted') {
        finish(new Error('DOWNLOAD_INTERRUPTED'));
      }
    };

    browserApi.downloads.onChanged.addListener(onChanged);
    void browserApi.downloads.search({ id: downloadId }).then((items) => {
      const state = items[0]?.state;
      if (state === 'complete') finish();
      else if (state === 'interrupted') finish(new Error('DOWNLOAD_INTERRUPTED'));
    }).catch(() => {
      // The change listener remains the source of truth if search is delayed.
    });
  });
}
