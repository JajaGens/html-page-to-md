/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import { BATCH_OUTPUT_LIMIT_ERROR, RESOURCE_LIMIT_ERROR } from './limits';
import {
  NO_SELECTION_ERROR,
  PAGE_LOADING_ERROR,
  UNSUPPORTED_PAGE_ERROR,
} from './tab-processing';

export const ERROR_MESSAGE_KEYS = {
  pageLoading: 'errorPageLoading',
  noSelection: 'errorNoSelection',
  accessDenied: 'errorAccessDenied',
  unsupportedPage: 'errorUnsupportedPage',
  tabUnavailable: 'errorTabUnavailable',
  noContent: 'errorNoContent',
  resourceLimit: 'errorResourceLimit',
  batchOutputLimit: 'errorBatchOutputLimit',
  processor: 'errorProcessor',
  offscreenNotReady: 'errorOffscreenNotReady',
  downloadCreation: 'downloadCreationError',
  downloadInterrupted: 'downloadInterrupted',
  downloadTimeout: 'downloadTimeout',
  downloadRecoveryAmbiguous: 'downloadRecoveryAmbiguous',
  blobUrl: 'blobUrlError',
  generic: 'errorGeneric',
} as const;

export function errorMessageKey(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes(PAGE_LOADING_ERROR)) return ERROR_MESSAGE_KEYS.pageLoading;
  if (message.includes(NO_SELECTION_ERROR)) return ERROR_MESSAGE_KEYS.noSelection;
  if (
    message.includes('Cannot access contents of the page') ||
    message.includes('The extensions gallery cannot be scripted')
  ) {
    return ERROR_MESSAGE_KEYS.accessDenied;
  }
  if (message.includes(UNSUPPORTED_PAGE_ERROR)) return ERROR_MESSAGE_KEYS.unsupportedPage;
  if (message.includes('No tab with id') || message.includes('tab was closed')) {
    return ERROR_MESSAGE_KEYS.tabUnavailable;
  }
  if (message.includes('NO_CONTENT')) return ERROR_MESSAGE_KEYS.noContent;
  if (message.includes(RESOURCE_LIMIT_ERROR)) return ERROR_MESSAGE_KEYS.resourceLimit;
  if (message.includes(BATCH_OUTPUT_LIMIT_ERROR)) return ERROR_MESSAGE_KEYS.batchOutputLimit;
  if (message.includes('PROCESSOR_')) return ERROR_MESSAGE_KEYS.processor;
  if (message.includes('OFFSCREEN_NOT_READY')) return ERROR_MESSAGE_KEYS.offscreenNotReady;
  if (message.includes('DOWNLOAD_CREATION_ERROR')) return ERROR_MESSAGE_KEYS.downloadCreation;
  if (message.includes('DOWNLOAD_INTERRUPTED')) return ERROR_MESSAGE_KEYS.downloadInterrupted;
  if (message.includes('DOWNLOAD_TIMEOUT')) return ERROR_MESSAGE_KEYS.downloadTimeout;
  if (message.includes('DOWNLOAD_RECOVERY_AMBIGUOUS')) {
    return ERROR_MESSAGE_KEYS.downloadRecoveryAmbiguous;
  }
  if (message.includes('BLOB_URL_ERROR')) return ERROR_MESSAGE_KEYS.blobUrl;
  return ERROR_MESSAGE_KEYS.generic;
}
