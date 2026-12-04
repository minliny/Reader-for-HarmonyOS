import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import type { BookshelfManagementIntent } from '../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts';

const shim = new Map([
  ['@ohos.file.fs', `import { readFile } from 'node:fs/promises';
    export default { async readText(path) {
      try { return await readFile(path, 'utf8'); }
      catch (error) { throw error.code === 'ENOENT' ? { code: 13900002 } : error; }
    } };`],
  ['@ohos.util', `import { randomUUID } from 'node:crypto'; export default { generateRandomUUID: randomUUID };`],
  ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner { static isCurrent() { return true; } }'],
  ['../../../app/BookRequestScheduler', 'export class BookRequestNotDispatchedError extends Error {}'],
  ['../../../app/ReaderCoreGateway', 'export class ReaderCoreGateway {}'],
  ['../../../common/diagnostics/ReaderPublicFixtureScope', 'export function readerHostFilesDirectory(path) { return path; }'],
  ['../../../app/BundledBookSourceSupply', `import { createHash } from 'node:crypto';
    export async function sha256Hex(value) { return createHash('sha256').update(value).digest('hex'); }`],
  ['../../../app/ReaderAtomicSnapshotFile', `import { open, rename } from 'node:fs/promises';
    export async function replaceReaderAtomicSnapshot(path, parent, raw) {
      const next = path + '.staged', file = await open(next, 'w');
      try { await file.writeFile(raw); await file.sync(); } finally { await file.close(); }
      await rename(next, path);
      const dir = await open(parent);
      try { await dir.sync(); } finally { await dir.close(); }
    }`],
]);
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const adapter = shim.get(specifier);
    return adapter === undefined ? nextResolve(specifier, context) :
      { url: `data:text/javascript,${encodeURIComponent(adapter)}`, shortCircuit: true };
  },
});
const { BookshelfManagementIntentStore } =
  await import('../../entry/src/main/ets/features/bookshelf/application/BookshelfManagementIntentStore.ts');
hooks.deregister();

const name = 'reader-bookshelf-management-intent-v1.json';
const SHA = (value: string) => createHash('sha256').update(value).digest('hex');
const current = () => true;

function receiptFor(original: BookshelfManagementIntent, data: Record<string, unknown>) {
  const method = original.mutation.method, outcome = 'applied';
  return {
    binding: { operationId: original.operationId, sequence: original.sequence, payloadFingerprint: SHA(JSON.stringify(original.mutation)) },
    method, outcome, data, ackFingerprint: SHA(JSON.stringify([method, outcome, data])),
  };
}

test('the Host reserves one durable original before dispatch and reconciles a lost ACK on a new runtime', async context => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-original-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, name);
  let accepted: ReturnType<typeof receiptFor> | undefined;
  let dispatches = 0, lostReply = true;
  const runtime = (): ReaderRuntimeOwner => ({
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: () => true,
    async request(method: string, params: BookshelfManagementIntent, options: { onDispatch?: () => void }) {
      if (method.endsWith('.query')) {
        return { data: { head: accepted?.binding ?? null,
          receipt: accepted !== undefined && params.operationId === accepted.binding.operationId ? accepted : null, canApplySameOriginal: false } };
      }
      assert.equal(method, 'bookshelf.management.mutation.apply');
      const durable = JSON.parse(await readFile(path, 'utf8')) as BookshelfManagementIntent;
      assert.equal(durable.operationId, params.operationId);
      assert.equal(durable.sequence, params.sequence);
      assert.deepEqual(durable.mutation, params.mutation);
      dispatches += 1;
      options.onDispatch?.();
      accepted = receiptFor(params, { group: params.mutation.params['groupName'] });
      if (lostReply) throw new Error('simulated transport lost response');
      return { data: accepted };
    },
  }) as unknown as ReaderRuntimeOwner;
  const verify = (_method: string, original: Record<string, unknown>, data: Record<string, unknown>) => {
    assert.equal(data['group'], original['groupName']);
    return data['group'];
  };
  const old = new BookshelfManagementIntentStore(runtime());
  await assert.rejects(old.execute('book-group.create', { groupName: 'Novel' }, verify, undefined, current), /lost response/);
  assert.notEqual(await readFile(path, 'utf8'), '');

  const restarted = new BookshelfManagementIntentStore(runtime());
  const outcome = await restarted.recover(verify, current);
  assert.equal(outcome.confirmation, 'confirmed');
  assert.equal(outcome.blocked, false);
  assert.equal(await readFile(path, 'utf8'), '');
  assert.equal(dispatches, 1, 'recovery must query the original instead of applying it again');
  lostReply = false;
  assert.equal(await restarted.execute('book-group.create', { groupName: 'Manga' }, verify, undefined, current), 'Manga');
  assert.equal(accepted?.binding.sequence, 2);
});

test('a retained but malformed original blocks writes and preserves its bytes', async context => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-original-invalid-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, name), raw = '{"version":1,"operationId":"corrupt"}';
  await writeFile(path, raw);
  const runtime = {
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: () => true,
    request() { assert.fail('invalid original must block before dispatch'); },
  } as unknown as ReaderRuntimeOwner;
  const store = new BookshelfManagementIntentStore(runtime);
  await assert.rejects(store.execute('book-group.create', { groupName: 'Group' }, () => undefined, undefined, current), /原书架记录无效/);
  assert.equal(store.snapshot().blocked, true);
  assert.equal(await readFile(path, 'utf8'), raw);
});

test('the accepted deletion keeps its original on disk until independently qualified asset cleanup', async context => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-original-remove-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, name);
  let accepted: ReturnType<typeof receiptFor> | undefined;
  let writes = 0;
  const runtime = (): ReaderRuntimeOwner => ({
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: () => true,
    async request(method: string, params: BookshelfManagementIntent, options: { onDispatch?: () => void }) {
      if (method.endsWith('.query')) return { data: { head: accepted?.binding ?? null,
        receipt: accepted !== undefined && accepted.binding.operationId === params.operationId ? accepted : null,
        canApplySameOriginal: false } };
      writes += 1;
      options.onDispatch?.();
      accepted = receiptFor(params, { removed: true });
      return { data: accepted };
    },
  }) as unknown as ReaderRuntimeOwner;
  const owner = new BookshelfManagementIntentStore(runtime());
  const params = { sourceId: 'local', bookId: 'local:first' };
  assert.equal(await owner.execute('bookshelf.remove', params, (_method, _, data) => data['removed'], undefined, current), true);
  const stored = JSON.parse(await readFile(path, 'utf8')) as BookshelfManagementIntent;
  const restarted = new BookshelfManagementIntentStore(runtime());
  const recover = await restarted.recover(() => undefined, current);
  assert.equal(recover.confirmation, 'confirmed');
  assert.equal(recover.canContinueOriginal, true);
  await assert.rejects(restarted.execute('book-group.create', { groupName: 'Group' }, () => undefined, undefined, current), /核对/);
  await assert.rejects(restarted.completeRemoval(stored.operationId, async () => { throw new Error('asset unavailable'); }, current));
  assert.notEqual(await readFile(path, 'utf8'), '');
  await restarted.completeRemoval(stored.operationId, async original => {
    assert.equal(original.operationId, stored.operationId);
    assert.deepEqual(original.mutation.params, params);
  }, current);
  assert.equal(await readFile(path, 'utf8'), '');
  assert.equal(writes, 1);
});

test('a newer Core head without the exact receipt leaves the original blocked after restart', async context => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-original-superseded-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, name);
  let sent = 0, later = false;
  const runtime = (): ReaderRuntimeOwner => ({
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: () => true,
    async request(method: string, _params: BookshelfManagementIntent, options: { onDispatch?: () => void }) {
      if (method.endsWith('.query')) return { data: { receipt: null, canApplySameOriginal: false,
        head: later ? { operationId: '00000000-0000-4000-8000-000000000002/2', sequence: 2, payloadFingerprint: SHA('later') } : null } };
      sent += 1;
      options.onDispatch?.();
      throw new Error('simulated transport loss');
    },
  }) as unknown as ReaderRuntimeOwner;
  await assert.rejects(new BookshelfManagementIntentStore(runtime())
    .execute('book-group.create', { groupName: 'Original' }, () => undefined, undefined, current), /transport loss/);
  const prior = await readFile(path, 'utf8');
  later = true;
  const cold = new BookshelfManagementIntentStore(runtime());
  const result = await cold.recover(() => assert.fail('head alone cannot qualify an original'), current,
    { operationId: JSON.parse(prior).operationId, method: 'book-group.create' });
  assert.equal(result.confirmation, 'unknown');
  assert.equal(result.blocked, true);
  assert.equal(result.canContinueOriginal, false);
  assert.equal(await readFile(path, 'utf8'), prior);
  assert.equal(sent, 1);
});

test('continuation applies only the operation identity and action shown to the user', async context => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-original-continuance-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, name);
  let sent = 0;
  const owner = new BookshelfManagementIntentStore({
    getUIAbilityContext: () => ({ filesDir: dir }),
    supportsCoreCapability: () => true,
    async request(method: string, params: BookshelfManagementIntent, options: { onDispatch?: () => void }) {
      if (method.endsWith('.query')) return { data: { head: null, receipt: null, canApplySameOriginal: params.operationId !== undefined } };
      options.onDispatch?.();
      sent += 1;
      if (sent === 1) throw new Error('transport lost before Core admission');
      assert.equal(params.mutation.params['groupName'], 'Held group');
      return { data: receiptFor(params, { group: 'Held group' }) };
    },
  } as unknown as ReaderRuntimeOwner);
  const qualify = (_method: string, _params: Record<string, unknown>, reply: Record<string, unknown>) =>
    assert.equal(reply['group'], 'Held group');
  await assert.rejects(owner.execute('book-group.create', { groupName: 'Held group' }, qualify, undefined, current), /transport lost/);
  const prior = await readFile(path, 'utf8');
  const held = JSON.parse(prior) as BookshelfManagementIntent;
  const stale = await owner.recover(qualify, current, { operationId: 'retired-original/1', method: held.mutation.method });
  assert.equal(stale.operationId, held.operationId);
  assert.equal(stale.canContinueOriginal, true);
  await owner.recover(qualify, current, { operationId: held.operationId, method: 'bookshelf.remove' });
  assert.equal(sent, 1);
  assert.equal(await readFile(path, 'utf8'), prior);
  const result = await owner.recover(qualify, current, { operationId: held.operationId, method: held.mutation.method });
  assert.equal(result.confirmation, 'confirmed');
  assert.equal(await readFile(path, 'utf8'), '');
  assert.equal(sent, 2);
});
