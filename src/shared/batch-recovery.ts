/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

import type { BatchItemCheckpoint } from './types';

export type DownloadLookup =
  | { status: 'none' }
  | { status: 'ambiguous' }
  | { status: 'found'; item: chrome.downloads.DownloadItem };

function normalizeDownloadPath(value: string): string {
  return value.replaceAll('\\', '/');
}

export function downloadStartedAt(item: chrome.downloads.DownloadItem): number | null {
  if (typeof item.startTime !== 'string') return null;
  const timestamp = Date.parse(item.startTime);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function isExactDownloadPath(actual: string | undefined, expected: string): boolean {
  if (!actual) return false;
  const normalizedActual = normalizeDownloadPath(actual);
  const normalizedExpected = normalizeDownloadPath(expected);
  if (normalizedActual === normalizedExpected
    || normalizedActual.endsWith(`/${normalizedExpected}`)) return true;

  // Chrome may apply conflictAction=uniquify before the worker persists the
  // download id. Accept only the standard numeric suffix in the same folder.
  const expectedSlash = normalizedExpected.lastIndexOf('/');
  const expectedFolder = expectedSlash >= 0
    ? normalizedExpected.slice(0, expectedSlash)
    : '';
  if (!expectedFolder) return false;
  const expectedName = expectedSlash >= 0
    ? normalizedExpected.slice(expectedSlash + 1)
    : normalizedExpected;
  const actualName = normalizedActual.split('/').at(-1) ?? '';
  const actualFolderMatches = expectedFolder
    ? normalizedActual.includes(`/${expectedFolder}/`)
    : true;
  if (!actualFolderMatches) return false;
  const extensionIndex = expectedName.lastIndexOf('.');
  const base = extensionIndex > 0 ? expectedName.slice(0, extensionIndex) : expectedName;
  const extension = extensionIndex > 0 ? expectedName.slice(extensionIndex) : '';
  if (!actualName.startsWith(`${base} (`) || !actualName.endsWith(`)${extension}`)) {
    return false;
  }
  const counter = actualName.slice(base.length + 2, actualName.length - extension.length - 1);
  return /^\d+$/u.test(counter);
}

export function selectDownloadCandidate(
  candidates: chrome.downloads.DownloadItem[],
  checkpoint: BatchItemCheckpoint,
  now = Date.now(),
): DownloadLookup {
  const minStart = checkpoint.startedAt - 5_000;
  const maxStart = now + 5_000;
  const exact = candidates.filter((item) => {
    const startedAt = downloadStartedAt(item);
    return isExactDownloadPath(item.filename, checkpoint.filename)
      && startedAt !== null
      && startedAt >= minStart
      && startedAt <= maxStart;
  });
  const unique = [...new Map(exact.map((item) => [item.id, item])).values()];
  if (unique.length > 1) return { status: 'ambiguous' };
  if (unique[0]) return { status: 'found', item: unique[0] };
  return { status: 'none' };
}
