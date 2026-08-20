/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import type {
  OffscreenCreateBlobResponse,
  OffscreenReadyResponse,
} from './shared/messages';
import { initializeI18n, localizeDocument } from './shared/i18n';
import { RESOURCE_LIMIT_ERROR } from './shared/limits';
import {
  createMarkdownBlobUrl,
  createZipBlobUrl,
  normalizeZipFiles,
} from './shared/blob-output';

void initializeI18n().then(() => localizeDocument());

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const request = message as {
    type?: unknown;
    content?: unknown;
    kind?: unknown;
    blobUrl?: unknown;
    files?: unknown;
  };

  if (request.type === 'offscreen-ready') {
    sendResponse({ ok: true } satisfies OffscreenReadyResponse);
    return false;
  }

  if (request.type === 'revoke-markdown-blob') {
    if (typeof request.blobUrl === 'string') URL.revokeObjectURL(request.blobUrl);
    return false;
  }

  const respondWithBlob = (create: () => string): void => {
    let blobUrl = '';
    let handedOff = false;
    try {
      blobUrl = create();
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
  };

  if (request.type === 'create-zip-blob') {
    const files = normalizeZipFiles(request.files);
    if (!files) {
      sendResponse({ ok: false, error: RESOURCE_LIMIT_ERROR });
      return false;
    }
    respondWithBlob(() => createZipBlobUrl(files));
    return false;
  }

  if (request.type !== 'create-markdown-blob' || typeof request.content !== 'string') {
    return false;
  }

  respondWithBlob(() => createMarkdownBlobUrl(request.content as string, request.kind));
  return false;
});
