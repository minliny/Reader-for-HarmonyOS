import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyVmJourneyProfile, journeys } from './vm-journey-cases.mjs';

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
