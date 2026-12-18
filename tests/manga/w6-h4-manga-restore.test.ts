import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  readerBrightnessControlPercent,
  readerBrightnessWindowValue,
} from '../../entry/src/main/ets/common/reading/ReaderBrightnessCurve.ts';

function source(relative: string): string {
  return readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
}

const surface = source('entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets');
const sourceSwitch = source('entry/src/main/ets/features/manga/presentation/MangaSourceSwitchPresentation.ets');

test('W6-H4 manga surface restores save-current-page action through readMangaImageForSave and ReaderDocumentSaveHost', () => {
  assert.match(surface, /import \{ ReaderDocumentSaveHost, type ReaderDocumentSaveResult \} from '\.\.\/\.\.\/reading\/application\/ReadingPlatformBridge';/);
  assert.match(surface, /readingImageResourcesOf\(runtime\)\.readMangaImageForSave\(/);
  assert.match(surface, /new ReaderDocumentSaveHost\(context\)\.saveImage\(/);
  assert.match(surface, /label: '保存当前页图片'/);
  assert.match(surface, /private async saveCurrentPageImage\(\): Promise<void>/);
  assert.match(surface, /private saveImageMessage\(result: ReaderDocumentSaveResult\): string \| undefined/);
});

test('W6-H4 manga settings restore reading brightness and automatic brightness controls', () => {
  assert.match(surface, /ReaderWindowCoordinator\.brightness\(\)\.claim\(\)/);
  assert.match(surface, /ReaderWindowCoordinator\.brightness\(\)\.read\(owner\)/);
  assert.match(surface, /ReaderWindowCoordinator\.brightness\(\)\.request\(owner, automatic \? -1 : readerBrightnessWindowValue\(this\.brightnessPercent\)\)/);
  assert.match(surface, /readerBrightnessControlPercent\(result\.value\)/);
  assert.match(surface, /Text\('亮度'\)/);
  assert.match(surface, /accessibilityLabel: '亮度跟随系统'/);
  assert.match(surface, /Slider\(\{ value: this\.brightnessPercent, min: 1, max: 100, step: 1 \}\)/);
  assert.match(surface, /\.accessibilityText\('阅读亮度'\)/);
  assert.match(surface, /this\.setBrightness\(this\.brightnessPercent, true\)/);
  assert.equal(readerBrightnessWindowValue(1), 0.01);
  assert.equal(readerBrightnessWindowValue(100), 1);
  assert.ok(readerBrightnessWindowValue(50) > 0.01 && readerBrightnessWindowValue(50) < 1);
  assert.equal(readerBrightnessWindowValue(0), 0.01);
  assert.equal(readerBrightnessControlPercent(0.01), 1);
  assert.equal(readerBrightnessControlPercent(0), 1);
  assert.ok(Math.abs(readerBrightnessControlPercent(1) - 100) < 0.01);
  assert.equal(Math.round(readerBrightnessControlPercent(1)), 100);
  assert.ok(readerBrightnessControlPercent(0.01) < readerBrightnessControlPercent(0.5));
  assert.ok(readerBrightnessControlPercent(0.5) < readerBrightnessControlPercent(1));
  assert.ok(readerBrightnessWindowValue(1) < readerBrightnessWindowValue(50));
  assert.ok(readerBrightnessWindowValue(50) < readerBrightnessWindowValue(100));
});

test('W6-H4 manga surface accepts onOpenDownloads and offers global download management entry', () => {
  assert.match(surface, /^\s*onOpenDownloads\?: \(\) => void = undefined;$/m);
  assert.doesNotMatch(surface, /@Prop\s+onOpenDownloads/);
  assert.match(surface, /label: '全局下载管理'/);
  assert.match(surface, /this\.onOpenDownloads\?\.\(\)/);
});

test('W6-H4 manga directory sheet, scrim, and banner layering are restored', () => {
  assert.match(surface, /hostTransientToast: true,\s*\n\s*header: \(\): void => \{ this\.catalogHeader\(\); \}/);
  assert.match(surface, /\.expandSafeArea\(\[SafeAreaType\.SYSTEM, SafeAreaType\.CUTOUT\],\s*\n\s*\[SafeAreaEdge\.TOP, SafeAreaEdge\.BOTTOM, SafeAreaEdge\.START, SafeAreaEdge\.END\]\)/);
  const bottomDockIndex = surface.indexOf('this.bottomDock();');
  assert.ok(bottomDockIndex > 0);
  assert.match(surface, /this\.bottomDock\(\);\s*\n\s*\}\.width\('100%'\)\.height\('100%'\)\.hitTestBehavior\(HitTestMode\.Transparent\)\.zIndex\(4\)/);
  assert.match(surface, /if \(this\.recoveryRequired \|\| this\.actionError\.length > 0\) \{[\s\S]*?\.hitTestBehavior\(HitTestMode\.Transparent\)\.zIndex\(5\);/);
});

test('W6-H4 manga login falls back to source loginUrl when inspection loginUrl is blank', () => {
  assert.match(sourceSwitch, /const inspectedUrl = inspection\.loginUrl\?\.trim\(\) \?\? '';/);
  assert.match(sourceSwitch, /const url = inspectedUrl\.length > 0 \? inspectedUrl : source\.loginUrl;/);
  assert.match(sourceSwitch, /if \(inspection\.mode !== 'webview' \|\| url === undefined \|\| url\.trim\(\)\.length === 0\) throw new Error\('MANGA_SOURCE_LOGIN_UNAVAILABLE'\);/);
});
