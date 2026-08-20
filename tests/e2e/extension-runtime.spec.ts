import { test, expect, chromium } from '@playwright/test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const extensionDir = path.join(root, '..', 'dist');

test('runs the real popup, service worker and downloads API together', async () => {
  test.setTimeout(60_000);
  const testRoot = await mkdtemp(path.join(os.tmpdir(), 'page-to-markdown-runtime-'));
  const testExtensionDir = path.join(testRoot, 'extension');
  const downloadsDir = path.join(testRoot, 'downloads');
  const userDataDir = path.join(testRoot, 'profile');
  await cp(extensionDir, testExtensionDir, { recursive: true });

  // Production keeps host access optional. The test-only copy grants the
  // batch permission set so Playwright can exercise the real scripting flow
  // without interacting with the browser's permission prompt.
  const manifestPath = path.join(testExtensionDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
  manifest.host_permissions = ['http://*/*', 'https://*/*'];
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  // Chromium's headless-shell does not load unpacked extensions; use the
  // bundled full browser in headed mode for this runtime-only test.
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    ignoreDefaultArgs: ['--disable-extensions'],
    downloadsPath: downloadsDir,
    args: [
      '--enable-automation',
      '--enable-extensions',
      `--load-extension=${testExtensionDir}`,
      `--download.default_directory=${downloadsDir}`,
    ],
  });

  try {
    const articlePage = await context.newPage();
    await articlePage.goto('http://127.0.0.1:4173/article');
    const serviceWorker = context.serviceWorkers()[0]
      ?? await context.waitForEvent('serviceworker');
    const extensionId = new URL(serviceWorker.url()).host;
    await articlePage.bringToFront();

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await articlePage.bringToFront();
    await popupPage.reload();
    await expect(popupPage.locator('#status')).toHaveAttribute('data-state', 'success', {
      timeout: 15_000,
    });
    await expect(popupPage.locator('#preview')).toContainText('Main article content');

    await popupPage.locator('#download-button').click();
    await expect(popupPage.locator('#status')).toContainText('.md', { timeout: 15_000 });
    await expect.poll(
      async () => popupPage.evaluate(async () => {
        const items = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 20 });
        return items.find((item) => item.mime === 'text/markdown' && item.state === 'complete')
          ?? null;
      }),
      { timeout: 15_000 },
    ).not.toBeNull();
    const download = await popupPage.evaluate(async () => {
      const items = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 20 });
      return items.find((item) => item.mime === 'text/markdown' && item.state === 'complete')
        ?? null;
    });
    expect(download?.mime).toBe('text/markdown');
    expect(download?.state).toBe('complete');
    expect(download?.filename).toBeTruthy();
    const downloadedContent = await readFile(download?.filename as string, 'utf8');
    expect(downloadedContent).toContain('Main article content');

    const tabId = await popupPage.evaluate(async () => {
      const tabs = await chrome.tabs.query({ url: 'http://127.0.0.1:4173/article' });
      return tabs[0]?.id ?? null;
    });
    expect(tabId).not.toBeNull();

    const batchResponse = await popupPage.evaluate((id) =>
      chrome.runtime.sendMessage({ type: 'batch-start', tabIds: [id] }), tabId);
    expect(batchResponse.ok).toBe(true);
    const jobId = batchResponse.jobId as string;
    await expect.poll(
      async () => popupPage.evaluate(async (expectedJobId) => {
        const stored = await chrome.storage.local.get('lastBatchReport');
        return stored.lastBatchReport?.jobId === expectedJobId;
      }, jobId),
      { timeout: 20_000 },
    ).toBe(true);

    const report = await popupPage.evaluate(async () => {
      const stored = await chrome.storage.local.get('lastBatchReport');
      return stored.lastBatchReport as {
        total: number;
        succeeded: number;
        failed: number;
        items: unknown[];
      };
    });
    expect(report).toMatchObject({ total: 1, succeeded: 1, failed: 0 });
    expect(report.items).toHaveLength(1);
    const completedMarkdownDownloads = await popupPage.evaluate(async () => {
      const items = await chrome.downloads.search({ limit: 20 });
      return items.filter((item) => item.mime === 'text/markdown' && item.state === 'complete').length;
    });
    expect(completedMarkdownDownloads).toBeGreaterThanOrEqual(2);

    const startBatchAndReadReport = async (batchOutput: 'combined' | 'zip') => {
      await popupPage.evaluate((output) => chrome.storage.local.set({
        exportSettings: {
          version: 1,
          filenameTemplate: '{slug}.md',
          subfolder: '',
          batchSubfolder: 'batch-e2e',
          batchOutput: output,
        },
      }), batchOutput);
      const response = await popupPage.evaluate((id) =>
        chrome.runtime.sendMessage({ type: 'batch-start', tabIds: [id] }), tabId);
      expect(response.ok).toBe(true);
      await expect.poll(
        async () => popupPage.evaluate(async (expectedJobId) => {
          const stored = await chrome.storage.local.get('lastBatchReport');
          return stored.lastBatchReport?.jobId === expectedJobId;
        }, response.jobId),
        { timeout: 20_000 },
      ).toBe(true);
      return popupPage.evaluate(async () => {
        const stored = await chrome.storage.local.get('lastBatchReport');
        return stored.lastBatchReport as { outputFile?: string; succeeded: number; failed: number };
      });
    };

    const combinedReport = await startBatchAndReadReport('combined');
    expect(combinedReport).toMatchObject({ succeeded: 1, failed: 0 });
    expect(combinedReport.outputFile).toBeTruthy();
    const combinedDownload = await popupPage.evaluate(async () => {
      const items = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 50 });
      return items.find((item) => item.mime === 'text/markdown' && item.state === 'complete')?.filename ?? null;
    });
    expect(combinedDownload).toBeTruthy();
    expect(await readFile(combinedDownload as string, 'utf8')).toContain('Main article content');

    const zipReport = await startBatchAndReadReport('zip');
    expect(zipReport).toMatchObject({ succeeded: 1, failed: 0 });
    expect(zipReport.outputFile).toBeTruthy();
    const zipDownload = await popupPage.evaluate(async () => {
      const items = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 50 });
      return items.find((item) => item.mime === 'application/zip' && item.state === 'complete')?.filename ?? null;
    });
    expect(zipDownload).toBeTruthy();
    const zipFiles = unzipSync(new Uint8Array(await readFile(zipDownload as string)));
    expect(Object.keys(zipFiles)).toContain('article.md');
    expect(strFromU8(zipFiles['article.md'] as Uint8Array)).toContain('Main article content');
  } finally {
    await context.close();
    await rm(testRoot, { recursive: true, force: true });
  }
});
