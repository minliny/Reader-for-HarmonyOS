import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  clearReaderDirectoryBookStatesForRuntime,
  openReaderDirectoryNavigation,
  readerDirectoryCollapsedIds,
  readerDirectoryScopeKey,
  readerDirectoryToggleCollapsed,
  type ReaderDirectoryNavigationPort,
  type ReaderDirectoryNavigationQuery,
} from '../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

test('M4-5 (A2-D4): failed locateCurrent reopen does not mutate shared collapsedNodeIds', async () => {
  const sourceId = 'src-m45-fail';
  const bookId = 'book-m45-fail';
  const runtime = {} as never;
  const scopeKey = readerDirectoryScopeKey(sourceId, bookId);
  clearReaderDirectoryBookStatesForRuntime(runtime);
  // Admit revision and fold 'vol-1'.
  let callCount = 0;
  const gateway: ReaderDirectoryNavigationPort = {
    open: async (query: ReaderDirectoryNavigationQuery) => {
      callCount += 1;
      if (callCount === 1) {
        return {
          status: 'ready',
          viewId: 'v1',
          runtimeScope: 1,
          navigationRevision: 'rev-1',
          nodes: [],
          visibleTotal: 10,
          currentAncestorNodeId: 'vol-1',
        };
      }
      // Second open (with vol-1 expanded) fails!
      return { status: 'unavailable', reason: 'stale' };
    },
    page: async () => { throw new Error('unused'); },
    resolveTarget: async () => { throw new Error('unused'); },
  };
  readerDirectoryToggleCollapsed(scopeKey, 'rev-1', 'vol-1', undefined, runtime);
  assert.deepEqual(readerDirectoryCollapsedIds(scopeKey, runtime), ['vol-1']);

  const opened = await openReaderDirectoryNavigation(
    gateway,
    { sourceId, bookId, locateCurrent: true, limit: 256 },
    () => true,
    undefined,
    runtime,
  );
  assert.equal(opened, undefined);
  assert.deepEqual(
    readerDirectoryCollapsedIds(scopeKey, runtime),
    ['vol-1'],
    'failed reopen must leave shared collapsedNodeIds untouched',
  );
});

test('M4-5 (A2-D4): successful locateCurrent reopen publishes expanded ancestor only after target view is admitted', async () => {
  const sourceId = 'src-m45-ok';
  const bookId = 'book-m45-ok';
  const runtime = {} as never;
  const scopeKey = readerDirectoryScopeKey(sourceId, bookId);
  clearReaderDirectoryBookStatesForRuntime(runtime);
  const seenCollapsed: string[][] = [];
  const gateway: ReaderDirectoryNavigationPort = {
    open: async (query: ReaderDirectoryNavigationQuery) => {
      seenCollapsed.push((query.collapsedNodeIds ?? []).slice());
      if (seenCollapsed.length === 1) {
        return {
          status: 'ready',
          viewId: 'v1',
          runtimeScope: 1,
          navigationRevision: 'rev-1',
          nodes: [],
          visibleTotal: 10,
          currentAncestorNodeId: 'vol-1',
        };
      }
      return {
        status: 'ready',
        viewId: 'v2',
        runtimeScope: 1,
        navigationRevision: 'rev-1',
        nodes: [],
        visibleTotal: 20,
        currentVisibleIndex: 7,
      };
    },
    page: async () => { throw new Error('unused'); },
    resolveTarget: async () => { throw new Error('unused'); },
  };
  readerDirectoryToggleCollapsed(scopeKey, 'rev-1', 'vol-1', undefined, runtime);
  readerDirectoryToggleCollapsed(scopeKey, 'rev-1', 'vol-2', undefined, runtime);

  const opened = await openReaderDirectoryNavigation(
    gateway,
    { sourceId, bookId, locateCurrent: true, limit: 256 },
    () => true,
    undefined,
    runtime,
  );
  assert.ok(opened !== undefined && opened.locateCurrent === true);
  assert.deepEqual(
    readerDirectoryCollapsedIds(scopeKey, runtime),
    ['vol-2'],
    'only the ancestor of the admitted current target should be expanded',
  );
});

test('M4-5 (A2-D4): typing a search query while locate is in flight consumes locateTicket and preserves query', async () => {
  const hooks = registerStrictHarmonyHooks({
    specifiers: {},
    load(url) {
      const parsed = new URL(url);
      if (!parsed.pathname.endsWith('/ReaderDirectoryNavigationSurface.ets')) return undefined;
      const raw = readFileSync(fileURLToPath(parsed), 'utf8');
      const start = raw.indexOf('  private hasPendingLocate(');
      const end = raw.indexOf('  private onRefreshRevisionChanged(', start);
      assert.ok(start > 0 && end > start);
      const moduleSource = `
        export class LocateHarness {
          ${raw.slice(start, end)}
          triggerLocate() { this.onLocateCurrent(); }
          typeQuery(q) { this.query = q; this.onQueryChanged(); }
          effectiveQuery() { return this.hasPendingLocate() ? '' : this.query; }
        }
      `;
      return {
        format: 'module',
        source: stripTypeScriptTypes(moduleSource, { mode: 'strip', sourceUrl: parsed.href }),
        shortCircuit: true,
      };
    },
  });
  try {
    const mod = await import('../../entry/src/main/ets/features/reading/ui/ReaderDirectoryNavigationSurface.ets');
    let opens = 0;
    const harness = Object.assign(new mod.LocateHarness(), {
      mounted: true,
      flat: false,
      currentChapterIndex: 5,
      locate: false,
      locateTicket: 0,
      consumedLocateTicket: 0,
      retriedStale: false,
      query: '',
      previousQuery: '',
      ascending: true,
      previousSort: true,
      generation: 1,
      timer: -1,
      relayout: () => {},
      invalidateRead: () => {},
      open: () => { opens += 1; },
    });
    harness.triggerLocate();
    assert.equal(harness.hasPendingLocate(), true);
    assert.equal(harness.effectiveQuery(), '');
    // User types 'abc' before the in-flight locate open() resolves.
    harness.typeQuery('abc');
    assert.equal(harness.hasPendingLocate(), false, 'typing query must consume in-flight locateTicket');
    assert.equal(harness.effectiveQuery(), 'abc', 'new search query must NOT be discarded by stale locate');
    assert.ok(opens >= 1);
  } finally {
    hooks.deregister();
  }
});
