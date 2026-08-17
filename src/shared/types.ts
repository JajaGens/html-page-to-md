export interface PageMetadata {
  url: string;
  metaTitle: string;
  metaDescription: string;
  metaKeywords: string;
  canonical: string;
}

export interface MarkdownStats {
  characters: number;
  headings: number;
}

export type ExtractionMode = 'page' | 'selection';

export interface ProcessedPage {
  metadata: PageMetadata;
  markdown: string;
  stats: MarkdownStats;
  mode: ExtractionMode;
}

export interface SelectionState {
  hasSelection: boolean;
  textLength: number;
}

export type BatchOutputMode = 'separate' | 'combined' | 'zip';

export interface ExportSettings {
  version: 1;
  filenameTemplate: string;
  subfolder: string;
  batchSubfolder: string;
  batchOutput: BatchOutputMode;
}

export interface BatchReportItem {
  tabId: number;
  title: string;
  url: string;
  ok: boolean;
  filename?: string;
  error?: string;
  errorKey?: string;
}

export interface BatchReport {
  jobId: string;
  createdAt: number;
  total: number;
  succeeded: number;
  failed: number;
  items: BatchReportItem[];
  /** Single artifact (combined .md or .zip) when the batch aggregates output. */
  outputFile?: string;
}

export type BatchOutputPhase = 'processing' | 'complete';

export interface BatchJobState {
  jobId: string;
  createdAt: number;
  tabIds: number[];
  nextIndex: number;
  completed: number;
  succeeded: number;
  failed: number;
  items: Array<BatchReportItem | null>;
  settings: ExportSettings;
  /** Persisted so service-worker restarts do not lose an aggregate artifact. */
  outputPhase?: BatchOutputPhase;
  outputFile?: string;
}
