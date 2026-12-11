import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  resetStrictHarmonyPreferences,
  simulatePreferencesProcessRestart,
} from '../helpers/strict-harmony-preferences-stub.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import {
  BookshelfViewModePreferences, SyncGateway, WebDavConfiguration,
  globals, hostSelection, prefData, withFilesDir,
} from './webdav-restore-test-fixture.ts';

function anchorFile(filesDir: string): string {
  return join(filesDir, 'reader-webdav-restore-anchor-v1.json');
}

type RestoreAnchor = { version: 1; operationId: string; checksum: string };
type Runtime = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;

const remote = {
  baseUrl: 'https://dav.invalid',
  directory: '/ReaderBackup',
  encryptionKey: 'test-backup-password',
  systemScheme: 'day',
};

async function createInterruptedRestore(cli: Runtime, label: string, hostConfig?: typeof hostSelection): Promise<RestoreAnchor> {
  const backup = (await cli.request('sync.webdav.transaction.start', { ...remote, operation: 'backup', hostConfig })).data;
  assert.equal(backup['phase'], 'backupUpload');
  const put = (backup['requests'] as JsonObject[]).find((req) => req['method'] === 'PUT');
  const body = put?.['body'];
  const path = backup['remotePath'];
  assert.equal(typeof body, 'string');
  assert.equal(typeof path, 'string');
  await cli.request('sync.webdav.transaction.abort', {
    transactionId: backup['transactionId'], publisherUndispatched: true,
  });

  // Make the local config differ from the remote backup to exercise explicit conflict resolution.
  await cli.request('source.import', { name: label, baseUrl: `https://${label}.example.test`, rules: {} });
  const restore = (await cli.request('sync.webdav.transaction.start', { ...remote, operation: 'restore' })).data;
  const transactionId = restore['transactionId'] as string;
  assert.equal(restore['phase'], 'restoreList');
  const listing = `<d:multistatus xmlns:d="DAV:"><d:response><d:href>${path}</d:href><d:propstat><d:prop><d:getcontentlength>100</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
  const download = (await cli.request('sync.webdav.transaction.advance', {
    transactionId, responses: [{ status: 207, body: listing }],
  })).data;
  assert.equal(download['phase'], 'restoreDownload');
  const conflict = (await cli.request('sync.webdav.transaction.advance', {
    transactionId, responses: [{ status: 200, body }],
  })).data;
  assert.equal(conflict['phase'], 'restoreConflict');
  const apply = (await cli.request('sync.webdav.transaction.resolve', {
    transactionId, choice: 'overwriteLocal',
  })).data;
  const descriptor = apply['storageApply'] as JsonObject;
  const checksum = (descriptor['manifest'] as JsonObject)['checksum'] as string;
  assert.match(checksum, /^[0-9a-f]{64}$/);
  await cli.request('runtime.storage.apply', descriptor);
  await cli.request('runtime.storage.flush');
  return { version: 1, operationId: transactionId, checksum };
}

async function openCore(filesDir: string) {
  const commitAttempts: string[] = [];
  const committed: string[] = [];
  const aborted: string[] = [];
  const cli = await createRealCoreCliRuntime({
    dataDirectory: join(filesDir, 'core'),
    filesDir,
    beforeDispatch(method, params) {
      if (method === 'sync.webdav.transaction.commit' && params['queryOnly'] !== true) {
        commitAttempts.push(params['transactionId'] as string);
      }
      if (method === 'sync.webdav.transaction.abort') aborted.push(params['transactionId'] as string);
    },
    onResult(method, params, event) {
      if (method === 'sync.webdav.transaction.commit' && params['queryOnly'] !== true) {
        assert.equal(event.data['phase'], 'restoreCompleted');
        committed.push(params['transactionId'] as string);
      }
    },
  });
  return { cli, commitAttempts, committed, aborted };
}

async function createCoreRestoreFixture(t: TestContext) {
  let activeCli: Runtime | undefined;
  const filesDir = await withFilesDir(t, async () => { await activeCli?.close(); });
  return {
    filesDir,
    async openCore() {
      await activeCli?.close();
      const core = await openCore(filesDir);
      activeCli = core.cli;
      return core;
    },
  };
}

function startHarmonyRecovery(filesDir: string, owner: Pick<Runtime, 'getUIAbilityContext' | 'request'>) {
  const store = WebDavConfiguration.instance;
  const viewModeStore = BookshelfViewModePreferences.instance;
  const context = { filesDir } as never;
  store.attachContext(context);
  viewModeStore.attachContext(context);
  globals['__wvOwner'] = owner;
  return { gateway: new SyncGateway(owner as never, store), viewModeStore };
}

test('WebDAV writes two fields and recovers a legacy Preferences anchor without reviving older settings', async (t) => {
  resetStrictHarmonyPreferences();
  const { filesDir, openCore: open } = await createCoreRestoreFixture(t);
  const { cli } = await open();
  startHarmonyRecovery(filesDir, cli);
  const credStore = WebDavConfiguration.instance;
  prefData(filesDir).set('bookshelfViewMode', 'cover');
  prefData(filesDir).set('bookshelfConfigVersion', 1);

  const anchorA = await createInterruptedRestore(cli, 'old-restore-a');
  await credStore.saveRestoreJournal(anchorA);
  assert.deepEqual(JSON.parse(String(prefData(filesDir).get('webdavRestoreJournal'))),
    { operationId: anchorA.operationId, checksum: anchorA.checksum });
  assert.equal(existsSync(anchorFile(filesDir)), false);

  const settledA = await cli.request('sync.webdav.transaction.commit', {
    transactionId: anchorA.operationId, appliedChecksum: anchorA.checksum,
  });
  assert.equal(settledA.data['phase'], 'restoreCompleted');
  prefData(filesDir).delete('webdavRestoreJournal');
  simulatePreferencesProcessRestart();
  const { viewModeStore } = startHarmonyRecovery(filesDir, cli);
  await viewModeStore.save('list');
  assert.equal(await viewModeStore.load(), 'list');

  const anchorB = await createInterruptedRestore(cli, 'old-restore-b');
  prefData(filesDir).set('webdavRestoreJournal', JSON.stringify(anchorB));
  await cli.close();
  simulatePreferencesProcessRestart();
  const restarted = await open();
  const { gateway } = startHarmonyRecovery(filesDir, restarted.cli);
  assert.equal(await gateway.recoverInterruptedRestore(), true);
  assert.deepEqual(restarted.commitAttempts, [anchorB.operationId]);
  assert.deepEqual(restarted.committed, [anchorB.operationId]);
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);
  assert.equal(await viewModeStore.load(), 'list');
  await viewModeStore.save('cover');
  assert.equal(await viewModeStore.load(), 'cover');
});

test('a two-field restore survives a lost completion acknowledgement and repeats guarded Host delivery', async (t) => {
  resetStrictHarmonyPreferences();
  const { filesDir, openCore: open } = await createCoreRestoreFixture(t);
  const { cli } = await open();
  const anchor = await createInterruptedRestore(cli, 'two-field-replay', hostSelection);
  const themes: string[] = [];
  globals['__wvThemes'] = themes;
  globals['AppStorage'] = { setOrCreate() {} };
  prefData(filesDir).set('bookshelfConfigVersion', 1);
  prefData(filesDir).set('bookshelfViewMode', 'list');
  const owner = {
    getUIAbilityContext: cli.getUIAbilityContext,
    async request(method: string, params: JsonObject = {}) {
      const result = await cli.request(method, params);
      if (method === 'sync.webdav.transaction.commit' && params['queryOnly'] !== true) {
        throw new Error('completion acknowledgement lost');
      }
      return result;
    },
  };
  const { gateway, viewModeStore } = startHarmonyRecovery(filesDir, owner);
  await WebDavConfiguration.instance.saveRestoreJournal(anchor);
  const persisted = { operationId: anchor.operationId, checksum: anchor.checksum };
  await assert.rejects(() => gateway.recoverInterruptedRestore(), /completion acknowledgement lost/);
  assert.deepEqual(JSON.parse(String(prefData(filesDir).get('webdavRestoreJournal'))), persisted);
  await assert.rejects(() => viewModeStore.save('list'), /BOOKSHELF_RESTORE_PENDING/);

  const restarted = await open();
  simulatePreferencesProcessRestart();
  const recovered = startHarmonyRecovery(filesDir, restarted.cli);
  assert.equal(await recovered.gateway.recoverInterruptedRestore(), true);
  assert.deepEqual(restarted.committed, [anchor.operationId]);
  assert.deepEqual(themes, ['night', 'night']);
  assert.equal(await recovered.viewModeStore.load(), 'cover');
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);
  await recovered.viewModeStore.save('list');
});

test('WebDAV residual file anchor A is retired via Core receipt without reviving A or dropping Preferences B', async (t) => {
  resetStrictHarmonyPreferences();
  const { filesDir, openCore: open } = await createCoreRestoreFixture(t);
  const { cli } = await open();
  const anchorA = await createInterruptedRestore(cli, 'legacy-file-a');
  const settledA = await cli.request('sync.webdav.transaction.commit', {
    transactionId: anchorA.operationId, appliedChecksum: anchorA.checksum,
  });
  assert.equal(settledA.data['phase'], 'restoreCompleted');
  const anchorB = await createInterruptedRestore(cli, 'legacy-pref-b');
  await cli.close();

  const anchorPath = anchorFile(filesDir);
  await writeFile(anchorPath, JSON.stringify(anchorA), 'utf8');
  prefData(filesDir).set('bookshelfViewMode', 'list');
  prefData(filesDir).set('bookshelfConfigVersion', 1);
  prefData(filesDir).set('webdavRestoreJournal', JSON.stringify(anchorB));

  const restarted = await open();
  const { gateway, viewModeStore } = startHarmonyRecovery(filesDir, restarted.cli);
  assert.equal(await gateway.recoverInterruptedRestore(), true);
  assert.deepEqual(restarted.aborted, [anchorA.operationId]);
  assert.deepEqual(restarted.commitAttempts, [anchorB.operationId]);
  assert.deepEqual(restarted.committed, [anchorB.operationId]);
  assert.equal(await readFile(anchorPath, 'utf8'), '');
  assert.equal(prefData(filesDir).has('webdavRestoreJournal'), false);
  assert.equal(await viewModeStore.load(), 'list');
});

for (const scenario of ['file only', 'different preferences', 'same preferences', 'delivered preferences'] as const) {
  test('retained Core restore receipt and ' + scenario, async (t) => {
    resetStrictHarmonyPreferences();
    const { filesDir, openCore: open } = await createCoreRestoreFixture(t);
    const themes: string[] = [];
    globals['__wvThemes'] = themes;
    globals['AppStorage'] = { setOrCreate() {} };
    const { cli } = await open();
    const a = await createInterruptedRestore(cli, 'retained-file-a', hostSelection);
    await writeFile(anchorFile(filesDir), JSON.stringify(a), 'utf8');
    prefData(filesDir).set('bookshelfConfigVersion', 1);
    prefData(filesDir).set('bookshelfViewMode', 'list');
    let expectedCommit = a.operationId;
    let priorReceipt: Awaited<ReturnType<Runtime['request']>> | undefined;
    if (scenario === 'different preferences') {
      // The pinned Core retains one restore tombstone. Capture actual receipt A
      // for a narrow prior-Core compatibility response after B replaces it.
      const olderCore = await cli.request('sync.webdav.transaction.commit', {
        transactionId: a.operationId, appliedChecksum: a.checksum, queryOnly: true,
      });
      assert.equal(olderCore.data['phase'], 'restoreReceiptPresent');
      const b = await createInterruptedRestore(cli, 'retained-pref-b');
      prefData(filesDir).set('webdavRestoreJournal', JSON.stringify(b));
      expectedCommit = b.operationId;
      priorReceipt = olderCore;
    }
    if (scenario === 'same preferences') prefData(filesDir).set('webdavRestoreJournal', JSON.stringify(a));
    if (scenario === 'delivered preferences') prefData(filesDir).set('webdavRestoreJournal', JSON.stringify({ ...a, hostDelivered: true }));
    await cli.close();

    const restarted = await open();
    const owner = {
      getUIAbilityContext: restarted.cli.getUIAbilityContext,
      async request(method: string, params: JsonObject = {}) {
        if (priorReceipt !== undefined && method === 'sync.webdav.transaction.commit' &&
          params['queryOnly'] === true && params['transactionId'] === a.operationId && params['appliedChecksum'] === a.checksum) {
          return priorReceipt;
        }
        return restarted.cli.request(method, params);
      },
    };
    const { gateway, viewModeStore } = startHarmonyRecovery(filesDir, owner);
    await gateway.recoverInterruptedRestore();
    await gateway.recoverInterruptedRestore();
    assert.deepEqual(themes, scenario === 'same preferences' ? ['night'] : []);
    assert.equal(await viewModeStore.load(), scenario === 'same preferences' ? 'cover' : 'list');
    const expectedCommits = scenario === 'file only' ? [] : [expectedCommit];
    assert.deepEqual(restarted.commitAttempts, expectedCommits);
    assert.deepEqual(restarted.committed, expectedCommits);
  });
}
