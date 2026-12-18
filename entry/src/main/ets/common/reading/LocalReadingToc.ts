import type { JsonObject } from '@reader/core-harmony';
import type { ReaderOperationRuntimePort } from '../ReaderRuntimeOwnerPort';
import { LOCAL_SOURCE_ID, type LocalReadingToc, type LocalReadingTocEntry } from './LocalReadingFlowTypes';
import { decodeReaderDirectoryDisplayMetadata } from './ReaderDirectoryDisplayMetadata';
import { assertNonBlankString, requireNonNegativeInteger, requireObject, requireString } from './ReadingRpcCodec';
import { classifyRemoteReadingCommandFailure, RemoteReadingGatewayError } from './RemoteReadingContract';

type LocalTocRequestGuard = () => boolean;

export async function requestLocalBook(runtime: ReaderOperationRuntimePort, command: string, bookId: string,
  params: JsonObject, isCurrent?: LocalTocRequestGuard): Promise<JsonObject> {
  let data: JsonObject;
  try {
    const response = await runtime.request(command, { bookId, ...params },
      isCurrent === undefined ? {} : { shouldCancel: (): boolean => !isCurrent() });
    data = response.data;
  } catch (error) {
    const classificationCommand = command === 'local_book.chapter.content' ? 'chapter.content' : 'book.toc';
    throw classifyRemoteReadingCommandFailure(classificationCommand, error);
  }
  if (data['sourceId'] !== LOCAL_SOURCE_ID) {
    throw new RemoteReadingGatewayError('invalidResponse', `${command} returned a non-local sourceId`, 'book.toc');
  }
  if (data['bookId'] !== bookId) {
    throw new RemoteReadingGatewayError('invalidResponse', `${command} returned a mismatched bookId`, 'book.toc');
  }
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
    throw new RemoteReadingGatewayError('invalidResponse', 'local_book.toc returned invalid toc', 'book.toc');
  }
  const entries: LocalReadingTocEntry[] = [];
  const seenIndices = new Set<number>();
  for (const rawEntry of rawToc) {
    const entry = requireObject(rawEntry, 'local_book.toc entry');
    const index = requireNonNegativeInteger(entry, 'index', 'local_book.toc entry');
    if (seenIndices.has(index)) {
      throw new RemoteReadingGatewayError('invalidResponse', 'local_book.toc returned duplicate chapter index', 'book.toc');
    }
    seenIndices.add(index);
    requireString(entry, 'url', 'local_book.toc entry');
    const level = entry['level'] === undefined ? undefined :
      requireNonNegativeInteger(entry, 'level', 'local_book.toc entry');
    if (level === 0) {
      throw new RemoteReadingGatewayError('invalidResponse', 'local_book.toc returned invalid navigation level', 'book.toc');
    }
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
