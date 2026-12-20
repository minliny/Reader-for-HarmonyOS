import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { coreModuleUrl, resolveReaderCoreRoot } from './workspace-repositories.mjs';
const { GATE_SCHEMA, digest } = await import(coreModuleUrl('scripts/lib/gate-receipt.mjs'));
const coreGateStages = await import(coreModuleUrl('scripts/lib/core-gate-stages.mjs'));
import { assertSameTargetBoot, targetReadiness, verifyPublishedCoreGate } from './hap-delivery-evidence.mjs';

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
  guestOffsetMs = 0,
  guestIntraSampleJumpMs = 0,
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
      const guestStart = formatEpoch(clock + guestOffsetMs + 120, fractionalDate);
      clock += sampleAdvanceMs;
      mono += sampleAdvanceMs;
      const guestEnd = formatEpoch(clock + guestOffsetMs - 40 + guestIntraSampleJumpMs, fractionalDate);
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

test('targetReadiness physical and assertSameTargetBoot allow fixed guest/host clock offsets while rejecting intra-sample jumps and reversals', () => {
  for (const guestOffsetMs of [2500, -3500]) {
    const harness = createPhysicalQueryHarness({
      guestOffsetMs,
      bootStartTexts: ['2026-11-23 19:00:05', '2026-11-23 19:00:05', '2026-11-23 19:00:05'],
      milestonesList: [DEFAULT_MILESTONES, DEFAULT_MILESTONES, DEFAULT_MILESTONES],
    });
    const initial = targetReadiness({ targetKind: 'physical', ...harness });
    assert.equal(initial.status, 'PASS');
    const continuation = targetReadiness({
      targetKind: 'physical',
      prior: initial,
      query: harness.query,
      now: harness.now,
      monotonicNow: harness.monotonicNow,
      wait: () => {},
    });
    assert.doesNotThrow(() => assertSameTargetBoot(initial, continuation));
  }

  const forwardJump = createPhysicalQueryHarness({ guestIntraSampleJumpMs: 2000 });
  assert.throws(
    () => targetReadiness({ targetKind: 'physical', ...forwardJump }),
    /Physical guest\/host clock or observation is inconsistent/,
  );

  const backwardJump = createPhysicalQueryHarness({ guestIntraSampleJumpMs: -500 });
  assert.throws(
    () => targetReadiness({ targetKind: 'physical', ...backwardJump }),
    /Physical guest\/host clock or observation is inconsistent/,
  );

  const baseline = makePhysicalReadiness();
  const validContinuationSample = {
    bootStart: baseline.physicalBootWitness.samples[1].bootStart,
    milestones: [...DEFAULT_MILESTONES],
    guestStart: 1795890805500,
    guestEnd: 1795890805800,
    hostStart: 1795890805480,
    hostEnd: 1795890805820,
    monotonicStart: 6000,
    monotonicEnd: 6340,
  };
  const validContinuation = makePhysicalReadiness({ samples: [validContinuationSample] });
  assert.doesNotThrow(() => assertSameTargetBoot(baseline, validContinuation));

  const intraSampleJumpWitness = makePhysicalReadiness({
    samples: [
      {
        ...validContinuationSample,
        guestEnd: validContinuationSample.guestStart + 1500,
      },
    ],
  });
  assert.throws(
    () => assertSameTargetBoot(baseline, intraSampleJumpWitness),
    /target boot changed during storage admission/,
  );

  const intraSampleReversalWitness = makePhysicalReadiness({
    samples: [
      {
        ...validContinuationSample,
        guestEnd: validContinuationSample.guestStart - 100,
      },
    ],
  });
  assert.throws(
    () => assertSameTargetBoot(baseline, intraSampleReversalWitness),
    /target boot changed during storage admission/,
  );
});

test('verifyPublishedCoreGate accepts historical 18-stage receipt and rejects tampering or invalid stage lists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'core-gate-evidence-'));
  try {
    const buildPublishedGate = (expectedStages, stagesOverride) => {
      const gateDir = join(dir, 'core-gate');
      const logDir = join(gateDir, 'logs');
      mkdirSync(logDir, { recursive: true });
      const files = [{ path: 'Cargo.toml', sha256: digest('cargo'), size: 5 }];
      const inputFingerprint = digest(files.map(row => JSON.stringify(row) + '\n').join(''));
      const stageRows = (stagesOverride ?? expectedStages).map((id) => {
        const logRel = `logs/${id}.log`;
        const logContent = `stage ${id} ok\n`;
        writeFileSync(join(gateDir, logRel), logContent);
        return { id, status: 'PASS', exitCode: 0, signal: null, log: logRel, logSha256: digest(logContent) };
      });
      const receipt = {
        name: GATE_SCHEMA,
        schemaVersion: 1,
        kind: 'core-development',
        runId: 'run-historical-18',
        status: 'PASS',
        expectedStages,
        stages: stageRows,
        inputs: { files, fingerprint: inputFingerprint },
        inputFingerprint,
      };
      const receiptPath = join(gateDir, 'receipt.json');
      writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
      return {
        record: {
          status: 'PASS',
          path: 'core-gate/receipt.json',
          sha256: digest(readFileSync(receiptPath)),
          inputFingerprint,
          runId: 'run-historical-18',
        },
        receipt,
        receiptPath,
        gateDir,
      };
    };

    const historical18 = [...(coreGateStages.HISTORICAL_CORE_GATE_STAGE_SETS?.[0] ?? coreGateStages.CORE_GATE_STAGES)];
    const valid = buildPublishedGate(historical18);
    const verified = verifyPublishedCoreGate(dir, valid.record);
    assert.equal(verified.expectedStages.length, historical18.length);

    // Tampered log must fail even with historical stages
    writeFileSync(join(valid.gateDir, `logs/${historical18[0]}.log`), 'tampered\n');
    assert.throws(() => verifyPublishedCoreGate(dir, valid.record), /log identity mismatch/);

    // Missing stage in stages list must fail
    rmSync(join(dir, 'core-gate'), { recursive: true, force: true });
    const missingStage = buildPublishedGate(historical18, historical18.slice(0, 17));
    assert.throws(() => verifyPublishedCoreGate(dir, missingStage.record), /receipt is invalid/);

    // Invented or truncated expectedStages list must fail (no self-validating lists)
    rmSync(join(dir, 'core-gate'), { recursive: true, force: true });
    const inventedStages = buildPublishedGate(['invented-stage-1']);
    assert.throws(() => verifyPublishedCoreGate(dir, inventedStages.record), /receipt is invalid/);

    // Empty expectedStages must fail
    rmSync(join(dir, 'core-gate'), { recursive: true, force: true });
    const emptyStages = buildPublishedGate([], []);
    assert.throws(() => verifyPublishedCoreGate(dir, emptyStages.record), /receipt is invalid/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HarmonyOS tools/scripts do not use lockstep named ESM imports absent from pinned Reader-Core coreCommit', () => {
  const repoRoot = resolve(import.meta.dirname, '../..');
  const coreRepo = resolveReaderCoreRoot({ repoRoot });
  assert.equal(existsSync(join(coreRepo, '.git')), true, `Sibling Reader-Core repository must exist at ${coreRepo}`);
  const coreDep = JSON.parse(readFileSync(join(repoRoot, 'scripts/core-dependency.json'), 'utf8'));
  const coreCommit = coreDep.coreCommit;
  const roots = ['scripts', 'tools'];
  const scanFiles = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:mjs|ts|mts)$/.test(entry.name)) {
        scanFiles.push(full);
      }
    }
  };
  for (const rel of roots) walk(resolve(repoRoot, rel));

  const staticImportRe = /import\s*\{([^}]+)\}\s*from\s*['"]([^'"]*Reader-Core\/[^'"]+)['"]/g;
  const dynamicCoreImportRe = /const\s*\{([^}]+)\}\s*=\s*await\s+import\s*\(\s*coreModuleUrl\(\s*['"]([^'"]+)['"]\s*\)\s*\)/g;
  const parseBindings = (rawBindings) => rawBindings
    .split(',')
    .map(s => s.trim().replace(/^type\s+/, '').split(/\s+as\s+|\s*:\s*/)[0].trim())
    .filter(Boolean);

  let auditedImportCount = 0;
  for (const file of scanFiles) {
    const src = readFileSync(file, 'utf8');
    const checks = [];
    for (const m of src.matchAll(staticImportRe)) {
      const targetAbs = resolve(dirname(file), m[2]).replaceAll('\\', '/');
      const marker = '/Reader-Core/';
      const idx = targetAbs.indexOf(marker);
      if (idx !== -1) checks.push({ coreRel: targetAbs.slice(idx + marker.length), symbols: parseBindings(m[1]) });
    }
    for (const m of src.matchAll(dynamicCoreImportRe)) {
      checks.push({ coreRel: m[2].replace(/^\/+/, ''), symbols: parseBindings(m[1]) });
    }
    for (const { coreRel, symbols } of checks) {
      auditedImportCount += 1;
      const lockedText = execFileSync('git', ['-C', coreRepo, 'show', `${coreCommit}:${coreRel}`], { encoding: 'utf8' });
      for (const sym of symbols) {
        const exportRe = new RegExp(
          `export\\s+(?:const|let|var|function|async\\s+function|class|type|interface|enum)\\s+${sym}\\b|export\\s*\\{[^}]*\\b${sym}\\b`,
        );
        assert.match(
          lockedText,
          exportRe,
          `${file} imports { ${sym} } from Reader-Core/${coreRel}, missing at pinned coreCommit ${coreCommit}`,
        );
      }
    }
  }
  assert.ok(auditedImportCount > 0, 'Expected at least one Reader-Core named import to audit');
});
