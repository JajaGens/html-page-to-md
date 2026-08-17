/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

export type SupportedLocale = 'en' | 'ru';
export type LanguagePreference = 'auto' | SupportedLocale;
export type I18nSubstitution = string | number;

export const LANGUAGE_PREFERENCE_KEY = 'uiLanguage';

const RUSSIAN_LOCALE_RE = /^ru(?:-|$)/iu;
const ENGLISH_INTL_LOCALE = 'en-US';
const RUSSIAN_INTL_LOCALE = 'ru-RU';
const messageCache = new Map<SupportedLocale, Record<string, string>>();

let languagePreference: LanguagePreference = 'auto';
let activeMessages: Record<string, string> = {};
let initialization: Promise<void> | null = null;

function getI18nApi(): typeof chrome.i18n | null {
  if (typeof chrome === 'undefined' || !chrome.i18n) return null;
  return chrome.i18n;
}

function getBrowserLocale(): SupportedLocale {
  try {
    const locale = getI18nApi()?.getUILanguage() ?? '';
    return RUSSIAN_LOCALE_RE.test(locale) ? 'ru' : 'en';
  } catch {
    return 'en';
  }
}

export function normalizeLanguagePreference(value: unknown): LanguagePreference {
  return value === 'ru' || value === 'en' || value === 'auto' ? value : 'auto';
}

/** Return the currently active locale, including a manual popup override. */
export function getUiLocale(): SupportedLocale {
  return languagePreference === 'auto' ? getBrowserLocale() : languagePreference;
}

export function getLanguagePreference(): LanguagePreference {
  return languagePreference;
}

function getRuntimeUrl(path: string): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL(path);
  }
  return path;
}

async function loadLocaleMessages(locale: SupportedLocale): Promise<Record<string, string>> {
  const cached = messageCache.get(locale);
  if (cached) return cached;

  const response = await fetch(getRuntimeUrl(`_locales/${locale}/messages.json`));
  if (!response.ok) throw new Error(`Could not load ${locale} locale.`);
  const raw = await response.json() as Record<string, { message?: unknown }>;
  const messages: Record<string, string> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (typeof entry?.message === 'string') messages[key] = entry.message;
  }
  messageCache.set(locale, messages);
  return messages;
}

async function activateLanguagePreference(preference: LanguagePreference): Promise<void> {
  const locale = preference === 'auto' ? getBrowserLocale() : preference;
  activeMessages = preference === 'auto' ? {} : await loadLocaleMessages(locale);
  languagePreference = preference;
}

async function readStoredLanguagePreference(): Promise<LanguagePreference> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return 'auto';
  try {
    const stored = await chrome.storage.local.get(LANGUAGE_PREFERENCE_KEY);
    return normalizeLanguagePreference(stored[LANGUAGE_PREFERENCE_KEY]);
  } catch {
    return 'auto';
  }
}

/** Load the persisted language before any UI or background action uses t(). */
export async function initializeI18n(): Promise<void> {
  if (!initialization) {
    initialization = (async () => {
      await activateLanguagePreference(await readStoredLanguagePreference());
    })().catch(() => {
      activeMessages = {};
      languagePreference = 'auto';
    });
  }
  await initialization;
}

/** Persist and immediately activate a manual language choice. */
export async function saveLanguagePreference(
  preference: LanguagePreference,
): Promise<void> {
  await initializeI18n();
  const normalized = normalizeLanguagePreference(preference);
  const nextMessages = normalized === 'auto'
    ? {}
    : await loadLocaleMessages(normalized);

  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await chrome.storage.local.set({ [LANGUAGE_PREFERENCE_KEY]: normalized });
  }
  activeMessages = nextMessages;
  languagePreference = normalized;
}

/** Apply a storage change in another extension context without writing it back. */
export async function applyLanguagePreference(
  preference: LanguagePreference,
): Promise<void> {
  await initializeI18n();
  await activateLanguagePreference(normalizeLanguagePreference(preference));
}

function interpolateMessage(
  message: string,
  substitutions: readonly I18nSubstitution[],
): string {
  return message.replace(/\$([1-9]\d*)/gu, (placeholder, index) => {
    const value = substitutions[Number(index) - 1];
    return value === undefined ? placeholder : String(value);
  });
}

/** Resolve a localized message from the selected dictionary or Chrome i18n. */
export function t(
  key: string,
  substitutions: readonly I18nSubstitution[] = [],
): string {
  const selectedMessage = activeMessages[key];
  if (selectedMessage) return interpolateMessage(selectedMessage, substitutions);

  try {
    const message = getI18nApi()?.getMessage(key, substitutions.map(String));
    return message || key;
  } catch {
    return key;
  }
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat(
    getUiLocale() === 'ru' ? RUSSIAN_INTL_LOCALE : ENGLISH_INTL_LOCALE,
  ).format(value);
}

/** Localize static popup/offscreen text without interpreting translation HTML. */
export function localizeDocument(root: Document = document): void {
  root.documentElement.lang = getUiLocale();

  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((element) => {
    const key = element.dataset.i18n;
    if (key) element.textContent = t(key);
  });

  root.querySelectorAll<HTMLElement>('[data-i18n-aria-label]').forEach((element) => {
    const key = element.dataset.i18nAriaLabel;
    if (key) element.setAttribute('aria-label', t(key));
  });

  root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((element) => {
    const key = element.dataset.i18nPlaceholder;
    if (key) element.placeholder = t(key);
  });
}
