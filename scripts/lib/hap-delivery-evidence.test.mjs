import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digest } from '../../../Reader-Core/scripts/lib/gate-receipt.mjs';
import { assertSameTargetBoot, targetReadiness } from './hap-delivery-evidence.mjs';

const DEFAULT_MILESTONES = ['2623453', '8668823', '8718142', '12297933', '14781138', '24474769'];

function formatEpoch(ms, fractional = true) {
  const sec = Math.floor(ms / 1000);
  const rem = ms % 1000;
  return fractional ? `${sec}.${String(rem).padStart(3, '0')}000000` : String(sec);
}

function createPhysicalQueryHarness({
  startMs = 1_795_890_848_000,
  bootStartTexts = ['2026-11-23 19:00:05', '2026-11-23 19:00:05'],
  milestonesList = [DEFAULT_MILESTONES, DEFAULT_MILESTONES],
  sceneBoardPids = ['3315', '3315'],
  fractionalDate = true,
  sampleAdvanceMs = 300,
  waitMs = 2200,
} = {}) {
  let clock = startMs;
  let mono = 10_000;
  let sampleIndex = 0;
  let sceneIndex = 0;
  const queries = [];

  const now = () => clock;
  const monotonicNow = () => mono;
  const wait = () => {
    clock += waitMs;
    mono += waitMs;
  };
  const query = command => {
    queries.push(command);
    if (command === 'param get bootevent.boot.completed') return 'true';
    if (command === 'cat /proc/sys/kernel/random/boot_id') {
      return 'cat: /proc/sys/kernel/random/boot_id: Permission denied';
    }
    if (command === 'pidof com.ohos.sceneboard') {
      const pid = sceneBoardPids[Math.min(sceneIndex, sceneBoardPids.length - 1)];
      sceneIndex += 1;
      return pid;
    }
    if (command.startsWith('set -e\n')) {
      const idx = Math.min(sampleIndex, bootStartTexts.length - 1);
      sampleIndex += 1;
      const guestStart = formatEpoch(clock + 120, fractionalDate);
      clock += sampleAdvanceMs;
      mono += sampleAdvanceMs;
      const guestEnd = formatEpoch(clock - 40, fractionalDate);
      return [
        guestStart,
        bootStartTexts[idx],
        ...milestonesList[idx],
        guestEnd,
      ].join('\n');
    }
    throw new Error(`Unexpected readiness query: ${command}`);
  };

  return { query, now, monotonicNow, wait, queries };
}

function makePhysicalReadiness({
  bootStarts = [1795460405000, 1795460405000],
  milestones = DEFAULT_MILESTONES,
  sceneBoardPid = '3315',
  samples,
} = {}) {
  return {
    status: 'PASS',
    bootCompleted: true,
    sceneBoardStable: true,
    bootIdentitySource: 'physical-boot-milestones-v1',
    bootIdSha256: digest(JSON.stringify([bootStarts[0], milestones])),
    sceneBoardPidSha256: digest(sceneBoardPid),
    physicalBootWitness: {
      version: 1,
      milestonesSha256: digest(JSON.stringify(milestones)),
      samples: samples ?? [
        {
          bootStart: bootStarts[0],
          milestones: [...milestones],
          guestStart: 1795890800500,
          guestEnd: 1795890800800,
          hostStart: 1795890800480,
          hostEnd: 1795890800820,
          monotonicStart: 1000,
          monotonicEnd: 1340,
        },
        {
          bootStart: bootStarts[1],
          milestones: [...milestones],
          guestStart: 1795890803000,
          guestEnd: 1795890803300,
          hostStart: 1795890802980,
          hostEnd: 1795890803320,
          monotonicStart: 3500,
          monotonicEnd: 3840,
        },
      ],
    },
  };
}

test('targetReadiness physical batches nine readings per sample and admits suspend-bounded uptime -s shift', () => {
  const fractional = createPhysicalQueryHarness({
    bootStartTexts: ['2026-11-23 19:00:05', '2026-11-23 19:00:07'],
    fractionalDate: true,
  });
  const r1 = targetReadiness({ targetKind: 'physical', ...fractional });
  assert.equal(r1.status, 'PASS');
  assert.equal(r1.bootIdentitySource, 'physical-boot-milestones-v1');
  const batchedCommands = fractional.queries.filter(q => q.startsWith('set -e\n'));
  assert.equal(batchedCommands.length, 2);
  assert.equal(batchedCommands[0].split('\n').length, 10);

  const wholeSecond = createPhysicalQueryHarness({
    bootStartTexts: ['2026-11-23 19:00:05', '2026-11-23 19:00:05'],
    fractionalDate: false,
    sampleAdvanceMs: 1200,
  });
  const r2 = targetReadiness({ targetKind: 'physical', ...wholeSecond });
  assert.equal(r2.status, 'PASS');
});

test('targetReadiness physical rejects forward bootStart jump > elapsed+2000ms, backward shift < -2000ms, changed milestone, and changed SceneBoard PID', () => {
  const excessiveForward = createPhysicalQueryHarness({
    bootStartTexts: ['2026-11-23 19:00:05', '2026-11-23 19:00:11'],
  });
  assert.throws(
    () => targetReadiness({ targetKind: 'physical', ...excessiveForward }),
    /Physical boot identity or uptime changed during readiness observation/,
  );

  const excessiveBackward = createPhysicalQueryHarness({
    bootStartTexts: ['2026-11-23 19:00:05', '2026-11-23 19:00:02'],
  });
  assert.throws(
    () => targetReadiness({ targetKind: 'physical', ...excessiveBackward }),
    /Physical boot identity or uptime changed during readiness observation/,
  );

  const changedMilestone = createPhysicalQueryHarness({
    milestonesList: [
      DEFAULT_MILESTONES,
      ['2623999', ...DEFAULT_MILESTONES.slice(1)],
    ],
  });
  assert.throws(
    () => targetReadiness({ targetKind: 'physical', ...changedMilestone }),
    /Physical boot identity or uptime changed during readiness observation/,
  );

  const changedPid = createPhysicalQueryHarness({
    sceneBoardPids: ['3315', '4420'],
  });
  assert.throws(
    () => targetReadiness({ targetKind: 'physical', ...changedPid }),
    /Target boot\/SceneBoard changed during readiness observation/,
  );
});

test('assertSameTargetBoot admits suspend-induced +93s bootStart shift and Wi-Fi transport latency across 180s interval', () => {
  const initial = makePhysicalReadiness({ bootStarts: [1795460405000, 1795460405000] });
  // Simulate a 180s transfer where screen-off kernel suspend paused sysinfo.uptime
  // for 93s (bootStart +93s) and slow outbound Wi-Fi delayed guestStart by 3000ms.
  const gap = 180_000;
  const current = makePhysicalReadiness({
    samples: [
      {
        bootStart: 1795460405000 + 93_000,
        milestones: [...DEFAULT_MILESTONES],
        guestStart: 1795890803300 + gap + 3000,
        guestEnd: 1795890803300 + gap + 3250,
        hostStart: 1795890803320 + gap,
        hostEnd: 1795890803320 + gap + 3300,
        monotonicStart: 3840 + gap,
        monotonicEnd: 3840 + gap + 3300,
      },
      {
        bootStart: 1795460405000 + 93_000,
        milestones: [...DEFAULT_MILESTONES],
        guestStart: 1795890803300 + gap + 5500,
        guestEnd: 1795890803300 + gap + 5750,
        hostStart: 1795890803320 + gap + 5480,
        hostEnd: 1795890803320 + gap + 5780,
        monotonicStart: 3840 + gap + 5480,
        monotonicEnd: 3840 + gap + 5780,
      },
    ],
  });

  assert.doesNotThrow(() => assertSameTargetBoot(initial, current));
});

test('assertSameTargetBoot rejects frozen/jumped clock, changed milestone/PID, impossible physical bootStart shifts, and VM bootStart > 1000ms', () => {
  const initial = makePhysicalReadiness();

  const frozen = makePhysicalReadiness({
    samples: [
      { ...initial.physicalBootWitness.samples[1], guestStart: initial.physicalBootWitness.samples[1].guestEnd, monotonicStart: 5000, monotonicEnd: 5300, hostStart: 1795890804480, hostEnd: 1795890804780 },
      { ...initial.physicalBootWitness.samples[1], guestStart: 1795890806900, guestEnd: 1795890807200, monotonicStart: 7500, monotonicEnd: 7800, hostStart: 1795890806980, hostEnd: 1795890807280 },
    ],
  });
  assert.throws(() => assertSameTargetBoot(initial, frozen), /target boot changed during storage admission/);

  const jumped = makePhysicalReadiness({
    samples: [
      {
        bootStart: 1795460405000,
        milestones: [...DEFAULT_MILESTONES],
        guestStart: 1795890813500,
        guestEnd: 1795890813800,
        hostStart: 1795890805480,
        hostEnd: 1795890805780,
        monotonicStart: 6000,
        monotonicEnd: 6300,
      },
      {
        bootStart: 1795460405000,
        milestones: [...DEFAULT_MILESTONES],
        guestStart: 1795890816000,
        guestEnd: 1795890816300,
        hostStart: 1795890807980,
        hostEnd: 1795890808280,
        monotonicStart: 8500,
        monotonicEnd: 8800,
      },
    ],
  });
  assert.throws(() => assertSameTargetBoot(initial, jumped), /target boot changed during storage admission/);

  const changedMilestone = makePhysicalReadiness({ milestones: ['2623999', ...DEFAULT_MILESTONES.slice(1)] });
  assert.throws(() => assertSameTargetBoot(initial, changedMilestone), /target boot changed during storage admission/);

  const changedPid = makePhysicalReadiness({ sceneBoardPid: '4420' });
  assert.throws(() => assertSameTargetBoot(initial, changedPid), /target boot changed during storage admission/);

  const gap = 180_000;
  const forwardJumpExceedsElapsed = makePhysicalReadiness({
    samples: [
      {
        bootStart: 1795460405000 + gap + 10_000,
        milestones: [...DEFAULT_MILESTONES],
        guestStart: 1795890803300 + gap + 3000,
        guestEnd: 1795890803300 + gap + 3250,
        hostStart: 1795890803320 + gap,
        hostEnd: 1795890803320 + gap + 3300,
        monotonicStart: 3840 + gap,
        monotonicEnd: 3840 + gap + 3300,
      },
      {
        bootStart: 1795460405000 + gap + 10_000,
        milestones: [...DEFAULT_MILESTONES],
        guestStart: 1795890803300 + gap + 5500,
        guestEnd: 1795890803300 + gap + 5750,
        hostStart: 1795890803320 + gap + 5480,
        hostEnd: 1795890803320 + gap + 5780,
        monotonicStart: 3840 + gap + 5480,
        monotonicEnd: 3840 + gap + 5780,
      },
    ],
  });
  assert.throws(() => assertSameTargetBoot(initial, forwardJumpExceedsElapsed), /target boot changed during storage admission/);

  const backwardPhysicalBoot = makePhysicalReadiness({
    samples: [
      {
        bootStart: 1795460402000,
        milestones: [...DEFAULT_MILESTONES],
        guestStart: 1795890806000,
        guestEnd: 1795890806300,
        hostStart: 1795890805980,
        hostEnd: 1795890806320,
        monotonicStart: 6500,
        monotonicEnd: 6840,
      },
      {
        bootStart: 1795460402000,
        milestones: [...DEFAULT_MILESTONES],
        guestStart: 1795890808500,
        guestEnd: 1795890808800,
        hostStart: 1795890808480,
        hostEnd: 1795890808820,
        monotonicStart: 9000,
        monotonicEnd: 9340,
      },
    ],
  });
  assert.throws(() => assertSameTargetBoot(initial, backwardPhysicalBoot), /target boot changed during storage admission/);

  // VM guest boot milestones retain strict 1000ms tolerance.
  const vmMilestones = DEFAULT_MILESTONES.map(Number);
  const vmInitial = {
    status: 'PASS',
    bootCompleted: true,
    sceneBoardStable: true,
    evidenceScope: 'guest-only',
    bootIdentitySource: 'vm-guest-boot-milestones-v1',
    bootIdSha256: digest(JSON.stringify([1795460405000, vmMilestones])),
    sceneBoardPidSha256: digest('3315'),
    vmGuestBootWitness: {
      version: 1,
      milestonesSha256: digest(JSON.stringify(vmMilestones)),
      samples: initial.physicalBootWitness.samples.map(s => ({ ...s, milestones: [...vmMilestones] })),
    },
  };
  const vmShifted = {
    ...vmInitial,
    bootIdSha256: digest(JSON.stringify([1795460407000, vmMilestones])),
    vmGuestBootWitness: {
      ...vmInitial.vmGuestBootWitness,
      samples: vmInitial.vmGuestBootWitness.samples.map((s, idx) => ({
        ...s,
        bootStart: 1795460407000,
        guestStart: s.guestStart + 5000,
        guestEnd: s.guestEnd + 5000,
        hostStart: s.hostStart + 5000,
        hostEnd: s.hostEnd + 5000,
        monotonicStart: s.monotonicStart + 5000 + idx * 10,
        monotonicEnd: s.monotonicEnd + 5000 + idx * 10,
      })),
    },
  };
  assert.throws(() => assertSameTargetBoot(vmInitial, vmShifted), /target boot changed during storage admission/);
});

test('targetReadiness physical continuation skips wait, emits one sample, and preserves continuity checks', () => {
  const harness = createPhysicalQueryHarness({
    startMs: 1_795_890_848_000,
    bootStartTexts: ['2026-11-23 19:00:05', '2026-11-23 19:00:05', '2026-11-23 19:00:05'],
    milestonesList: [DEFAULT_MILESTONES, DEFAULT_MILESTONES, DEFAULT_MILESTONES],
  });
  const initial = targetReadiness({ targetKind: 'physical', ...harness });
  assert.equal(initial.physicalBootWitness.samples.length, 2);

  let waited = false;
  const continuation = targetReadiness({
    targetKind: 'physical',
    prior: initial,
    query: harness.query,
    now: harness.now,
    monotonicNow: harness.monotonicNow,
    wait: () => { waited = true; },
  });
  assert.equal(waited, false);
  assert.equal(continuation.physicalBootWitness.samples.length, 1);
  assert.doesNotThrow(() => assertSameTargetBoot(initial, continuation));

  const shiftedHarness = createPhysicalQueryHarness({
    startMs: 1_795_890_852_000,
    bootStartTexts: ['2026-11-23 19:00:05'],
    milestonesList: [['2623999', ...DEFAULT_MILESTONES.slice(1)]],
  });
  const shifted = targetReadiness({
    targetKind: 'physical',
    prior: initial,
    query: shiftedHarness.query,
    now: shiftedHarness.now,
    monotonicNow: shiftedHarness.monotonicNow,
    wait: () => { waited = true; },
  });
  assert.throws(() => assertSameTargetBoot(initial, shifted), /target boot changed during storage admission/);
});
