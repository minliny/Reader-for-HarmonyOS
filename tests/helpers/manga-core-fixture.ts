import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import type { createRealCoreCliRuntime } from './real-core-cli-runtime.ts';

type Runtime = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;
type Chapter = { sourceId: string; bookId: string; chapterId: string };
type ShelfAdmission = { book: JsonObject; firstImage: JsonObject };

export async function mangaSourceVersion(cli: Runtime, sourceId: string): Promise<string> {
  const { data } = await cli.request('source.list');
  const source = (data['sources'] as JsonObject[]).find(item => item['sourceId'] === sourceId);
  const version = source?.['sourceVersion'];
  assert.equal(typeof version, 'string');
  return version as string;
}

export function mangaManifest(chapter: Chapter, manifestVersion: string, sourceRuleVersion: string, pageCount = 1) {
  // A portable snapshot requires the canonical page identifier of the edition.
  const hash = createHash('sha256').update('reader.manga.page.v1');
  for (const field of [chapter.sourceId, chapter.bookId, chapter.chapterId, manifestVersion]) {
    const fieldLength = Buffer.alloc(8);
    fieldLength.writeBigUInt64BE(BigInt(Buffer.byteLength(field)));
    hash.update(fieldLength).update(field);
  }
  const pages = Array.from({ length: pageCount }, (_, ordinal) => {
    const index = Buffer.alloc(4);
    index.writeUInt32BE(ordinal);
    const pageId = 'mp1:' + hash.copy().update(index).digest('hex');
    return { pageId, resourceRef: `manga:${pageId}`, ordinal };
  });
  return {
    chapter,
    manifestVersion,
    sourceRuleVersion,
    decodeRevision: 'identity-v1',
    pages,
  };
}

export async function applyMangaSnapshot(
  cli: Runtime,
  manifests: ReturnType<typeof mangaManifest>[],
  heads: Array<{ chapter: Chapter; manifestVersion: string }>,
  bookshelf?: ShelfAdmission | ShelfAdmission[],
): Promise<void> {
  const { data } = await cli.request('runtime.storage.export');
  const snapshot = JSON.parse(data['payload'] as string);
  snapshot.manga = { ...snapshot.manga, policyVersion: 1, manifests, heads };
  if (bookshelf !== undefined) {
    const entries = Array.isArray(bookshelf) ? bookshelf : [bookshelf];
    snapshot.bookshelf = entries.map(({ book }) => book);
    snapshot.manga.admissions = entries.map(({ firstImage }) => firstImage);
  }
  const payload = JSON.stringify(snapshot);
  const manifest = {
    ...(data['manifest'] as JsonObject),
    bytes: Buffer.byteLength(payload),
    checksum: createHash('sha256').update(payload).digest('hex'),
  };
  await cli.request('runtime.storage.apply', { payload, manifest });
}
