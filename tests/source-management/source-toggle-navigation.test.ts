import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import type { BookRequestOptions } from '../../entry/src/main/ets/common/BookRequestTypes.ts';
import { ReaderLibraryActivationScope, flushRegisteredLibraryCaches } from '../../entry/src/main/ets/common/ReaderLibraryActivationRegistry.ts';
import { registerStrictHarmonyHooks, STRICT_OHOS_UTIL_STUB, STRICT_PERFORMANCE_KIT_STUB } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  specifiers: {
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static isCurrent(owner) { return owner.alive; } }',
    '/ReaderRuntimePort': 'export function isCurrentRuntimeRequestPort(owner) { return owner.alive; } export function currentRuntimeRequestPort() { throw new Error("Unexpected ambient runtime"); }',
    '/ReaderUIVerificationProbe': 'export const ReaderUIVerificationProbe = { enabled: () => false };',
  },
});
const { SourceJourneyPresentation } = await import('../../entry/src/main/ets/features/source/presentation/SourceJourneyPresentation.ets');
const { ReaderSourceJourney } = await import('../../entry/src/main/ets/app/composition/ReaderSourceJourney.ets');
const { ReaderNavigation } = await import('../../entry/src/main/ets/app/navigation/ReaderNavigation.ts');
const { BookRequestNotDispatchedError } = await import('../../entry/src/main/ets/common/BookRequestTypes.ts');
const { collectSourceExpectedVersions } = await import('../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts');
hooks.deregister();

type PausedStage = 'apply' | 'readback';
type Interruption = 'stay' | 'back' | 'reopen' | 'replacement' | 'replacement while visible' |
  'version change' | 'visible version change' | 'lost rejection' | 'lost rejection with failed read' | 'lost rejection with failed catalog' | 'version change after reopen' | 'unknown ACK';
type Mutation = { method: string; params: { sourceId: string; enabled: boolean; expectedSourceVersion?: string } };
type Binding = { operationId: string; sequence: number; payloadFingerprint: string };

async function exercise(t: TestContext, stage: PausedStage, interruption: Interruption) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const release = Promise.withResolvers<void>();
  const reached = Promise.withResolvers<void>();
  const oldRead = Promise.withResolvers<void>();
  const restore = Promise.withResolvers<void>();
  const dispatched: string[] = [];
  const lostRejection = interruption.startsWith('lost rejection');
  const exportedDocuments: unknown[] = [];
  const queriedOperationIds: unknown[] = [];
  const activation = new ReaderLibraryActivationScope();
  const backing = ['a', 'b', 'c'].map(sourceId => ({ sourceId, name: sourceId, enabled: true, sourceVersion: 'v1' }));
  let head: Binding | null = null;
  let lastReceipt: object | null = null;
  let holdReadback = false;
  let holdOldRead = false;
  // Control the external request transport. Navigation, presentation, the
  // serial lane, SourceGateway and the original-write owner are production code.
  const owner = {
    alive: true,
    currentLibraryActivationChecker: () => activation.current(),
    libraryReplacementSettled: () => activation.isCurrent() ? undefined : restore.promise,
    sourceManagementCatalogRevision: () => head?.sequence ?? 0,
    observeSourceManagementChanges: () => () => {},
    jsonDocuments: {
      async saveBookSourceJson(data: string) {
        exportedDocuments.push(JSON.parse(data));
        return 'fixture-export';
      },
    },
    supportsCoreCapability: (capability: string) =>
      ['rules.mutation.exact.v1', 'rules.mutation.source-management.v1', 'source.group.metadata.v1'].includes(capability),
    async request(method: string, params: Record<string, unknown>, options?: BookRequestOptions) {
      if (options?.canDispatch?.() === false) throw new BookRequestNotDispatchedError('request not dispatched');
      switch (method) {
        case 'source.list': {
          if (interruption === 'lost rejection with failed read' && dispatched.includes('b')) throw new Error('列表暂不可用');
          const sources = structuredClone(backing);
          if (holdReadback) {
            holdReadback = false;
            reached.resolve();
            await release.promise;
          } else if (holdOldRead) {
            holdOldRead = false;
            await oldRead.promise;
            sources[1].name = 'stale read from before B was confirmed';
          }
          return { data: { sources } };
        }
        case 'source.group.catalog':
          if (interruption === 'lost rejection with failed catalog' && dispatched.includes('b')) throw new Error('分组暂不可用');
          return { data: { version: 1, revision: 0, groups: [], memberships: [] } };
        case 'source.export': {
          const selected = params.sourceIds;
          assert.deepEqual(selected, ['c']);
          return { data: { data: JSON.stringify([backing[2]]), count: 1, format: 'json' } };
        }
        case 'rules.mutation.query':
          if (params.operationId !== undefined) queriedOperationIds.push(params.operationId);
          return { data: { head, receipt: params.operationId === head?.operationId ? lastReceipt : null } };
        case 'rules.mutation.apply': {
          const { operationId, sequence, mutation } = params as { operationId: string; sequence: number; mutation: Mutation };
          const { sourceId, enabled, expectedSourceVersion } = mutation.params;
          const row = backing.find(source => source.sourceId === sourceId);
          assert.ok(row);
          assert.equal(mutation.method, 'source.update');
          assert.equal(sequence, (head?.sequence ?? 0) + 1);
          options?.onDispatch?.();
          dispatched.push(sourceId);
          if (sourceId === 'a' && stage === 'apply') {
            reached.resolve();
            await release.promise;
          }
          if (sourceId === 'b' && interruption === 'visible version change') {
            holdOldRead = true;
            void currentHost().reload(identity());
            await flush();
            assert.equal(holdOldRead, false);
          }
          const accepted = expectedSourceVersion === undefined || row.sourceVersion === expectedSourceVersion;
          if (accepted) Object.assign(row, { enabled, sourceVersion: 'v2' });
          head = { operationId, sequence, payloadFingerprint: 'a'.repeat(64) };
          lastReceipt = {
            binding: head, method: mutation.method, ackFingerprint: 'b'.repeat(64),
            outcome: accepted ? 'applied' : 'rejected',
            data: accepted ? { source: { ...row } } : {
              error: { message: 'source update rejected', details: { reason: 'sourceVersionConflict' } },
            },
          };
          if (sourceId === 'b' && lostRejection) throw new Error('original ACK dropped');
          if (sourceId === 'a' && interruption === 'unknown ACK') throw new Error('test transport dropped the original ACK');
          holdReadback = sourceId === 'a' && stage === 'readback';
          return { data: lastReceipt };
        }
        default: throw new Error(`Unexpected runtime request: ${method}`);
      }
    },
  };

  const presentation = new SourceJourneyPresentation();
  const navigation = new ReaderNavigation();
  navigation.openSettingsHome();
  const journey = new ReaderSourceJourney(navigation, {
    scope: () => ({ owner, instance: 1, mounting: 1, retired: false, inputAllowed: true }) as never,
    ownsRuntime: runtime => runtime === owner,
    runtime: () => owner as never,
    presentation: () => presentation,
    reading: () => ({ endReading() {} }) as never,
    search: () => { throw new Error('Unexpected search route'); },
    acquisition: () => { throw new Error('Unexpected acquisition route'); },
    settings: () => ({ openPresentation() {} }) as never,
    advance: () => { presentation.retire(); navigation.advance(); },
    publish: () => {},
    refreshMembership: () => {},
  });
  const identity = () => journey.identity(navigation.snapshot().generation, 1, 'source');
  const currentHost = () => {
    const host = presentation.management(identity());
    assert.ok(host);
    return host;
  };
  const back = () => {
    assert.equal(navigation.dispatchBack({
      wideSettings: false, nativeSurface: () => false, bookshelfGroup: () => false,
      temporaryOwner: () => owner as never, onTemporaryFailure: error => { throw error; },
      destination: destination => {
        assert.equal(destination, 'sourceOrigin');
        journey.returnFromManagement();
      },
    }), true);
    assert.equal(navigation.snapshot().route, 'settings');
  };

  try {
    journey.openManagement();
    await flush();
    const host = currentHost();
    const initial = host.current().sources;
    assert.deepEqual(initial.map(source => source.enabled), [true, true, true]);
    const versions = collectSourceExpectedVersions(initial);
    const publications: unknown[] = [];
    const unsubscribe = presentation.observe(snapshot => publications.push(snapshot));
    try {
      const a = host.setEnabled(identity(), ['a'], false, false, versions, stage === 'readback');
      await reached.promise;
      const b = host.setEnabled(identity(), ['b'], false, false, versions, false);
      await flush();
      assert.deepEqual(dispatched, ['a'], 'accepted B must wait for A');

      const remainsVisible = lostRejection || interruption === 'stay' || interruption === 'visible version change' || interruption === 'replacement while visible';
      if (!remainsVisible) back();
      const publicationsAtExit = publications.length;
      if (interruption === 'replacement') {
        activation.rotate();
        flushRegisteredLibraryCaches(undefined, owner);
      }
      if (lostRejection || interruption === 'version change' || interruption === 'visible version change') backing[1].sourceVersion = 'edited';
      const finishReplacement = interruption === 'replacement while visible' ? activation.holdForRestore() : undefined;
      if (interruption === 'reopen') {
        holdOldRead = true;
        journey.openManagement();
        await flush();
      }
      if (interruption === 'version change after reopen') {
        journey.openManagement();
        await flush();
        await currentHost().exportSources(identity(), ['c']);
        assert.deepEqual(exportedDocuments, [[backing[2]]]);
        assert.equal(presentation.snapshot().management.statusMessage, '已导出 1 个书源');
        backing[1].sourceVersion = 'edited';
      }

      release.resolve();
      if (finishReplacement !== undefined) {
        await flush();
        flushRegisteredLibraryCaches(undefined, owner);
        finishReplacement(true);
        restore.resolve();
      }
      const [resultA, resultB] = await Promise.all([a, b]);
      if (interruption === 'version change after reopen') {
        assert.deepEqual(dispatched, ['a', 'b']);
        assert.equal(resultB.failedCount, 1);
        assert.equal(resultB.diagnosticCode, 'SOURCE_VERSION_DRIFT');
        assert.match(resultB.errorMessage ?? '', /书源版本.*重新读取/);
        assert.equal(presentation.snapshot().management.statusMessage, '已导出 1 个书源',
          'B failure belongs to the originating view and must preserve the successor export result');
        t.mock.timers.runAll();
        await flush();
        assert.equal(presentation.snapshot().management.statusMessage, '已导出 1 个书源');
        assert.deepEqual(currentHost().current().sources.map(source => source.enabled), [false, true, true]);
        return;
      }
      if (lostRejection) {
        const original = host.current().original;
        assert.ok(original?.blocked);
        await host.loadOriginal(identity(), false, original.operationId, original.generation, () => true);
        await flush();
        const live = host.current();
        const { projectSourceRecoveryNotice } = await import(
          '../../entry/src/main/ets/features/source/application/SourceCatalogPolicy.ts');
        const notice = projectSourceRecoveryNotice(live);
        assert.equal(live.original?.confirmation, 'undispatched');
        assert.equal(notice.blocked, false);
        assert.deepEqual(dispatched, ['a', 'b']);
        assert.match(notice.pageMessage, /书源版本.*未写入/);
        assert.doesNotMatch(notice.pageMessage, /SOURCE_VERSION_DRIFT/);
        if (interruption === 'lost rejection with failed read') {
          assert.equal(live.listReadFailed, true);
          assert.match(notice.pageMessage, /列表暂不可用/);
        } else {
          assert.equal(live.sources[1].sourceVersion, 'edited');
          if (interruption === 'lost rejection with failed catalog') {
            assert.equal(live.listReadFailed, true);
            assert.match(notice.pageMessage, /分组暂不可用/);
          }
        }
        return;
      }
      if (interruption === 'visible version change') {
        oldRead.resolve();
        await flush();
        assert.deepEqual(dispatched, ['a', 'b']);
        assert.equal(resultB.failedCount, 1);
        assert.equal(resultB.diagnosticCode, 'SOURCE_VERSION_DRIFT');
        assert.match(resultB.errorMessage ?? '', /书源版本.*重新读取/);
        assert.equal(currentHost().current().statusMessage, resultB.errorMessage);
        assert.equal(currentHost().current().listReadFailed, true);
        assert.equal(backing[1].enabled, true, 'the rejected toggle did not write');
        await host.reload(identity());
        assert.equal(currentHost().current().listReadFailed, false);
        assert.equal(currentHost().current().sources[1].sourceVersion, 'edited');
        assert.deepEqual(dispatched, ['a', 'b'], 'reload must not replay a rejected operation');
        return;
      }
      if (interruption === 'stay') back();
      else if (!remainsVisible && interruption !== 'reopen') {
        assert.equal(publications.length, publicationsAtExit, 'retired presentation must receive no updates');
      }
      if (interruption === 'reopen') {
        oldRead.resolve();
        await flush();
        assert.notEqual(currentHost().current().sources[1]?.name, 'stale read from before B was confirmed',
          'a pre-confirmation read must not publish after B confirms, even before the debounced refresh');
        t.mock.timers.runAll();
        await flush();
      } else if (interruption === 'replacement while visible') {
        assert.equal(resultB.failedCount, 1);
        assert.deepEqual(dispatched, ['a']);
        const snapshot = currentHost().current();
        assert.match(snapshot.statusMessage, /书库.*请重新读取/);
        assert.equal(snapshot.listReadFailed, true, 'the visible page offers the existing read-only recovery action');
        await currentHost().reload(identity());
        assert.equal(currentHost().current().sources.find(source => source.sourceId === 'b')?.enabled, true);
        assert.ok(currentHost().current().catalog, 'refresh also reloads the new library group catalog');
        assert.equal(currentHost().current().listReadFailed, false);
        return;
      } else journey.openManagement();
      await flush();

      const target = currentHost().current().sources.map(source => source.enabled);
      if (interruption === 'replacement' || interruption === 'unknown ACK' || interruption === 'version change') {
        assert.equal(resultB.failedCount, 1, 'a prevented or rejected write must report failure');
        assert.ok(resultB.errorMessage);
        assert.equal(target[1], true, 'B must keep its previous value when admission or version fails');
        assert.deepEqual(dispatched, interruption === 'version change' ? ['a', 'b'] : ['a']);
        if (interruption === 'unknown ACK') {
          assert.equal(resultA.blocked, true);
          assert.equal(resultB.blocked, true);
          assert.deepEqual(queriedOperationIds, [head?.operationId], 'reattach must query the original A receipt');
          assert.equal(currentHost().current().original?.confirmation, 'confirmed');
        }
      } else {
        assert.deepEqual(dispatched, ['a', 'b'], 'both accepted toggles must be dispatched once, in order');
        assert.deepEqual(resultB.updatedIds, ['b']);
        assert.deepEqual(target, [false, false, true], 'reopened view must display both persisted toggles and leave C untouched');
      }
    } finally { unsubscribe(); }
  } finally {
    release.resolve();
    oldRead.resolve();
    restore.resolve();
    presentation.retire();
  }
}

for (const stage of ['apply', 'readback'] as const) {
  for (const interruption of ['stay', 'back', 'reopen'] as const) {
    test(`source toggle accepts B during A ${stage} and settles it after ${interruption}`, { timeout: 3000 },
      t => exercise(t, stage, interruption));
  }
}
for (const interruption of ['replacement', 'version change', 'unknown ACK'] as const) {
  test(`a queued source toggle honors ${interruption} after Back`, { timeout: 3000 }, t => exercise(t, 'apply', interruption));
}
test('a visible page offers read-only recovery when the accepted toggle loses its library', { timeout: 3000 },
  t => exercise(t, 'apply', 'replacement while visible'));
for (const failure of ['lost rejection', 'lost rejection with failed read', 'lost rejection with failed catalog'] as const) {
  test('user checking the original source receipt sees the rejection: ' + failure, { timeout: 3000 },
    t => exercise(t, 'apply', failure));
}
test('a visible page handles a structured Core version rejection and reloads without replay', { timeout: 3000 },
  t => exercise(t, 'apply', 'visible version change'));
test('a rejected toggle from the previous page preserves a newer export and refresh', { timeout: 3000 },
  t => exercise(t, 'apply', 'version change after reopen'));

test('R6-1.5 setEnabled rejects unversioned source toggles with SOURCE_VERSION_DRIFT without dispatching', async () => {
  const { SourceOrchestrator } = await import('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ts');
  const dispatched: unknown[] = [];
  const owner = {
    alive: true,
    currentLibraryActivationChecker: () => () => true,
    libraryReplacementSettled: () => undefined,
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    supportsCoreCapability: (capability: string) =>
      ['rules.mutation.exact.v1', 'rules.mutation.source-management.v1', 'source.group.metadata.v1'].includes(capability),
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'source.list') {
        return {
          data: {
            sources: [
              { sourceId: 'a', name: 'A', enabled: true, sourceVersion: 'v1', group: '', hasExplore: false },
              { sourceId: 'b', name: 'B', enabled: true, group: '', hasExplore: false },
            ],
          },
        };
      }
      if (method === 'source.group.catalog') {
        return { data: { version: 1, groups: [], memberships: [], revision: 1 } };
      }
      if (method === 'source.update' || method === 'source.update.batch' || method === 'rules.mutation.apply') {
        dispatched.push({ method, params });
        return { data: { sourceVersion: 'v2' } };
      }
      return { data: {} };
    },
  };
  const host = new SourceOrchestrator(owner as never);
  host.attach('r6-1-5', () => true, () => {});
  try {
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    const res = await host.setEnabled('r6-1-5', ['b'], false, false);
    assert.equal(dispatched.length, 0, 'unversioned source toggle must never dispatch');
    assert.equal(res.failedCount, 1);
    assert.equal(res.diagnosticCode, 'SOURCE_VERSION_DRIFT');
    assert.match(res.errorMessage ?? '', /重新读取/);
    assert.doesNotMatch(res.errorMessage ?? '', /SOURCE_VERSION_DRIFT/);
  } finally {
    host.detach('r6-1-5');
  }
});
