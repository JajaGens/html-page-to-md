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
} from './shared/tab-processing';
import { RESOURCE_LIMIT_ERROR } from './shared/limits';
import type {
  BatchCompleteMessage,
  BatchProgressMessage,
  BatchStartMessage,
  BatchStartResponse,
  OffscreenCreateBlobMessage,
  OffscreenCreateBlobResponse,
  OffscreenReadyMessage,
  OffscreenReadyResponse,
  OffscreenRevokeBlobMessage,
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
const NOTIFICATION_ICON = 'icon.png';
const OFFSCREEN_READY_ATTEMPTS = 24;
const OFFSCREEN_READY_DELAY_MS = 25;
let contextMenusPromise: Promise<void> | null = null;
let quickDownloadQueue: Promise<void> = Promise.resolve();
let offscreenDownloadQueue: Promise<void> = Promise.resolve();
let activeBatchJob: Promise<void> | null = null;
let batchStartInFlight = false;
let batchResumeInFlight = false;

function displayError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('PAGE_LOADING')) return 'Страница ещё загружается. Повторите попытку.';
  if (message.includes('NO_SELECTION')) return 'Сначала выделите фрагмент страницы.';
  if (message.includes('NO_CONTENT')) return 'Не удалось найти основной контент страницы.';
  if (message.includes(RESOURCE_LIMIT_ERROR)) {
    return 'Страница слишком большая для безопасной обработки.';
  }
  if (message.includes('Cannot access contents of the page')) {
    return 'Браузер не разрешил доступ к этой странице.';
  }
  if (message.includes('UNSUPPORTED_PAGE')) {
    return 'Эта страница не поддерживается.';
  }
  if (message.includes('No tab with id') || message.includes('tab was closed')) {
    return 'Вкладка закрыта или больше недоступна.';
  }
  if (message.includes('OFFSCREEN_NOT_READY')) {
    return 'Не удалось подготовить скачивание. Повторите попытку.';
  }
  return message || 'Не удалось скачать Markdown.';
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

async function downloadThroughOffscreen(
  content: string,
  filename: string,
): Promise<number> {
  await ensureOffscreenDocument();
  let blobUrl = '';
  try {
    const response = await chrome.runtime.sendMessage<
      OffscreenCreateBlobMessage,
      OffscreenCreateBlobResponse
    >({
      type: 'create-markdown-blob',
      content,
    });
    if (!response?.ok) {
      throw new Error(response?.error || 'Не удалось создать скачивание.');
    }
    if (!response.blobUrl) {
      throw new Error('Не удалось создать Blob URL.');
    }
    blobUrl = response.blobUrl;
    return await chrome.downloads.download({
      url: blobUrl,
      filename,
      saveAs: false,
      conflictAction: 'uniquify',
    });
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
function enqueueOffscreenDownload(content: string, filename: string): Promise<number> {
  const task = offscreenDownloadQueue.then(() =>
    downloadThroughOffscreen(content, filename),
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
    throw new Error('Эта страница не поддерживается. Откройте обычную страницу по адресу http(s).');
  }

  const result = await processTab(tab.id, mode, frameId);
  const settings = await loadExportSettings();
  const filename = outputPath(result.metadata, settings);
  await enqueueOffscreenDownload(buildMarkdownFile(result), filename);
  return { result, filename };
}

async function handleQuickDownload(
  tab: chrome.tabs.Tab | undefined,
  mode: 'page' | 'selection',
  frameId?: number,
): Promise<void> {
  try {
    const { filename } = await processAndDownload(tab, mode, frameId);
    notify('Page to Markdown', mode === 'selection'
      ? `Выделение сохранено: ${filename}`
      : `Страница сохранена: ${filename}`);
  } catch (error) {
    notify('Page to Markdown', displayError(error));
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
  return tab?.title?.trim() || url || (tab?.id ? `Вкладка ${tab.id}` : 'Вкладка');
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
): Promise<BatchReportItem> {
  let tab: chrome.tabs.Tab | undefined;
  try {
    tab = await chrome.tabs.get(tabId);
    const tabUrl = tab.url ?? '';
    if (!isSupportedPage(tabUrl)) throw new Error('UNSUPPORTED_PAGE');
    if (tab.status === 'loading') throw new Error('PAGE_LOADING');

    const result = await processTab(tabId);
    const filename = outputPath(result.metadata, {
      ...settings,
      subfolder: settings.batchSubfolder,
    });
    await enqueueOffscreenDownload(buildMarkdownFile(result), filename);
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
    };
  }
}

async function runBatchExport(state: BatchJobState): Promise<void> {
  const tabIds = state.tabIds;
  const settings = state.settings;
  const items = state.items;
  let nextIndex = state.nextIndex;
  let completed = state.completed;
  let succeeded = state.succeeded;
  let failed = state.failed;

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

      const item = await processBatchItem(tabIds[index] as number, settings);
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

  const report: BatchReport = {
    jobId: state.jobId,
    createdAt: state.createdAt,
    total: tabIds.length,
    succeeded,
    failed,
    items: items.filter((item): item is BatchReportItem => Boolean(item)),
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
    'Пакетный экспорт завершён',
    `Успешно: ${report.succeeded}. Проблемных: ${report.failed}.`,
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
      notify('Пакетный экспорт', displayError(error));
    })
    .finally(() => {
      activeBatchJob = null;
    });
}

async function resumeActiveBatchExport(): Promise<void> {
  if (activeBatchJob || batchResumeInFlight) return;
  batchResumeInFlight = true;
  try {
    const state = await loadActiveBatchJob();
    if (!state) {
      await clearBatchAlarm();
      return;
    }
    if (state.nextIndex >= state.tabIds.length) {
      await clearActiveBatchJob();
      await clearBatchAlarm();
      return;
    }
    activeBatchJob = runBatchExport(state)
      .catch((error) => {
        notify('Пакетный экспорт', displayError(error));
      })
      .finally(() => {
        activeBatchJob = null;
      });
  } finally {
    batchResumeInFlight = false;
  }
}

async function startBatchExport(tabIds: number[]): Promise<BatchStartResponse> {
  const normalizedTabIds = normalizeBatchTabIds(tabIds);
  if (!normalizedTabIds.length) {
    return { ok: false, error: 'Выберите хотя бы одну вкладку.' };
  }
  if (activeBatchJob || batchStartInFlight || batchResumeInFlight) {
    return { ok: false, error: 'Пакетный экспорт уже выполняется.' };
  }

  batchStartInFlight = true;

  try {
    try {
      const hasPermission = await chrome.permissions.contains({
        origins: [...BATCH_HOST_ORIGINS],
      });
      if (!hasPermission) {
        return { ok: false, error: 'Сначала разрешите доступ к обычным сайтам.' };
      }
    } catch {
      return { ok: false, error: 'Не удалось проверить разрешение на доступ к сайтам.' };
    }

    const storedJob = await loadActiveBatchJob();
    if (storedJob && storedJob.nextIndex < storedJob.tabIds.length) {
      void resumeActiveBatchExport();
      return { ok: false, error: 'Пакетный экспорт уже выполняется.' };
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
  await new Promise<void>((resolve) => {
    chrome.contextMenus.removeAll(() => resolve());
  });
  chrome.contextMenus.create({
    id: PAGE_MENU_ID,
    title: 'Скачать страницу как Markdown',
    contexts: ['page'],
  });
  chrome.contextMenus.create({
    id: SELECTION_MENU_ID,
    title: 'Скачать выделение как Markdown',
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
