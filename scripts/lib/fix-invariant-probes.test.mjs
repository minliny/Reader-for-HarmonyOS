import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_FIX_INVARIANT_BASELINE_PATH,
  runFixInvariantProbes,
} from './fix-invariant-probes.mjs';
import { createHarmonyEtsParser } from './harmony-ets-source.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PROBE_CLI = join(REPO_ROOT, 'scripts/lib/fix-invariant-probes.mjs');
const sharedParser = createHarmonyEtsParser({ cwd: REPO_ROOT });

function withFixture(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'fix-invariant-probe-'));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = join(dir, relPath);
      mkdirSync(join(fullPath, '..'), { recursive: true });
      writeFileSync(fullPath, content);
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runProbeCli(dir, probe, baselinePath = 'none') {
  return spawnSync(
    process.execPath,
    [PROBE_CLI, '--root', dir, '--probe', probe, '--baseline', baselinePath],
    { encoding: 'utf8' },
  );
}

test('real repository satisfies P1-P4 probes under fix-invariant-baseline.json and tracks canonicalMeasuredPageRequest', () => {
  const baseline = JSON.parse(readFileSync(DEFAULT_FIX_INVARIANT_BASELINE_PATH, 'utf8'));
  assert.ok(
    baseline.orphanProductionExports.includes(
      'entry/src/main/ets/features/reading/ui/ReaderPhysicalPaginationOwner.ts#ReaderPhysicalPaginationOwner.canonicalMeasuredPageRequest',
    ),
    'baseline must track canonicalMeasuredPageRequest',
  );
  const summary = runFixInvariantProbes({
    rootDir: REPO_ROOT,
    probe: 'all',
    baselinePath: DEFAULT_FIX_INVARIANT_BASELINE_PATH,
    parser: sharedParser,
  });
  assert.equal(summary.ok, true, summary.violations.join('\n'));
});

test('P1 probe rejects new orphan test-only production exports and passes when wired in production (isolated CLI)', () => {
  withFixture(
    {
      'entry/src/main/ets/SampleOwner.ts': [
        'export class SampleOwner {',
        '  testOnlyHelper(): number { return 1; }',
        '  prodUsed(): number { return 2; }',
        '}',
        'export function callProd(): number { return new SampleOwner().prodUsed(); }',
      ].join('\n'),
      'entry/src/main/ets/Main.ts': [
        "import { callProd } from './SampleOwner';",
        'export const value = callProd();',
      ].join('\n'),
      'tests/sample.test.ts': [
        "import { SampleOwner } from '../entry/src/main/ets/SampleOwner';",
        'void new SampleOwner().testOnlyHelper();',
      ].join('\n'),
    },
    (dir) => {
      const failResult = runProbeCli(dir, 'p1');
      assert.equal(failResult.status, 1, failResult.stderr);
      assert.match(failResult.stderr, /SampleOwner\.testOnlyHelper/);

      writeFileSync(
        join(dir, 'entry/src/main/ets/Main.ts'),
        [
          "import { callProd, SampleOwner } from './SampleOwner';",
          'export const value = callProd() + new SampleOwner().testOnlyHelper();',
        ].join('\n'),
      );
      const passResult = runProbeCli(dir, 'p1');
      assert.equal(passResult.status, 0, passResult.stderr);
      assert.match(passResult.stdout, /P1:PASS/);
    },
  );
});

test('P2 probe enforces detailUrl: *.bookId ratchet and blocks unfiltered loadAll vs binding.revision() comparison (isolated CLI)', () => {
  withFixture(
    {
      'entry/src/main/ets/Books.ts': [
        'export function makeSeed(book: { sourceId: string; bookId: string; detailUrl: string }) {',
        '  return { sourceId: book.sourceId, bookId: book.bookId, detailUrl: book.bookId };',
        '}',
      ].join('\n'),
      'entry/src/main/ets/Scan.ts': [
        'export async function runScan(host: any, binding: any) {',
        '  const revision = binding.revision();',
        "  const shelf = await host.gateway({ readingState: 'all', sourceKind: 'all' }, true).loadAll(() => true);",
        '  if (shelf?.projectionRevision !== revision) return;',
        '}',
      ].join('\n'),
    },
    (dir) => {
      const failResult = runProbeCli(dir, 'p2');
      assert.equal(failResult.status, 1, failResult.stderr);
      assert.match(failResult.stderr, /detailUrl: \*\.bookId count 1 exceeds ratchet budget 0/);
      assert.match(failResult.stderr, /compares unfiltered loadAll projectionRevision against binding\.revision\(\)/);

      writeFileSync(
        join(dir, 'entry/src/main/ets/Books.ts'),
        [
          'export function makeSeed(book: { sourceId: string; bookId: string; detailUrl: string }) {',
          '  return { sourceId: book.sourceId, bookId: book.bookId, detailUrl: book.detailUrl };',
          '}',
        ].join('\n'),
      );
      writeFileSync(
        join(dir, 'entry/src/main/ets/Scan.ts'),
        [
          'export async function runScan(host: any, binding: any) {',
          '  const revision = binding.revision();',
          '  const shelf = await host.gateway(binding.filter(), true).loadAll(() => true);',
          '  if (shelf?.projectionRevision !== revision) return;',
          '}',
        ].join('\n'),
      );
      const passResult = runProbeCli(dir, 'p2');
      assert.equal(passResult.status, 0, passResult.stderr);
      assert.match(passResult.stdout, /P2:PASS/);
    },
  );
});

test('P3 probe blocks transient navigation/tabGeneration encoded into entity row signature (isolated CLI)', () => {
  withFixture(
    {
      'entry/src/main/ets/Rows.ts': [
        'export function buildRows(title: string, navigation: number, tabGeneration: number) {',
        '  return [{ id: title, signature: JSON.stringify([title, navigation, tabGeneration]) }];',
        '}',
      ].join('\n'),
    },
    (dir) => {
      const failResult = runProbeCli(dir, 'p3');
      assert.equal(failResult.status, 1, failResult.stderr);
      assert.match(failResult.stderr, /encodes transient navigation tokens \[navigation, tabGeneration\] into row signature/);

      writeFileSync(
        join(dir, 'entry/src/main/ets/Rows.ts'),
        [
          'export function buildRows(title: string) {',
          '  return [{ id: title, signature: JSON.stringify([title]) }];',
          '}',
        ].join('\n'),
      );
      const passResult = runProbeCli(dir, 'p3');
      assert.equal(passResult.status, 0, passResult.stderr);
      assert.match(passResult.stdout, /P3:PASS/);
    },
  );
});

test('P4 probe catches 1-hop helper forwarding into enabled/ReaderActionAccessibility and hasDestination in outer chrome bars (isolated CLI)', () => {
  withFixture(
    {
      'entry/src/main/ets/features/reading/ui/SampleControl.ets': [
        'struct SampleControl {',
        '  private interactionEnabled: boolean = true;',
        '  private canProceed(): boolean { return this.interactionEnabled; }',
        '  build() {',
        "    Button('Go').enabled(this.canProceed());",
        "    Column().attributeModifier(new ReaderActionAccessibility('Next', this.canProceed(), false));",
        '  }',
        '}',
      ].join('\n'),
      'entry/src/main/ets/ui/chrome/AppTopBar.ets': [
        'struct AppTopBar {',
        '  private hasDestination: boolean = false;',
        '  private showTitle(): boolean { return !this.hasDestination; }',
        '  build() { Row() {} }',
        '}',
      ].join('\n'),
    },
    (dir) => {
      const failResult = runProbeCli(dir, 'p4');
      assert.equal(failResult.status, 1, failResult.stderr);
      assert.ok(
        failResult.stderr.includes('.enabled(this.canProceed()) via 1-hop helper(s) canProceed[interactionEnabled]'),
        failResult.stderr,
      );
      assert.ok(
        failResult.stderr.includes('ReaderActionAccessibility(this.canProceed()) via 1-hop helper(s) canProceed[interactionEnabled]'),
        failResult.stderr,
      );
      assert.match(failResult.stderr, /outer chrome bar consumes transient hasDestination/);

      writeFileSync(
        join(dir, 'entry/src/main/ets/features/reading/ui/SampleControl.ets'),
        [
          'struct SampleControl {',
          '  private itemReady: boolean = true;',
          '  private canProceed(): boolean { return this.itemReady; }',
          '  build() {',
          "    Button('Go').enabled(this.canProceed());",
          "    Column().attributeModifier(new ReaderActionAccessibility('Next', this.canProceed(), false));",
          '  }',
          '}',
        ].join('\n'),
      );
      writeFileSync(
        join(dir, 'entry/src/main/ets/ui/chrome/AppTopBar.ets'),
        [
          'struct AppTopBar {',
          '  private showRootActions: boolean = true;',
          '  private showTitle(): boolean { return this.showRootActions; }',
          '  build() { Row() {} }',
          '}',
        ].join('\n'),
      );
      const passResult = runProbeCli(dir, 'p4');
      assert.equal(passResult.status, 0, passResult.stderr);
      assert.match(passResult.stdout, /P4:PASS/);
    },
  );
});
