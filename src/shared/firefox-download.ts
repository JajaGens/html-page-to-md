/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

import { createMarkdownBlobUrl, createZipBlobUrl } from './blob-output';
import { browserApi } from './browser-api';
import { waitForDownloadCompletion } from './download';
import type {
  DownloadCreatedHandler,
  GeneratedDownloadPayload,
} from './output-download';

/** Firefox event pages can own Blob URLs, so no Chromium offscreen API is needed. */
export async function downloadThroughFirefox(
  payload: GeneratedDownloadPayload,
  filename: string,
  onDownloadCreated?: DownloadCreatedHandler,
): Promise<number> {
  const blobUrl = payload.kind === 'zip'
    ? createZipBlobUrl(payload.files)
    : createMarkdownBlobUrl(payload.content, payload.kind);

  try {
    const downloadId = await browserApi.downloads.download({
      url: blobUrl,
      filename,
      saveAs: false,
      conflictAction: 'uniquify',
    });
    await onDownloadCreated?.(downloadId);
    await waitForDownloadCompletion(downloadId);
    return downloadId;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
