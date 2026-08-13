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

export interface ExportSettings {
  version: 1;
  filenameTemplate: string;
  subfolder: string;
}
