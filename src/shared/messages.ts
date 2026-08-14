import type { BatchReport } from './types';

export interface OffscreenDownloadMessage {
  type: 'download-markdown';
  content: string;
  filename: string;
}

export interface OffscreenDownloadResponse {
  ok: boolean;
  downloadId?: number;
  error?: string;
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
