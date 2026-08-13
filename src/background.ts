/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { buildMarkdownFile, outputPath } from './shared/export';
import {
  loadExportSettings,
} from './shared/settings';
import {
  isSupportedPage,
  processTab,
} from './shared/tab-processing';
import { RESOURCE_LIMIT_ERROR } from './shared/limits';
import type {
  OffscreenDownloadMessage,
  OffscreenDownloadResponse,
} from './shared/messages';
import type { ProcessedPage } from './shared/types';

const PAGE_MENU_ID = 'download-page-markdown';
const SELECTION_MENU_ID = 'download-selection-markdown';
const COMMAND_ID = 'download-page-markdown';
const OFFSCREEN_URL = 'offscreen.html';
const NOTIFICATION_ICON = 'icon.png';
let contextMenusPromise: Promise<void> | null = null;
let quickDownloadQueue: Promise<void> = Promise.resolve();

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
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification: 'Create a Blob URL for downloading generated Markdown.',
  });
}

async function downloadThroughOffscreen(
  content: string,
  filename: string,
): Promise<number> {
  await ensureOffscreenDocument();
  try {
    const response = await chrome.runtime.sendMessage<
      OffscreenDownloadMessage,
      OffscreenDownloadResponse
    >({
      type: 'download-markdown',
      content,
      filename,
    });
    if (!response?.ok) {
      throw new Error(response?.error || 'Не удалось создать скачивание.');
    }
    if (response.downloadId === undefined) {
      throw new Error('Не удалось получить идентификатор скачивания.');
    }
    return response.downloadId;
  } finally {
    if (await chrome.offscreen.hasDocument()) {
      await chrome.offscreen.closeDocument();
    }
  }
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
  await downloadThroughOffscreen(buildMarkdownFile(result), filename);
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
});
void createContextMenus();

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
