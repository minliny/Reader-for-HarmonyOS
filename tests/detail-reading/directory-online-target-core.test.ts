import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { JsonObject } from '@reader/core-harmony';
import type { ReaderDeferredChapterSelection } from '../../entry/src/main/ets/features/reading/presentation/ReaderChapterSelectionOwner.ts';
import { createReaderControlSessionState, type ReaderControlModule } from
  '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import { classifyRemoteReadingCommandFailure } from '../../entry/src/main/ets/common/reading/RemoteReadingContract.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  specifiers: { ...READING_COMMON_SPECIFIERS, '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB },
  suffixes: READING_COMMON_SUFFIXES,
});
const { ReaderControlDirectoryOperationsHost } =
  await import('../../entry/src/main/ets/features/reading/ui/ReaderControlDirectoryOperationsHost.ets');
const { ReaderDirectoryNavigationGateway, isReaderDirectoryTargetRetryable, isReaderDirectoryViewStale } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');
hooks.deregister();

function selectionFeedbackFixture(module: ReaderControlModule | undefined, known: boolean) {
  let selectionToken = 0;
  const events: Array<[string, string]> = [];
  const control = createReaderControlSessionState();
  if (module !== undefined) control.location = { level: 'secondary', module, form: 'full', directoryTab: 'directory' };
  const host = new ReaderControlDirectoryOperationsHost({
    isKnownChapter: () => known, catalogPending: () => false, currentChapterIndex: () => 0,
    chapterWindow: { get: () => undefined },
  } as never, {
    scope: () => ({ sourceId: 'local', bookId: 'book', lifecycleToken: 1, selectionToken }),
    nextSelection: () => ++selectionToken,
    selectionActive: (lifecycle: number, selection: number) => lifecycle === 1 && selection === selectionToken,
    active: (lifecycle: number) => lifecycle === 1, mounted: () => true, exiting: () => false,
    openRevision: () => 4, moduleVisit: () => 1, controlVisible: () => module !== undefined,
    session: () => control, controlInputEnabled: () => true, controlClosing: () => false,
    foreground: () => true, windowChromeActive: () => true,
  } as never, {} as never, {
    prepareSelection: () => true, queueOnSettlement: () => false, interruptPlayback: () => {},
    loadSelection: () => events.push(['load', '']),
    hideControlForRecovery: () => events.push(['hide-control', '']),
    gateway: () => ({ runProgressCommitSerial: (op: () => Promise<void>) => op(),
      loadProgress: async () => { throw Error('progress read unavailable'); } }),
  } as never, {
    visiblePage: () => undefined, committed: () => undefined, continuous: () => false,
    materializedCurrent: () => false, preparationOrigin: () => undefined,
    beginRetainedFailure: () => {}, resetAfterSelectionFailure: () => {}, retireFailedTurn: () => {},
    invalidateUnverifiedDisplay: () => events.push(['invalidate', '']),
    publishFailure: (code: string, hint: (code: string) => string) => events.push(['failed-page', hint(code)]),
    showRecovery: (message: string, _label: string, retry: () => void) => {
      assert.equal(typeof retry, 'function');
      events.push(['recovery', message]);
    },
  } as never, {
    show: (_context: () => unknown, feedback: { message: string }, current: () => boolean) => {
      if (current()) events.push(['notice', feedback.message]);
    },
  } as never);
  return { host, events };
}

test('an unavailable target gives current feedback from search and from unobscured reading', () => {
  for (const module of ['search', undefined] as const) {
    const { host, events } = selectionFeedbackFixture(module, false);
    host.selectAnchor(7, 0, true);
    assert.deepEqual(events, [['notice', '无法打开该章节，请从目录重新选择']]);
  }
});

test('an unverified directory failure publishes only reader recovery and makes no unverified claim about the original position', async () => {
  for (const [recovery, action] of [
    ['reimport_original_with_position_migration', '请重新导入本地原书以迁移位置'],
    ['check_processing_settings', '可在阅读设置中检查简繁转换和正文替换后重试'],
  ]) {
    const failure = classifyRemoteReadingCommandFailure('chapter.content', {
      message: 'processing context stale', details: { reason: 'PROCESSING_CONTEXT_STALE', recovery },
    });
    assert.equal(failure.diagnostic?.recoveryHint, recovery);
    const { host, events } = selectionFeedbackFixture('directory', true);
    host.selectAnchor(7, 0, true);
    assert.equal(host.selection.recover(failure, 1), true);
    await setImmediate();
    assert.deepEqual(events.map(([kind]) => kind), ['load', 'invalidate', 'failed-page', 'hide-control', 'recovery']);
    assert.match(events[2][1], /暂时无法核对/);
    assert.ok(events[2][1].includes(action), 'the visible failure page must preserve the relevant recovery action');
    assert.doesNotMatch(events[2][1], /原位置已保留/);
    assert.equal(events[4][1], '暂未打开目标章节，当前阅读位置仍需核实。');
  }
});

test('online directory resolves a real Core target and the Host dispatches its proof before the flat catalog hydrates', async (t) => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-directory-online-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const dispatches: Array<{ method: string; params: JsonObject }> = [];
  const cli = await createRealCoreCliRuntime({
    dataDirectory,
    beforeDispatch: (method, params) => { dispatches.push({ method, params }); },
  });
  try {
    const sourceId = 'https://directory.example.test';
    const bookId = `${sourceId}/book`;
    const tocUrl = `${sourceId}/toc`;
    const chapterIndex = 1;
    const targetUrl = `${sourceId}/chapter/second`;
    await cli.request('source.import', { sourceId, bookSource: {
      bookSourceName: 'Online directory fixture', bookSourceUrl: sourceId, enabled: true, bookSourceType: 0,
      ruleBookInfo: { name: 'h1@text', author: 'span.author@text', tocUrl: 'a.toc@href' },
      ruleToc: { chapterList: 'ol li', chapterName: 'a@text', chapterUrl: 'a@href' },
      ruleContent: { content: 'div.content@text' },
    } });
    await cli.request('book.detail', {
      sourceId, book: { bookId, title: '目录夹具', author: 'Author' }, bookUrl: bookId,
      detailResponse: `<h1>目录夹具</h1><span class="author">Author</span><a class="toc" href="${tocUrl}">目录</a>`,
    });
    await cli.request('book.toc', {
      sourceId, bookId, tocUrl,
      tocResponse: `<ol><li><a href="${sourceId}/chapter/first">第一章</a></li>` +
        `<li><a href="${targetUrl}">第二章</a></li><li><a href="">空链接</a></li></ol>`,
    });
    const navigation = new ReaderDirectoryNavigationGateway(cli as never);
    const view = await navigation.open({ sourceId, bookId });
    assert.equal(view.status, 'ready');
    assert.ok(view.identity);
    const disabled = view.nodes.find((node) => node.title === '空链接');
    assert.ok(disabled?.kind === 'disabled');
    await assert.rejects(navigation.resolveTarget(bookId, view.viewId, disabled.nodeId), (error: Error) => {
      assert.match(error.message, /directory node is not a reading target/);
      assert.equal(isReaderDirectoryTargetRetryable(error), false);
      return true;
    });
    const node = view.nodes.find((node) => node.title === '第二章');
    assert.ok(node?.kind === 'target');
    assert.equal(node.chapterIndex, chapterIndex);
    const target = await navigation.resolveTarget(bookId, view.viewId, node.nodeId);
    assert.equal(target.kind, 'chapterStart');
    assert.equal(target.chapterIndex, chapterIndex);
    assert.equal(target.chapterOffsetScalar, 0);
    assert.deepEqual(target.directoryTargetProof, { ...view.identity, nodeId: node.nodeId, chapterIndex, url: targetUrl });
    assert.deepEqual(dispatches.at(-1), {
      method: 'reading.directory.target.resolve.v2', params: { ...view.identity, viewId: view.viewId, nodeId: node.nodeId },
    });

    let selectionToken = 0;
    const feedbacks: string[] = [];
    const control = createReaderControlSessionState();
    control.location = { level: 'secondary', module: 'directory', form: 'full', directoryTab: 'directory' };
    const loads: Array<{ request: ReaderDeferredChapterSelection; lifecycle: number; selection: number }> = [];
    const actions = {
      clearChapterEndTimer: () => {},
      prepareSelection: () => true,
      queueOnSettlement: () => false,
      interruptPlayback: () => {},
      loadSelection: (request: ReaderDeferredChapterSelection, lifecycle: number, selection: number) => {
        loads.push({ request, lifecycle, selection });
      },
      closeControl: () => assert.fail('directory closed before the target committed'),
      hideControlForRecovery: () => assert.fail('directory hidden during healthy selection'),
    };
    const host = new ReaderControlDirectoryOperationsHost({
      isKnownChapter: () => false,
      catalogPending: () => false,
      currentChapterIndex: () => 0,
      chapterWindow: { get: () => undefined },
    } as never, {
      scope: () => ({ sourceId, bookId, lifecycleToken: 9, selectionToken }),
      nextSelection: () => ++selectionToken,
      openRevision: () => 4,
      moduleVisit: () => 1,
      session: () => control,
      visualSession: () => ({ epoch: 1 }),
      controlVisible: () => true,
      controlInputEnabled: () => true,
      controlClosing: () => false,
      selectionActive: (lifecycle: number, selection: number) => lifecycle === 9 && selection === selectionToken,
      active: (lifecycle: number) => lifecycle === 9,
      foreground: () => true,
      windowChromeActive: () => true,
    } as never, {} as never, actions as never, {
      visiblePage: () => undefined,
      committed: () => undefined,
      continuous: () => false,
      materializedCurrent: () => false,
      preparationOrigin: () => undefined,
    } as never, { show: (_context: () => unknown, feedback: { message: string }, current: () => boolean) => {
      assert.equal(current(), true);
      feedbacks.push(feedback.message);
    } } as never);

    host.selectNavigationTarget(target.chapterIndex, target.chapterOffsetScalar, target.positionScope);
    assert.equal(loads.length, 0, 'the rapid selection still requires Core proof when the flat catalog has no target');
    assert.deepEqual(feedbacks, ['无法打开该章节，请从目录重新选择']);
    host.selectNavigationTarget(target.chapterIndex, target.chapterOffsetScalar, target.positionScope, target.directoryTargetProof);
    assert.equal(loads.length, 1);
    const { request, lifecycle, selection } = loads[0];
    assert.equal(lifecycle, 9);
    assert.equal(selection, 1);
    assert.equal(request.chapterIndex, chapterIndex);
    assert.equal(request.chapterOffset, 0);
    assert.equal(request.controlOwnerRevision, 4);
    assert.equal(request.closeControlOnCommit, true);
    assert.deepEqual(request.positionContext?.directoryTargetProof, target.directoryTargetProof);
    assert.equal(host.selection.ticket?.targetChapterIndex, chapterIndex);
    assert.equal(feedbacks.length, 1, 'the intact target is still selectable after the earlier rejection');

    await cli.request('book.toc', {
      sourceId, bookId, tocUrl,
      tocResponse: `<ol><li><a href="${sourceId}/another-chapter">章节已更新</a></li></ol>`,
    });
    await assert.rejects(navigation.resolveTarget(bookId, view.viewId, node.nodeId), isReaderDirectoryViewStale);
    const refreshed = await navigation.open({ sourceId, bookId });
    assert.equal(refreshed.status, 'ready');
    assert.ok(refreshed.nodes.some((row) => row.title === '章节已更新' && row.kind === 'target'));
  } finally {
    await cli.close();
  }
});
