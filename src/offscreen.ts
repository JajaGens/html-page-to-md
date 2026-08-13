/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import type {
  OffscreenDownloadMessage,
  OffscreenDownloadResponse,
} from './shared/messages';
import { assertMarkdownFileWithinLimit } from './shared/limits';

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const request = message as Partial<OffscreenDownloadMessage>;
  if (request.type !== 'download-markdown' || typeof request.content !== 'string') {
    return false;
  }

  void (async (): Promise<void> => {
    let blobUrl = '';
    try {
      assertMarkdownFileWithinLimit(request.content as string);
      blobUrl = URL.createObjectURL(
        new Blob([request.content as string], {
          type: 'text/markdown;charset=utf-8',
        }),
      );
      const downloadId = await chrome.downloads.download({
        url: blobUrl,
        filename: typeof request.filename === 'string' ? request.filename : 'untitled.md',
        saveAs: false,
        conflictAction: 'uniquify',
      });
      sendResponse({ ok: true, downloadId } satisfies OffscreenDownloadResponse);
    } catch (error) {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      } satisfies OffscreenDownloadResponse);
    } finally {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    }
  })();

  return true;
});
