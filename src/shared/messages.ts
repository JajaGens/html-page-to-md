import type { BatchReport, BatchStatus } from './types';

export interface OffscreenReadyMessage {
  type: 'offscreen-ready';
}

export interface OffscreenReadyResponse {
  ok: boolean;
}

export interface OffscreenCreateBlobMessage {
  type: 'create-markdown-blob';
  content: string;
  /** 'combined' raises the size limit to the aggregated batch budget. */
  kind?: 'page' | 'combined';
}

export interface OffscreenCreateBlobResponse {
  ok: boolean;
  blobUrl?: string;
  error?: string;
}

export interface OffscreenZipFile {
  name: string;
  content: string;
}

export interface OffscreenCreateZipBlobMessage {
  type: 'create-zip-blob';
  files: OffscreenZipFile[];
}

export interface OffscreenRevokeBlobMessage {
  type: 'revoke-markdown-blob';
  blobUrl: string;
}

export interface BatchStartMessage {
  type: 'batch-start';
  tabIds: number[];
}

export interface BatchStartResponse {
  ok: boolean;
  jobId?: string;
  report?: BatchReport;
  error?: string;
}

export interface BatchProgressMessage {
  type: 'batch-progress';
  jobId: string;
  completed: number;
  total: number;
  succeeded: number;
  failed: number;
  currentUrl?: string;
}

export interface BatchCompleteMessage {
  type: 'batch-complete';
  jobId: string;
  report: BatchReport;
}

export interface BatchStatusMessage {
  type: 'batch-status';
}

export interface BatchStatusResponse {
  ok: boolean;
  active?: BatchStatus;
}
