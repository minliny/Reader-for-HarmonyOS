import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ABILITY_KIT_STUB,
  STRICT_HILOG_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';
import { STRICT_HARMONY_PREFERENCES_STUB } from '../helpers/strict-harmony-preferences-stub.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: new Map<string, string>([
    ['@ohos.file.fs', createStrictHarmonyFsStub()],
    ['@kit.AbilityKit', STRICT_ABILITY_KIT_STUB],
    ['@ohos.hilog', STRICT_HILOG_STUB],
    ['@ohos.url', STRICT_OHOS_URL_STUB],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB],
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@ohos.file.statvfs', 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };'],
    ['@ohos.file.picker', 'export default {};'],
    ['@ohos.zlib', 'export default {};'],
    ['@ohos.app.ability.common', 'export default {};'],
    ['@ohos.data.preferences', STRICT_HARMONY_PREFERENCES_STUB],
    ['../../../platform/network/HttpExecuteHost', 'export class HttpExecuteHost { static instance = {}; }'],
    ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner { static isCurrent(o) { return o?.live === true; } }'],
  ]),
});

const { LocalRecoveryGateway } = await import(
  '../../entry/src/main/ets/features/bookshelf/application/LocalRecoveryGateway.ts'
);
const { SyncLibraryBackupCoordinator } = await import(
  '../../entry/src/main/ets/features/sync/application/SyncLibraryBackupCoordinator.ts'
);
const { WebDavLibraryBackup, WebDavLibraryBackupError } = await import(
  '../../entry/src/main/ets/features/sync/application/WebDavLibraryBackup.ts'
);
hooks.deregister();

test('S-P0-3: discardCandidate removes pending.readerbackup without journal and preserves it with journal', async (t) => {
  const dirWithout = await mkdtemp(join(tmpdir(), 'sp03-no-journal-'));
  const dirWith = await mkdtemp(join(tmpdir(), 'sp03-with-journal-'));
  t.after(() => Promise.all([
    rm(dirWithout, { recursive: true, force: true }),
    rm(dirWith, { recursive: true, force: true }),
  ]));

  const gwWithout = new LocalRecoveryGateway(undefined, { filesDir: dirWithout } as never);
  const recDirWithout = (gwWithout as unknown as { directory: string }).directory;
  await mkdir(recDirWithout, { recursive: true });
  const candWithout = join(recDirWithout, 'candidate.readerbackup');
  const pkgWithout = join(recDirWithout, 'pending.readerbackup');
  await writeFile(candWithout, 'cand', 'utf8');
  await writeFile(pkgWithout, 'pkg', 'utf8');

  await gwWithout.discardCandidate();
  assert.equal(existsSync(candWithout), false, 'candidate must be removed');
  assert.equal(existsSync(pkgWithout), false, 'pending.readerbackup must be removed when no restore journal exists');

  const gwWith = new LocalRecoveryGateway(undefined, { filesDir: dirWith } as never);
  const recDirWith = (gwWith as unknown as { directory: string }).directory;
  await mkdir(recDirWith, { recursive: true });
  const candWith = join(recDirWith, 'candidate.readerbackup');
  const pkgWith = join(recDirWith, 'pending.readerbackup');
  const journalWith = join(recDirWith, 'restore.json');
  await writeFile(candWith, 'cand', 'utf8');
  await writeFile(pkgWith, 'pkg', 'utf8');
  await writeFile(journalWith, '{"version":1}', 'utf8');

  await gwWith.discardCandidate();
  assert.equal(existsSync(candWith), false, 'candidate must be removed');
  assert.equal(existsSync(pkgWith), true, 'pending.readerbackup MUST be preserved when restore journal exists');
  assert.equal(existsSync(journalWith), true, 'restore.json must remain intact');
});

test('S07: publishBook scans [good, corrupt] and [corrupt, good] completely and cleans up only corrupt copy', async () => {
  const bookSha = 'a'.repeat(64);
  const goodId = '1'.repeat(64);
  const corruptId = '2'.repeat(64);
  const baseUrl = 'https://dav.example/reader';
  const versionsPath = `books/${bookSha}/versions`;

  for (const order of [[goodId, corruptId], [corruptId, goodId]]) {
    const cleaned: Array<{ corruptIds: string[]; excludeId: string }> = [];
    const verified: string[] = [];
    const transport = new WebDavLibraryBackup(
      { live: true } as never,
      { url: 'https://dav.example', user: 'u', password: 'p', directory: '/reader', backupPassword: 'pw' } as never,
      'Basic dTpw',
      async () => {},
      () => false,
      async () => {},
      new Map(),
    ) as unknown as Record<string, unknown>;

    transport['ensureDirectory'] = async () => {};
    transport['listResponse'] = async () => ({ status: 207 });
    transport['parseListing'] = async () => order.map((id) => ({
      href: `${baseUrl}/${versionsPath}/${id}.json`,
    }));
    transport['sweepOrphanBookVersions'] = async () => {};
    transport['tryReadBookManifest'] = async (_b: string, _s: number, id: string) => ({ encryptedSha256: id });
    transport['matchesBookPassword'] = async () => true;
    transport['hasCompleteBookChunks'] = async () => true;
    transport['verifyRemoteBookChunks'] = async (manifest: { encryptedSha256: string }) => {
      verified.push(manifest.encryptedSha256);
      return manifest.encryptedSha256 === goodId;
    };
    transport['cleanupCorruptBookVersions'] = async (_v: string, corruptIds: string[], excludeId: string) => {
      cleaned.push({ corruptIds, excludeId });
    };

    const modes: string[] = [];
    const chosen = await (transport as unknown as {
      publishBookArchive: (
        sha: string, fmt: string, path: string, bytes: number, pw: string, workDir: string,
        onVerification?: (mode: string) => void,
        options?: { verifyContent?: boolean },
      ) => Promise<string>;
    }).publishBookArchive(bookSha, 'txt', '/unused', 100, 'pw', '/tmp', (mode) => modes.push(mode), { verifyContent: true });

    assert.equal(chosen, goodId, `order=${order.join(',')}`);
    assert.deepEqual(verified, order, `must scan ALL versions in order=${order.join(',')}`);
    assert.deepEqual(cleaned, [{ corruptIds: [corruptId], excludeId: goodId }], `must clean corrupt in order=${order.join(',')}`);
    assert.deepEqual(modes, ['contentVerified']);
  }
});

test('S07: SyncLibraryBackupCoordinator preserves cleanupFailed detail message', async () => {
  const detail = '新完好版本已提交，但旧损坏清单删除失败（deadbeef），存在回毒风险需重试清理';
  const owner = { live: true, getUIAbilityContext: () => ({ filesDir: '/tmp' }) };
  const credentials = {
    async requireConfigSettled() {},
    async loadSerializedState() {
      throw new WebDavLibraryBackupError('cleanupFailed', detail);
    },
  };
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, credentials as never);
  const result = await coordinator.listLibraryArchives(() => true);
  assert.equal(result.state, 'cleanupFailed');
  assert.equal(result.cleanupFailed, true);
  assert.equal(result.cleanupDetail, detail);
});

test('S-P0-3: discardCandidate preserves pending.readerbackup when restore.json.corrupt-* exists', async (t) => {
  const dirCorrupt = await mkdtemp(join(tmpdir(), 'sp03-corrupt-journal-'));
  t.after(() => rm(dirCorrupt, { recursive: true, force: true }));

  const gw = new LocalRecoveryGateway(undefined, { filesDir: dirCorrupt } as never);
  const recDir = (gw as unknown as { directory: string }).directory;
  await mkdir(recDir, { recursive: true });
  const cand = join(recDir, 'candidate.readerbackup');
  const pkg = join(recDir, 'pending.readerbackup');
  const corrupt = join(recDir, 'restore.json.corrupt-12345');
  await writeFile(cand, 'cand', 'utf8');
  await writeFile(pkg, 'pkg', 'utf8');
  await writeFile(corrupt, '{bad json', 'utf8');

  await gw.discardCandidate();
  assert.equal(existsSync(cand), false, 'candidate must be removed');
  assert.equal(existsSync(pkg), true, 'pending.readerbackup MUST be preserved when restore.json.corrupt-* exists');
  assert.equal(existsSync(corrupt), true, 'quarantined journal must remain intact');
});

test('D2-5.1: runLibraryOperation and runAutoLibraryBackup refuse to start while sweeping is active', async () => {
  const owner = { live: true, getUIAbilityContext: () => ({ filesDir: '/tmp', getApplicationContext: () => ({}) }) };
  let loadCalls = 0;
  const credentials = {
    async requireConfigSettled() {},
    async loadSerializedState() {
      loadCalls += 1;
      return { saveOperationId: '11111111-1111-1111-1111-111111111111', savePayloadHash: 'a'.repeat(64) };
    },
  };
  const coordinator = new SyncLibraryBackupCoordinator(owner as never, credentials as never);
  const state = (SyncLibraryBackupCoordinator as unknown as {
    stateFor: (o: unknown) => { operating: boolean; staging: boolean; sweeping: boolean };
  }).stateFor(owner);
  state.sweeping = true;
  try {
    const listResult = await coordinator.listLibraryArchives(() => true);
    assert.equal(listResult.state, 'cancelled');
    const autoResult = await coordinator.runAutoLibraryBackup('foreground', {} as never, () => true);
    assert.equal(autoResult, 'skipped');
    assert.equal(loadCalls, 0, 'sweeping must block operation entry before touching credentials');
  } finally {
    state.sweeping = false;
  }
});

test('S-P0-3: discardCandidate skips unlink while busy and after a new preview arrives during prior cleanup', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sp03-toctou-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const gw = new LocalRecoveryGateway(undefined, { filesDir: dir } as never);
  const recDir = (gw as unknown as { directory: string }).directory;
  await mkdir(recDir, { recursive: true });
  const cand = join(recDir, 'candidate.readerbackup');
  const pkg = join(recDir, 'pending.readerbackup');
  await writeFile(cand, 'cand', 'utf8');
  await writeFile(pkg, 'pkg', 'utf8');

  const dirState = (LocalRecoveryGateway as unknown as {
    directoryState: (d: string) => { busy: boolean; cleanup?: Promise<void> };
    releaseIfIdle: (d: string, s: { busy: boolean; cleanup?: Promise<void> }) => void;
  }).directoryState(recDir);

  // Case 1: busy operation owns directory — discardCandidate must bail out without deleting anything.
  dirState.busy = true;
  (gw as unknown as { candidateSha256?: string }).candidateSha256 = 'keep-sha';
  await gw.discardCandidate();
  assert.equal(existsSync(cand), true);
  assert.equal(existsSync(pkg), true);
  assert.equal((gw as unknown as { candidateSha256?: string }).candidateSha256, 'keep-sha');
  dirState.busy = false;

  // Case 2: new preview is staged while prior cleanup is awaited — discardCandidate must abort before unlink.
  let releaseCleanup!: () => void;
  dirState.cleanup = new Promise<void>((resolve) => { releaseCleanup = resolve; });
  const discarding = gw.discardCandidate();
  assert.equal(dirState.busy, true, 'discardCandidate must hold state.busy across async cleanup and unlink');
  (gw as unknown as { preview?: unknown }).preview = { version: 1 };
  releaseCleanup();
  await discarding;
  assert.equal(dirState.busy, false, 'discardCandidate must release state.busy in finally');
  assert.equal(existsSync(cand), true, 'new preview must prevent candidate unlink');
  assert.equal(existsSync(pkg), true, 'new preview must prevent pending.readerbackup unlink');
});
