/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { buildMarkdownFile, outputPath } from './shared/export';
import {
  BATCH_HOST_ORIGINS,
  BATCH_MAX_TABS,
  LAST_BATCH_REPORT_KEY,
  normalizeBatchReport,
  normalizeBatchTabIds,
} from './shared/batch';
import {
  filenameTokenValues,
  loadExportSettings,
  normalizeBatchOutput,
  saveExportSettings,
  validateFilenameTemplate,
  validateSubfolder,
} from './shared/settings';
import {
  NO_SELECTION_ERROR,
  UNSUPPORTED_PAGE_ERROR,
  isSupportedPage,
  getTabSelectionState,
  processTab,
} from './shared/tab-processing';
import { errorMessageKey } from './shared/errors';
import {
  formatNumber,
  getLanguagePreference,
  initializeI18n,
  localizeDocument,
  normalizeLanguagePreference,
  saveLanguagePreference,
  t,
} from './shared/i18n';
import { markdownPreview } from './shared/markdown';
import type {
  BatchCompleteMessage,
  BatchProgressMessage,
  BatchStartMessage,
  BatchStartResponse,
} from './shared/messages';
import type { BatchReport, ExportSettings, ProcessedPage } from './shared/types';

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
const batchSubfolderInput = requiredElement<HTMLInputElement>('#batch-subfolder');
const batchSubfolderError = requiredElement<HTMLParagraphElement>('#batch-subfolder-error');
const languageSelect = requiredElement<HTMLSelectElement>('#language-select');
const saveSettingsButton = requiredElement<HTMLButtonElement>('#save-settings-button');
const settingsStatus = requiredElement<HTMLParagraphElement>('#settings-status');
const shortcutValue = requiredElement<HTMLSpanElement>('#shortcut-value');
const shortcutButton = requiredElement<HTMLButtonElement>('#shortcut-button');
const tokenSlug = requiredElement<HTMLElement>('#token-slug');
const tokenTitle = requiredElement<HTMLElement>('#token-title');
const tokenDomain = requiredElement<HTMLElement>('#token-domain');
const tokenDate = requiredElement<HTMLElement>('#token-date');
const filenamePreview = requiredElement<HTMLElement>('#filename-preview');
const batchPermissionMessage = requiredElement<HTMLParagraphElement>('#batch-permission-message');
const batchPermissionButton = requiredElement<HTMLButtonElement>('#batch-permission-button');
const batchRefreshButton = requiredElement<HTMLButtonElement>('#batch-refresh-button');
const batchPicker = requiredElement<HTMLElement>('#batch-picker');
const batchSelectAll = requiredElement<HTMLInputElement>('#batch-select-all');
const batchTabsContainer = requiredElement<HTMLElement>('#batch-tabs');
const batchSelectionStatus = requiredElement<HTMLParagraphElement>('#batch-selection-status');
const batchOutputMode = requiredElement<HTMLSelectElement>('#batch-output-mode');
const batchOutputStatus = requiredElement<HTMLParagraphElement>('#batch-output-status');
const batchStartButton = requiredElement<HTMLButtonElement>('#batch-start-button');
const batchProgress = requiredElement<HTMLElement>('#batch-progress');
const batchProgressText = requiredElement<HTMLSpanElement>('#batch-progress-text');
const batchProgressPercent = requiredElement<HTMLSpanElement>('#batch-progress-percent');
const batchProgressBar = requiredElement<HTMLProgressElement>('#batch-progress-bar');
const batchReport = requiredElement<HTMLElement>('#batch-report');
const batchReportSummary = requiredElement<HTMLParagraphElement>('#batch-report-summary');
const batchReportFile = requiredElement<HTMLParagraphElement>('#batch-report-file');
const batchReportList = requiredElement<HTMLUListElement>('#batch-report-list');

let currentTab: chrome.tabs.Tab | null = null;
let pageResult: ProcessedPage | null = null;
let settings: ExportSettings = {
  version: 1,
  filenameTemplate: '{slug}.md',
  subfolder: '',
  batchSubfolder: 'batch',
  batchOutput: 'separate',
};
let busy = false;
let batchRunning = false;
let batchJobId: string | null = null;
let batchTabs: chrome.tabs.Tab[] = [];
let selectedBatchTabIds = new Set<number>();
let lastBatchReport: BatchReport | null = null;
let batchOutputSaveQueue: Promise<void> = Promise.resolve();
let batchOutputSaveInFlight: Promise<void> | null = null;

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
  const canUsePageActions = enabled && !batchRunning;
  downloadButton.disabled = !canUsePageActions;
  copyButton.disabled = !canUsePageActions;
  selectionButton.disabled = !canUsePageActions;
  saveSettingsButton.disabled = !enabled || batchRunning;
}

function mapError(error: unknown): string {
  return t(errorMessageKey(error));
}

function renderResult(result: ProcessedPage): void {
  pageResult = result;
  characterCount.textContent = t('charactersCount', [formatNumber(result.stats.characters)]);
  headingCount.textContent = t('headingsCount', [formatNumber(result.stats.headings)]);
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
    setMessage(filenameError, t(validation.error), 'error');
    return;
  }
  setMessage(filenameError, '');
  const subfolder = validateSubfolder(subfolderInput.value);
  if (subfolder.error) {
    filenamePreview.textContent = '—';
    setMessage(subfolderError, t(subfolder.error), 'error');
    return;
  }
  setMessage(subfolderError, '');
  filenamePreview.textContent = outputPath(pageResult.metadata, {
    version: 1,
    filenameTemplate: validation.value ?? settings.filenameTemplate,
    subfolder: subfolder.value ?? '',
    batchSubfolder: settings.batchSubfolder,
    batchOutput: settings.batchOutput,
  });
}

function updateBatchSubfolderFeedback(): void {
  const result = validateSubfolder(batchSubfolderInput.value);
  setMessage(batchSubfolderError, result.error ? t(result.error) : '');
}

function renderBatchSelectionState(): void {
  const selectedCount = selectedBatchTabIds.size;
  batchSelectionStatus.textContent = t('selectedCount', [
    formatNumber(selectedCount),
    formatNumber(batchTabs.length),
  ]);
  batchSelectAll.checked = batchTabs.length > 0 && selectedCount === batchTabs.length;
  batchSelectAll.indeterminate = selectedCount > 0 && selectedCount < batchTabs.length;
  batchStartButton.disabled = batchRunning || selectedCount === 0;
}

function setBatchControlsEnabled(enabled: boolean): void {
  batchPermissionButton.disabled = !enabled;
  batchRefreshButton.disabled = !enabled;
  batchSelectAll.disabled = !enabled || batchTabs.length === 0;
  batchOutputMode.disabled = !enabled;
  batchStartButton.disabled = !enabled || selectedBatchTabIds.size === 0;
  batchTabsContainer
    .querySelectorAll<HTMLInputElement>('input[data-batch-tab-id]')
    .forEach((checkbox) => {
      checkbox.disabled = !enabled;
    });
}

function renderBatchTabs(): void {
  batchTabsContainer.replaceChildren();
  if (!batchTabs.length) {
    const empty = document.createElement('p');
    empty.className = 'field-help';
    empty.textContent = t('batchNoTabs');
    batchTabsContainer.append(empty);
    renderBatchSelectionState();
    return;
  }

  for (const tab of batchTabs) {
    if (typeof tab.id !== 'number') continue;
    const row = document.createElement('label');
    row.className = 'batch-tab-row';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.batchTabId = String(tab.id);
    checkbox.checked = selectedBatchTabIds.has(tab.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selectedBatchTabIds.add(tab.id as number);
      else selectedBatchTabIds.delete(tab.id as number);
      renderBatchSelectionState();
    });

    const favicon = document.createElement('img');
    favicon.className = 'batch-tab-favicon';
    favicon.alt = '';
    favicon.setAttribute('aria-hidden', 'true');
    const faviconUrl = tab.favIconUrl ?? '';
    if (/^(?:https?:\/\/|data:image\/|chrome-extension:\/\/)/iu.test(faviconUrl)) {
      favicon.src = faviconUrl;
    } else {
      favicon.hidden = true;
    }
    favicon.addEventListener('error', () => {
      favicon.hidden = true;
    });

    const text = document.createElement('span');
    text.className = 'batch-tab-text';
    const title = document.createElement('span');
    title.className = 'batch-tab-title';
    title.textContent = tab.title?.trim() || tab.url || t('tabFallback', [tab.id]);
    const url = document.createElement('span');
    url.className = 'batch-tab-url';
    url.textContent = tab.url ?? '';
    text.append(title, url);
    row.append(checkbox, favicon, text);
    batchTabsContainer.append(row);
  }
  renderBatchSelectionState();
}

async function refreshBatchTabs(): Promise<void> {
  if (batchRunning) return;
  batchRefreshButton.disabled = true;
  try {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    batchTabs = tabs
      .filter((tab) => typeof tab.id === 'number' && isSupportedPage(tab.url))
      .sort((left, right) => (left.index ?? 0) - (right.index ?? 0))
      .slice(0, BATCH_MAX_TABS);
    const availableIds = new Set(
      batchTabs.flatMap((tab) => (typeof tab.id === 'number' ? [tab.id] : [])),
    );
    selectedBatchTabIds = new Set(
      [...selectedBatchTabIds].filter((tabId) => availableIds.has(tabId)),
    );
    renderBatchTabs();
    batchPermissionMessage.textContent = batchTabs.length
      ? t('batchChooseTabs')
      : t('batchNoTabs');
  } catch {
    batchTabs = [];
    selectedBatchTabIds.clear();
    renderBatchTabs();
    setMessage(batchPermissionMessage, t('batchListError'), 'error');
  } finally {
    batchRefreshButton.disabled = batchRunning;
    setBatchControlsEnabled(!batchRunning);
  }
}

function showBatchPermissionState(granted: boolean): void {
  batchPermissionButton.hidden = granted;
  batchRefreshButton.hidden = !granted;
  batchPicker.hidden = !granted;
  if (!granted) {
    batchPermissionMessage.textContent = t('batchPermissionRequired');
  }
}

async function loadBatchAccess(): Promise<void> {
  try {
    const granted = await chrome.permissions.contains({
      origins: [...BATCH_HOST_ORIGINS],
    });
    showBatchPermissionState(granted);
    if (granted) await refreshBatchTabs();
  } catch {
    showBatchPermissionState(false);
    setMessage(batchPermissionMessage, t('batchPermissionCheckError'), 'error');
  }
}

async function requestBatchAccess(): Promise<void> {
  if (batchRunning) return;
  batchPermissionButton.disabled = true;
  try {
    // Keep this API call directly in the click handler to preserve the browser gesture.
    const granted = await chrome.permissions.request({
      origins: [...BATCH_HOST_ORIGINS],
    });
    if (!granted) {
      setMessage(batchPermissionMessage, t('batchAccessCancelled'), 'error');
      return;
    }
    showBatchPermissionState(true);
    await refreshBatchTabs();
  } catch {
    setMessage(batchPermissionMessage, t('batchAccessError'), 'error');
  } finally {
    batchPermissionButton.disabled = false;
    setBatchControlsEnabled(!batchRunning);
  }
}

function renderBatchProgress(message: BatchProgressMessage): void {
  const total = Math.max(1, message.total);
  const completed = Math.min(total, Math.max(0, message.completed));
  const percent = Math.round((completed / total) * 100);
  batchProgress.hidden = false;
  batchProgressBar.max = total;
  batchProgressBar.value = completed;
  batchProgressText.textContent = t('processedCount', [
    formatNumber(completed),
    formatNumber(message.total),
  ]);
  batchProgressPercent.textContent = `${percent}%`;
}

function renderBatchReport(report: BatchReport): void {
  lastBatchReport = report;
  batchReport.hidden = false;
  batchReportSummary.textContent = t('batchSummary', [
    formatNumber(report.succeeded),
    formatNumber(report.failed),
    formatNumber(report.total),
  ]);
  if (report.outputFile) {
    batchReportFile.textContent = t('fileLabel', [report.outputFile]);
  } else {
    batchReportFile.textContent = '';
  }
  batchReportList.replaceChildren();

  for (const item of report.items) {
    const row = document.createElement('li');
    row.className = 'batch-report-item';
    row.dataset.state = item.ok ? 'success' : 'error';

    const mark = document.createElement('span');
    mark.className = 'batch-report-mark';
    mark.textContent = item.ok ? '✓' : '×';
    mark.setAttribute('aria-hidden', 'true');

    const details = document.createElement('div');
    const title = document.createElement('span');
    title.className = 'batch-report-title';
    title.textContent = item.title || item.url || t('tabFallback', [item.tabId]);
    const url = document.createElement('span');
    url.className = 'batch-report-url';
    url.textContent = item.url || t('urlUnavailable');
    details.append(title, url);
    if (item.ok && item.filename) {
      const filename = document.createElement('span');
      filename.className = 'batch-report-detail';
      filename.textContent = t('fileLabel', [item.filename]);
      details.append(filename);
    } else if (item.error) {
      const error = document.createElement('span');
      error.className = 'batch-report-detail';
      error.textContent = item.errorKey ? t(item.errorKey) : item.error;
      details.append(error);
    }
    row.append(mark, details);
    batchReportList.append(row);
  }
}

async function loadLastBatchReport(): Promise<void> {
  try {
    const stored = await chrome.storage.local.get(LAST_BATCH_REPORT_KEY);
    const report = normalizeBatchReport(stored[LAST_BATCH_REPORT_KEY]);
    if (report) renderBatchReport(report);
  } catch {
    // A missing or unavailable report should not prevent the page export UI.
  }
}

function handleBatchProgress(message: BatchProgressMessage): void {
  if (!batchJobId || message.jobId !== batchJobId) return;
  renderBatchProgress(message);
  setStatus(t('batchProgressStatus', [
    formatNumber(message.completed),
    formatNumber(message.total),
  ]));
}

function handleBatchComplete(message: BatchCompleteMessage): void {
  if (batchJobId && message.jobId !== batchJobId) return;
  batchJobId = null;
  batchRunning = false;
  batchProgress.hidden = true;
  renderBatchReport(message.report);
  renderBatchSelectionState();
  setActionsEnabled(Boolean(pageResult));
  setStatus(t('batchCompleteStatus', [
    formatNumber(message.report.succeeded),
    formatNumber(message.report.failed),
  ]), message.report.failed ? 'error' : 'success');
}

async function handleStartBatch(): Promise<void> {
  if (batchRunning) return;

  // The output selector persists asynchronously. Wait for the latest write
  // before the service worker loads settings, otherwise a fast click can
  // start the job with the previous "separate" mode.
  if (batchOutputSaveInFlight) {
    try {
      await batchOutputSaveInFlight;
    } catch {
      setMessage(batchOutputStatus, t('settingsSaveError'), 'error');
      return;
    }
  }

  const tabIds = normalizeBatchTabIds([...selectedBatchTabIds]);
  if (!tabIds.length) {
    setMessage(batchPermissionMessage, t('batchNoSelection'), 'error');
    return;
  }

  batchRunning = true;
  batchJobId = null;
  setActionsEnabled(false);
  setBatchControlsEnabled(false);
  renderBatchProgress({
    type: 'batch-progress',
    jobId: '',
    completed: 0,
    total: tabIds.length,
    succeeded: 0,
    failed: 0,
  });
  setStatus(t('startBatchStatus', [formatNumber(tabIds.length)]));

  try {
    const response = await chrome.runtime.sendMessage<BatchStartMessage, BatchStartResponse>({
      type: 'batch-start',
      tabIds,
    });
    if (!response?.ok || !response.jobId) {
      setStatus(response?.error || t('batchStartError'), 'error');
      batchRunning = false;
      batchJobId = null;
      batchProgress.hidden = true;
      setBatchControlsEnabled(true);
      setActionsEnabled(Boolean(pageResult));
      return;
    }
    batchJobId = response.jobId;
    setStatus(t('batchStarted'));
  } catch (error) {
    batchRunning = false;
    batchJobId = null;
    batchProgress.hidden = true;
    setBatchControlsEnabled(true);
    setActionsEnabled(Boolean(pageResult));
    setStatus(mapError(error), 'error');
  }
}

async function getActiveTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !isSupportedPage(tab.url)) {
    throw new Error(UNSUPPORTED_PAGE_ERROR);
  }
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
  setStatus(t('statusPreparing'));

  try {
    const tab = await getActiveTab();
    currentTab = tab;
    const processed = await processTab(tab.id as number);
    renderResult(processed);
    setStatus(t('statusReady'), 'success');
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
  setStatus(t('statusSaving'));
  try {
    const content = currentDocumentContent(pageResult);
    const filename = selectedPath(pageResult);
    await downloadMarkdown(content, filename);
    setStatus(t('statusDone', [filename]), 'success');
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
    setStatus(t('copySuccess'), 'success');
  } catch {
    setStatus(t('copyError'), 'error');
  } finally {
    busy = false;
    setActionsEnabled(Boolean(pageResult));
  }
}

async function handleSelectionDownload(): Promise<void> {
  if (!currentTab || busy) return;
  busy = true;
  setActionsEnabled(false);
  setStatus(t('selectionProcessing'));
  try {
    const selectionState = await getTabSelectionState(currentTab.id as number);
    if (!selectionState.hasSelection) {
      throw new Error(NO_SELECTION_ERROR);
    }
    const result = await processTab(currentTab.id as number, 'selection');
    const filename = selectedPath(result);
    await downloadMarkdown(currentDocumentContent(result), filename);
    setStatus(t('selectionSaved', [filename]), 'success');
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
  setMessage(batchSubfolderError, '');
}

async function handleSaveSettings(): Promise<void> {
  clearFieldErrors();
  const template = validateFilenameTemplate(templateInput.value);
  const subfolder = validateSubfolder(subfolderInput.value);
  const batchSubfolder = validateSubfolder(batchSubfolderInput.value);
  if (template.error || subfolder.error || batchSubfolder.error) {
    if (template.error) setMessage(filenameError, t(template.error), 'error');
    if (subfolder.error) setMessage(subfolderError, t(subfolder.error), 'error');
    if (batchSubfolder.error) setMessage(batchSubfolderError, t(batchSubfolder.error), 'error');
    setMessage(settingsStatus, t('settingsFixErrors'), 'error');
    return;
  }

  const nextSettings: ExportSettings = {
    version: 1,
    filenameTemplate: template.value ?? '{slug}.md',
    subfolder: subfolder.value ?? '',
    batchSubfolder: batchSubfolder.value ?? 'batch',
    // The output mode select saves itself immediately on change.
    batchOutput: settings.batchOutput,
  };
  const nextLanguage = normalizeLanguagePreference(languageSelect.value);
  try {
    await Promise.all([
      saveExportSettings(nextSettings),
      saveLanguagePreference(nextLanguage),
    ]);
    settings = nextSettings;
    languageSelect.value = nextLanguage;
    localizeDocument();
    if (pageResult) renderResult(pageResult);
    renderBatchSelectionState();
    if (lastBatchReport) renderBatchReport(lastBatchReport);
    updateFilenamePreview();
    setMessage(settingsStatus, t('settingsSaved'), 'success');
    setStatus(t('languageUpdated'), 'success');
  } catch {
    setMessage(settingsStatus, t('settingsSaveError'), 'error');
  }
}

async function loadShortcut(): Promise<void> {
  try {
    const commands = await chrome.commands.getAll();
    const command = commands.find((item) => item.name === 'download-page-markdown');
    shortcutValue.textContent = command?.shortcut || t('shortcutNotAssigned');
  } catch {
    shortcutValue.textContent = t('shortcutUnavailable');
  }
}

async function openShortcutSettings(): Promise<void> {
  await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
}

async function handleBatchOutputChange(): Promise<void> {
  if (batchRunning) return;
  const mode = normalizeBatchOutput(batchOutputMode.value);
  const nextSettings = { ...settings, batchOutput: mode };
  const previousSaveQueue = batchOutputSaveQueue;
  const savePromise = previousSaveQueue.then(() => saveExportSettings(nextSettings));
  batchOutputSaveQueue = savePromise.catch(() => undefined);
  batchOutputSaveInFlight = savePromise;
  settings = nextSettings;
  batchStartButton.disabled = true;

  try {
    await savePromise;
    setMessage(batchOutputStatus, t('batchOutputSaved'), 'success');
  } catch {
    // Do not roll back a newer selection that is already waiting in the
    // serialized queue.
    if (batchOutputSaveInFlight === savePromise) {
      settings = await loadExportSettings();
      batchOutputMode.value = settings.batchOutput;
    }
    setMessage(batchOutputStatus, t('settingsSaveError'), 'error');
  } finally {
    if (batchOutputSaveInFlight === savePromise) {
      batchOutputSaveInFlight = null;
      renderBatchSelectionState();
    }
  }
}

async function initialize(): Promise<void> {
  await initializeI18n();
  localizeDocument();
  settings = await loadExportSettings();
  languageSelect.value = getLanguagePreference();
  templateInput.value = settings.filenameTemplate;
  subfolderInput.value = settings.subfolder;
  batchSubfolderInput.value = settings.batchSubfolder;
  batchOutputMode.value = settings.batchOutput;
  updateBatchSubfolderFeedback();
  await loadShortcut();
  await Promise.all([
    loadPreview(),
    loadBatchAccess(),
    loadLastBatchReport(),
  ]);
}

downloadButton.addEventListener('click', () => void handleDownload());
copyButton.addEventListener('click', () => void handleCopy());
selectionButton.addEventListener('click', () => void handleSelectionDownload());
retryButton.addEventListener('click', () => void loadPreview());
saveSettingsButton.addEventListener('click', () => void handleSaveSettings());
shortcutButton.addEventListener('click', () => void openShortcutSettings());
templateInput.addEventListener('input', () => updateFilenamePreview());
subfolderInput.addEventListener('input', () => updateFilenamePreview());
batchSubfolderInput.addEventListener('input', () => updateBatchSubfolderFeedback());
batchOutputMode.addEventListener('change', () => void handleBatchOutputChange());
batchPermissionButton.addEventListener('click', () => void requestBatchAccess());
batchRefreshButton.addEventListener('click', () => void refreshBatchTabs());
batchSelectAll.addEventListener('change', () => {
  if (batchSelectAll.checked) {
    selectedBatchTabIds = new Set(
      batchTabs.flatMap((tab) => (typeof tab.id === 'number' ? [tab.id] : [])),
    );
  } else {
    selectedBatchTabIds.clear();
  }
  renderBatchTabs();
});
batchStartButton.addEventListener('click', () => void handleStartBatch());
chrome.runtime.onMessage.addListener((message: unknown) => {
  if (!message || typeof message !== 'object') return;
  const candidate = message as {
    type?: unknown;
    report?: unknown;
  } & Partial<BatchProgressMessage>;
  if (candidate.type === 'batch-progress') {
    handleBatchProgress(candidate as BatchProgressMessage);
  } else if (candidate.type === 'batch-complete') {
    const report = normalizeBatchReport(candidate.report);
    if (report) {
      handleBatchComplete({
        type: 'batch-complete',
        jobId: typeof candidate.jobId === 'string' ? candidate.jobId : report.jobId,
        report,
      });
    }
  }
});
void initialize();
