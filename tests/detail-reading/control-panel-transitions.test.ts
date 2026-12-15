import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  resolveAutoPageMountEffect,
  resolveMoreSheetClosePlan,
  resolveMoreSheetTemporaryLayerDispatch,
  shouldRunAutoPagePulse,
} from '../../entry/src/main/ets/features/reading/presentation/ReaderControlMoreSheetState.ts';

test('ReaderControlAutoPageContent mounts in moreSheetMode while keeping font warmup and pulse gated', () => {
  assert.deepEqual(resolveAutoPageMountEffect('none', false), { markMounted: true, prepareFonts: true });
  assert.deepEqual(resolveAutoPageMountEffect('none', true), { markMounted: true, prepareFonts: false });
  assert.deepEqual(resolveAutoPageMountEffect('quick', false), { markMounted: false, prepareFonts: false });
  assert.deepEqual(resolveAutoPageMountEffect('full', true), { markMounted: false, prepareFonts: false });

  assert.equal(
    shouldRunAutoPagePulse({
      mounted: true,
      moreSheetMode: false,
      pulsingVisible: true,
      foreground: true,
      reducedMotion: false,
      sourceDetached: false,
      status: 'running',
      actionable: true,
    }),
    true,
  );
  assert.equal(
    shouldRunAutoPagePulse({
      mounted: true,
      moreSheetMode: true,
      pulsingVisible: true,
      foreground: true,
      reducedMotion: false,
      sourceDetached: false,
      status: 'running',
      actionable: true,
    }),
    false,
  );
  assert.equal(
    shouldRunAutoPagePulse({
      mounted: false,
      moreSheetMode: false,
      pulsingVisible: true,
      foreground: true,
      reducedMotion: false,
      sourceDetached: false,
      status: 'running',
      actionable: true,
    }),
    false,
  );
  assert.equal(
    shouldRunAutoPagePulse({
      mounted: true,
      moreSheetMode: false,
      pulsingVisible: true,
      foreground: true,
      reducedMotion: false,
      sourceDetached: false,
      status: 'paused',
      actionable: true,
    }),
    false,
  );
});

test('MoreDetailsModuleContent temporaryLayer preserves modal layer for System Back while MoreDetailsSheet stays open and clears on sheet teardown', () => {
  // Nested TTS editor opens while MoreDetailsSheet is open -> editor open + modal active.
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(true, 'tts', 'tts', true),
    {
      accept: true,
      moreEditorOpen: true,
      intent: { kind: 'temporaryLayerChange', active: true, layer: 'modal' },
    },
  );

  // Nested TTS editor closes while MoreDetailsSheet stays open -> clears moreEditorOpen but keeps 'modal' active for System Back.
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(true, 'tts', 'tts', false),
    {
      accept: true,
      moreEditorOpen: false,
      intent: { kind: 'temporaryLayerChange', active: true, layer: 'modal' },
    },
  );

  // While sheet is closing (!activeSurface), reject late editor open, but allow active editor teardown to emit inactive.
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(false, 'tts', 'tts', true),
    { accept: false, moreEditorOpen: false },
  );
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(false, 'tts', 'tts', false),
    {
      accept: true,
      moreEditorOpen: false,
      intent: { kind: 'temporaryLayerChange', active: false, layer: '' },
    },
  );

  // Unrelated module callbacks are ignored.
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(true, 'autoPage', 'tts', true),
    { accept: false, moreEditorOpen: false },
  );
  assert.deepEqual(
    resolveMoreSheetTemporaryLayerDispatch(true, '', 'tts', false),
    { accept: false, moreEditorOpen: false },
  );
});

test('resolveMoreSheetClosePlan stops TTS audition and schedules editor dismissal before clearing visible/editor state', () => {
  assert.deepEqual(
    resolveMoreSheetClosePlan({
      generation: 3,
      activeGeneration: 3,
      visible: true,
      mode: 'tts',
      editorOpen: true,
    }),
    {
      close: true,
      stopTtsAudition: true,
      dismissEditor: true,
      nextVisible: false,
      nextEditorOpen: false,
    },
  );
  assert.deepEqual(
    resolveMoreSheetClosePlan({
      generation: 3,
      activeGeneration: 3,
      visible: true,
      mode: 'appearance',
      editorOpen: false,
    }),
    {
      close: true,
      stopTtsAudition: false,
      dismissEditor: false,
      nextVisible: false,
      nextEditorOpen: false,
    },
  );
  assert.deepEqual(
    resolveMoreSheetClosePlan({
      generation: 2,
      activeGeneration: 3,
      visible: true,
      mode: 'tts',
      editorOpen: true,
    }),
    {
      close: false,
      stopTtsAudition: false,
      dismissEditor: false,
      nextVisible: true,
      nextEditorOpen: true,
    },
  );
  assert.deepEqual(
    resolveMoreSheetClosePlan({
      generation: 3,
      activeGeneration: 3,
      visible: false,
      mode: 'tts',
      editorOpen: false,
    }),
    {
      close: false,
      stopTtsAudition: false,
      dismissEditor: false,
      nextVisible: false,
      nextEditorOpen: false,
    },
  );
});
