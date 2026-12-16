import type { JsonObject } from '@reader/core-harmony';
import type { ReaderOperationRuntimePort } from '../ReaderRuntimeOwnerPort';
import { LOCAL_SOURCE_ID, type LocalReadingToc, type LocalReadingTocEntry } from './LocalReadingFlowTypes';
import { decodeReaderDirectoryDisplayMetadata } from './ReaderDirectoryDisplayMetadata';
import { assertNonBlankString, requireNonNegativeInteger, requireObject, requireString } from './ReadingRpcCodec';

type LocalTocRequestGuard = () => boolean;

export async function requestLocalBook(runtime: ReaderOperationRuntimePort, command: string, bookId: string,
  params: JsonObject, isCurrent?: LocalTocRequestGuard): Promise<JsonObject> {
  const { data } = await runtime.request(command, { bookId, ...params }, isCurrent === undefined ? {} : { shouldCancel: (): boolean => !isCurrent() });
  if (data['sourceId'] !== LOCAL_SOURCE_ID) throw new Error(`${command} returned a non-local sourceId`);
  if (data['bookId'] !== bookId) throw new Error(`${command} returned a mismatched bookId`);
  return data;
}

export async function loadLocalReadingToc(
  runtimeOwner: ReaderOperationRuntimePort,
  bookId: string,
  isCurrent?: LocalTocRequestGuard,
): Promise<LocalReadingToc> {
  assertNonBlankString(bookId, 'bookId');
  const data = await requestLocalBook(runtimeOwner, 'local_book.toc', bookId, {}, isCurrent);
  const rawToc = data['toc'];
  if (!Array.isArray(rawToc)) {
    throw new Error('local_book.toc returned invalid toc');
  }
  const entries: LocalReadingTocEntry[] = [];
  const seenIndices = new Set<number>();
  for (const rawEntry of rawToc) {
    const entry = requireObject(rawEntry, 'local_book.toc entry');
    const index = requireNonNegativeInteger(entry, 'index', 'local_book.toc entry');
    if (seenIndices.has(index)) {
      throw new Error('local_book.toc returned duplicate chapter index');
    }
    seenIndices.add(index);
    requireString(entry, 'url', 'local_book.toc entry');
    const level = entry['level'] === undefined ? undefined :
      requireNonNegativeInteger(entry, 'level', 'local_book.toc entry');
    if (level === 0) throw new Error('local_book.toc returned invalid navigation level');
    entries.push({
      index,
      title: requireString(entry, 'title', 'local_book.toc entry'),
      ...decodeReaderDirectoryDisplayMetadata(entry),
      level,
      downloadState: 'unknown',
    });
  }
  return { bookId, entries };
}
