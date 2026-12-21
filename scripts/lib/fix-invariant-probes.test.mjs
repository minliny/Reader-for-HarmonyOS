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

function runProbeCli(dir, probe, baselinePath = 'none', extraArgs = []) {
  return spawnSync(
    process.execPath,
    [PROBE_CLI, '--root', dir, '--probe', probe, '--baseline', baselinePath, ...extraArgs],
    { encoding: 'utf8' },
  );
}

test('real repository passes P1-P4 without exceptions for canonicalMeasuredPageRequest or nextIdentity', () => {
  const baseline = JSON.parse(readFileSync(DEFAULT_FIX_INVARIANT_BASELINE_PATH, 'utf8'));
  for (const id of [
    'entry/src/main/ets/features/reading/ui/ReaderPhysicalPaginationOwner.ts#ReaderPhysicalPaginationOwner.canonicalMeasuredPageRequest',
    'entry/src/main/ets/app/diagnostics/ReaderUIVerificationProbe.ts#ReaderUIVerificationProbe.nextIdentity',
  ]) {
    assert.equal(baseline.orphanProductionExports.includes(id), false, id);
  }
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

test('P1 distinguishes a method read from unrelated local variables on either side', () => {
  withFixture({
    'entry/src/main/ets/Owner.ts': 'export class Owner { hasFailure(): boolean { return true; } }',
    'entry/src/main/ets/Main.ts': 'export const ready = true;',
    'tests/local.test.ts': 'const hasFailure = false; if (hasFailure) throw new Error();',
  }, dir => {
    const local = runProbeCli(dir, 'p1');
    assert.equal(local.status, 0, local.stderr);
    assert.match(local.stdout, /P1:PASS/);

    for (const read of ['subject?.hasFailure()', 'subject["hasFailure"]()', 'const { hasFailure: call } = subject; call()']) {
      writeFileSync(join(dir, 'entry/src/main/ets/Main.ts'), 'export const ready = true;');
      writeFileSync(join(dir, 'tests/local.test.ts'),
        "import { Owner as Item } from '../entry/src/main/ets/Owner'; const subject = new Item(); " + read);
      const direct = runProbeCli(dir, 'p1');
      assert.equal(direct.status, 1, read + direct.stderr);
      assert.match(direct.stderr, /Owner\.hasFailure/);
      writeFileSync(join(dir, 'entry/src/main/ets/Main.ts'), 'const hasFailure = false; export const ready = !hasFailure;');
      const normal = runProbeCli(dir, 'p1', 'none', ['--json']);
      assert.equal(normal.status, 0, normal.stderr);
      assert.deepEqual(JSON.parse(normal.stdout).results[0].ambiguousMethods.map(hit => hit.symbol), ['Owner.hasFailure']);
      const unused = runProbeCli(dir, 'p1', 'none', ['--strict-baseline']);
      assert.equal(unused.status, 1, read + unused.stderr);
      assert.match(unused.stderr, /Owner\.hasFailure/);
    }
    writeFileSync(join(dir, 'entry/src/main/ets/Main.ts'),
      "import { Owner } from './Owner'; export const ready = new Owner()['hasFailure']();");
    const wired = runProbeCli(dir, 'p1', 'none', ['--strict-baseline']);
    assert.equal(wired.status, 0, wired.stderr);
    assert.match(wired.stdout, /P1:PASS/);
  });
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

test('P2 handles cross-closure revision(), default/local BookshelfFlowGateway, and exempts contentKind manga', () => {
  withFixture(
    {
      'entry/src/main/ets/CrossClosure.ts': [
        'export class EntryHost {',
        '  run(runtime: any, context: any) {',
        '    const revision = context.revision();',
        '    return runtime.prepare(async (current: () => boolean) => {',
        '      const gw = new BookshelfFlowGateway(runtime);',
        '      const shelf = await gw.loadAll(current);',
        '      if (shelf?.projectionRevision !== revision) return undefined;',
        '      return shelf;',
        '    });',
        '  }',
        '}',
      ].join('\n'),
      'entry/src/main/ets/MangaFiltered.ts': [
        'export class MangaHost {',
        '  async run(host: any, binding: any) {',
        '    const revision = binding.revision();',
        "    const shelf = await host.gateway({ readingState: 'all', sourceKind: 'all', contentKind: 'manga' }, true).loadAll(() => true);",
        '    if (shelf?.projectionRevision !== revision) return;',
        '  }',
        '}',
      ].join('\n'),
    },
    (dir) => {
      const result = runProbeCli(dir, 'p2');
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /CrossClosure\.ts#EntryHost\.run/);
      assert.doesNotMatch(result.stderr, /MangaFiltered\.ts/);
    },
  );
});

test('P3 catches shorthand { signature } via local binding and ignores this.signature = signature cache pattern', () => {
  withFixture(
    {
      'entry/src/main/ets/ShorthandRow.ts': [
        'export function makeRow(title: string, navigation: number) {',
        '  const signature = JSON.stringify([title, navigation]);',
        '  return { id: title, signature };',
        '}',
      ].join('\n'),
      'entry/src/main/ets/HydratorCache.ts': [
        'export class HydratorCache {',
        "  private signature: string = '';",
        '  update(navigation: number) {',
        '    const signature = JSON.stringify([navigation]);',
        '    if (signature !== this.signature) this.signature = signature;',
        '  }',
        '}',
      ].join('\n'),
    },
    (dir) => {
      const result = runProbeCli(dir, 'p3');
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /ShorthandRow\.ts#makeRow/);
      assert.doesNotMatch(result.stderr, /HydratorCache\.ts/);
    },
  );
});

test('P4 isolates helpers per struct/class so same-named @Prop field in sibling struct is not flagged', () => {
  withFixture(
    {
      'entry/src/main/ets/features/reading/ui/TwoStructs.ets': [
        'struct SafeRow {',
        '  @Prop actionable: boolean = true;',
        "  build() { Button('Safe').enabled(this.actionable); }",
        '}',
        'struct UnsafeHost {',
        '  private interactionEnabled: boolean = true;',
        '  private actionable(): boolean { return this.interactionEnabled; }',
        "  build() { Button('Unsafe').enabled(this.actionable()); }",
        '}',
      ].join('\n'),
    },
    (dir) => {
      const result = runProbeCli(dir, 'p4');
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /TwoStructs\.ets:8 .*enabled\(this\.actionable\(\)\)/);
      assert.doesNotMatch(result.stderr, /TwoStructs\.ets:3/);
    },
  );
});

test('strict-baseline rejects stale headroom while default mode allows monotonic tightening', () => {
  withFixture(
    {
      'entry/src/main/ets/Rows.ts': [
        'export function makeRow(title: string) {',
        '  return { id: title, signature: JSON.stringify([title]) };',
        '}',
      ].join('\n'),
      'baseline.json': JSON.stringify({
        maxDetailUrlBookId: 1,
        transientSignatureKeyExceptions: ['entry/src/main/ets/Rows.ts#makeRow'],
      }),
    },
    (dir) => {
      const baselinePath = join(dir, 'baseline.json');
      const monotonic = runProbeCli(dir, 'all', baselinePath, ['--json']);
      assert.equal(monotonic.status, 0, monotonic.stderr);
      const monotonicJson = JSON.parse(monotonic.stdout);
      assert.equal(monotonicJson.ok, true);
      assert.equal(monotonicJson.headroom, 2);
      assert.deepEqual(monotonicJson.staleBaselineEntries, ['entry/src/main/ets/Rows.ts#makeRow']);

      const strict = runProbeCli(dir, 'all', baselinePath, ['--strict-baseline']);
      assert.equal(strict.status, 1, strict.stdout);
      assert.match(strict.stderr, /unused ratchet headroom 1/);
      assert.match(strict.stderr, /P3 stale baseline entry not observed: entry\/src\/main\/ets\/Rows\.ts#makeRow/);
    },
  );
});

test('P1 exempts UIAbility lifecycle methods only when UIAbility is imported from HarmonyOS SDK modules', () => {
  withFixture(
    {
      'entry/src/main/ets/KitAbility.ets': [
        "import { UIAbility } from '@kit.AbilityKit';",
        'export class KitAbility extends UIAbility {',
        '  onWindowStageRestore(): void {}',
        '}',
      ].join('\n'),
      'entry/src/main/ets/AliasedKitAbility.ets': [
        "import { UIAbility as BaseAbility } from '@kit.AbilityKit';",
        'export class AliasedKitAbility extends BaseAbility {',
        '  onWindowStageCreate(): void {}',
        '}',
      ].join('\n'),
      'entry/src/main/ets/DefaultOhosAbility.ets': [
        "import HarmonyAbility from '@ohos.app.ability.UIAbility';",
        'export class DefaultOhosAbility extends HarmonyAbility {',
        '  onWindowStageDestroy(): void {}',
        '}',
      ].join('\n'),
      'entry/src/main/ets/FakeAbility.ts': [
        'class UIAbility {}',
        'export class FakeAbility extends UIAbility {',
        '  onCreate(): void {}',
        '}',
      ].join('\n'),
      'entry/src/main/ets/FakeImportedBase.ts': 'export class UIAbility {}',
      'entry/src/main/ets/FakeImportedAbility.ts': [
        "import { UIAbility } from './FakeImportedBase';",
        'export class FakeImportedAbility extends UIAbility {',
        '  onDestroy(): void {}',
        '}',
      ].join('\n'),
      'tests/abilities.test.ts': [
        "import { KitAbility } from '../entry/src/main/ets/KitAbility';",
        "import { AliasedKitAbility } from '../entry/src/main/ets/AliasedKitAbility';",
        "import { DefaultOhosAbility } from '../entry/src/main/ets/DefaultOhosAbility';",
        "import { FakeAbility } from '../entry/src/main/ets/FakeAbility';",
        "import { FakeImportedAbility } from '../entry/src/main/ets/FakeImportedAbility';",
        'new KitAbility().onWindowStageRestore();',
        'new AliasedKitAbility().onWindowStageCreate();',
        'new DefaultOhosAbility().onWindowStageDestroy();',
        'new FakeAbility().onCreate();',
        'new FakeImportedAbility().onDestroy();',
      ].join('\n'),
    },
    (dir) => {
      const result = runProbeCli(dir, 'p1', 'none', ['--json']);
      assert.equal(result.status, 1, result.stderr);
      const observed = JSON.parse(result.stdout).results[0].observed.map(item => item.symbol).sort();
      assert.deepEqual(observed, ['FakeAbility.onCreate', 'FakeImportedAbility.onDestroy']);
    },
  );
});
