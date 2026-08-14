/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import type {
  OffscreenCreateBlobResponse,
  OffscreenReadyResponse,
} from './shared/messages';
import { assertMarkdownFileWithinLimit } from './shared/limits';

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const request = message as {
    type?: unknown;
    content?: unknown;
    blobUrl?: unknown;
  };

  if (request.type === 'offscreen-ready') {
    sendResponse({ ok: true } satisfies OffscreenReadyResponse);
    return false;
  }

  if (request.type === 'revoke-markdown-blob') {
    if (typeof request.blobUrl === 'string') URL.revokeObjectURL(request.blobUrl);
    return false;
  }

  if (request.type !== 'create-markdown-blob' || typeof request.content !== 'string') {
    return false;
  }

  void (async (): Promise<void> => {
    let blobUrl = '';
    let handedOff = false;
    try {
      assertMarkdownFileWithinLimit(request.content as string);
      blobUrl = URL.createObjectURL(
        new Blob([request.content as string], {
          type: 'text/markdown;charset=utf-8',
        }),
      );
      sendResponse({ ok: true, blobUrl } satisfies OffscreenCreateBlobResponse);
      handedOff = true;
    } catch (error) {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      } satisfies OffscreenCreateBlobResponse);
    } finally {
      if (blobUrl && !handedOff) URL.revokeObjectURL(blobUrl);
    }
  })();

  return true;
});
