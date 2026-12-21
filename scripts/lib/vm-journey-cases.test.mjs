import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commonLayoutFrame, findForbiddenJourneyNodes, matchingNodes } from '../vm-journeys.mjs';
import { applyVmJourneyProfile, checkPublicSourceReport, journeys, readerTopBarEdgesAligned, sourceSwitchJourneys } from './vm-journey-cases.mjs';

test('reader top bar evidence requires two visible 44vp actions contained by their edge slots', () => {
  const frames = { density: 3.5, back: [112, 164, 266, 318], more: [1014, 164, 1168, 318],
    leading: [112, 164, 266, 318], trailing: [870, 164, 1168, 318] };
  assert.equal(readerTopBarEdgesAligned(frames), true);
  assert.equal(readerTopBarEdgesAligned({ ...frames, more: [1014, 165, 1168, 319] }), true);
  assert.equal(readerTopBarEdgesAligned({ ...frames, more: [1014, 164, 1168, 284] }), false);
  assert.equal(readerTopBarEdgesAligned({ ...frames, more: [1014, 169, 1168, 323] }), false);
  assert.equal(readerTopBarEdgesAligned({ ...frames, leading: [112, 164, 200, 318] }), false);
  assert.equal(readerTopBarEdgesAligned({ ...frames, trailing: [1080, 164, 1168, 318] }), false);
  assert.equal(readerTopBarEdgesAligned({ ...frames, back: [112, 164, 238, 290], more: [1042, 164, 1168, 290] }), false);
  assert.equal(readerTopBarEdgesAligned({ ...frames, more: undefined }), false);
  assert.equal(readerTopBarEdgesAligned({ ...frames, density: undefined }), false);
});

test('the native timer row cannot extend past an enclosing scroll viewport', () => {
  const actions = [{ id: 'timer' }, { id: 'more' }];
  const node = (type, bounds, children = []) => ({
    attributes: { type, bounds, origBounds: bounds, visible: 'true' }, children,
  });
  const buttons = actions.map((action, index) => ({
    attributes: { ...action, type: 'Button', bounds: index === 0 ? '[12,49][40,58]' : '[50,49][88,58]' },
  }));
  const layout = type => node('Stack', '[0,0][100,100]', [
    node('Scroll', '[0,0][100,60]', [node(type, '[10,45][90,70]', buttons)]),
  ]);
  const clipped = { visible: [10, 45, 90, 60], natural: [10, 45, 90, 70] };
  assert.deepEqual(commonLayoutFrame(layout('Flex'), actions), clipped);
  assert.deepEqual(commonLayoutFrame(layout('Row'), actions), clipped);
});

test('native action visibility must use the action and its scroll viewport, including after a scroll', () => {
  const action = { id: 'timer', within: { type: 'Scroll', id: 'reader-control-module-tts' } };
  const layout = (bounds, origBounds) => ({
    attributes: { type: 'Scroll', id: action.within.id, bounds: '[0,0][100,60]' },
    children: [{ attributes: { id: 'timer', type: 'Button', bounds, origBounds } }],
  });
  const natural = [12, 35, 40, 55];
  assert.deepEqual(commonLayoutFrame(layout('[12,35][40,45]', '[12,35][40,55]'), [action]),
    { visible: [12, 35, 40, 45], natural });
  assert.deepEqual(commonLayoutFrame(layout('[12,35][40,55]', '[12,35][40,55]'), [action]),
    { visible: natural, natural });
  assert.equal(commonLayoutFrame(layout('[12,65][40,85]', '[12,65][40,85]'), [action]), undefined);
});

const shelfActionId = label => `reader-detail-shelf-action:${label}`;
const shelfActionNode = (label, enabled) => ({
  attributes: { type: 'Button', id: shelfActionId(label), enabled: String(enabled),
    visible: 'true', bounds: '[1070,2580][1224,2734]' },
});

function expectJ2ShelfAction(outcome, action, phase) {
  const native = { attributes: { bounds: '[0,0][1280,2832]' }, children: action ? [action] : [] };
  const selectors = outcome.all.filter(target => typeof target.id === 'string' &&
    target.id.startsWith(shelfActionId('')));
  assert.equal(selectors.length, 1, `J2 must verify native shelf membership ${phase}`);
  assert.equal(matchingNodes(native, selectors[0]).length, 1, `Unexpected native shelf action ${phase}`);
}

test('J2-reader requires its own full-screen wait before B, not just a progress button', async () => {
  const run = async frame => {
    const steps = [];
    await sourceSwitchJourneys['J2-reader']({
      profile: {}, has: selector => selector.id !== 'reader-reading-interaction-host-continuous',
      input() {}, observedReadingMode() {}, key() {}, note() {},
      value: () => 'reader-source-close:2:3:0',
      visibleFrame: target => target.id === 'reader-reading-stage' ? [0, 137, 1280, 2832] : frame,
      tap(_name, _target, outcome) { steps.push(outcome); },
      wait(_name, outcome) { steps.push(outcome); },
    });
    const settled = steps.findIndex(step => step.all?.some(target => target.text === '书源已切换'));
    assert.ok(settled > 0);
    const wait = steps[settled - 1];
    const panel = wait.all.find(target => target.type === 'Stack' && target.id?.test?.('reader-source-progress:2:3:0:status'));
    assert.ok(panel && !panel.id.test('reader-source-progress:2:8:0:status'));
    assert.ok(wait.screenCapture && wait.modalOpen);
    const containsWait = (texts, id = 'reader-source-progress:2:3:0:status') => {
      const bounds = '[0,0][1280,2832]';
      const root = { attributes: { type: 'Stack', id, bounds, accessibilityText: '正在切换书源 ReaderNovelB' },
        children: texts.map(text => ({ attributes: { type: 'Text', text, bounds } })) };
      return wait.all.every(t => matchingNodes(root, t).length > 0);
    };
    assert.equal(containsWait([]), false);
    assert.equal(containsWait(['正在切换书源', 'ReaderNovelA']), false);
    assert.equal(containsWait(['正在切换书源', 'ReaderNovelB']), true);
    assert.ok(steps[settled].none.some(target => target.id?.test?.('reader-source-progress:2:3:0')));
  };
  await run([0, 137, 1280, 2832]);
  await assert.rejects(run([0, 513, 1280, 2832]), /全屏/);
  await assert.rejects(run(undefined), /全屏/);
});

test('J2-picker witnesses actual search progress twice and requires it to end on stop', async () => {
  const actions = [];
  await sourceSwitchJourneys['J2-picker']({
    profile: {}, has: () => true, input() {}, wait() {}, externalCoverage() {}, note() {},
    value: () => 'reader-source-close:2:3:0',
    environment: () => ({ fontScale: 1 }), density: () => 3.5, visibleFrame: () => [879, 583, 1091, 695],
    tap(_name, target, outcome) {
      if (target.label === '重查' || target.label === '停止') actions.push({ target, outcome });
    },
  });
  assert.deepEqual(actions.map(({ target }) => target.label), ['重查', '停止', '重查']);
  for (const { target, outcome } of actions) {
    const match = selector => selector.text?.test?.('9/12 · 已找到 1 个书源') && selector.within;
    assert.ok(target.within);
    assert.ok((target.label === '停止' ? outcome.none : outcome.all).some(match));
  }
});

async function runJ2Switch(pendingAction, finalizedAction, candidateBelowFold = false, forbiddenPhase = '') {
  const routes = [];
  const externalCoverage = [];
  let drawerTransitions = 0;
  let drawerFilmstrips = 0;
  let inlineFeatures = 0;
  let switchedToB = false;
  let clearedSearch = false;
  let candidateVisible = !candidateBelowFold;
  let candidateSwipes = 0;
  const isCandidate = selector => selector.label instanceof RegExp &&
    ['ReaderNovelA', 'ReaderNovelB'].some(name => selector.label.source.includes(name));
  const ui = {
    profile: {},
    scheme: () => 'day',
    assertProfile() {},
    observedReadingMode() {},
    externalCoverage(step, reason) { externalCoverage.push({ step, reason }); },
    environment: () => ({ nativeChrome: false, widthVp: 390, fontScale: 1 }),
    value: (selector, attribute = 'text') => {
      if (attribute === 'id' && selector.id instanceof RegExp && selector.id.source.includes('reader-source-close')) {
        return 'reader-source-close:2:3:0';
      }
      return undefined;
    },
    has: selector => {
      if (isCandidate(selector)) return candidateVisible;
      if (selector.text === 'ReaderNovelA') return !switchedToB;
      if (selector.type === 'List') return selector.within?.nearestContaining !== undefined;
      if (selector.id?.toString?.().includes('reader-control-entry')) return false;
      return true;
    },
    async wait(_description, outcome) {
      assert.equal(outcome.transition, undefined, 'static wait step must not demand mount transition');
    },
    async input() {},
    scrollPosition: () => String(candidateVisible),
    async swipe(_description, viewport, direction) {
      assert.equal(viewport.type, 'List');
      assert.match('reader-source-drawer:2:3:0', viewport.within.id);
      assert.match('reader-source-close:2:3:0', viewport.within.nearestContaining.id);
      assert.equal(direction, 'up');
      candidateVisible = true;
      candidateSwipes++;
    },
    async tap(description, selector, outcome) {
      const key = String(selector.id ?? selector.label ?? selector.text ?? 'unknown');
      routes.push({ action: key, route: outcome.route });
      if (selector.id instanceof RegExp && selector.id.source.includes('detail-source')) {
        assert.deepEqual(outcome.transition, { kind: 'surface', action: 'mount', subject: 'source-switch-drawer', rules: ['T1'] },
          `J2 must assert drawer mount transition on ${description}`);
        drawerTransitions++;
        if (outcome.filmstrip) drawerFilmstrips++;
      }
      if (description.startsWith('重新打开换源')) {
        assert.ok(outcome.all.every(ui.has), 'the candidate is not yet within the drawer viewport');
      }
      if (description.startsWith('再次打开换源')) candidateVisible = true;
      if (isCandidate(selector)) {
        assert.ok(candidateVisible);
        switchedToB = true;
        assert.equal(outcome.route, 'detail');
        expectJ2ShelfAction(outcome, pendingAction, 'before reading');
        assert.deepEqual(outcome.observedFeatures, ['source-switch-detail-inline'],
          `J2 must witness native inline switching on ${description}`);
        inlineFeatures++;
        if (selector.label.source.includes('ReaderNovelB')) {
          assert.ok(outcome.forbidObserved.some(target => target.id instanceof RegExp &&
            target.id.source === '^reader-source-progress:'), 'J2 must forbid full-screen source progress overlay');
          assert.equal(outcome.forbidObserved.some(target =>
            target.notWithin?.id instanceof RegExp && target.notWithin.id.source === '^reader-transition-bounded:\\d+$'),
          false, 'J2 must not exclude outside-drawer switching using shared reader-transition-bounded ID');
          const switchingScope2 = {
            attributes: { type: 'Column', id: 'reader-source-detail-switching:2', visible: 'true',
              bounds: '[100,100][420,180]' },
          };
          const switchingScope1 = {
            attributes: { type: 'Column', id: 'reader-source-detail-switching:1', visible: 'true',
              bounds: '[100,100][420,180]' },
          };
          const switchingMalformed = {
            attributes: { type: 'Column', id: 'reader-source-detail-switching:bad', visible: 'true',
              bounds: '[100,100][420,180]' },
          };
          const ownClose = {
            attributes: { type: 'Button', id: 'reader-source-close:2:3:0', visible: 'true',
              bounds: '[1100,120][1180,200]' },
          };
          const unrelatedBounded = {
            attributes: { type: 'Column', id: 'reader-transition-bounded:8', visible: 'true',
              bounds: '[0,90][1280,2832]' },
            children: forbiddenPhase === 'unrelated-bounded-surface' ? [switchingScope2] : [],
          };
          const drawerChildren = [];
          if (forbiddenPhase !== 'missing-close-anchor') drawerChildren.push(ownClose);
          if (forbiddenPhase === 'mismatched-scope') drawerChildren.push(switchingScope1);
          else if (forbiddenPhase === 'malformed-scope') drawerChildren.push(switchingMalformed);
          else if (!['outside-drawer', 'unrelated-bounded-surface'].includes(forbiddenPhase)) drawerChildren.push(switchingScope2);
          const ownDrawer = {
            attributes: { type: 'Column', id: 'reader-source-drawer:2:3:0', visible: 'true',
              bounds: '[0,90][1280,2832]' },
            children: drawerChildren,
          };
          const frame = { attributes: { bounds: '[0,0][1280,2832]' },
            children: forbiddenPhase === 'outside-drawer' ? [unrelatedBounded, ownDrawer, switchingScope2] :
              [unrelatedBounded, ownDrawer] };
          assert.deepEqual(findForbiddenJourneyNodes(frame, outcome.forbidObserved), [],
            'unexpected outside-drawer detail switching overlay');
          assert.ok(outcome.all.some(target => target.text === '详情已切换至 ReaderNovelB'));
          assert.ok(outcome.all.some(target => target.text === 'ReaderNovelB' && target.within?.type === 'Scroll'));
          assert.ok(outcome.none.some(target => target.id instanceof RegExp && target.id.source === '^reader-source-close:'));
          assert.equal(outcome.modalOpen, false);
        }
        if (forbiddenPhase === 'detail') {
          const frame = { attributes: { bounds: '[0,0][1280,2832]' }, children: [{ attributes: {
            type: 'Text', id: 'reader-source-progress:1:1:0:status', visible: 'true', bounds: '[100,100][420,180]',
          } }] };
          assert.deepEqual(findForbiddenJourneyNodes(frame, outcome.forbidObserved), [], 'unexpected full-screen progress in detail');
        }
      } else if (selector.id === 'reader-detail-primary-action') {
        assert.equal(switchedToB, true);
        assert.equal(outcome.route, 'reading');
        assert.ok(outcome.all.some(target => target.text === 'ReaderNovelB 验证正文 1。' &&
          target.within?.id === 'reader-reading-stage'), 'primary entry must assert the exact source and chapter body');
        if (forbiddenPhase === 'reading' || forbiddenPhase === 'reading-progress') {
          const caption = forbiddenPhase === 'reading' ? '书源已切换' : '正在切换书源';
          const frame = { attributes: { bounds: '[0,0][1280,2832]' }, children: [{ attributes: {
            type: 'Text', text: caption, visible: 'true', bounds: '[216,2455][444,2525]',
          } }] };
          assert.deepEqual(findForbiddenJourneyNodes(frame, outcome.forbidObserved), [], `unexpected ${caption} on entering reader`);
        }
      } else if (description.startsWith('从详情目录打开新书源第二章')) {
        assert.equal(outcome.route, 'reading');
        for (const content of ['第二章 校验', 'ReaderNovelA 验证正文 2。']) {
          assert.ok(outcome.all.some(target => target.text === content &&
            target.within?.id === 'reader-reading-stage'), 'directory entry must assert chapter and body inside the real reader');
        }
        if (forbiddenPhase === 'directory-reading') {
          const frame = { attributes: { bounds: '[0,0][1280,2832]' }, children: [{ attributes: {
            type: 'Text', text: '正在切换书源', visible: 'true', bounds: '[216,2455][444,2525]',
          } }] };
          assert.deepEqual(findForbiddenJourneyNodes(frame, outcome.forbidObserved), [], 'unexpected source switch on directory entry');
        }
      }
      if (selector.within && selector.type === 'Button') {
        clearedSearch = true;
      }
    },
    async key(_description, _key, outcome) {
      routes.push({ action: 'Back', route: outcome.route });
      if (outcome.route === 'detail') expectJ2ShelfAction(outcome, finalizedAction, 'after reading');
    },
  };
  await journeys.J2(ui);
  const altIndex = routes.findIndex(r => r.action.includes('ReaderNovelB'));
  assert.ok(altIndex >= 0);
  assert.equal(routes[altIndex].route, 'detail');
  assert.deepEqual(routes[altIndex + 1], { action: shelfActionId('移除书架'), route: 'detail' });
  assert.deepEqual(routes[altIndex + 2], { action: 'reader-detail-primary-action', route: 'reading' });
  assert.ok(routes.some(row => row.route === 'directory' && row.action.includes('reader-detail-directory')));
  const directoryReading = routes.findIndex(row => row.route === 'reading' && row.action === '第二章 校验');
  assert.ok(directoryReading >= 0);
  assert.deepEqual(routes.slice(directoryReading + 1, directoryReading + 3), [
    { action: 'Back', route: 'directory' }, { action: 'Back', route: 'detail' },
  ]);
  assert.equal(clearedSearch, true);
  assert.equal(candidateSwipes, Number(candidateBelowFold));
  assert.equal(drawerTransitions, 3, 'J2 must verify drawer mount transition on open and reopens');
  assert.ok(drawerFilmstrips >= 1, 'J2 must capture drawer mount transition filmstrip');
  assert.equal(inlineFeatures, 2, 'J2 must verify inline switching frame audit on both switches');
  assert.equal(externalCoverage.some(entry => entry.step === '换源等待过程逐帧采集'), false,
    'J2 must verify switching transition natively instead of deferring to externalCoverage');
}

test('J2 verifies the detail removal action remains available before and after first reading', async () => {
  await runJ2Switch(shelfActionNode('移除书架', true), shelfActionNode('移除书架', true));
});

test('J2 rejects missing or incorrect pending membership and a still-disabled finalized action', async () => {
  const finalized = shelfActionNode('移除书架', true);
  for (const pending of [undefined, shelfActionNode('加入书架', true), shelfActionNode('移除书架', false)]) {
    await assert.rejects(runJ2Switch(pending, finalized), /Unexpected native shelf action before reading/);
  }
  await assert.rejects(runJ2Switch(finalized, shelfActionNode('移除书架', false)), /Unexpected native shelf action after reading/);
});

test('J2 reveals the real alternative in the reopened native source list when large text puts it below the fold', async () => {
  await runJ2Switch(shelfActionNode('移除书架', true), shelfActionNode('移除书架', true), true);
});

test('J2 flags a sampled full-screen detail overlay and a repeated reading notification', async () => {
  const finalized = shelfActionNode('移除书架', true);
  await assert.rejects(runJ2Switch(finalized, finalized, false, 'detail'), /unexpected full-screen progress in detail/);
  await assert.rejects(runJ2Switch(finalized, finalized, false, 'outside-drawer'), /unexpected outside-drawer detail switching overlay/);
  await assert.rejects(runJ2Switch(finalized, finalized, false, 'unrelated-bounded-surface'), /unexpected outside-drawer detail switching overlay/);
  await assert.rejects(runJ2Switch(finalized, finalized, false, 'mismatched-scope'), /unexpected outside-drawer detail switching overlay/);
  await assert.rejects(runJ2Switch(finalized, finalized, false, 'malformed-scope'), /unexpected outside-drawer detail switching overlay/);
  await assert.rejects(runJ2Switch(finalized, finalized, false, 'missing-close-anchor'), /unexpected outside-drawer detail switching overlay/);
  await assert.rejects(runJ2Switch(finalized, finalized, false, 'reading'), /unexpected 书源已切换 on entering reader/);
  await assert.rejects(runJ2Switch(finalized, finalized, false, 'reading-progress'), /unexpected 正在切换书源 on entering reader/);
  await assert.rejects(runJ2Switch(finalized, finalized, false, 'directory-reading'), /unexpected source switch on directory entry/);
});

test('J2 and J5 keep scrolling for the offscreen shelf title at large font sizes', async () => {
  for (const journey of [journeys.J2, journeys.J5]) {
    for (const fontScale of [1, 1.75, 2]) {
      const sighting = new Error('verified native shelf title');
      const requiredSwipes = fontScale === 1 ? 3 : 11;
      let offset = 0;
      const ui = {
        environment: () => ({ fontScale }),
        scrollPosition: () => String(offset),
        has: selector => selector.text !== 'ReaderShelfNovel' || offset >= requiredSwipes,
        async swipe(_description, viewport, direction) {
          assert.match('reader.bookshelf.viewport:0', viewport.id);
          offset += direction === 'up' ? 1 : -1;
        },
        async wait(_description, outcome) {
          if (!outcome.all.some(selector => selector.text === 'ReaderShelfNovel')) return;
          assert.ok(outcome.all.every(ui.has), 'the original shelf title is still offscreen');
          throw sighting;
        },
      };
      await assert.rejects(journey(ui), failure => failure === sighting);
      assert.equal(offset, requiredSwipes);
    }
  }
});

test('an unchanged shelf viewport ends each directional search without skipping the missing-title assertion', async () => {
  const swipeDirections = [];
  const missing = new Error('required shelf title missing');
  let offset = 0;
  const ui = {
    environment: () => ({ fontScale: 2 }),
    scrollPosition: () => String(offset),
    has: selector => selector.text !== 'ReaderShelfNovel',
    async swipe(_description, _viewport, direction) {
      swipeDirections.push(direction);
      offset = direction === 'up' ? Math.min(1, offset + 1) : Math.max(0, offset - 1);
    },
    async wait(_description, outcome) {
      if (!outcome.all.every(ui.has)) throw missing;
    },
  };
  await assert.rejects(journeys.J2(ui), failure => failure === missing);
  assert.deepEqual(swipeDirections, ['up', 'up', 'down', 'down']);
});

test('J10 swipes the native chapter list and reverses direction to recover chapter 2', async () => {
  const chapterTwo = '第二章 测试编号 02';
  const chapterThree = '第三章 测试编号 03';
  const chapterList = { type: 'List', within: { id: 'reader-control-module-directory' } };
  const sighting = new Error('verified selectable local chapter');
  const swipeDirections = [];
  let firstVisible = 3;
  const ui = {
    profile: {},
    environment: () => ({ fontScale: 2 }),
    scrollPosition(viewport) {
      assert.deepEqual(viewport, chapterList);
      return String(firstVisible);
    },
    has(selector) {
      if (selector.type === 'List') return false;
      if (selector.within?.id === 'reader-control-motion-topbar') return false;
      if (!Array.isArray(selector.within)) return true;
      if (selector.text === chapterTwo) return firstVisible <= 2;
      if (selector.text === chapterThree) return firstVisible <= 3;
      return true;
    },
    observedReadingMode() {},
    async swipe(_description, viewport, direction) {
      swipeDirections.push(direction);
      if (viewport.type !== 'List') return; // The outer Scroll misses the chapter list's gesture lane.
      assert.deepEqual(viewport, chapterList);
      firstVisible = direction === 'up' ? Math.min(19, firstVisible + 2) : Math.max(1, firstVisible - 2);
    },
    async wait(_description, outcome) {
      assert.ok((outcome.all ?? []).every(ui.has), 'the two directory anchors must be visible');
    },
    async tap(_description, selector, outcome) {
      if (selector.text !== chapterTwo) return;
      assert.ok(ui.has(selector));
      assert.equal(outcome.route, 'reading');
      assert.equal(outcome.modalOpen, false);
      assert.deepEqual(outcome.transition.rules, ['T4']);
      throw sighting;
    },
  };
  await assert.rejects(journeys.J10(ui), failure => failure === sighting);
  assert.deepEqual(swipeDirections, [...Array(9).fill('up'), ...Array(9).fill('down')]);
});

test('J9 resets from chapter 32 to chapter 2 before opening TTS controls', async () => {
  const chapterTwo = '第二章 测试编号 02';
  const chapterThree = '第三章 测试编号 03';
  const chapterList = { type: 'List', within: { id: 'reader-control-module-directory' } };
  const enteredTts = new Error('entered tts after resetting to chapter 2');
  const swipeDirections = [];
  let firstVisible = 31;
  let switchedToChapterTwo = false;
  const ui = {
    profile: {},
    environment: () => ({ fontScale: 1 }),
    scrollPosition(viewport) {
      assert.deepEqual(viewport, chapterList);
      return String(firstVisible);
    },
    has(selector) {
      if (selector.type === 'List') return false;
      if (!Array.isArray(selector.within)) return true;
      if (selector.text === chapterTwo) return firstVisible <= 2;
      if (selector.text === chapterThree) return firstVisible <= 3;
      return true;
    },
    observedReadingMode() {},
    async swipe(_description, viewport, direction) {
      swipeDirections.push(direction);
      assert.deepEqual(viewport, chapterList);
      firstVisible = direction === 'up' ? Math.min(31, firstVisible + 6) : Math.max(1, firstVisible - 6);
    },
    async wait(_description, outcome) {
      assert.ok((outcome.all ?? []).every(ui.has), 'the two directory anchors must be visible');
    },
    async tap(_description, selector, outcome) {
      if (selector.text === chapterTwo) {
        assert.equal(outcome.route, 'reading');
        assert.equal(outcome.modalOpen, false);
        assert.ok(outcome.all.some(target => target.text === chapterTwo && target.within?.id === 'reader-reading-stage'));
        assert.ok(outcome.all.some(target => target.text instanceof RegExp && target.text.test('第 02 个检查位置')));
        assert.ok(outcome.none.some(target => target.id === 'reader-control-module-directory'));
        switchedToChapterTwo = true;
      } else if (selector.id === 'reader-control-entry-tts') {
        assert.equal(switchedToChapterTwo, true);
        throw enteredTts;
      }
    },
  };
  await assert.rejects(journeys.J9(ui), failure => failure === enteredTts);
  assert.deepEqual(swipeDirections, ['up', ...Array(5).fill('down')]);
});

test('J11 returns from reordered font cards to the native font-size row above them', async () => {
  const verified = new Error('original font size restored and native typography section revealed');
  const sizeId = 'reader-control-appearance-metric-value-fontSize';
  const steps = [];
  let drags = 0;
  let headerVisible = true;
  let size = '18';
  let detailsOpened = false;
  let layoutVisible = false;
  const isTypography = selector => selector.id === sizeId ||
    /^reader-control-appearance-metric-step-fontSize-/u.test(String(selector.id)) || selector.text === '字号';
  const ui = {
    profile: {},
    scheme: () => 'night',
    environment: () => ({ fontScale: 1.75 }),
    has: selector => selector.id !== 'reader-reading-interaction-host-continuous' &&
      (!isTypography(selector) || headerVisible) && (selector.text !== '排版' || layoutVisible),
    scrollPosition: viewport => String(viewport.id === 'reader-control-module-appearance-details' ? layoutVisible : headerVisible),
    value(selector, attribute) {
      if (selector.id === sizeId) return headerVisible ? size : undefined;
      if (selector.id === 'reader-control-module-appearance') return '[104,1518][1176,2326]';
      if (['reader-control-font-system', 'reader-control-font-serif'].includes(selector.id)) {
        assert.ok(['bounds', 'origBounds'].includes(attribute));
        return selector.id.endsWith('system') ? '[156,1918][628,2094]' : '[652,1918][1124,2094]';
      }
      return undefined;
    },
    observedReadingMode() {},
    externalCoverage() {},
    async key() {},
    async drag() {
      drags++;
      if (drags === 2) headerVisible = false;
    },
    async swipe(_description, viewport, direction) {
      steps.push(direction);
      if (viewport.id === 'reader-control-module-appearance-details') {
        assert.equal(detailsOpened, true);
        assert.equal(direction, 'up');
        layoutVisible = true;
      } else {
        assert.equal(viewport.id, 'reader-control-module-appearance');
        if (direction === 'down') headerVisible = true;
      }
    },
    async wait(_description, outcome) {
      assert.ok(outcome.all.every(ui.has));
      if (outcome.all.some(selector => selector.id === sizeId)) {
        assert.equal(outcome.all.filter(isTypography).length, 4);
      }
      const layout = outcome.all.find(selector => selector.text === '排版');
      if (layout) {
        assert.equal(size, '18');
        assert.equal(layout.within.id, 'reader-control-module-appearance-details');
        assert.equal(outcome.modalOpen, true);
        throw verified;
      }
    },
    async tap(_description, selector, outcome) {
      if (String(selector.id).endsWith('fontSize-plus')) {
        assert.equal(headerVisible, true);
        assert.equal(outcome.none.find(target => target.id === sizeId).text, '18');
        size = '19';
      } else if (String(selector.id).endsWith('fontSize-minus')) {
        assert.equal(size, '19');
        size = '18';
        assert.equal(outcome.all.find(target => target.id === sizeId).text, size);
      } else if (selector.id === 'reader-control-appearance-more') {
        detailsOpened = true;
        assert.ok(outcome.all.every(ui.has), 'the typography title is still below the native viewport');
      }
    },
    block(message) { throw Error(message); },
  };
  await assert.rejects(journeys.J11(ui), failure => failure === verified);
  assert.deepEqual(steps, ['down', 'up']);
});

test('the licenses journey scrolls a native About row clear of the bottom tabs before tapping it', async () => {
  for (const scenario of ['scrolls', 'stalled', 'leading rail']) {
    const opened = new Error('about opened with the original licenses action');
    const scrollMoves = scenario === 'scrolls';
    const leadingRail = scenario === 'leading rail';
    let shifted = 0;
    let swipes = 0;
    const ui = {
      has: () => true,
      environment: () => ({ nativeChrome: true, fontScale: 1.75, widthVp: 320 }),
      scrollPosition: () => String(shifted),
      visibleFrame(selector) {
        if (selector.type === 'Tabs') return leadingRail ? [0, 137, 160, 2832] : [159, 2398, 1119, 2832];
        if (selector.label === '关于 Reader') {
          if (leadingRail) return [220, 2410, 1212, 2618];
          return [[68, 2683, 1212, 2832], [68, 2294, 1212, 2501], [68, 2220, 1212, 2428]][shifted];
        }
        return undefined;
      },
      value(selector, attribute) {
        assert.equal(selector.label, '关于 Reader');
        assert.equal(attribute, 'origBounds');
        if (leadingRail) return '[220,2410][1212,2618]';
        return ['[68,2683][1212,2891]', '[68,2294][1212,2501]', '[68,2220][1212,2428]'][shifted];
      },
      async wait() {},
      async swipe(_description, viewport, direction) {
        assert.equal(viewport.type, 'Scroll');
        assert.equal(direction, 'up');
        swipes++;
        if (scrollMoves) shifted++;
      },
      async tap(_description, selector, outcome) {
        if (selector.label !== '关于 Reader') return;
        assert.equal(shifted, leadingRail ? 0 : 2, 'the native tap center is still covered by tabs');
        assert.equal(outcome.route, 'settings');
        assert.equal(outcome.all[0].label, '查看开源许可与声明');
        throw opened;
      },
    };
    await assert.rejects(journeys.J7(ui), scrollMoves || leadingRail ? failure => failure === opened : /无法在底栏外定位/u);
    assert.equal(swipes, leadingRail ? 0 : scrollMoves ? 2 : 1);
  }
});

test('J6 proves Back closes the drawer, hides the toolbar in reading, then exits to detail', async () => {
  const backSteps = [];
  const ui = {
    has: () => true,
    async wait() {},
    async tap() {},
    async input() {},
    async slideTo() {},
    async key(_description, key, outcome) {
      assert.equal(key, 'Back');
      backSteps.push(outcome);
    },
  };
  await journeys.J6(ui);
  assert.deepEqual(backSteps.map(step => [step.route, step.modalOpen]),
    [['reading', false], ['reading', false], ['detail', false]]);
  const [drawerClosed, toolbarHidden, detail] = backSteps;
  assert.ok(drawerClosed.all.some(selector => selector.id?.test?.('reader-source-trigger:"manga-source"]')));
  assert.ok(toolbarHidden.all.some(selector => selector.id?.test?.('reader-source-trigger:comic-a,"reader-body"]')));
  assert.ok(toolbarHidden.none.some(selector => selector.id?.test?.('reader-source-trigger:"manga-source"]')));
  assert.ok(toolbarHidden.none.some(selector => selector.id === 'reader-manga-page-slider'));
  assert.ok(detail.all.some(selector => selector.text === 'ReaderComic'));
  assert.ok(detail.all.some(selector => selector.id === 'reader-detail-primary-action' && selector.enabled === 'true'));
});

test('J7 requires only the chrome rules and title placement supported by the observed environment', async () => {
  for (const [nativeChrome, widthVp, fontScale, within, discoverRules] of [
    [true, 599, 1, { type: 'Scroll' }, ['R5']],
    [true, 600, 1, undefined, ['R5']],
    [false, 320, 1, undefined, ['R1', 'R2', 'R3', 'R4']],
    [false, 320, 0.85, undefined, ['R1', 'R2', 'R4']],
  ]) {
    const reachedSettings = new Error('captured Settings expectation');
    const ui = {
      environment: () => ({ nativeChrome, widthVp, fontScale }),
      has: () => true,
      async wait() {},
      async tap(_description, _selector, outcome) {
        if (outcome.route === 'discover') assert.deepEqual(outcome.requiredRules, discoverRules);
        if (outcome.route !== 'settings') return;
        assert.equal(outcome.all[0].text, '设置');
        assert.deepEqual(outcome.all[0].within, within);
        assert.deepEqual(outcome.requiredRules, ['R12', 'R13']);
        throw reachedSettings;
      },
    };
    await assert.rejects(journeys.J7(ui), failure => failure === reachedSettings);
  }
});

test('J13 requires native keyboard admission before it verifies dock recovery', async () => {
  const imports = { id: 'reader-source-v9-import' };
  const field = { type: 'TextInput', enabled: 'true', within: imports };
  const parse = { id: 'reader-source-v9-import-parse' };
  const restored = new Error('source import dock recovered');
  let enteredLink = false;
  const ui = {
    has: () => true,
    environment: () => ({ fontScale: 1 }),
    async tap() {},
    async wait() {},
    async inputSourceUrl(_description, selector, outcome) {
      assert.deepEqual(selector, field);
      assert.equal(outcome.keyboardVisible, true);
      assert.deepEqual(outcome.all, [imports, field]);
      assert.deepEqual(outcome.none, [parse]);
      enteredLink = true;
    },
    async key(_description, key, outcome) {
      if (!enteredLink) return;
      assert.equal(key, 'Back');
      assert.equal(outcome.keyboardVisible, false);
      assert.deepEqual(outcome.all, [imports, field, { ...parse, enabled: 'true' }]);
      assert.deepEqual(outcome.requiredRules, ['R8']);
      throw restored;
    },
  };
  await assert.rejects(journeys.J13(ui), error => error === restored);
});

async function cancelSourceBatchSelection({ overflow, inMenu = true, omitButtonLabel = false, changeMenuItem = () => {} }) {
  const batchAll = 'reader-source-batch-all';
  const trailingMenu = 'reader-secondary-trailing-menu';
  const node = (type, attributes = {}, children = []) =>
    ({ attributes: { type, bounds: '[0,0][320,708]', visible: 'true', ...attributes }, children });
  const button = (id, label, attributes = {}) => node('Button', {
    id, enabled: 'true', clickable: 'true', ...attributes,
  }, label ? [node('Text', { text: label })] : []);
  const menuItem = node('Option', { enabled: 'true', clickable: 'true', text: '取消全选' });
  changeMenuItem(menuItem);
  const menu = inMenu ? node('MenuWrapper', {}, [
    node('Menu', {}, [node('Scroll', {}, [node('Column', {}, [menuItem])])]),
  ]) : menuItem;
  const snapshot = (selected, action, popup) => node('root', {}, [
    button('reader-source-batch-cancel', '取消'),
    node('Text', { text: selected ? '已选 15 项' : '已选 0 项' }),
    action,
    node('List', { id: 'reader-source-content' }, [
      button('reader-source-batch-row:https://v9-import.reader-journeys.invalid', 'ReaderJourneyImportV9',
        { checked: String(selected), selected: 'false' }),
    ]),
    node('Column', { id: 'reader-source-footer' }, [
      button('reader-source-batch-delete', '删除', { enabled: String(selected), clickable: String(selected) }),
    ]),
    ...(popup ? [popup] : []),
  ]);
  // The 2.0x native dump replaces the direct action with the trailing menu after selecting.
  const empty = snapshot(false, button(batchAll, omitButtonLabel ? '' : '全选'));
  const selected = overflow ? snapshot(true, button(trailingMenu)) : snapshot(true, button(batchAll, omitButtonLabel ? '' : '取消全选'));
  const frames = overflow ? [empty, selected, snapshot(true, button(trailingMenu), menu), empty] : [empty, selected, empty];
  const targets = overflow ? [batchAll, trailingMenu, 'Option'] : [batchAll, batchAll];
  const cancelled = new Error('source batch selection cancelled');
  let step = -1;
  const has = selector => step < 0 ? selector.id !== 'reader-source-v9-check-run' :
    matchingNodes(frames[step], selector).length > 0;
  const check = (description, outcome) => {
    assert.equal(outcome.route, 'source');
    assert.ok((outcome.all ?? []).every(has) && (outcome.none ?? []).every(selector => !has(selector)) &&
      (outcome.any === undefined || outcome.any.some(has)), description);
  };
  const ui = {
    has,
    environment: () => ({ fontScale: overflow ? 2 : 1 }),
    value: (selector, attribute) => step < 0 ? 'true' :
      matchingNodes(frames[step], selector)[0]?.attrs[attribute],
    block: message => assert.fail(message),
    async wait(description, outcome) {
      if (step >= 0) check(description, outcome);
    },
    async key() {},
    async inputSourceUrl() {},
    defer() {},
    async tap(description, selector, outcome) {
      if (step < 0) {
        if (description.startsWith('进入批量管理')) {
          step = 0;
          check(description, outcome);
        }
        return;
      }
      const matches = matchingNodes(frames[step], selector);
      assert.equal(matches.length, 1, description);
      assert.equal(matches[0].attrs.id ?? matches[0].attrs.type, targets[step]);
      step += 1;
      check(description, outcome);
      if (step === frames.length - 1) {
        assert.deepEqual(outcome.requiredRules, ['R12', 'R13']);
        if (overflow) {
          assert.ok(outcome.none.some(selector =>
            matchingNodes(frames[step - 1], selector).some(match => match.node === menuItem)),
          'the overflow action must go away after cancellation');
        }
        throw cancelled;
      }
    },
  };
  await assert.rejects(journeys.J13(ui), error => {
    if (error !== cancelled) throw error;
    return true;
  });
}

test('J13 cancels source batch selection through the native trailing menu at 2.0x', async () => {
  await cancelSourceBatchSelection({ overflow: true });
});

test('J13 cancels source batch selection directly when the button fits the title bar', async () => {
  await cancelSourceBatchSelection({ overflow: false });
  await cancelSourceBatchSelection({ overflow: false, omitButtonLabel: true });
});

test('J13 rejects the wrong or unavailable native cancellation item', async () => {
  for (const changeMenuItem of [
    item => { item.attributes.text = '取消'; },
    item => { item.attributes.enabled = 'false'; },
    item => { item.attributes.clickable = 'false'; },
    item => { item.attributes.type = 'Button'; },
  ]) {
    await assert.rejects(cancelSourceBatchSelection({ overflow: true, changeMenuItem }), /打开标题栏更多操作并核对取消全选/u);
  }
  await assert.rejects(cancelSourceBatchSelection({ overflow: true, inMenu: false }), /打开标题栏更多操作并核对取消全选/u);
});

test('J13 requires completed source evidence before revealing a clipped recheck action in the bottom sheet', async () => {
  const report = { id: 'reader-source-v9-check-sheet' };
  const start = { type: 'Button', id: 'reader-source-v9-check-run', enabled: 'true', label: '开始检测', within: report };
  const repeat = { ...start, label: '重新检测' };
  const sheetScroll = { type: 'Scroll', within: { id: /^reader-layout-overlay:bottom-sheet:\d+$/u } };
  const nestedList = { type: 'List', within: report };
  let submitted = false;
  let revealed = false;
  let checked = false;
  const ui = {
    keyboardVisible: () => false,
    environment: () => ({ fontScale: 1 }),
    scrollPosition: () => String(revealed),
    has: selector => {
      if (selector.type === 'Scroll') return !revealed;
      assert.deepEqual(selector, repeat);
      return revealed;
    },
    async tap(_description, selector, outcome) {
      assert.deepEqual(selector, start);
      assert.deepEqual(outcome.all, [report, { text: 'ReaderJourneyImportV9', within: report },
        { text: '失败 · 网络请求失败', within: report },
        { text: /^建议：/u, within: report },
        { label: /^展开技术细节 \(\d+\)$/u, type: 'Button', within: report }]);
      assert.deepEqual(outcome.none, [
        start,
        { text: 'fail · network', within: report },
        { text: /PUBLIC_FIXTURE_NETWORK_DISABLED$/u, within: report },
      ]);
      assert.equal(outcome.modalOpen, true);
      assert.deepEqual(outcome.requiredRules, ['R9', 'R10']);
      submitted = true;
    },
    async swipe(_description, scroll, direction, outcome, options) {
      assert.equal(submitted, true);
      assert.equal(revealed, false);
      assert.deepEqual(scroll, sheetScroll);
      assert.equal(direction, 'up');
      assert.deepEqual(outcome.all, [scroll]);
      assert.deepEqual(options.avoid, nestedList);
      revealed = true;
    },
    async wait(_description, outcome) {
      assert.equal(revealed, true);
      assert.deepEqual(outcome.all, [report, repeat]);
      assert.deepEqual(outcome.none, [start]);
      assert.equal(outcome.modalOpen, true);
      assert.deepEqual(outcome.requiredRules, ['R9', 'R10']);
      checked = true;
    },
  };
  await checkPublicSourceReport(ui, '仅检测受控公开样本并核对状态', 'ReaderJourneyImportV9');
  assert.equal(checked, true);
});

test('J13 verifies pinned bottom-sheet recheck directly when already visible', async () => {
  const report = { id: 'reader-source-v9-check-sheet' };
  const start = { type: 'Button', id: 'reader-source-v9-check-run', enabled: 'true', label: '开始检测', within: report };
  const repeat = { ...start, label: '重新检测' };
  let swiped = false;
  let waited = false;
  const ui = {
    keyboardVisible: () => false,
    has: selector => {
      assert.deepEqual(selector, repeat);
      return true;
    },
    async tap() {},
    async swipe() { swiped = true; },
    async wait(_description, outcome) {
      assert.deepEqual(outcome.all, [report, repeat]);
      assert.deepEqual(outcome.none, [start]);
      waited = true;
    },
  };
  await checkPublicSourceReport(ui, '仅检测受控公开样本并核对状态', 'ReaderJourneyImportV9');
  assert.equal(swiped, false);
  assert.equal(waited, true);
});

test('J13 dismisses an observed keyboard while keeping the source report open', async () => {
  const actions = [];
  const ui = {
    keyboardVisible: () => true,
    has: () => true,
    async tap() { actions.push('run'); },
    async key(_description, key, outcome) {
      assert.equal(key, 'Back');
      assert.equal(outcome.route, 'source');
      assert.equal(outcome.modalOpen, true);
      assert.equal(outcome.keyboardVisible, false);
      const report = { id: 'reader-source-v9-check-sheet' };
      assert.deepEqual(outcome.all, [report, {
        type: 'Button', id: 'reader-source-v9-check-run', enabled: 'true', label: '开始检测', within: report,
      }]);
      assert.deepEqual(outcome.requiredRules, ['R9', 'R10']);
      actions.push('dismiss keyboard');
    },
    async wait() { actions.push('verify recheck'); },
  };
  await checkPublicSourceReport(ui, '核对检测报告', 'ReaderJourneyImportV9');
  assert.deepEqual(actions, ['dismiss keyboard', 'run', 'verify recheck']);
});

test('the journey waits for render controls and toggles only the settings that need changing', async () => {
  const cases = [
    { material: 'native', nativeChecked: false, policy: 'performance', expectedTaps: ['Toggle', 'Button'] },
    { material: 'performance', nativeChecked: true, policy: 'quality', expectedTaps: ['Button'] },
    { material: 'performance', nativeChecked: true, policy: 'performance', expectedTaps: [] },
  ];
  for (const scenario of cases) {
    let checked = scenario.nativeChecked;
    let policy = scenario.policy;
    let renderActionReady = false;
    const taps = [];
    const ui = {
      profile: { material: scenario.material },
      has(selector) {
        if (selector.type !== 'Toggle') return true;
        return selector.checked === 'true' && selector.enabled === undefined && checked;
      },
      environment: () => ({ materialPolicy: policy }),
      async wait(_description, outcome) {
        if (outcome.all?.some(selector => selector.label === '渲染模式')) renderActionReady = true;
      },
      async tap(_description, selector, outcome) {
        if (selector.type === 'Toggle') {
          assert.equal(checked, false);
          checked = true;
          assert.ok(outcome.all.some(target => target.checked === 'true' && target.enabled === undefined));
          taps.push(selector.type);
        } else if (selector.label === '渲染模式') {
          assert.equal(renderActionReady, true);
          policy = policy === 'quality' ? 'performance' : 'quality';
          assert.equal(outcome.materialPolicy, policy);
          taps.push(selector.type);
        }
      },
      async key() {},
      assertProfile() {
        assert.equal(checked, true);
        assert.equal(policy, scenario.material === 'native' ? 'quality' : 'performance');
      },
    };
    await applyVmJourneyProfile(ui);
    assert.deepEqual(taps, scenario.expectedTaps);
  }
});

test('VM profile admission proves the original local title even when reading recency moves it offscreen', async () => {
  const local = 'Reader Phase 1 公共长目录';
  for (const fixturePresent of [true, false]) {
    let scroll = 0;
    let verified = false;
    let restored = false;
    let admitted = false;
    const missing = new Error('original local fixture missing');
    const ui = {
      profile: { fontScale: '2', window: 'narrow' },
      environment: () => ({ fontScale: 2, widthVp: 320 }),
      has: selector => selector.text !== local || (fixturePresent && scroll >= 2),
      scrollPosition: () => String(scroll),
      async wait(_description, outcome) {
        assert.ok(outcome.requiredRules.includes('R12') && outcome.requiredRules.includes('R13'));
        assert.ok(outcome.all.some(selector => selector.id?.includes?.('search-entry')));
        if (outcome.all.some(selector => selector.text === local)) {
          if (!outcome.all.every(ui.has)) throw missing;
          verified = true;
        }
      },
      async swipe(_description, viewport, direction) {
        assert.match('reader.bookshelf.viewport:0', viewport.id);
        scroll = direction === 'up' ? Math.min(3, scroll + 1) : Math.max(0, scroll - 1);
      },
      async tap(_description, selector, outcome) {
        assert.equal(selector.id, 'reader-main-tab-bookshelf');
        assert.ok(outcome.all.some(target => target.id === 'reader-bookshelf-view-cover'));
        assert.ok(verified);
        scroll = 0;
        restored = true;
      },
      assertProfile() {
        assert.equal(scroll, 0);
        assert.ok(verified && restored);
        admitted = true;
      },
    };
    if (fixturePresent) {
      await applyVmJourneyProfile(ui);
      assert.ok(admitted);
    } else {
      await assert.rejects(applyVmJourneyProfile(ui), failure => failure === missing);
      assert.ok(!admitted && !restored);
    }
  }
});

test('J5 accepts B3-B queued/downloading labels honestly and rejects stale/unrecognized labels', async () => {
  for (const mode of ['queued', 'downloading', 'queued-to-downloading', 'stale', 'stale-on-resume']) {
    const notes = [];
    const externals = [];
    let submitted = false;
    let resumed = false;
    let saved = false;
    const isRowText = (selector, label) => selector.text instanceof RegExp
      ? selector.text.test(label)
      : selector.text === label;
    const hasMatch = selector => {
      if (selector.id === 'reader-download:sheet-action:download') return true;
      if (selector.id instanceof RegExp && selector.id.source.includes('chapter-reading')) return saved;
      if (selector.within?.type === 'ListItem') {
        if (!submitted) return false;
        if (saved) return isRowText(selector, '已下载');
        if (mode === 'queued') return isRowText(selector, '等待中');
        if (mode === 'downloading') return isRowText(selector, '下载中');
        if (mode === 'queued-to-downloading') return isRowText(selector, resumed ? '下载中' : '等待中');
        if (mode === 'stale') return isRowText(selector, '排队中');
        if (mode === 'stale-on-resume') return isRowText(selector, resumed ? '排队中' : '等待中');
      }
      return true;
    };
    const ui = {
      profile: {},
      scheme: () => 'day',
      assertProfile() {},
      observedReadingMode() {},
      environment: () => ({ nativeChrome: false, widthVp: 390, fontScale: 1 }),
      note: (message, detail) => notes.push({ message, detail }),
      externalCoverage: (step, reason) => externals.push({ step, reason }),
      has: hasMatch,
      scrollPosition: () => '0',
      async key() {},
      async swipe() {},
      async wait(_desc, outcome) {
        if (outcome.all?.some(target => target.text === '已下载')) saved = true;
        if (outcome.any && !outcome.any.some(hasMatch)) throw new Error('J5_PENDING_MISSING');
      },
      async tap(desc, selector, outcome) {
        if (selector.id === 'reader-download:sheet-action:download') submitted = true;
        if (outcome.any && !outcome.any.some(hasMatch)) {
          throw new Error(`J5_UNACCEPTED_STATE:${desc}`);
        }
      },
      async resumeDownloadFixture(_desc, outcome) {
        resumed = true;
        if (outcome.any && !outcome.any.some(hasMatch)) throw new Error('J5_RESUME_PENDING_MISSING');
      },
    };
    if (mode === 'stale') {
      await assert.rejects(journeys.J5(ui), /J5_UNACCEPTED_STATE/);
    } else if (mode === 'stale-on-resume') {
      await assert.rejects(journeys.J5(ui), /J5_RESUME_PENDING_MISSING/);
    } else {
      await journeys.J5(ui);
      assert.ok(notes.length >= 1, `expected note for ${mode}`);
      if (mode === 'queued') {
        assert.equal(notes[0].detail.uiState, '等待中');
        assert.ok(externals.some(item => item.step.includes('活动传输')), 'queued must not claim active transfer continuity');
      } else if (mode === 'queued-to-downloading') {
        assert.equal(notes[0].detail.uiState, '等待中→下载中');
        assert.ok(externals.some(item => item.step.includes('活动传输')), 'mixed phase must not claim active transfer continuity');
      } else {
        assert.equal(notes[0].detail.uiState, '下载中');
        assert.equal(externals.some(item => item.step.includes('活动传输')), false, 'inProgress satisfies active transfer continuity');
      }
    }
  }
});

test('J8 asserts no-source guidance and rejects the legacy 0/0 no-match wording', async () => {
  const node = (type, attributes = {}, children = []) =>
    ({ attributes: { type, bounds: '[0,0][1280,2832]', visible: 'true', ...attributes }, children });
  const checkOutcome = (frame, outcome) => {
    assert.equal(outcome.route, 'search');
    assert.deepEqual(outcome.requiredRules, ['R7', 'R12']);
    assert.ok((outcome.all ?? []).every(sel => matchingNodes(frame, sel).length > 0), 'missing expected J8 node');
    assert.ok((outcome.none ?? []).every(sel => matchingNodes(frame, sel).length === 0), 'forbidden legacy J8 node present');
  };
  const validFrame = node('root', {}, [
    node('Text', { text: '无可用在线书源' }),
    node('Text', { text: '请前往管理书源启用支持搜索的在线书源' }),
    node('Button', { id: 'reader-search-retry', enabled: 'true', clickable: 'true' }, [node('Text', { text: '重新搜索' })]),
    node('Button', { enabled: 'true', clickable: 'true' }, [node('Text', { text: '管理书源' })]),
  ]);
  const legacyZeroZeroFrame = node('root', {}, [
    node('Text', { text: '没有找到相关书籍' }),
    node('Text', { text: '已搜索 0 个书源，未找到「ReaderNoMatchKeyword99999」的相关结果' }),
  ]);
  const runJ8 = async (frame) => {
    const reached = new Error('j8-search-checked');
    const ui = {
      has: () => true,
      async wait() {},
      async input() {},
      async tap(_desc, selector, outcome) {
        if (selector.id === 'reader-bookshelf-search-submit') {
          checkOutcome(frame, outcome);
          throw reached;
        }
      },
    };
    await assert.rejects(journeys.J8(ui), err => err === reached);
  };
  await runJ8(validFrame);
  await assert.rejects(() => runJ8(legacyZeroZeroFrame));
});

test('J12 matches Button child Text via label and rejects U01 0% / 开始阅读 regressions', async () => {
  const node = (type, attributes = {}, children = []) =>
    ({ attributes: { type, bounds: '[0,0][1280,2832]', visible: 'true', ...attributes }, children });
  const detailFrame = (btnLabel, labelText, metaText) => node('root', {}, [
    node('Button', { id: 'reader-detail-primary-action', enabled: 'true', clickable: 'true', text: '' }, [
      node('Text', { text: btnLabel }),
    ]),
    node('Text', { id: 'reader-detail-reading-label', text: labelText }),
    node('Text', { id: 'reader-detail-reading-meta', text: metaText }),
  ]);
  const checkOutcome = (frame, outcome) => {
    assert.equal(outcome.route, 'detail');
    assert.ok((outcome.all ?? []).every(sel => matchingNodes(frame, sel).length > 0), 'missing expected J12 detail node');
    assert.ok((outcome.none ?? []).every(sel => matchingNodes(frame, sel).length === 0), 'forbidden U01 regression node present');
  };
  const runJ12Back = async (frame) => {
    const checked = new Error('j12-detail-checked');
    const ui = {
      profile: {},
      environment: () => ({ fontScale: 1, reducedMotion: true }),
      has: selector => selector.id !== 'reader-control-more' && selector.id !== 'reader-reading-interaction-host-continuous',
      value: () => undefined,
      visibleFrame: () => undefined,
      density: () => 3,
      observedReadingMode() {},
      note() {},
      async wait() {},
      async tap() {},
      async swipe() {},
      async key(_desc, _key, outcome) {
        if (outcome.route === 'detail') {
          checkOutcome(frame, outcome);
          throw checked;
        }
      },
    };
    await assert.rejects(journeys.J12(ui), err => err === checked);
  };
  await runJ12Back(detailFrame('继续阅读', '正在阅读', '第 32 / 32 章 · 96%'));
  await runJ12Back(detailFrame('继续阅读', '正在阅读', '第 1 / 32 章 · <1%'));
  await assert.rejects(() => runJ12Back(detailFrame('开始阅读', '尚未阅读', '第 1 / 32 章 · 0%')));
  await assert.rejects(() => runJ12Back(detailFrame('继续阅读', '正在阅读', '第 32 / 32 章 · 0%')));
  await assert.rejects(() => runJ12Back(detailFrame('继续阅读', '正在阅读', '第 0 / 0 章 · 1%')));
  await assert.rejects(() => runJ12Back(detailFrame('继续阅读', '正在阅读', '第 0 / 32 章 · 1%')));
  await assert.rejects(() => runJ12Back(detailFrame('继续阅读', '正在阅读', '第 1 / 0 章 · 1%')));
});

test('J12 online compares the opening position, requires a real advance and reads back after restart', async () => {
  const first = '第 1 / 2 章 · 0%';
  const second = '第 2 / 2 章 · 50%';
  const node = (type, attrs, children = []) =>
    ({ attributes: { type, bounds: '[0,0][1280,2832]', visible: 'true', ...attrs }, children });
  const detail = (meta, resume) => node('root', {}, [
    node('Text', { text: 'ReaderShelfNovel' }),
    node('Button', { id: 'reader-detail-primary-action', enabled: 'true' }, [
      node('Text', { text: resume ? '继续阅读' : '开始阅读' }),
    ]),
    node('Text', { id: 'reader-detail-reading-label', text: resume ? '正在阅读' : '尚未开始' }),
    node('Text', { id: 'reader-detail-reading-meta', text: meta }),
    node('Text', { id: 'reader-detail-reading-title', text: meta.startsWith('第 2') ? '第二章 校验' : '第一章 启程' }),
  ]);
  async function run({ before = first, after = before, reset = first, persistedReset = first, advanced = second, reopened = advanced,
    resume = true, wrongBody = false, midPage = false, changedPage = false } = {}) {
    const checked = new Error('completed online detail checks');
    const selected = [];
    let current, returns = 0, restarts = 0, resumed = false, resetChecked = false;
    const check = (phase, outcome, frame) => {
      current = frame;
      for (const selector of outcome.all ?? []) assert.ok(matchingNodes(frame, selector).length, phase);
      for (const selector of outcome.none ?? []) assert.equal(matchingNodes(frame, selector).length, 0, phase);
    };
    const ui = {
      profile: {},
      environment: () => ({ fontScale: 1, reducedMotion: true }),
      has: selector => selector.within?.id === 'reader-reading-stage'
        ? matchingNodes(current, selector).length > 0
        : selector.id !== 'reader-control-more' && selector.id !== 'reader-reading-interaction-host-continuous',
      value: selector => current && matchingNodes(current, selector)[0]?.attrs.text,
      visibleFrame() {}, observedReadingMode() {}, note() {},
      async input() {}, async swipe() {}, async wait() {},
      async coldRestart() { restarts++; },
      async tap(_step, selector, outcome) {
        if (outcome.route === 'detail' && selector.id instanceof RegExp && selector.id.test('reader-search-result:readershelfnovel')) {
          if (restarts && selected.at(-1) === '第一章 启程') {
            check('persisted reset', outcome, detail(persistedReset, true));
          } else {
            check(restarts ? 'reopened' : 'initial', outcome, detail(restarts ? reopened : before, restarts || before !== first));
          }
        }
        if (['第一章 启程', '第二章 校验'].includes(selector.text)) selected.push(selector.text);
        if (current && (selector.id === 'reader-detail-primary-action' || selected.includes(selector.text))) {
          if (restarts && selector.id === 'reader-detail-primary-action') resumed = true;
          const chapter = selected.at(-1) ?? (before.startsWith('第 2') ? '第二章 校验' : '第一章 启程');
          const number = chapter === '第二章 校验' && !wrongBody ? 2 : 1;
          const paragraph = changedPage && returns ? 9 : 6;
          check('body', outcome, node('Column', { id: 'reader-reading-stage' }, midPage && !selected.length ? [
            node('Text', { text: '第 ' + paragraph + ' 段。用同一份公开内容验证目录、阅读、切换书源和退出后的书架状态。' }),
          ] : [
            node('Text', { text: chapter }),
            node('Text', { text: 'Reader 公开验证章节。在线正文校验编号 ' + number + '。' }),
          ]));
        }
      },
      async key(_step, _key, outcome) {
        if (outcome.route !== 'detail' || !current) return;
        if (selected.length === 1 && selected[0] === '第一章 启程') {
          check('reset', outcome, detail(reset, true));
          resetChecked = true;
          return;
        }
        if (++returns === 1) check('unchanged', outcome, detail(after, resume));
        if (returns === 2) check('advanced', outcome, detail(advanced, true));
        if (returns === 3) {
          check('recheck', outcome, detail(reopened, true));
          throw checked;
        }
      },
    };
    try { await journeys.J12(ui); } catch (error) { if (error !== checked) throw error; }
    assert.equal(returns, 3);
    assert.equal(restarts, before === second ? 2 : 1);
    assert.equal(resumed, true);
    assert.equal(resetChecked, before === second);
    assert.deepEqual(selected, before === second ? ['第一章 启程', '第二章 校验'] : ['第二章 校验']);
  }
  await run();
  await run({ before: second });
  await run({ before: '第 1 / 2 章 · <1%' });
  await run({ before: '第 1 / 2 章 · 9%', midPage: true });
  await assert.rejects(run({ before: '第 1 / 2 章 · 9%', midPage: true, changedPage: true }), /body/);
  await assert.rejects(run({ after: second }), /unchanged/);
  await assert.rejects(run({ before: second, after: first }), /unchanged/);
  await assert.rejects(run({ before: second, reset: second }), /reset/);
  await assert.rejects(run({ before: second, persistedReset: second }), /persisted reset/);
  await assert.rejects(run({ resume: false }), /unchanged/);
  await assert.rejects(run({ wrongBody: true }), /body/);
  await assert.rejects(run({ advanced: first }), /advanced/);
  await assert.rejects(run({ advanced: '第 2 / 2 章 · 0%' }), /advanced/);
  await assert.rejects(run({ reopened: '第 2 / 2 章 · 51%' }), /reopened/);
});

test('J13 checkPublicSourceReport rejects raw technical error dumping when collapsed', async () => {
  const node = (type, attributes = {}, children = []) =>
    ({ attributes: { type, bounds: '[0,0][1280,2832]', visible: 'true', ...attributes }, children });
  const wrap = (children) => node('root', {}, [
    node('Column', { id: 'reader-source-v9-check-sheet' }, [
      node('Text', { text: 'ReaderJourneyImportV9' }),
      ...children,
    ]),
  ]);
  const good = wrap([
    node('Text', { text: '失败 · 网络请求失败' }),
    node('Text', { text: '建议：检查网络或代理设置后重测此源' }),
    node('Button', { enabled: 'true', clickable: 'true' }, [node('Text', { text: '展开技术细节 (2)' })]),
  ]);
  const rawDump = wrap([
    node('Text', { text: 'fail · network' }),
    node('Text', { text: 'PUBLIC_FIXTURE_NETWORK_DISABLED' }),
  ]);
  const runCheck = async (frame) => {
    const ui = {
      keyboardVisible: () => false,
      has: () => true,
      async tap(_desc, _sel, outcome) {
        assert.equal(outcome.modalOpen, true);
        assert.deepEqual(outcome.requiredRules, ['R9', 'R10']);
        assert.ok((outcome.all ?? []).every(sel => matchingNodes(frame, sel).length > 0), 'missing expected J13 report node');
        assert.ok((outcome.none ?? []).every(sel => matchingNodes(frame, sel).length === 0), 'raw technical error leaked');
      },
      async wait() {},
    };
    await checkPublicSourceReport(ui, 'check report', 'ReaderJourneyImportV9');
  };
  await runCheck(good);
  await assert.rejects(() => runCheck(rawDump));
});

for (const [journey, name] of [['J9', 'tts'], ['J10', 'autoPage']]) {
  test(`${journey} reaches both ends of the actual quick Scroll, rejecting clipping and moving navigation`, async () => {
    const module = { type: 'Scroll', id: 'reader-control-module-' + name };
    const done = Error('reached the slider');
    const run = async fault => {
      let atEnd = false;
      let checkedAfterSwipe = false;
      const ui = {
        profile: {},
        environment: () => ({ fontScale: 2 }),
        observedReadingMode() {}, tap() {}, wait() {}, note() {},
        has: target => target.type !== 'List',
        value: () => '1.00×',
        layoutFrame(...targets) {
          const timer = targets.some(t => /timer-cycle|more/.test(t.id));
          if (timer && fault === 'blocked') {
            const blocked = { attributes: {
              type: 'Button', id: targets[0].id, enabled: 'true', clickable: 'true', hitTestBehavior: 'HitTestMode.None',
              bounds: '[0,0][50,30]', origBounds: '[0,0][50,30]',
            } };
            return commonLayoutFrame({ attributes: { ...module, bounds: '[0,0][50,60]' }, children: [blocked] }, [targets[0]]);
          }
          const visible = timer === atEnd && !(fault === 'clip' && targets.length === 1 && timer);
          return { visible: [0, 0, 50, visible ? 30 : 15], natural: [0, 0, 50, 30] };
        },
        checkFixedControls: () => () => {
          if (!atEnd) return;
          if (fault === 'moved') throw Error('navigation moved');
          checkedAfterSwipe = true;
        },
        scrollPosition: () => String(atEnd),
        swipe(_description, viewport, direction, _outcome, { avoid }) {
          assert.deepEqual(viewport, module);
          assert.equal(avoid.type, 'Slider');
          atEnd = direction === 'up';
        },
        slideTo() {
          assert.ok(checkedAfterSwipe);
          assert.equal(atEnd, false);
          throw done;
        },
      };
      await journeys[journey](ui);
    };
    await assert.rejects(run('none'), error => error === done);
    await assert.rejects(run('clip'), /定时与更多/);
    await assert.rejects(run('blocked'), /定时与更多/);
    await assert.rejects(run('moved'), /navigation moved/);
  });
}

async function runPausedSeek(disconnected = false) {
  let atEnd = false;
  let details = false;
  let visits = 0;
  let restores = 0;
  const actions = [];
  const positions = [];
  let paused = false;
  let committed = 1;
  const readbacks = [];
  const ui = {
    profile: {}, environment: () => ({ fontScale: 2 }),
    observedReadingMode() {}, note() {},
    slideTo(_step, target, fraction, outcome) {
      if (target.id !== 'reader-control-tts-seek-slider') return;
      assert.ok(paused, 'an already playing last sentence can advance before the seek');
      assert.ok(outcome.all.some(t => t.text === '朗读进度位置 · ' + (fraction === 0 ? 1 : 2) + ' / 2'));
      assert.ok(outcome.all.some(t => t.id === target.id && t.text.test(fraction === 0 ? '0.000000' : '1.000000')));
      positions.push(fraction);
      if (!disconnected) committed = fraction;
    }, audition: () => true,
    checkFixedControls: () => () => {},
    value: target => target.within?.id === 'reader-control-motion-topbar' ? '第五章 测试编号 05' : '1.00×',
    has: target => target.type !== 'List' && !(target.text instanceof RegExp) &&
      !(target.label === '15 分钟' && details),
    layoutFrame(...targets) {
      const bottom = targets.some(t => /timer-cycle|more/.test(t.id));
      if (bottom !== atEnd) return undefined;
      return { visible: [0, 0, 50, 30], natural: [0, 0, 50, 30] };
    },
    scrollPosition: () => String(atEnd),
    swipe(_step, viewport, direction) {
      if (details) {
        assert.deepEqual(viewport, { type: 'Scroll', id: 'reader-control-module-tts-details' });
        details = false;
        return;
      }
      assert.equal(viewport.id, 'reader-control-module-tts');
      atEnd = direction === 'up';
    },
    key(_step, _key, outcome) {
      visits++;
      assert.ok(atEnd);
      assert.deepEqual(outcome.all.map(t => t.id), ['reader-control-module-tts']);
      assert.equal(outcome.none[0].id, 'reader-control-module-tts-details');
    },
    wait(_step, outcome) {
      if (visits >= 2 && atEnd) {
        const slider = outcome.all.find(t => t.id === 'reader-control-tts-seek-slider');
        assert.ok(slider.text.test(committed.toFixed(6)), 'stale seek position after reopening');
        assert.ok(outcome.all.some(t => t.text === '朗读进度位置 · ' + (committed + 1) + ' / 2'));
        readbacks.push(committed);
        return;
      }
      if (!visits) return;
      assert.equal(atEnd, false);
      assert.ok(outcome.all.some(t => t.id === 'reader-control-tts-transport-stop' &&
        t.enabled === String(visits >= 2)));
      restores++;
    },
    tap(_step, target, outcome) {
      if (target.id === 'reader-control-tts-more-button') {
        assert.equal(atEnd, true);
        details = visits === 0;
      }
      if (/^reader-control-tts-transport-(toggle|stop)$/.test(target.id)) {
        assert.equal(atEnd, false);
        if (target.selected === 'true') paused = true;
        if (target.selected === 'false') {
          assert.ok(paused);
          assert.ok(outcome.transition.some(t => t.kind === 'chapter' && t.fromChapterIndex === 4));
          paused = false;
        }
        actions.push(target.selected ?? target.id);
      }
    },
  };
  await journeys.J9(ui);
  return { actions, positions, readbacks, restores };
}

test('J9 rejects a disconnected seek that previews the first sentence but retains the last', async () => {
  await assert.rejects(runPausedSeek(true), /stale seek position after reopening/);
});

test('J9 rereads both positions and returns from each settings visit with the quick list scrolled', async () => {
  const { actions, positions, readbacks, restores } = await runPausedSeek();
  assert.deepEqual(positions, [0, 1]);
  assert.deepEqual(readbacks, [0, 1]);
  assert.equal(restores, 4);
  assert.deepEqual(actions, ['reader-control-tts-transport-toggle', 'true', 'false', 'reader-control-tts-transport-stop']);
});

for (const [wasSecond, expectedIndex] of [[false, 1], [true, 2]]) {
  test(`J10 anchors the first automatic turn to the selected local chapter at index ${expectedIndex}`, async () => {
    const observed = new Error('observed automatic turn');
    const ui = {
      profile: {}, environment: () => ({ fontScale: 1 }),
      observedReadingMode() {}, note() {}, wait() {}, slideTo() {},
      has: target => target.within?.id === 'reader-control-motion-topbar' ? wasSecond : target.type !== 'List',
      layoutFrame: () => ({ visible: [0, 0, 60, 30], natural: [0, 0, 60, 30] }),
      checkFixedControls: () => () => {},
      tap(_step, target, outcome) {
        if (target.id !== 'reader-control-auto-page-transport-toggle') return;
        assert.ok(outcome.filmstrip);
        assert.ok(outcome.transition.some(t => t.kind === 'launch' && t.action === 'autoPage'));
        const advance = outcome.transition.find(t => t.kind === 'chapter');
        assert.deepEqual(advance.rules, ['T4']);
        assert.equal(advance.fromChapterIndex, expectedIndex);
        throw observed;
      },
    };
    await assert.rejects(journeys.J10(ui), error => error === observed);
  });
}
