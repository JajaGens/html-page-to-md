/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

import { normalizeExportSettings } from './settings';
import type {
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
  return value === 'processing' || value === 'complete' ? value : undefined;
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

  const declaredTotal =
    typeof candidate.total === 'number' && Number.isSafeInteger(candidate.total)
      ? Math.max(0, candidate.total)
      : items.length;
  const total = Math.min(
    BATCH_MAX_TABS,
    Math.max(items.length, declaredTotal),
  );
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
  const processedItems = items.filter((item): item is BatchReportItem => Boolean(item));
  const declaredNextIndex =
    typeof candidate.nextIndex === 'number' && Number.isSafeInteger(candidate.nextIndex)
      ? candidate.nextIndex
      : processedItems.length;
  const nextIndex = Math.min(tabIds.length, Math.max(processedItems.length, declaredNextIndex));
  const completed = Math.min(
    tabIds.length,
    Math.max(
      processedItems.length,
      typeof candidate.completed === 'number' && Number.isSafeInteger(candidate.completed)
        ? candidate.completed
        : processedItems.length,
    ),
  );
  const succeeded = processedItems.filter((item) => item.ok).length;
  const failed = processedItems.length - succeeded;
  const outputPhase = normalizeBatchOutputPhase(candidate.outputPhase);
  const outputFile = safeString(candidate.outputFile, 500);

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
    settings: normalizeExportSettings(candidate.settings),
    ...(outputPhase ? { outputPhase } : {}),
    ...(outputFile ? { outputFile } : {}),
  };
}
