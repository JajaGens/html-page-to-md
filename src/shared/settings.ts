import { protectReservedName, slugifyUrl } from './slug';
import { browserApi } from './browser-api';
/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */
import type { BatchOutputMode, ExportSettings, PageMetadata } from './types';

export const SETTINGS_KEY = 'exportSettings';
export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  version: 1,
  filenameTemplate: '{slug}.md',
  subfolder: '',
  batchSubfolder: 'batch',
  batchOutput: 'separate',
};

const TOKEN_RE = /\{([^{}]*)\}/gu;
const ALLOWED_TOKENS = new Set(['slug', 'title', 'domain', 'date']);
const ALLOWED_BATCH_OUTPUT = new Set<BatchOutputMode>(['separate', 'combined', 'zip']);
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/gu;
const UNSAFE_FILENAME_CHARS_RE = /[<>:"/\\|?*]/gu;
const MAX_FILENAME_LENGTH = 120;

export interface ResolvedFilenameContext {
  slug: string;
  title: string;
  domain: string;
  date: string;
}

export type SettingsValidationError =
  | 'filenameEmpty'
  | 'filenameControlChars'
  | 'filenamePath'
  | 'filenameUnknownToken'
  | 'subfolderRelative'
  | 'subfolderControlChars'
  | 'subfolderSegment';

export interface ValidationResult {
  value?: string;
  error?: SettingsValidationError;
}

function safeText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(CONTROL_CHARS_RE, '')
    .replace(UNSAFE_FILENAME_CHARS_RE, '-')
    .replace(/\s+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^-|-$/gu, '');
}

function safeSubfolderSegment(value: string): string {
  return value
    .normalize('NFKC')
    .replace(CONTROL_CHARS_RE, '')
    .replace(UNSAFE_FILENAME_CHARS_RE, '-')
    .trim();
}

export function dateToken(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function normalizeBatchOutput(value: unknown): BatchOutputMode {
  return typeof value === 'string' && ALLOWED_BATCH_OUTPUT.has(value as BatchOutputMode)
    ? value as BatchOutputMode
    : 'separate';
}

export function filenameTokenValues(
  metadata: PageMetadata,
  date = new Date(),
): ResolvedFilenameContext {
  let url: URL | null = null;
  try {
    url = new URL(metadata.url);
  } catch {
    // slugifyUrl still provides a safe fallback for malformed URLs.
  }

  return {
    slug: slugifyUrl(metadata.url),
    title: metadata.metaTitle,
    domain: url?.hostname.replace(/^www\./iu, '') ?? 'untitled',
    date: dateToken(date),
  };
}

function hasKnownTokens(template: string): boolean {
  for (const match of template.matchAll(TOKEN_RE)) {
    if (!ALLOWED_TOKENS.has((match[1] ?? '').toLocaleLowerCase())) return false;
  }
  return true;
}

export function validateFilenameTemplate(template: string): ValidationResult {
  const trimmed = template.trim();
  if (!trimmed) return { error: 'filenameEmpty' };
  if (CONTROL_CHARS_RE.test(trimmed)) {
    CONTROL_CHARS_RE.lastIndex = 0;
    return { error: 'filenameControlChars' };
  }
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    return { error: 'filenamePath' };
  }
  if (!hasKnownTokens(trimmed) || /[{}]/u.test(trimmed.replace(TOKEN_RE, ''))) {
    return { error: 'filenameUnknownToken' };
  }
  return { value: trimmed };
}

export function validateSubfolder(subfolder: string): ValidationResult {
  const normalized = subfolder.trim().replaceAll('\\', '/');
  if (!normalized) return { value: '' };
  if (
    normalized.startsWith('/') ||
    /^[a-z]:/iu.test(normalized) ||
    normalized.includes('://') ||
    normalized.split('/').some((segment) => segment === '..')
  ) {
    return { error: 'subfolderRelative' };
  }
  if (CONTROL_CHARS_RE.test(normalized)) {
    CONTROL_CHARS_RE.lastIndex = 0;
    return { error: 'subfolderControlChars' };
  }

  const segments = normalized
    .split('/')
    .map((segment) => protectReservedName(safeSubfolderSegment(segment)))
    .filter(Boolean);
  if (!segments.length) return { value: '' };
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    return { error: 'subfolderSegment' };
  }
  return { value: segments.join('/') };
}

export function normalizeExportSettings(value: unknown): ExportSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_EXPORT_SETTINGS };
  const candidate = value as Partial<ExportSettings>;
  const templateResult = validateFilenameTemplate(
    typeof candidate.filenameTemplate === 'string'
      ? candidate.filenameTemplate
      : DEFAULT_EXPORT_SETTINGS.filenameTemplate,
  );
  const subfolderResult = validateSubfolder(
    typeof candidate.subfolder === 'string' ? candidate.subfolder : '',
  );
  const batchSubfolderResult = validateSubfolder(
    typeof candidate.batchSubfolder === 'string'
      ? candidate.batchSubfolder
      : DEFAULT_EXPORT_SETTINGS.batchSubfolder,
  );
  return {
    version: 1,
    filenameTemplate: templateResult.value ?? DEFAULT_EXPORT_SETTINGS.filenameTemplate,
    subfolder: subfolderResult.value ?? '',
    batchSubfolder:
      batchSubfolderResult.value ?? DEFAULT_EXPORT_SETTINGS.batchSubfolder,
    batchOutput: normalizeBatchOutput(candidate.batchOutput),
  };
}

export async function loadExportSettings(): Promise<ExportSettings> {
  try {
    const stored = await browserApi.storage.local.get({
      [SETTINGS_KEY]: DEFAULT_EXPORT_SETTINGS,
    });
    return normalizeExportSettings(stored[SETTINGS_KEY]);
  } catch {
    return { ...DEFAULT_EXPORT_SETTINGS };
  }
}

export function saveExportSettings(settings: ExportSettings): Promise<void> {
  // Route full-object writes through the same queue as field patches. This
  // prevents an options save from racing a batch-output change.
  return updateExportSettings(normalizeExportSettings(settings)).then(() => undefined);
}

let settingsUpdateQueue: Promise<void> = Promise.resolve();

/**
 * Merge a settings patch against the latest stored value in a serialized
 * queue. Popup controls update different fields, so full-object writes from
 * concurrent handlers must not erase each other's changes.
 */
export function updateExportSettings(
  patch: Partial<ExportSettings>,
): Promise<ExportSettings> {
  const operation = settingsUpdateQueue.then(async () => {
    const current = await loadExportSettings();
    const next = normalizeExportSettings({ ...current, ...patch });
    await browserApi.storage.local.set({ [SETTINGS_KEY]: next });
    return next;
  });
  settingsUpdateQueue = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

export function filenameForMetadata(
  metadata: PageMetadata,
  template: string,
  date = new Date(),
): string {
  const validTemplate = validateFilenameTemplate(template).value
    ?? DEFAULT_EXPORT_SETTINGS.filenameTemplate;
  const context = filenameTokenValues(metadata, date);
  const expanded = validTemplate.replace(TOKEN_RE, (_match, token: string) => {
    const value = context[token.toLocaleLowerCase() as keyof ResolvedFilenameContext];
    return safeText(value ?? '');
  });
  const withExtension = expanded.toLocaleLowerCase().endsWith('.md')
    ? expanded
    : `${expanded}.md`;
  const safeName = safeText(withExtension).replace(/\.md$/iu, '.md');
  if (!safeName || safeName === '.md') return 'untitled.md';

  const base = safeName.toLocaleLowerCase().endsWith('.md')
    ? safeName.slice(0, -3)
    : safeName;
  const limitedBase = base
    .slice(0, Math.max(1, MAX_FILENAME_LENGTH - '.md'.length))
    .replace(/^\.+|\.+$/gu, '')
    .replace(/-$/u, '');
  return `${protectReservedName(limitedBase || 'untitled')}.md`;
}

export function downloadPath(
  metadata: PageMetadata,
  settings: ExportSettings,
  date = new Date(),
): string {
  const filename = filenameForMetadata(metadata, settings.filenameTemplate, date);
  const subfolder = validateSubfolder(settings.subfolder).value ?? '';
  return subfolder ? `${subfolder}/${filename}` : filename;
}
