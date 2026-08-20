/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

type WebExtensionApi = typeof chrome;

interface ExtensionGlobals {
  browser?: WebExtensionApi;
  chrome?: WebExtensionApi;
}

/**
 * Firefox exposes the promise-based WebExtension namespace as `browser`.
 * Chromium exposes the promise-capable MV3 namespace as `chrome`. Resolve the
 * namespace lazily so tests and embedded extension documents can replace it.
 */
function resolveApi(): WebExtensionApi | undefined {
  const scope = globalThis as typeof globalThis & ExtensionGlobals;
  return scope.browser ?? scope.chrome;
}

/** The common WebExtension API surface used by popup and background code. */
export const browserApi = {
  get action() { return resolveApi()?.action as typeof chrome.action; },
  get alarms() { return resolveApi()?.alarms as typeof chrome.alarms; },
  get commands() { return resolveApi()?.commands as typeof chrome.commands; },
  get contextMenus() {
    return resolveApi()?.contextMenus as typeof chrome.contextMenus;
  },
  get downloads() { return resolveApi()?.downloads as typeof chrome.downloads; },
  get i18n() { return resolveApi()?.i18n as typeof chrome.i18n | undefined; },
  get notifications() {
    return resolveApi()?.notifications as typeof chrome.notifications;
  },
  get permissions() {
    return resolveApi()?.permissions as typeof chrome.permissions;
  },
  get runtime() { return resolveApi()?.runtime as typeof chrome.runtime; },
  get scripting() { return resolveApi()?.scripting as typeof chrome.scripting; },
  get storage() { return resolveApi()?.storage as typeof chrome.storage; },
  get tabs() { return resolveApi()?.tabs as typeof chrome.tabs; },
};

/** Firefox keeps shortcut configuration under about:addons. */
export function shortcutSettingsUrl(): string {
  const scope = globalThis as typeof globalThis & ExtensionGlobals;
  return scope.browser ? 'about:addons' : 'chrome://extensions/shortcuts';
}
