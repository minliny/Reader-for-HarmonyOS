import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  UI_CONSUMPTION_SCOPE_BOUNDARY,
  auditUiConsumptionBoundaries,
} from './ui-consumption-guardrails.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));

const TARGET_FILES = [
  'entry/src/main/ets/ui/controls/ReaderButton.ets',
  'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets',
  'entry/src/main/ets/features/reading/ui/ReaderControlAutoPageContent.ets',
  'entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets',
  'entry/src/main/ets/features/sync/ui/SyncSurface.ets',
  'entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets',
];

function createFixtureCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'ui-consumption-guardrails-'));
  for (const rel of TARGET_FILES) {
    const dest = join(dir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(REPO_ROOT, rel), dest);
  }
  return dir;
}

function mutateFile(root, rel, transform) {
  const full = join(root, rel);
  const before = readFileSync(full, 'utf8');
  const after = transform(before);
  assert.notEqual(after, before, `Expected mutation to modify ${rel}`);
  writeFileSync(full, after);
}

test('auditUiConsumptionBoundaries passes on REPO_ROOT and declares static-assembly scope boundary', () => {
  const result = auditUiConsumptionBoundaries(REPO_ROOT);
  assert.equal(result.status, 'PASS');
  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.checkedComponents, [
    'ReaderButton',
    'ReaderBottomSheet',
    'ReaderControlAutoPageContent',
    'ReaderControlPanelHost',
    'SyncSurface',
    'BookshelfScene',
  ]);
  assert.deepEqual(result.scopeBoundary, UI_CONSUMPTION_SCOPE_BOUNDARY);
  assert.ok(result.scopeBoundary.some(line => /static assembly/i.test(line)));
  assert.ok(result.scopeBoundary.some(line => /tested separately/i.test(line)));
});

test('ReaderButton guardrail rejects dropped click/touch wiring and unwired ReaderButtonState', () => {
  const dir = createFixtureCopy();
  try {
    // 1. Breaking onClick -> commit() fails.
    mutateFile(dir, 'entry/src/main/ets/ui/controls/ReaderButton.ets', src =>
      src.replace('.onClick((): void => this.commit())', '.onClick((): void => {})'));
    const brokenClick = auditUiConsumptionBoundaries(dir);
    assert.equal(brokenClick.ok, false);
    assert.ok(brokenClick.violations.some(v => v.component === 'ReaderButton' && /commit/.test(v.reason)));

    // 2. Restoring and adding ReaderButtonState.ts without wiring ReaderButton.ets fails.
    copyFileSync(
      join(REPO_ROOT, 'entry/src/main/ets/ui/controls/ReaderButton.ets'),
      join(dir, 'entry/src/main/ets/ui/controls/ReaderButton.ets'),
    );
    mkdirSync(join(dir, 'entry/src/main/ets/common'), { recursive: true });
    writeFileSync(
      join(dir, 'entry/src/main/ets/common/ReaderButtonState.ts'),
      'export function resolveReaderButtonEffectiveEnabled(a: boolean, b: boolean): boolean { return a && !b; }\nexport function resolveReaderLegacyMinWidth(w: number | undefined, min: number): number { return w ?? min; }\n',
    );
    const unwiredState = auditUiConsumptionBoundaries(dir);
    assert.equal(unwiredState.ok, false);
    assert.ok(unwiredState.violations.some(v => v.component === 'ReaderButton' && /resolveReaderButtonEffectiveEnabled/.test(v.reason)));
    assert.ok(unwiredState.violations.some(v => v.component === 'ReaderButton' && /resolveReaderLegacyMinWidth/.test(v.reason)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ReaderBottomSheet guardrail rejects unwired fallback and buildChromeStyle/nativeSheetMaterial divergence', () => {
  const dir = createFixtureCopy();
  try {
    mkdirSync(join(dir, 'entry/src/main/ets/common'), { recursive: true });
    writeFileSync(
      join(dir, 'entry/src/main/ets/common/ReaderBottomSheetFallback.ts'),
      'export function resolveReaderNativeSheetFallbackDecision(m: unknown) { return m; }\n',
    );
    // Simulate ReaderBottomSheet importing & calling resolveReaderNativeSheetFallbackDecision in nativeSheetOptions
    // while buildChromeStyle aliases this.nativeSheetMaterial().native directly.
    mutateFile(dir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      src
        .replace(
          "import { canUseReaderNativeHostSurface, resolveReaderModalScrimColor } from '../../common/HarmonyCapabilityPolicy';",
          "import { canUseReaderNativeHostSurface, resolveReaderModalScrimColor } from '../../common/HarmonyCapabilityPolicy';\nimport { resolveReaderNativeSheetFallbackDecision } from '../../common/ReaderBottomSheetFallback';",
        )
        .replace(
          'const useNative = this.usesNativeSheet() ? this.nativeSheetMaterial().native : false;',
          'const rawMat = this.nativeSheetMaterial();\n    const useNative = this.usesNativeSheet() ? rawMat.native : false;',
        )
        .replace(
          'applyReaderSheetMaterial(options, material);',
          'const applied = applyReaderSheetMaterial(options, material);\n    resolveReaderNativeSheetFallbackDecision(material, applied, true);',
        ));
    const diverged = auditUiConsumptionBoundaries(dir);
    assert.equal(diverged.ok, false);
    assert.ok(diverged.violations.some(v =>
      v.component === 'ReaderBottomSheet' && /buildChromeStyle\(\) still reads raw nativeSheetMaterial\(\)\.native/.test(v.reason)));

    // Reconciling buildChromeStyle() to consume effective material clears the violation (even if a comment mentions nativeSheetMaterial).
    mutateFile(dir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      src.replace('const rawMat = this.nativeSheetMaterial();\n    const useNative = this.usesNativeSheet() ? rawMat.native : false;',
        '// previously read this.nativeSheetMaterial().native\n    const useNative = this.effectiveSheetNative();'));
    const reconciled = auditUiConsumptionBoundaries(dir);
    assert.equal(reconciled.ok, true, JSON.stringify(reconciled.violations));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ReaderControlAutoPageContent and ReaderControlPanelHost guardrails catch missing lifecycle/more-sheet wiring', () => {
  const dir = createFixtureCopy();
  try {
    mutateFile(dir, 'entry/src/main/ets/features/reading/ui/ReaderControlAutoPageContent.ets', src =>
      src.replace('this.clearSpeedPreview();\n    this.syncPulse();', ''));
    mutateFile(dir, 'entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets', src =>
      src.replace("if (this.moreSheetMode === 'tts' && this.moreEditorOpen) this.onIntent({ kind: 'ttsAuditionStop' });", ''));

    const missingLifecycle = auditUiConsumptionBoundaries(dir);
    assert.equal(missingLifecycle.ok, false);
    assert.ok(missingLifecycle.violations.some(v => v.component === 'ReaderControlAutoPageContent' && /aboutToDisappear/.test(v.reason)));
    assert.ok(missingLifecycle.violations.some(v => v.component === 'ReaderControlPanelHost' && /ttsAuditionStop/.test(v.reason)));

    // Adding ReaderControlMoreSheetState.ts without wiring both reading UI components fails both.
    copyFileSync(
      join(REPO_ROOT, 'entry/src/main/ets/features/reading/ui/ReaderControlAutoPageContent.ets'),
      join(dir, 'entry/src/main/ets/features/reading/ui/ReaderControlAutoPageContent.ets'),
    );
    copyFileSync(
      join(REPO_ROOT, 'entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets'),
      join(dir, 'entry/src/main/ets/features/reading/ui/ReaderControlPanelHost.ets'),
    );
    mkdirSync(join(dir, 'entry/src/main/ets/features/reading/presentation'), { recursive: true });
    writeFileSync(
      join(dir, 'entry/src/main/ets/features/reading/presentation/ReaderControlMoreSheetState.ts'),
      'export const resolveAutoPageMountEffect = () => ({});\nexport const shouldRunAutoPagePulse = () => false;\nexport const resolveMoreSheetClosePlan = () => ({});\nexport const resolveMoreSheetTemporaryLayerDispatch = () => ({});\n',
    );
    const unwiredMoreState = auditUiConsumptionBoundaries(dir);
    assert.equal(unwiredMoreState.ok, false);
    assert.ok(unwiredMoreState.violations.some(v => v.component === 'ReaderControlAutoPageContent' && /resolveAutoPageMountEffect/.test(v.reason)));
    assert.ok(unwiredMoreState.violations.some(v => v.component === 'ReaderControlPanelHost' && /resolveMoreSheetClosePlan/.test(v.reason)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SyncSurface and BookshelfScene guardrails reject hardcoded history maxHeight, dropped WebDAV ports, and bypassed badge/gating', () => {
  const dir = createFixtureCopy();
  try {
    mkdirSync(join(dir, 'entry/src/main/ets/features/sync/presentation'), { recursive: true });
    writeFileSync(
      join(dir, 'entry/src/main/ets/features/sync/presentation/SyncHistoryBudget.ts'),
      'export function resolveSyncHistoryListMaxHeight(h: number): number { return h; }\n',
    );
    mutateFile(dir, 'entry/src/main/ets/features/sync/ui/SyncSurface.ets', src =>
      src.replace('onRestoreStateChanged: (): void => { if (this.operations() !== undefined) this.libraryRestoreRevision += 1; }', ''));

    mkdirSync(join(dir, 'entry/src/main/ets/features/bookshelf/presentation'), { recursive: true });
    writeFileSync(
      join(dir, 'entry/src/main/ets/features/bookshelf/presentation/BookshelfBadgeFormat.ts'),
      'export function formatBookshelfUnreadBadge() { return { visible: false, text: "", accessibilityText: "" }; }\n',
    );
    mutateFile(dir, 'entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets', src =>
      src.replace('const current = (): boolean => this.current(generation) && this.allowed(generation);',
        'const current = (): boolean => this.current(generation);'));

    const res = auditUiConsumptionBoundaries(dir);
    assert.equal(res.ok, false);
    assert.ok(res.violations.some(v => v.component === 'SyncSurface' && /onRestoreStateChanged/.test(v.reason)));
    assert.ok(res.violations.some(v => v.component === 'SyncSurface' && /resolveSyncHistoryListMaxHeight/.test(v.reason)));
    assert.ok(res.violations.some(v => v.component === 'SyncSurface' && /hardcode numeric maxHeight \(360\)/.test(v.reason)));
    assert.ok(res.violations.some(v => v.component === 'BookshelfScene' && /this\.allowed\(generation\)/.test(v.reason)));
    assert.ok(res.violations.some(v => v.component === 'BookshelfScene' && /formatBookshelfUnreadBadge/.test(v.reason)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
