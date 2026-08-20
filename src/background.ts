/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { buildMarkdownFile, outputPath } from './shared/export';
import {
  loadExportSettings,
} from './shared/settings';
import {
  ACTIVE_BATCH_JOB_KEY,
  BATCH_HOST_ORIGINS,
  BATCH_ALARM_NAME,
  BATCH_CONCURRENCY,
  BATCH_MAX_TABS,
  LAST_BATCH_REPORT_KEY,
  normalizeBatchJobState,
  normalizeBatchTabIds,
} from './shared/batch';
import {
  isSupportedPage,
  processTab,
  waitForTabReady,
} from './shared/tab-processing';
import {
  getDownloadItem,
  relativeDownloadFilename,
  waitForDownloadCompletion,
} from './shared/download';
import { browserApi } from './shared/browser-api';
import { downloadThroughFirefox } from './shared/firefox-download';
import { downloadThroughOffscreen } from './shared/chromium-offscreen';
import type {
  DownloadCreatedHandler,
  GeneratedDownloadPayload,
} from './shared/output-download';
import {
  BatchContentStore,
  addBatchContent,
  batchOutputPath,
  buildCombinedMarkdown,
  buildZipEntries,
  createBatchContentStore,
  storeEntries,
} from './shared/batch-output';
import {
  selectDownloadCandidate,
} from './shared/batch-recovery';
import { errorMessageKey } from './shared/errors';
import {
  LANGUAGE_PREFERENCE_KEY,
  applyLanguagePreference,
  formatNumber,
  initializeI18n,
  normalizeLanguagePreference,
  t,
} from './shared/i18n';
import type {
  BatchCompleteMessage,
  BatchProgressMessage,
  BatchStartResponse,
  BatchStatusResponse,
} from './shared/messages';
import type {
  BatchItemCheckpoint,
  BatchReport,
  BatchReportItem,
  BatchJobState,
  BatchStatus,
  ExportSettings,
  ProcessedPage,
} from './shared/types';

const PAGE_MENU_ID = 'download-page-markdown';
const SELECTION_MENU_ID = 'download-selection-markdown';
const COMMAND_ID = 'download-page-markdown';
const NOTIFICATION_ICON = 'icons/icon128.png';
let contextMenusPromise: Promise<void> | null = null;
let quickDownloadQueue: Promise<void> = Promise.resolve();
let offscreenDownloadQueue: Promise<void> = Promise.resolve();
let activeBatchJob: Promise<void> | null = null;
let batchStartInFlight = false;
let batchResumeInFlight = false;
let batchStateWriteQueue: Promise<void> = Promise.resolve();

function displayError(error: unknown): string {
  return t(errorMessageKey(error));
}

function notify(title: string, message: string): void {
  void browserApi.notifications.create({
    type: 'basic',
    iconUrl: NOTIFICATION_ICON,
    title,
    message,
  });
}

/** Serialize generated downloads across quick actions and batch workers. */
function enqueueGeneratedDownload(
  payload: GeneratedDownloadPayload,
  filename: string,
  onDownloadCreated?: DownloadCreatedHandler,
): Promise<number> {
  const task = offscreenDownloadQueue.then(() =>
    __BUILD_TARGET__ === 'firefox'
      ? downloadThroughFirefox(payload, filename, onDownloadCreated)
      : downloadThroughOffscreen(payload, filename, onDownloadCreated),
  );
  offscreenDownloadQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

async function processAndDownload(
  tab: chrome.tabs.Tab | undefined,
  mode: 'page' | 'selection',
  frameId?: number,
): Promise<{ result: ProcessedPage; filename: string }> {
  if (!tab?.id || !isSupportedPage(tab.url)) {
    throw new Error('UNSUPPORTED_PAGE');
  }

  const result = await processTab(tab.id, mode, frameId);
  const settings = await loadExportSettings();
  const filename = outputPath(result.metadata, settings);
  await enqueueGeneratedDownload({ kind: 'page', content: buildMarkdownFile(result) }, filename);
  return { result, filename };
}

async function handleQuickDownload(
  tab: chrome.tabs.Tab | undefined,
  mode: 'page' | 'selection',
  frameId?: number,
): Promise<void> {
  try {
    await initializeI18n();
    const { filename } = await processAndDownload(tab, mode, frameId);
    notify(
      t('notificationTitle'),
      mode === 'selection'
        ? t('selectionSaved', [filename])
        : t('pageSaved', [filename]),
    );
  } catch (error) {
    notify(t('notificationTitle'), displayError(error));
  }
}

function enqueueQuickDownload(
  tab: chrome.tabs.Tab | undefined,
  mode: 'page' | 'selection',
  frameId?: number,
): void {
  quickDownloadQueue = quickDownloadQueue.then(() =>
    handleQuickDownload(tab, mode, frameId),
  );
}

function newBatchJobId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `batch-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function sendBatchProgress(message: BatchProgressMessage): void {
  void browserApi.runtime.sendMessage(message).catch(() => undefined);
}

function sendBatchComplete(message: BatchCompleteMessage): void {
  void browserApi.runtime.sendMessage(message).catch(() => undefined);
}

function batchItemTitle(tab: chrome.tabs.Tab | undefined, url: string): string {
  return tab?.title?.trim() || url || (tab?.id ? t('tabFallback', [tab.id]) : t('tabUnknown'));
}

async function loadActiveBatchJob(): Promise<BatchJobState | null> {
  try {
    const stored = await browserApi.storage.local.get(ACTIVE_BATCH_JOB_KEY);
    return normalizeBatchJobState(stored[ACTIVE_BATCH_JOB_KEY]);
  } catch {
    return null;
  }
}

async function saveActiveBatchJob(state: BatchJobState): Promise<void> {
  // Storage writes are serialized and use snapshots. Without this, two
  // concurrent workers can complete in reverse order and restore stale
  // checkpoints or counters after a service-worker restart.
  const snapshot: BatchJobState = {
    ...state,
    tabIds: [...state.tabIds],
    items: [...state.items],
    checkpoints: state.checkpoints.map((checkpoint) =>
      checkpoint ? { ...checkpoint } : null,
    ),
    settings: { ...state.settings },
  };
  const operation = batchStateWriteQueue.then(() =>
    browserApi.storage.local.set({ [ACTIVE_BATCH_JOB_KEY]: snapshot }),
  );
  batchStateWriteQueue = operation.then(() => undefined, () => undefined);
  await operation;
}

async function clearActiveBatchJob(): Promise<void> {
  try {
    await batchStateWriteQueue.catch(() => undefined);
    await browserApi.storage.local.remove(ACTIVE_BATCH_JOB_KEY);
  } catch {
    // The alarm recovery path will clean up a completed state later.
  }
}

async function ensureBatchAlarm(): Promise<void> {
  await browserApi.alarms.create(BATCH_ALARM_NAME, {
    delayInMinutes: 1,
    periodInMinutes: 1,
  });
}

async function clearBatchAlarm(): Promise<void> {
  try {
    await browserApi.alarms.clear(BATCH_ALARM_NAME);
  } catch {
    // There is no user-visible action to take if cleanup races worker shutdown.
  }
}

function syncBatchCounters(state: BatchJobState): void {
  state.completed = state.items.filter((item) => item !== null).length;
  state.succeeded = state.items.filter((item) => item?.ok).length;
  state.failed = state.completed - state.succeeded;
  const pendingIndex = state.items.findIndex((item) => item === null);
  state.nextIndex = pendingIndex === -1 ? state.tabIds.length : pendingIndex;
}

function checkpointFor(
  state: BatchJobState,
  index: number,
): BatchItemCheckpoint | null {
  return state.checkpoints[index] ?? null;
}

async function actualDownloadFilename(
  downloadId: number,
  requested: string,
): Promise<string> {
  const item = await getDownloadItem(downloadId).catch(() => undefined);
  return relativeDownloadFilename(item?.filename, requested);
}

async function processBatchItem(
  state: BatchJobState,
  tabId: number,
  settings: ExportSettings,
  index: number,
  store: BatchContentStore | null,
): Promise<BatchReportItem> {
  let tab: chrome.tabs.Tab | undefined;
  let checkpoint: BatchItemCheckpoint | null = null;
  try {
    if (!store) {
      checkpoint = {
        index,
        tabId,
        filename: '',
        startedAt: Date.now(),
        phase: 'processing',
      };
      state.checkpoints[index] = checkpoint;
      await saveActiveBatchJob(state);
    }
    tab = await waitForTabReady(tabId);
    const tabUrl = tab.url ?? '';
    if (!isSupportedPage(tabUrl)) throw new Error('UNSUPPORTED_PAGE');

    const result = await processTab(tabId);
    const content = buildMarkdownFile(result);
    const bareName = outputPath(result.metadata, { ...settings, subfolder: '' });

    if (store) {
      addBatchContent(store, index, { name: bareName, content });
      // Zip members keep their bare name so the report lists archive contents.
      return settings.batchOutput === 'zip'
        ? {
            tabId,
            title: batchItemTitle(tab, result.metadata.url || tabUrl),
            url: result.metadata.url || tabUrl,
            ok: true,
            filename: bareName,
          }
        : {
            tabId,
            title: batchItemTitle(tab, result.metadata.url || tabUrl),
            url: result.metadata.url || tabUrl,
            ok: true,
          };
    }

    const filename = outputPath(result.metadata, {
      ...settings,
      subfolder: settings.batchSubfolder,
    });
    if (!checkpoint) throw new Error('BATCH_CHECKPOINT_ERROR');
    checkpoint = {
      ...checkpoint,
      filename,
      phase: 'downloading',
    };
    state.checkpoints[index] = checkpoint;
    await saveActiveBatchJob(state);

    let downloadId = -1;
    downloadId = await enqueueGeneratedDownload(
      { kind: 'page', content },
      filename,
      async (createdDownloadId) => {
        downloadId = createdDownloadId;
        const current = checkpointFor(state, index);
        if (!current) throw new Error('BATCH_CHECKPOINT_ERROR');
        state.checkpoints[index] = {
          ...current,
          downloadId: createdDownloadId,
        };
        await saveActiveBatchJob(state);
      },
    );
    return {
      tabId,
      title: batchItemTitle(tab, result.metadata.url || tabUrl),
      url: result.metadata.url || tabUrl,
      ok: true,
      filename: await actualDownloadFilename(downloadId, filename),
    };
  } catch (error) {
    const url = tab?.url ?? '';
    return {
      tabId,
      title: batchItemTitle(tab, url),
      url,
      ok: false,
      error: displayError(error),
      errorKey: errorMessageKey(error),
    };
  }
}

async function assembleBatchOutput(
  settings: ExportSettings,
  store: BatchContentStore,
  items: Array<BatchReportItem | null>,
  onDownloadCreated?: DownloadCreatedHandler,
): Promise<{ filename: string; downloadId: number }> {
  const entries = storeEntries(store);
  if (settings.batchOutput === 'combined') {
    const filename = batchOutputPath(settings, 'combined');
    const downloadId = await enqueueGeneratedDownload(
      { kind: 'combined', content: buildCombinedMarkdown(entries) },
      filename,
      onDownloadCreated,
    );
    return { filename, downloadId };
  }

  const failedItems = items.filter(
    (item): item is BatchReportItem => item !== null && !item.ok,
  );
  const filename = batchOutputPath(settings, 'zip');
  const zipFiles = buildZipEntries(entries, failedItems);
  const successfulItems = items.filter(
    (item): item is BatchReportItem => item !== null && item.ok,
  );
  successfulItems.forEach((item, index) => {
    const archiveEntry = zipFiles[index];
    if (archiveEntry) item.filename = archiveEntry.name;
  });
  const downloadId = await enqueueGeneratedDownload(
    { kind: 'zip', files: zipFiles },
    filename,
    onDownloadCreated,
  );
  return { filename, downloadId };
}

async function runBatchExport(state: BatchJobState): Promise<void> {
  const tabIds = state.tabIds;
  const settings = state.settings;
  const items = state.items;
  // Aggregated output content lives only in worker memory: storage.local has a
  // ~10 MB quota while fifty pages can reach ~200 MB, so combined/zip jobs are
  // restarted from the first tab after a service worker restart.
  const store = settings.batchOutput === 'separate' ? null : createBatchContentStore();
  let claimCursor = 0;

  const reportProgress = (item: BatchReportItem): void => {
    syncBatchCounters(state);
    sendBatchProgress({
      type: 'batch-progress',
      jobId: state.jobId,
      completed: state.completed,
      total: tabIds.length,
      succeeded: state.succeeded,
      failed: state.failed,
      currentUrl: item.url || undefined,
    });
  };

  const worker = async (): Promise<void> => {
    while (true) {
      let index = claimCursor;
      while (index < tabIds.length && (items[index] || state.checkpoints[index])) {
        index += 1;
      }
      claimCursor = index + 1;
      if (index >= tabIds.length) return;

      const item = await processBatchItem(
        state,
        tabIds[index] as number,
        settings,
        index,
        store,
      );
      items[index] = item;
      // The finalized item is now the source of truth. Clearing the checkpoint
      // in the same snapshot makes a restart after this point idempotent.
      state.checkpoints[index] = null;
      reportProgress(item);
      await saveActiveBatchJob(state);
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(BATCH_CONCURRENCY, Math.max(1, tabIds.length)) },
      () => worker(),
    ),
  );

  syncBatchCounters(state);
  const reportItems = items.filter((item): item is BatchReportItem => Boolean(item));
  let outputFile: string | undefined;
  let outputError: string | undefined;
  let outputErrorKey: string | undefined;
  if (store && state.succeeded > 0) {
    try {
      state.outputPhase = 'processing';
      state.outputFile = batchOutputPath(
        settings,
        settings.batchOutput === 'combined' ? 'combined' : 'zip',
      );
      // A restart after all tabs finish must resume the aggregate phase, not
      // discard the active job because nextIndex already reached the end.
      await saveActiveBatchJob(state).catch(() => undefined);
      state.outputPhase = 'downloading';
      state.outputStartedAt = Date.now();
      state.outputDownloadId = undefined;
      await saveActiveBatchJob(state).catch(() => undefined);
      const aggregate = await assembleBatchOutput(
        settings,
        store,
        items,
        async (downloadId) => {
          // Persist the id before waiting for completion. If the service
          // worker is restarted during the download, recovery can inspect the
          // existing item instead of starting a second download.
          state.outputDownloadId = downloadId;
          await saveActiveBatchJob(state).catch(() => undefined);
        },
      );
      outputFile = await actualDownloadFilename(
        aggregate.downloadId,
        aggregate.filename,
      );
      state.outputPhase = 'complete';
      state.outputFile = outputFile;
      await saveActiveBatchJob(state).catch(() => undefined);
    } catch (error) {
      // Artifact failure is separate from page failure. Keeping it outside
      // `items` preserves the invariant total === succeeded + failed.
      outputError = displayError(error);
      outputErrorKey = errorMessageKey(error);
    }
  }

  const report: BatchReport = {
    jobId: state.jobId,
    createdAt: state.createdAt,
    total: tabIds.length,
    succeeded: state.succeeded,
    failed: state.failed,
    items: reportItems,
    ...(outputFile ? { outputFile } : {}),
    ...(outputError ? { outputError } : {}),
    ...(outputErrorKey ? { outputErrorKey } : {}),
  };

  try {
    await browserApi.storage.local.set({ [LAST_BATCH_REPORT_KEY]: report });
  } catch {
    // The report is still sent to an open popup and the notification below.
  }

  await clearActiveBatchJob();
  await clearBatchAlarm();
  sendBatchComplete({ type: 'batch-complete', jobId: state.jobId, report });
  notify(
    t('batchCompleteTitle'),
    `${t('batchSummary', [
      formatNumber(report.succeeded),
      formatNumber(report.failed),
      formatNumber(report.total),
    ])}${report.outputFile ? `\n${t('fileLabel', [report.outputFile])}` : ''}`
      + (report.outputError
        ? `\n${t('batchOutputError', [
          report.outputErrorKey ? t(report.outputErrorKey) : report.outputError,
        ])}`
        : ''),
  );
}

function launchBatchJob(state: BatchJobState): void {
  const scheduled = new Promise<void>((resolve, reject) => {
    // Let the start response reach the popup before progress can be emitted.
    setTimeout(() => {
      void runBatchExport(state).then(resolve, reject);
    }, 0);
  });
  activeBatchJob = scheduled
    .catch((error) => {
      notify(t('batchNotificationTitle'), displayError(error));
    })
    .finally(() => {
      activeBatchJob = null;
    });
}

function normalizeDownloadPath(value: string): string {
  return value.replaceAll('\\', '/');
}

type AggregateDownloadLookup =
  | { status: 'none' }
  | { status: 'unavailable' }
  | { status: 'ambiguous' }
  | { status: 'found'; item: chrome.downloads.DownloadItem };

async function findAggregateDownload(
  state: BatchJobState,
): Promise<AggregateDownloadLookup> {
  try {
    if (state.outputDownloadId !== undefined) {
      const byId = await browserApi.downloads.search({ id: state.outputDownloadId });
      if (byId[0]) return { status: 'found', item: byId[0] };
    }
    if (!state.outputFile) return { status: 'none' };
    const expected = normalizeDownloadPath(state.outputFile);
    let byFilename = await browserApi.downloads.search({ filename: state.outputFile });
    const checkpoint: BatchItemCheckpoint = {
      index: -1,
      tabId: -1,
      filename: expected,
      startedAt: state.outputStartedAt ?? state.createdAt,
      phase: 'downloading',
    };
    let selection = selectDownloadCandidate(byFilename, checkpoint);
    if (selection.status === 'none' && !byFilename.length) {
      const slash = expected.lastIndexOf('/');
      const name = slash >= 0 ? expected.slice(slash + 1) : expected;
      const extension = name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.')) : '';
      const base = extension ? name.slice(0, -extension.length) : name;
      byFilename = await browserApi.downloads.search({ filename: base });
      selection = selectDownloadCandidate(byFilename, checkpoint);
    }
    return selection;
  } catch {
    return { status: 'unavailable' };
  }
}

type SeparateDownloadLookup =
  | { status: 'none' }
  | { status: 'unavailable' }
  | { status: 'ambiguous' }
  | { status: 'found'; item: chrome.downloads.DownloadItem };

function downloadStartedAt(item: chrome.downloads.DownloadItem): number | null {
  if (typeof item.startTime !== 'string') return null;
  const timestamp = Date.parse(item.startTime);
  return Number.isFinite(timestamp) ? timestamp : null;
}

async function findSeparateDownload(
  checkpoint: BatchItemCheckpoint,
): Promise<SeparateDownloadLookup> {
  try {
    if (checkpoint.downloadId !== undefined) {
      const byId = await browserApi.downloads.search({ id: checkpoint.downloadId });
      if (byId[0]) return { status: 'found', item: byId[0] };
    }
    if (!checkpoint.filename) return { status: 'none' };

    let candidates = await browserApi.downloads.search({ filename: checkpoint.filename });
    let selection = selectDownloadCandidate(candidates, checkpoint);
    if (selection.status === 'found' || selection.status === 'ambiguous') {
      return selection;
    }
    if (!candidates.length) {
      const slash = checkpoint.filename.lastIndexOf('/');
      const name = slash >= 0
        ? checkpoint.filename.slice(slash + 1)
        : checkpoint.filename;
      const extension = name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.')) : '';
      const base = extension ? name.slice(0, -extension.length) : name;
      candidates = await browserApi.downloads.search({ filename: base });
    }
    selection = selectDownloadCandidate(candidates, checkpoint);
    return selection;
  } catch {
    // A failed history lookup is inconclusive. Keep the checkpoint for the
    // next alarm instead of risking a duplicate download.
    return { status: 'unavailable' };
  }
}

async function tabForRecoveredItem(
  checkpoint: BatchItemCheckpoint,
): Promise<chrome.tabs.Tab | undefined> {
  try {
    return await browserApi.tabs.get(checkpoint.tabId);
  } catch {
    return undefined;
  }
}

async function finalizeRecoveredItem(
  state: BatchJobState,
  checkpoint: BatchItemCheckpoint,
  download: chrome.downloads.DownloadItem | undefined,
  errorCode?: string,
): Promise<void> {
  const tab = await tabForRecoveredItem(checkpoint);
  const url = tab?.url ?? '';
  const item: BatchReportItem = errorCode
    ? {
        tabId: checkpoint.tabId,
        title: batchItemTitle(tab, url),
        url,
        ok: false,
        error: displayError(new Error(errorCode)),
        errorKey: errorMessageKey(new Error(errorCode)),
      }
    : {
        tabId: checkpoint.tabId,
        title: batchItemTitle(tab, url),
        url,
        ok: true,
        filename: relativeDownloadFilename(download?.filename, checkpoint.filename),
      };

  state.items[checkpoint.index] = item;
  state.checkpoints[checkpoint.index] = null;
  syncBatchCounters(state);
  await saveActiveBatchJob(state);
  sendBatchProgress({
    type: 'batch-progress',
    jobId: state.jobId,
    completed: state.completed,
    total: state.tabIds.length,
    succeeded: state.succeeded,
    failed: state.failed,
    currentUrl: url || undefined,
  });
}

/** Recover separate-file checkpoints before new workers claim pending tabs. */
async function recoverSeparateBatchCheckpoints(state: BatchJobState): Promise<boolean> {
  for (const checkpoint of state.checkpoints) {
    if (!checkpoint) continue;
    if (checkpoint.phase === 'processing') {
      // No download could have been started before this phase was persisted.
      state.checkpoints[checkpoint.index] = null;
      await saveActiveBatchJob(state);
      continue;
    }

    const lookup = await findSeparateDownload(checkpoint);
    if (lookup.status === 'unavailable') return false;
    if (lookup.status === 'ambiguous') {
      await finalizeRecoveredItem(state, checkpoint, undefined, 'DOWNLOAD_RECOVERY_AMBIGUOUS');
      continue;
    }
    if (lookup.status === 'none') {
      // The checkpoint was written before downloads.download(). No matching
      // item means it is safe to retry, but clear it durably first.
      state.checkpoints[checkpoint.index] = null;
      await saveActiveBatchJob(state);
      continue;
    }

    let download = lookup.item;
    if (download.state === 'in_progress') {
      try {
        await waitForDownloadCompletion(download.id);
        download = await getDownloadItem(download.id) ?? download;
      } catch (error) {
        if (error instanceof Error && error.message === 'DOWNLOAD_TIMEOUT') return false;
        await finalizeRecoveredItem(
          state,
          checkpoint,
          undefined,
          error instanceof Error ? error.message : 'DOWNLOAD_INTERRUPTED',
        );
        continue;
      }
    }
    if (download.state === 'complete') {
      await finalizeRecoveredItem(state, checkpoint, download);
    } else {
      await finalizeRecoveredItem(state, checkpoint, undefined, 'DOWNLOAD_INTERRUPTED');
    }
  }
  return true;
}

type AggregateRecoveryResult = 'complete' | 'pending' | 'retry';

async function recoverAggregateDownload(state: BatchJobState): Promise<AggregateRecoveryResult> {
  const lookup = await findAggregateDownload(state);
  if (lookup.status === 'ambiguous' || lookup.status === 'unavailable') return 'pending';
  if (lookup.status === 'none') return 'retry';
  const download = lookup.item;
  if (typeof download.id !== 'number') return 'retry';
  if (download.state === 'complete') {
    state.outputPhase = 'complete';
    state.outputDownloadId = download.id;
    await saveActiveBatchJob(state).catch(() => undefined);
    await clearActiveBatchJob();
    await clearBatchAlarm();
    return 'complete';
  }
  if (download.state === 'in_progress') {
    try {
      await waitForDownloadCompletion(download.id);
      state.outputPhase = 'complete';
      state.outputDownloadId = download.id;
      await saveActiveBatchJob(state).catch(() => undefined);
      await clearActiveBatchJob();
      await clearBatchAlarm();
      return 'complete';
    } catch (error) {
      // A timeout is inconclusive: leave the durable phase in place and let
      // the next alarm inspect the same download instead of duplicating it.
      if (error instanceof Error && error.message === 'DOWNLOAD_TIMEOUT') {
        return 'pending';
      }
      return 'retry';
    }
  }
  return 'retry';
}

async function resumeActiveBatchExport(): Promise<void> {
  if (activeBatchJob || batchResumeInFlight) return;
  batchResumeInFlight = true;
  try {
    await initializeI18n();
    const state = await loadActiveBatchJob();
    if (!state) {
      await clearBatchAlarm();
      return;
    }
    const isAggregateOutput = state.settings.batchOutput !== 'separate';
    if (isAggregateOutput && state.outputPhase === 'complete') {
      // The artifact was downloaded and durably marked complete before the
      // worker was interrupted. Do not rebuild it and create a duplicate.
      await clearActiveBatchJob();
      await clearBatchAlarm();
      return;
    }
    if (!isAggregateOutput) {
      if (!await recoverSeparateBatchCheckpoints(state)) return;
      syncBatchCounters(state);
      if (state.nextIndex >= state.tabIds.length) {
        await clearActiveBatchJob();
        await clearBatchAlarm();
        return;
      }
    }
    if (isAggregateOutput && state.outputPhase === 'downloading') {
      const recovery = await recoverAggregateDownload(state);
      if (recovery !== 'retry') return;
    }
    if (isAggregateOutput) {
      // Aggregated content cannot survive a service worker restart, so a
      // combined/zip job is rebuilt from the first tab. Tabs stay open and no
      // per-page downloads exist in these modes, so nothing is duplicated.
      state.nextIndex = 0;
      state.completed = 0;
      state.succeeded = 0;
      state.failed = 0;
      state.items = new Array(state.tabIds.length).fill(null);
      state.checkpoints = new Array(state.tabIds.length).fill(null);
      state.outputPhase = undefined;
      state.outputFile = undefined;
      state.outputStartedAt = undefined;
      state.outputDownloadId = undefined;
      await saveActiveBatchJob(state);
    }
    activeBatchJob = runBatchExport(state)
      .catch((error) => {
        notify(t('batchNotificationTitle'), displayError(error));
      })
      .finally(() => {
        activeBatchJob = null;
      });
  } finally {
    batchResumeInFlight = false;
  }
}

async function startBatchExport(tabIds: number[]): Promise<BatchStartResponse> {
  await initializeI18n();
  const normalizedTabIds = normalizeBatchTabIds(tabIds);
  if (!normalizedTabIds.length) {
    return { ok: false, error: t('batchNoSelection') };
  }
  if (activeBatchJob || batchStartInFlight || batchResumeInFlight) {
    return { ok: false, error: t('batchAlreadyRunning') };
  }

  batchStartInFlight = true;

  try {
    try {
      const hasPermission = await browserApi.permissions.contains({
        origins: [...BATCH_HOST_ORIGINS],
      });
      if (!hasPermission) {
        return { ok: false, error: t('batchPermissionMissing') };
      }
    } catch {
      return { ok: false, error: t('batchPermissionCheckError') };
    }

    const storedJob = await loadActiveBatchJob();
    const storedJobHasWork = storedJob && (
      storedJob.nextIndex < storedJob.tabIds.length
      || storedJob.checkpoints.some(Boolean)
      || (
        storedJob.settings.batchOutput !== 'separate'
        && storedJob.outputPhase !== 'complete'
      )
    );
    if (storedJobHasWork) {
      void resumeActiveBatchExport();
      return { ok: false, error: t('batchAlreadyRunning') };
    }
    if (storedJob) await clearActiveBatchJob();

    const settings = await loadExportSettings();
    const state: BatchJobState = {
      jobId: newBatchJobId(),
      createdAt: Date.now(),
      tabIds: normalizedTabIds.slice(0, BATCH_MAX_TABS),
      nextIndex: 0,
      completed: 0,
      succeeded: 0,
      failed: 0,
      items: new Array(normalizedTabIds.length).fill(null),
      checkpoints: new Array(normalizedTabIds.length).fill(null),
      settings,
    };
    await saveActiveBatchJob(state);
    await ensureBatchAlarm();
    launchBatchJob(state);
    return { ok: true, jobId: state.jobId };
  } finally {
    batchStartInFlight = false;
  }
}

async function createContextMenus(): Promise<void> {
  if (contextMenusPromise) return contextMenusPromise;

  contextMenusPromise = (async () => {
  await initializeI18n();
  await browserApi.action.setTitle({ title: t('actionDownloadTitle') });
  await browserApi.contextMenus.removeAll();
  browserApi.contextMenus.create({
    id: PAGE_MENU_ID,
    title: t('contextMenuDownloadPage'),
    contexts: ['page'],
  });
  browserApi.contextMenus.create({
    id: SELECTION_MENU_ID,
    title: t('contextMenuDownloadSelection'),
    contexts: ['selection'],
  });
  })();

  try {
    await contextMenusPromise;
  } finally {
    contextMenusPromise = null;
  }
}

browserApi.runtime.onInstalled.addListener(() => {
  void createContextMenus();
});
browserApi.runtime.onStartup.addListener(() => {
  void createContextMenus();
  void resumeActiveBatchExport();
});
browserApi.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === BATCH_ALARM_NAME) void resumeActiveBatchExport();
});
void createContextMenus();
void resumeActiveBatchExport();

browserApi.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[LANGUAGE_PREFERENCE_KEY]) return;
  const preference = normalizeLanguagePreference(
    changes[LANGUAGE_PREFERENCE_KEY].newValue,
  );
  void applyLanguagePreference(preference).then(() => createContextMenus());
});

browserApi.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === PAGE_MENU_ID) {
    enqueueQuickDownload(tab, 'page');
  } else if (info.menuItemId === SELECTION_MENU_ID) {
    enqueueQuickDownload(tab, 'selection', info.frameId);
  }
});

browserApi.commands.onCommand.addListener((command, tab) => {
  if (command === COMMAND_ID) enqueueQuickDownload(tab, 'page');
});

browserApi.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const request = message as {
    type?: unknown;
    tabIds?: unknown;
  };
  if (request.type === 'batch-status') {
    void loadActiveBatchJob()
      .then((state): BatchStatusResponse => {
        if (!state || state.outputPhase === 'complete') return { ok: true };
        const active: BatchStatus = {
          jobId: state.jobId,
          total: state.tabIds.length,
          completed: state.completed,
          succeeded: state.succeeded,
          failed: state.failed,
        };
        return { ok: true, active };
      })
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false } satisfies BatchStatusResponse));
    return true;
  }
  if (request.type !== 'batch-start') return false;

  void startBatchExport(Array.isArray(request.tabIds) ? request.tabIds : [])
    .then(sendResponse)
    .catch((error) => sendResponse({
      ok: false,
      error: displayError(error),
    }));
  return true;
});
