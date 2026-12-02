import type { image } from '@kit.ImageKit';
import type { ReaderDirectoryTargetProof } from './ReaderDirectoryTargetProof';
import type { RemoteReadingPositionMigration } from './RemoteReadingPositionMigration';

/** A resident range in the immutable chapter's absolute scalar space. */
export type ReadingDocumentRange = {
  readonly startScalar: number;
  readonly endScalar: number;
  readonly totalScalars: number;
};

/** One body image anchored to Core's canonical chapter scalar space. */
export type ReadingSessionImage = {
  readonly source: string;
  readonly baseUrl: string | undefined;
  readonly startScalar: number;
  readonly endScalar: number;
  readonly state: 'pending' | 'ready' | 'failed';
  readonly pixelMap: image.PixelMap | undefined;
  readonly fileUri: string;
  readonly intrinsicWidth: number;
  readonly intrinsicHeight: number;
  readonly displayWidth?: number;
  readonly displayHeight?: number;
  readonly imageWidthBasisPoints?: number;
  readonly revision: string;
};

/**
 * One materialized chapter consumed by the native reading session.
 *
 * Local and remote acquisition may use different Core commands, but after
 * materialization they must enter the same reading-session shape. Physical
 * pagination remains platform-owned and is deliberately not stored here.
 */
export type ReadingSessionChapter = {
  readonly sourceId: string;
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  /** Exact remote TOC URL used by source-backed chapter tools. */
  readonly chapterUrl: string | undefined;
  readonly content: string;
  readonly documentRange?: ReadingDocumentRange;
  /** Shared text-only identity across defensive DTO copies; owns no native images. */
  readonly textLayoutIdentity?: { readonly content: string; readonly documentRange?: ReadingDocumentRange };
  readonly images: ReadingSessionImage[];
  readonly contentVersion: string;
  /** Core canonical/processing evidence, distinct from the Host document hash. */
  readonly directoryTargetProof?: ReaderDirectoryTargetProof;
  readonly catalogRevision?: string;
  readonly bodyVersion?: string;
  readonly processingVersion?: string;
  readonly positionMigration?: RemoteReadingPositionMigration;
  /** Older bytes remain usable offline without claiming new-extractor proof. */
  readonly cacheRefreshRequired?: boolean;
  readonly sourceCorrectionRequired?: boolean;
  readonly extractionVia: 'local' | 'rule' | 'js';
};
