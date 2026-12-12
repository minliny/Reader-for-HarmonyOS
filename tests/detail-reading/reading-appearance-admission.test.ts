import assert from 'node:assert/strict';
import test from 'node:test';
import { commitReadingAppearance, loadReadingAppearance, ReadingAppearanceRevision } from '../../entry/src/main/ets/features/reading/application/ReadingAppearanceAdmission';
import {
  createDefaultReaderAppearanceSnapshot,
  ReaderCustomFontDescriptor,
  resolveMeasuredReaderAppearanceSnapshot,
  setReaderAppearanceFont,
  setReaderAppearanceFontOrder,
  stepReaderAppearanceMetric,
  type ReaderAppearanceSnapshot,
} from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceState';
import { ReaderAppearanceCommit, ReaderAppearanceStore, type ReaderAppearanceChange, type ReaderAppearanceChangeGuard } from '../../entry/src/main/ets/features/reading/application/ReaderAppearanceStore';
import { classifyReaderAppearanceUpdate } from '../../entry/src/main/ets/features/reading/ui/ReaderAppearanceRenderStyle';

function makeStore(initial: ReaderAppearanceSnapshot) {
  let snapshot = initial;
  const saved = Promise.resolve();
  return {
    async load() { return snapshot; },
    current() { return snapshot; },
    set(next: ReaderAppearanceSnapshot) { snapshot = next; },
    async update(change: ReaderAppearanceChange, guard: ReaderAppearanceChangeGuard) {
      if (!guard(snapshot)) return undefined;
      snapshot = change(snapshot);
      return new ReaderAppearanceCommit(1, saved);
    },
    flush() { return saved; },
  };
}

test('font readiness restarts when the shared font changes before admission', async () => {
  const before = createDefaultReaderAppearanceSnapshot();
  const later = setReaderAppearanceFont(before, 'sans');
  const store = makeStore(before);
  const events: string[] = [];
  await loadReadingAppearance(store, () => events.push('refresh'), {
    current: () => true,
    async prepareFont(snapshot) {
      events.push(snapshot.font);
      if (snapshot === before) store.set(later);
    },
    async registerCustomFont() { assert.fail('unexpected custom registration'); },
    admit(snapshot) { assert.equal(snapshot, later); events.push('admit'); },
    observeSave() { events.push('observe'); },
    loadFailed(error) { assert.fail(error); },
  });
  assert.deepEqual(events, ['refresh', 'serif', 'sans', 'admit', 'observe']);
});

test('an unavailable persisted custom font saves the fallback before admitting it', async () => {
  const initial: ReaderAppearanceSnapshot = {
    ...createDefaultReaderAppearanceSnapshot(),
    font: 'custom',
    customFont: new ReaderCustomFontDescriptor('Test', 'ReaderTestFont', '/test/reader.ttf', 'a'.repeat(64)),
  };
  const store = makeStore(initial);
  const events: string[] = [];
  await loadReadingAppearance(store, () => events.push('refresh'), {
    current: () => true,
    async prepareFont(snapshot) { events.push(snapshot.font); },
    async registerCustomFont(snapshot) {
      assert.equal(snapshot, initial);
      events.push('register');
      return false;
    },
    admit(snapshot) { assert.equal(snapshot.font, 'serif'); events.push('admit'); },
    observeSave() { events.push('observe'); },
    loadFailed(error) { assert.fail(error); },
  });
  assert.deepEqual(events, ['refresh', 'custom', 'register', 'observe', 'serif', 'admit', 'observe']);
});

test('a retired mutation keeps observing its accepted save without publishing the view', async () => {
  const store = makeStore(createDefaultReaderAppearanceSnapshot());
  const saved = Promise.resolve();
  let current = true;
  const events: string[] = [];
  const result = await commitReadingAppearance(store, async inputCurrent => {
    assert.equal(inputCurrent(), true);
    return new ReaderAppearanceCommit(1, saved);
  }, {
    inputCurrent: () => current,
    acceptedCurrent: () => current,
    async prepareFont() { current = false; events.push('prepare'); },
    admit() { assert.fail('retired reading view must remain unchanged'); },
    observeSave(operation) { assert.equal(operation, saved); events.push('observe'); },
    mutationFailed(error) { assert.fail(error); },
  });
  assert.equal(result, undefined);
  assert.deepEqual(events, ['observe', 'prepare']);
});

test('a newer unaccepted control input cannot suppress an accepted shared appearance', async () => {
  const before = createDefaultReaderAppearanceSnapshot();
  const larger = stepReaderAppearanceMetric(before, 'fontSize', 1);
  const store = makeStore(before);
  let inputCurrent = true;
  const admitted: ReaderAppearanceSnapshot[] = [];
  const result = await commitReadingAppearance(store, current => store.update(() => larger, current), {
    inputCurrent: () => inputCurrent,
    acceptedCurrent: revision => revision === 1,
    async prepareFont() { inputCurrent = false; },
    admit(snapshot) { admitted.push(snapshot); },
    observeSave() {},
    mutationFailed(error) { assert.fail(error); },
  });
  assert.equal(result, undefined);
  assert.deepEqual(admitted, [larger]);
});

test('new colors apply to an already measured page without changing measured spacing', () => {
  const measured = createDefaultReaderAppearanceSnapshot();
  const current: ReaderAppearanceSnapshot = { ...measured, activeTheme: 'night', fontSize: 30 };
  const projected = resolveMeasuredReaderAppearanceSnapshot(measured, current);
  assert.equal(projected.activeTheme, 'night');
  assert.equal(projected.fontSize, measured.fontSize);
  assert.equal(resolveMeasuredReaderAppearanceSnapshot(measured, measured), measured);
});

test('the reader skips its accepted revision during synchronous publication and reloads the next external choice', async () => {
  const store = new ReaderAppearanceStore({
    async load() { return createDefaultReaderAppearanceSnapshot(); },
    async save() {},
  });
  await store.load();
  const revision = new ReadingAppearanceRevision();
  const reloaded: number[] = [];
  store.subscribe((_snapshot, value) => {
    if (revision.shouldReload(value)) reloaded.push(value);
  });

  const own = await store.change(snapshot => stepReaderAppearanceMetric(snapshot, 'fontSize', 1),
    undefined, value => revision.acceptLocal(value));
  assert.equal(own?.revision, 1);
  assert.deepEqual(reloaded, [0]);
  assert.equal(revision.shouldReload(1), false);

  const noOp = await store.change(snapshot => snapshot, undefined, value => revision.acceptLocal(value));
  assert.equal(noOp?.revision, 1);
  await store.change(snapshot => ({ ...snapshot, activeTheme: 'night' }));
  assert.deepEqual(reloaded, [0, 2]);
  await store.flush();
});

test('theme and font-order changes keep pagination and type size requires exactly one reflow', () => {
  const before = createDefaultReaderAppearanceSnapshot();
  const theme: ReaderAppearanceSnapshot = { ...before, activeTheme: 'night' };
  const ordered = setReaderAppearanceFontOrder(theme, theme.fontOrder.slice().reverse());
  const larger = stepReaderAppearanceMetric(ordered, 'fontSize', 1);

  assert.deepEqual([
    classifyReaderAppearanceUpdate(before, theme),
    classifyReaderAppearanceUpdate(theme, ordered),
    classifyReaderAppearanceUpdate(ordered, larger),
    classifyReaderAppearanceUpdate(larger, larger),
  ], ['palette', 'controls', 'layout', 'controls']);
  assert.equal(classifyReaderAppearanceUpdate(before, setReaderAppearanceFont(before, 'sans')), 'layout');
  assert.equal(classifyReaderAppearanceUpdate(before, stepReaderAppearanceMetric(before, 'pageMarginOffset', 1)), 'layout');
  assert.equal(classifyReaderAppearanceUpdate(before, stepReaderAppearanceMetric(before, 'lineHeightMultiplier', 1)), 'layout');
});
