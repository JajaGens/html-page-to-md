/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import type { ProcessedPage, SelectionState } from './types';
import { browserApi } from './browser-api';

export const PAGE_LOADING_ERROR = 'PAGE_LOADING';
export const NO_SELECTION_ERROR = 'NO_SELECTION';
export const UNSUPPORTED_PAGE_ERROR = 'UNSUPPORTED_PAGE';

export const TAB_LOAD_TIMEOUT_MS = 15_000;
const TAB_LOAD_POLL_MS = 300;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Wait for a tab that is still loading instead of failing immediately. A
 * rejected chrome.tabs.get (closed tab) propagates unchanged so the existing
 * error mapping keeps handling it.
 */
export async function waitForTabReady(
  tabId: number,
  timeoutMs = TAB_LOAD_TIMEOUT_MS,
): Promise<chrome.tabs.Tab> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  while (true) {
    const tab = await browserApi.tabs.get(tabId);
    if (tab.status === 'complete') return tab;
    if (Date.now() >= deadline) throw new Error(PAGE_LOADING_ERROR);
    await delay(TAB_LOAD_POLL_MS);
  }
}

export function isSupportedPage(url: string | undefined): url is string {
  return Boolean(url && /^https?:\/\//iu.test(url));
}

type ProcessorOperation = 'page' | 'selection' | 'selection-state';

function executionTarget(tabId: number, frameId?: number): chrome.scripting.InjectionTarget {
  return frameId === undefined ? { tabId } : { tabId, frameIds: [frameId] };
}

async function assertPageReady(
  tabId: number,
  frameId?: number,
): Promise<void> {
  const executions = await browserApi.scripting.executeScript({
    target: executionTarget(tabId, frameId),
    func: () => document.readyState,
  });
  const state = executions[0]?.result;
  if (state !== 'complete') throw new Error(PAGE_LOADING_ERROR);
}

export async function processTab(
  tabId: number,
  operation: Exclude<ProcessorOperation, 'selection-state'> = 'page',
  frameId?: number,
): Promise<ProcessedPage> {
  await waitForTabReady(tabId);
  await assertPageReady(tabId, frameId);
  const target = executionTarget(tabId, frameId);

  await browserApi.scripting.executeScript({
    target,
    files: ['processor.js'],
  });

  const executions = await browserApi.scripting.executeScript({
    target,
    func: (requestedOperation: Exclude<ProcessorOperation, 'selection-state'>) => {
      const globals = globalThis as typeof globalThis & {
        __pageToMarkdownProcess?: () => unknown;
        __pageToMarkdownProcessSelection?: () => unknown;
      };
      const processor = requestedOperation === 'selection'
        ? globals.__pageToMarkdownProcessSelection
        : globals.__pageToMarkdownProcess;
      if (!processor) throw new Error('PROCESSOR_NOT_LOADED');
      return processor();
    },
    args: [operation],
  });

  const result = executions[0]?.result;
  if (!result || typeof result !== 'object') {
    throw new Error('PROCESSOR_NO_RESULT');
  }
  return result as ProcessedPage;
}

export async function getTabSelectionState(
  tabId: number,
  frameId?: number,
): Promise<SelectionState> {
  await waitForTabReady(tabId);
  await assertPageReady(tabId, frameId);
  const target = executionTarget(tabId, frameId);
  await browserApi.scripting.executeScript({ target, files: ['processor.js'] });

  const executions = await browserApi.scripting.executeScript({
    target,
    func: () => {
      const processor = (
        globalThis as typeof globalThis & {
          __pageToMarkdownGetSelectionState?: () => unknown;
        }
      ).__pageToMarkdownGetSelectionState;
      if (!processor) throw new Error('PROCESSOR_NOT_LOADED');
      return processor();
    },
  });
  const result = executions[0]?.result;
  if (!result || typeof result !== 'object') {
    throw new Error('PROCESSOR_NO_RESULT');
  }
  return result as SelectionState;
}
