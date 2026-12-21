import assert from 'node:assert/strict';
import { test } from 'node:test';
import { journeyFocusWindow, layoutReceiptProblem, matchesVmEnvironment, nativeInputMethodVisible,
  observedLayoutFeaturesProblem, sizeBudgetReceiptProblem, vmJourneyMatrix } from './vm-journey-evidence.mjs';

test('matrix requires the provisioned 1.75x font size and narrow window', () => {
  const [profile] = vmJourneyMatrix({ 'font-scale': '1.75', window: 'narrow' });
  const environment = { fontScale: 1.75, widthVp: 320, heightVp: 708, reducedMotion: false, material: 'native' };
  assert.deepEqual(matchesVmEnvironment(profile, { scheme: 'day', environment }), []);
  assert.deepEqual(matchesVmEnvironment(profile, { scheme: 'day', environment: { ...environment, fontScale: 1.6 } }),
    ['系统字号需要对应配置的 VM 或真机']);
  assert.deepEqual(matchesVmEnvironment(profile, { scheme: 'day', environment: { ...environment, widthVp: 365.7 } }),
    ['窗口尺寸需要对应配置的 VM 或真机']);
});

test('an input method window is detected independently of the Reader window', () => {
  const reader = { attributes: { bundleName: 'io.reader.minliny', abilityName: 'EntryAbility' } };
  const systemBar = { attributes: { bundleName: 'com.ohos.sceneboard' } };
  const keyboard = { attributes: { type: 'root', visible: 'true', bundleName: 'com.huawei.hmos.inputmethod' } };
  const hiddenKeyboard = { attributes: { ...keyboard.attributes, visible: 'false' } };
  assert.equal(nativeInputMethodVisible({ children: [reader, systemBar, keyboard] }), true);
  assert.equal(nativeInputMethodVisible({ children: [reader, systemBar, hiddenKeyboard] }), false);
});

const footerRule = 'source.batchFooterGeometry';
const fontRule = 'source.footerFontBudget';
const footerBudget = { required: [footerRule], largeFont: fontRule };
const passedAudit = (...ids) => ({ status: 'PASS', checks: ids.map(id => ({ id, passed: true })) });

test('R12 checkpoints require the native rule and the named source geometry proof', () => {
  const outcome = { requiredRules: ['R12', 'R13'] };
  const native = {
    status: 'measured', violations: [], missing: [], observedRules: ['R12', 'R13'], nativeAudit: { complete: true },
  };
  assert.equal(layoutReceiptProblem(native, outcome), '');
  assert.match(layoutReceiptProblem({ ...native, observedRules: ['R13'] }, outcome), /缺少要求的 R 规则/);
  assert.match(layoutReceiptProblem({ ...native, nativeAudit: { complete: false } }, outcome), /原生树扫描/);

  const environment = { fontScale: 1, density: 3.5 };
  assert.equal(sizeBudgetReceiptProblem(passedAudit(footerRule), footerBudget, environment), '');
  assert.match(sizeBudgetReceiptProblem(passedAudit('source.footerGeometry'), footerBudget, environment), /source.batchFooterGeometry/);
  assert.match(sizeBudgetReceiptProblem({ status: 'UNSUPPORTED', checks: [] }, footerBudget, environment), /source.batchFooterGeometry/);
  const groupBudget = { required: ['readerControl.quickContentGroup', 'readerControl.quickToDockDeadGap'] };
  const strokePendingAudit = {
    status: 'UNSUPPORTED',
    checks: [
      { id: 'readerControl.quickContentGroup', passed: true, verification: 'UNVERIFIED' },
      { id: 'readerControl.quickToDockDeadGap', passed: true },
    ],
    pendingRules: ['readerControl.quickContentGroup.stroke'],
  };
  assert.equal(sizeBudgetReceiptProblem(strokePendingAudit, groupBudget, { ...environment, hasScreenCapture: true }), '');
  assert.match(sizeBudgetReceiptProblem(strokePendingAudit, groupBudget, { ...environment, hasScreenCapture: false }),
    /readerControl\.quickContentGroup\.stroke/);
  assert.match(sizeBudgetReceiptProblem(strokePendingAudit, footerBudget, { ...environment, hasScreenCapture: true }),
    /source\.batchFooterGeometry/);
  assert.match(sizeBudgetReceiptProblem({
    status: 'UNSUPPORTED',
    checks: groupBudget.required.map(id => ({ id, passed: true })),
    pendingRules: ['readerControl.quickContentGroup'],
  }, groupBudget, { ...environment, hasScreenCapture: true }), /readerControl\.quickContentGroup/);
  assert.match(sizeBudgetReceiptProblem({
    status: 'UNSUPPORTED',
    checks: [],
    pendingRules: ['readerControl.quickContentGroup.stroke'],
  }, groupBudget, { ...environment, hasScreenCapture: true }), /readerControl\.quickContentGroup/);
  assert.match(sizeBudgetReceiptProblem({
    status: 'FAIL',
    checks: [],
    violations: [{ label: '共框对齐', actual: 'lifted 11.1vp' }],
  }, footerBudget, environment), /尺寸预算违规.*共框对齐/);
});

test('large-type checkpoints require the font budget, current observed scale and native density', () => {
  for (const expectedFontScale of ['1.6', '2.0']) {
    const fontScale = Number(expectedFontScale);
    const environment = { fontScale, expectedFontScale, density: 3.5 };
    const audit = passedAudit(footerRule, fontRule);
    assert.equal(sizeBudgetReceiptProblem(audit, footerBudget, environment), '');
    assert.match(sizeBudgetReceiptProblem(passedAudit(footerRule), footerBudget, environment), /source.footerFontBudget/);
    assert.match(sizeBudgetReceiptProblem(audit, footerBudget, { ...environment, fontScale: 1 }), /采样字号/);
    assert.match(sizeBudgetReceiptProblem(audit, footerBudget, { ...environment, fontScale: undefined }), /原生字号/);
    assert.match(sizeBudgetReceiptProblem(audit, footerBudget, { ...environment, density: undefined }), /窗口密度/);
  }
});

test('foreground proof uses only the validated focused window and preserves its identity', () => {
  const desktop = 'SCBDesktop1    0 1 34 1 0 0 9 0 [0 0 1280 2400]';
  const reader = 'minliny1       0 1 45 1 0 0 10 0 [0 0 1280 2400]';
  const lock = 'SCBScreenLock1 0 1 46 2110 0 0 11 0 [0 0 1280 2400]';
  const describeFocus = (...ids) => [desktop, reader, lock, ...ids.map(id => `Focus window: ${id}`)].join('\n');
  assert.deepEqual(journeyFocusWindow(describeFocus(34)), { id: '34', kind: 'desktop' });
  assert.deepEqual(journeyFocusWindow(describeFocus(45)), { id: '45', kind: 'reader' });
  assert.equal(journeyFocusWindow(describeFocus(46)), undefined);
  assert.equal(journeyFocusWindow(describeFocus(47)), undefined);
  assert.equal(journeyFocusWindow(describeFocus(34, 45)), undefined);
  assert.equal(journeyFocusWindow(`${desktop}\n${describeFocus(34)}`), undefined);
  assert.deepEqual(journeyFocusWindow(`SCBDesktop1 0 1 45 junk\n${describeFocus(45)}`),
    { id: '45', kind: 'reader' });
  assert.deepEqual(journeyFocusWindow(`minliny1 0 1 34 junk\n${describeFocus(34)}`),
    { id: '34', kind: 'desktop' });
});

test('observedLayoutFeaturesProblem witnesses transient inline features and rejects failures or gaps', () => {
  const inline = { id: 'source-switch-detail-inline', state: 'pass', detail: 'inline switching owned by reader-source-drawer:2:3:0' };
  const settled = { status: 'measured', violations: [], missing: [], nativeAudit: { complete: true }, features: [] };
  assert.equal(observedLayoutFeaturesProblem([{ ...settled, features: [inline] }, settled], ['source-switch-detail-inline']), '');
  assert.match(observedLayoutFeaturesProblem([settled], ['source-switch-detail-inline']), /未在当前步骤帧中观测到/);
  assert.match(observedLayoutFeaturesProblem([{ ...settled, status: 'incomplete', features: [inline] }],
    ['source-switch-detail-inline']), /未在当前步骤帧中观测到/);
  assert.match(observedLayoutFeaturesProblem([{ ...settled, nativeAudit: { complete: false }, features: [inline] }],
    ['source-switch-detail-inline']), /未在当前步骤帧中观测到/);
  assert.match(observedLayoutFeaturesProblem([{ ...settled, frameScanTruncated: true, features: [inline] }],
    ['source-switch-detail-inline']), /未在当前步骤帧中观测到/);
  assert.match(observedLayoutFeaturesProblem([{ ...settled, missing: ['R9'], features: [inline] }],
    ['source-switch-detail-inline']), /存在违规或缺失/);
  assert.match(observedLayoutFeaturesProblem([{ ...settled, missingCount: 1, features: [inline] }],
    ['source-switch-detail-inline']), /存在违规或缺失/);
  assert.match(observedLayoutFeaturesProblem([{ ...settled, missingTruncated: true, features: [inline] }],
    ['source-switch-detail-inline']), /存在违规或缺失/);
  assert.match(observedLayoutFeaturesProblem([{ ...settled, features: [{ ...inline, state: 'fail' }] }],
    ['source-switch-detail-inline']), /存在违规或缺失/);
  assert.match(observedLayoutFeaturesProblem([{ ...settled, violations: [{ rule: 'R14', nodeId: inline.id }], features: [inline] }],
    ['source-switch-detail-inline']), /存在违规或缺失/);
});

test('the first automatic turn must leave the paused chapter and visibly reach its immediate successor', async () => {
  const { firstChapterAdvanceProblem } = await import('./vm-journey-evidence.mjs');
  const frame = (chapterIndex, bodyVisible = true) => ({ nodes: [{ chapterIndex, visible: true, bodyVisible }] });
  const turn = (from, to) => ({ frames: [frame(from), frame(to)] });
  assert.equal(firstChapterAdvanceProblem([turn(4, 5), turn(5, 6)], 4), '');
  assert.equal(firstChapterAdvanceProblem([turn(4, 5)], undefined), '');
  for (const reports of [[turn(4, 4)], [turn(4, 6)], [turn(3, 4), turn(4, 5)],
    [{ frames: [frame(4), frame(5, false)] }], [{ frames: [frame(4), frame(5), frame(4)] }]]) {
    assert.match(firstChapterAdvanceProblem(reports, 4), /下一章/);
  }
});

test('a filmed chapter must finish sampling before layout and keep failures from both reads', async () => {
  const { chapterFilmstripSample, matchingTransitions } = await import('./vm-journey-evidence.mjs');
  const turn = { kind: 'chapter', subject: 'reader-chapter-local' };
  const old = { ...turn, sequence: 3 };
  const bad = { ...turn, sequence: 4, status: 'incomplete' };
  const good = { ...turn, sequence: 5, status: 'measured' };
  const lateBad = { ...bad, sequence: 6 };
  const start = (sample, expectations = [turn]) => chapterFilmstripSample(expectations, 3, async (requests, mark) => {
    assert.equal(mark, 3);
    assert.deepEqual(requests, expectations);
    return sample;
  });
  await assert.rejects(start(undefined), /跨章.*超时/);
  assert.equal(await start(undefined, [{ kind: 'surface' }]), undefined);
  const early = await start({ reports: [old, bad] });
  const late = [good, lateBad];
  assert.throws(() => matchingTransitions([{ ...good, sequence: 4 }], 3, turn, early), /状态发生变化/);
  assert.deepEqual(matchingTransitions(late, 3, turn, early), [bad, good, lateBad]);
  assert.deepEqual(matchingTransitions([old, bad, good], 3, turn, early), [bad, good]);
  assert.deepEqual(matchingTransitions([lateBad], 3, turn, await start({ reports: [good] })), [good, lateBad]);
});
