import fileIo from '@ohos.file.fs';
import { readerHostFilesDirectory } from '../../common/diagnostics/ReaderPublicFixtureScope';
import {
  CACHE_FORMAT_VERSION,
  LEGACY_CACHE_FORMAT_VERSION,
  TEXT_CACHE_OWNER,
  type MangaInventoryFile,
  type MangaStorageAuthority,
  type MangaStorageCapacity,
  type MangaStorageChapter,
  type MangaStorageCleanup,
  type ReadingImageCleanupInventory,
  type ReadingImageStorageSnapshot,
  type ReadingImageStorageSummary,
  type ReadingInventoryFile,
  type ReadingTextStorageChapter,
  type ReadingTextStorageImageChapter,
  type ReadingTextStoragePolicy,
} from './ReadingImageDiskCacheTypes';
import {
  bookHash,
  bookMutationKey,
  fetchAuthorityClassSnapshot,
  isTextOwnershipManifest,
  legacyBookHash,
  listFileIfPresent,
  mangaChapterKey,
  readTextManifestIdentityAnyVersion,
  statIfPresent,
} from './ReadingImageDiskFsOps';

export interface ReadingImageStorageInventoryContext {
  filesDir(): string;
  rootDirectory(): string;
  legacyRootDirectory(): string;
  isClosed(): boolean;
  inFlightWriteRevision(): number;
  hasInFlightWrite(path: string): boolean;
  hasBookMutationTail(bookKey: string): boolean;
  loadMangaStorageAuthority(): Promise<void>;
  mangaAuthority(): MangaStorageAuthority | undefined;
  mangaInventory(): Promise<MangaInventoryFile[]>;
  mangaCleanablePhysicalKeys(files: MangaInventoryFile[]): Promise<Set<string>>;
  mangaStorageCapacity(): Promise<MangaStorageCapacity>;
  mangaPhysicalKey(stat: fileIo.Stat): string;
  ordinalChapterDirectory(identity: { sourceId: string; bookId: string; chapterIndex: number; contentVersion: string; }): Promise<string>;
  legacyChapterDirectory(identity: { sourceId: string; bookId: string; chapterIndex: number; contentVersion: string; }): Promise<string>;
}

function textStorageKey(chapter: ReadingTextStorageChapter): string {
  return JSON.stringify([chapter.sourceId, chapter.bookId, chapter.chapterIndex]);
}

export async function readingInventoryOps(ctx: ReadingImageStorageInventoryContext): Promise<ReadingInventoryFile[]> {
  const result: ReadingInventoryFile[] = await ctx.mangaInventory();
  for (const root of [ctx.rootDirectory(), ctx.legacyRootDirectory()]) {
    await collectTextStorageFilesOps(ctx, root, result);
  }
  const paths = new Map<string, ReadingInventoryFile>();
  for (const file of result) {
    const previous = paths.get(file.path);
    if (previous === undefined || file.textOwner !== undefined) paths.set(file.path, file);
  }
  return Array.from(paths.values());
}

async function collectTextStorageFilesOps(
  ctx: ReadingImageStorageInventoryContext,
  directory: string,
  result: ReadingInventoryFile[],
): Promise<void> {
  const names = await listFileIfPresent(directory);
  if (names.length === 0) return;
  const entrySet = new Set<string>(names);
  let owner: ReadingTextStorageChapter | undefined;
  const knownFiles = new Set<string>();
  const isCurrent = (): boolean => !ctx.isClosed();
  if (entrySet.has('manifest.json')) {
    const manifest = await readTextManifestIdentityAnyVersion(
      directory, [CACHE_FORMAT_VERSION, LEGACY_CACHE_FORMAT_VERSION], isCurrent, 'manifest.json', true, true,
    );
    if (manifest !== undefined && isTextOwnershipManifest(manifest)) {
      const expected = manifest.formatVersion === CACHE_FORMAT_VERSION ?
        await ctx.ordinalChapterDirectory(manifest) : await ctx.legacyChapterDirectory(manifest);
      if (directory === expected) {
        owner = { sourceId: manifest.sourceId, bookId: manifest.bookId, chapterIndex: manifest.chapterIndex };
        knownFiles.add('manifest.json');
        for (const hash of manifest.resourceHashes) knownFiles.add(`${hash}.bin`);
      }
    }
  }
  if (entrySet.has('text-identity.json')) {
    const manifest = await readTextManifestIdentityAnyVersion(
      directory, [CACHE_FORMAT_VERSION], isCurrent, 'text-identity.json', true, true,
    );
    if (manifest !== undefined && isTextOwnershipManifest(manifest) && manifest.cacheOwner === TEXT_CACHE_OWNER) {
      const expected = await ctx.ordinalChapterDirectory(manifest);
      if (directory === expected) {
        owner = { sourceId: manifest.sourceId, bookId: manifest.bookId, chapterIndex: manifest.chapterIndex };
        knownFiles.add('text-identity.json');
        for (const hash of manifest.resourceHashes) knownFiles.add(`${hash}.bin`);
      }
    }
  }
  for (const name of names) {
    const path = `${directory}/${name}`;
    const stat = await statIfPresent(path);
    if (stat === undefined) continue;
    if (stat.isDirectory()) {
      if (name !== '.manga' && name !== '.clear') await collectTextStorageFilesOps(ctx, path, result);
    } else if (stat.isFile() && owner !== undefined && knownFiles.has(name)) {
      result.push({
        path, owners: [], textOwner: owner, live: false, size: stat.size,
        physicalKey: ctx.mangaPhysicalKey(stat), mtime: String(stat.mtimeNs), external: false,
      });
    }
  }
}

export async function captureReadingStorageInventoryOps(
  ctx: ReadingImageStorageInventoryContext,
): Promise<ReadingImageStorageSnapshot> {
  await ctx.loadMangaStorageAuthority();
  const writeRevision = ctx.inFlightWriteRevision();
  const files = await readingInventoryOps(ctx);
  const physical = new Map<string, ReadingInventoryFile[]>();
  for (const file of files) {
    const aliases = physical.get(file.physicalKey) ?? [];
    aliases.push(file); physical.set(file.physicalKey, aliases);
  }
  const chapters = new Map<string, ReadingTextStorageImageChapter>();
  const protectedChapters = new Map<string, ReadingTextStorageChapter>();
  let scanChanged = false;
  for (const aliases of physical.values()) {
    const text = aliases.filter(file => file.textOwner !== undefined);
    const owner = text[0]?.textOwner;
    if (owner === undefined) continue;
    const key = textStorageKey(owner);
    const measured = chapters.get(key) ?? { ...owner, contentBytes: 0 };
    measured.contentBytes += Math.max(...aliases.map(file => file.size));
    for (const file of aliases) {
      if (file.textOwner === undefined || file.live || ctx.hasInFlightWrite(file.path) ||
        ctx.hasBookMutationTail(bookMutationKey(owner.sourceId, owner.bookId)) ||
        textStorageKey(file.textOwner) !== key) protectedChapters.set(key, owner);
      const stat = await statIfPresent(file.path);
      if (stat === undefined || ctx.mangaPhysicalKey(stat) !== file.physicalKey || String(stat.mtimeNs) !== file.mtime) {
        scanChanged = true;
        protectedChapters.set(key, owner);
        continue;
      }
      const seconds = Math.floor(Number(stat.mtimeNs) / 1000000000);
      if (Number.isSafeInteger(seconds) && seconds >= 0) {
        measured.cachedAtSeconds = Math.max(measured.cachedAtSeconds ?? 0, seconds);
      }
    }
    if (protectedChapters.has(key)) {
      for (const file of text) {
        const known = file.textOwner!;
        protectedChapters.set(textStorageKey(known), known);
      }
    }
    chapters.set(key, measured);
  }
  return {
    files, writeRevision: scanChanged ? -1 : writeRevision,
    hostImageChapters: Array.from(chapters.values()), protectedChapters: Array.from(protectedChapters.values()),
  };
}

export async function readingStorageSummaryOps(
  ctx: ReadingImageStorageInventoryContext,
  snapshot: ReadingImageStorageSnapshot,
  textPolicy: (chapter: ReadingTextStorageChapter) => ReadingTextStoragePolicy | undefined,
): Promise<ReadingImageStorageSummary> {
  const physical = new Map<string, ReadingInventoryFile[]>();
  const owners = new Map<string, MangaStorageChapter>();
  for (const file of snapshot.files) {
    const aliases = physical.get(file.physicalKey) ?? [];
    aliases.push(file); physical.set(file.physicalKey, aliases);
    for (const owner of file.owners) owners.set(mangaChapterKey(owner), owner);
  }
  const classes = await fetchAuthorityClassSnapshot(ctx.mangaAuthority(), Array.from(owners.values()));
  const mangaEligible = await ctx.mangaCleanablePhysicalKeys(snapshot.files);
  const protectedText = new Set(snapshot.protectedChapters.map(chapter => textStorageKey(chapter)));
  let totalBytes = 0, retainedBytes = 0, automaticBytes = 0, cleanableBytes = 0, classificationKnown = true;
  for (const [physicalKey, aliases] of physical) {
    const size = Math.max(...aliases.map(file => file.size));
    let retained = false, known = true, removable = true;
    const hasText = aliases.some(file => file.textOwner !== undefined);
    for (const file of aliases) {
      if (file.live || ctx.hasInFlightWrite(file.path)) removable = false;
      if (file.textOwner !== undefined) {
        const policy = textPolicy(file.textOwner);
        if (policy === undefined) { known = false; removable = false; }
        else { retained = retained || policy.retained; removable = removable && !policy.retained && !policy.inUse; }
        if (protectedText.has(textStorageKey(file.textOwner))) removable = false;
        if (ctx.hasBookMutationTail(bookMutationKey(file.textOwner.sourceId, file.textOwner.bookId))) removable = false;
      } else if (file.owners.length > 0) {
        for (const owner of file.owners) {
          const classification = classes.get(mangaChapterKey(owner)) ?? 'unknown';
          if (classification === 'unknown' || classification === 'missing') known = false;
          retained = retained || (!file.external && classification === 'download');
        }
        if (hasText || !mangaEligible.has(physicalKey)) removable = false;
      } else {
        if (!file.path.endsWith('/storage-policy.json') && !file.path.startsWith(`${ctx.rootDirectory()}/.clear/`)) known = false;
        removable = false;
      }
    }
    totalBytes += size;
    if (retained) retainedBytes += size;
    else {
      automaticBytes += size;
      if (known && removable) cleanableBytes += size;
    }
    classificationKnown = classificationKnown && known;
  }
  const capacity = await ctx.mangaStorageCapacity();
  return {
    totalBytes, retainedBytes, automaticBytes,
    cleanableBytes: !ctx.isClosed() && snapshot.writeRevision === ctx.inFlightWriteRevision() ? cleanableBytes : undefined,
    availableBytes: capacity.freeBytes, classificationKnown,
  };
}

export async function readingStorageBookIndexOps(
  ctx: ReadingImageStorageInventoryContext,
  snapshot: ReadingImageStorageSnapshot,
): Promise<Map<string, number | undefined>> {
  const byBook = new Map<string, Map<string, number>>();
  for (const file of snapshot.files) {
    const owners: { sourceId: string; bookId: string; }[] = file.textOwner === undefined ? file.owners : [file.textOwner];
    for (const owner of owners) {
      const key = JSON.stringify([owner.sourceId, owner.bookId]);
      const physical = byBook.get(key) ?? new Map<string, number>();
      physical.set(file.physicalKey, Math.max(file.size, physical.get(file.physicalKey) ?? 0));
      byBook.set(key, physical);
    }
  }
  const unknown = new Set<string>();
  for (const file of snapshot.files) {
    if (file.textOwner === undefined && file.owners.length === 0) {
      for (const root of [ctx.rootDirectory(), ctx.legacyRootDirectory()]) {
        if (!file.path.startsWith(`${root}/`)) continue;
        const hash = file.path.substring(root.length + 1).split('/')[0];
        if (/^[0-9a-f]{64}$/.test(hash)) unknown.add(hash);
      }
    }
  }
  const index = new Map<string, number | undefined>();
  for (const [key, physical] of byBook) {
    const [sourceId, bookId] = JSON.parse(key) as string[];
    const unknownOwner = unknown.has(await bookHash(sourceId, bookId)) || unknown.has(await legacyBookHash(sourceId, bookId));
    index.set(key, unknownOwner ? undefined : Array.from(physical.values()).reduce((sum, bytes) => sum + bytes, 0));
  }
  return index;
}

export function hasUnattributedReadingStorageFilesOps(
  ctx: ReadingImageStorageInventoryContext,
  snapshot: ReadingImageStorageSnapshot,
): boolean {
  const roots = [ctx.rootDirectory(), ctx.legacyRootDirectory()];
  for (const file of snapshot.files) {
    if (file.textOwner !== undefined || file.owners.length > 0) continue;
    for (const root of roots) {
      if (!file.path.startsWith(`${root}/`)) continue;
      const hash = file.path.substring(root.length + 1).split('/')[0];
      if (/^[0-9a-f]{64}$/.test(hash)) return true;
    }
  }
  return false;
}

export async function readingStorageCleanupReceiptOps(
  ctx: ReadingImageStorageInventoryContext,
  before: ReadingImageCleanupInventory,
): Promise<MangaStorageCleanup> {
  void readerHostFilesDirectory(ctx.filesDir());
  for (let attempt = 0; attempt < 2; attempt++) {
    const writeRevision = ctx.inFlightWriteRevision();
    const after = await readingInventoryOps(ctx);
    const retained = new Set(after.map(file => file.physicalKey));
    const released = new Set<string>();
    const removedPaths = new Set<string>();
    let deletedBytes = 0;
    for (const file of before.files) {
      if (await statIfPresent(file.path) !== undefined) continue;
      removedPaths.add(file.path);
      if (!retained.has(file.physicalKey) && !released.has(file.physicalKey)) {
        released.add(file.physicalKey); deletedBytes += file.size;
      }
    }
    if (!ctx.isClosed() && writeRevision === ctx.inFlightWriteRevision()) {
      return { deletedBytes, deletedFiles: removedPaths.size };
    }
  }
  throw new Error('DOWNLOAD_STORAGE_INVENTORY_CHANGED');
}
