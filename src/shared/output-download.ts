/**
 * Page to Markdown — developed by JajaGens.
 * Non-commercial use only. See the repository LICENSE for full terms.
 */

import type { OffscreenZipFile } from './messages';

export type GeneratedDownloadPayload =
  | { kind: 'page'; content: string }
  | { kind: 'combined'; content: string }
  | { kind: 'zip'; files: OffscreenZipFile[] };

export type DownloadCreatedHandler = (downloadId: number) => void | Promise<void>;
