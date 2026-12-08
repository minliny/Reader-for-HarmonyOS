import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReaderFormFieldTextSync } from '../../entry/src/main/ets/common/ReaderFormFieldTextSync.ts';

test('ReaderFormFieldTextSync ignores delayed/coalesced echoes of native typing without resetting TextInput', () => {
  const sync = new ReaderFormFieldTextSync();
  assert.equal(sync.reset(''), '');

  // Rapid native typing ("Rea...") while @Prop echoes arrive out-of-step/coalesced.
  assert.equal(sync.acceptNativeChange('R'), true);
  assert.equal(sync.acceptNativeChange('Re'), true);
  assert.equal(sync.acceptNativeChange('Rea'), true);
  assert.equal(sync.acceptNativeChange('Read'), true);

  // Coalesced echo skipping 'R' and 'Re', arriving at 'Rea' while native already typed 'Read':
  assert.equal(sync.reconcileExternalText('Rea'), false);
  // Final echo catching up to 'Read':
  assert.equal(sync.reconcileExternalText('Read'), false);
});

test('ReaderFormFieldTextSync supports backspace to previous char without mistaking delayed echo for reset', () => {
  const sync = new ReaderFormFieldTextSync();
  sync.reset('');

  assert.equal(sync.acceptNativeChange('a'), true);
  assert.equal(sync.acceptNativeChange('ab'), true);
  assert.equal(sync.acceptNativeChange('a'), true);

  // Delayed first echo 'a' consumes index 0; 'ab' consumes index 1; second 'a' consumes index 2.
  assert.equal(sync.reconcileExternalText('a'), false);
  assert.equal(sync.reconcileExternalText('ab'), false);
  assert.equal(sync.reconcileExternalText('a'), false);
});

test('ReaderFormFieldTextSync accepts genuine programmatic reset and parent-side sanitization', () => {
  const sync = new ReaderFormFieldTextSync();
  sync.reset('initial');

  assert.equal(sync.acceptNativeChange('1a'), true);
  // Parent strips 'a' -> '1' instead of echoing '1a': must reconcile back to TextInput.
  assert.equal(sync.reconcileExternalText('1'), true);

  // Parent clears field back to '':
  assert.equal(sync.reconcileExternalText(''), true);
  // Duplicate idle prop update of '':
  assert.equal(sync.reconcileExternalText(''), false);
});

test('ReaderFormFieldTextSync recovers on settled same-frame parent rejection or X->Y->X reset and duplicate-value echo', () => {
  const sync = new ReaderFormFieldTextSync();
  sync.reset('abc');

  assert.equal(sync.acceptNativeChange('abcd'), true);
  assert.equal(sync.hasPendingEchoes(), true);
  // Parent rejected 'abcd' so settled @Prop stays 'abc' without @Watch firing:
  assert.equal(sync.reconcileSettledExternalText('abc'), true);
  assert.equal(sync.hasPendingEchoes(), false);

  // Subsequent rapid edit + backspace settled to 'a' drains pending echoes so later 'ab' succeeds:
  sync.reset('');
  assert.equal(sync.acceptNativeChange('a'), true);
  assert.equal(sync.acceptNativeChange('ab'), true);
  assert.equal(sync.acceptNativeChange('a'), true);
  assert.equal(sync.reconcileSettledExternalText('a'), false);
  assert.equal(sync.hasPendingEchoes(), false);
  assert.equal(sync.reconcileExternalText('ab'), true);
});

test('ReaderFormField and ReaderSearchField keep non-@State latestText synced without $$ two-way binding', async () => {
  const { readFileSync } = await import('node:fs');
  for (const rel of [
    '../../entry/src/main/ets/ui/controls/ReaderFormField.ets',
    '../../entry/src/main/ets/ui/controls/ReaderSearchField.ets',
  ]) {
    const source = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.match(source, /private\s+latestText\s*:\s*string\s*=/);
    assert.doesNotMatch(source, /@State\s+private\s+(?:controlledText|latestText)/);
    assert.match(source, /this\.textSync\.acceptNativeChange\(/);
    assert.match(source, /this\.textSync\.reconcileSettledExternalText\(/);
    assert.doesNotMatch(source, /\$\$this\./);
  }
});
