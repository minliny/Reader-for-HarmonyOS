import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyVmJourneyProfile } from './vm-journey-cases.mjs';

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
