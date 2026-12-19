import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchingNodes } from '../vm-journeys.mjs';
import { journeys } from './vm-journey-cases.mjs';

function nativeNode(type, attributes = {}, children = []) {
  return { attributes: { type, bounds: '[0,0][200,200]', visible: 'true', ...attributes }, children };
}

// Minimized from the J5 native dump where a chip label has only originalText.
function downloadFilterDump() {
  return nativeNode('root', {}, [
    nativeNode('Text', { text: '筛选' }),
    ...[
      ['all', '全部状态'], ['active', '下载中'], ['saved', '已下载'], ['missing', '未下载'],
    ].map(([status, label]) => nativeNode('Button', {
      id: `reader-download:filter-${status}`, clickable: 'true', enabled: 'true', text: '',
    }, [nativeNode('Text', { text: '', originalText: label })])),
  ]);
}

async function observeFilter(root, novelBelowFold = false) {
  const finished = new Error('download filter observed');
  let opened = false;
  let closed = false;
  let offset = 0;
  const book = 'reader-download:book-title:public:ReaderShelfNovel';
  const isNovelRow = selector => selector.id instanceof RegExp && selector.id.test(book);
  const ui = {
    has: selector => !isNovelRow(selector) || !novelBelowFold || offset >= 11,
    environment: () => ({ fontScale: 1.75 }),
    scrollPosition: () => String(offset),
    async wait(_description, outcome) {
      assert.ok(outcome.all.every(ui.has));
    },
    async swipe(_description, list, direction) {
      assert.equal(closed, true);
      assert.equal(list.type, 'List');
      assert.match('reader-editing-scroll:1', list.id);
      assert.equal(direction, 'up');
      offset++;
    },
    async tap(_description, selector, outcome) {
      if (outcome.route === 'downloads') {
        assert.ok(outcome.all.every(ui.has), 'the required novel row is still offscreen');
      }
      if (isNovelRow(selector)) {
        assert.equal(offset, 11);
        assert.equal(selector.enabled, 'true');
        assert.ok(outcome.all.some(target => target.text === '章节下载'));
        throw finished;
      }
      if (selector.id !== 'reader-download:filter') return;
      assert.equal(outcome.route, 'downloads');
      assert.equal(outcome.modalOpen, true);
      assert.deepEqual(outcome.all.filter(target => matchingNodes(root, target).length === 0), [],
        'J5 requires the native labels of all four available download status chips');
      opened = true;
    },
    async key(_description, key, outcome) {
      assert.equal(opened, true);
      assert.equal(key, 'Back');
      assert.equal(outcome.modalOpen, false);
      for (const chip of root.children.filter(node => node.attributes.type === 'Button')) {
        assert.ok(outcome.none.some(target => matchingNodes(root, target).some(match => match.node === chip)),
          `J5 requires ${chip.attributes.id} to disappear after Back`);
      }
      assert.ok(outcome.all.every(ui.has), 'Back must restore the downloads viewport before scrolling');
      closed = true;
      if (!novelBelowFold) throw finished;
    },
  };
  try {
    await journeys.J5(ui);
    assert.fail('J5 did not reach the Back step following its filter assertion');
  } catch (error) {
    if (error !== finished) throw error;
  }
}

test('J5 recognizes each visible native filter label from its own enabled button', async () => {
  await observeFilter(downloadFilterDump());
});

test('J5 closes the download filter and scrolls the actual list to reach a later novel row', async () => {
  await observeFilter(downloadFilterDump(), true);
});

test('J5 reveals the original download count when Back restores only the top of the novel row', async () => {
  const rowId = 'reader-download:book-title:public:ReaderShelfNovel';
  const listId = 'reader-editing-scroll:1';
  let returned = false;
  let offset = 0;
  let countChecked = false;
  const count = () => nativeNode('Text', { text: '已下载 1 / 2 章' });
  const dump = () => nativeNode('root', {}, [
    nativeNode('Text', { text: '下载管理' }),
    nativeNode('List', { id: listId }, [
      nativeNode('Row', { id: 'reader-download:book-title:public:Other', enabled: 'true' }, [count()]),
      nativeNode('Row', { id: rowId, enabled: 'true' }, offset === 0 ? [] : [count()]),
    ]),
  ]);
  const ui = {
    has: selector => !returned || matchingNodes(dump(), selector).length > 0,
    environment: () => ({ fontScale: 1.75 }),
    scrollPosition: () => String(offset),
    note() {},
    externalCoverage() {},
    async tap() {},
    async resumeDownloadFixture() {},
    async key(_description, key, outcome) {
      if (key === 'Back' && outcome.all.some(target => target.text === '下载管理')) returned = true;
    },
    async swipe(_description, list, direction) {
      assert.equal(returned, true);
      assert.equal(list.type, 'List');
      assert.match(listId, list.id);
      assert.equal(direction, 'up');
      offset++;
    },
    async wait(_description, outcome) {
      if (returned && outcome.route === 'downloads') {
        assert.ok(outcome.all.every(ui.has), 'the novel count is still clipped below the viewport');
        assert.equal(offset, 1);
        countChecked = true;
      }
    },
  };
  await journeys.J5(ui);
  assert.equal(countChecked, true);
});

test('J5 rejects a missing, wrong, misplaced or unavailable download status label', async () => {
  for (const mutate of [
    (_root, chip) => { chip.children = []; },
    (_root, chip) => { chip.children[0].attributes.originalText = '不同状态'; },
    (root, chip) => { root.children.push(chip.children.pop()); },
    (_root, chip) => { chip.attributes.enabled = 'false'; },
    (_root, chip) => { chip.attributes.clickable = 'false'; },
  ]) {
    const root = downloadFilterDump();
    mutate(root, root.children.at(-1));
    await assert.rejects(observeFilter(root), /requires the native labels/);
  }
});
