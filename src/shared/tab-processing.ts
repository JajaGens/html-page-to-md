/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import type { ProcessedPage, SelectionState } from './types';

export const PAGE_LOADING_ERROR = 'PAGE_LOADING';
export const NO_SELECTION_ERROR = 'NO_SELECTION';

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
  const executions = await chrome.scripting.executeScript({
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
  await assertPageReady(tabId, frameId);
  const target = executionTarget(tabId, frameId);

  await chrome.scripting.executeScript({
    target,
    files: ['processor.js'],
  });

  const executions = await chrome.scripting.executeScript({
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
  await assertPageReady(tabId, frameId);
  const target = executionTarget(tabId, frameId);
  await chrome.scripting.executeScript({ target, files: ['processor.js'] });

  const executions = await chrome.scripting.executeScript({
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
