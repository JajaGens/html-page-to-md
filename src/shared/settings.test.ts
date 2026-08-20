import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EXPORT_SETTINGS,
  downloadPath,
  filenameTokenValues,
  filenameForMetadata,
  loadExportSettings,
  normalizeBatchOutput,
  normalizeExportSettings,
  saveExportSettings,
  SETTINGS_KEY,
  updateExportSettings,
  validateFilenameTemplate,
  validateSubfolder,
} from './settings';
import type { PageMetadata } from './types';

const metadata: PageMetadata = {
  url: 'https://www.example.com/articles/My%20Page',
  metaTitle: 'Заголовок: тест / сайт',
  metaDescription: '',
  metaKeywords: '',
  canonical: '',
};

describe('export settings', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('expands all supported filename tokens', () => {
    expect(
      filenameForMetadata(metadata, '{date}-{domain}-{slug}-{title}.md', new Date(2026, 7, 13)),
    ).toBe('2026-08-13-example.com-my-page-Заголовок-тест-сайт.md');
  });

  it('rejects unknown tokens and paths in filename templates', () => {
    expect(validateFilenameTemplate('{unknown}.md').error).toBe('filenameUnknownToken');
    expect(validateFilenameTemplate('{unknown-token}.md').error).toBe('filenameUnknownToken');
    expect(validateFilenameTemplate('../{slug}.md').error).toBe('filenamePath');
    expect(validateFilenameTemplate('{slug}').value).toBe('{slug}');
  });

  it('falls back to safe defaults for corrupted settings', () => {
    expect(normalizeExportSettings({ filenameTemplate: '{wat}', subfolder: '../x' })).toEqual(
      DEFAULT_EXPORT_SETTINGS,
    );
    expect(downloadPath(metadata, DEFAULT_EXPORT_SETTINGS)).toBe('my-page.md');
    expect(normalizeExportSettings({ filenameTemplate: '{slug}', subfolder: 'notes' })).toEqual({
      version: 1,
      filenameTemplate: '{slug}',
      subfolder: 'notes',
      batchSubfolder: 'batch',
      batchOutput: 'separate',
    });
    expect(filenameForMetadata(metadata, 'CON.md')).toBe('page-CON.md');
    expect(filenameForMetadata({ ...metadata, metaTitle: '' }, '{title}.md')).toBe(
      'untitled.md',
    );
    expect(filenameForMetadata(metadata, '...md')).toBe('untitled.md');
  });

  it('uses a separate batch folder and keeps old settings compatible', () => {
    expect(DEFAULT_EXPORT_SETTINGS.batchSubfolder).toBe('batch');
    expect(normalizeExportSettings({
      filenameTemplate: '{slug}.md',
      subfolder: '',
    }).batchSubfolder).toBe('batch');
    expect(normalizeExportSettings({
      filenameTemplate: '{slug}.md',
      subfolder: '',
      batchSubfolder: 'articles\\2026',
    }).batchSubfolder).toBe('articles/2026');
  });

  it('defaults the batch output mode for legacy and invalid values', () => {
    expect(normalizeBatchOutput('zip')).toBe('zip');
    expect(normalizeBatchOutput('combined')).toBe('combined');
    expect(normalizeBatchOutput('separate')).toBe('separate');
    expect(normalizeBatchOutput(undefined)).toBe('separate');
    expect(normalizeBatchOutput('tar')).toBe('separate');
    expect(normalizeExportSettings({
      filenameTemplate: '{slug}.md',
      subfolder: '',
      batchOutput: 'zip',
    }).batchOutput).toBe('zip');
    expect(normalizeExportSettings({
      filenameTemplate: '{slug}.md',
      subfolder: '',
      batchOutput: 'pdf',
    }).batchOutput).toBe('separate');
  });

  it('validates and normalizes a relative Downloads subfolder', () => {
    expect(validateSubfolder('articles\\2026').value).toBe('articles/2026');
    expect(validateSubfolder('Новости нашенька').value).toBe('Новости нашенька');
    expect(validateSubfolder('Новости  нашенька').value).toBe('Новости  нашенька');
    expect(validateSubfolder('CON').value).toBe('page-CON');
    expect(validateSubfolder('articles/CON/AUX.txt/LPT9').value).toBe(
      'articles/page-CON/page-AUX.txt/page-LPT9',
    );
    expect(validateSubfolder('../private').error).toBe('subfolderRelative');
    expect(validateSubfolder('/absolute').error).toBe('subfolderRelative');
    expect(validateSubfolder('https://example.com').error).toBe('subfolderRelative');
    expect(downloadPath(metadata, {
      version: 1,
      filenameTemplate: '{slug}.md',
      subfolder: 'articles/2026',
      batchSubfolder: 'batch',
      batchOutput: 'separate',
    })).toBe('articles/2026/my-page.md');
    expect(downloadPath(metadata, {
      version: 1,
      filenameTemplate: '{slug}.md',
      subfolder: 'Новости нашенька',
      batchSubfolder: 'batch',
      batchOutput: 'separate',
    })).toBe('Новости нашенька/my-page.md');
  });

  it('resolves token values for the filename explanation UI', () => {
    expect(filenameTokenValues(metadata, new Date(2026, 7, 13))).toEqual({
      slug: 'my-page',
      title: 'Заголовок: тест / сайт',
      domain: 'example.com',
      date: '2026-08-13',
    });
  });

  it('loads and saves settings through chrome.storage.local', async () => {
    const get = vi.fn().mockResolvedValue({
      [SETTINGS_KEY]: { filenameTemplate: '{date}-{slug}', subfolder: 'notes' },
    });
    const set = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', { storage: { local: { get, set } } });

    await expect(loadExportSettings()).resolves.toEqual({
      version: 1,
      filenameTemplate: '{date}-{slug}',
      subfolder: 'notes',
      batchSubfolder: 'batch',
      batchOutput: 'separate',
    });
    await saveExportSettings({
      version: 1,
      filenameTemplate: '{slug}.md',
      subfolder: 'articles/2026',
      batchSubfolder: 'batch',
      batchOutput: 'zip',
    });
    expect(set).toHaveBeenCalledWith({
      [SETTINGS_KEY]: {
        version: 1,
        filenameTemplate: '{slug}.md',
        subfolder: 'articles/2026',
        batchSubfolder: 'batch',
        batchOutput: 'zip',
      },
    });
  });

  it('merges concurrent settings patches without losing another field', async () => {
    let stored = { ...DEFAULT_EXPORT_SETTINGS };
    const get = vi.fn().mockImplementation(async () => ({ [SETTINGS_KEY]: stored }));
    const set = vi.fn().mockImplementation(async (value: Record<string, unknown>) => {
      stored = value[SETTINGS_KEY] as typeof stored;
    });
    vi.stubGlobal('chrome', { storage: { local: { get, set } } });

    await Promise.all([
      updateExportSettings({ filenameTemplate: '{date}-{slug}.md' }),
      updateExportSettings({ batchOutput: 'zip' }),
    ]);

    expect(stored.filenameTemplate).toBe('{date}-{slug}.md');
    expect(stored.batchOutput).toBe('zip');
  });
});
