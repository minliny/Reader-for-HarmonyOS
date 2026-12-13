import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  admitReaderControlReplaceImport,
  admitReaderControlReplaceLoad,
  assignReaderControlReplaceScopedError,
  beginReaderControlReplaceLoad,
  beginReaderControlReplaceMutation,
  clearReaderControlReplaceScopedErrors,
  createReaderControlReplaceScopedErrors,
  createReaderControlReplaceState,
  failReaderControlReplaceRequest,
  readerControlReplaceTicket,
  resolveReaderControlReplaceLayerStatus,
  ruleRowErrorMessage,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlReplaceState.ts';
import {
  ReaderControlReplacePanel,
  type ReaderControlReplacePanelGateway,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlReplacePanel.ts';
import {
  READER_TTS_DISABLED_OPACITY,
  readerTtsControlAccessibilityDescription,
  readerTtsControlEnabledOpacity,
  readerTtsTimerControlAccessibilityText,
  readerTtsVoiceAuditionAccessibilityText,
  validateTtsHttpEngineDraft,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlState.ts';
import {
  beginReaderAutoPageSpeedPreview,
  clearReaderAutoPageSpeedPreview,
  createReaderAutoPageSpeedPreviewState,
  effectiveReaderAutoPageSpeed,
  readerAutoPageTimerProgressPercent,
} from '../../entry/src/main/ets/features/reading/ui/ReaderAutoPageState.ts';
import {
  ReaderTtsSessionCoordinator,
  type ReaderTtsCoordinatorGateway,
} from '../../entry/src/main/ets/features/reading/application/ReaderTtsSessionCoordinator.ts';
import type {
  ReaderTtsHost,
  ReaderTtsHostEvent,
  ReaderTtsHostSpeakRequest,
} from '../../entry/src/main/ets/platform/contracts/ReaderTtsHostContract.ts';
import type { ReaderTtsQueueSnapshot } from '../../entry/src/main/ets/features/reading/application/ReaderTtsGateway.ts';

test('Replace preview shows a loading placeholder instead of a blank or failed state while generating', () => {
  const state = { ...createReaderControlReplaceState(), status: 'ready' as const, revision: 3 };
  const errors = createReaderControlReplaceScopedErrors();

  const loading = resolveReaderControlReplaceLayerStatus('preview', state, errors, true, true, false);
  assert.deepEqual(loading, {
    visible: true,
    loading: true,
    message: '正在生成当前章节预览…',
    actionKind: 'none',
  });

  const ready = resolveReaderControlReplaceLayerStatus('preview', state, errors, false, false, true);
  assert.deepEqual(ready, {
    visible: false,
    loading: false,
    message: '',
    actionKind: 'none',
  });

  const failed = resolveReaderControlReplaceLayerStatus(
    'preview',
    state,
    assignReaderControlReplaceScopedError(errors, 'preview', '章节正文为空'),
    false,
    false,
    false,
  );
  assert.deepEqual(failed, {
    visible: true,
    loading: false,
    message: '章节正文为空',
    actionKind: 'preview-retry',
  });
});

test('Replace errors stay isolated per layer and per rule without bleeding across pages', () => {
  const readyRule = {
    id: 1,
    name: '去广告',
    pattern: 'ad',
    replacement: '',
    scopeTitle: false,
    scopeContent: true,
    isEnabled: true,
    isRegex: false,
    timeoutMillisecond: 3000,
    order: 0,
  };
  const state = {
    ...createReaderControlReplaceState(),
    status: 'ready' as const,
    rules: [readyRule],
    revision: 7,
    errorMessage: '上一条规则表达式无效',
  };

  let errors = assignReaderControlReplaceScopedError(
    createReaderControlReplaceScopedErrors(),
    'editor',
    '正则超时阈值无效',
  );
  assert.equal(resolveReaderControlReplaceLayerStatus('editor', state, errors, false, false, false).message,
    '正则超时阈值无效');
  assert.equal(resolveReaderControlReplaceLayerStatus('delete', state, errors, false, false, false).visible, false);
  assert.equal(resolveReaderControlReplaceLayerStatus('preview', state, errors, false, false, true).visible, false);

  // Dismissing the editor suppresses the transient errorMessage from the same canonical revision on the list page.
  errors = clearReaderControlReplaceScopedErrors(errors, 'editor', state.revision);
  assert.equal(resolveReaderControlReplaceLayerStatus('', state, errors, false, false, false).visible, false);

  // Recovery-critical errors still surface across layers and when revision advances.
  const newerState = { ...state, revision: 8, errorMessage: '新刷新失败' };
  assert.equal(resolveReaderControlReplaceLayerStatus('', newerState, errors, false, false, false).message, '新刷新失败');
  const blockedState = { ...state, writeBlocked: true, errorMessage: '本地写入待确认' };
  const blockedView = resolveReaderControlReplaceLayerStatus('delete', blockedState, errors, false, false, false);
  assert.equal(blockedView.visible, true);
  assert.equal(blockedView.actionKind, 'reload');

  // Row toggle errors bind strictly to the failing rule id.
  const ruleScoped = assignReaderControlReplaceScopedError(errors, '', '切换规则 1 失败', 1, state.revision);
  assert.equal(ruleRowErrorMessage(ruleScoped, 1), '切换规则 1 失败');
  assert.equal(ruleRowErrorMessage(ruleScoped, 2), '');
  assert.equal(resolveReaderControlReplaceLayerStatus('', state, ruleScoped, false, false, false).visible, false);
});

test('Replace preserves ready status on 0-rule non-uncertain failure and surfaces recovery over preview', () => {
  const emptyReady = {
    ...createReaderControlReplaceState(),
    status: 'ready' as const,
    rules: [],
    revision: 2,
  };
  const ticket = readerControlReplaceTicket(emptyReady);

  const nonUncertainFailure = failReaderControlReplaceRequest(emptyReady, ticket, '正则语法错误', false);
  assert.equal(nonUncertainFailure.status, 'ready');
  assert.equal(nonUncertainFailure.writeUncertain, false);
  assert.equal(nonUncertainFailure.errorMessage, '正则语法错误');

  const uncertainFailure = failReaderControlReplaceRequest(emptyReady, ticket, '保存结果未确认', true, 'op-9');
  assert.equal(uncertainFailure.status, 'error');
  assert.equal(uncertainFailure.writeUncertain, true);
  assert.equal(uncertainFailure.writeOperationId, 'op-9');

  const previewWhileRecovery = resolveReaderControlReplaceLayerStatus(
    'preview',
    uncertainFailure,
    createReaderControlReplaceScopedErrors(),
    false,
    false,
    true,
  );
  assert.deepEqual(previewWhileRecovery, {
    visible: true,
    loading: false,
    message: '保存结果未确认',
    actionKind: 'reload',
  });
});

test('TTS draft validation and unified disabled/a11y projections preserve explicit semantics', () => {
  assert.equal(validateTtsHttpEngineDraft('', 'https://example.com/tts'), '请输入服务名称');
  assert.equal(validateTtsHttpEngineDraft('云语音', '   '), '请输入 HTTPS 请求地址');
  assert.equal(validateTtsHttpEngineDraft('云语音', 'http://example.com/tts'), '请求地址需以 https:// 开头');
  assert.equal(validateTtsHttpEngineDraft('云语音', '  https://example.com/tts '), '');

  assert.equal(READER_TTS_DISABLED_OPACITY, 0.45);
  assert.equal(readerTtsControlEnabledOpacity(true), 1);
  assert.equal(readerTtsControlEnabledOpacity(false), 0.45);
  assert.equal(readerTtsControlAccessibilityDescription(true), '');
  assert.equal(readerTtsControlAccessibilityDescription(false), '当前不可用');
  assert.equal(readerTtsControlAccessibilityDescription(false, '正在保存配置'), '正在保存配置');
  assert.equal(readerTtsTimerControlAccessibilityText('15 分钟', true), '定时停止，当前15 分钟，点击切换');
  assert.equal(readerTtsTimerControlAccessibilityText('不开启', false), '定时停止，当前不开启，停止后可调整');
  assert.equal(readerTtsVoiceAuditionAccessibilityText('标准女声', false), '试听 标准女声');
  assert.equal(readerTtsVoiceAuditionAccessibilityText('标准女声', true), '停止试听 标准女声');
});

test('AutoPage speed preview clears cleanly on cancel and playback progress reflects countdown only', () => {
  let preview = createReaderAutoPageSpeedPreviewState();
  assert.equal(effectiveReaderAutoPageSpeed(8, preview), 8);

  preview = beginReaderAutoPageSpeedPreview(preview, 14.2);
  assert.equal(effectiveReaderAutoPageSpeed(8, preview), 14);
  const prevGen = preview.generation;

  preview = clearReaderAutoPageSpeedPreview(preview);
  assert.equal(preview.generation, prevGen + 1);
  assert.equal(effectiveReaderAutoPageSpeed(8, preview), 8);
  assert.equal(effectiveReaderAutoPageSpeed(8, beginReaderAutoPageSpeedPreview(preview, Number.NaN)), 8);

  // Stopped AutoPage never shows speed ratio as playback progress.
  assert.equal(readerAutoPageTimerProgressPercent('stopped', 20, 10, false), -1);
  assert.equal(readerAutoPageTimerProgressPercent('stopped', 2, undefined, false), -1);

  // Active AutoPage requires valid positive speed and remainingSeconds, or commits at 100%.
  assert.equal(readerAutoPageTimerProgressPercent('running', 10, undefined, false), -1);
  assert.equal(readerAutoPageTimerProgressPercent('running', 0, 5, false), -1);
  assert.equal(readerAutoPageTimerProgressPercent('running', 10, 10, false), 0);
  assert.equal(readerAutoPageTimerProgressPercent('running', 10, 6, false), 40);
  assert.equal(readerAutoPageTimerProgressPercent('paused', 10, 2.5, false), 75);
  assert.equal(readerAutoPageTimerProgressPercent('running', 10, 0, true), 100);
});

test('Replace canonicalReloadRequired after committed import exposes reload recovery in confirm layer and never re-imports', async () => {
  const base = { ...createReaderControlReplaceState('s1', '测试书', 'src1'), status: 'ready' as const, revision: 1 };
  const mutating = beginReaderControlReplaceMutation(base);
  const committedImport = admitReaderControlReplaceImport(mutating, readerControlReplaceTicket(mutating));
  assert.equal(committedImport.status, 'idle');
  assert.equal(committedImport.canonicalReloadRequired, true);
  assert.equal(committedImport.writeUncertain, false);
  assert.throws(() => beginReaderControlReplaceMutation(committedImport));

  // Subsequent canonical reload failure sets importError while canonicalReloadRequired remains true.
  const reloadTicket = readerControlReplaceTicket(beginReaderControlReplaceLoad(committedImport));
  const reloadStart = beginReaderControlReplaceLoad(committedImport);
  const reloadFailed = failReaderControlReplaceRequest(reloadStart, reloadTicket, '规则列表刷新失败');
  assert.equal(reloadFailed.canonicalReloadRequired, true);
  assert.equal(reloadFailed.writeUncertain, false);

  for (const layer of ['import-confirm', 'editor', 'delete'] as const) {
    const errors = assignReaderControlReplaceScopedError(
      createReaderControlReplaceScopedErrors(),
      layer,
      '规则列表刷新失败',
    );
    const view = resolveReaderControlReplaceLayerStatus(layer, reloadFailed, errors, false, false, false);
    assert.deepEqual(view, {
      visible: true,
      loading: false,
      message: '规则列表刷新失败',
      actionKind: 'reload',
    });
  }

  // Real ReaderControlReplacePanel flow: importJson succeeds once -> initial reload fails -> recovery reload() only calls loadRules.
  let state = { ...createReaderControlReplaceState('local:book-1:1', '测试书', 'local'), status: 'ready' as const };
  let importCalls = 0;
  let loadCalls = 0;
  const importedRule = {
    id: 11,
    name: '导入规则',
    pattern: 'foo',
    replacement: 'bar',
    scopeTitle: false,
    scopeContent: true,
    isEnabled: true,
    isRegex: false,
    timeoutMillisecond: 3000,
    order: 0,
  };
  const gateway: ReaderControlReplacePanelGateway = {
    recoverMutation: async () => ({
      busy: false,
      blocked: false,
      confirmation: 'confirmed',
      canRetryOriginal: false,
      operationId: undefined,
    }),
    loadRules: async () => {
      loadCalls += 1;
      if (loadCalls === 1) throw new Error('网络超时');
      return [importedRule];
    },
    save: async () => { throw new Error('unexpected save'); },
    toggle: async () => { throw new Error('unexpected toggle'); },
    deleteRule: async () => { throw new Error('unexpected delete'); },
    preview: async () => { throw new Error('unexpected preview'); },
    importJson: async () => {
      importCalls += 1;
      return 1;
    },
    exportJson: async () => '[]',
  };
  const panel = new ReaderControlReplacePanel(
    {
      snapshot: () => ({
        busy: false,
        blocked: false,
        confirmation: 'confirmed',
        canRetryOriginal: false,
        operationId: undefined,
      }),
    },
    gateway,
    {
      readState: () => state,
      publishState: (next) => { state = next; },
      recovery: () => ({ message: '', visible: false, canRetry: false, generation: 0 }),
      publishRecovery: () => undefined,
      panelOpen: () => true,
      committedPresentationIdentity: () => 'id-1',
      controlInputEnabled: () => true,
    },
    {
      session: () => ({ lifecycleToken: 1, sourceId: 'local', bookId: 'book-1' }),
      runtimeCurrent: () => true,
      sessionActive: () => true,
      chapter: () => undefined,
      selectionToken: () => 1,
      selectionActive: () => true,
      persistPosition: async () => () => true,
      reloadContent: () => undefined,
    },
    () => false,
  );
  panel.open(() => '测试书');
  state = admitReaderControlReplaceLoad(
    beginReaderControlReplaceLoad(state),
    { sessionKey: state.sessionKey, revision: state.revision + 1 },
    [],
  );

  await assert.rejects(
    panel.importBundle(async () => ({ text: '[{"name":"导入规则"}]', displayName: 'rules.json' })),
    /网络超时/,
  );
  assert.equal(importCalls, 1);
  assert.equal(loadCalls, 1);
  assert.equal(state.canonicalReloadRequired, true);
  assert.equal(state.writeUncertain, false);
  const confirmErr = assignReaderControlReplaceScopedError(
    createReaderControlReplaceScopedErrors(),
    'import-confirm',
    '网络超时',
  );
  assert.equal(
    resolveReaderControlReplaceLayerStatus('import-confirm', state, confirmErr, false, false, false).actionKind,
    'reload',
  );

  await panel.reload();
  assert.equal(importCalls, 1);
  assert.equal(loadCalls, 2);
  assert.equal(state.status, 'ready');
  assert.equal(state.canonicalReloadRequired, false);
  assert.equal(state.rules.length, 1);
  assert.equal(state.rules[0].id, 11);
});

test('ReaderTtsSessionCoordinator deduplicates host.speak() across start -> pause -> resume during preparation while preserving plan and queue', async () => {
  const chapter = { sourceId: 'local', bookId: 'book-1', chapterIndex: 0 };
  const pendingConfig = Promise.withResolvers<undefined>();
  let queueState: 'playing' | 'paused' = 'playing';
  const snapshot = (): ReaderTtsQueueSnapshot => ({
    state: queueState,
    currentSliceIndex: 0,
    totalSlices: 2,
    completedSlices: 0,
    chapter,
    sliceStatuses: ['pending', 'pending'],
    failurePolicy: 'stop',
    consecutiveFailures: 0,
    failureLimit: 1,
    drainBehavior: 'stop-on-boundary',
    restartPolicy: 'reset-on-core-restart',
  });
  let sliceCalls = 0;
  let playCalls = 0;
  const gateway: ReaderTtsCoordinatorGateway = {
    getConfig: () => pendingConfig.promise,
    slice: async () => {
      sliceCalls += 1;
      return {
        chapter,
        strategy: 'paragraph-then-sentence',
        sourceCharCount: 10,
        slices: [
          { index: 0, text: 'first', charStart: 0, charEnd: 5, paragraphIndex: 0 },
          { index: 1, text: 'second', charStart: 5, charEnd: 10, paragraphIndex: 1 },
        ],
      };
    },
    play: async () => {
      playCalls += 1;
      queueState = 'playing';
      return snapshot();
    },
    pause: async () => {
      queueState = 'paused';
      return snapshot();
    },
    resume: async () => {
      queueState = 'playing';
      return snapshot();
    },
    stop: async () => {
      queueState = 'playing';
      return snapshot();
    },
    previous: async () => snapshot(),
    seek: async () => snapshot(),
    skip: async () => snapshot(),
    setRate: async () => snapshot(),
    chapterPlan: async () => ({ current: chapter, drainBehavior: 'stop-on-boundary' }),
    reportCallback: async () => ({ snapshot: snapshot(), callbackDisposition: 'applied' }),
  };

  const speaks: ReaderTtsHostSpeakRequest[] = [];
  let listener: ((event: ReaderTtsHostEvent) => void) | undefined;
  const host: ReaderTtsHost = {
    setEventListener(cb) { listener = cb; },
    clearEventListener() { listener = undefined; },
    isAvailable: async () => true,
    selectEngine: async () => true,
    probe: async () => ({ available: true }),
    activateAudioSession: async () => {},
    deactivateAudioSession: async () => {},
    stop: async () => {},
    publishPlaybackState() {},
    speak: async (request) => {
      speaks.push(request);
      listener?.({ type: 'start', requestId: request.requestId });
    },
  };

  const coordinator = new ReaderTtsSessionCoordinator(gateway, host);
  try {
    const startPromise = coordinator.start(
      { chapter, content: 'firstsecond', contentVersion: 'v1', scalarPosition: 0 },
      true,
    );
    await Promise.resolve();
    const pausePromise = coordinator.pause();
    assert.equal(coordinator.getState().status, 'paused');
    const resumePromise = coordinator.resume();
    assert.equal(coordinator.getState().status, 'preparing');

    pendingConfig.resolve(undefined);
    await Promise.all([startPromise, pausePromise, resumePromise]);
    await coordinator.whenSettled();

    assert.equal(sliceCalls, 1);
    assert.equal(playCalls, 1);
    assert.equal(speaks.length, 1);
    assert.equal(coordinator.getState().status, 'playing');
    assert.equal(coordinator.getState().totalSlices, 2);
    assert.equal(coordinator.getState().sliceIndex, 0);
  } finally {
    await coordinator.dispose();
  }
});

test('ReaderTtsSessionCoordinator start -> pause during preparation populates queue and stays paused without calling host.speak()', async () => {
  const chapter = { sourceId: 'local', bookId: 'book-2', chapterIndex: 0 };
  const pendingConfig = Promise.withResolvers<undefined>();
  let queueState: 'playing' | 'paused' = 'playing';
  const snapshot = (): ReaderTtsQueueSnapshot => ({
    state: queueState,
    currentSliceIndex: 0,
    totalSlices: 1,
    completedSlices: 0,
    chapter,
    sliceStatuses: ['pending'],
    failurePolicy: 'stop',
    consecutiveFailures: 0,
    failureLimit: 1,
    drainBehavior: 'stop-on-boundary',
    restartPolicy: 'reset-on-core-restart',
  });
  const gateway: ReaderTtsCoordinatorGateway = {
    getConfig: () => pendingConfig.promise,
    slice: async () => ({
      chapter,
      strategy: 'paragraph-then-sentence',
      sourceCharCount: 5,
      slices: [{ index: 0, text: 'hello', charStart: 0, charEnd: 5, paragraphIndex: 0 }],
    }),
    play: async () => { queueState = 'playing'; return snapshot(); },
    pause: async () => { queueState = 'paused'; return snapshot(); },
    resume: async () => { queueState = 'playing'; return snapshot(); },
    stop: async () => snapshot(),
    previous: async () => snapshot(),
    seek: async () => snapshot(),
    skip: async () => snapshot(),
    setRate: async () => snapshot(),
    chapterPlan: async () => ({ current: chapter, drainBehavior: 'stop-on-boundary' }),
    reportCallback: async () => ({ snapshot: snapshot(), callbackDisposition: 'applied' }),
  };
  let speakCount = 0;
  const host: ReaderTtsHost = {
    setEventListener() {},
    clearEventListener() {},
    isAvailable: async () => true,
    selectEngine: async () => true,
    probe: async () => ({ available: true }),
    activateAudioSession: async () => {},
    deactivateAudioSession: async () => {},
    stop: async () => {},
    publishPlaybackState() {},
    speak: async () => { speakCount += 1; },
  };
  const coordinator = new ReaderTtsSessionCoordinator(gateway, host);
  try {
    const startPromise = coordinator.start(
      { chapter, content: 'hello', contentVersion: 'v1', scalarPosition: 0 },
      true,
    );
    await Promise.resolve();
    const pausePromise = coordinator.pause();
    pendingConfig.resolve(undefined);
    await Promise.all([startPromise, pausePromise]);
    await coordinator.whenSettled();

    assert.equal(speakCount, 0);
    assert.equal(coordinator.getState().status, 'paused');
    assert.equal(coordinator.getState().totalSlices, 1);
    assert.equal(coordinator.getState().sliceIndex, 0);
  } finally {
    await coordinator.dispose();
  }
});
