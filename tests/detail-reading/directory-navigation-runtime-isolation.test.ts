import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearReaderDirectoryBookStatesForRuntime,
  ReaderDirectoryNavigationGateway,
  readerDirectoryNoteMissingNavigation,
  readerDirectoryObserveMissingNavigation,
  readerDirectoryTakeMissingNavigation,
  readerDirectoryToggleCollapsed,
  readerDirectoryCollapsedIds,
} from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';

function makeDirectoryRuntime(viewPrefix: string): ReadingGatewayRuntime {
  let seq = 0;
  return {
    supportsCoreCapability: (cap: string) => cap === 'reading.directory.view.v2',
    async request(method: string, params?: Record<string, unknown>) {
      if (method === 'reading.directory.view.open.v2') {
        seq += 1;
        const viewId = `${viewPrefix}-${seq}`;
        return {
          data: {
            status: 'ready',
            sourceId: params?.['sourceId'] ?? 'local',
            bookId: params?.['bookId'] ?? 'book-1',
            catalogRevision: 'cat-1',
            structureRevision: 'struct-1',
            viewId,
            navigationRevision: 'struct-1',
            visibleTotal: 1,
            nodes: [
              {
                nodeId: 'node-1',
                depth: 0,
                title: 'Chapter 1',
                kind: 'target',
                chapterIndex: 0,
                hasChildren: false,
                expanded: false,
              },
            ],
          },
        };
      }
      if (method === 'reading.directory.view.page.v2') {
        return {
          data: {
            sourceId: params?.['sourceId'] ?? 'local',
            bookId: params?.['bookId'] ?? 'book-1',
            catalogRevision: 'cat-1',
            structureRevision: 'struct-1',
            viewId: params?.['viewId'],
            visibleTotal: 1,
            nodes: [],
          },
        };
      }
      throw new Error(`Unexpected method ${method}`);
    },
  } as unknown as ReadingGatewayRuntime;
}

test('ReaderDirectoryNavigationGateway isolates cached view identities per runtime', async () => {
  const runtime1 = makeDirectoryRuntime('rt1');
  const runtime2 = makeDirectoryRuntime('rt2');

  const gw1 = new ReaderDirectoryNavigationGateway(runtime1);
  const gw1Second = new ReaderDirectoryNavigationGateway(runtime1);
  const gw2 = new ReaderDirectoryNavigationGateway(runtime2);

  const opened1 = await gw1.open({ bookId: 'book-1', sourceId: 'local' });
  assert.equal(opened1.status, 'ready');
  if (opened1.status !== 'ready') throw new Error('expected ready');

  // Another gateway instance sharing runtime1 can page the opened view.
  const page1 = await gw1Second.page('book-1', opened1.viewId, 0);
  assert.equal(page1.viewId, opened1.viewId);

  // runtime2 must not observe runtime1's viewId.
  await assert.rejects(
    () => gw2.page('book-1', opened1.viewId, 0),
    /directory view was evicted/,
  );

  // Opening 5 views in runtime2 evicts only runtime2's oldest view, not runtime1's view.
  const rt2Views: string[] = [];
  for (let i = 0; i < 5; i += 1) {
    const opened = await gw2.open({ bookId: 'book-1', sourceId: 'local' });
    assert.equal(opened.status, 'ready');
    if (opened.status === 'ready') rt2Views.push(opened.viewId);
  }
  // With M4-6, paging an evicted view on the same runtime transparently reopens a fresh viewId
  // while leaving runtime1's view untouched.
  const reopenedRt2Page = await gw2.page('book-1', rt2Views[0], 0);
  assert.notEqual(reopenedRt2Page.viewId, rt2Views[0]);
  const latestRt2Page = await gw2.page('book-1', rt2Views[4], 0);
  assert.equal(latestRt2Page.viewId, rt2Views[4]);
  const stillLiveRt1Page = await gw1.page('book-1', opened1.viewId, 0);
  assert.equal(stillLiveRt1Page.viewId, opened1.viewId);
});

test('clearReaderDirectoryBookStatesForRuntime clears both book fold/anchor state and pendingNavigationBackfill', () => {
  const runtime = makeDirectoryRuntime('rt-clear');
  const otherRuntime = makeDirectoryRuntime('rt-other');
  clearReaderDirectoryBookStatesForRuntime(runtime);
  clearReaderDirectoryBookStatesForRuntime(otherRuntime);
  readerDirectoryToggleCollapsed('book-a', 'rev-1', 'n-1', undefined, runtime);
  readerDirectoryToggleCollapsed('book-a', 'rev-1', 'n-other', undefined, otherRuntime);
  assert.deepEqual(readerDirectoryCollapsedIds('book-a', runtime), ['n-1']);
  assert.deepEqual(readerDirectoryCollapsedIds('book-a', otherRuntime), ['n-other']);

  readerDirectoryNoteMissingNavigation('book-a', 'navigationMissingOrStale', false, 'local', runtime);
  readerDirectoryNoteMissingNavigation('book-a', 'navigationMissingOrStale', false, 'local', otherRuntime);
  clearReaderDirectoryBookStatesForRuntime(runtime);

  assert.deepEqual(readerDirectoryCollapsedIds('book-a', runtime), []);
  assert.deepEqual(readerDirectoryCollapsedIds('book-a', otherRuntime), ['n-other']);
  assert.equal(readerDirectoryTakeMissingNavigation('book-a', 'local', runtime), false);
  assert.equal(readerDirectoryTakeMissingNavigation('book-a', 'local', otherRuntime), true);

  let triggered = 0;
  const dispose = readerDirectoryObserveMissingNavigation('book-a', () => {
    triggered += 1;
    return Promise.resolve({ status: 'ready' });
  }, 'local', runtime);
  try {
    assert.equal(triggered, 0);
  } finally {
    dispose();
  }
});
