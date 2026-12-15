import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { auditModuleMutableState } from './module-mutable-state-audit.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));

test('module-mutable-state-audit detects alias mutations and stateful singletons while preserving immutable negative examples', () => {
  const dir = mkdtempSync(join(tmpdir(), 'module-mutable-audit-'));
  try {
    mkdirSync(join(dir, 'entry/src/main/ets/common'), { recursive: true });
    mkdirSync(join(dir, 'entry/src/main/ets/app'), { recursive: true });

    // Stateful class mutated outside constructor.
    writeFileSync(
      join(dir, 'entry/src/main/ets/common/Lane.ts'),
      'export class SerialLane { private tail: number = 0; enqueue(): number { this.tail += 1; return this.tail; } }\n',
    );
    // Immutable value class (fields only assigned in constructor) -> MUST NOT flag.
    writeFileSync(
      join(dir, 'entry/src/main/ets/common/StyleValue.ts'),
      'export class StyleValue { color: string; constructor(color: string) { this.color = color; } }\n',
    );
    // File mixing positive mutable cases + negative immutable cases.
    writeFileSync(
      join(dir, 'entry/src/main/ets/app/MixedModule.ts'),
      [
        "import { SerialLane } from '../common/Lane';",
        "import { StyleValue } from '../common/StyleValue';",
        'export const IMMUTABLE_SET = new Set<string>(["a", "b"]);',
        'export const IMMUTABLE_STYLE = new StyleValue("#000000");',
        'export const FROZEN_LIST = Object.freeze(["x", "y"]);',
        'const aliasedCache: Map<string, number> = new Map<string, number>();',
        'export function writeCache(k: string, v: number): void { const ref = aliasedCache; ref.set(k, v); }',
        'const laneSingleton = new SerialLane();',
        'export function nextLane(): number { return laneSingleton.enqueue(); }',
        'let counter = 0;',
        'export function bump(): number { counter += 1; return counter; }',
      ].join('\n'),
    );

    const ast = auditModuleMutableState(dir);
    const names = ast.findings.map(f => f.name).sort();
    assert.deepEqual(names, ['aliasedCache', 'counter', 'laneSingleton']);
    assert.equal(names.includes('IMMUTABLE_SET'), false);
    assert.equal(names.includes('IMMUTABLE_STYLE'), false);
    assert.equal(names.includes('FROZEN_LIST'), false);
    assert.equal(ast.byFile['app/MixedModule.ts'], 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('module-mutable-state-audit flags real mutable-state coverage gaps on REPO_ROOT without whitelists or false positives on immutable tables', () => {
  const astAudit = auditModuleMutableState(REPO_ROOT);

  // Known coverage gaps from regex/token-only module scanners on REPO_ROOT:
  for (const expectedGap of [
    'features/reading/application/ReadingLegacyOperationDrain.ts',
    'features/reading/ui/ReaderPageGeometryHost.ets',
    'platform/tts/HarmonyTtsAudioSessionLease.ts',
    'ui/layout/ReaderNativeTextSliceAudit.ts',
  ]) {
    assert.ok((astAudit.byFile[expectedGap] ?? 0) > 0, `Expected AST audit to flag mutable state in ${expectedGap}`);
  }

  // Legitimate immutable lookup tables and value specs must remain unflagged.
  const flaggedSymbols = new Set(astAudit.findings.map(f => `${f.file}#${f.name}`));
  for (const legitimateImmutable of [
    'app/MangaOfflineNetworkProbe.ts#MANGA_PROBE_REQUEST_METHODS',
    'app/ReaderWindowCoordinator.ts#APP_CHROME_STYLE',
    'common/LocalRecoveryFormat.ts#RECOVERY_OUTCOME_MESSAGES',
    'platform/network/CookieSecurityPolicy.ts#PUBLIC_SECOND_LEVEL_SUFFIXES',
    'ui/foundation/ReaderTypography.ets#TYPE_READER_TIMER_WHEEL_NEIGHBOUR',
  ]) {
    assert.equal(flaggedSymbols.has(legitimateImmutable), false, `False positive on immutable ${legitimateImmutable}`);
  }
});
