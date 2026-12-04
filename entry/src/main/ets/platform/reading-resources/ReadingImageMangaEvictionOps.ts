import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import { readerHostFilesDirectory } from '../../common/diagnostics/ReaderPublicFixtureScope';
import {
  CACHE_FORMAT_VERSION,
  LEGACY_CACHE_FORMAT_VERSION,
  MANGA_BUDGET_CALIBRATION_MS,
  MANGA_IDENTITY_METADATA_BYTES,
  MANGA_READ_TTL_SECONDS,
  type MangaBudgetInventory,
  type MangaExpiryGuard,
  type MangaExternalFile,
  type MangaExternalStorage,
  type MangaInventoryFile,
  type MangaStorageAuthority,
  type MangaStorageBuckets,
  type MangaStorageCapacity,
  type MangaStorageChapter,
  type MangaStorageGrant,
  type MangaStoragePolicy,
  type MangaStorageReason,
  type MangaStorageScope,
} from './ReadingImageDiskCacheTypes';
import {
  assertMangaStorageChapter,
  bookHash,
  bookMutationKey,
  computeMangaStorageBuckets,
  fetchAuthorityClassBatch,
  fetchAuthorityPolicyBatch,
  listFileIfPresent,
  mangaChapterKey,
  mangaDerivedDeletionFilesForChapter,
  readDiskManifestIdentityAnyVersion,
  readMangaMetadataBytes,
  sha256Text,
  statIfPresent,
} from './ReadingImageDiskFsOps';

export interface ReadingImageMangaEvictionState {
  closed: boolean;
  configuredCleanupTtlSeconds: number | undefined;
  mangaStorageEpoch: number;
  mangaBudgetInventory: MangaBudgetInventory | undefined;
  mangaInventoryRevision: number;
  mangaRestoreRequests: number;
  mangaRestoreBlocked: boolean;
  mangaOrdinaryReservedBytes: number;
  mangaReservedBytes: number;
  inFlightWriteRevision: number;
}

export interface ReadingImageMangaEvictionContext {
  filesDir(): string;
  rootDirectory(): string;
  legacyRootDirectory(): string;
  state: ReadingImageMangaEvictionState;
  mangaAuthority(): MangaStorageAuthority | undefined;
  mangaExternal(): MangaExternalStorage | undefined;
  mangaPhysicalKey(stat: fileIo.Stat): string;
  mangaStorageCapacity(): Promise<MangaStorageCapacity>;
  enqueueMangaPolicy<T>(operation: () => Promise<T>): Promise<T>;
  enqueueBookMutation(key: string, work: () => Promise<void>): Promise<void>;
  hasInFlightWrite(path: string): boolean;
  hasBookMutationTail(bookKey: string): boolean;
  hasMangaBusy(key: string): boolean;
  hasMangaEvicting(key: string): boolean;
  getMangaEvicting(key: string): MangaStorageGrant | undefined;
  setMangaEvicting(key: string, grant: MangaStorageGrant): void;
  deleteMangaEvicting(key: string): void;
  snapshotMangaEvicting(): Array<[string, MangaStorageGrant]>;
  hasMangaClaiming(key: string): boolean;
  addMangaClaiming(key: string): void;
  deleteMangaClaiming(key: string): void;
  removeVerifiedDigest(path: string): void;
  unlinkIfPresent(path: string): Promise<void>;
  deleteAuxCachePaths?: (absPaths: string[]) => Promise<void>;
}

export function invalidateMangaBudgetInventoryOps(ctx: ReadingImageMangaEvictionContext): void {
  ctx.state.mangaInventoryRevision++;
  ctx.state.mangaBudgetInventory = undefined;
}

function isActiveWriteOrStagingPath(ctx: ReadingImageMangaEvictionContext, path: string): boolean {
  if (ctx.hasInFlightWrite(path)) return true;
  const tmpIdx = path.indexOf('.tmp-');
  return tmpIdx >= 0 && ctx.hasInFlightWrite(path.slice(0, tmpIdx));
}

export async function mangaInventoryOps(ctx: ReadingImageMangaEvictionContext): Promise<MangaInventoryFile[]> {
  const result: MangaInventoryFile[] = [];
  for (const root of [ctx.rootDirectory(), ctx.legacyRootDirectory()]) {
    await collectMangaFilesOps(ctx, root, [], result);
  }
  const external = ctx.mangaExternal();
  if (external !== undefined) {
    for (const file of await external.inventory()) {
      if (!file.path.startsWith(`${readerHostFilesDirectory(ctx.filesDir())}/`) || file.path.split('/').indexOf('..') >= 0) {
        throw new Error('manga external path escapes app storage');
      }
      const stat = await statIfPresent(file.path);
      if (stat === undefined || !stat.isFile()) continue;
      result.push({
        ...file, size: stat.size, physicalKey: ctx.mangaPhysicalKey(stat), mtime: String(stat.mtimeNs), external: true,
      });
    }
  }
  return result;
}

async function collectMangaFilesOps(
  ctx: ReadingImageMangaEvictionContext,
  directory: string,
  inheritedOwners: MangaStorageChapter[],
  result: MangaInventoryFile[],
  inheritedIdentityCorrupt: boolean = false,
): Promise<void> {
  const names = await listFileIfPresent(directory);
  if (names.length === 0) return;
  const nameSet = new Set<string>(names);
  let owners = inheritedOwners;
  let identityCorrupt = inheritedIdentityCorrupt;
  const identityPath = `${directory}/manga-identity.json`;
  if (nameSet.has('manga-identity.json')) {
    try {
      const raw = await readMangaMetadataBytes(identityPath, MANGA_IDENTITY_METADATA_BYTES, (): boolean => !ctx.state.closed);
      const value = JSON.parse(util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(raw)) as MangaStorageChapter;
      assertMangaStorageChapter(value);
      const expected = `${ctx.rootDirectory()}/${await bookHash(value.sourceId, value.bookId)}/.manga/` +
        `${await sha256Text(value.chapterId)}/${await sha256Text(value.contentVersion)}`;
      owners = expected === directory ? [value] : [];
      identityCorrupt = false;
    } catch (_) {
      owners = [];
      identityCorrupt = true;
    }
  } else if (owners.length === 0 && nameSet.has('manifest.json')) {
    const manifest = await readDiskManifestIdentityAnyVersion(
      directory, [CACHE_FORMAT_VERSION, LEGACY_CACHE_FORMAT_VERSION], (): boolean => !ctx.state.closed, undefined, true, true,
    );
    if (manifest !== undefined && manifest.manga !== true) return;
  }
  for (const name of names) {
    const path = `${directory}/${name}`;
    const stat = await statIfPresent(path);
    if (stat === undefined) continue;
    if (stat.isDirectory()) await collectMangaFilesOps(ctx, path, owners, result, identityCorrupt);
    else if (stat.isFile()) {
      result.push({
        path, owners, live: false, size: stat.size, physicalKey: ctx.mangaPhysicalKey(stat),
        mtime: String(stat.mtimeNs), external: false,
        ...(identityCorrupt ? { identityCorrupt: true } : {}),
      });
    }
  }
}

async function mangaInventoryForBudgetOps(ctx: ReadingImageMangaEvictionContext): Promise<MangaInventoryFile[]> {
  const external = ctx.mangaExternal();
  if (external !== undefined && external.tracksPublishedFiles !== true) return mangaInventoryOps(ctx);
  const s = ctx.state;
  const cached = s.mangaBudgetInventory;
  const now = Date.now();
  const epoch = s.mangaStorageEpoch;
  if (cached !== undefined && cached.epoch === epoch && now >= cached.calibratedAt &&
    now - cached.calibratedAt <= MANGA_BUDGET_CALIBRATION_MS) return Array.from(cached.files.values());
  const revision = s.mangaInventoryRevision;
  const files = await mangaInventoryOps(ctx);
  if (!s.closed && epoch === s.mangaStorageEpoch && revision === s.mangaInventoryRevision) {
    const byPath = new Map<string, MangaInventoryFile>();
    for (const file of files) byPath.set(file.path, file);
    s.mangaBudgetInventory = { epoch, calibratedAt: now, files: byPath };
  }
  return files;
}

export async function readMangaBudgetOps(
  ctx: ReadingImageMangaEvictionContext,
): Promise<{ buckets: MangaStorageBuckets; capacity: MangaStorageCapacity; revision: number }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const revision = ctx.state.mangaInventoryRevision;
    const buckets = await computeMangaStorageBuckets(ctx.mangaAuthority(), await mangaInventoryForBudgetOps(ctx));
    const capacity = await ctx.mangaStorageCapacity();
    if (revision === ctx.state.mangaInventoryRevision) return { buckets, capacity, revision };
  }
  throw new Error('MANGA_CACHE_INVENTORY_CHANGED');
}

export async function recordMangaBudgetPathOps(
  ctx: ReadingImageMangaEvictionContext,
  path: string,
  owners: MangaStorageChapter[],
  external: boolean,
): Promise<void> {
  ctx.state.mangaInventoryRevision++;
  const inventory = ctx.state.mangaBudgetInventory;
  if (inventory === undefined) return;
  try {
    if (!path.startsWith(`${readerHostFilesDirectory(ctx.filesDir())}/`) || path.split('/').includes('..')) {
      invalidateMangaBudgetInventoryOps(ctx);
      return;
    }
    const stat = await statIfPresent(path);
    if (ctx.state.mangaBudgetInventory !== inventory) return;
    if (stat === undefined || !stat.isFile()) { invalidateMangaBudgetInventoryOps(ctx); return; }
    if (!external && path.endsWith('/manga-identity.json') && inventory.files.get(path)?.owners.length !== 1) {
      const prefix = path.slice(0, path.lastIndexOf('/') + 1);
      for (const knownPath of inventory.files.keys()) {
        if (knownPath !== path && knownPath.startsWith(prefix)) { invalidateMangaBudgetInventoryOps(ctx); return; }
      }
    }
    inventory.files.set(path, {
      path, owners, live: false, size: stat.size,
      physicalKey: ctx.mangaPhysicalKey(stat), mtime: String(stat.mtimeNs), external,
    });
    ctx.state.mangaInventoryRevision++;
  } catch (_) { invalidateMangaBudgetInventoryOps(ctx); }
}

export function mangaBudgetFileRemovedOps(ctx: ReadingImageMangaEvictionContext, path: string): void {
  ctx.state.mangaInventoryRevision++;
  const files = ctx.state.mangaBudgetInventory?.files;
  files?.delete(path);
  if (files !== undefined && path.endsWith('/manga-identity.json')) {
    const prefix = path.slice(0, path.lastIndexOf('/') + 1);
    for (const knownPath of files.keys()) {
      if (knownPath.startsWith(prefix)) { invalidateMangaBudgetInventoryOps(ctx); return; }
    }
  }
}

async function removeMangaInventoryFilesOps(
  ctx: ReadingImageMangaEvictionContext,
  files: MangaExternalFile[],
  remove: () => Promise<boolean>,
): Promise<boolean> {
  let removed = false;
  try {
    removed = await remove();
    if (removed) for (const file of files) mangaBudgetFileRemovedOps(ctx, file.path);
    return removed;
  } finally {
    if (!removed) invalidateMangaBudgetInventoryOps(ctx);
  }
}

async function mangaPolicyStepOps<T>(
  ctx: ReadingImageMangaEvictionContext,
  batched: boolean,
  operation: () => Promise<T>,
): Promise<T> {
  return batched ? ctx.enqueueMangaPolicy(operation) : operation();
}

async function mangaMaintenanceHasCapacityOps(ctx: ReadingImageMangaEvictionContext): Promise<boolean> {
  const { buckets, capacity } = await readMangaBudgetOps(ctx);
  return buckets.ordinaryBytes + ctx.state.mangaOrdinaryReservedBytes <= capacity.cacheBudgetBytes &&
    capacity.freeBytes >= capacity.systemReserveBytes + ctx.state.mangaReservedBytes;
}

export async function evictMangaCandidatesOps(
  ctx: ReadingImageMangaEvictionContext,
  reason: MangaStorageReason,
  scope?: MangaStorageScope,
  enough?: () => Promise<boolean>,
  batched: boolean = false,
): Promise<void> {
  const authority = ctx.mangaAuthority();
  const s = ctx.state;
  if (authority === undefined || s.closed) return;
  const hasCapacity = enough ?? (reason === 'capacity' ?
    (): Promise<boolean> => mangaMaintenanceHasCapacityOps(ctx) : undefined);
  const epoch = s.mangaStorageEpoch;
  const expiry: MangaExpiryGuard | undefined = reason === 'expiry' ? {
    nowSeconds: Math.floor(Date.now() / 1000),
    ttlSeconds: s.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS,
  } : undefined;
  const current = (): boolean => !s.closed && ctx.mangaAuthority() === authority && epoch === s.mangaStorageEpoch &&
    s.mangaRestoreRequests === 0 && !s.mangaRestoreBlocked &&
    (expiry === undefined || expiry.ttlSeconds === (s.configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS));
  const localAtRead = new Map(ctx.snapshotMangaEvicting());
  const pending = await authority.pending();
  const active = new Set(pending.map(grant => mangaChapterKey(grant)));
  await mangaPolicyStepOps(ctx, batched, async (): Promise<void> => {
    if (!current()) return;
    for (const [key, grant] of localAtRead) {
      if (!active.has(key) && ctx.getMangaEvicting(key) === grant) ctx.deleteMangaEvicting(key);
    }
  });
  if (!current()) return;
  for (const grant of pending) {
    if (!current()) return;
    if (scope !== undefined && (grant.sourceId !== scope.sourceId || grant.bookId !== scope.bookId)) continue;
    await mangaPolicyStepOps(ctx, batched, async (): Promise<void> => {
      if (!current() || ctx.hasBookMutationTail(bookMutationKey(grant.sourceId, grant.bookId))) return;
      if (batched && !(await authority.pending()).some(latest => latest.grantToken === grant.grantToken &&
        mangaChapterKey(latest) === mangaChapterKey(grant))) return;
      await removeMangaGrantOps(ctx, grant, current);
    });
    if (batched) await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
  }
  await reclaimUnownedAndMissingMangaFilesOps(ctx, current, scope);
  if (hasCapacity !== undefined && await hasCapacity()) return;
  const candidates = await authority.candidates(reason, scope, expiry);
  const classSnapshot = new Map(candidates.map((candidate, index) => [mangaChapterKey(candidate), index]));
  const policySnapshot = candidates.length > 0 && reason === 'expiry' && authority.policyBatch !== undefined ?
    await fetchAuthorityPolicyBatch(authority, candidates) : undefined;
  if (policySnapshot !== undefined && policySnapshot.length !== candidates.length) throw new Error('MANGA_CACHE_POLICY_BATCH_INVALID');
  const classes = candidates.length === 0 ? [] : policySnapshot?.map(policy => policy.status) ??
    (authority.classifyBatch === undefined ? undefined : await fetchAuthorityClassBatch(authority, candidates));
  if (classes !== undefined && classes.length !== candidates.length) throw new Error('MANGA_CACHE_CLASSIFY_BATCH_INVALID');
  for (const candidate of candidates) {
    if (!current()) return;
    await mangaPolicyStepOps(ctx, batched, async (): Promise<void> => {
      const key = mangaChapterKey(candidate);
      if (!current() || ctx.hasMangaBusy(key) || ctx.hasMangaEvicting(key)) return;
      if (ctx.hasBookMutationTail(bookMutationKey(candidate.sourceId, candidate.bookId))) return;
      const index = classSnapshot?.get(key);
      const classification = classes === undefined || index === undefined ? await authority.classify(candidate) : classes[index];
      if (classification !== 'cache') return;
      if (expiry !== undefined && (policySnapshot !== undefined || authority.policy !== undefined)) {
        const policy = policySnapshot === undefined || index === undefined ? await authority.policy!(candidate) : policySnapshot[index];
        if (policy.status !== 'cache' || policy.inUse !== false || (policy.lastReadAt !== null &&
          (!Number.isSafeInteger(policy.lastReadAt) || policy.lastReadAt < 0 ||
            policy.lastReadAt >= expiry.nowSeconds - expiry.ttlSeconds))) return;
      }
      if (!current() || ctx.hasMangaBusy(key)) return;
      ctx.addMangaClaiming(key);
      let grant: MangaStorageGrant | undefined;
      try { grant = await authority.claim(candidate, expiry); }
      finally { ctx.deleteMangaClaiming(key); }
      if (grant === undefined) return;
      if (mangaChapterKey(grant) !== key || grant.grantToken.trim().length === 0) throw new Error('invalid manga eviction grant');
      ctx.setMangaEvicting(key, grant);
      await removeMangaGrantOps(ctx, grant, current);
    });
    if (hasCapacity !== undefined && await hasCapacity()) return;
    if (batched) await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
  }
  if (!current()) return;
  await trimMangaDownloadDerivedOps(ctx, reason, scope, hasCapacity, batched);
}

function mangaDerivedPolicyEligibleOps(
  configuredCleanupTtlSeconds: number | undefined,
  policy: MangaStoragePolicy,
  reason: MangaStorageReason,
): boolean {
  if ((reason === 'clear' ? (policy.status !== 'cache' && policy.status !== 'download') : policy.status !== 'download') ||
    policy.inUse !== false) return false;
  if (policy.lastReadAt !== null && (!Number.isSafeInteger(policy.lastReadAt) || policy.lastReadAt < 0)) return false;
  return reason !== 'expiry' || policy.lastReadAt === null ||
    policy.lastReadAt < Math.floor(Date.now() / 1000) -
    (configuredCleanupTtlSeconds ?? MANGA_READ_TTL_SECONDS);
}

export async function mangaCleanableBytesOps(
  ctx: ReadingImageMangaEvictionContext,
  files: MangaInventoryFile[],
): Promise<number> {
  const physical = await mangaCleanablePhysicalKeysOps(ctx, files);
  const sizes = new Map<string, number>();
  for (const file of files) if (physical.has(file.physicalKey)) {
    sizes.set(file.physicalKey, Math.max(file.size, sizes.get(file.physicalKey) ?? 0));
  }
  return Array.from(sizes.values()).reduce((sum, bytes) => sum + bytes, 0);
}

export async function mangaCleanablePhysicalKeysOps(
  ctx: ReadingImageMangaEvictionContext,
  files: MangaInventoryFile[],
): Promise<Set<string>> {
  const authority = ctx.mangaAuthority();
  if (authority?.policy === undefined || files.length === 0) return new Set<string>();
  const ordinaryCandidates = new Set((await authority.candidates('clear')).map(chapter => mangaChapterKey(chapter)));
  const chapters = new Map<string, MangaStorageChapter>();
  for (const file of files) if (file.external) for (const owner of file.owners) {
    chapters.set(mangaChapterKey(owner), owner);
  }
  const chapterValues = Array.from(chapters.values());
  let values: MangaStoragePolicy[];
  if (authority.policyBatch !== undefined) {
    values = await fetchAuthorityPolicyBatch(authority, chapterValues) ?? [];
  } else {
    values = new Array<MangaStoragePolicy>(chapterValues.length);
    const batchSize = 32;
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < chapterValues.length) {
        const start = next; next = Math.min(chapterValues.length, next + batchSize);
        const batch = chapterValues.slice(start, next);
        const result = await Promise.all(batch.map(chapter => authority.policy!(chapter)));
        result.forEach((value, offset): void => { values[start + offset] = value; });
      }
    };
    await Promise.all([worker(), worker()]);
  }
  if (values.length !== chapters.size) throw new Error('MANGA_CACHE_POLICY_BATCH_INVALID');
  const eligible = new Set<string>();
  Array.from(chapters.keys()).forEach((key, index): void => {
    const policy = values[index];
    if (mangaDerivedPolicyEligibleOps(ctx.state.configuredCleanupTtlSeconds, policy, 'clear')) eligible.add(key);
  });
  const physical = new Set<string>();
  const isEligible = (file: MangaInventoryFile): boolean => {
    if (file.live || isActiveWriteOrStagingPath(ctx, file.path) || file.owners.length === 0) return false;
    const ownersEligible = file.external ?
      file.owners.every(owner => eligible.has(mangaChapterKey(owner))) :
      file.owners.every(owner => ordinaryCandidates.has(mangaChapterKey(owner)));
    if (!ownersEligible) return false;
    return !file.owners.some(owner => {
      const key = mangaChapterKey(owner);
      return ctx.hasMangaBusy(key) || ctx.hasMangaEvicting(key) || ctx.hasMangaClaiming(key) ||
        ctx.hasBookMutationTail(bookMutationKey(owner.sourceId, owner.bookId));
    });
  };
  const eligibleByPhysicalKey = new Map<string, boolean>();
  for (const file of files) {
    eligibleByPhysicalKey.set(file.physicalKey, eligibleByPhysicalKey.get(file.physicalKey) !== false && isEligible(file));
  }
  for (const [key, ok] of eligibleByPhysicalKey) if (ok) physical.add(key);
  return physical;
}

export async function trimMangaDownloadDerivedOps(
  ctx: ReadingImageMangaEvictionContext,
  reason: MangaStorageReason,
  scope?: MangaStorageScope,
  enough?: () => Promise<boolean>,
  batched: boolean = false,
): Promise<void> {
  const authority = ctx.mangaAuthority();
  const external = ctx.mangaExternal();
  const s = ctx.state;
  if (authority?.policy === undefined || external?.removeDerived === undefined || s.closed) return;
  const epoch = s.mangaStorageEpoch;
  if (enough !== undefined && await enough()) return;
  const candidates = new Map<string, MangaStorageChapter>();
  for (const file of await mangaInventoryOps(ctx)) if (file.external) for (const owner of file.owners) {
    if (scope === undefined || (owner.sourceId === scope.sourceId && owner.bookId === scope.bookId)) {
      candidates.set(mangaChapterKey(owner), owner);
    }
  }
  for (const chapter of candidates.values()) {
    await mangaPolicyStepOps(ctx, batched, async (): Promise<void> => {
      const key = mangaChapterKey(chapter);
      const bookKey = bookMutationKey(chapter.sourceId, chapter.bookId);
      if (ctx.hasMangaBusy(key) || ctx.hasMangaEvicting(key) || ctx.hasMangaClaiming(key) || ctx.hasBookMutationTail(bookKey)) return;
      const current = async (): Promise<boolean> => {
        if (s.closed || epoch !== s.mangaStorageEpoch || s.mangaRestoreRequests > 0 || s.mangaRestoreBlocked ||
          ctx.hasMangaBusy(key) || ctx.hasMangaEvicting(key)) return false;
        const policy = await authority.policy!(chapter);
        return !s.closed && epoch === s.mangaStorageEpoch && s.mangaRestoreRequests === 0 && !s.mangaRestoreBlocked &&
          !ctx.hasMangaBusy(key) && !ctx.hasMangaEvicting(key) &&
          mangaDerivedPolicyEligibleOps(s.configuredCleanupTtlSeconds, policy, reason);
      };
      ctx.addMangaClaiming(key);
      try {
        if (!(await current())) return;
        await ctx.enqueueBookMutation(bookKey, async (): Promise<void> => {
          if (!(await current())) return;
          const selected = mangaDerivedDeletionFilesForChapter(chapter, await mangaInventoryOps(ctx),
            (path: string): boolean => isActiveWriteOrStagingPath(ctx, path));
          if (selected === undefined || !(await current())) return;
          s.inFlightWriteRevision += 1;
          await removeMangaInventoryFilesOps(ctx, selected, (): Promise<boolean> => external.removeDerived!(chapter, selected, current));
        });
      } catch (_) {
        // Retry in next maintenance pass on partial display removal failure.
      } finally { ctx.deleteMangaClaiming(key); }
    });
    if (enough !== undefined && await enough()) return;
    if (batched) await new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
  }
}

export function mangaDeletionFilesOps(
  ctx: ReadingImageMangaEvictionContext,
  chapter: MangaStorageChapter,
  files: MangaInventoryFile[],
): MangaInventoryFile[] | undefined {
  const key = mangaChapterKey(chapter);
  const matching = files.filter(file => file.owners.some(owner => mangaChapterKey(owner) === key));
  const unsafe = new Set(files.filter(alias => alias.live || alias.owners.length === 0 ||
    alias.owners.some(owner => mangaChapterKey(owner) !== key)).map(alias => alias.physicalKey));
  for (const file of matching) {
    if (file.live || file.owners.some(owner => mangaChapterKey(owner) !== key) || isActiveWriteOrStagingPath(ctx, file.path)) return undefined;
    if (unsafe.has(file.physicalKey)) return undefined;
  }
  return matching;
}

export async function removeMangaGrantOps(
  ctx: ReadingImageMangaEvictionContext,
  grant: MangaStorageGrant,
  isCurrent?: () => boolean,
): Promise<boolean> {
  const key = mangaChapterKey(grant);
  ctx.setMangaEvicting(key, grant);
  const authority = ctx.mangaAuthority();
  if (authority === undefined) return false;
  let removed = false;
  try {
    if (ctx.hasMangaBusy(key) || isCurrent?.() === false) return false;
    await ctx.enqueueBookMutation(bookMutationKey(grant.sourceId, grant.bookId), async (): Promise<void> => {
      if (ctx.hasMangaBusy(key) || isCurrent?.() === false) return;
      const files = await mangaInventoryOps(ctx);
      const matching = mangaDeletionFilesOps(ctx, grant, files);
      if (matching === undefined || isCurrent?.() === false) return;
      const external = matching.filter(file => file.external);
      if (external.length > 0) {
        ctx.state.inFlightWriteRevision += 1;
        const storage = ctx.mangaExternal();
        if (storage === undefined ||
          !(await removeMangaInventoryFilesOps(ctx, external, (): Promise<boolean> => storage.remove(grant, external)))) return;
      }
      const removedPaths: string[] = [];
      try {
        for (const file of matching) if (!file.external && !file.path.endsWith('/manga-identity.json')) {
          ctx.removeVerifiedDigest(file.path);
          await ctx.unlinkIfPresent(file.path);
          removedPaths.push(file.path);
        }
        for (const file of matching) if (!file.external && file.path.endsWith('/manga-identity.json')) {
          await ctx.unlinkIfPresent(file.path);
        }
        removed = true;
      } finally {
        if (removedPaths.length > 0 && ctx.deleteAuxCachePaths !== undefined) {
          try {
            await ctx.deleteAuxCachePaths(removedPaths);
          } catch (error) {
            console.warn('[ReadingImageMangaEvictionOps] aux delete failed after manga physical removal:', String(error));
          }
        }
      }
    });
  } catch (_) { removed = false; }
  finally {
    await authority.complete(grant, removed);
    if (removed) ctx.deleteMangaEvicting(key);
  }
  return removed;
}

async function unlinkReclaimedBatch(
  ctx: ReadingImageMangaEvictionContext,
  files: MangaInventoryFile[],
  current: () => boolean,
  canUnlink: (file: MangaInventoryFile) => Promise<boolean>,
): Promise<void> {
  for (const file of files) {
    if (!current()) return;
    if (!file.path.endsWith('/manga-identity.json') && await canUnlink(file)) {
      ctx.removeVerifiedDigest(file.path);
      await ctx.unlinkIfPresent(file.path);
      mangaBudgetFileRemovedOps(ctx, file.path);
    }
  }
  for (const file of files) {
    if (!current()) return;
    if (file.path.endsWith('/manga-identity.json') && await canUnlink(file)) {
      await ctx.unlinkIfPresent(file.path);
      mangaBudgetFileRemovedOps(ctx, file.path);
    }
  }
}

async function reclaimUnownedAndMissingMangaFilesOps(
  ctx: ReadingImageMangaEvictionContext,
  current: () => boolean,
  scope?: MangaStorageScope,
): Promise<void> {
  if (!current()) return;
  if (scope === undefined) {
    try {
      await ctx.mangaExternal()?.clearOrphans?.(current);
    } catch (_) {
      // External orphan reclamation is best-effort; proceed with local inventory checks.
    }
  }
  if (!current()) return;
  const authority = ctx.mangaAuthority();
  if (authority === undefined) return;
  const files = await mangaInventoryForBudgetOps(ctx);
  if (!current()) return;
  const owners = new Map<string, MangaStorageChapter>();
  for (const file of files) {
    if (file.external || file.identityCorrupt === true || file.owners.length === 0) continue;
    for (const owner of file.owners) {
      owners.set(mangaChapterKey(owner), owner);
    }
  }
  const uniqueOwners = Array.from(owners.values());
  const classes = new Map<string, string>();
  if (uniqueOwners.length > 0) {
    if (authority.classifyBatch !== undefined) {
      const resolved = await fetchAuthorityClassBatch(authority, uniqueOwners);
      if (resolved.length !== uniqueOwners.length) return;
      for (let i = 0; i < uniqueOwners.length; i++) {
        classes.set(mangaChapterKey(uniqueOwners[i]), resolved[i]);
      }
    } else {
      for (const owner of uniqueOwners) {
        if (!current()) return;
        classes.set(mangaChapterKey(owner), await authority.classify(owner));
      }
    }
  }
  const unownedReclaimable: MangaInventoryFile[] = [];
  const ownedByBook = new Map<string, MangaInventoryFile[]>();
  for (const file of files) {
    if (!current()) return;
    if (file.external || file.live || file.identityCorrupt === true || isActiveWriteOrStagingPath(ctx, file.path)) continue;
    if (file.path.endsWith('/storage-policy.json') || file.path.includes('/.clear/')) continue;
    if (file.owners.length === 0) {
      if (scope === undefined && file.path.includes('/.manga/')) unownedReclaimable.push(file);
      continue;
    }
    if (scope !== undefined && !file.owners.some(o => o.sourceId === scope.sourceId && o.bookId === scope.bookId)) {
      continue;
    }
    const allMissingAndIdle = file.owners.every(o => {
      const key = mangaChapterKey(o);
      return classes.get(key) === 'missing' &&
        !ctx.hasMangaBusy(key) &&
        !ctx.hasBookMutationTail(bookMutationKey(o.sourceId, o.bookId));
    });
    if (allMissingAndIdle) {
      const first = file.owners[0];
      const bookKey = bookMutationKey(first.sourceId, first.bookId);
      const group = ownedByBook.get(bookKey) ?? [];
      group.push(file);
      ownedByBook.set(bookKey, group);
    }
  }
  if ((unownedReclaimable.length === 0 && ownedByBook.size === 0) || !current()) return;
  if (unownedReclaimable.length > 0) {
    await unlinkReclaimedBatch(ctx, unownedReclaimable, current,
      async (file: MangaInventoryFile): Promise<boolean> => !isActiveWriteOrStagingPath(ctx, file.path));
  }
  for (const [bookKey, group] of ownedByBook.entries()) {
    if (!current()) return;
    await ctx.enqueueBookMutation(bookKey, async (): Promise<void> => {
      if (!current()) return;
      const freshClasses = new Map<string, string>();
      const canUnlink = async (file: MangaInventoryFile): Promise<boolean> => {
        if (!current() || isActiveWriteOrStagingPath(ctx, file.path)) return false;
        for (const owner of file.owners) {
          const key = mangaChapterKey(owner);
          if (ctx.hasMangaBusy(key)) return false;
          let status = freshClasses.get(key);
          if (status === undefined) {
            status = await authority.classify(owner);
            freshClasses.set(key, status);
          }
          if (status !== 'missing') return false;
        }
        return true;
      };
      await unlinkReclaimedBatch(ctx, group, current, canUnlink);
    });
  }
  invalidateMangaBudgetInventoryOps(ctx);
}
