import { readFileSync, writeFileSync, mkdirSync, copyFileSync, lstatSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, gateInputs, validateGateReceipt } from '../../../Reader-Core/scripts/lib/gate-receipt.mjs';
import * as coreGateStages from '../../../Reader-Core/scripts/lib/core-gate-stages.mjs';

const configPath = fileURLToPath(new URL('./hap-required-resources.json', import.meta.url));

// Large CJK fonts have been extracted to the independent fonts-pack/ module.
// Retain these exports as empty/pass-through so legacy callers stay compatible.
export const LEAN_OMITTED_FONT_FILES = Object.freeze([]);

export const LEAN_FONT_FALLBACK_MAP = Object.freeze({});

export function leanReaderFontsSource(sourceText) {
  return String(sourceText);
}

export function publishVerifiedHapRun(staging, published, assertInputs, recoveryMarker) {
  assertInputs();
  renameSync(staging, published);
  // The rename commits publication. A retained marker requires recovery on the next incremental build.
  if (recoveryMarker) {
    try { rmSync(recoveryMarker, { force: true }); }
    catch (error) { return error; }
  }
}

export function requiredHapResources(repo, { precomputedRecords, leanFonts = false } = {}) {
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  if (config.schemaVersion !== 1 || !config.paths.length || new Set(config.paths).size !== config.paths.length) throw new Error('Invalid required HAP resources');
  const omitted = leanFonts ? new Set(LEAN_OMITTED_FONT_FILES) : null;
  const selected = omitted ? config.paths.filter(path => !omitted.has(path)) : config.paths;
  return selected.map(path => {
    if (path.startsWith('/') || path.split('/').some(p => !p || p === '..' || p === '.')) throw new Error('Invalid required resource path');
    const sourcePath = `entry/src/main/resources/rawfile/${path}`, file = resolve(repo, sourcePath);
    const stat = lstatSync(file);
    if (!stat.isFile()) throw new Error(`Missing required HAP resource: ${sourcePath}`);
    const known = precomputedRecords?.get(sourcePath);
    if (known?.type === 'file' && known.bytes === stat.size && /^[0-9a-f]{64}$/.test(known.sha256)) {
      return { path: `resources/rawfile/${path}`, sourcePath, bytes: known.bytes, sha256: known.sha256 };
    }
    const bytes = readFileSync(file);
    return { path: `resources/rawfile/${path}`, sourcePath, bytes: bytes.length, sha256: digest(bytes) };
  });
}
export function verifyRequiredHapResources(records, names, readEntry, { forbiddenEntries = [] } = {}) {
  if (!Array.isArray(records) || !records.length || new Set(records.map(r => r.path)).size !== records.length) throw new Error('Required resource receipt is missing or duplicated');
  const present = new Set(names);
  for (const forbidden of forbiddenEntries) {
    if (present.has(forbidden)) throw new Error(`Lean HAP resource must be omitted: ${forbidden}`);
  }
  for (const expected of records) {
    if (!expected.path.startsWith('resources/rawfile/') || expected.path.split('/').some(p => p === '..' || !p) || names.filter(name => name === expected.path).length !== 1) throw new Error(`Required HAP resource missing/duplicated: ${expected.path}`);
    const bytes = readEntry(expected.path);
    if (bytes.length !== expected.bytes || digest(bytes) !== expected.sha256) throw new Error(`Required HAP resource bytes differ: ${expected.path}`);
  }
  return records;
}
export function currentCoreGate(file, coreRoot) {
  if (!file) throw new Error('acceptance requires --core-gate-receipt from the complete current Core gate; use scripts/check-development.mjs --hap');
  return validateGateReceipt(file, { kind: 'core-development', expectedStages: coreGateStages.CORE_GATE_STAGES, snapshot: gateInputs(coreRoot) });
}
export function publishCoreGate(file, directory, coreRoot) {
  const report = currentCoreGate(file, coreRoot), destination = join(directory, 'core-gate');
  mkdirSync(join(destination, 'logs'), { recursive: true });
  for (const row of report.stages) {
    const source = resolve(dirname(file), row.log), local = `logs/${row.id}.log`;
    copyFileSync(source, join(destination, local)); row.log = local;
  }
  const bytes = JSON.stringify(report, null, 2) + '\n';
  writeFileSync(join(destination, 'receipt.json'), bytes);
  return { status: 'PASS', path: 'core-gate/receipt.json', sha256: digest(bytes), inputFingerprint: report.inputFingerprint, runId: report.runId };
}
export function verifyPublishedCoreGate(directory, record) {
  if (record?.status !== 'PASS' || record.path !== 'core-gate/receipt.json') throw new Error('Acceptance Core gate evidence is missing');
  const file = join(directory, record.path);
  if (digest(readFileSync(file)) !== record.sha256) throw new Error('Core gate receipt identity mismatch');
  const report = validateGateReceipt(file, {
    kind: 'core-development',
    expectedStages: coreGateStages.CORE_GATE_STAGES,
    allowedHistoricalStageSets: coreGateStages.HISTORICAL_CORE_GATE_STAGE_SETS ?? [],
    requireCurrent: false,
  });
  if (report.inputFingerprint !== record.inputFingerprint || report.runId !== record.runId) throw new Error('Core gate binding mismatch');
  return report;
}

const BOOT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYSTEM_INSTABILITY = /SceneBoard exits|LIFECYCLE_TIMEOUT|guest reset|kernel panic|System is reset|OnSystemReset/i;
const BOOT_MILESTONES = ['kernel', 'init', 'samgr.ready', 'appspawn.started', 'wms.ready', 'boot.completed'];
const PHYSICAL_BOOT_START_TOLERANCE_MS = 2000;
function procReadDenied(value, path, strict = false) {
  return (strict ?
    /^(?:(?:\/bin\/sh|sh):\s*)?cat:\s*(\/proc\/(?:sys\/kernel\/random\/boot_id|uptime)):\s*Permission denied$/i :
    /^(?:(?:\/bin\/sh|sh):\s*)?(?:cat:\s*)?(\/proc\/(?:sys\/kernel\/random\/boot_id|uptime)):\s*Permission denied$/i).exec(value)?.[1] === path;
}

/** Keep the boot owner’s procfs fallback available when the guest shell reports a nonzero exit. */
export function readinessQueryOutput(command, result) {
  if (result.error || result.signal) throw new Error('Current target readiness query failed');
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  const procfsDenial = command.startsWith('cat /proc/') && procReadDenied(output, command.slice(4));
  if (result.status !== 0 && !procfsDenial) throw new Error('Current target readiness query failed');
  return output;
}

function procRead(query, path, strict = false) {
  const denied = value => procReadDenied(value, path, strict);
  let text;
  try { text = String(query(`cat ${path}`)).trim(); }
  catch (error) {
    text = String(error.message).trim();
    if (!denied(text)) throw error;
  }
  return { text, denied: denied(text) };
}
function timestamp(text, utc) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{3})?$/.test(text)) throw new Error('VM startup timestamp is invalid');
  const date = new Date(text.replace(' ', 'T') + (utc ? 'Z' : ''));
  const fields = [date[utc ? 'getUTCFullYear' : 'getFullYear'](), date[utc ? 'getUTCMonth' : 'getMonth']() + 1,
    date[utc ? 'getUTCDate' : 'getDate'](), date[utc ? 'getUTCHours' : 'getHours'](),
    date[utc ? 'getUTCMinutes' : 'getMinutes'](), date[utc ? 'getUTCSeconds' : 'getSeconds']()];
  if (!Number.isFinite(date.getTime()) || fields.join(',') !== text.slice(0, 19).match(/\d+/g).map(Number).join(',')) throw new Error('VM startup timestamp is invalid');
  return date.getTime();
}
function vmBootSample(query, now, monotonicNow) {
  // OpenHarmony Toybox uptime.c uses sysinfo(); init's GetUptimeInMicroSeconds
  // writes CLOCK_MONOTONIC milestones. No procfs permission change is needed.
  const hostStart = now(), monotonicStart = monotonicNow();
  // One remote shell preserves the same nine ordered readings without paying
  // a separate HDC transport/process startup for every field. The complete
  // round trip remains inside the original ten-second sampling budget.
  const command = ['set -e', 'date -u +%s', 'TZ=UTC uptime -s',
    ...BOOT_MILESTONES.map(name => `param get ohos.boot.time.${name}`), 'date -u +%s'].join('\n');
  const response = String(query(command)).replace(/\r\n/g, '\n').replace(/\n$/, '');
  const hostEnd = now(), monotonicEnd = monotonicNow();
  const rows = response.split('\n');
  if (rows.length !== BOOT_MILESTONES.length + 3) throw new Error('VM boot sample must contain exactly nine rows');
  const epoch = value => {
    const text = value.trim();
    if (!/^\d{10,}$/.test(text) || !Number.isSafeInteger(Number(text))) throw new Error('VM guest clock is unavailable');
    return Number(text) * 1000;
  };
  const guestStart = epoch(rows[0]), bootStart = timestamp(rows[1].trim(), true);
  const milestones = rows.slice(2, -1).map(value => {
    const text = value.trim();
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) <= 0) throw new Error('VM boot milestone identity is unavailable');
    return Number(text);
  });
  const guestEnd = epoch(rows.at(-1));
  if (monotonicEnd < monotonicStart || monotonicEnd - monotonicStart > 10_000) throw new Error('VM boot sampling observation budget is invalid');
  // Guest and host wall clocks may have a fixed offset. Check elapsed time
  // within each clock domain; the two samples below still reject guest jumps,
  // frozen time, changed boot/milestones and SceneBoard replacement.
  if (guestEnd < guestStart || guestEnd - guestStart > monotonicEnd - monotonicStart + 1000 ||
    Math.abs((hostEnd - hostStart) - (monotonicEnd - monotonicStart)) > 1000) throw new Error('VM guest/host clock or observation is inconsistent');
  if (bootStart > guestStart + 1000 || milestones.some(value => value > milestones.at(-1)) ||
    milestones.at(-1) / 1000 > guestEnd - bootStart + 1000) throw new Error('VM boot milestone timing is inconsistent');
  return { bootStart, milestones, guestStart, guestEnd, hostStart, hostEnd, monotonicStart, monotonicEnd };
}
function vmInstance(bytes, sample, { vmLog, targetEndpoint }) {
  const lines = bytes.toString('utf8').split(/\r?\n/);
  let start = -1, marker = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/\[TraceTool\.cpp\([^\]]*InitPipe:\d+\)\].*trace pipe name is:/.test(lines[i])) start = i;
    if (lines[i].includes('Guest OS Boot Completed!!')) marker = i;
  }
  if (start < 0 || marker <= start) throw new Error('VM log has no completed current-instance startup');
  const startTime = timestamp(lines[start].slice(0, 23), false), markerTime = timestamp(lines[marker].slice(0, 23), false);
  // A restored guest keeps its original kernel/milestone clock. Admit it
  // only with this host instance's exact snapshot-boot event and a sibling
  // qemu bridge record bound to the already selected loopback TCP target.
  const snapshotMarkers = [];
  const checkSnapshotMarkers = [];
  for (let i = start + 1; i < marker; i++) {
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} \d+ \[Info\] \[QemuManager\.cpp\(OnBootCompleted:\d+\)\]Wake up screen after snapshot boot\.$/.test(lines[i])) snapshotMarkers.push(i);
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} \d+ \[Info\] \[CheckRuntimeEnv\.cpp\(RunCheck:\d+\)\]start check snapshot\.$/.test(lines[i])) checkSnapshotMarkers.push(i);
  }
  const hasWakeSnapshot = snapshotMarkers.length > 0;
  const hasCheckSnapshot = !hasWakeSnapshot && sample.bootStart < startTime - 1000 && checkSnapshotMarkers.length === 1;
  if (hasWakeSnapshot || hasCheckSnapshot) {
    if (hasWakeSnapshot && snapshotMarkers.length !== 1) throw new Error('VM snapshot boot marker is ambiguous');
    const endpoint = /^(?:127\.0\.0\.1|\[::1\]):([1-9]\d{0,4})$/.exec(targetEndpoint ?? '');
    if (!endpoint || Number(endpoint[1]) > 65535) throw new Error('VM snapshot resume requires the explicit selected loopback TCP target endpoint');
    const resumeIndex = hasWakeSnapshot ? snapshotMarkers[0] : checkSnapshotMarkers[0];
    const resumeLine = lines[resumeIndex], resumeTime = timestamp(resumeLine.slice(0, 23), false);
    const portTimeLimit = hasWakeSnapshot ? resumeTime : markerTime;
    if (markerTime < startTime || markerTime > sample.hostEnd + 1000 || resumeTime < startTime || resumeTime > markerTime ||
      sample.bootStart + sample.milestones.at(-1) / 1000 > startTime + 1000) throw new Error('VM snapshot startup/boot marker does not match the restored guest boot');
    const file = join(dirname(vmLog), 'qemu.log');
    let stat, qemuBytes;
    try { stat = lstatSync(file); if (!stat.isFile()) throw new Error('not a regular file'); qemuBytes = readFileSync(file); }
    catch { throw new Error('VM snapshot resume requires the current sibling qemu.log'); }
    if (stat.size !== qemuBytes.length) throw new Error('VM snapshot companion log changed while being read');
    const ports = [];
    for (const line of qemuBytes.toString('utf8').split(/\r?\n/)) {
      const port = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) \d+ I \[express_bridge\.c\(load_bridge_thread_context:\d+\)\] load port from snapshot: ([1-9]\d{0,4})$/.exec(line);
      if (!port) continue;
      const time = timestamp(port[1], false);
      if (time < startTime) continue;
      if (time > markerTime) throw new Error('VM snapshot companion log contains a later snapshot instance');
      ports.push({ line, time, port: Number(port[2]) });
    }
    if (ports.length !== 1 || ports[0].port !== Number(endpoint[1]) || ports[0].time > portTimeLimit) throw new Error('VM snapshot companion port is missing, ambiguous or does not match the selected target');
    if (SYSTEM_INSTABILITY.test(lines.slice(marker).join('\n'))) throw new Error('VM system instability detected; stop app operations and preserve system evidence');
    return { identity: digest(JSON.stringify([lines[start], resumeLine, lines[marker], ports[0].line, sample.milestones])),
      startTime, markerTime, startupMode: 'snapshot-resume', snapshotLog: { file, stat, bytes: qemuBytes, port: ports[0].port } };
  }
  // Host instance initialization precedes the guest kernel; boot completion
  // follows it. Contain the guest boot in that interval, retaining the existing
  // one-second timestamp quantization allowance rather than equating events.
  if (sample.bootStart < startTime - 1000 || sample.bootStart > markerTime + 1000 ||
    markerTime < startTime || markerTime > sample.hostEnd + 1000 ||
    markerTime - sample.bootStart < sample.milestones.at(-1) / 1000 - 1000 ||
    markerTime - sample.bootStart > sample.milestones.at(-1) / 1000 + 5000) throw new Error('VM log startup/boot marker does not match the current guest boot');
  if (SYSTEM_INSTABILITY.test(lines.slice(marker).join('\n'))) throw new Error('VM system instability detected; stop app operations and preserve system evidence');
  return { identity: digest(JSON.stringify([lines[start], lines[marker], sample.milestones])), startTime, markerTime };
}

function physicalBootSample(query, now, monotonicNow) {
  // Toybox uptime uses sysinfo(); init exposes CLOCK_MONOTONIC boot milestones.
  // User-build phones can deny procfs without denying these read-only APIs.
  const hostStart = now(), monotonicStart = monotonicNow();
  // Batch all nine ordered readings into one remote shell call to avoid 9x
  // wireless HDC subprocess latency inside the ten-second sampling budget.
  const command = ['set -e', 'date -u +%s.%N', 'TZ=UTC uptime -s',
    ...BOOT_MILESTONES.map(name => `param get ohos.boot.time.${name}`), 'date -u +%s.%N'].join('\n');
  const response = String(query(command)).replace(/\r\n/g, '\n').replace(/\n$/, '');
  const hostEnd = now(), monotonicEnd = monotonicNow();
  const rows = response.split('\n');
  if (rows.length !== BOOT_MILESTONES.length + 3) throw new Error('Physical boot sample must contain exactly nine rows');
  const epoch = value => {
    // Whole-second truncation can add almost a second to the apparent skew.
    const text = String(value).trim();
    const match = /^(\d{10,})(?:\.(\d{3,9})|\.%N)?$/.exec(text);
    if (!match) throw new Error('Physical guest clock is unavailable');
    const milliseconds = Number(match[1]) * 1000 + Number(match[2]?.slice(0, 3) ?? '0');
    if (!Number.isSafeInteger(milliseconds)) throw new Error('Physical guest clock is unavailable');
    return milliseconds;
  };
  const guestStart = epoch(rows[0]), startText = rows[1].trim();
  const bootStart = Date.parse(startText.replace(' ', 'T') + 'Z');
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(startText) || !Number.isFinite(bootStart) ||
    new Date(bootStart).toISOString().slice(0, 19).replace('T', ' ') !== startText) throw new Error('Physical boot timestamp is invalid');
  const milestones = rows.slice(2, -1).map(value => {
    const text = value.trim();
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) <= 0) throw new Error('Physical boot milestone identity is unavailable');
    return text;
  });
  const guestEnd = epoch(rows.at(-1));
  if (monotonicEnd < monotonicStart || monotonicEnd - monotonicStart > 10_000 || guestEnd < guestStart ||
    guestStart < hostStart - 1000 || guestStart > hostEnd + 1000 || guestEnd < hostStart - 1000 || guestEnd > hostEnd + 1000 ||
    Math.abs(hostEnd - hostStart - (monotonicEnd - monotonicStart)) > 1000) throw new Error('Physical guest/host clock or observation is inconsistent');
  if (bootStart > guestStart + 1000 || milestones.some(value => Number(value) > Number(milestones.at(-1))) ||
    milestones.at(-1) / 1000 > guestEnd - bootStart + 1000) throw new Error('Physical boot milestone timing is inconsistent');
  return { bootStart, milestones, guestStart, guestEnd, hostStart, hostEnd, monotonicStart, monotonicEnd };
}

function physicalBootStartContinuous(prior, next) {
  const delta = next.bootStart - prior.bootStart;
  const maxAdvance = Math.max(0, next.monotonicEnd - prior.monotonicStart) + PHYSICAL_BOOT_START_TOLERANCE_MS;
  return delta >= -PHYSICAL_BOOT_START_TOLERANCE_MS && delta <= maxAdvance;
}

// Only minimal read-only system queries are allowed until this succeeds.
// An explicitly provided emulator log adds host-instance evidence. Guest
// readiness can also be established from the selected HDC target alone.
// The uptime -s estimate is quantized to seconds. On procfs-restricted
// targets compare the clock witnesses across the entire deployment interval.
export function assertSameTargetBoot(initial, current) {
  const fail = () => { throw new Error('target boot changed during storage admission'); };
  const source = initial?.bootIdentitySource;
  if (initial?.status !== 'PASS' || current?.status !== 'PASS' ||
      !initial.bootCompleted || !current.bootCompleted || !initial.sceneBoardStable || !current.sceneBoardStable ||
      source !== current.bootIdentitySource ||
      !['physical-boot-milestones-v1', 'vm-guest-boot-milestones-v1', 'kernel-boot-id', 'vm-startup-fingerprint-v1'].includes(source) ||
      !initial.sceneBoardPidSha256 || initial.sceneBoardPidSha256 !== current.sceneBoardPidSha256) fail();
  const physical = source === 'physical-boot-milestones-v1';
  const guestOnly = source === 'vm-guest-boot-milestones-v1';
  if (!physical && !guestOnly) {
    if (!initial.bootIdSha256 || initial.bootIdSha256 !== current.bootIdSha256) fail();
    return;
  }
  if (guestOnly && (initial.evidenceScope !== 'guest-only' || current.evidenceScope !== 'guest-only')) fail();
  const before = physical ? initial.physicalBootWitness : initial.vmGuestBootWitness;
  const after = physical ? current.physicalBootWitness : current.vmGuestBootWitness;
  if (before?.version !== 1 || after?.version !== 1 ||
      !Array.isArray(before.samples) || !Array.isArray(after.samples) ||
      before.samples.length !== 2 || (after.samples.length !== 1 && after.samples.length !== 2)) fail();
  const samples = [...before.samples, ...after.samples];
  const first = samples[0];
  for (const sample of samples) {
    if (!sample || !['bootStart', 'guestStart', 'guestEnd', 'hostStart', 'hostEnd', 'monotonicStart', 'monotonicEnd'].every(key => Number.isFinite(sample[key])) ||
        !Array.isArray(sample.milestones) || sample.milestones.length !== BOOT_MILESTONES.length ||
        sample.milestones.some(value => !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) ||
        digest(JSON.stringify(sample.milestones)) !== before.milestonesSha256 ||
        before.milestonesSha256 !== after.milestonesSha256 ||
        (physical ? !physicalBootStartContinuous(first, sample) : Math.abs(sample.bootStart - first.bootStart) > 1000) ||
        sample.guestEnd < sample.guestStart || sample.hostEnd < sample.hostStart || sample.monotonicEnd < sample.monotonicStart ||
        sample.monotonicEnd - sample.monotonicStart > 10000 ||
        (physical && (sample.guestStart < sample.hostStart - 1000 || sample.guestStart > sample.hostEnd + 1000 ||
          sample.guestEnd < sample.hostStart - 1000 || sample.guestEnd > sample.hostEnd + 1000)) ||
        (guestOnly && sample.guestEnd - sample.guestStart > sample.monotonicEnd - sample.monotonicStart + 1000) ||
        Math.abs(sample.hostEnd - sample.hostStart - (sample.monotonicEnd - sample.monotonicStart)) > 1000 ||
        sample.guestEnd - first.guestStart > sample.monotonicEnd - first.monotonicStart + 2000 ||
        (sample !== first && sample.guestStart - first.guestEnd < sample.monotonicStart - first.monotonicEnd - 2000) ||
        Math.abs(sample.hostStart - first.hostStart - (sample.monotonicStart - first.monotonicStart)) > 1000) fail();
  }
  if (guestOnly && [[initial, before], [current, after]].some(([readiness, witness]) => {
    const { bootStart, milestones } = witness.samples[0];
    return readiness.bootIdSha256 !== digest(JSON.stringify([bootStart, milestones]));
  })) fail();
  for (let i = 1; i < samples.length; i++) {
    const prior = samples[i - 1], next = samples[i];
    const elapsed = next.monotonicStart - prior.monotonicEnd;
    if (elapsed < 0 || next.guestStart <= prior.guestEnd ||
        (physical && !physicalBootStartContinuous(prior, next)) ||
        next.guestStart - prior.guestEnd < elapsed - 2000 ||
        next.guestEnd - prior.guestStart > next.monotonicEnd - prior.monotonicStart + 2000 ||
        Math.abs(next.hostStart - prior.hostEnd - elapsed) > 1000) fail();
  }
}

// Only minimal read-only system queries are allowed until this succeeds.
// The caller binds the current confirmed VM's emulator log explicitly.
// When `prior` is supplied from an earlier two-sample readiness pass in the
// same session, capture a single continuation witness and skip the extra 2s wait.
export function targetReadiness({ targetKind, query, queryBatch, vmLog, targetEndpoint, prior, now = Date.now, monotonicNow = () => performance.now(), wait }) {
  if (!['vm', 'physical'].includes(targetKind)) throw new Error('Invalid target kind');
  const continuation = prior !== undefined;
  const runBatch = typeof queryBatch === 'function' ? queryBatch : commands => commands.map(command => query(command));
  const initialCommands = [
    'param get bootevent.boot.completed',
    ...(typeof queryBatch === 'function' ? ['cat /proc/sys/kernel/random/boot_id'] : []),
    'pidof com.ohos.sceneboard',
    ...(targetKind === 'vm' && typeof queryBatch === 'function' ? ['cat /proc/uptime'] : []),
  ];
  const initial = typeof queryBatch === 'function' ? runBatch(initialCommands) : null;
  const boot = (initial ? initial[0] : query('param get bootevent.boot.completed')).trim();
  if (boot !== 'true') throw new Error('Target boot is not complete; stopped before Bundle Manager or application operations');
  const bootId = initial
    ? procRead(() => initial[1], '/proc/sys/kernel/random/boot_id', targetKind === 'physical')
    : procRead(query, '/proc/sys/kernel/random/boot_id', targetKind === 'physical');
  const physicalFallback = targetKind === 'physical' && bootId.denied;
  if (!BOOT_UUID.test(bootId.text) && !bootId.denied) throw new Error('Target boot identity is unavailable');
  const sceneBoard = (initial ? initial[2] : query('pidof com.ohos.sceneboard')).trim();
  if (!/^\d+$/.test(sceneBoard)) throw new Error('SceneBoard is not running as one stable process');
  const physicalSample = physicalFallback ? physicalBootSample(query, now, monotonicNow) : undefined;
  let physicalSecond, guestSecond;
  const guestOnly = targetKind === 'vm' && !vmLog;
  let steadyLocalVm = false;
  let logRecord, firstBytes, firstStat, fallback, firstSample, instance;
  if (targetKind === 'vm') {
    const uptimeResult = initial
      ? procRead(() => initial[3], '/proc/uptime')
      : procRead(query, '/proc/uptime');
    const uptime = Number(uptimeResult.text.split(/\s+/)[0]);
    const validUptime = /^\d+(?:\.\d+)?(?:\s+\d+(?:\.\d+)?)?$/.test(uptimeResult.text) && Number.isFinite(uptime) && uptime >= 0;
    if (!validUptime && !uptimeResult.denied) throw new Error('VM uptime is unavailable');
    fallback = bootId.denied || uptimeResult.denied;
    steadyLocalVm = !guestOnly && !fallback && validUptime && uptime >= 60;
    if (fallback) firstSample = vmBootSample(query, now, monotonicNow);
    if (guestOnly) logRecord = { status: 'NOT_PROVIDED' };
    else {
      if (!lstatSync(vmLog).isFile()) throw new Error('VM emulator log is not a regular file');
      firstStat = lstatSync(vmLog); firstBytes = readFileSync(vmLog);
      if (fallback) instance = vmInstance(firstBytes, firstSample, { vmLog, targetEndpoint });
      else if (firstStat.mtimeMs < now() - uptime * 1000 - 60_000) throw new Error('VM emulator log predates the current guest boot');
      const text = firstBytes.toString('utf8');
      const marker = text.lastIndexOf('Guest OS Boot Completed!!');
      if (marker < 0) throw new Error('VM emulator log has no Guest OS Boot Completed marker');
      const tail = text.slice(marker);
      if (SYSTEM_INSTABILITY.test(tail)) throw new Error('VM system instability detected; stop app operations and preserve system evidence');
      if (continuation && fallback && instance.snapshotLog) {
        logRecord = { sha256: digest(firstBytes), bytes: firstBytes.length, bootMarker: true, instabilityAfterMarker: false,
          startupMode: 'snapshot-resume', instanceSha256: instance.identity,
          snapshotLog: { sha256: digest(instance.snapshotLog.bytes), bytes: instance.snapshotLog.bytes.length, restoredPort: instance.snapshotLog.port } };
      } else {
        logRecord = { sha256: digest(firstBytes), bytes: firstBytes.length, bootMarker: true, instabilityAfterMarker: false,
          ...(continuation && fallback ? { instanceSha256: instance.identity } : {}) };
      }
    }
  }
  let observationMs;
  if (!continuation) {
    const observationStart = monotonicNow(), wallStart = now();
    if (typeof wait === 'function') wait();
    else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, steadyLocalVm ? 250 : 2000);
    observationMs = monotonicNow() - observationStart;
    if (physicalFallback && (observationMs < 2000 || observationMs > 10_000 || Math.abs(now() - wallStart - observationMs) > 1000)) throw new Error('Physical readiness observation interval or clock is invalid');
    if (physicalFallback) {
      const second = physicalBootSample(query, now, monotonicNow);
      physicalSecond = second;
      if (JSON.stringify(second.milestones) !== JSON.stringify(physicalSample.milestones) ||
        !physicalBootStartContinuous(physicalSample, second) ||
        second.guestStart <= physicalSample.guestEnd ||
        second.guestStart - physicalSample.guestEnd < observationMs - 2000 ||
        second.guestEnd - physicalSample.guestStart > second.monotonicEnd - physicalSample.monotonicStart + 2000) throw new Error('Physical boot identity or uptime changed during readiness observation');
    }
    if ((guestOnly || fallback) && (observationMs < (guestOnly || instance.snapshotLog ? 2000 : 1000) || observationMs > 10_000 || Math.abs(now() - wallStart - observationMs) > 1000)) throw new Error('VM readiness observation interval or clock is invalid');
    if (guestOnly && fallback) {
      const second = vmBootSample(query, now, monotonicNow);
      guestSecond = second;
      if (JSON.stringify(second.milestones) !== JSON.stringify(firstSample.milestones) ||
        Math.abs(second.bootStart - firstSample.bootStart) > 1000 ||
        second.guestStart <= firstSample.guestEnd ||
        second.guestStart - firstSample.guestEnd < observationMs - 2000 ||
        second.guestEnd - firstSample.guestStart > second.monotonicEnd - firstSample.monotonicStart + 2000)
        throw new Error('VM guest boot identity, milestones or uptime changed during readiness observation');
    }
    if (targetKind === 'vm' && !guestOnly) {
      const bytes = readFileSync(vmLog), current = bytes.toString('utf8');
      const marker = current.lastIndexOf('Guest OS Boot Completed!!');
      if (marker < 0) throw new Error('VM boot marker disappeared during readiness observation');
      if (SYSTEM_INSTABILITY.test(current.slice(marker))) throw new Error('VM system became unstable during readiness observation');
      if (fallback) {
        const second = vmBootSample(query, now, monotonicNow), observedBytes = readFileSync(vmLog), stat = lstatSync(vmLog), latest = vmInstance(observedBytes, second, { vmLog, targetEndpoint });
        if (stat.dev !== firstStat.dev || stat.ino !== firstStat.ino || stat.size !== observedBytes.length || observedBytes.length < firstBytes.length || !observedBytes.subarray(0, firstBytes.length).equals(firstBytes) ||
          latest.identity !== instance.identity || JSON.stringify(second.milestones) !== JSON.stringify(firstSample.milestones) ||
          Math.abs(second.bootStart - firstSample.bootStart) > 1000 ||
          second.guestStart <= firstSample.guestEnd ||
          second.guestStart - firstSample.guestEnd < observationMs - 2000 ||
          second.guestEnd - firstSample.guestStart > second.monotonicEnd - firstSample.monotonicStart + 2000) throw new Error('VM boot instance, milestones or uptime changed during readiness observation');
        if (instance.snapshotLog) {
          const first = instance.snapshotLog, current = latest.snapshotLog;
          if (!current || current.stat.dev !== first.stat.dev || current.stat.ino !== first.stat.ino || current.bytes.length < first.bytes.length ||
            !current.bytes.subarray(0, first.bytes.length).equals(first.bytes)) throw new Error('VM snapshot companion log changed during readiness observation');
          logRecord = { ...logRecord, startupMode: 'snapshot-resume', snapshotLog: {
            sha256: digest(current.bytes), bytes: current.bytes.length, restoredPort: current.port } };
        }
        logRecord = { ...logRecord, sha256: digest(observedBytes), bytes: observedBytes.length, instanceSha256: instance.identity };
      }
    }
    const finalResults = typeof queryBatch === 'function'
      ? runBatch(['param get bootevent.boot.completed', 'cat /proc/sys/kernel/random/boot_id', 'pidof com.ohos.sceneboard'])
      : null;
    const finalBoot = (finalResults ? finalResults[0] : query('param get bootevent.boot.completed')).trim();
    const finalBootId = finalResults
      ? procRead(() => finalResults[1], '/proc/sys/kernel/random/boot_id', targetKind === 'physical')
      : procRead(query, '/proc/sys/kernel/random/boot_id', targetKind === 'physical');
    const finalSceneBoard = (finalResults ? finalResults[2] : query('pidof com.ohos.sceneboard')).trim();
    if (finalBoot !== 'true' || finalBootId.text !== bootId.text || finalBootId.denied !== bootId.denied || finalSceneBoard !== sceneBoard) throw new Error('Target boot/SceneBoard changed during readiness observation');
  }
  return { status: 'PASS', checkedAt: new Date().toISOString(), bootIdSha256: physicalFallback ? digest(JSON.stringify([physicalSample.bootStart, physicalSample.milestones])) :
      bootId.denied ? (guestOnly ? digest(JSON.stringify([firstSample.bootStart, firstSample.milestones])) : instance.identity) : digest(bootId.text),
    bootIdentitySource: physicalFallback ? 'physical-boot-milestones-v1' : bootId.denied ? (guestOnly ? 'vm-guest-boot-milestones-v1' : instance.snapshotLog ? 'vm-snapshot-resume-fingerprint-v1' : 'vm-startup-fingerprint-v1') : 'kernel-boot-id',
    ...(physicalFallback ? { physicalBootWitness: { version: 1, milestonesSha256: digest(JSON.stringify(physicalSample.milestones)),
      samples: physicalSecond ? [physicalSample, physicalSecond] : [physicalSample] } } : {}),
    ...(guestOnly && bootId.denied ? { vmGuestBootWitness: { version: 1, milestonesSha256: digest(JSON.stringify(firstSample.milestones)),
      samples: guestSecond ? [firstSample, guestSecond] : [firstSample] } } : {}),
    ...(physicalFallback || fallback || guestOnly ? { uptimeSource: physicalFallback || fallback ? 'toybox-sysinfo' : 'procfs', ...(observationMs !== undefined ? { observationMs } : {}) } : {}),
    ...(targetKind === 'vm' ? { evidenceScope: guestOnly ? 'guest-only' : 'guest-and-emulator-log' } : {}),
    sceneBoardPidSha256: digest(sceneBoard), bootCompleted: true, sceneBoardStable: true, emulatorLog: logRecord };
}
