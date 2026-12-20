import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STRICT_PERFORMANCE_KIT_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/HarmonySystemTtsHost': 'export class HarmonySystemTtsHost {}',
    '/HarmonyTtsMediaSession': 'export class HarmonyTtsMediaSession {}',
    '/ReaderTtsPlaybackHost': 'export class ReaderTtsPlaybackHost {}',
    '/ReaderThemeHost': 'export class ReaderThemeHost { static async prepareUserChange() {} }',
    '/ReaderMotionPolicy': 'export const READER_REDUCE_MOTION_STORAGE_KEY = "readerReduceMotion"; export const READER_SYSTEM_REDUCE_MOTION_STORAGE_KEY = "readerSystemReduceMotion";',
    '/ReaderSystemReduceMotion': 'export function watchReaderSystemReduceMotion() { return () => {}; }',
    '/ReaderAppBuildInfo': 'export function emptyReaderAppBuildInfo() { return {}; } export function readReaderAppBuildInfo() { return {}; } export function readerAppBuildCopy() { return ""; } export function readerAppBuildDisplay() { return ""; }',
    '/ReaderClipboardHost': 'export function copyReaderBuildIdentity() {}',
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner { static current() { return {}; } static isCurrent() { return true; } }',
    '/SettingsGateway': `
      export async function awaitPendingRestoreDefaultsRecovery() {}
      export function createDefaultSettingsSnapshot() { return {}; }
      export function settingsAfterToggle(s) { return s; }
      export class SettingsGateway {}
      export class SettingsCacheCleanup {}
      export class SettingsRestoreDefaultsCursor {}
    `,
    '/SettingsRestoreDefaultsCoordinator': `
      export function buildRestoreDefaultsSteps() { return {}; }
      export function resetBookshelfAppStorageFilters() {}
    `,
  },
});

const {
  SETTINGS_TTS_HIDE_TITLE_DESCRIPTION,
  resolveSettingsRenderModeRow,
  resolveSettingsScrollTopRoute,
} = await import('../../entry/src/main/ets/features/settings/presentation/SettingsPresentation.ets');
const { DEFAULT_TTS_MEDIA_METADATA } = await import('../../entry/src/main/ets/features/reading/application/ReaderTtsSessionCoordinator.ts');
hooks.deregister();

test('M11: resolveSettingsScrollTopRoute scrolls active wide-screen sections and ignores nested subpages', () => {
  assert.equal(resolveSettingsScrollTopRoute('home', 'root'), 'settings-home');
  assert.equal(resolveSettingsScrollTopRoute('general', 'root'), 'settings-general');
  assert.equal(resolveSettingsScrollTopRoute('backup', 'root'), 'settings-backup');
  assert.equal(resolveSettingsScrollTopRoute('about', 'root'), 'settings-about');
  assert.equal(resolveSettingsScrollTopRoute('about', 'licenses'), 'settings-licenses');
  assert.equal(resolveSettingsScrollTopRoute('backup', 'webdav'), undefined);
  assert.equal(resolveSettingsScrollTopRoute('about', 'license'), undefined);
});

test('M12: classic appearance disables renderMode switching and discloses saved preset', () => {
  const classicPerf = resolveSettingsRenderModeRow({ override: 'unset', renderMode: 'performance' }, false);
  assert.equal(classicPerf.enabled, false);
  assert.equal(classicPerf.disclosure, false);
  assert.match(classicPerf.secondaryText, /性能优先/);
  assert.match(classicPerf.secondaryText, /经典纯色外观/);

  const classicQuality = resolveSettingsRenderModeRow({ override: 'unset', renderMode: 'quality' }, false);
  assert.equal(classicQuality.enabled, false);
  assert.match(classicQuality.secondaryText, /效果优先/);

  const nativeIdle = resolveSettingsRenderModeRow({ override: 'systemNative', renderMode: 'quality' }, false);
  assert.equal(nativeIdle.enabled, true);
  assert.equal(nativeIdle.disclosure, true);
  assert.match(nativeIdle.secondaryText, /效果优先/);

  const nativeBusy = resolveSettingsRenderModeRow({ override: 'systemNative', renderMode: 'performance' }, true);
  assert.equal(nativeBusy.enabled, false);
});

test('U13: TTS privacy description strictly matches DEFAULT_TTS_MEDIA_METADATA without falsely claiming chapter title display', () => {
  assert.doesNotMatch(SETTINGS_TTS_HIDE_TITLE_DESCRIPTION, /仅显示章节/);
  assert.match(SETTINGS_TTS_HIDE_TITLE_DESCRIPTION, /隐藏.*书名.*作者.*章节/);
  assert.ok(
    SETTINGS_TTS_HIDE_TITLE_DESCRIPTION.includes(DEFAULT_TTS_MEDIA_METADATA.title),
    `expected copy to match default title "${DEFAULT_TTS_MEDIA_METADATA.title}", got: ${SETTINGS_TTS_HIDE_TITLE_DESCRIPTION}`,
  );
});
