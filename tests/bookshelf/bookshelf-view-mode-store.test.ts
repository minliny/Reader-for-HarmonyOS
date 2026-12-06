import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BookshelfViewModeStore,
  type BookshelfViewMode,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfViewModeStore.ts';

test('BookshelfViewModeStore persists view mode serially and enforces restore fence without touching WebDAV', async () => {
  let storedMode: BookshelfViewMode | undefined = undefined;
  let restorePending = false;

  const store = new BookshelfViewModeStore({
    async readMode() {
      return storedMode;
    },
    async writeMode(mode) {
      storedMode = mode;
    },
    async isRestorePending() {
      return restorePending;
    },
  });

  assert.equal(await store.load(), 'list');
  assert.equal(store.current(), 'list');

  await store.save('cover');
  assert.equal(store.current(), 'cover');
  assert.equal(storedMode, 'cover');

  restorePending = true;
  await assert.rejects(() => store.save('list'), /BOOKSHELF_RESTORE_PENDING/);
  assert.equal(store.current(), 'cover');

  await store.save('list', true);
  assert.equal(store.current(), 'list');
  restorePending = false;
  store.resetContext();
  assert.equal(store.current(), undefined);
  assert.equal(await store.load(), 'list');
});

test('BookshelfViewModeStore supports write evidence, restoreOperationId fencing, and hides current() during pending writes', async () => {
  let storedMode: BookshelfViewMode | undefined = 'list';
  let pendingOp: string | undefined = 'restore-42';
  let releaseWrite: (() => void) | undefined;
  const writeBarrier = new Promise<void>((resolve) => { releaseWrite = resolve; });
  const events: string[] = [];

  const store = new BookshelfViewModeStore({
    async readMode() {
      return storedMode;
    },
    async writeMode(mode, observation, isCurrent) {
      if (isCurrent !== undefined && !isCurrent()) {
        throw new Error('BOOKSHELF_VIEW_MODE_RETIRED');
      }
      observation?.dispatched();
      await writeBarrier;
      storedMode = mode;
      observation?.confirmed();
    },
    async isRestorePending(restoreOperationId) {
      return pendingOp !== undefined && pendingOp !== restoreOperationId;
    },
  });

  assert.equal(await store.load(), 'list');
  const evidence = {
    dispatched() { events.push('dispatched'); },
    confirmed() { events.push('confirmed'); },
  };
  await assert.rejects(
    () => store.save('cover', { restoreOperationId: 'other-op', observation: evidence }),
    /BOOKSHELF_RESTORE_PENDING/,
  );
  assert.deepEqual(events, []);

  const initialGeneration = store.contextGeneration();
  const pendingSave = store.save('cover', { restoreOperationId: 'restore-42', observation: evidence });
  assert.equal(store.current(), undefined);
  releaseWrite?.();
  await pendingSave;
  assert.deepEqual(events, ['dispatched', 'confirmed']);
  assert.equal(store.current(), 'cover');
  store.resetContext();
  assert.equal(store.contextGeneration(), initialGeneration + 1);
});
