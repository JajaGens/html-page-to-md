import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const extensionDir = path.join(root, '..', 'dist');

test.describe('built extension', () => {
  test('includes MV3 runtime assets and the required metadata contract', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(extensionDir, 'manifest.json'), 'utf8'),
    ) as Record<string, unknown>;
    const popup = await readFile(path.join(extensionDir, 'popup.html'), 'utf8');
    const processor = await readFile(path.join(extensionDir, 'processor.js'), 'utf8');
    const license = await readFile(path.join(extensionDir, 'LICENSE'), 'utf8');
    const thirdPartyLicenses = await readFile(
      path.join(extensionDir, 'THIRD_PARTY_LICENSES.md'),
      'utf8',
    );

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(
      expect.arrayContaining(['activeTab', 'scripting', 'downloads']),
    );
    expect(manifest.permissions).not.toContain('<all_urls>');
    expect(manifest.optional_host_permissions).toEqual(
      expect.arrayContaining(['http://*/*', 'https://*/*']),
    );
    expect(popup).toContain('Скачать');
    expect(popup).toContain('Скопировать Markdown');
    expect(popup).toContain('Скачать выделенный текст в .md');
    expect(popup).toContain('Настроить');
    expect(popup).toContain('Папка внутри Downloads');
    expect(popup).toContain('id="subfolder"');
    expect(popup).toContain('articles/2026');
    expect(popup).toContain('Пакетный экспорт');
    expect(popup).toContain('batch-subfolder');
    expect(popup).toContain('Скачать выбранные вкладки');
    expect(popup).toContain('batch-report');
    expect(popup).not.toContain('showDirectoryPicker');
    expect(popup).toContain('token-slug');
    expect(popup).toContain('JajaGens');
    expect(popup).toContain('@JajaGens');
    expect(popup).toContain('jajagens.io@gmail.com');
    expect(popup).toContain('https://t.me/JajaGens');
    expect(manifest.background).toEqual({ service_worker: 'background.js' });
    expect(manifest.commands).toHaveProperty('download-page-markdown');
    expect(manifest.permissions).toEqual(
      expect.arrayContaining([
        'storage',
        'contextMenus',
        'notifications',
        'offscreen',
        'alarms',
      ]),
    );
    expect(await readFile(path.join(extensionDir, 'offscreen.html'), 'utf8')).toContain(
      'offscreen.js',
    );
    const background = await readFile(path.join(extensionDir, 'background.js'), 'utf8');
    const offscreen = await readFile(path.join(extensionDir, 'offscreen.js'), 'utf8');
    expect(background).toContain('download-page-markdown');
    expect(background).toContain('offscreen.html');
    expect(background).toContain('offscreen-ready');
    expect(background).toContain('create-markdown-blob');
    expect(background).toContain('downloads.download');
    expect(offscreen).toContain('create-markdown-blob');
    expect(offscreen).toContain('offscreen-ready');
    expect(offscreen).toContain('revoke-markdown-blob');
    expect(offscreen).not.toContain('downloads.download');
    expect(background).toContain('batch-start');
    expect(background).toContain('batch-progress');
    expect(background).toContain('batch-complete');
    expect(processor.length).toBeGreaterThan(1000);
    expect(license).toContain('PolyForm Noncommercial License 1.0.0');
    expect(thirdPartyLicenses).toContain('# Third-party licenses');
    expect(thirdPartyLicenses).toContain('@mozilla/readability');
  });

  test('processes a rendered article in Chromium without changing the page', async ({
    page,
  }) => {
    await page.goto('http://127.0.0.1:4173/article');
    const before = await page.locator('body').evaluate((element) => element.outerHTML);
    await page.addScriptTag({ path: path.join(extensionDir, 'processor.js') });

    const result = await page.evaluate(() => {
      const processor = (
        globalThis as typeof globalThis & {
          __pageToMarkdownProcess?: () => unknown;
        }
      ).__pageToMarkdownProcess;
      if (!processor) throw new Error('Processor was not installed.');
      return processor() as {
        metadata: { metaTitle: string; metaDescription: string };
        markdown: string;
        stats: { characters: number; headings: number };
        mode: string;
      };
    });

    expect(result.metadata.metaTitle).toBe('E2E article');
    expect(result.metadata.metaDescription).toBe('E2E description');
    expect(result.mode).toBe('page');
    expect(result.stats.characters).toBeGreaterThan(0);
    expect(result.stats.headings).toBeGreaterThan(0);
    expect(result.markdown).toContain('Main article content');
    expect(result.markdown).not.toContain('E2E navigation');
    expect(await page.locator('body').evaluate((element) => element.outerHTML)).toBe(
      before,
    );
  });

  test('keeps adjacent structured sections when a page has a dense child section', async ({
    page,
  }) => {
    await page.goto('http://127.0.0.1:4173/recipe');
    await page.addScriptTag({ path: path.join(extensionDir, 'processor.js') });

    const result = await page.evaluate(() => {
      const processor = globalThis.__pageToMarkdownProcess;
      if (!processor) throw new Error('Processor was not installed.');
      return processor() as { markdown: string };
    });

    expect(result.markdown).toContain('Recipe introduction');
    expect(result.markdown).toContain('Ingredients');
    expect(result.markdown).toContain('Products');
    expect(result.markdown).toContain('Instructions');
    expect(result.markdown).not.toContain('E2E navigation');
    expect(result.markdown).not.toContain('E2E sidebar');
  });

  test('does not merge separate article components', async ({ page }) => {
    await page.goto('http://127.0.0.1:4173/boundaries');
    await page.addScriptTag({ path: path.join(extensionDir, 'processor.js') });

    const result = await page.evaluate(() => {
      const processor = globalThis.__pageToMarkdownProcess;
      if (!processor) throw new Error('Processor was not installed.');
      return processor() as { markdown: string };
    });

    expect(result.markdown).toContain('Primary story');
    expect(result.markdown).toContain('Primary story body');
    expect(result.markdown).not.toContain('Extra reading');
    expect(result.markdown).not.toContain('Unrelated story');
    expect(result.markdown).not.toContain('Reader discussion');
  });

  test('exports exactly one primary H1 and ignores page chrome headings', async ({
    page,
  }) => {
    await page.goto('http://127.0.0.1:4173/h1');
    await page.addScriptTag({ path: path.join(extensionDir, 'processor.js') });

    const result = await page.evaluate(() => {
      const processor = globalThis.__pageToMarkdownProcess;
      if (!processor) throw new Error('Processor was not installed.');
      return processor() as { markdown: string };
    });

    expect(result.markdown.match(/^# /gmu)).toHaveLength(1);
    expect(result.markdown).toContain('# Universal E2E heading');
    expect(result.markdown).not.toContain('E2E site chrome');
    expect(result.markdown).not.toContain('E2E related heading');
  });

  test('exports the selected DOM fragment without adding the page H1', async ({ page }) => {
    await page.goto('http://127.0.0.1:4173/article');
    await page.evaluate(() => {
      const paragraph = document.querySelector('article p');
      if (!paragraph) throw new Error('Selection fixture is incomplete.');
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });
    await page.addScriptTag({ path: path.join(extensionDir, 'processor.js') });

    const result = await page.evaluate(() => {
      const processor = (
        globalThis as typeof globalThis & {
          __pageToMarkdownProcessSelection?: () => unknown;
        }
      ).__pageToMarkdownProcessSelection;
      if (!processor) throw new Error('Selection processor was not installed.');
      return processor() as { markdown: string; mode: string };
    });

    expect(result.mode).toBe('selection');
    expect(result.markdown).toContain('Main article content');
    expect(result.markdown).not.toContain('# E2E article');
  });
});
