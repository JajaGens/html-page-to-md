/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

import type {
  OffscreenCreateBlobMessage,
  OffscreenCreateBlobResponse,
  OffscreenCreateZipBlobMessage,
  OffscreenReadyMessage,
  OffscreenReadyResponse,
  OffscreenRevokeBlobMessage,
} from './messages';
import type {
  DownloadCreatedHandler,
  GeneratedDownloadPayload,
} from './output-download';
import { waitForDownloadCompletion } from './download';

const OFFSCREEN_URL = 'offscreen.html';
const OFFSCREEN_READY_ATTEMPTS = 24;
const OFFSCREEN_READY_DELAY_MS = 25;

async function ensureOffscreenDocument(): Promise<void> {
  if (!(await chrome.offscreen.hasDocument())) {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.BLOBS],
      justification: 'Create a Blob URL for downloading generated Markdown.',
    });
  }

  for (let attempt = 0; attempt < OFFSCREEN_READY_ATTEMPTS; attempt += 1) {
    try {
      const response = await chrome.runtime.sendMessage<
        OffscreenReadyMessage,
        OffscreenReadyResponse
      >({ type: 'offscreen-ready' });
      if (response?.ok) return;
    } catch {
      // The offscreen page may exist while its script is still loading.
    }
    await new Promise<void>((resolve) => setTimeout(resolve, OFFSCREEN_READY_DELAY_MS));
  }

  throw new Error('OFFSCREEN_NOT_READY');
}

async function closeOffscreenDocument(): Promise<void> {
  try {
    if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
  } catch {
    // Cleanup must not replace the original download or handshake error.
  }
}

/** Download through the one-shot Chromium offscreen document. */
export async function downloadThroughOffscreen(
  payload: GeneratedDownloadPayload,
  filename: string,
  onDownloadCreated?: DownloadCreatedHandler,
): Promise<number> {
  let blobUrl = '';
  try {
    await ensureOffscreenDocument();
    const response = payload.kind === 'zip'
      ? await chrome.runtime.sendMessage<
          OffscreenCreateZipBlobMessage,
          OffscreenCreateBlobResponse
        >({ type: 'create-zip-blob', files: payload.files })
      : await chrome.runtime.sendMessage<
          OffscreenCreateBlobMessage,
          OffscreenCreateBlobResponse
        >({
          type: 'create-markdown-blob',
          content: payload.content,
          kind: payload.kind,
        });
    if (!response?.ok) throw new Error(response?.error || 'DOWNLOAD_CREATION_ERROR');
    if (!response.blobUrl) throw new Error('BLOB_URL_ERROR');
    blobUrl = response.blobUrl;

    const downloadId = await chrome.downloads.download({
      url: blobUrl,
      filename,
      saveAs: false,
      conflictAction: 'uniquify',
    });
    await onDownloadCreated?.(downloadId);
    await waitForDownloadCompletion(downloadId);
    return downloadId;
  } finally {
    if (blobUrl) {
      await chrome.runtime.sendMessage<OffscreenRevokeBlobMessage>({
        type: 'revoke-markdown-blob',
        blobUrl,
      }).catch(() => undefined);
    }
    // This finally also covers a failed readiness handshake after the
    // document was created.
    await closeOffscreenDocument();
  }
}
