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
  BatchContentStore,
  addBatchContent,
  batchOutputPath,
  buildCombinedMarkdown,
  buildZipEntries,
  createBatchContentStore,
  storeEntries,
} from './shared/batch-output';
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
  BatchStartMessage,
  BatchStartResponse,
  OffscreenCreateBlobMessage,
  OffscreenCreateBlobResponse,
  OffscreenCreateZipBlobMessage,
  OffscreenReadyMessage,
  OffscreenReadyResponse,
  OffscreenRevokeBlobMessage,
  OffscreenZipFile,
} from './shared/messages';
import type {
  BatchReport,
  BatchReportItem,
  BatchJobState,
  ExportSettings,
  ProcessedPage,
} from './shared/types';

const PAGE_MENU_ID = 'download-page-markdown';
const SELECTION_MENU_ID = 'download-selection-markdown';
const COMMAND_ID = 'download-page-markdown';
const OFFSCREEN_URL = 'offscreen.html';
const NOTIFICATION_ICON = 'icons/icon128.png';
const OFFSCREEN_READY_ATTEMPTS = 24;
const OFFSCREEN_READY_DELAY_MS = 25;
let contextMenusPromise: Promise<void> | null = null;
let quickDownloadQueue: Promise<void> = Promise.resolve();
let offscreenDownloadQueue: Promise<void> = Promise.resolve();
let activeBatchJob: Promise<void> | null = null;
let batchStartInFlight = false;
let batchResumeInFlight = false;

function displayError(error: unknown): string {
  return t(errorMessageKey(error));
}

function notify(title: string, message: string): void {
  void chrome.notifications.create({
    type: 'basic',
    iconUrl: NOTIFICATION_ICON,
    title,
    message,
  });
}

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
    await new Promise<void>((resolve) => {
      setTimeout(resolve, OFFSCREEN_READY_DELAY_MS);
    });
  }

  throw new Error('OFFSCREEN_NOT_READY');
}

/**
 * Keep the offscreen Blob URL alive until Chrome has consumed the download.
 * Resolving downloads.download only means that the download item was created;
 * large ZIP files may still be reading the extension Blob afterwards.
 */
async function waitForDownloadCompletion(downloadId: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      finish(new Error('DOWNLOAD_TIMEOUT'));
    }, 120_000);

    const cleanup = (): void => {
      clearTimeout(timeoutId);
      chrome.downloads.onChanged.removeListener(onChanged);
    };

    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };

    const onChanged = (delta: chrome.downloads.DownloadDelta): void => {
      if (delta.id !== downloadId) return;
      if (delta.state?.current === 'complete') finish();
      else if (delta.state?.current === 'interrupted') {
        finish(new Error('DOWNLOAD_INTERRUPTED'));
      }
    };

    chrome.downloads.onChanged.addListener(onChanged);
    void chrome.downloads.search({ id: downloadId }).then((items) => {
      const state = items[0]?.state;
      if (state === 'complete') finish();
      else if (state === 'interrupted') finish(new Error('DOWNLOAD_INTERRUPTED'));
    }).catch(() => {
      // The change listener remains the source of truth if search is delayed.
    });
  });
}

type OffscreenDownloadPayload =
  | { kind: 'page'; content: string }
  | { kind: 'combined'; content: string }
  | { kind: 'zip'; files: OffscreenZipFile[] };

async function downloadThroughOffscreen(
  payload: OffscreenDownloadPayload,
  filename: string,
): Promise<number> {
  await ensureOffscreenDocument();
  let blobUrl = '';
  try {
    const response = payload.kind === 'zip'
      ? await chrome.runtime.sendMessage<
          OffscreenCreateZipBlobMessage,
          OffscreenCreateBlobResponse
        >({
          type: 'create-zip-blob',
          files: payload.files,
        })
      : await chrome.runtime.sendMessage<
          OffscreenCreateBlobMessage,
          OffscreenCreateBlobResponse
        >({
          type: 'create-markdown-blob',
          content: payload.content,
          kind: payload.kind,
        });
    if (!response?.ok) {
      throw new Error('DOWNLOAD_CREATION_ERROR');
    }
    if (!response.blobUrl) {
      throw new Error('BLOB_URL_ERROR');
    }
    blobUrl = response.blobUrl;
    const downloadId = await chrome.downloads.download({
      url: blobUrl,
      filename,
      saveAs: false,
      conflictAction: 'uniquify',
    });
    await waitForDownloadCompletion(downloadId);
    return downloadId;
  } finally {
    if (blobUrl) {
      await chrome.runtime.sendMessage<OffscreenRevokeBlobMessage>({
        type: 'revoke-markdown-blob',
        blobUrl,
      }).catch(() => undefined);
    }
    if (await chrome.offscreen.hasDocument()) {
      await chrome.offscreen.closeDocument();
    }
  }
}

/** Serialize offscreen document ownership across quick actions and batch workers. */
function enqueueOffscreenDownload(
  payload: OffscreenDownloadPayload,
  filename: string,
): Promise<number> {
  const task = offscreenDownloadQueue.then(() =>
    downloadThroughOffscreen(payload, filename),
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
  await enqueueOffscreenDownload({ kind: 'page', content: buildMarkdownFile(result) }, filename);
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
  void chrome.runtime.sendMessage(message).catch(() => undefined);
}

function sendBatchComplete(message: BatchCompleteMessage): void {
  void chrome.runtime.sendMessage(message).catch(() => undefined);
}

function batchItemTitle(tab: chrome.tabs.Tab | undefined, url: string): string {
  return tab?.title?.trim() || url || (tab?.id ? t('tabFallback', [tab.id]) : t('tabUnknown'));
}

async function loadActiveBatchJob(): Promise<BatchJobState | null> {
  try {
    const stored = await chrome.storage.local.get(ACTIVE_BATCH_JOB_KEY);
    return normalizeBatchJobState(stored[ACTIVE_BATCH_JOB_KEY]);
  } catch {
    return null;
  }
}

async function saveActiveBatchJob(state: BatchJobState): Promise<void> {
  await chrome.storage.local.set({ [ACTIVE_BATCH_JOB_KEY]: state });
}

async function clearActiveBatchJob(): Promise<void> {
  try {
    await chrome.storage.local.remove(ACTIVE_BATCH_JOB_KEY);
  } catch {
    // The alarm recovery path will clean up a completed state later.
  }
}

async function ensureBatchAlarm(): Promise<void> {
  await chrome.alarms.create(BATCH_ALARM_NAME, {
    delayInMinutes: 1,
    periodInMinutes: 1,
  });
}

async function clearBatchAlarm(): Promise<void> {
  try {
    await chrome.alarms.clear(BATCH_ALARM_NAME);
  } catch {
    // There is no user-visible action to take if cleanup races worker shutdown.
  }
}

async function processBatchItem(
  tabId: number,
  settings: ExportSettings,
  index: number,
  store: BatchContentStore | null,
): Promise<BatchReportItem> {
  let tab: chrome.tabs.Tab | undefined;
  try {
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
    await enqueueOffscreenDownload({ kind: 'page', content }, filename);
    return {
      tabId,
      title: batchItemTitle(tab, result.metadata.url || tabUrl),
      url: result.metadata.url || tabUrl,
      ok: true,
      filename,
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
): Promise<string> {
  const entries = storeEntries(store);
  if (settings.batchOutput === 'combined') {
    const filename = batchOutputPath(settings, 'combined');
    await enqueueOffscreenDownload(
      { kind: 'combined', content: buildCombinedMarkdown(entries) },
      filename,
    );
    return filename;
  }

  const failedItems = items.filter(
    (item): item is BatchReportItem => item !== null && !item.ok,
  );
  const filename = batchOutputPath(settings, 'zip');
  await enqueueOffscreenDownload(
    { kind: 'zip', files: buildZipEntries(entries, failedItems) },
    filename,
  );
  return filename;
}

async function runBatchExport(state: BatchJobState): Promise<void> {
  const tabIds = state.tabIds;
  const settings = state.settings;
  const items = state.items;
  let nextIndex = state.nextIndex;
  let completed = state.completed;
  let succeeded = state.succeeded;
  let failed = state.failed;
  // Aggregated output content lives only in worker memory: storage.local has a
  // ~10 MB quota while fifty pages can reach ~200 MB, so combined/zip jobs are
  // restarted from the first tab after a service worker restart.
  const store = settings.batchOutput === 'separate' ? null : createBatchContentStore();

  const reportProgress = (item: BatchReportItem): void => {
    completed += 1;
    if (item.ok) succeeded += 1;
    else failed += 1;
    sendBatchProgress({
      type: 'batch-progress',
      jobId: state.jobId,
      completed,
      total: tabIds.length,
      succeeded,
      failed,
      currentUrl: item.url || undefined,
    });
  };

  const worker = async (): Promise<void> => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= tabIds.length) return;

      const item = await processBatchItem(tabIds[index] as number, settings, index, store);
      items[index] = item;
      reportProgress(item);
      state.nextIndex = nextIndex;
      state.completed = completed;
      state.succeeded = succeeded;
      state.failed = failed;
      await saveActiveBatchJob(state);
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(BATCH_CONCURRENCY, Math.max(1, tabIds.length)) },
      () => worker(),
    ),
  );

  const reportItems = items.filter((item): item is BatchReportItem => Boolean(item));
  let outputFile: string | undefined;
  if (store && succeeded > 0) {
    try {
      state.outputPhase = 'processing';
      state.outputFile = batchOutputPath(
        settings,
        settings.batchOutput === 'combined' ? 'combined' : 'zip',
      );
      // A restart after all tabs finish must resume the aggregate phase, not
      // discard the active job because nextIndex already reached the end.
      await saveActiveBatchJob(state).catch(() => undefined);
      outputFile = await assembleBatchOutput(settings, store, items);
      state.outputPhase = 'complete';
      state.outputFile = outputFile;
      await saveActiveBatchJob(state).catch(() => undefined);
    } catch (error) {
      // Surface the failed artifact as a report row instead of losing the
      // per-page results that were already collected. Prepend so a full
      // 50-tab report cannot truncate the row away.
      reportItems.unshift({
        tabId: 0,
        title: t('batchOutputItemTitle'),
        url: '',
        ok: false,
        error: displayError(error),
        errorKey: errorMessageKey(error),
      });
      failed += 1;
    }
  }

  const report: BatchReport = {
    jobId: state.jobId,
    createdAt: state.createdAt,
    total: tabIds.length,
    succeeded,
    failed,
    items: reportItems,
    ...(outputFile ? { outputFile } : {}),
  };

  try {
    await chrome.storage.local.set({ [LAST_BATCH_REPORT_KEY]: report });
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
    ])}${report.outputFile ? `\n${t('fileLabel', [report.outputFile])}` : ''}`,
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
    if (!isAggregateOutput && state.nextIndex >= state.tabIds.length) {
      await clearActiveBatchJob();
      await clearBatchAlarm();
      return;
    }
    if (isAggregateOutput && (state.nextIndex > 0 || state.outputPhase === 'processing')) {
      // Aggregated content cannot survive a service worker restart, so a
      // combined/zip job is rebuilt from the first tab. Tabs stay open and no
      // per-page downloads exist in these modes, so nothing is duplicated.
      state.nextIndex = 0;
      state.completed = 0;
      state.succeeded = 0;
      state.failed = 0;
      state.items = new Array(state.tabIds.length).fill(null);
      state.outputPhase = undefined;
      state.outputFile = undefined;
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
      const hasPermission = await chrome.permissions.contains({
        origins: [...BATCH_HOST_ORIGINS],
      });
      if (!hasPermission) {
        return { ok: false, error: t('batchPermissionMissing') };
      }
    } catch {
      return { ok: false, error: t('batchPermissionCheckError') };
    }

    const storedJob = await loadActiveBatchJob();
    if (storedJob && storedJob.nextIndex < storedJob.tabIds.length) {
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
  await chrome.action.setTitle({ title: t('actionDownloadTitle') });
  await new Promise<void>((resolve) => {
    chrome.contextMenus.removeAll(() => resolve());
  });
  chrome.contextMenus.create({
    id: PAGE_MENU_ID,
    title: t('contextMenuDownloadPage'),
    contexts: ['page'],
  });
  chrome.contextMenus.create({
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

chrome.runtime.onInstalled.addListener(() => {
  void createContextMenus();
});
chrome.runtime.onStartup.addListener(() => {
  void createContextMenus();
  void resumeActiveBatchExport();
});
void createContextMenus();
void resumeActiveBatchExport();

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[LANGUAGE_PREFERENCE_KEY]) return;
  const preference = normalizeLanguagePreference(
    changes[LANGUAGE_PREFERENCE_KEY].newValue,
  );
  void applyLanguagePreference(preference).then(() => createContextMenus());
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === PAGE_MENU_ID) {
    enqueueQuickDownload(tab, 'page');
  } else if (info.menuItemId === SELECTION_MENU_ID) {
    enqueueQuickDownload(tab, 'selection', info.frameId);
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === COMMAND_ID) enqueueQuickDownload(tab, 'page');
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const request = message as Partial<BatchStartMessage>;
  if (request.type !== 'batch-start') return false;

  void startBatchExport(Array.isArray(request.tabIds) ? request.tabIds : [])
    .then(sendResponse)
    .catch((error) => sendResponse({
      ok: false,
      error: displayError(error),
    }));
  return true;
});
