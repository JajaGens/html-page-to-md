import { describe, expect, it } from 'vitest';
import { ERROR_MESSAGE_KEYS, errorMessageKey } from './errors';

describe('localized error mapping', () => {
  it('maps processor and browser errors to stable message keys', () => {
    expect(errorMessageKey(new Error('PAGE_LOADING'))).toBe(ERROR_MESSAGE_KEYS.pageLoading);
    expect(errorMessageKey(new Error('NO_SELECTION'))).toBe(ERROR_MESSAGE_KEYS.noSelection);
    expect(errorMessageKey(new Error('UNSUPPORTED_PAGE'))).toBe(
      ERROR_MESSAGE_KEYS.unsupportedPage,
    );
    expect(errorMessageKey(new Error('NO_CONTENT'))).toBe(ERROR_MESSAGE_KEYS.noContent);
    expect(errorMessageKey(new Error('RESOURCE_LIMIT_EXCEEDED'))).toBe(
      ERROR_MESSAGE_KEYS.resourceLimit,
    );
    expect(errorMessageKey(new Error('BATCH_OUTPUT_LIMIT'))).toBe(
      ERROR_MESSAGE_KEYS.batchOutputLimit,
    );
    expect(errorMessageKey(new Error('PROCESSOR_NO_RESULT'))).toBe(
      ERROR_MESSAGE_KEYS.processor,
    );
    expect(errorMessageKey(new Error('Cannot access contents of the page'))).toBe(
      ERROR_MESSAGE_KEYS.accessDenied,
    );
  });

  it('does not expose unknown technical errors as user-facing text', () => {
    expect(errorMessageKey(new Error('internal stack trace'))).toBe(ERROR_MESSAGE_KEYS.generic);
    expect(errorMessageKey(new Error('DOWNLOAD_CREATION_ERROR'))).toBe(
      ERROR_MESSAGE_KEYS.downloadCreation,
    );
    expect(errorMessageKey(new Error('BLOB_URL_ERROR'))).toBe(ERROR_MESSAGE_KEYS.blobUrl);
    expect(errorMessageKey(new Error('DOWNLOAD_INTERRUPTED'))).toBe(
      ERROR_MESSAGE_KEYS.downloadInterrupted,
    );
    expect(errorMessageKey(new Error('DOWNLOAD_TIMEOUT'))).toBe(
      ERROR_MESSAGE_KEYS.downloadTimeout,
    );
    expect(errorMessageKey(new Error('DOWNLOAD_RECOVERY_AMBIGUOUS'))).toBe(
      ERROR_MESSAGE_KEYS.downloadRecoveryAmbiguous,
    );
  });
});
