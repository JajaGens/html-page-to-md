import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserApi, shortcutSettingsUrl } from './browser-api';

describe('engine-independent extension namespace', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prefers Firefox browser APIs when both namespaces exist', () => {
    const firefoxTabs = { get: vi.fn() };
    vi.stubGlobal('browser', { tabs: firefoxTabs });
    vi.stubGlobal('chrome', { tabs: { get: vi.fn() } });

    expect(browserApi.tabs).toBe(firefoxTabs);
  });

  it('falls back to chrome in Chromium', () => {
    const chromiumTabs = { get: vi.fn() };
    vi.stubGlobal('chrome', { tabs: chromiumTabs });

    expect(browserApi.tabs).toBe(chromiumTabs);
  });

  it('resolves the namespace lazily when a test or document replaces it', () => {
    vi.stubGlobal('chrome', { storage: { local: { get: vi.fn() } } });
    const first = browserApi.storage;
    vi.stubGlobal('chrome', { storage: { local: { get: vi.fn() } } });

    expect(browserApi.storage).not.toBe(first);
  });

  it('uses the engine-specific shortcut settings page', () => {
    vi.stubGlobal('chrome', {});
    expect(shortcutSettingsUrl()).toBe('chrome://extensions/shortcuts');

    vi.stubGlobal('browser', {});
    expect(shortcutSettingsUrl()).toBe('about:addons');
  });
});
