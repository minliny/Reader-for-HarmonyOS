import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';
import { READER_THEME_DEFINITIONS } from '../../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';

// Execute the real exported readerHighlightUsesSrcOver helper from ReaderNativeParagraphView.ets.
// ArkUI struct syntax cannot execute in Node; UI/shell rendering, blend modes, wide-screen retap
// scrolling, and blank-tap text selection dismissal remain UNVERIFIED until native VM/device runs.
const hooks = registerStrictHarmonyHooks({
  load(url, context, nextLoad) {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === 'file:' && parsedUrl.pathname.endsWith('/ReaderNativeParagraphView.ets')) {
      const source = readFileSync(fileURLToPath(parsedUrl), 'utf8');
      const structStart = source.indexOf('@Component\nexport struct ReaderNativeParagraphView');
      assert.ok(structStart > 0, 'ReaderNativeParagraphView struct marker must exist');
      const prefix = source.slice(0, structStart).replace(
        /\b(ReaderDynamicHighlightRect|ReaderNativeParagraphRecipe|ReaderNativeParagraphPosition)\b/g,
        'type $1',
      );
      return {
        format: 'module',
        source: stripTypeScriptTypes(prefix, { mode: 'strip', sourceUrl: parsedUrl.href }),
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
  suffixes: {
    '/ReaderTransientFeedback': 'export class ReaderTransientFeedback { show() {} reset() {} }',
    '/ReaderNativeParagraph': `
      export class ReaderNativeParagraphController {}
      export class ReaderNativeParagraphResource {}
      export function readerNativeParagraphResource() { return undefined; }
    `,
    '/ReadingSurfaceLayoutMap': 'export class ReadingSurfaceLayoutMap {}',
    '/ReaderTextSelectionPolicy': 'export function readerSelectedOriginalText() { return undefined; }',
    '/ReaderSharePresentation': `
      export function readerSelectionShareAnchor() { return ""; }
      export function readerShareMessage() { return undefined; }
      export function readerSystemShareActions() { return { shareSelection: async () => undefined }; }
    `,
    '/ReadingPlatformBridge': 'export function copyReaderSelection() {}',
    '/ReaderNativeTextMeasurement': 'export function readerNativeTextGeometryKey() { return ""; }',
  },
});

const { readerHighlightUsesSrcOver } = await import(
  '../../entry/src/main/ets/features/reading/ui/ReaderNativeParagraphView.ets'
);
hooks.deregister();

test('readerHighlightUsesSrcOver switches nighttime non-TTS highlights to SRC_OVER while preserving day and TTS paths', () => {
  for (const theme of READER_THEME_DEFINITIONS) {
    const expectedNonTtsSrcOver = theme.scheme === 'night';
    assert.equal(
      readerHighlightUsesSrcOver(false, theme.ink),
      expectedNonTtsSrcOver,
      `${theme.id} (${theme.ink}) non-TTS auto-page highlight blend mismatch`,
    );
    assert.equal(
      readerHighlightUsesSrcOver(true, theme.ink),
      true,
      `${theme.id} (${theme.ink}) TTS underline must keep SRC_OVER`,
    );
  }
  assert.equal(readerHighlightUsesSrcOver(false, '#FFFFFF'), true);
  assert.equal(readerHighlightUsesSrcOver(false, '#000000'), false);
  assert.equal(readerHighlightUsesSrcOver(false, 'invalid'), false);
  assert.equal(readerHighlightUsesSrcOver(true, 'invalid'), true);
  assert.equal(readerHighlightUsesSrcOver(false, 0x000000), false);
});
