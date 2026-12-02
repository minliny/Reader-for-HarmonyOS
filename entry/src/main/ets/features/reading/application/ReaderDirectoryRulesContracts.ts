import type { ReaderDirectoryNavigationNode } from './ReaderDirectoryNavigation';

export interface ReaderDirectoryRulesPreviewProof {
  previewId: string;
  inputRevision: string;
  rulesRevision: string;
  navigationRevision: string;
}

export interface ReaderDirectoryRulesPreview {
  bookId: string;
  proof: ReaderDirectoryRulesPreviewProof;
  nodeCount: number;
  readableChapterCount: number;
  offset: number;
  nodes: ReaderDirectoryNavigationNode[];
  nextOffset?: number;
}
