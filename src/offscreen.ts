/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { strToU8, zipSync } from 'fflate';
import type {
  OffscreenCreateBlobResponse,
  OffscreenReadyResponse,
} from './shared/messages';
import { initializeI18n, localizeDocument } from './shared/i18n';
import {
  RESOURCE_LIMIT_ERROR,
  assertBatchOutputWithinLimit,
  assertMarkdownFileWithinLimit,
} from './shared/limits';

void initializeI18n().then(() => localizeDocument());

interface PendingZipFile {
  name: string;
  content: string;
}

/** Zip member names come from the extension itself; reject anything unexpected. */
function normalizeZipFiles(value: unknown): PendingZipFile[] | null {
  if (!Array.isArray(value) || value.length > 500) return null;
  const files: PendingZipFile[] = [];
  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object') return null;
    const { name, content } = candidate as { name?: unknown; content?: unknown };
    if (
      typeof name !== 'string' ||
      !name ||
      typeof content !== 'string' ||
      name.startsWith('.') ||
      name.includes('/') ||
      name.includes('\\') ||
      name.includes('..')
    ) {
      return null;
    }
    files.push({ name, content });
  }
  return files;
}

function createBlobUrl(content: string, kind: unknown): string {
  if (kind === 'combined') {
    assertBatchOutputWithinLimit(content.length);
  } else {
    assertMarkdownFileWithinLimit(content);
  }
  return URL.createObjectURL(
    new Blob([content], {
      type: 'text/markdown;charset=utf-8',
    }),
  );
}

function createZipBlobUrl(files: PendingZipFile[]): string {
  let totalLength = 0;
  const archive: Record<string, Uint8Array> = {};
  for (const file of files) {
    totalLength += file.content.length;
    archive[file.name] = strToU8(file.content);
  }
  assertBatchOutputWithinLimit(totalLength);
  // zipSync runs on the offscreen document's main thread; batches are bounded
  // by MAX_BATCH_OUTPUT_LENGTH, so the pause stays short and invisible.
  const archiveBytes = zipSync(archive, { level: 6 });
  return URL.createObjectURL(
    new Blob([archiveBytes as BlobPart], { type: 'application/zip' }),
  );
}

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

  respondWithBlob(() => createBlobUrl(request.content as string, request.kind));
  return false;
});
