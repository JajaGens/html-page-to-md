/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

import { normalizeExportSettings } from './settings';
import type {
  BatchItemCheckpoint,
  BatchJobState,
  BatchOutputPhase,
  BatchReport,
  BatchReportItem,
} from './types';

/** Optional access is requested only when the user starts batch export. */
export const BATCH_HOST_ORIGINS = ['http://*/*', 'https://*/*'] as const;
export const BATCH_MAX_TABS = 50;
export const BATCH_CONCURRENCY = 2;
export const LAST_BATCH_REPORT_KEY = 'lastBatchReport';
export const ACTIVE_BATCH_JOB_KEY = 'activeBatchJob';
export const BATCH_ALARM_NAME = 'batch-export-resume';

function firstPendingIndex(
  items: Array<BatchReportItem | null>,
  total: number,
): number {
  const pending = items.findIndex((item) => item === null);
  return pending === -1 ? total : pending;
}

export function normalizeBatchTabIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];

  const ids: number[] = [];
  const seen = new Set<number>();
  for (const candidate of value) {
    if (
      typeof candidate !== 'number' ||
      !Number.isSafeInteger(candidate) ||
      candidate < 0 ||
      seen.has(candidate)
    ) {
      continue;
    }
    seen.add(candidate);
    ids.push(candidate);
    if (ids.length >= BATCH_MAX_TABS) break;
  }
  return ids;
}

function safeString(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

function normalizeBatchOutputPhase(value: unknown): BatchOutputPhase | undefined {
  return value === 'processing' || value === 'downloading' || value === 'complete'
    ? value
    : undefined;
}

function normalizeBatchCheckpoint(
  value: unknown,
  index: number,
  tabId: number,
): BatchItemCheckpoint | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<BatchItemCheckpoint>;
  if (
    candidate.index !== index ||
    candidate.tabId !== tabId ||
    (candidate.phase !== 'processing' && candidate.phase !== 'downloading') ||
    typeof candidate.filename !== 'string' ||
    typeof candidate.startedAt !== 'number' ||
    !Number.isFinite(candidate.startedAt) ||
    candidate.startedAt < 0
  ) {
    return null;
  }

  const filename = safeString(candidate.filename, 500);
  if (
    (candidate.phase === 'downloading' && !filename) ||
    filename.startsWith('/') ||
    /^[a-z]:/iu.test(filename) ||
    filename.includes('://') ||
    filename.split(/[\\/]/u).some((segment) => segment === '..') ||
    /[\u0000-\u001f\u007f]/u.test(filename)
  ) {
    return null;
  }

  const downloadId =
    typeof candidate.downloadId === 'number' &&
    Number.isSafeInteger(candidate.downloadId) &&
    candidate.downloadId >= 0
      ? candidate.downloadId
      : undefined;

  return {
    index,
    tabId,
    filename,
    startedAt: candidate.startedAt,
    phase: candidate.phase,
    ...(downloadId !== undefined ? { downloadId } : {}),
  };
}

function normalizeBatchReportItem(value: unknown): BatchReportItem | null {
  if (!value || typeof value !== 'object') return null;
  const candidateItem = value as Partial<BatchReportItem>;
  if (
    typeof candidateItem.tabId !== 'number' ||
    !Number.isSafeInteger(candidateItem.tabId) ||
    candidateItem.tabId < 0 ||
    typeof candidateItem.ok !== 'boolean'
  ) {
    return null;
  }
  return {
    tabId: candidateItem.tabId,
    title: safeString(candidateItem.title, 500),
    url: safeString(candidateItem.url, 2_000),
    ok: candidateItem.ok,
    ...(typeof candidateItem.filename === 'string'
      ? { filename: safeString(candidateItem.filename, 500) }
      : {}),
    ...(typeof candidateItem.error === 'string'
      ? { error: safeString(candidateItem.error, 500) }
      : {}),
    ...(typeof candidateItem.errorKey === 'string'
      ? { errorKey: safeString(candidateItem.errorKey, 100) }
      : {}),
  };
}

/**
 * Read a report from extension storage without trusting its shape. Reports are
 * rendered with textContent in the popup, but bounding their fields also keeps
 * corrupted storage from inflating the UI indefinitely.
 */
export function normalizeBatchReport(value: unknown): BatchReport | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<BatchReport>;
  if (typeof candidate.jobId !== 'string' || !Array.isArray(candidate.items)) {
    return null;
  }

  const items = candidate.items
    .slice(0, BATCH_MAX_TABS)
    .flatMap((item) => {
      const normalized = normalizeBatchReportItem(item);
      return normalized ? [normalized] : [];
    });

  // A finalized report contains one item per selected tab. Derive the count
  // from the bounded item list so corrupted or stale counters cannot make
  // `total` disagree with the visible results.
  const total = items.length;
  const succeeded = items.filter((item) => item.ok).length;
  const failed = items.length - succeeded;

  return {
    jobId: candidate.jobId.slice(0, 200),
    createdAt:
      typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
        ? candidate.createdAt
        : Date.now(),
    total,
    succeeded,
    failed,
    items,
    ...(typeof candidate.outputFile === 'string'
      ? { outputFile: safeString(candidate.outputFile, 500) }
      : {}),
    ...(typeof candidate.outputError === 'string'
      ? { outputError: safeString(candidate.outputError, 500) }
      : {}),
    ...(typeof candidate.outputErrorKey === 'string'
      ? { outputErrorKey: safeString(candidate.outputErrorKey, 100) }
      : {}),
  };
}

export function normalizeBatchJobState(value: unknown): BatchJobState | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<BatchJobState>;
  if (typeof candidate.jobId !== 'string' || !candidate.jobId || !Array.isArray(candidate.tabIds)) {
    return null;
  }

  const tabIds = normalizeBatchTabIds(candidate.tabIds);
  if (!tabIds.length || !Array.isArray(candidate.items)) return null;

  const items = tabIds.map((_tabId, index) =>
    normalizeBatchReportItem(candidate.items?.[index]),
  );
  const checkpoints = tabIds.map((tabId, index) => {
    // A finalized item is authoritative. A stale checkpoint must not cause
    // recovery to process an already finalized download a second time.
    if (items[index]) return null;
    return normalizeBatchCheckpoint(candidate.checkpoints?.[index], index, tabId);
  });
  const processedItems = items.filter((item): item is BatchReportItem => Boolean(item));
  // `nextIndex` is derived from durable item results instead of trusting the
  // in-memory dispatcher counter. With concurrent workers, that counter may
  // advance while an earlier item is still running.
  const nextIndex = firstPendingIndex(items, tabIds.length);
  const completed = processedItems.length;
  const succeeded = processedItems.filter((item) => item.ok).length;
  const failed = processedItems.length - succeeded;
  const outputPhase = normalizeBatchOutputPhase(candidate.outputPhase);
  const outputFile = safeString(candidate.outputFile, 500);
  const outputDownloadId =
    typeof candidate.outputDownloadId === 'number' &&
    Number.isSafeInteger(candidate.outputDownloadId) &&
    candidate.outputDownloadId >= 0
      ? candidate.outputDownloadId
      : undefined;
  const outputStartedAt =
    typeof candidate.outputStartedAt === 'number' &&
    Number.isFinite(candidate.outputStartedAt) &&
    candidate.outputStartedAt >= 0
      ? candidate.outputStartedAt
      : undefined;

  return {
    jobId: candidate.jobId.slice(0, 200),
    createdAt:
      typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
        ? candidate.createdAt
        : Date.now(),
    tabIds,
    nextIndex,
    completed,
    succeeded,
    failed,
    items,
    checkpoints,
    settings: normalizeExportSettings(candidate.settings),
    ...(outputPhase ? { outputPhase } : {}),
    ...(outputFile ? { outputFile } : {}),
    ...(outputStartedAt !== undefined ? { outputStartedAt } : {}),
    ...(outputDownloadId !== undefined ? { outputDownloadId } : {}),
  };
}
