import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import { importDownloadSource } from '../helpers/download-book-fixture.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import type { BookRequestOptions } from '../../entry/src/main/ets/app/BookRequestScheduler.ts';
import type { JsonObject } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import type { SourceSwitchContext, SourceSwitchLease, SourceSwitchSnapshot } from '../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({ loadEts: true, stripEtsDecorators: true, specifiers: new Map([
  ['@ohos.file.fs', createStrictHarmonyFsStub()],
  ['@ohos.util', createStrictOhosUtilStub({ uuidMode: 'random' })],
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['../../../app/ReaderRuntimeOwner', 'export class ReaderRuntimeOwner { static isCurrent(owner) { return Boolean(owner?.__current); } }'],
  ['../../manga/application/MangaAdmissionGateway', 'export class MangaAdmissionGateway {}'],
  ['../../manga/application/MangaSourceSwitchGateway', 'export class MangaSwitchOperations {}'],
  ['../../reading/application/ReadingSessionGateway', 'export {};'],
]) });

const { SourceSwitchHost } =
  await import('../../entry/src/main/ets/features/source/application/SourceSwitchHost.ts');
const { flushRegisteredLibraryCaches } = await import('../../entry/src/main/ets/app/ReaderLibraryActivationRegistry.ts');
const { SourceSwitchPresentation } =
  await import('../../entry/src/main/ets/features/source/presentation/SourceSwitchPresentation.ets');
const { readerSourceSwitchActions } =
  await import('../../entry/src/main/ets/app/composition/ReaderSourceSwitchActions.ets');
const { dispatchSourceSwitchAction, resolveSourceSwitchActions } =
  await import('../../entry/src/main/ets/common/SourceSwitchPresentationState.ts');
hooks.deregister();

function observeSwitch(isCurrent: () => boolean, effect: SourceSwitchLease['effect'] = () => {}) {
  let listener: SourceSwitchLease['changed'] | undefined;
  let effectListener: SourceSwitchLease['effect'] | undefined;
  let latest: SourceSwitchSnapshot | undefined;
  const lease: SourceSwitchLease = {
    isCurrent: () => isCurrent(),
    changed(snapshot) {
      latest = snapshot;
      listener?.(snapshot);
    },
    effect(value) {
      effect(value);
      effectListener?.(value);
    },
  };
  function afterChange(action: () => void, matches: (snapshot: SourceSwitchSnapshot) => boolean, label: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return new Promise<SourceSwitchSnapshot>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}. Last switch state: ${JSON.stringify(latest)}`)), 5000);
      listener = (snapshot) => { if (matches(snapshot)) resolve(snapshot); };
      action();
    }).finally(() => {
      clearTimeout(timer);
      listener = undefined;
    });
  }
  function afterEffect(action: () => void, matches: (effect: Parameters<SourceSwitchLease['effect']>[0]) => boolean, label: string) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return new Promise<Parameters<SourceSwitchLease['effect']>[0]>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), 5000);
      effectListener = (effect) => { if (matches(effect)) resolve(effect); };
      action();
    }).finally(() => {
      clearTimeout(timer);
      effectListener = undefined;
    });
  }
  return { lease, afterChange, afterEffect };
}

function cachedCandidates(snapshot: SourceSwitchSnapshot): boolean {
  return snapshot.state.kind === 'candidates' && snapshot.state.allowCachedLatency === true;
}

async function createSwitchCli(t: TestContext, prefix: string) {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  const cli = await createRealCoreCliRuntime({ dataDirectory: directory }).catch(async (error: unknown) => {
    await rm(directory, { recursive: true, force: true });
    throw error;
  });
  t.after(async () => {
    await cli.close();
    await rm(directory, { recursive: true, force: true });
  });
  return cli;
}

async function writeFirstTargetPosition(
  cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>,
  target: { sourceId: string; bookId: string },
  chapterIndex: number,
  transactionId: string,
) {
  const { data } = await cli.request('reading.progress.update', {
    sourceId: target.sourceId,
    bookId: target.bookId,
    chapterIndex,
    chapterOffset: 0,
    chapterProgress: 0,
    locationRevision: 'canonical-target-position',
    transactionId,
  });
  assert.equal(data['transactionId'], transactionId);
  assert.equal(data['sourceSwitchFinalized'], true);
}

type Cli = Awaited<ReturnType<typeof createSwitchCli>>;
type Dispatch = (cli: Cli, method: string, params: JsonObject, options?: BookRequestOptions) =>
  ReturnType<Cli['request']>;

async function fixture(t: TestContext) {
  let cli = await createSwitchCli(t, 'reader-switch-');
  const origin = { sourceId: 'origin', bookId: 'old-book' };
  const target = { sourceId: 'switch-target', bookId: 'https://new.example/book' };
  const title = 'Novel', author = 'Author';
  async function seed(backend: Cli) {
    await importDownloadSource(backend, target.sourceId);
    await backend.request('bookshelf.add', { ...origin, title, author });
    const registry = await backend.request('source.list', {});
    const source = (registry.data['sources'] as JsonObject[]).find(row => row['sourceId'] === target.sourceId);
    const sourceVersion = source?.['sourceVersion'];
    assert.equal(typeof sourceVersion, 'string');
    return sourceVersion as string;
  }
  const sourceVersion = await seed(cli);
  let sourceRevision = 1;
  let libraryActivation = 0;
  let restoring = false;
  const candidate = { ...target, sourceName: 'Target', category: 'novel' as const, bookUrl: target.bookId,
    bookName: title, author, latestChapterTitle: 'Chapter 1', latencyMs: 10, sourceVersion };
  const context: SourceSwitchContext = { query: { ...origin, bookName: title, author,
    currentChapterIndex: 0, currentChapterTitle: 'Chapter 1' }, inBookshelf: true,
    toc: [{ chapterIndex: 0, chapterTitle: 'Chapter 1' }], knownCandidates: [candidate] };
  const requests: { method: string; params: JsonObject }[] = [];
  const trackedLibraryWork: Promise<unknown>[] = [];
  let dispatch: Dispatch = (backend, method, params, options) => backend.request(method, params, options);
  const runtime = {
    __current: true,
    currentLibraryActivationChecker() {
      const lease = libraryActivation;
      return () => !restoring && lease === libraryActivation;
    },
    isLibraryReplacementInProgress: () => restoring,
    trackLibraryOperation<T>(task: Promise<T>): Promise<T> { trackedLibraryWork.push(task); return task; },
    getUIAbilityContext: () => cli.getUIAbilityContext(),
    bookAcquisitions: () => ({
      subscribe: () => () => undefined,
      sourceRegistryRevision: () => sourceRevision,
      acquireBook: async (seed: { sourceId: string; bookId: string; title: string; author: string }) => ({
        identity: { sourceId: seed.sourceId, bookId: seed.bookId },
        contentKind: 'text', book: { title: seed.title, author: seed.author }, tocUrl: 'https://new.example/toc',
        continuationVariables: [],
        entries: [{ index: 0, title: 'Chapter 1', url: 'https://new.example/ch1', variables: [] }],
      }),
    }),
    request(method: string, params: JsonObject, options?: BookRequestOptions) {
      requests.push({ method, params: structuredClone(params) });
      return dispatch(cli, method, params, options);
    },
  };
  const host = SourceSwitchHost.forRuntime(runtime as never);
  t.after(() => { runtime.__current = false; host.retire(); });
  const effects: Parameters<SourceSwitchLease['effect']>[0][] = [];
  const view = observeSwitch(() => Boolean(runtime.__current), effect => effects.push(effect));
  async function open(owner = host, opening = context) {
    const snapshot = await view.afterChange(() => assert.equal(owner.open(opening, view.lease), true),
      cachedCandidates, 'eligible picker candidates');
    assert.equal(snapshot.state.kind, 'candidates');
    return { scope: snapshot.scopeId, candidate: snapshot.state.candidates[0] };
  }
  return {
    host, runtime, context, origin, target, view, effects, requests, open, trackedLibraryWork,
    get cli() { return cli; },
    intercept(handler: Dispatch) { dispatch = handler; },
    bumpSourceRevision() { sourceRevision += 1; },
    setRestoring(inProgress: boolean) { restoring = inProgress; },
    async activate(backend: Cli, flushCaches = true) {
      await seed(backend);
      cli = backend; sourceRevision += 1; libraryActivation += 1;
      if (flushCaches) flushRegisteredLibraryCaches(undefined, runtime);
    },
    calls(method: string) { return requests.filter(request => request.method === method).map(request => request.params); },
  };
}

test('a lease whose own owner check fails alone cannot open a switch', async t => {
  const f = await fixture(t);
  const staleLease: SourceSwitchLease = { ...f.view.lease, isCurrent: () => false };
  assert.equal(f.host.open(f.context, staleLease), false);
  assert.equal(f.host.current().visible, false);
  assert.deepEqual(f.effects, []);
  assert.deepEqual(f.calls('source.switch.commit'), []);
});

test('top-bar refresh dispatches one discovery after stopping before any candidate', async t => {
  const f = await fixture(t);
  f.intercept((cli, method, params, options) => {
    if (method === 'book.search') throw new Error('stop after observing the discovery request');
    return cli.request(method, params, options);
  });
  assert.equal(f.host.open({ ...f.context, knownCandidates: [] }, f.view.lease, true), true);
  const { scopeId } = f.host.current();
  f.host.stop(scopeId);
  assert.deepEqual(f.host.current().state, { kind: 'empty', stopped: true });
  await f.view.afterChange(() => { f.host.refresh(scopeId); f.host.refresh(scopeId); },
    snapshot => snapshot.state.kind === 'empty' && snapshot.state.stopped !== true, 'new discovery after stopping');
  assert.deepEqual(f.calls('book.search'), [{ sourceId: f.target.sourceId, keyword: 'Novel', page: 1 }]);
  assert.deepEqual(f.calls('source.switch.commit'), []);
  assert.equal(f.host.current().scopeId, scopeId);
});

test('top-bar refresh retains the candidate while a new discovery runs', async t => {
  const f = await fixture(t);
  const { scope, candidate } = await f.open();
  f.intercept((cli, method, params, options) => {
    if (method === 'book.search') throw new Error('stop after observing the discovery request');
    return cli.request(method, params, options);
  });
  const started = f.host.current().state;
  assert.equal(started.kind, 'candidates');
  const sweeping = await f.view.afterChange(() => { f.host.refresh(scope); f.host.refresh(scope); },
    snapshot => snapshot.state.kind === 'candidates' && snapshot.state.refreshing === true, 'candidate retained while refreshing');
  assert.equal(sweeping.state.kind, 'candidates');
  assert.equal(sweeping.state.candidates[0]?.bookId, candidate.bookId);
  await f.view.afterChange(() => {}, snapshot => snapshot.state.kind === 'candidates' && !snapshot.state.refreshing,
    'candidate refresh completion');
  assert.deepEqual(f.calls('book.search'), [{ sourceId: f.target.sourceId, keyword: 'Novel', page: 1 }]);
  assert.deepEqual(f.calls('source.switch.commit'), []);
});

test('VM picker drops actual late search results after stop and after close', { timeout: 15000 }, async t => {
  const { ReaderPublicFixtureBridge } = await import('../../entry/src/main/ets/app/ReaderPublicFixtureBridge.ts');
  const { READER_VM_SHELF_SOURCE: sourceId, READER_VM_SHELF_TITLE: bookName, READER_VM_AUTHOR: author,
    readerVmJourneyBookId, readerVmJourneyResponse, readerVmJourneySources } =
    await import('../../entry/src/main/ets/common/diagnostics/ReaderVmJourneyData.ts');
  const f = await fixture(t);
  const vm = { kind: 'fixture', id: 'vm-journeys-l0' } as const;
  const bridge = new ReaderPublicFixtureBridge(vm, () => true);
  bridge.confirmSearchHttp(vm, true);
  const bookId = readerVmJourneyBookId(sourceId, bookName);
  const bookSource = readerVmJourneySources().find(s => s.bookSourceUrl === sourceId)!;
  await f.cli.request('source.import', { sourceId, bookSource });
  await f.cli.request('bookshelf.add', { sourceId, bookId, title: bookName, author });
  const opening = { ...f.context, knownCandidates: [], query: { ...f.context.query, sourceId, bookId, bookName, author } };
  const searchResponse = readerVmJourneyResponse({ method: 'GET', url: `${sourceId}/search?q=${bookName}` })!.body;
  for (const action of ['stop', 'close'] as const) {
    const held = Promise.withResolvers<void>(), delivered = Promise.withResolvers<void>();
    f.intercept(async (cli, method, params, options) => {
      if (method === 'book.search' && params.sourceId !== sourceId) throw new Error('fixture blocks unrelated source');
      const response = await cli.request(method, method === 'book.search' ? { ...params, searchResponse } : params, options);
      const result = Promise.resolve(response);
      const pending = bridge.deliverRead(method, params, result, options?.shouldCancel);
      if (method !== 'book.search') return pending;
      if (pending === result || !Array.isArray(response.data.books) || response.data.books.length !== 1) {
        held.reject(new Error('expected a real delayed VM discovery result'));
      } else held.resolve();
      const value = await pending;
      delivered.resolve();
      return value;
    });
    if (action === 'stop') assert.equal(f.host.open(opening, f.view.lease, true), true);
    else f.host.refresh(f.host.current().scopeId);
    await held.promise;
    f.host[action](f.host.current().scopeId);
    const after = structuredClone(f.host.current());
    await delivered.promise;
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(f.host.current(), after);
    assert.equal(after.visible, action === 'stop');
    assert.deepEqual(f.calls('search-book.put'), []);
    assert.deepEqual(f.calls('source.switch.commit'), []);
  }
});

test('top-bar refresh through picker actions retries a discovery-error read', async t => {
  const f = await fixture(t);
  const presentation = new SourceSwitchPresentation();
  const scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: false, book: f.origin };
  presentation.acquire(scene);
  const lease = presentation.lease(f.host, () => scene, () => {});
  let failRead = true;
  f.intercept((cli, method, params, options) => {
    if (method === 'source.switch.pending.list' && failRead) {
      failRead = false;
      throw new Error('pending switch read temporarily unavailable');
    }
    if (method === 'book.search') throw new Error('stop after observing the discovery request');
    return cli.request(method, params, options);
  });
  const failed = await f.view.afterChange(() => presentation.open(f.host, f.context, {
    ...lease,
    changed(snapshot) { lease.changed(snapshot); f.view.lease.changed(snapshot); },
  }), snapshot => snapshot.state.kind === 'discoveryError', 'picker discovery error');
  const actions = readerSourceSwitchActions(() => presentation, () => assert.fail('unexpected manga action'),
    () => false, () => ({ entry: () => ({ book: scene.book }) }) as never);
  await f.view.afterChange(() => actions.refresh(failed.scopeId),
    snapshot => snapshot.state.kind === 'candidates' && !snapshot.state.refreshing, 'discovery-error refresh completion');
  assert.equal(f.calls('source.switch.pending.list').length, 2);
  assert.deepEqual(f.calls('book.search'), [{ sourceId: f.target.sourceId, keyword: 'Novel', page: 1 }]);
  assert.deepEqual(f.calls('source.switch.commit'), []);
});

test('closing a stale entry picker also releases the Host without delivering its retired callback', async t => {
  const f = await fixture(t);
  const presentation = new SourceSwitchPresentation();
  let scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: false, book: f.origin };
  assert.equal(presentation.acquire(scene), f.host);
  const lease = presentation.lease(f.host, () => scene, effect => f.effects.push(effect));
  const shown = await f.view.afterChange(() => presentation.open(f.host, f.context, {
    ...lease,
    changed(snapshot) {
      lease.changed(snapshot);
      f.view.lease.changed(snapshot);
    },
  }), cachedCandidates, 'opened source picker');
  assert.equal(presentation.visible, true);
  scene = { ...scene, book: f.target };
  presentation.close(shown.scopeId);
  assert.equal(presentation.visible, false);
  assert.equal(f.host.current().visible, false);
  assert.deepEqual(f.effects, []);
});

test('system Back closes the stale entry picker without falling back to the dead page lease', async t => {
  const f = await fixture(t);
  const presentation = new SourceSwitchPresentation();
  let scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: false, book: f.origin };
  assert.equal(presentation.acquire(scene), f.host);
  const lease = presentation.lease(f.host, () => scene, () => assert.fail('a stale page must not consume the close effect'));
  await f.view.afterChange(() => presentation.open(f.host, f.context, {
    ...lease,
    changed(snapshot) {
      lease.changed(snapshot);
      f.view.lease.changed(snapshot);
    },
  }), cachedCandidates, 'opened picker before the detail identity changes');
  scene = { ...scene, book: f.target };
  const unexpected = (): never => assert.fail('the text Back action must not invoke another workflow');
  const actions = readerSourceSwitchActions(() => presentation, unexpected, () => false, unexpected);
  actions.back();
  assert.equal(presentation.visible, false);
  assert.equal(f.host.current().visible, false);
});

test('lost commit ACK is recovered by the exact operation ID and payload, and canonical reading finalizes it', async t => {
  const f = await fixture(t);
  f.intercept(async (cli, method, params, options) => {
    const result = await cli.request(method, params, options);
    if (method === 'source.switch.commit') throw new Error('transport lost the committed response');
    return result;
  });
  const { scope, candidate } = await f.open();
  await f.host.pick(candidate, scope);
  const [commit, extra] = f.calls('source.switch.commit');
  assert.ok(commit);
  assert.equal(extra, undefined);
  const id = commit['operationId'] as string;
  assert.equal(commit['sequence'], 1);
  assert.deepEqual(f.calls('source.switch.transaction.query').at(-1), { operationId: id, expected: commit });
  assert.equal(f.host.current().write?.confirmation, 'confirmed');
  assert.deepEqual(f.effects.map(effect => effect.kind), ['targetReady']);
  assert.equal(f.host.currentTransactionId(f.target), id);

  await writeFirstTargetPosition(f.cli, f.target, 0, id);
  assert.equal(f.host.targetCommitted(f.target, id)?.transactionId, id);
  assert.equal(f.host.currentTransactionId(f.target), undefined);
  assert.deepEqual((await f.cli.request('source.switch.pending.list', {})).data['pending'], []);
  const receipt = await f.cli.request('source.switch.transaction.query', { operationId: id });
  assert.equal((receipt.data['transaction'] as JsonObject)['phase'], 'finalized');
});

for (const projection of ['target', 'superseded'] as const) {
  const outcome = projection === 'target' ? 'clears its pending presentation' : 'preserves its successor presentation';
  test(`a finalized detail-origin switch ${outcome} after lease retirement`, async t => {
    const f = await fixture(t);
    const presentation = new SourceSwitchPresentation();
    let scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: false, book: f.origin };
    assert.equal(presentation.acquire(scene), f.host);
    const lease = presentation.lease(f.host, () => scene, effect => {
      if (effect.kind !== 'targetReady') return;
      presentation.retire();
      scene = { ...scene, navigation: 2, book: f.target };
    });
    const candidates = await f.view.afterChange(() => assert.equal(f.host.open(f.context, {
      ...lease,
      changed(snapshot) { lease.changed(snapshot); f.view.lease.changed(snapshot); },
    }), true), cachedCandidates, 'detail-origin switch candidates');
    assert.equal(candidates.state.kind, 'candidates');
    await f.host.pick(candidates.state.candidates[0], candidates.scopeId);
    assert.equal(scene.book, f.target);
    assert.equal(presentation.visible, false);
    const pending = presentation.pending;
    assert.ok(pending);
    const id = pending.transactionId;
    assert.equal(presentation.protectsPendingShelfEntry(f.origin), true);
    assert.equal(presentation.protectsPendingShelfEntry(f.target), true);
    assert.equal(presentation.protectsPendingShelfEntry({ sourceId: 'other', bookId: 'other-book' }), false);
    assert.equal(presentation.claimDetailSwitchFeedback(f.target), id);
    assert.equal(presentation.claimDetailSwitchFeedback(f.target), undefined);
    scene = { ...scene, navigation: 3, reading: true };
    assert.equal(presentation.currentTransaction(f.target), id);
    assert.equal(presentation.readerSwitchPresentationOwns(f.target, id), false);

    // The target's already-known ID allows the first measured write to commit
    // without reacquiring a lease for the retired picker.
    await writeFirstTargetPosition(f.cli, f.target, 0, id);
    if (projection === 'superseded') presentation.pending = { ...pending, transactionId: 'successor-switch' };
    const expected = projection === 'target' ? undefined : presentation.pending;
    assert.equal(presentation.finalizeTarget(scene, f.origin, id), undefined);
    assert.equal(presentation.finalizeTarget(scene, f.target, 'unrelated-receipt'), undefined);
    assert.equal(f.host.currentTransactionId(f.target), id);
    const callsBefore = f.requests.length;
    assert.equal(presentation.finalizeTarget(scene, f.target, id)?.transactionId, id);
    assert.equal(f.requests.length, callsBefore);
    assert.equal(f.host.currentTransactionId(f.target), undefined);
    assert.equal(presentation.pending, expected);
  });
}

test('a switch initiated in reading keeps its feedback tied to the exact reader target', async t => {
  const f = await fixture(t);
  const presentation = new SourceSwitchPresentation();
  const scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: true, book: f.origin };
  assert.equal(presentation.acquire(scene), f.host);
  const lease = presentation.lease(f.host, () => scene, () => {});
  const candidates = await f.view.afterChange(() => presentation.open(f.host, f.context, {
    ...lease,
    changed(snapshot) { lease.changed(snapshot); f.view.lease.changed(snapshot); },
  }), cachedCandidates, 'reader-origin switch candidates');
  assert.equal(candidates.state.kind, 'candidates');
  await f.host.pick(candidates.state.candidates[0], candidates.scopeId);
  const id = presentation.currentTransaction(f.target);
  assert.ok(id);
  assert.equal(presentation.readerSwitchPresentationOwns(f.target, id), true);
  assert.equal(presentation.readerSwitchPresentationOwns(f.origin, id), false);
  assert.equal(presentation.readerSwitchPresentationOwns(f.target, 'another-switch'), false);
  assert.equal(presentation.claimDetailSwitchFeedback(f.target), undefined);
});

test('Back closes a switch while the committed Core acknowledgement is still in flight', async t => {
  const f = await fixture(t);
  const committed = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  f.intercept(async (cli, method, params, options) => {
    const result = await cli.request(method, params, options);
    if (method === 'source.switch.commit') {
      committed.resolve();
      await release.promise;
    }
    return result;
  });
  const { scope, candidate } = await f.open();
  const switching = f.host.pick(candidate, scope);
  await committed.promise;
  let otherScope = 0;
  try {
    assert.equal(f.host.canClose(scope), true);
    assert.equal(f.host.consumeBack(scope), true);
    assert.equal(f.host.current().visible, false);
    assert.equal(f.host.blocksExit(f.origin), false);
    assert.equal(f.host.consumeBack(scope), false);
    assert.deepEqual(f.effects.map(effect => effect.kind), ['closed']);
    otherScope = (await f.open(f.host, await addUnrelatedBook(f))).scope;
  } finally {
    release.resolve();
    await switching;
  }
  assert.equal(f.host.current().scopeId, otherScope);
  assert.equal(f.host.current().write, undefined);
  assert.equal(f.host.close(otherScope), true);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['closed', 'closed']);
  const [original] = f.calls('source.switch.commit');
  await f.view.afterChange(() => assert.equal(f.host.open(f.context, f.view.lease), true),
    snapshot => !snapshot.visible && snapshot.write?.confirmation === 'confirmed', 'readback of the landed switch');
  assert.deepEqual(f.calls('source.switch.commit'), [original]);
  assert.equal(f.host.currentTransactionId(f.target), original['operationId']);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['closed', 'closed', 'canonicalReady']);
});

test('a missing post-dispatch commit is retried once with the same payload after querying Core', async t => {
  const f = await fixture(t);
  let rejectDelivery = true;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'source.switch.commit' && rejectDelivery) {
      rejectDelivery = false;
      options?.onDispatch?.();
      throw new Error('dispatch outcome lost before Core received it');
    }
    return cli.request(method, params, options);
  });
  const { scope, candidate } = await f.open();
  await f.host.pick(candidate, scope);
  const unknown = f.host.current();
  assert.equal(unknown.write?.confirmation, 'unknown');
  assert.equal(unknown.state.kind, 'failure');
  assert.equal(unknown.state.transactionId, undefined);
  const callsBeforeRefresh = f.requests.length;
  f.host.refresh(scope);
  assert.equal(f.requests.length, callsBeforeRefresh);
  assert.deepEqual(f.host.current(), unknown);
  assert.equal(f.host.close(scope), true);
  assert.equal(f.host.current().visible, false);
  assert.equal(f.host.current().write?.confirmation, 'unknown');
  assert.deepEqual((await f.cli.request('source.switch.pending.list', {})).data['pending'], []);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['closed']);

  const reopened = await f.view.afterChange(() => assert.equal(f.host.open(f.context, f.view.lease), true),
    snapshot => snapshot.visible && snapshot.state.kind === 'failure',
    'original command recovery after close');
  await f.view.afterChange(() => { f.host.retry(reopened.scopeId); f.host.retry(reopened.scopeId); },
    snapshot => !snapshot.visible && snapshot.write?.confirmation === 'confirmed', 'same operation replay');
  const commits = f.calls('source.switch.commit');
  assert.equal(commits.length, 2);
  assert.deepEqual(commits[1], commits[0]);
  const lastCommitIndex = f.requests.findLastIndex(request => request.method === 'source.switch.commit');
  assert.deepEqual(f.requests[lastCommitIndex - 1], { method: 'source.switch.transaction.query',
    params: { operationId: commits[0]['operationId'], expected: commits[0] } });
  assert.equal(f.host.currentTransactionId(f.target), commits[0]['operationId']);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['closed', 'targetReady']);
});

test('a pause for a rejected library restore preserves the original uncertain switch', async t => {
  const f = await fixture(t);
  f.intercept((cli, method, params, options) => {
    if (method === 'source.switch.commit') {
      options?.onDispatch?.();
      return Promise.reject(new Error('dispatch did not reach Core'));
    }
    return cli.request(method, params, options);
  });
  const opening = await f.open();
  await f.host.pick(opening.candidate, opening.scope);
  const [original] = f.calls('source.switch.commit');
  assert.equal(f.host.current().write?.confirmation, 'unknown');
  f.setRestoring(true);
  const queryCount = f.calls('source.switch.transaction.query').length;
  assert.equal(await f.host.resolveTransaction(f.target, () => true), undefined);
  f.host.retry(opening.scope);
  assert.equal(f.calls('source.switch.transaction.query').length, queryCount);
  assert.equal(f.host.current().write?.transactionId, original['operationId']);
  f.setRestoring(false);
  f.intercept((cli, method, params, options) => cli.request(method, params, options));
  await f.view.afterChange(() => f.host.retry(opening.scope),
    snapshot => !snapshot.visible && snapshot.write?.confirmation === 'confirmed', 'retry after rejected restore');
  assert.deepEqual(f.calls('source.switch.commit'), [original, original]);
});

for (const retry of [false, true]) test(`the restoration drain includes switch dispatch and its ACK fact (retry ${retry})`, async t => {
  const f = await fixture(t);
  const accepted = Promise.withResolvers<void>(), releaseAck = Promise.withResolvers<void>();
  let attempts = 0;
  f.intercept(async (cli, method, params, options) => {
    if (method !== 'source.switch.commit') return cli.request(method, params, options);
    if (++attempts === 1 && retry) { options?.onDispatch?.(); throw new Error('initial dispatch did not reach Core'); }
    const result = await cli.request(method, params, options);
    accepted.resolve();
    await releaseAck.promise;
    return result;
  });
  const { candidate, scope } = await f.open();
  if (retry) await f.host.pick(candidate, scope);
  const before = f.trackedLibraryWork.length;
  const delivered = f.view.afterChange(() => {
    if (retry) f.host.retry(scope);
    else void f.host.pick(candidate, scope);
  }, snapshot => !snapshot.visible && snapshot.write?.confirmation === 'confirmed', 'tracked switch readback');
  try {
    await Promise.race([accepted.promise, delivered]);
    assert.equal(f.trackedLibraryWork.length, before + (retry ? 1 : 2));
    const drain = Promise.all(f.trackedLibraryWork).then(() => {
      assert.equal(f.host.current().write?.confirmation, 'confirmed');
      assert.equal(f.host.blocksExit(f.target), true);
      f.setRestoring(true);
      f.setRestoring(false);
    });
    releaseAck.resolve();
    await drain;
    await delivered;
    const commands = f.calls('source.switch.commit');
    assert.equal(commands.length, retry ? 2 : 1);
    assert.deepEqual(commands.at(-1), commands[0]);
    assert.equal(f.host.currentTransactionId(f.target), commands[0]['operationId']);
  } finally { releaseAck.resolve(); }
});

test('pre-dispatch rejection leaves the picker closable and a fresh attempt allocates a new ID', async t => {
  const f = await fixture(t);
  let failBeforeDispatch = true;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'source.switch.commit' && failBeforeDispatch) {
      failBeforeDispatch = false;
      throw new Error('not dispatched');
    }
    return cli.request(method, params, options);
  });
  const first = await f.open();
  await f.host.pick(first.candidate, first.scope);
  assert.equal(f.host.current().write?.confirmation, 'undispatched');
  assert.equal(f.host.close(first.scope), true);
  assert.equal(f.calls('source.switch.transaction.query').filter(params => params['expected'] !== undefined).length, 0);
  const second = await f.open();
  await f.host.pick(second.candidate, second.scope);
  const commits = f.calls('source.switch.commit');
  assert.equal(commits.length, 2);
  assert.notEqual(commits[0]['operationId'], commits[1]['operationId']);
  assert.equal(commits[1]['sequence'], 1);
});

test('a retired qualification cannot publish into the replacement picker scope', async t => {
  const f = await fixture(t);
  const first = await f.open();
  f.bumpSourceRevision();
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let hold = true;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'source.list' && hold) {
      hold = false;
      started.resolve();
      await release.promise;
    }
    return cli.request(method, params, options);
  });
  const oldPick = f.host.pick(first.candidate, first.scope);
  await started.promise;
  f.host.retire();
  const second = await f.open();
  release.resolve();
  await oldPick;
  assert.notEqual(first.scope, second.scope);
  assert.equal(f.host.current().scopeId, second.scope);
  assert.equal(f.host.current().visible, true);
  assert.deepEqual(f.effects, []);
  assert.deepEqual(f.calls('source.switch.commit'), []);
});

async function addUnrelatedBook(f: Awaited<ReturnType<typeof fixture>>) {
  const unrelated = { ...f.context, query: { ...f.context.query, bookId: 'another-book', bookName: 'Another Novel' },
    knownCandidates: [{ ...f.context.knownCandidates[0], bookName: 'Another Novel', bookUrl: 'https://new.example/another' }] };
  await f.cli.request('bookshelf.add', { ...f.origin, bookId: unrelated.query.bookId,
    title: unrelated.query.bookName, author: unrelated.query.author });
  return unrelated;
}

test('a rejected restore cannot keep a switch allocated when Core dispatch was blocked by the hold', { timeout: 8000 }, async t => {
  const f = await fixture(t);
  const unrelated = await addUnrelatedBook(f);
  const beforeDispatch = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  f.intercept(async (cli, method, params, options) => {
    if (method === 'source.switch.commit') {
      beforeDispatch.resolve();
      await release.promise;
      if (options?.canDispatch?.() === false) throw new Error('preparation finished during restore hold');
    }
    return cli.request(method, params, options);
  });
  const first = await f.open();
  const actionable = f.view.afterChange(() => {}, snapshot => snapshot.visible && snapshot.state.kind === 'discoveryError',
    'mounted picker leaves switching during restore');
  const pick = f.host.pick(first.candidate, first.scope);
  await beforeDispatch.promise;
  f.setRestoring(true);
  release.resolve();
  await pick;
  await actionable;
  f.setRestoring(false);
  assert.equal(f.host.consumeBack(first.scope), true);
  assert.equal(f.host.current().visible, false);
  assert.deepEqual((await f.cli.request('source.switch.pending.list', {})).data['pending'], []);
  const second = await f.open(f.host, unrelated);
  await f.host.pick(second.candidate, second.scope);
  const commits = f.calls('source.switch.commit');
  assert.equal(commits.length, 2);
  assert.notEqual(commits[1]['operationId'], commits[0]['operationId']);
  assert.equal(commits[1]['sequence'], 1);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['closed', 'targetReady']);
});

for (const heldRead of ['source.switch.pending.list', 'source.list']) test(`the mounted picker can retry when a rejected restore interrupted ${heldRead}`, { timeout: 8000 }, async t => {
  const f = await fixture(t);
  const pendingRead = Promise.withResolvers<void>(), retriedRead = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let reads = 0;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'book.search') throw new Error('fixture disables external network during discovery retry');
    const result = await cli.request(method, params, options);
    if (method === heldRead) {
      if (++reads === 1) {
        pendingRead.resolve();
        await release.promise;
      } else retriedRead.resolve();
    }
    return result;
  });
  const actionable = f.view.afterChange(() => assert.equal(f.host.open(f.context, f.view.lease), true),
    snapshot => snapshot.visible && snapshot.state.kind === 'discoveryError', 'interrupted opening becomes actionable');
  await pendingRead.promise;
  f.setRestoring(true);
  release.resolve();
  const interrupted = await actionable;
  await new Promise<void>(resolve => setImmediate(resolve));
  f.setRestoring(false);
  assert.equal(f.host.current().visible, true);
  f.bumpSourceRevision();
  const recovered = await f.view.afterChange(() => f.host.retry(interrupted.scopeId),
    snapshot => snapshot.visible && snapshot.state.kind === 'candidates', 'retry after rejected restore');
  await retriedRead.promise;
  assert.equal(recovered.scopeId, interrupted.scopeId);
  assert.ok(reads >= 2);
  assert.deepEqual(f.calls('source.switch.commit'), []);
});

test('unrelated book can take the next Core sequence while the prior book retains an exact recovery query', async t => {
  const f = await fixture(t);
  const unrelated = await addUnrelatedBook(f);
  let dropped = false;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'source.switch.commit' && !dropped) {
      dropped = true;
      options?.onDispatch?.();
      throw new Error('transport dropped before Core received it');
    }
    return cli.request(method, params, options);
  });
  const first = await f.open();
  await f.host.pick(first.candidate, first.scope);
  const original = f.calls('source.switch.commit')[0];
  assert.equal(f.host.current().write?.confirmation, 'unknown');
  assert.equal((await f.cli.request('source.switch.transaction.query',
    { operationId: original['operationId'], expected: original })).data['transaction'], null);
  assert.equal(f.host.consumeBack(first.scope), true);
  const queryCount = f.calls('source.switch.transaction.query').length;
  const second = await f.open(f.host, unrelated);
  assert.equal(f.calls('source.switch.transaction.query').length, queryCount);
  await f.host.pick(second.candidate, second.scope);
  const [, unrelatedCommit] = f.calls('source.switch.commit');
  assert.ok(unrelatedCommit);
  assert.equal(unrelatedCommit['sequence'], original['sequence']);
  const unrelatedTarget = unrelatedCommit['target'] as typeof f.target;
  const unrelatedId = String(unrelatedCommit['operationId']);
  await writeFirstTargetPosition(f.cli, unrelatedTarget, 0, unrelatedId);
  f.host.targetCommitted(unrelatedTarget, unrelatedId);

  const stale = await f.view.afterChange(() => assert.equal(f.host.open(f.context, f.view.lease), true),
    snapshot => snapshot.visible && snapshot.state.kind === 'discoveryError', 'superseded original sequence');
  assert.deepEqual(f.calls('source.switch.transaction.query').at(-1),
    { operationId: original['operationId'], expected: original });
  const fresh = await f.view.afterChange(() => f.host.retry(stale.scopeId),
    snapshot => snapshot.state.kind === 'candidates' && snapshot.state.refreshing === false, 'fresh original book candidates');
  assert.equal(fresh.state.kind, 'candidates');
  await f.host.pick(fresh.state.candidates[0], fresh.scopeId);
  const commits = f.calls('source.switch.commit');
  assert.equal(commits.length, 3);
  assert.notEqual(commits[2]['operationId'], original['operationId']);
  assert.equal(commits[2]['sequence'], 2);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['closed', 'targetReady', 'targetReady']);
});

test('a definitive Core rejection releases the retry while leaving an overlapping legacy transaction intact', async t => {
  const f = await fixture(t);
  let dropped = false;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'source.switch.commit' && !dropped) {
      dropped = true;
      options?.onDispatch?.();
      throw new Error('transport dropped before Core received it');
    }
    return cli.request(method, params, options);
  });
  const opening = await f.open();
  await f.host.pick(opening.candidate, opening.scope);
  const [original] = f.calls('source.switch.commit');
  assert.equal(f.host.current().write?.confirmation, 'unknown');

  const legacy = await f.cli.request('source.switch.commit', {
    from: f.origin, target: { ...f.target, title: f.context.query.bookName, author: f.context.query.author },
    newToc: [{ chapterId: '1', chapterTitle: 'Chapter 1', chapterUrl: 'https://new.example/ch1', order: 0 }],
    currentChapterTitle: 'Chapter 1', currentChapterIndex: 0, updatedAt: 1000,
  });
  const legacyId = legacy.data['transactionId'];
  const failed = await f.view.afterChange(() => f.host.retry(opening.scope),
    snapshot => snapshot.visible && snapshot.state.kind === 'discoveryError', 'definitive Core rejection');
  assert.equal(failed.write, undefined);
  assert.deepEqual(f.calls('source.switch.commit'), [original, original]);
  assert.equal((await f.cli.request('source.switch.transaction.query',
    { operationId: original['operationId'], expected: original })).data['transaction'], null);
  const pending = (await f.cli.request('source.switch.pending.list', {})).data['pending'] as JsonObject[];
  assert.deepEqual(pending.map(record => record['transactionId']), [legacyId]);
  assert.equal(f.host.consumeBack(opening.scope), true);
  await f.cli.request('source.switch.rollback', { transactionId: legacyId });
  const fresh = await f.open();
  await f.host.pick(fresh.candidate, fresh.scope);
  assert.equal(f.calls('source.switch.commit').length, 3);
  assert.notEqual(f.calls('source.switch.commit')[2]['operationId'], original['operationId']);
});

test('a successful commit ACK keeps a finalized Core transaction out of reader undo', async t => {
  const f = await fixture(t);
  f.intercept(async (cli, method, params, options) => {
    const result = await cli.request(method, params, options);
    if (method === 'source.switch.commit') {
      await writeFirstTargetPosition(cli, f.target, 0, result.data['transactionId'] as string);
    }
    return result;
  });
  const first = await f.open();
  await f.host.pick(first.candidate, first.scope);
  const [commit] = f.calls('source.switch.commit');
  assert.deepEqual(f.calls('source.switch.transaction.query').at(-1), { operationId: commit['operationId'], expected: commit });
  assert.equal(f.host.current().write?.confirmation, 'confirmed');
  assert.deepEqual(f.effects.map(effect => effect.kind), ['canonicalReady']);
  assert.equal(f.host.currentTransactionId(f.target), undefined);
  assert.equal(await f.host.resolveTransaction(f.target, () => true), undefined);
});

test('a different book remains closable when Core rejects its switch while the first is pending', async t => {
  const f = await fixture(t);
  const unrelated = await addUnrelatedBook(f);
  const first = await f.open();
  await f.host.pick(first.candidate, first.scope);
  const activeId = f.host.currentTransactionId(f.target);
  assert.ok(activeId);

  const second = await f.open(f.host, unrelated);
  await f.host.pick(second.candidate, second.scope);
  const [initial, blocked] = f.calls('source.switch.commit');
  assert.equal(initial['operationId'], activeId);
  assert.equal(blocked['sequence'], 2);
  assert.equal(f.host.current().write?.confirmation, 'undispatched');
  const state = f.host.current().state;
  assert.equal(state.kind, 'discoveryError');
  assert.match(state.message, /请先返回对应书籍确认或撤销/);
  await f.view.afterChange(() => f.host.retry(second.scope),
    snapshot => snapshot.state.kind === 'discovering' || snapshot.state.kind === 'candidates', 'retry candidate refresh');
  assert.deepEqual(f.calls('source.switch.commit'), [initial, blocked]);
  assert.equal(f.host.close(second.scope), true);
  const pending = (await f.cli.request('source.switch.pending.list', {})).data['pending'] as JsonObject[];
  assert.deepEqual(pending.map(record => record['transactionId']), [activeId]);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['targetReady', 'closed']);

  await writeFirstTargetPosition(f.cli, f.target, 0, activeId);
  const third = await f.open(f.host, unrelated);
  await f.host.pick(third.candidate, third.scope);
  const retry = f.calls('source.switch.commit')[2];
  assert.notEqual(retry['operationId'], blocked['operationId']);
  assert.equal(retry['sequence'], blocked['sequence']);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['targetReady', 'closed', 'targetReady']);
});

test('library activation discards the old allocation and its delayed ACK cannot affect the new library', async t => {
  const f = await fixture(t);
  const replacement = await createSwitchCli(t, 'reader-switch-new-library-');
  const committed = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  f.intercept(async (cli, method, params, options) => {
    const result = await cli.request(method, params, options);
    if (method === 'source.switch.commit') {
      committed.resolve();
      await release.promise;
    }
    return result;
  });
  const first = await f.open();
  const oldPick = f.host.pick(first.candidate, first.scope);
  await committed.promise;
  const original = f.calls('source.switch.commit')[0];
  await f.activate(replacement);
  try {
    assert.equal(f.host.current().visible, false);
    assert.equal(f.host.current().write, undefined);
    assert.equal(f.host.current().pending, undefined);
  } finally {
    release.resolve();
    await oldPick;
  }
  assert.equal(f.host.current().write, undefined);
  assert.deepEqual(f.effects, []);
  assert.equal(f.calls('source.switch.transaction.query').some(params => params['expected'] !== undefined), false);

  const second = await f.open();
  await f.host.pick(second.candidate, second.scope);
  const writes = f.calls('source.switch.commit');
  assert.equal(writes.length, 2);
  assert.equal(writes[1]['sequence'], 1);
  assert.notEqual(writes[1]['operationId'], original['operationId']);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['targetReady']);
});

test('a late pending list from the previous library never exposes its transaction to the reader', async t => {
  const f = await fixture(t);
  const first = await f.open();
  await f.host.pick(first.candidate, first.scope);
  const id = f.host.currentTransactionId(f.target);
  assert.ok(id);
  const reader = new SourceSwitchHost(f.runtime as never);
  t.after(() => reader.retire());
  const read = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  f.intercept(async (cli, method, params, options) => {
    const result = await cli.request(method, params, options);
    if (method === 'source.switch.pending.list') {
      const rows = result.data['pending'] as JsonObject[];
      assert.deepEqual(rows.map(row => row['transactionId']), [id]);
      read.resolve();
      await release.promise;
    }
    return result;
  });
  const obsolete = reader.resolveTransaction(f.target, () => true);
  await read.promise;
  try {
    const replacement = await createSwitchCli(t, 'reader-switch-pending-new-library-');
    await f.activate(replacement, false);
    assert.equal(f.host.currentTransactionId(f.target), undefined);
  } finally {
    release.resolve();
  }
  assert.equal(await obsolete, undefined);
  assert.equal(reader.current().pending, undefined);
  flushRegisteredLibraryCaches(undefined, f.runtime);
  f.intercept((cli, method, params, options) => cli.request(method, params, options));
  assert.equal(await f.host.resolveTransaction(f.target, () => true), undefined);
});

test('a queued pending query is refused at dispatch when the library rotates before cache reset', async t => {
  const f = await fixture(t);
  const reachedDispatch = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let sent = 0;
  f.intercept(async (cli, method, params, options) => {
    if (method !== 'source.switch.pending.list') return cli.request(method, params, options);
    reachedDispatch.resolve();
    await release.promise;
    if (options?.canDispatch?.() === false) throw new Error('pending query retired before Core');
    sent += 1;
    return f.cli.request(method, params, options);
  });
  const cancelled = assert.rejects(f.host.resolveTransaction(f.target, () => true), /pending query retired before Core/);
  await reachedDispatch.promise;
  try {
    await f.activate(await createSwitchCli(t, 'reader-switch-dispatch-new-library-'), false);
  } finally {
    release.resolve();
  }
  await cancelled;
  assert.equal(sent, 0);
  assert.equal(f.host.current().pending, undefined);
});

test('cold owner ignores a valid legacy command absent from Core and a new selection uses a new ID', async t => {
  const f = await fixture(t);
  f.intercept((cli, method, params, options) => {
    if (method === 'source.switch.commit') {
      options?.onDispatch?.();
      return Promise.reject(new Error('the first command did not reach Core'));
    }
    return cli.request(method, params, options);
  });
  const first = await f.open();
  await f.host.pick(first.candidate, first.scope);
  const [original] = f.calls('source.switch.commit');
  assert.equal(f.host.current().write?.confirmation, 'unknown');
  assert.deepEqual((await f.cli.request('source.switch.recover', {})).data['recovered'], []);
  const identity = await f.cli.readLibraryBackupIdentity();
  assert.ok(identity?.libraryId && identity.writerInstanceId);
  const filesDir = f.runtime.getUIAbilityContext().filesDir;
  await writeFile(join(filesDir, 'reader-source-switch-intent-v1.json'), JSON.stringify({
    version: 1, phase: 'pending', ...identity,
    operationId: original['operationId'], sequence: original['sequence'], params: original,
  }));
  f.host.retire();
  f.intercept((cli, method, params, options) => cli.request(method, params, options));
  const cold = new SourceSwitchHost(f.runtime as never);
  t.after(() => cold.retire());
  const queriesBeforeOpen = f.calls('source.switch.transaction.query').length;
  const opened = await f.open(cold);
  assert.deepEqual(f.calls('source.switch.commit'), [original]);
  assert.equal(f.calls('source.switch.transaction.query').length, queriesBeforeOpen);
  assert.equal(await cold.resolveTransaction(f.target, () => true), undefined);

  await cold.pick(opened.candidate, opened.scope);
  const commits = f.calls('source.switch.commit');
  assert.equal(commits.length, 2);
  assert.notEqual(commits[1]['operationId'], original['operationId']);
  assert.equal(commits[1]['sequence'], original['sequence']);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['targetReady']);
});

test('a cold owner lists a landed Core journal and recovers a lost rollback ACK by transaction ID', async t => {
  const f = await fixture(t);
  const { scope, candidate } = await f.open();
  await f.host.pick(candidate, scope);
  const operationId = f.calls('source.switch.commit')[0]['operationId'] as string;

  const cold = new SourceSwitchHost(f.runtime as never);
  t.after(() => cold.retire());
  assert.equal(await cold.resolveTransaction(f.target, () => true), operationId);
  assert.equal(f.calls('source.switch.pending.list').length >= 2, true);
  const targetContext = { ...f.context, query: { ...f.context.query, ...f.target }, knownCandidates: [] };
  assert.equal(cold.bindReader(targetContext, f.view.lease), true);
  f.intercept(async (cli, method, params, options) => {
    const result = await cli.request(method, params, options);
    if (method === 'source.switch.rollback') throw new Error('transport lost the rollback response');
    return result;
  });
  await cold.rollbackReaderTarget(f.target, operationId, cold.current().scopeId);
  assert.deepEqual(f.calls('source.switch.rollback'), [{ transactionId: operationId }]);
  assert.deepEqual(f.calls('source.switch.transaction.query').at(-1), { operationId });
  assert.equal(cold.current().write?.confirmation, 'confirmed');
  assert.deepEqual(f.effects.map(effect => effect.kind), ['targetReady', 'rollbackReady']);
  assert.deepEqual((await f.cli.request('source.switch.pending.list', {})).data['pending'], []);
  const receipt = await f.cli.request('source.switch.transaction.query', { operationId });
  assert.equal((receipt.data['transaction'] as JsonObject)['phase'], 'rolledBack');
});

test('Core startup recovery rolls back a landed switch with no Host command and preserves the original shelf', async t => {
  const f = await fixture(t);
  const { scope, candidate } = await f.open();
  await f.host.pick(candidate, scope);
  const id = f.calls('source.switch.commit')[0]['operationId'];
  const pending = (await f.cli.request('source.switch.pending.list', {})).data['pending'] as JsonObject[];
  assert.deepEqual(pending.map(record => record['transactionId']), [id]);

  const dataDirectory = f.cli.getUIAbilityContext().filesDir;
  await f.cli.close();
  const reopened = await createRealCoreCliRuntime({ dataDirectory });
  t.after(() => reopened.close());
  const recovered = (await reopened.request('source.switch.recover', {})).data['recovered'] as JsonObject[];
  assert.deepEqual(recovered.map(record => record['transactionId']), [id]);
  assert.deepEqual((await reopened.request('source.switch.recover', {})).data['recovered'], []);
  const cold = new SourceSwitchHost({ ...reopened, __current: true, currentLibraryActivationChecker: () => () => true,
    isLibraryReplacementInProgress: () => false } as never);
  t.after(() => cold.retire());
  assert.equal(await cold.resolveTransaction(f.target, () => true), undefined);
  const receipt = await reopened.request('source.switch.transaction.query', { operationId: id });
  const transaction = receipt.data['transaction'] as JsonObject;
  assert.equal(transaction['phase'], 'rolledBack');
  const restored = transaction['restoredBook'] as JsonObject;
  assert.deepEqual({ sourceId: restored['sourceId'], bookId: restored['bookId'] }, f.origin);
});

test('Back releases the target reader while the exact Core rollback remains retryable', async t => {
  const f = await fixture(t);
  const { scope, candidate } = await f.open();
  await f.host.pick(candidate, scope);
  const id = f.calls('source.switch.commit')[0]['operationId'] as string;
  assert.deepEqual(f.calls('source.switch.transaction.query').at(-1),
    { operationId: id, expected: f.calls('source.switch.commit')[0] });
  const targetContext = { ...f.context, query: { ...f.context.query, ...f.target }, knownCandidates: [] };
  assert.equal(f.host.bindReader(targetContext, f.view.lease), true);
  let attempts = 0;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'source.switch.rollback') {
      if (++attempts === 1) { options?.onDispatch?.(); throw new Error('rollback dispatch did not reach Core'); }
      if (attempts === 2) throw new Error('retry rejected before dispatch');
    }
    return cli.request(method, params, options);
  });
  const targetScope = f.host.current().scopeId;
  await f.host.rollbackReaderTarget(f.target, id, targetScope);
  assert.equal(f.host.current().rollbackInFlight, false);
  assert.equal(f.host.current().write?.confirmation, 'unknown');
  assert.equal(f.host.currentTransactionId(f.target), id);
  const initialGeneration = f.host.current().write?.generation;
  await f.view.afterChange(() => f.host.retry(targetScope), snapshot => !snapshot.rollbackInFlight &&
    snapshot.state.kind === 'failure' && snapshot.write?.generation !== initialGeneration,
  'undispatched rollback retry');
  assert.equal(attempts, 2);
  assert.equal(f.host.current().write?.confirmation, 'unknown');
  assert.equal(f.host.current().write?.transactionId, id);
  assert.equal(f.host.blocksExit(f.target), true);
  const pendingBeforeBack = (await f.cli.request('source.switch.pending.list', {})).data['pending'];
  assert.equal(f.host.consumeBack(targetScope), true);
  assert.equal(f.host.current().visible, false);
  assert.equal(f.host.blocksExit(f.target), false);
  assert.equal(f.host.currentTransactionId(f.target), id);
  assert.deepEqual((await f.cli.request('source.switch.pending.list', {})).data['pending'], pendingBeforeBack);
  const retained = (await f.cli.request('source.switch.transaction.query', { operationId: id })).data['transaction'] as JsonObject;
  assert.equal(retained['phase'], 'pending');
  const presentation = new SourceSwitchPresentation();
  const scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: true, book: f.target };
  assert.equal(presentation.acquire(scene), f.host);
  const lease = presentation.lease(f.host, () => scene, effect => f.view.lease.effect(effect));
  const actions = readerSourceSwitchActions(() => presentation, () => assert.fail('unexpected manga action'),
    () => false, () => ({ entry: () => ({ book: scene.book }) }) as never);
  const reopened = await f.view.afterChange(() => presentation.open(f.host, targetContext, {
    ...lease, changed(snapshot) { lease.changed(snapshot); f.view.lease.changed(snapshot); },
  }),
    snapshot => snapshot.visible && snapshot.state.kind === 'failure',
    'rollback recovery after Back');
  assert.equal(reopened.state.kind, 'failure');
  assert.equal(reopened.state.transactionId, id);
  assert.equal(presentation.actions().errorEnabled, true);
  await f.view.afterChange(() => assert.equal(dispatchSourceSwitchAction(presentation.actions().error, reopened.scopeId, {
    onStop: actions.stop, onRefresh: actions.refresh, onRetry: actions.retry,
  }), true),
    snapshot => !snapshot.visible && snapshot.write?.confirmation === 'confirmed', 'rollback replay');
  assert.deepEqual(f.calls('source.switch.rollback'), [{ transactionId: id }, { transactionId: id }, { transactionId: id }]);
  const lastRollbackIndex = f.requests.findLastIndex(request => request.method === 'source.switch.rollback');
  assert.deepEqual(f.requests[lastRollbackIndex - 1], { method: 'source.switch.transaction.query', params: { operationId: id } });
  assert.deepEqual(f.effects.map(effect => effect.kind), ['targetReady', 'closed', 'rollbackReady']);
  assert.equal(f.host.currentTransactionId(f.target), undefined);
});

async function commitLegacySwitch(f: Awaited<ReturnType<typeof fixture>>): Promise<string> {
  const receipt = await f.cli.request('source.switch.commit', {
    from: f.origin, target: { ...f.target, title: f.context.query.bookName, author: f.context.query.author },
    newToc: [{ chapterId: '1', chapterTitle: 'Chapter 1', chapterUrl: 'https://new.example/ch1', order: 0 }],
    currentChapterTitle: 'Chapter 1', currentChapterIndex: 0, updatedAt: 1000,
  });
  const id = receipt.data['transactionId'];
  assert.equal(typeof id, 'string');
  assert.equal((await f.cli.request('source.switch.transaction.query', { operationId: id })).data['transaction'], null);
  assert.equal(await f.host.resolveTransaction(f.target, () => true), id);
  return id as string;
}

test('an older pending switch without a caller receipt offers rollback and Back without an inert retry', async t => {
  const f = await fixture(t);
  const transactionId = await commitLegacySwitch(f);
  const presentation = new SourceSwitchPresentation();
  const scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: false, book: f.origin };
  assert.equal(presentation.acquire(scene), f.host);
  const lease = presentation.lease(f.host, () => scene, effect => f.view.lease.effect(effect));
  const actions = readerSourceSwitchActions(() => presentation, () => assert.fail('unexpected manga action'),
    () => false, () => ({ entry: () => ({ book: scene.book }) }) as never);
  const openOriginalPicker = () => f.view.afterChange(() => presentation.open(f.host, f.context, {
    ...lease, changed(snapshot) { lease.changed(snapshot); f.view.lease.changed(snapshot); },
  }), snapshot => snapshot.visible && snapshot.state.kind === 'failure', 'original detail sees the older pending switch');

  const opened = await openOriginalPicker();
  assert.equal(opened.state.kind, 'failure');
  assert.equal(opened.state.transactionId, transactionId);
  assert.deepEqual(f.calls('source.switch.transaction.query').at(-1), { operationId: transactionId });
  const decision = presentation.actions();
  assert.equal(decision.headerEnabled, false);
  assert.equal(decision.errorEnabled, false, 'there is no commit to retry or receipt to reconcile');
  assert.equal(decision.errorLabel, '');
  assert.equal(dispatchSourceSwitchAction(decision.error, opened.scopeId, {
    onStop: actions.stop, onRefresh: actions.refresh, onRetry: actions.retry,
  }), false);

  actions.back();
  assert.equal(presentation.visible, false);
  assert.deepEqual(f.calls('source.switch.rollback'), []);
  const reopened = await openOriginalPicker();
  const result = await f.view.afterEffect(() => actions.rollback(reopened.scopeId),
    effect => effect.kind === 'rollbackReady', 'original switch rolls back');
  assert.equal(result.kind, 'rollbackReady');
  assert.equal(result.book.bookId, f.origin.bookId);
  assert.equal(presentation.visible, false);
  assert.deepEqual(f.calls('source.switch.rollback'), [{ transactionId }]);
  assert.deepEqual(f.calls('source.switch.commit'), []);
  assert.deepEqual((await f.cli.request('source.switch.pending.list', {})).data['pending'], []);
  assert.ok((await f.cli.request('bookshelf.get', f.origin)).data['book']);
  assert.equal((await f.cli.request('bookshelf.get', f.target)).data['book'], null);
});

test('a legacy pending target can reject a different book switch without trapping that picker', async t => {
  const f = await fixture(t);
  const id = await commitLegacySwitch(f);
  const unrelated = await addUnrelatedBook(f);
  const opening = await f.open(f.host, { ...unrelated, knownCandidates: [
    { ...f.context.knownCandidates[0], bookName: unrelated.query.bookName },
  ] });
  let conflict: unknown;
  f.intercept(async (cli, method, params, options) => {
    try { return await cli.request(method, params, options); }
    catch (error) { if (method === 'source.switch.commit') conflict = error; throw error; }
  });
  await f.host.pick(opening.candidate, opening.scope);
  assert.equal((conflict as { event?: { error?: { details?: JsonObject } } })?.event?.error?.details?.['reason'], 'legacy_pending_busy');
  assert.equal(f.host.current().write?.confirmation, 'undispatched');
  assert.equal(f.host.consumeBack(opening.scope), true);
  assert.equal(f.host.current().visible, false);
  assert.equal(await f.host.resolveTransaction(f.target, () => true), id);
});

test('a legacy rollback ACK that outlives the page is recovered when the same reader reopens', async t => {
  const f = await fixture(t);
  const id = await commitLegacySwitch(f);
  const targetContext = { ...f.context, query: { ...f.context.query, ...f.target }, knownCandidates: [] };
  assert.equal(f.host.bindReader(targetContext, f.view.lease), true);
  const committed = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  f.intercept(async (cli, method, params, options) => {
    const result = await cli.request(method, params, options);
    if (method === 'source.switch.rollback') {
      assert.equal(result.data['phase'], 'rolledBack');
      committed.resolve();
      await release.promise;
    }
    return result;
  });
  const rollingBack = f.host.rollbackReaderTarget(f.target, id, f.host.current().scopeId);
  await committed.promise;
  assert.equal(f.trackedLibraryWork.length, 1);
  f.host.retire();
  release.resolve();
  await rollingBack;
  assert.deepEqual(f.effects, []);
  assert.equal(f.host.current().write?.confirmation, 'confirmed');
  assert.equal(f.host.currentTransactionId(f.target), undefined);

  const unrelated = await f.open(f.host, await addUnrelatedBook(f));
  assert.equal(f.host.close(unrelated.scope), true);
  await f.view.afterChange(() => assert.equal(f.host.open(targetContext, f.view.lease), true),
    snapshot => !snapshot.visible && snapshot.write?.action === 'rollback', 'retired rollback recovery');
  assert.deepEqual(f.calls('source.switch.transaction.query'), []);
  assert.deepEqual(f.calls('source.switch.rollback'), [{ transactionId: id }]);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['closed', 'rollbackReady']);
});

test('a retired next-choice picker retains the confirmed rollback and drops its old undo ID', async t => {
  const f = await fixture(t);
  const id = await commitLegacySwitch(f);
  const nextSource = 'next-source';
  await importDownloadSource(f.cli, nextSource);
  const registry = await f.cli.request('source.list', {});
  const rule = (registry.data['sources'] as JsonObject[]).find(source => source['sourceId'] === nextSource);
  assert.equal(typeof rule?.['sourceVersion'], 'string');
  const context = { ...f.context, query: { ...f.context.query, ...f.target },
    knownCandidates: [{ ...f.context.knownCandidates[0], sourceId: nextSource, bookUrl: 'https://new.example/third',
      sourceVersion: rule?.['sourceVersion'] as string }] };
  const opening = await f.open(f.host, context);
  const committed = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  f.intercept(async (cli, method, params, options) => {
    const result = await cli.request(method, params, options);
    if (method === 'source.switch.rollback') {
      assert.equal(result.data['phase'], 'rolledBack');
      committed.resolve();
      await release.promise;
    }
    return result;
  });
  const picking = f.host.pick(opening.candidate, opening.scope);
  await committed.promise;
  f.host.retire();
  release.resolve();
  await picking;
  assert.equal(f.host.currentTransactionId(f.target), undefined);
  assert.deepEqual(f.effects, []);

  await f.view.afterChange(() => assert.equal(f.host.open(context, f.view.lease), true),
    snapshot => !snapshot.visible && snapshot.write?.action === 'rollback', 'retired next-choice rollback recovery');
  assert.deepEqual(f.calls('source.switch.rollback'), [{ transactionId: id }]);
  assert.deepEqual(f.calls('source.switch.commit'), []);
  assert.deepEqual(f.effects.map(effect => effect.kind), ['rollbackReady']);
});

for (const retire of [true, false]) test(`the undo ID is cleared before canonical readback of a finalized switch (retire ${retire})`, async t => {
  const f = await fixture(t);
  const id = await commitLegacySwitch(f);
  const unrelated = await addUnrelatedBook(f);
  const targetContext = { ...unrelated, query: { ...f.context.query, ...f.target },
    knownCandidates: [{ ...unrelated.knownCandidates[0], bookName: f.context.query.bookName, sourceId: f.origin.sourceId }] };
  await importDownloadSource(f.cli, f.origin.sourceId);
  const registry = await f.cli.request('source.list', {});
  const origin = (registry.data['sources'] as JsonObject[]).find(row => row['sourceId'] === f.origin.sourceId);
  targetContext.knownCandidates[0].sourceVersion = origin?.['sourceVersion'] as string;
  const opening = await f.open(f.host, targetContext);
  const rejected = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const secondReadStarted = Promise.withResolvers<void>(), releaseSecondRead = Promise.withResolvers<void>();
  let targetShelfReads = 0;
  let allowCanonicalRead = false;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'bookshelf.get' && params['bookId'] === f.target.bookId) {
      targetShelfReads += 1;
      if (!allowCanonicalRead) throw new Error('canonical shelf read temporarily unavailable');
      if (targetShelfReads === 2) {
        secondReadStarted.resolve();
        await releaseSecondRead.promise;
        if (options?.shouldCancel?.() === true) throw new Error('canonical shelf read retired');
      }
    }
    if (method !== 'source.switch.rollback') return cli.request(method, params, options);
    await writeFirstTargetPosition(cli, f.target, 0, id);
    try { return await cli.request(method, params, options); }
    catch (error) {
      rejected.resolve();
      await release.promise;
      throw error;
    }
  });
  const picking = f.host.pick(opening.candidate, opening.scope);
  await rejected.promise;
  if (retire) f.host.retire();
  release.resolve();
  await picking;
  assert.deepEqual(f.calls('source.switch.rollback'), [{ transactionId: id }]);
  assert.equal(f.host.currentTransactionId(f.target), undefined);
  assert.equal(await f.host.resolveTransaction(f.target, () => true), undefined);
  assert.equal(f.host.current().write?.confirmation, 'undispatched');
  assert.equal(f.host.blocksExit(f.target), false);
  if (!retire) {
    assert.equal(targetShelfReads, 1);
    assert.equal(f.host.current().state.kind, 'discoveryError');
    assert.equal(f.host.close(opening.scope), true);
    const reopened = await f.view.afterChange(() => assert.equal(f.host.open(targetContext, f.view.lease), true),
      snapshot => snapshot.visible && snapshot.state.kind === 'discoveryError', 'finalized readback reopened');
    assert.notEqual(reopened.scopeId, opening.scope);
    assert.equal(targetShelfReads, 1);
    assert.equal(f.host.current().write?.confirmation, 'undispatched');

    assert.equal(f.host.close(reopened.scopeId), true);
    const other = await f.open(f.host, unrelated);
    f.host.stop(other.scope);
    assert.equal(f.host.close(other.scope), true);

    const recovered = await f.view.afterChange(() => assert.equal(f.host.open(targetContext, f.view.lease), true),
      snapshot => snapshot.visible && snapshot.state.kind === 'discoveryError', 'finalized readback after cross-book stop');
    assert.notEqual(recovered.scopeId, other.scope);
    assert.equal(targetShelfReads, 1);

    allowCanonicalRead = true;
    const discovery = f.view.afterChange(() => {},
      snapshot => snapshot.state.kind === 'discovering' || snapshot.state.kind === 'candidates',
      'finalized readback resumed discovery');
    const restoredPromise = f.view.afterEffect(() => {
      f.host.retry(recovered.scopeId);
      f.host.retry(recovered.scopeId);
    },
      effect => effect.kind === 'restoredForNextChoice', 'finalized canonical readback retry');
    await secondReadStarted.promise;
    assert.equal(targetShelfReads, 2);
    assert.equal(f.host.current().state.kind, 'discoveryError');
    f.host.retry(recovered.scopeId);
    assert.equal(targetShelfReads, 2);
    releaseSecondRead.resolve();
    const restored = await restoredPromise;
    await discovery;
    assert.equal(targetShelfReads, 2);
    assert.equal(restored.kind, 'restoredForNextChoice');
    if (restored.kind === 'restoredForNextChoice') {
      assert.deepEqual({ sourceId: restored.book.sourceId, bookId: restored.book.bookId }, f.target);
    }
    assert.equal(f.effects.filter(effect => effect.kind === 'restoredForNextChoice').length, 1);
    assert.deepEqual(f.calls('source.switch.rollback'), [{ transactionId: id }]);
    assert.deepEqual(f.calls('source.switch.commit'), []);
    assert.equal(f.host.current().write, undefined);
    assert.equal(f.host.currentTransactionId(f.target), undefined);
    assert.equal(await f.host.resolveTransaction(f.target, () => true), undefined);
    assert.equal(f.host.blocksExit(f.target), false);
  }
});

test('retiring a finalized-readback retry releases the picker for reopening', async t => {
  const f = await fixture(t);
  const id = await commitLegacySwitch(f);
  const unrelated = await addUnrelatedBook(f);
  const targetContext = { ...unrelated, query: { ...f.context.query, ...f.target },
    knownCandidates: [{ ...unrelated.knownCandidates[0], bookName: f.context.query.bookName, sourceId: f.origin.sourceId }] };
  await importDownloadSource(f.cli, f.origin.sourceId);
  const registry = await f.cli.request('source.list', {});
  const origin = (registry.data['sources'] as JsonObject[]).find(row => row['sourceId'] === f.origin.sourceId);
  targetContext.knownCandidates[0].sourceVersion = origin?.['sourceVersion'] as string;
  const opening = await f.open(f.host, targetContext);
  const rejected = Promise.withResolvers<void>(), releaseRejection = Promise.withResolvers<void>();
  const secondReadStarted = Promise.withResolvers<void>(), releaseSecondRead = Promise.withResolvers<void>();
  let targetShelfReads = 0;
  let allowCanonicalRead = false;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'bookshelf.get' && params['bookId'] === f.target.bookId) {
      targetShelfReads += 1;
      if (!allowCanonicalRead) throw new Error('canonical shelf read temporarily unavailable');
      if (targetShelfReads === 2) {
        secondReadStarted.resolve();
        await releaseSecondRead.promise;
      }
    }
    if (method !== 'source.switch.rollback') return cli.request(method, params, options);
    await writeFirstTargetPosition(cli, f.target, 0, id);
    try { return await cli.request(method, params, options); }
    catch (error) {
      rejected.resolve();
      await releaseRejection.promise;
      throw error;
    }
  });
  const picking = f.host.pick(opening.candidate, opening.scope);
  await rejected.promise;
  releaseRejection.resolve();
  await picking;
  assert.equal(f.host.current().state.kind, 'discoveryError');
  assert.equal(f.host.close(opening.scope), true);
  const reopened = await f.view.afterChange(() => assert.equal(f.host.open(targetContext, f.view.lease), true),
    snapshot => snapshot.visible && snapshot.state.kind === 'discoveryError', 'finalized readback reopened before retry');

  allowCanonicalRead = true;
  f.host.retry(reopened.scopeId);
  await secondReadStarted.promise;
  assert.equal(f.host.current().rollbackInFlight, true);
  f.host.retire();
  releaseSecondRead.resolve();
  const cleanupDeadline = Date.now() + 1000;
  while (f.host.current().rollbackInFlight && Date.now() < cleanupDeadline) {
    await new Promise<void>(resolve => setTimeout(resolve, 5));
  }
  assert.equal(f.host.current().rollbackInFlight, false);

  const recovered = await f.view.afterChange(() => assert.equal(f.host.open(targetContext, f.view.lease), true),
    snapshot => snapshot.visible && snapshot.state.kind === 'discoveryError', 'finalized readback reopened after retirement');
  const discovery = f.view.afterChange(() => {},
    snapshot => snapshot.state.kind === 'discovering' || snapshot.state.kind === 'candidates',
    'finalized readback resumed after retirement');
  const restored = f.view.afterEffect(() => f.host.retry(recovered.scopeId),
    effect => effect.kind === 'restoredForNextChoice', 'finalized readback recovered after retirement');
  await Promise.all([discovery, restored]);
  assert.equal(targetShelfReads, 3);
  assert.equal(f.effects.filter(effect => effect.kind === 'restoredForNextChoice').length, 1);
  assert.deepEqual(f.calls('source.switch.rollback'), [{ transactionId: id }]);
  assert.equal(f.host.current().write, undefined);
  assert.equal(f.host.current().rollbackInFlight, false);
});

test('the exact Core rejection of a finalized legacy rollback leaves the picker closable', async t => {
  const f = await fixture(t);
  const id = await commitLegacySwitch(f);
  const targetContext = { ...f.context, query: { ...f.context.query, ...f.target }, knownCandidates: [] };
  assert.equal(f.host.bindReader(targetContext, f.view.lease), true);
  await writeFirstTargetPosition(f.cli, f.target, 0, id);

  await f.host.rollbackReaderTarget(f.target, id, f.host.current().scopeId);
  assert.deepEqual(f.calls('source.switch.rollback'), [{ transactionId: id }]);
  assert.deepEqual(f.calls('source.switch.transaction.query'), []);
  assert.equal(f.host.current().write?.confirmation, 'undispatched');
  assert.equal(f.host.currentTransactionId(f.target), undefined);
  assert.equal(f.host.blocksExit(f.target), false);
  const book = (await f.cli.request('bookshelf.get', f.target)).data['book'] as JsonObject;
  assert.deepEqual({ sourceId: book['sourceId'], bookId: book['bookId'] }, f.target);
  assert.deepEqual(f.effects, []);
});

test('retiring the canonical readback keeps the exact confirmed switch available on reopening', async t => {
  const f = await fixture(t);
  const readback = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let held = false;
  f.intercept(async (cli, method, params, options) => {
    const result = await cli.request(method, params, options);
    if (method === 'source.switch.commit') {
      await writeFirstTargetPosition(cli, f.target, 0, result.data['transactionId'] as string);
      throw new Error('commit response lost after finalization');
    }
    if (method === 'bookshelf.get' && params['bookId'] === f.target.bookId && !held) {
      held = true;
      readback.resolve();
      await release.promise;
    }
    return result;
  });
  const opening = await f.open();
  const switching = f.host.pick(opening.candidate, opening.scope);
  await readback.promise;
  assert.equal(f.host.current().write?.confirmation, 'confirmed');
  f.host.retire();
  release.resolve();
  await switching;
  assert.deepEqual(f.effects, []);

  const unrelated = await f.open(f.host, await addUnrelatedBook(f));
  assert.equal(f.host.close(unrelated.scope), true);
  await f.view.afterChange(() => assert.equal(f.host.open(f.context, f.view.lease), true),
    snapshot => !snapshot.visible && snapshot.write?.confirmation === 'confirmed', 'canonical readback after reopening');
  const [commit] = f.calls('source.switch.commit');
  assert.equal(f.calls('source.switch.commit').length, 1);
  assert.deepEqual(f.calls('source.switch.transaction.query').at(-1), { operationId: commit['operationId'], expected: commit });
  assert.deepEqual(f.effects.map(effect => effect.kind), ['closed', 'canonicalReady']);
});

for (const lostAck of [false, true]) {
  test(`a finalized switch with no current shelf target stays closable (lost ACK ${lostAck})`, async t => {
    const f = await fixture(t);
    f.intercept(async (cli, method, params, options) => {
      const result = await cli.request(method, params, options);
      if (method === 'source.switch.commit') {
        const id = result.data['transactionId'] as string;
        await writeFirstTargetPosition(cli, f.target, 0, id);
        assert.equal((await cli.request('bookshelf.remove', f.target)).data['removed'], true);
        if (lostAck) throw new Error('commit response lost after finalization and removal');
      }
      return result;
    });
    const { scope, candidate } = await f.open();
    await f.host.pick(candidate, scope);
    const snapshot = f.host.current();
    assert.equal(snapshot.state.kind, 'discoveryError');
    assert.equal(snapshot.write?.confirmation, 'confirmed');
    assert.equal(snapshot.write?.readbackFailed, false);
    assert.equal(snapshot.pending, undefined);
    assert.equal(f.host.close(scope), true);
    assert.deepEqual(f.effects.map(effect => effect.kind), ['closed']);
    const queryCount = f.calls('source.switch.transaction.query').length;
    const reopened = await f.open();
    assert.notEqual(reopened.scope, scope);
    assert.equal(f.calls('source.switch.transaction.query').length, queryCount);
  });
}

for (const entry of ['header', 'error'] as const) {
  test(`08 finalized readback failure recovers once through production ${entry} action dispatch`, async t => {
    const f = await fixture(t);
    const id = await commitLegacySwitch(f);
    const unrelated = await addUnrelatedBook(f);
    const targetContext = { ...unrelated, query: { ...f.context.query, ...f.target },
      knownCandidates: [{ ...unrelated.knownCandidates[0], bookName: f.context.query.bookName, sourceId: f.origin.sourceId }] };
    await importDownloadSource(f.cli, f.origin.sourceId);
    const registry = await f.cli.request('source.list', {});
    const origin = (registry.data['sources'] as JsonObject[]).find(row => row['sourceId'] === f.origin.sourceId);
    targetContext.knownCandidates[0].sourceVersion = origin?.['sourceVersion'] as string;
    const presentation = new SourceSwitchPresentation();
    let scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: false, book: f.target };
    assert.equal(presentation.acquire(scene), f.host);
    const lease = presentation.lease(f.host, () => scene, effect => f.view.lease.effect(effect));
    const actions = readerSourceSwitchActions(() => presentation, () => assert.fail('unexpected manga action'),
      () => false, () => ({ entry: () => ({ book: scene.book }) }) as never);
    const callbacks = {
      onStop: (scopeId: number) => actions.stop(scopeId),
      onRefresh: (scopeId: number) => actions.refresh(scopeId),
      onRetry: (scopeId: number) => actions.retry(scopeId),
    };
    const openOnPresentation = (ctx: SourceSwitchContext, matches: (snapshot: SourceSwitchSnapshot) => boolean, label: string) =>
      f.view.afterChange(() => presentation.open(f.host, ctx, {
        ...lease, changed(s) { lease.changed(s); f.view.lease.changed(s); },
      }), matches, label);
    const opening = await openOnPresentation(targetContext, cachedCandidates, 'finalized picker candidates');
    assert.equal(opening.state.kind, 'candidates');
    let targetShelfReads = 0;
    let mode: 'fail' | 'hold' | 'pass' = 'fail';
    const rejected = Promise.withResolvers<void>(), releaseRejection = Promise.withResolvers<void>();
    const holdStarted = Promise.withResolvers<void>(), releaseHold = Promise.withResolvers<void>();
    f.intercept(async (cli, method, params, options) => {
      if (method === 'bookshelf.get' && params['bookId'] === f.target.bookId) {
        targetShelfReads += 1;
        if (mode === 'fail') throw new Error('canonical shelf read temporarily unavailable');
        if (mode === 'hold') {
          holdStarted.resolve();
          await releaseHold.promise;
        }
      }
      if (method !== 'source.switch.rollback') return cli.request(method, params, options);
      await writeFirstTargetPosition(cli, f.target, 0, id);
      try { return await cli.request(method, params, options); }
      catch (error) {
        rejected.resolve();
        await releaseRejection.promise;
        throw error;
      }
    });
    const picking = f.host.pick(opening.state.candidates[0], opening.scopeId);
    await rejected.promise;
    releaseRejection.resolve();
    await picking;
    assert.equal(targetShelfReads, 1);
    assert.equal(presentation.visible, true);
    assert.equal(presentation.state.kind, 'discoveryError');
    assert.equal(f.host.current().write?.readbackFailed, true);
    assert.equal(f.host.current().write?.action, 'rollback');
    assert.equal(presentation.actions().header, 'retry');
    assert.equal(presentation.actions().headerLabel, '重试');
    assert.equal(presentation.actions().headerEnabled, true);
    assert.equal(presentation.actions().error, 'retry');
    assert.equal(presentation.actions().errorEnabled, true);

    // Discriminative stale-scope check: while readback is STILL pending recovery,
    // an identity change prevents the old scope from issuing any shelf read or refresh.
    const staleScope = presentation.scopeId;
    scene = { ...scene, book: f.origin };
    assert.equal(dispatchSourceSwitchAction(presentation.actions()[entry], staleScope, callbacks), true);
    actions.refresh(staleScope);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(targetShelfReads, 1);
    assert.equal(f.host.current().write?.readbackFailed, true);
    scene = { ...scene, book: f.target };

    const commitsBefore = f.calls('source.switch.commit').length;
    const rollbacksBefore = f.calls('source.switch.rollback').length;
    // Retry while shelf read still fails keeps the picker recoverable.
    await f.view.afterChange(
      () => assert.equal(dispatchSourceSwitchAction(presentation.actions()[entry], presentation.scopeId, callbacks), true),
      snapshot => !snapshot.rollbackInFlight && snapshot.state.kind === 'discoveryError',
      'repeated finalized readback failure',
    );
    assert.equal(targetShelfReads, 2);
    assert.equal(presentation.actions().header, 'retry');
    assert.equal(presentation.actions().error, 'retry');
    assert.equal(presentation.actions().headerEnabled, true);
    assert.equal(presentation.actions().errorEnabled, true);

    // Double-tapping during an in-flight readback issues only one extra read and disables duplicate UI actions.
    mode = 'hold';
    const discovery = f.view.afterChange(() => {},
      snapshot => snapshot.state.kind === 'discovering' || snapshot.state.kind === 'candidates',
      'discovery resumed after readback');
    const restoredPromise = f.view.afterEffect(
      () => {
        const snapshotActions = presentation.actions();
        assert.equal(dispatchSourceSwitchAction(snapshotActions[entry], presentation.scopeId, callbacks), true);
        assert.equal(presentation.actions().headerEnabled, false);
        assert.equal(presentation.actions().errorEnabled, false);
        assert.equal(dispatchSourceSwitchAction(snapshotActions[entry], presentation.scopeId, callbacks), true);
      },
      effect => effect.kind === 'restoredForNextChoice',
      'restored target after finalized readback',
    );
    await holdStarted.promise;
    assert.equal(targetShelfReads, 3);
    assert.equal(presentation.actions().header, 'none');
    assert.equal(presentation.actions().headerEnabled, false);
    assert.equal(presentation.actions().error, 'none');
    assert.equal(presentation.actions().errorEnabled, false);
    releaseHold.resolve();
    const restored = await restoredPromise;
    await discovery;
    assert.equal(targetShelfReads, 3);
    assert.equal(f.calls('source.switch.commit').length - commitsBefore, 0);
    assert.equal(f.calls('source.switch.rollback').length - rollbacksBefore, 0);
    assert.equal(f.effects.filter(effect => effect.kind === 'restoredForNextChoice').length, 1);
    assert.equal(restored.kind, 'restoredForNextChoice');
    if (restored.kind === 'restoredForNextChoice') {
      assert.deepEqual({ sourceId: restored.book.sourceId, bookId: restored.book.bookId }, f.target);
    }
    assert.equal(f.host.current().write, undefined);
  });
}

for (const entry of ['header', 'error'] as const) {
  test(`08 finalized readback with removed target transitions to ordinary refresh via ${entry} without re-adding the book`, async t => {
    const f = await fixture(t);
    const id = await commitLegacySwitch(f);
    const unrelated = await addUnrelatedBook(f);
    const targetContext = { ...unrelated, query: { ...f.context.query, ...f.target },
      knownCandidates: [{ ...unrelated.knownCandidates[0], bookName: f.context.query.bookName, sourceId: f.origin.sourceId }] };
    await importDownloadSource(f.cli, f.origin.sourceId);
    const registry = await f.cli.request('source.list', {});
    const origin = (registry.data['sources'] as JsonObject[]).find(row => row['sourceId'] === f.origin.sourceId);
    targetContext.knownCandidates[0].sourceVersion = origin?.['sourceVersion'] as string;
    const presentation = new SourceSwitchPresentation();
    const scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: false, book: f.target };
    assert.equal(presentation.acquire(scene), f.host);
    const lease = presentation.lease(f.host, () => scene, effect => f.view.lease.effect(effect));
    const actions = readerSourceSwitchActions(() => presentation, () => assert.fail('unexpected manga action'),
      () => false, () => ({ entry: () => ({ book: scene.book }) }) as never);
    const callbacks = {
      onStop: (scopeId: number) => actions.stop(scopeId),
      onRefresh: (scopeId: number) => actions.refresh(scopeId),
      onRetry: (scopeId: number) => actions.retry(scopeId),
    };
    const opening = await f.view.afterChange(() => presentation.open(f.host, targetContext, {
      ...lease, changed(s) { lease.changed(s); f.view.lease.changed(s); },
    }), cachedCandidates, 'candidates before removed-target readback');
    assert.equal(opening.state.kind, 'candidates');
    let targetShelfReads = 0;
    let removed = false;
    const rejected = Promise.withResolvers<void>(), releaseRejection = Promise.withResolvers<void>();
    f.intercept(async (cli, method, params, options) => {
      if (method === 'bookshelf.get' && params['bookId'] === f.target.bookId) {
        targetShelfReads += 1;
        if (!removed) throw new Error('temporary read failure');
      }
      if (method !== 'source.switch.rollback') return cli.request(method, params, options);
      await writeFirstTargetPosition(cli, f.target, 0, id);
      assert.equal((await cli.request('bookshelf.remove', f.target)).data['removed'], true);
      try { return await cli.request(method, params, options); }
      catch (error) {
        rejected.resolve();
        await releaseRejection.promise;
        throw error;
      }
    });
    const picking = f.host.pick(opening.state.candidates[0], opening.scopeId);
    await rejected.promise;
    releaseRejection.resolve();
    await picking;
    assert.equal(presentation.actions()[entry], 'retry');
    removed = true;
    await f.view.afterChange(
      () => assert.equal(dispatchSourceSwitchAction(presentation.actions()[entry], presentation.scopeId, callbacks), true),
      snapshot => snapshot.write === undefined && snapshot.state.kind === 'discoveryError',
      'target removed from shelf notice',
    );
    assert.equal(targetShelfReads, 2);
    assert.equal(presentation.state.kind, 'discoveryError');
    assert.match(presentation.state.message, /目标书籍已移出书架/);
    assert.equal((await f.cli.request('bookshelf.get', f.target)).data['book'], null);
    assert.equal(presentation.actions().header, 'refresh');
    assert.equal(presentation.actions().headerLabel, '重查');
    assert.equal(presentation.actions().error, 'refresh');
    assert.equal(f.calls('source.switch.commit').length, 0);
  });
}

test('08 stop, ordinary discoveryError, Back, and unknown write operate through presentation.actions()', async t => {
  const f = await fixture(t);
  const presentation = new SourceSwitchPresentation();
  const scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: false, book: f.origin };
  assert.equal(presentation.acquire(scene), f.host);
  const lease = presentation.lease(f.host, () => scene, effect => f.view.lease.effect(effect));
  const actions = readerSourceSwitchActions(() => presentation, () => assert.fail('unexpected manga action'),
    () => false, () => ({ entry: () => ({ book: scene.book }) }) as never);
  const callbacks = {
    onStop: (scopeId: number) => actions.stop(scopeId),
    onRefresh: (scopeId: number) => actions.refresh(scopeId),
    onRetry: (scopeId: number) => actions.retry(scopeId),
  };
  let failPending = false;
  let dropCommit = false;
  const queryStarted = Promise.withResolvers<void>(), releaseQuery = Promise.withResolvers<void>();
  let holdQuery = false;
  f.intercept(async (cli, method, params, options) => {
    if (method === 'source.switch.pending.list' && failPending) {
      failPending = false;
      throw new Error('temporary pending read error');
    }
    if (method === 'source.switch.transaction.query' && holdQuery) {
      holdQuery = false;
      queryStarted.resolve();
      await releaseQuery.promise;
    }
    if (method === 'source.switch.commit' && dropCommit) {
      dropCommit = false;
      options?.onDispatch?.();
      throw new Error('commit response lost');
    }
    if (method === 'book.search') throw new Error('stop after observing search');
    return cli.request(method, params, options);
  });

  // 1. Stop during discovery -> refresh after stop.
  assert.equal(f.host.open({ ...f.context, knownCandidates: [] }, {
    ...lease, changed(s) { lease.changed(s); f.view.lease.changed(s); },
  }, true), true);
  assert.equal(presentation.actions().header, 'stop');
  assert.equal(dispatchSourceSwitchAction(presentation.actions().header, presentation.scopeId, callbacks), true);
  assert.deepEqual(presentation.state, { kind: 'empty', stopped: true });
  assert.equal(presentation.actions().header, 'refresh');
  await f.view.afterChange(
    () => assert.equal(dispatchSourceSwitchAction(presentation.actions().header, presentation.scopeId, callbacks), true),
    snapshot => snapshot.state.kind === 'empty' && snapshot.state.stopped !== true,
    'refresh after stop',
  );
  assert.equal(f.calls('book.search').length, 1);

  // 2. Ordinary discoveryError dispatches refresh.
  actions.back();
  assert.equal(presentation.visible, false);
  failPending = true;
  await f.view.afterChange(() => presentation.open(f.host, f.context, {
    ...lease, changed(s) { lease.changed(s); f.view.lease.changed(s); },
  }), snapshot => snapshot.state.kind === 'discoveryError', 'ordinary discovery error');
  assert.equal(presentation.actions().header, 'refresh');
  assert.equal(presentation.actions().error, 'refresh');
  await f.view.afterChange(
    () => assert.equal(dispatchSourceSwitchAction(presentation.actions().error, presentation.scopeId, callbacks), true),
    snapshot => snapshot.state.kind === 'candidates' && !snapshot.state.refreshing,
    'ordinary discovery error refreshed',
  );

  // 3. Unknown write outcome disables header refresh/stop and keeps error reconcile actionable.
  dropCommit = true;
  await f.host.pick(presentation.state.kind === 'candidates' ? presentation.state.candidates[0] : assert.fail('expected candidates'), presentation.scopeId);
  assert.equal(f.host.current().write?.confirmation, 'unknown');
  assert.equal(presentation.actions().header, 'none');
  assert.equal(presentation.actions().headerEnabled, false);
  assert.equal(presentation.actions().error, 'retry');
  assert.equal(presentation.actions().errorLabel, '核对结果');
  const readsBefore = f.calls('source.switch.transaction.query').length;
  actions.stop(presentation.scopeId);
  actions.refresh(presentation.scopeId);
  assert.equal(f.calls('source.switch.transaction.query').length, readsBefore);

  // 4. Close/reopen during in-flight pendingCommand reconciliation never offers header stop.
  actions.back();
  assert.equal(presentation.visible, false);
  holdQuery = true;
  const reopenPromise = f.view.afterChange(() => presentation.open(f.host, f.context, {
    ...lease, changed(s) { lease.changed(s); f.view.lease.changed(s); },
  }), snapshot => snapshot.visible && snapshot.state.kind === 'failure', 'reopened unknown failure');
  await queryStarted.promise;
  assert.equal(presentation.actions().header, 'none');
  assert.equal(presentation.actions().headerEnabled, false);
  actions.stop(presentation.scopeId);
  releaseQuery.resolve();
  await reopenPromise;
  assert.equal(presentation.state.kind, 'failure');
});

test('08 direct presentation.state writes (shared manga path) never leave actions stuck on stop', async t => {
  const f = await fixture(t);
  const presentation = new SourceSwitchPresentation();
  const scene = { owner: f.runtime as never, retired: false, navigation: 1, mount: 1, reading: false, book: f.origin };
  assert.equal(presentation.acquire(scene), f.host);
  const lease = presentation.lease(f.host, () => scene, effect => f.view.lease.effect(effect));
  assert.equal(f.host.open({ ...f.context, knownCandidates: [] }, {
    ...lease, changed(s) { lease.changed(s); f.view.lease.changed(s); },
  }, true), true);
  assert.equal(presentation.actions().header, 'stop');
  // Mirror MangaSourceSwitchPresentation retiring Host and mutating source.state directly.
  f.host.retire();
  presentation.state = { kind: 'switching', targetSourceId: 'manga-target' };
  assert.equal(presentation.actions().header, 'none');
  assert.equal(presentation.actions().headerEnabled, false);
  presentation.state = { kind: 'candidates', candidates: f.context.knownCandidates, stopped: true, refreshError: 'cancelled' };
  assert.equal(presentation.actions().header, 'refresh');
  assert.equal(presentation.actions().headerLabel, '重查');
  assert.equal(presentation.actions().headerEnabled, true);
  assert.equal(presentation.actions().error, 'none');
});

test('08 action policy distinguishes ordinary refresh, stopped empty, acquisition failure, unknown write, and readback recovery', () => {
  const discovering = resolveSourceSwitchActions({ state: { kind: 'discovering' } });
  assert.deepEqual(discovering, { header: 'stop', headerLabel: '停止', headerEnabled: true, error: 'none', errorLabel: '', errorEnabled: false });

  const stopped = resolveSourceSwitchActions({ state: { kind: 'empty', stopped: true } });
  assert.deepEqual(stopped, { header: 'refresh', headerLabel: '重查', headerEnabled: true, error: 'refresh', errorLabel: '重查', errorEnabled: true });

  const ordinaryError = resolveSourceSwitchActions({ state: { kind: 'discoveryError', message: 'net' } });
  assert.deepEqual(ordinaryError, { header: 'refresh', headerLabel: '重查', headerEnabled: true, error: 'refresh', errorLabel: '重试', errorEnabled: true });

  const acquisitionFailure = resolveSourceSwitchActions({ state: { kind: 'failure', message: 'fetch failed' } });
  assert.deepEqual(acquisitionFailure, { header: 'refresh', headerLabel: '重查', headerEnabled: true, error: 'retry', errorLabel: '重试', errorEnabled: true });

  const readbackError = resolveSourceSwitchActions({
    state: { kind: 'discoveryError', message: 'readback' },
    readbackFailed: true,
    confirmation: 'undispatched',
  });
  assert.deepEqual(readbackError, { header: 'retry', headerLabel: '重试', headerEnabled: true, error: 'retry', errorLabel: '重试', errorEnabled: true });

  const readbackSweeping = resolveSourceSwitchActions({
    state: { kind: 'discovering' },
    readbackFailed: true,
    pendingCommand: true,
  });
  assert.deepEqual(readbackSweeping, { header: 'none', headerLabel: '重试', headerEnabled: false, error: 'none', errorLabel: '', errorEnabled: false });

  const readbackInFlight = resolveSourceSwitchActions({
    state: { kind: 'discoveryError', message: 'readback' },
    readbackFailed: true,
    rollbackInFlight: true,
    confirmation: 'undispatched',
  });
  assert.deepEqual(readbackInFlight, { header: 'none', headerLabel: '重试', headerEnabled: false, error: 'none', errorLabel: '重试', errorEnabled: false });

  const unknownWrite = resolveSourceSwitchActions({
    state: { kind: 'failure', message: 'unknown', confirmation: 'unknown' },
    confirmation: 'unknown',
    readbackFailed: true,
  });
  assert.deepEqual(unknownWrite, { header: 'none', headerLabel: '重试', headerEnabled: false, error: 'retry', errorLabel: '核对结果', errorEnabled: true });

  const unknownEmpty = resolveSourceSwitchActions({
    state: { kind: 'empty' },
    confirmation: 'unknown',
  });
  assert.deepEqual(unknownEmpty, { header: 'none', headerLabel: '重试', headerEnabled: false, error: 'retry', errorLabel: '核对结果', errorEnabled: true });

  const pendingCmd = resolveSourceSwitchActions({
    state: { kind: 'discoveryError', message: 'pending' },
    pendingCommand: true,
  });
  assert.deepEqual(pendingCmd, { header: 'retry', headerLabel: '重试', headerEnabled: true, error: 'retry', errorLabel: '重试', errorEnabled: true });
});
