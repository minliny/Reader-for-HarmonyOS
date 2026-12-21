import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { flushRegisteredLibraryCaches } from '../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.security.cryptoFramework': `
      import { createHash } from 'node:crypto';
      export default {
        createMd() {
          const h = createHash('sha256');
          return {
            async update({ data }) {
              if (globalThis.__hostAssetsTestPauseHash) {
                await globalThis.__hostAssetsTestPauseHash();
              }
              h.update(data);
            },
            async digest() { return { data: new Uint8Array(h.digest()) }; },
          };
        },
      };
    `,
    '@ohos.file.fileuri': 'export default { FileUri: class { constructor(uri) { this.name = uri.split("/").pop() || ""; } } };',
    '@ohos.file.picker': 'export default { DocumentSelectOptions: class {}, DocumentViewPicker: class {} };',
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '../platform/reading-resources/MangaImagePlatform': 'export class MangaImageTransferHost { static instance = { inspect: async () => ({}) }; }',
    '../platform/reading-resources/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {} }; }',
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
});

const { ReaderHostLocalBookAssets } =
  await import('../../entry/src/main/ets/app/ReaderHostLocalBookAssets.ts');
hooks.deregister();

function sha256Hex(payload: string): string {
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

test('library activation reset cleans idle static maps without touching active scans/reservations or stageSequences', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-host-assets-reset-'));
  t.after(async () => {
    delete (globalThis as Record<string, unknown>).__hostAssetsTestPauseHash;
    await rm(dir, { recursive: true, force: true });
  });

  const scope = {};
  const sourceFile = path.join(dir, 'sample.txt');
  const content = 'Sample local book content for reset hygiene testing.';
  const hash = sha256Hex(content);
  await writeFile(sourceFile, content, 'utf8');

  const assets = new ReaderHostLocalBookAssets(
    { filesDir: dir } as never,
    undefined,
    undefined,
    undefined,
    () => true,
    scope,
  );
  // Let initial startup stage recovery finish.
  await assets.reconcileAbandonedStagesWithCore(async () => undefined);

  const internals = ReaderHostLocalBookAssets as unknown as {
    stageScanLanes: Map<string, unknown>;
    releasesDuringScan: Map<string, Set<string>>;
    activeStageNames: Map<string, Set<string>>;
    stagingReservations: Map<string, number>;
    stageSequences: Map<string, number>;
  };
  const stageDir = path.join(dir, 'reader-import', 'staging');

  // 1. After an idle stage completes & scan finishes, reset must clean idle entries for directory/filesDir.
  const prep1 = await assets.prepareSystemLocalBookInput(`file://${sourceFile}`);
  assert.equal(prep1.state, 'ready');
  if (prep1.state === 'ready') {
    await assets.discardLocalBookInput(prep1.input);
  }
  const seqAfterStage1 = internals.stageSequences.get(stageDir);
  assert.ok((seqAfterStage1 ?? 0) >= 1);
  assert.equal(internals.stageScanLanes.has(stageDir), true);
  // Seed an idle 0 reservation & empty Set entries to verify resetIdleCachesFor cleans all 4 idle maps.
  internals.stagingReservations.set(dir, 0);
  internals.releasesDuringScan.set(stageDir, new Set());
  internals.activeStageNames.set(stageDir, new Set());

  flushRegisteredLibraryCaches(undefined, scope);

  assert.equal(internals.stageScanLanes.has(stageDir), false, 'idle stageScanLanes entry must be cleaned on reset');
  assert.equal(internals.releasesDuringScan.has(stageDir), false, 'idle releasesDuringScan entry must be cleaned on reset');
  assert.equal(internals.activeStageNames.has(stageDir), false, 'idle activeStageNames entry must be cleaned on reset');
  assert.equal(internals.stagingReservations.has(dir), false, 'idle stagingReservations entry must be cleaned on reset');
  assert.equal(
    internals.stageSequences.get(stageDir),
    seqAfterStage1,
    'stageSequences must NEVER be cleared on reset (preserves collision protection)',
  );

  // 2. While a copy/hash reservation AND a directory scan are actively in flight,
  // library activation reset must NOT clear active entries!
  const copyEntered = Promise.withResolvers<void>();
  const releaseCopy = Promise.withResolvers<void>();
  (globalThis as Record<string, unknown>).__hostAssetsTestPauseHash = async () => {
    copyEntered.resolve();
    delete (globalThis as Record<string, unknown>).__hostAssetsTestPauseHash;
    await releaseCopy.promise;
  };

  const activeStage = assets.prepareSystemLocalBookInput(`file://${sourceFile}`);
  await copyEntered.promise;

  // Also start a directory scan and pause it inside isBookExpected!
  await mkdir(stageDir, { recursive: true });
  const pendingContent = 'pending staged book waiting for core check';
  const pendingHash = sha256Hex(pendingContent);
  await writeFile(path.join(stageDir, `100-9-${pendingHash}.source`), pendingContent, 'utf8');

  const scanEntered = Promise.withResolvers<void>();
  const releaseScan = Promise.withResolvers<void>();
  const activeScan = assets.reconcileAbandonedStagesWithCore(async () => {
    scanEntered.resolve();
    await releaseScan.promise;
    return undefined;
  });
  await scanEntered.promise;

  // Trigger library activation reset mid-flight!
  flushRegisteredLibraryCaches(undefined, scope);

  assert.equal(internals.stageScanLanes.has(stageDir), true, 'active stageScanLanes must NOT be cleared mid-scan');
  assert.equal(internals.releasesDuringScan.has(stageDir), true, 'active releasesDuringScan must NOT be cleared mid-scan');
  assert.equal((internals.activeStageNames.get(stageDir)?.size ?? 0) > 0, true, 'activeStageNames must NOT be cleared mid-stage');
  assert.equal((internals.stagingReservations.get(dir) ?? 0) > 0, true, 'active stagingReservations must NOT be cleared mid-copy');

  // Settle active work and verify subsequent idle reset cleans everything.
  releaseScan.resolve();
  releaseCopy.resolve();
  await activeScan;
  const prep2 = await activeStage;
  assert.equal(prep2.state, 'ready');
  if (prep2.state === 'ready') {
    assert.notEqual(
      path.basename(prep2.input.stagedPath).split('-')[1],
      path.basename(prep1.state === 'ready' ? prep1.input.stagedPath : '').split('-')[1],
    );
    await assets.discardLocalBookInput(prep2.input);
  }
  // Clean up test file in staging so subsequent scan succeeds cleanly.
  await assets.reconcileAbandonedStagesWithCore(async () => false);

  flushRegisteredLibraryCaches(undefined, scope);
  assert.equal(internals.stageScanLanes.has(stageDir), false);
  assert.equal(internals.releasesDuringScan.has(stageDir), false);
  assert.equal(internals.activeStageNames.has(stageDir), false);
  assert.equal(internals.stagingReservations.has(dir), false);
  assert.ok((internals.stageSequences.get(stageDir) ?? 0) > (seqAfterStage1 ?? 0));
});

test('1A-1a rework: scan-skipped active stage must not block discardLocalBookInput, while released stage is retained', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-host-assets-split-'));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const sourceFile = path.join(dir, 'split.txt');
  const content = 'Active stage vs explicitly released stage isolation.';
  await writeFile(sourceFile, content, 'utf8');
  const assets = new ReaderHostLocalBookAssets({ filesDir: dir } as never, undefined, undefined, undefined, () => true, {});
  const prep = await assets.prepareSystemLocalBookInput(`file://${sourceFile}`);
  assert.equal(prep.state, 'ready');
  if (prep.state !== 'ready') return;

  // Background scan observes the active stage and returns false (unsettled),
  // but must NOT mark it as Core-released so discardLocalBookInput still unlinks it.
  const scanClean = await assets.reconcileAbandonedStagesWithCore(async () => false);
  assert.equal(scanClean, false);
  await assets.discardLocalBookInput(prep.input);
  const { existsSync } = await import('node:fs');
  assert.equal(existsSync(prep.input.stagedPath), false, 'scan-skipped active stage must be unlinked on discardLocalBookInput');

  // By contrast, an explicitly released stage MUST survive discardLocalBookInput.
  const prep2 = await assets.prepareSystemLocalBookInput(`file://${sourceFile}`);
  assert.equal(prep2.state, 'ready');
  if (prep2.state !== 'ready') return;
  assets.releaseActiveLocalBookStage(prep2.input);
  await assets.discardLocalBookInput(prep2.input);
  assert.equal(existsSync(prep2.input.stagedPath), true, 'explicitly released stage must be retained for Core recovery');
});

test('1A-1a rework: rollbackLocalBookAsset honors beforeUnlink inside lane.serial', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-host-assets-rollback-'));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const sourceFile = path.join(dir, 'shared.txt');
  const content = 'Shared local book original protected from rollback bypass.';
  await writeFile(sourceFile, content, 'utf8');
  const assets = new ReaderHostLocalBookAssets({ filesDir: dir } as never, undefined, undefined, undefined, () => true, {});
  const prep = await assets.prepareSystemLocalBookInput(`file://${sourceFile}`);
  assert.equal(prep.state, 'ready');
  if (prep.state !== 'ready') return;
  const commit = await assets.commitLocalBookInput(prep.input);
  assert.equal(commit.created, true);

  let verifyRan = false;
  await assets.rollbackLocalBookAsset(commit, async () => {
    verifyRan = true;
    return false;
  });
  const { existsSync } = await import('node:fs');
  assert.equal(verifyRan, true, 'rollbackLocalBookAsset must execute reclaim verification');
  assert.equal(existsSync(commit.path), true, 'shared original must stay intact when beforeUnlink returns false');

  await assets.rollbackLocalBookAsset(commit, async () => true);
  assert.equal(existsSync(commit.path), false, 'unreferenced original must be unlinked when beforeUnlink returns true');
});

test('1A-1a rework: commitLocalBookInput and reconcileAbandonedStagesWithCore atomically replace corrupted durable original', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reader-host-assets-corrupt-'));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  const sourceFile = path.join(dir, 'book.txt');
  const content = 'Good verified local book bytes for atomic corruption repair.';
  const hash = sha256Hex(content);
  await writeFile(sourceFile, content, 'utf8');
  const assets = new ReaderHostLocalBookAssets({ filesDir: dir } as never, undefined, undefined, undefined, () => true, {});
  const assetDir = path.join(dir, 'reader-import', 'books');
  const finalPath = path.join(assetDir, `${hash}.source`);
  await mkdir(assetDir, { recursive: true });
  await writeFile(finalPath, 'CORRUPTED-BYTES', 'utf8');

  const prep = await assets.prepareSystemLocalBookInput(`file://${sourceFile}`);
  assert.equal(prep.state, 'ready');
  if (prep.state !== 'ready') return;
  const commit = await assets.commitLocalBookInput(prep.input);
  assert.equal(commit.created, true);
  const { readFile } = await import('node:fs/promises');
  assert.equal(await readFile(finalPath, 'utf8'), content, 'commitLocalBookInput must replace corrupted durable copy');

  // Re-corrupt and verify reconcileAbandonedStagesWithCore also replaces atomically.
  await writeFile(finalPath, 'CORRUPTED-AGAIN', 'utf8');
  const stageDir = path.join(dir, 'reader-import', 'staging');
  await mkdir(stageDir, { recursive: true });
  await writeFile(path.join(stageDir, `999-1-${hash}.source`), content, 'utf8');
  const clean = await assets.reconcileAbandonedStagesWithCore(async () => true);
  assert.equal(clean, true);
  assert.equal(await readFile(finalPath, 'utf8'), content, 'reconcileAbandonedStagesWithCore must replace corrupted durable copy');
});
