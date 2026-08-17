import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatNumber,
  getLanguagePreference,
  getUiLocale,
  localizeDocument,
  normalizeLanguagePreference,
  saveLanguagePreference,
  t,
} from './i18n';

describe('i18n helpers', () => {
  let language = 'en-US';
  const storageGet = vi.fn().mockResolvedValue({});
  const storageSet = vi.fn().mockResolvedValue(undefined);
  const messages: Record<string, string> = {
    greeting: 'Hello, $1!',
    title: 'Localized title',
  };

  beforeEach(() => {
    language = 'en-US';
    vi.stubGlobal('chrome', {
      i18n: {
        getUILanguage: vi.fn(() => language),
        getMessage: vi.fn((key: string, substitutions: string[] = []) =>
          (messages[key] ?? '').replace('$1', substitutions[0] ?? '$1')),
      },
      runtime: {
        getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
      },
      storage: {
        local: {
          get: storageGet,
          set: storageSet,
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('selects Russian only for ru locales and English as the fallback', () => {
    expect(getUiLocale()).toBe('en');
    language = 'ru-RU';
    expect(getUiLocale()).toBe('ru');
    language = 'de-DE';
    expect(getUiLocale()).toBe('en');
  });

  it('normalizes the persisted language preference', () => {
    expect(normalizeLanguagePreference('ru')).toBe('ru');
    expect(normalizeLanguagePreference('en')).toBe('en');
    expect(normalizeLanguagePreference('auto')).toBe('auto');
    expect(normalizeLanguagePreference('fr')).toBe('auto');
  });

  it('passes substitutions to Chrome messages', () => {
    expect(t('greeting', ['JajaGens'])).toBe('Hello, JajaGens!');
  });

  it('formats counts with the selected locale', () => {
    expect(formatNumber(1024)).toBe('1,024');
    language = 'ru-RU';
    expect(formatNumber(1024)).toBe('1 024');
  });

  it('localizes static text, labels, placeholders and document language', () => {
    document.body.innerHTML = `
      <title data-i18n="title">Fallback</title>
      <p data-i18n="title">Fallback</p>
      <input data-i18n-placeholder="title" placeholder="Fallback">
      <div data-i18n-aria-label="title" aria-label="Fallback"></div>
    `;
    language = 'ru-RU';

    localizeDocument();

    expect(document.documentElement.lang).toBe('ru');
    expect(document.title).toBe('Localized title');
    expect(document.querySelector('p')?.textContent).toBe('Localized title');
    expect(document.querySelector('input')?.getAttribute('placeholder')).toBe('Localized title');
    expect(document.querySelector('div')?.getAttribute('aria-label')).toBe('Localized title');
  });

  it('persists and activates a manually selected locale', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ greeting: { message: 'Привет, $1!' } }),
    }));

    await saveLanguagePreference('ru');

    expect(getLanguagePreference()).toBe('ru');
    expect(t('greeting', ['JajaGens'])).toBe('Привет, JajaGens!');
    expect(storageSet).toHaveBeenCalledWith({ uiLanguage: 'ru' });
  });
});
