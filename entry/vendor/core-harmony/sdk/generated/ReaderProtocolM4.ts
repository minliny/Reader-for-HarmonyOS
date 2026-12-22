// GENERATED FILE — DO NOT EDIT.
// Generator: scripts/generate-protocol-bindings.mjs
// Inputs and SHA-256 fingerprints:
//   protocol/reader-command.schema.json  e65c1a9bd6613979d427178b7a81c2a0c71abe2c3dcec6fd30196abe918fbc35
//   protocol/reader-event.schema.json  773098c8d6677651f673a14ae51adfd38b964abb08aad3620a614247a9a46602
//   protocol/reader-runtime-config.schema.json  574a0741b16c8803b28a24c91f28e60084d99a6f8a052c66c9627391da22871e
//   protocol/reader-m2-bindings.schema.json  c0b186444af2c1e8facaa385f27393d66e6a573be1d1399ba86831be93b339aa
//   protocol/reader-m2-host.schema.json  f74615cd4fa59a1d5b284f36cc958fa05c55432e9d9d773a1540c2114de4ea98
//   protocol/reader-m2-sources.schema.json  9c18d4b3f6f9d69fa1bfbc2652afca6d247b1f4660dce8a9afc766d041786e60
//   protocol/reader-m2-source-receipts.schema.json  ec7eb3696e653992272bd7cbf8117fa525704a73ec384e2183dbec716aa786cc
//   protocol/reader-m2-search.schema.json  05504c32457fe81ce8f5ce9f387d5e83352b8be67451c44601cfe3545e5d9972
//   protocol/reader-m2-download.schema.json  ad1dcd655280eff33ad53c099fa5a8d4a670e76306f0472243465408cf108554
//   protocol/reader-m2-reading.schema.json  fbb56ca5ca79008b89175303053b185366a23aa0f25cd58b4c8f9374418b554d
//   protocol/reader-m3-bindings.schema.json  e7619cd6fb5be91788de9609fa942b30b93cd3ec596f1184edbc42219f6a6aac
//   protocol/reader-m3-manga.schema.json  079c3b969d02a6de4ae2dcc92d8e2945b6e876af2a09b9911388474d6f38e740
//   protocol/reader-m3-speech.schema.json  2b4f58a59c1329782fa90bd271217d2187a292171577cc9cb89cac1dbc54fed4
//   protocol/reader-m3-reading-entry.schema.json  cb9f04605baf3975d109703c32da3e955aed6957d0f481757645be7a1691641e
//   protocol/reader-m4-bindings.schema.json  bb78c962b91c0a02fae8ceef042595650c739f6fc96a0f57cffedfb3b8a5c60f
//   protocol/rpc-dispatch-exceptions.json  23dc4b427e25336ab45a6556189197d2c36faccf429b1510788404cd7e631b02

import type { JsonValue } from '../reader_core.ts';

export interface M4LibraryPackageExportParams {
  readonly password: string;
}

export interface M4LibraryPackageExportData {
  readonly format: string;
  readonly version: number;
  readonly content: string;
  readonly packageSha256: string;
  readonly businessSha256?: string;
  readonly byteLength: number;
}

export interface M4LibraryPackageInspectParams {
  readonly includeLocalOriginals?: boolean;
  readonly includeSourceLibraryId?: boolean;
  readonly content: string;
  readonly password: string;
}

export interface M4LibraryPackageInspectData {
  readonly format: string;
  readonly version: number;
  readonly packageSha256: string;
  readonly businessSha256?: string;
  readonly byteLength: number;
  readonly createdAtUnixMillis: number;
  readonly scope: string;
  readonly resourcesIncluded: boolean;
  readonly counts: M4LibraryPackageInspectCounts;
  readonly localOriginals?: readonly JsonValue[];
  readonly sourceLibraryId?: string;
}

export interface M4LibraryPackageInspectCounts {
  readonly books: number;
  readonly shelfEntries: number;
  readonly progressEntries: number;
  readonly historyEntries: number;
  readonly bookmarks: number;
  readonly highlights: number;
  readonly groups: number;
  readonly readRecords: number;
  readonly sources: number;
  readonly configurationEntries: number;
}

export interface M4LibraryPackageRestoreApplyParams {
  readonly operationId: string;
  readonly packageSha256: string;
  readonly password: string;
  readonly content: string;
  readonly quarantineRestoredRules?: boolean;
}

export interface M4LibraryPackageRestoreApplyData {
  readonly operationId: string;
  readonly packageSha256: string;
  readonly status: M4LibraryPackageRestoreApplyDataStatus;
}

export type M4LibraryPackageRestoreApplyDataStatus = "committedCurrent" | "committedHistorical";

export interface M4LibraryPackageRestoreStatusParams {
  readonly operationId: string;
  readonly packageSha256: string;
}

export interface M4LibraryPackageRestoreStatusData {
  readonly operationId: string;
  readonly packageSha256: string;
  readonly status: M4LibraryPackageRestoreStatusDataStatus;
}

export type M4LibraryPackageRestoreStatusDataStatus = "missing" | "committedCurrent" | "committedHistorical";

export interface M4LibraryResourceRestoreStatusParams {
  readonly binding: M4LibraryResourceRestoreBinding;
}

export interface M4LibraryResourceRestoreBinding {
  readonly schemaVersion: number;
  readonly parentOperationId: string;
  readonly packageSha256: string;
  readonly bundleSha256: string;
  readonly childOperationId: string;
  readonly bookId: string;
  readonly originalSha256: string;
  readonly originalBytes: number;
  readonly sourceFormat: string;
  readonly targetBasis?: string;
}

export interface M4LibraryResourceRestoreData {
  readonly binding: M4LibraryResourceRestoreBinding;
  readonly status: M4LibraryResourceRestoreDataStatus;
  readonly parentStatus: string;
  readonly book?: M4LibraryResourceRestoreBook | null;
  readonly rollbackToken?: M4ImportLocalBookRollbackToken | null;
  readonly originalExpectation?: M4LocalBookOriginalExpectationData | null;
  readonly writeGeneration?: string | null;
}

export type M4LibraryResourceRestoreDataStatus = "missing" | "persisted" | "finalized" | "rolledBack";

export interface M4LibraryResourceRestoreBook {
  readonly bookId: string;
  readonly title: string;
  readonly author: string;
}

export interface M4ImportLocalBookRollbackToken {
  readonly kind: "localBook";
  readonly token: M4ImportRollbackTokenBody;
}

export type M4ImportLocalBookRollbackTokenKind = "localBook";

export interface M4ImportRollbackTokenBody {
  readonly transactionId: string;
  readonly journal: JsonValue;
}

export interface M4LocalBookOriginalExpectationData {
  readonly schemaVersion: number;
  readonly original: M4LocalBookOriginalData;
  readonly basis: string;
}

export interface M4LocalBookOriginalData {
  readonly schemaVersion: number;
  readonly provenance: string;
  readonly bookId: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly sourceFormat: string;
  readonly fileName?: string;
}

export interface M4LibraryResourceRestorePersistParams {
  readonly binding: M4LibraryResourceRestoreBinding;
  readonly parsed: M4ImportLocalBookParseData;
}

export interface M4ImportLocalBookParseData {
  readonly kind: "localBook";
  readonly preview: M4ImportLocalBookPreview;
}

export type M4ImportLocalBookParseDataKind = "localBook";

export interface M4ImportLocalBookPreview {
  readonly input: M4LocalBookParseParams;
  readonly summary: M4LocalBookImportData;
  readonly contentSha256: string;
}

export interface M4LocalBookParseParams {
  readonly bookId: string;
  readonly title?: string;
  readonly author?: string;
  readonly fileName?: string;
  readonly filePath?: string;
  readonly text?: string;
  readonly bytesBase64?: string;
  readonly format?: string;
}

export interface M4LocalBookImportData {
  readonly integrity?: M4LocalBookIntegrity;
  readonly book: M4LocalBookImportBook;
  readonly format: string;
  readonly encoding: string;
  readonly byteLen: number;
  readonly charLen: number;
  readonly chapterCount: number;
  readonly toc: readonly M4BookTocEntryData[];
}

export interface M4LocalBookIntegrity {
  readonly schemaVersion: number;
  readonly parserVersion: string;
  readonly readability: M4LocalBookIntegrityReadability;
  readonly sourceDocumentCount: number;
  readonly warnings: readonly string[];
}

export type M4LocalBookIntegrityReadability = "complete" | "recoverable" | "metadataOnly" | "unreadable" | "unverified";

export interface M4LocalBookImportBook {
  readonly bookId: string;
  readonly title: string;
  readonly author: string;
  readonly coverUrl?: string;
  readonly intro?: string;
  readonly kind?: string;
  readonly lastChapter?: string;
  readonly variables?: Readonly<Record<string, string>>;
}

export interface M4BookTocEntryData {
  readonly displayTitle?: string;
  readonly contextTitle?: string;
  readonly isVip?: boolean;
  readonly isPay?: boolean;
  readonly index: number;
  readonly title: string;
  readonly url: string;
  readonly level?: number;
  readonly variables?: Readonly<Record<string, string>>;
}

export interface M4RuntimeStorageBackupCreateParams {
}

export interface M4RuntimeStorageBackupCreateData {
  readonly backupId: string;
  readonly sha256: string;
  readonly format: M4RuntimeStorageBackupCreateDataFormat;
  readonly schemaUserVersion: M4RuntimeStorageBackupCreateDataSchemaUserVersion;
  readonly bytes: number;
  readonly liveProof: M4RuntimeStorageLiveDatabaseProof;
}

export type M4RuntimeStorageBackupCreateDataFormat = "library47" | "library48" | "library49" | "library50" | "library51";

export type M4RuntimeStorageBackupCreateDataSchemaUserVersion = 47 | 48 | 49 | 50 | 51;

export interface M4RuntimeStorageLiveDatabaseProof {
  readonly schemaVersion: number;
  readonly databaseIdentity: string;
  readonly libraryId: string;
  readonly writerInstanceId: string;
  readonly writeGeneration: string;
}

export interface M4RuntimeStorageBackupRestoreParams {
  readonly operationId: string;
  readonly backupId: string;
  readonly expectedSha256: string;
  readonly expectedLiveProof: M4RuntimeStorageLiveDatabaseProof;
}

export interface M4RuntimeStorageBackupRestoreData {
  readonly operationId: string;
  readonly backupId: string;
  readonly sha256: string;
  readonly format: M4RuntimeStorageBackupRestoreDataFormat;
  readonly schemaUserVersion: M4RuntimeStorageBackupRestoreDataSchemaUserVersion;
  readonly restored: boolean;
  readonly revokedResourceGrants: number;
  readonly resourceEvidenceRequiringValidation: number;
}

export type M4RuntimeStorageBackupRestoreDataFormat = "library47" | "library48" | "library49" | "library50" | "library51";

export type M4RuntimeStorageBackupRestoreDataSchemaUserVersion = 47 | 48 | 49 | 50 | 51;

export interface M4RuntimeStorageBackupRestoreStatusParams {
  readonly operationId: string;
  readonly expectedLiveProof?: M4RuntimeStorageLiveDatabaseProof | null;
}

export interface M4RuntimeStorageBackupRestoreStatusData {
  readonly operationId: string;
  readonly status: M4RuntimeStorageBackupRestoreStatusDataStatus;
  readonly liveProof?: M4RuntimeStorageLiveDatabaseProof | null;
  readonly receipt?: M4RuntimeStorageBackupRestoreReceipt | null;
}

export type M4RuntimeStorageBackupRestoreStatusDataStatus = "current" | "historical" | "notCommitted" | "unknown";

export interface M4RuntimeStorageBackupRestoreReceipt {
  readonly backupId: string;
  readonly sha256: string;
  readonly format: M4RuntimeStorageBackupRestoreReceiptFormat;
  readonly schemaUserVersion: M4RuntimeStorageBackupRestoreReceiptSchemaUserVersion;
  readonly revokedResourceGrants: number;
  readonly resourceEvidenceRequiringValidation: number;
  readonly committedLibraryId: string;
  readonly committedWriterInstanceId: string;
  readonly committedAt: number;
}

export type M4RuntimeStorageBackupRestoreReceiptFormat = "library47" | "library48" | "library49" | "library50" | "library51";

export type M4RuntimeStorageBackupRestoreReceiptSchemaUserVersion = 47 | 48 | 49 | 50 | 51;

/** M4 typed RPC method table (9 methods). */
export interface ReaderM4RpcDescriptor {
  readonly method: string;
  readonly hasParams: boolean;
}

export interface ReaderM4RpcMethodMap {
  readonly "library.package.export": { readonly params: M4LibraryPackageExportParams; readonly result: M4LibraryPackageExportData };
  readonly "library.package.inspect": { readonly params: M4LibraryPackageInspectParams; readonly result: M4LibraryPackageInspectData };
  readonly "library.package.restore.apply": { readonly params: M4LibraryPackageRestoreApplyParams; readonly result: M4LibraryPackageRestoreApplyData };
  readonly "library.package.restore.status": { readonly params: M4LibraryPackageRestoreStatusParams; readonly result: M4LibraryPackageRestoreStatusData };
  readonly "library.resource.restore.persist": { readonly params: M4LibraryResourceRestorePersistParams; readonly result: M4LibraryResourceRestoreData };
  readonly "library.resource.restore.status": { readonly params: M4LibraryResourceRestoreStatusParams; readonly result: M4LibraryResourceRestoreData };
  readonly "runtime.storage.backup.create": { readonly params: M4RuntimeStorageBackupCreateParams; readonly result: M4RuntimeStorageBackupCreateData };
  readonly "runtime.storage.backup.restore": { readonly params: M4RuntimeStorageBackupRestoreParams; readonly result: M4RuntimeStorageBackupRestoreData };
  readonly "runtime.storage.backup.restore.status": { readonly params: M4RuntimeStorageBackupRestoreStatusParams; readonly result: M4RuntimeStorageBackupRestoreStatusData };
}

export type ReaderM4MethodName = keyof ReaderM4RpcMethodMap;

export const READER_M4_RPC_DESCRIPTORS: Readonly<Record<ReaderM4MethodName, ReaderM4RpcDescriptor>> = {
  "library.package.export": { method: "library.package.export", hasParams: true },
  "library.package.inspect": { method: "library.package.inspect", hasParams: true },
  "library.package.restore.apply": { method: "library.package.restore.apply", hasParams: true },
  "library.package.restore.status": { method: "library.package.restore.status", hasParams: true },
  "library.resource.restore.persist": { method: "library.resource.restore.persist", hasParams: true },
  "library.resource.restore.status": { method: "library.resource.restore.status", hasParams: true },
  "runtime.storage.backup.create": { method: "runtime.storage.backup.create", hasParams: true },
  "runtime.storage.backup.restore": { method: "runtime.storage.backup.restore", hasParams: true },
  "runtime.storage.backup.restore.status": { method: "runtime.storage.backup.restore.status", hasParams: true },
};
