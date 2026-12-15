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

function writeValidG4Fallback(dir) {
  mkdirSync(join(dir, 'entry/src/main/ets/common'), { recursive: true });
  writeFileSync(
    join(dir, 'entry/src/main/ets/common/ReaderBottomSheetFallback.ts'),
    [
      'export interface ReaderBottomSheetMaterialResolution { effectiveMaterial: { native: boolean }; useNativeScrim: boolean; }',
      'export function resolveReaderNativeSheetFallbackDecision(requested: { native: boolean }, appliedNative: boolean, frostedFallbackAllowed: boolean) {',
      '  return appliedNative ? requested : { native: false, frostedFallbackAllowed };',
      '}',
      'export function resolveReaderBottomSheetMaterialAndScrim(usesNativeSheet: boolean, requested: { native: boolean }, appliedNative: boolean, frostedFallbackAllowed: boolean): ReaderBottomSheetMaterialResolution {',
      '  const effectiveMaterial = usesNativeSheet ? resolveReaderNativeSheetFallbackDecision(requested, appliedNative, frostedFallbackAllowed) : { native: false };',
      '  return { effectiveMaterial, useNativeScrim: usesNativeSheet ? effectiveMaterial.native : false };',
      '}',
      'export function resolveReaderBottomSheetChromeScrimNative(usesNativeSheet: boolean, requested: { native: boolean }, effectiveNativeMaterial: boolean | undefined): boolean {',
      '  if (!usesNativeSheet) { return false; }',
      '  return effectiveNativeMaterial ?? requested.native;',
      '}',
      '',
    ].join('\n'),
  );
}

function applyValidG4BottomSheet(src) {
  return src
    .replace(
      "import { canUseReaderNativeHostSurface, resolveReaderModalScrimColor } from '../../common/HarmonyCapabilityPolicy';",
      "import { canUseReaderNativeHostSurface, resolveReaderModalScrimColor } from '../../common/HarmonyCapabilityPolicy';\nimport { resolveReaderBottomSheetChromeScrimNative, resolveReaderBottomSheetMaterialAndScrim } from '../../common/ReaderBottomSheetFallback';",
    )
    .replace(
      'private chromeClaimLease: ReaderOverlayChromeLease | undefined = undefined;',
      'private chromeClaimLease: ReaderOverlayChromeLease | undefined = undefined;\n  private effectiveNativeSheetMaterial: boolean | undefined = undefined;\n  private syncEffectiveNativeSheetMaterial(nextEffective: boolean): void { this.effectiveNativeSheetMaterial = nextEffective; }',
    )
    .replace(
      'const useNative = this.usesNativeSheet() ? this.nativeSheetMaterial().native : false;',
      'const useNative = resolveReaderBottomSheetChromeScrimNative(this.usesNativeSheet(), this.nativeSheetMaterial(), this.effectiveNativeSheetMaterial);',
    )
    .replace(
      [
        '    const material = this.nativeSheetMaterial();',
        '    const paint = readerNativeSheetSurfacePaint(material, this.scheme);',
        '    const scrimColor = resolveReaderModalScrimColor(this.appearancePreferences, this.scheme,',
        '      readerAppColor(this.spec().hostMaskRole, this.scheme), false, material.native, true, false);',
      ].join('\n'),
      [
        '    const material = this.nativeSheetMaterial();',
        '    const options: SheetOptions = {};',
        '    const appliedNative = applyReaderSheetMaterial(options, material);',
        '    const resolution = resolveReaderBottomSheetMaterialAndScrim(this.usesNativeSheet(), material, appliedNative, true);',
        '    this.syncEffectiveNativeSheetMaterial(resolution.useNativeScrim);',
        '    const paint = readerNativeSheetSurfacePaint(resolution.effectiveMaterial, this.scheme);',
        '    const scrimColor = resolveReaderModalScrimColor(this.appearancePreferences, this.scheme,',
        '      readerAppColor(this.spec().hostMaskRole, this.scheme), false, resolution.useNativeScrim, true, false);',
      ].join('\n'),
    )
    .replace('    applyReaderSheetMaterial(options, material);\n', '');
}

function withFixtureCopy(run) {
  const dir = createFixtureCopy();
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('ReaderBottomSheet guardrail accepts valid G4 helper delegation and direct legacy decision', () => {
  // 1. Valid G4 ReaderBottomSheet.ets + ReaderBottomSheetFallback.ts pattern -> PASS (even with comments mentioning nativeSheetMaterial).
  withFixtureCopy(g4Dir => {
    writeValidG4Fallback(g4Dir);
    mutateFile(g4Dir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      applyValidG4BottomSheet(src).replace(
        'const useNative = resolveReaderBottomSheetChromeScrimNative(',
        '// previously read this.nativeSheetMaterial().native\n    const useNative = resolveReaderBottomSheetChromeScrimNative(',
      ));
    const g4Result = auditUiConsumptionBoundaries(g4Dir);
    assert.equal(g4Result.ok, true, JSON.stringify(g4Result.violations));
  });

  // 2. Direct legacy resolveReaderNativeSheetFallbackDecision + effective state in buildChromeStyle() -> PASS.
  withFixtureCopy(legacyDir => {
    mkdirSync(join(legacyDir, 'entry/src/main/ets/common'), { recursive: true });
    writeFileSync(
      join(legacyDir, 'entry/src/main/ets/common/ReaderBottomSheetFallback.ts'),
      'export function resolveReaderNativeSheetFallbackDecision(m: { native: boolean }, applied: boolean, allow: boolean) { return applied ? m : { native: false, allow }; }\n',
    );
    mutateFile(legacyDir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      src
        .replace(
          "import { canUseReaderNativeHostSurface, resolveReaderModalScrimColor } from '../../common/HarmonyCapabilityPolicy';",
          "import { canUseReaderNativeHostSurface, resolveReaderModalScrimColor } from '../../common/HarmonyCapabilityPolicy';\nimport { resolveReaderNativeSheetFallbackDecision } from '../../common/ReaderBottomSheetFallback';",
        )
        .replace(
          'private chromeClaimLease: ReaderOverlayChromeLease | undefined = undefined;',
          'private chromeClaimLease: ReaderOverlayChromeLease | undefined = undefined;\n  private effectiveNativeSheetMaterial: boolean | undefined = undefined;',
        )
        .replace(
          'const useNative = this.usesNativeSheet() ? this.nativeSheetMaterial().native : false;',
          'const useNative = this.usesNativeSheet() ? (this.effectiveNativeSheetMaterial ?? false) : false;',
        )
        .replace(
          [
            '    const material = this.nativeSheetMaterial();',
            '    const paint = readerNativeSheetSurfacePaint(material, this.scheme);',
            '    const scrimColor = resolveReaderModalScrimColor(this.appearancePreferences, this.scheme,',
            '      readerAppColor(this.spec().hostMaskRole, this.scheme), false, material.native, true, false);',
          ].join('\n'),
          [
            '    const material = this.nativeSheetMaterial();',
            '    const options: SheetOptions = {};',
            '    const applied = applyReaderSheetMaterial(options, material);',
            '    const effectiveMaterial = resolveReaderNativeSheetFallbackDecision(material, applied, true);',
            '    this.effectiveNativeSheetMaterial = effectiveMaterial.native;',
            '    const paint = readerNativeSheetSurfacePaint(effectiveMaterial, this.scheme);',
            '    const scrimColor = resolveReaderModalScrimColor(this.appearancePreferences, this.scheme,',
            '      readerAppColor(this.spec().hostMaskRole, this.scheme), false, effectiveMaterial.native, true, false);',
          ].join('\n'),
        )
        .replace('    applyReaderSheetMaterial(options, material);\n', ''));
    const legacyResult = auditUiConsumptionBoundaries(legacyDir);
    assert.equal(legacyResult.ok, true, JSON.stringify(legacyResult.violations));
  });
});

test('ReaderBottomSheet guardrail rejects raw native chrome reads, fallback bypasses, sync bypasses, and raw paint', () => {
  // 3. Restoring raw this.nativeSheetMaterial().native (and local alias) in buildChromeStyle() -> FAIL.
  withFixtureCopy(rawChromeDir => {
    writeValidG4Fallback(rawChromeDir);
    mutateFile(rawChromeDir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      applyValidG4BottomSheet(src).replace(
        'const useNative = resolveReaderBottomSheetChromeScrimNative(this.usesNativeSheet(), this.nativeSheetMaterial(), this.effectiveNativeSheetMaterial);',
        'const rawMat = this.nativeSheetMaterial();\n    const useNative = this.usesNativeSheet() ? rawMat.native : false;',
      ));
    const rawChromeResult = auditUiConsumptionBoundaries(rawChromeDir);
    assert.equal(rawChromeResult.ok, false);
    assert.ok(rawChromeResult.violations.some(v =>
      v.component === 'ReaderBottomSheet' && /buildChromeStyle\(\) still reads raw nativeSheetMaterial\(\)\.native/.test(v.reason)));
  });

  // 4. Bypassing resolveReaderNativeSheetFallbackDecision OR ignoring effectiveNativeMaterial inside ReaderBottomSheetFallback.ts -> FAIL.
  withFixtureCopy(bypassFallbackDir => {
    writeValidG4Fallback(bypassFallbackDir);
    mutateFile(bypassFallbackDir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', applyValidG4BottomSheet);
    mutateFile(bypassFallbackDir, 'entry/src/main/ets/common/ReaderBottomSheetFallback.ts', src =>
      src.replace(
        'const effectiveMaterial = usesNativeSheet ? resolveReaderNativeSheetFallbackDecision(requested, appliedNative, frostedFallbackAllowed) : { native: false };',
        'const effectiveMaterial = usesNativeSheet ? requested : { native: false };',
      ));
    const bypassFallbackResult = auditUiConsumptionBoundaries(bypassFallbackDir);
    assert.equal(bypassFallbackResult.ok, false);
    assert.ok(bypassFallbackResult.violations.some(v =>
      v.component === 'ReaderBottomSheet' && /does not import a helper reaching resolveReaderNativeSheetFallbackDecision/.test(v.reason)));
  });

  withFixtureCopy(bypassChromeHelperDir => {
    writeValidG4Fallback(bypassChromeHelperDir);
    mutateFile(bypassChromeHelperDir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', applyValidG4BottomSheet);
    mutateFile(bypassChromeHelperDir, 'entry/src/main/ets/common/ReaderBottomSheetFallback.ts', src =>
      src.replace(
        'return effectiveNativeMaterial ?? requested.native;',
        'void effectiveNativeMaterial;\n  return requested.native;',
      ));
    const bypassChromeHelperResult = auditUiConsumptionBoundaries(bypassChromeHelperDir);
    assert.equal(bypassChromeHelperResult.ok, false);
    assert.ok(bypassChromeHelperResult.violations.some(v =>
      v.component === 'ReaderBottomSheet' && /buildChromeStyle\(\) must pass synced effective native-scrim state/.test(v.reason)));
  });

  // 5. Bypassing syncEffectiveNativeSheetMaterial in nativeSheetOptions(), passing raw this.usesNativeSheet(), or literal boolean in buildChromeStyle() -> FAIL.
  withFixtureCopy(bypassSyncDir => {
    writeValidG4Fallback(bypassSyncDir);
    mutateFile(bypassSyncDir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      applyValidG4BottomSheet(src).replace('    this.syncEffectiveNativeSheetMaterial(resolution.useNativeScrim);\n', ''));
    const bypassSyncResult = auditUiConsumptionBoundaries(bypassSyncDir);
    assert.equal(bypassSyncResult.ok, false);
    assert.ok(bypassSyncResult.violations.some(v =>
      v.component === 'ReaderBottomSheet' && /nativeSheetOptions must propagate resolved effective native-scrim state/.test(v.reason)));
  });

  withFixtureCopy(rawUsesNativeDir => {
    writeValidG4Fallback(rawUsesNativeDir);
    mutateFile(rawUsesNativeDir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      applyValidG4BottomSheet(src).replace(
        'const useNative = resolveReaderBottomSheetChromeScrimNative(this.usesNativeSheet(), this.nativeSheetMaterial(), this.effectiveNativeSheetMaterial);',
        'const useNative = this.usesNativeSheet();',
      ));
    const rawUsesNativeResult = auditUiConsumptionBoundaries(rawUsesNativeDir);
    assert.equal(rawUsesNativeResult.ok, false);
    assert.ok(rawUsesNativeResult.violations.some(v =>
      v.component === 'ReaderBottomSheet' && /buildChromeStyle\(\) must pass synced effective native-scrim state/.test(v.reason)));
  });

  withFixtureCopy(literalScrimDir => {
    writeValidG4Fallback(literalScrimDir);
    mutateFile(literalScrimDir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      applyValidG4BottomSheet(src).replace('false, useNative, true, false);', 'false, true, true, false);'));
    const literalScrimResult = auditUiConsumptionBoundaries(literalScrimDir);
    assert.equal(literalScrimResult.ok, false);
    assert.ok(literalScrimResult.violations.some(v =>
      v.component === 'ReaderBottomSheet' && /buildChromeStyle\(\) must pass synced effective native-scrim state/.test(v.reason)));
  });

  // 6. Passing raw material (or mixed effective ?? this.nativeSheetMaterial()) to readerNativeSheetSurfacePaint -> FAIL.
  withFixtureCopy(rawPaintDir => {
    writeValidG4Fallback(rawPaintDir);
    mutateFile(rawPaintDir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      applyValidG4BottomSheet(src).replace(
        'const paint = readerNativeSheetSurfacePaint(resolution.effectiveMaterial, this.scheme);',
        'const paint = readerNativeSheetSurfacePaint(material, this.scheme);',
      ));
    const rawPaintResult = auditUiConsumptionBoundaries(rawPaintDir);
    assert.equal(rawPaintResult.ok, false);
    assert.ok(rawPaintResult.violations.some(v =>
      v.component === 'ReaderBottomSheet' && /nativeSheetOptions must pass resolved effectiveMaterial \(not raw material\)/.test(v.reason)));
  });

  withFixtureCopy(mixedPaintDir => {
    writeValidG4Fallback(mixedPaintDir);
    mutateFile(mixedPaintDir, 'entry/src/main/ets/ui/surfaces/ReaderBottomSheet.ets', src =>
      applyValidG4BottomSheet(src).replace(
        'const paint = readerNativeSheetSurfacePaint(resolution.effectiveMaterial, this.scheme);',
        'const paint = readerNativeSheetSurfacePaint(resolution.effectiveMaterial ?? this.nativeSheetMaterial(), this.scheme);',
      ));
    const mixedPaintResult = auditUiConsumptionBoundaries(mixedPaintDir);
    assert.equal(mixedPaintResult.ok, false);
    assert.ok(mixedPaintResult.violations.some(v =>
      v.component === 'ReaderBottomSheet' && /nativeSheetOptions must pass resolved effectiveMaterial \(not raw material\)/.test(v.reason)));
  });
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
