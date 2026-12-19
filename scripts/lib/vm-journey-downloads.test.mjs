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

async function observeFilter(root) {
  const finished = new Error('download filter observed');
  let opened = false;
  const ui = {
    has: () => true,
    async wait() {},
    async tap(_description, selector, outcome) {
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
      throw finished;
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
