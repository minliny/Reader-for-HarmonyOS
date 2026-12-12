import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assignReaderControlReplaceScopedError,
  clearReaderControlReplaceScopedErrors,
  createReaderControlReplaceScopedErrors,
  createReaderControlReplaceState,
  failReaderControlReplaceRequest,
  readerControlReplaceTicket,
  resolveReaderControlReplaceLayerStatus,
  ruleRowErrorMessage,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlReplaceState.ts';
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
