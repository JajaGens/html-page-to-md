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
