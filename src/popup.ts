/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { buildMarkdownFile, outputPath } from './shared/export';
import {
  filenameTokenValues,
  loadExportSettings,
  saveExportSettings,
  validateFilenameTemplate,
  validateSubfolder,
} from './shared/settings';
import {
  NO_SELECTION_ERROR,
  PAGE_LOADING_ERROR,
  isSupportedPage,
  getTabSelectionState,
  processTab,
} from './shared/tab-processing';
import { markdownPreview } from './shared/markdown';
import { RESOURCE_LIMIT_ERROR } from './shared/limits';
import type { ExportSettings, ProcessedPage } from './shared/types';

const status = requiredElement<HTMLParagraphElement>('#status');
const resultSection = requiredElement<HTMLElement>('#result-section');
const characterCount = requiredElement<HTMLSpanElement>('#character-count');
const headingCount = requiredElement<HTMLSpanElement>('#heading-count');
const preview = requiredElement<HTMLPreElement>('#preview');
const downloadButton = requiredElement<HTMLButtonElement>('#download-button');
const copyButton = requiredElement<HTMLButtonElement>('#copy-button');
const selectionButton = requiredElement<HTMLButtonElement>('#selection-button');
const retryButton = requiredElement<HTMLButtonElement>('#retry-button');
const templateInput = requiredElement<HTMLInputElement>('#filename-template');
const subfolderInput = requiredElement<HTMLInputElement>('#subfolder');
const filenameError = requiredElement<HTMLParagraphElement>('#filename-error');
const subfolderError = requiredElement<HTMLParagraphElement>('#subfolder-error');
const saveSettingsButton = requiredElement<HTMLButtonElement>('#save-settings-button');
const settingsStatus = requiredElement<HTMLParagraphElement>('#settings-status');
const shortcutValue = requiredElement<HTMLSpanElement>('#shortcut-value');
const shortcutButton = requiredElement<HTMLButtonElement>('#shortcut-button');
const tokenSlug = requiredElement<HTMLElement>('#token-slug');
const tokenTitle = requiredElement<HTMLElement>('#token-title');
const tokenDomain = requiredElement<HTMLElement>('#token-domain');
const tokenDate = requiredElement<HTMLElement>('#token-date');
const filenamePreview = requiredElement<HTMLElement>('#filename-preview');

let currentTab: chrome.tabs.Tab | null = null;
let pageResult: ProcessedPage | null = null;
let settings: ExportSettings = {
  version: 1,
  filenameTemplate: '{slug}.md',
  subfolder: '',
};
let busy = false;

function requiredElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Popup UI is incomplete: ${selector}`);
  return element;
}

function setMessage(
  element: HTMLElement,
  message: string,
  state: 'idle' | 'success' | 'error' = 'idle',
): void {
  element.textContent = message;
  if (state === 'idle') element.removeAttribute('data-state');
  else element.dataset.state = state;
}

function setStatus(message: string, state: 'idle' | 'success' | 'error' = 'idle'): void {
  setMessage(status, message, state);
}

function setActionsEnabled(enabled: boolean): void {
  downloadButton.disabled = !enabled;
  copyButton.disabled = !enabled;
  selectionButton.disabled = !enabled;
}

function mapError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes(PAGE_LOADING_ERROR)) {
    return 'Страница ещё загружается. Повторите попытку.';
  }
  if (message.includes(NO_SELECTION_ERROR)) {
    return 'Сначала выделите фрагмент страницы.';
  }
  if (message.includes('Cannot access contents of the page')) {
    return 'Браузер не разрешил доступ к этой странице.';
  }
  if (message.includes('NO_CONTENT')) {
    return 'Не удалось найти основной контент страницы.';
  }
  if (message.includes(RESOURCE_LIMIT_ERROR)) {
    return 'Страница слишком большая для безопасной обработки.';
  }
  if (message.includes('PROCESSOR_')) {
    return 'Не удалось обработать страницу. Попробуйте повторить.';
  }
  return message || 'Неизвестная ошибка.';
}

function renderResult(result: ProcessedPage): void {
  pageResult = result;
  characterCount.textContent = `${result.stats.characters.toLocaleString('ru-RU')} символов`;
  headingCount.textContent = `${result.stats.headings.toLocaleString('ru-RU')} заголовков`;
  preview.textContent = markdownPreview(buildMarkdownFile(result));
  renderFilenameTokens(result);
  resultSection.hidden = false;
  setActionsEnabled(true);
}

function renderFilenameTokens(result: ProcessedPage | null): void {
  if (!result) {
    tokenSlug.textContent = '—';
    tokenTitle.textContent = '—';
    tokenDomain.textContent = '—';
    tokenDate.textContent = '—';
    filenamePreview.textContent = '—';
    return;
  }

  const values = filenameTokenValues(result.metadata);
  tokenSlug.textContent = values.slug || '—';
  tokenTitle.textContent = values.title || '—';
  tokenDomain.textContent = values.domain || '—';
  tokenDate.textContent = values.date;
  updateFilenamePreview();
}

function updateFilenamePreview(): void {
  if (!pageResult) {
    filenamePreview.textContent = '—';
    return;
  }
  const validation = validateFilenameTemplate(templateInput.value);
  if (validation.error) {
    filenamePreview.textContent = '—';
    setMessage(filenameError, validation.error, 'error');
    return;
  }
  setMessage(filenameError, '');
  const subfolder = validateSubfolder(subfolderInput.value);
  if (subfolder.error) {
    filenamePreview.textContent = '—';
    setMessage(subfolderError, subfolder.error, 'error');
    return;
  }
  setMessage(subfolderError, '');
  filenamePreview.textContent = outputPath(pageResult.metadata, {
    version: 1,
    filenameTemplate: validation.value ?? settings.filenameTemplate,
    subfolder: subfolder.value ?? '',
  });
}

async function getActiveTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !isSupportedPage(tab.url)) {
    throw new Error('Эта страница не поддерживается. Откройте обычную страницу по адресу http(s).');
  }
  if (tab.status === 'loading') throw new Error(PAGE_LOADING_ERROR);
  return tab;
}

async function loadPreview(): Promise<void> {
  if (busy) return;
  busy = true;
  currentTab = null;
  pageResult = null;
  retryButton.hidden = true;
  resultSection.hidden = true;
  setActionsEnabled(false);
  setStatus('Подготавливаю страницу…');

  try {
    const tab = await getActiveTab();
    currentTab = tab;
    const processed = await processTab(tab.id as number);
    renderResult(processed);
    setStatus('Готово. Результат можно скачать или скопировать.', 'success');
  } catch (error) {
    setStatus(mapError(error), 'error');
    retryButton.hidden = false;
  } finally {
    busy = false;
  }
}

function currentDocumentContent(result: ProcessedPage): string {
  return buildMarkdownFile(result);
}

function selectedPath(result: ProcessedPage): string {
  return outputPath(result.metadata, settings);
}

async function downloadMarkdown(content: string, filename: string): Promise<void> {
  const blobUrl = URL.createObjectURL(
    new Blob([content], { type: 'text/markdown;charset=utf-8' }),
  );
  try {
    await chrome.downloads.download({
      url: blobUrl,
      filename,
      saveAs: false,
      conflictAction: 'uniquify',
    });
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
  }
}

async function handleDownload(): Promise<void> {
  if (!pageResult || !currentTab || busy) return;
  busy = true;
  setActionsEnabled(false);
  setStatus('Сохраняю Markdown…');
  try {
    const content = currentDocumentContent(pageResult);
    const filename = selectedPath(pageResult);
    await downloadMarkdown(content, filename);
    setStatus(`Готово: ${filename}`, 'success');
  } catch (error) {
    setStatus(mapError(error), 'error');
  } finally {
    busy = false;
    setActionsEnabled(Boolean(pageResult));
  }
}

async function handleCopy(): Promise<void> {
  if (!pageResult || busy) return;
  busy = true;
  setActionsEnabled(false);
  try {
    await navigator.clipboard.writeText(currentDocumentContent(pageResult));
    setStatus('Markdown скопирован в буфер обмена.', 'success');
  } catch {
    setStatus('Не удалось скопировать Markdown. Разрешите доступ к буферу обмена.', 'error');
  } finally {
    busy = false;
    setActionsEnabled(Boolean(pageResult));
  }
}

async function handleSelectionDownload(): Promise<void> {
  if (!currentTab || busy) return;
  busy = true;
  setActionsEnabled(false);
  setStatus('Обрабатываю выделение…');
  try {
    const selectionState = await getTabSelectionState(currentTab.id as number);
    if (!selectionState.hasSelection) {
      throw new Error(NO_SELECTION_ERROR);
    }
    const result = await processTab(currentTab.id as number, 'selection');
    const filename = selectedPath(result);
    await downloadMarkdown(currentDocumentContent(result), filename);
    setStatus(`Выделение сохранено: ${filename}`, 'success');
  } catch (error) {
    setStatus(mapError(error), 'error');
  } finally {
    busy = false;
    setActionsEnabled(Boolean(pageResult));
  }
}

function clearFieldErrors(): void {
  setMessage(filenameError, '');
  setMessage(subfolderError, '');
}

async function handleSaveSettings(): Promise<void> {
  clearFieldErrors();
  const template = validateFilenameTemplate(templateInput.value);
  const subfolder = validateSubfolder(subfolderInput.value);
  if (template.error || subfolder.error) {
    if (template.error) setMessage(filenameError, template.error, 'error');
    if (subfolder.error) setMessage(subfolderError, subfolder.error, 'error');
    setMessage(settingsStatus, 'Исправьте настройки и попробуйте снова.', 'error');
    return;
  }

  const nextSettings: ExportSettings = {
    version: 1,
    filenameTemplate: template.value ?? '{slug}.md',
    subfolder: subfolder.value ?? '',
  };
  try {
    await saveExportSettings(nextSettings);
    settings = nextSettings;
    updateFilenamePreview();
    setMessage(settingsStatus, 'Настройки сохранены.', 'success');
  } catch {
    setMessage(settingsStatus, 'Не удалось сохранить настройки.', 'error');
  }
}

async function loadShortcut(): Promise<void> {
  try {
    const commands = await chrome.commands.getAll();
    const command = commands.find((item) => item.name === 'download-page-markdown');
    shortcutValue.textContent = command?.shortcut || 'Не назначена';
  } catch {
    shortcutValue.textContent = 'Недоступна';
  }
}

async function openShortcutSettings(): Promise<void> {
  await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
}

async function initialize(): Promise<void> {
  settings = await loadExportSettings();
  templateInput.value = settings.filenameTemplate;
  subfolderInput.value = settings.subfolder;
  await loadShortcut();
  await loadPreview();

}

downloadButton.addEventListener('click', () => void handleDownload());
copyButton.addEventListener('click', () => void handleCopy());
selectionButton.addEventListener('click', () => void handleSelectionDownload());
retryButton.addEventListener('click', () => void loadPreview());
saveSettingsButton.addEventListener('click', () => void handleSaveSettings());
shortcutButton.addEventListener('click', () => void openShortcutSettings());
templateInput.addEventListener('input', () => updateFilenamePreview());
subfolderInput.addEventListener('input', () => updateFilenamePreview());
void initialize();
