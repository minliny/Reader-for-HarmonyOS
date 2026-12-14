import fileIo from '@ohos.file.fs';
import type { JsonObject } from '@reader/core-harmony';
import { replaceReaderAtomicSnapshot } from '../../../app/ReaderAtomicSnapshotFile';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import { matchesLibraryActivation, readLibraryActivationState, type LibraryActivationFields, type LibraryActivationReadResult, type ReaderOperationRuntimePort } from '../../../common/ReaderRuntimeOwnerPort';
import type { ReadingImageClearScope, ReadingImageResourcesPort } from '../../../common/reading/ReadingFlowTypes';
import { finishReadingImageClear, operationBinding, operationObject, settleReadingReceipt, type ReadingOperationBinding, type ReadingQualifiedReceipt } from './ReadingMutationReceipt';

const MISSING = 13900002;
const ANCHOR_NAME = /^([0-9a-f-]{36})-([1-9][0-9]*)\.core-image-clear-v1\.json$/i;

export interface ReadingImageClearAnchor extends ReadingImageClearScope {
  operationId: string;
  sequence: number;
  libraryId: string;
  writerInstanceId: string;
  files: string[];
  expectedCatalogVersion?: string;
  expectedChapterId?: string;
  committedFingerprint?: string;
  committedResult?: JsonObject;
}

export function readingOperationDirectory(runtime: ReaderOperationRuntimePort,
  missing: string = 'READING_OPERATION_DURABLE_IO_UNAVAILABLE'): string {
  const context = runtime.getUIAbilityContext?.();
  if (context === undefined) throw new Error(missing);
  return readerHostFilesDirectory(context.filesDir);
}

function directory(runtime: ReaderOperationRuntimePort): string {
  return `${readingOperationDirectory(runtime, 'READING_IMAGE_CLEAR_STORAGE_UNAVAILABLE')}/reader-offline/images-v2/.clear`;
}

function nameOf(operationId: string): string {
  return `${operationId.replace('/', '-')}.core-image-clear-v1.json`;
}

function missing(error: unknown): boolean { return (error as { code?: number }).code === MISSING; }

export async function stageReadingImageClear(runtime: ReaderOperationRuntimePort, anchor: ReadingImageClearAnchor): Promise<void> {
  const parent = directory(runtime);
  try { await fileIo.mkdir(parent, true); }
  catch (error) { if (!(await fileIo.stat(parent)).isDirectory()) throw error as Error; }
  await replaceReaderAtomicSnapshot(`${parent}/${nameOf(anchor.operationId)}`, parent, JSON.stringify(anchor));
}

export async function retireReadingImageClear(runtime: ReaderOperationRuntimePort, anchor: ReadingImageClearAnchor): Promise<void> {
  const parent = directory(runtime);
  try { await fileIo.unlink(`${parent}/${nameOf(anchor.operationId)}`); }
  catch (error) { if (!missing(error)) throw error as Error; }
  const handle = await fileIo.open(parent, fileIo.OpenMode.READ_ONLY);
  try { await fileIo.fsync(handle.fd); } finally { await fileIo.close(handle); }
}

async function readAnchor(parent: string, name: string): Promise<ReadingImageClearAnchor | undefined> {
  const match = ANCHOR_NAME.exec(name);
  if (match === null) return undefined;
  let anchor: ReadingImageClearAnchor;
  try { anchor = JSON.parse(await fileIo.readText(`${parent}/${name}`)) as ReadingImageClearAnchor; }
  catch (error) {
    if (error instanceof SyntaxError || missing(error)) return undefined;
    throw error as Error;
  }
  if (anchor?.operationId !== `${match[1]}/${match[2]}` || anchor.sequence !== Number(match[2]) ||
    !Number.isSafeInteger(anchor.sequence) || typeof anchor.libraryId !== 'string' || anchor.libraryId.length === 0 ||
    typeof anchor.writerInstanceId !== 'string' || anchor.writerInstanceId.length === 0 ||
    typeof anchor.sourceId !== 'string' || anchor.sourceId.trim().length === 0 ||
    typeof anchor.bookId !== 'string' || anchor.bookId.trim().length === 0 || typeof anchor.manga !== 'boolean' ||
    (anchor.committedFingerprint !== undefined && !/^[0-9a-f]{64}$/.test(anchor.committedFingerprint)) ||
    !Array.isArray(anchor.files) || anchor.files.length === 0 || anchor.files.some(file => typeof file !== 'string') ||
    (anchor.expectedCatalogVersion !== undefined && (typeof anchor.expectedCatalogVersion !== 'string' || anchor.expectedCatalogVersion.trim().length === 0)) ||
    (anchor.expectedChapterId !== undefined && (typeof anchor.expectedChapterId !== 'string' || anchor.expectedChapterId.trim().length === 0)) ||
    (anchor.chapterIndex !== undefined && (!Number.isSafeInteger(anchor.chapterIndex) ||
      anchor.chapterIndex < 0 || anchor.sourceId === 'local' || anchor.manga))) return undefined;
  return anchor;
}

async function exactReceipt(runtime: ReaderOperationRuntimePort, anchor: ReadingImageClearAnchor,
  current: () => boolean): Promise<ReadingQualifiedReceipt | undefined> {
  const expected: JsonObject = {
    operationId: anchor.operationId, sequence: anchor.sequence, sourceId: anchor.sourceId, bookId: anchor.bookId,
    scope: anchor.chapterIndex === undefined ? 'book' : 'chapter',
  };
  if (anchor.chapterIndex !== undefined) expected['chapterIndex'] = anchor.chapterIndex;
  if (anchor.expectedCatalogVersion !== undefined) expected['expectedCatalogVersion'] = anchor.expectedCatalogVersion;
  if (anchor.expectedChapterId !== undefined) expected['expectedChapterId'] = anchor.expectedChapterId;
  const result = await runtime.request('cache.clear.operation.query', { operationId: anchor.operationId, expected }, { canDispatch: current });
  if (result.data['receipt'] === null) return undefined;
  const receipt = operationObject(result.data['receipt']);
  const binding = operationBinding(receipt['binding']), data = operationObject(receipt['result']);
  if (binding.operationId !== anchor.operationId || binding.sequence !== anchor.sequence ||
    (receipt['phase'] !== 'committed' && receipt['phase'] !== 'settled') ||
    data['scope'] !== expected['scope'])
    throw new Error('图片清理回执与原请求不符');
  return { binding, phase: receipt['phase'], data };
}

export function imageClearActivationMatches(anchor: LibraryActivationFields, activation: LibraryActivationReadResult): boolean {
  if (activation.identity === undefined) throw new Error('图片清理所属书库暂无法核实');
  return matchesLibraryActivation(anchor, activation) === 'match';
}

// Core's terminal receipt ring is finite. Preserve a matching image handoff before advancing it.
export async function retainImageClearCommit(runtime: ReaderOperationRuntimePort, binding: ReadingOperationBinding,
  activation: LibraryActivationReadResult, current: () => boolean): Promise<boolean> {
  const anchor = await readAnchor(directory(runtime), nameOf(binding.operationId));
  if (anchor === undefined || !imageClearActivationMatches(anchor, activation)) return false;
  if (anchor.committedFingerprint === binding.payloadFingerprint && anchor.committedResult !== undefined) return true;
  const receipt = await exactReceipt(runtime, anchor, current);
  if (receipt?.binding.payloadFingerprint !== binding.payloadFingerprint || !current()) throw new Error('图片清理回执已变化');
  await stageReadingImageClear(runtime, { ...anchor, committedFingerprint: binding.payloadFingerprint, committedResult: receipt.data });
  return true;
}

export async function readRetainedImageClearReceipt(runtime: ReaderOperationRuntimePort,
  original: ReadingImageClearAnchor): Promise<ReadingQualifiedReceipt | undefined> {
  const anchor = await readAnchor(directory(runtime), nameOf(original.operationId));
  if (anchor?.committedFingerprint === undefined || anchor.committedResult === undefined ||
    anchor.sequence !== original.sequence || anchor.libraryId !== original.libraryId || anchor.writerInstanceId !== original.writerInstanceId ||
    anchor.sourceId !== original.sourceId || anchor.bookId !== original.bookId || anchor.chapterIndex !== original.chapterIndex ||
    anchor.expectedCatalogVersion !== original.expectedCatalogVersion || anchor.expectedChapterId !== original.expectedChapterId ||
    anchor.manga !== original.manga || JSON.stringify(anchor.files) !== JSON.stringify(original.files)) return undefined;
  return { binding: { operationId: anchor.operationId, sequence: anchor.sequence, payloadFingerprint: anchor.committedFingerprint },
    phase: 'settled', data: operationObject(anchor.committedResult) };
}

async function recoverImageClear(runtime: ReaderOperationRuntimePort, images: ReadingImageResourcesPort,
  anchor: ReadingImageClearAnchor, current: () => boolean): Promise<void> {
  const receipt = anchor.committedFingerprint === undefined ? await exactReceipt(runtime, anchor, current) : undefined;
  if (receipt === undefined && anchor.committedFingerprint === undefined) return;
  if (receipt !== undefined) {
    await stageReadingImageClear(runtime, { ...anchor, committedFingerprint: receipt.binding.payloadFingerprint, committedResult: receipt.data });
  }
  await finishReadingImageClear(images, anchor, current, anchor.files);
  await retireReadingImageClear(runtime, anchor);
  if (receipt?.phase === 'committed' && current())
    await settleReadingReceipt(runtime, 'cache.clear.operation', receipt.binding, current);
}

/** Reopen only committed image operations. No startup path submits cache.clear. */
export async function recoverReadingImageClears(runtime: ReaderOperationRuntimePort, images: ReadingImageResourcesPort,
  current: () => boolean): Promise<void> {
  if (!current()) return;
  const parent = directory(runtime);
  let names: string[];
  try { names = await fileIo.listFile(parent); }
  catch (error) { if (missing(error)) return; throw error as Error; }
  let activation: LibraryActivationReadResult | undefined, issue: Error | undefined;
  for (const name of names) {
    if (!current()) return;
    try {
      const anchor = await readAnchor(parent, name);
      if (anchor === undefined) continue;
      activation ??= await readLibraryActivationState(runtime);
      if (matchesLibraryActivation(anchor, activation) === 'match') await recoverImageClear(runtime, images, anchor, current);
    } catch (error) {
      if (!missing(error)) issue ??= error as Error;
    }
  }
  if (issue !== undefined) throw issue;
}
