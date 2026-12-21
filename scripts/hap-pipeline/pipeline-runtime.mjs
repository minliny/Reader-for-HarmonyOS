import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { Worker } from 'node:worker_threads';
import { coreModuleUrl } from '../lib/workspace-repositories.mjs';
const { coreBuildSnapshot } = await import(coreModuleUrl('scripts/build-input-snapshot.mjs'));
const { acquireBuildLease } = await import(coreModuleUrl('scripts/lib/build-resource-lock.mjs'));
import { portableSpawnSync } from '../lib/harmony-toolchain.mjs';
import { DEFAULT_RETAIN_RUNS } from './locks-and-retention.mjs';
import { CORE_ROOT, HAP_PIPELINE_ENTRY, REPO_ROOT, fail } from './workspace-fingerprint.mjs';

export const DEFAULT_SIGNING_PROFILE = resolve(REPO_ROOT, '.reader-local/signing/build-profile.json5');
export const BUNDLE_NAME = 'io.reader.minliny';
export const EXPECTED_NATIVE_ENTRIES = [
  'libs/arm64-v8a/libc++_shared.so',
  'libs/arm64-v8a/libreader_bookturn_napi.so',
  'libs/arm64-v8a/libreader_core_napi.so',
];

let activeBuildAttempt;
let activeBuildTimings;

export function beginBuildTracking(attempt, enableTimings = false) {
  activeBuildAttempt = attempt;
  activeBuildTimings = enableTimings ? { parent: '', steps: new Map() } : undefined;
}

export function endBuildTracking() {
  activeBuildAttempt = undefined;
  activeBuildTimings = undefined;
}

export function getActiveBuildAttempt() {
  return activeBuildAttempt;
}

export function getActiveBuildTimings() {
  return activeBuildTimings;
}

/** One explicit ABI follows the Native package through build and verification. */
export function resolveHarmonyAbi(value = 'arm64-v8a') {
  if (value !== 'arm64-v8a' && value !== 'x86_64') fail(`unsupported Harmony ABI: ${value}`, 2);
  return value;
}

/** One explicit ArkTS buildMode follows Hvigor, lowering checks, and app identity independently from coreProfile and signing. */
export function resolveBuildMode(value, { buildClass = 'iteration', channel } = {}) {
  const releaseRequired = channel === 'RC' || channel === 'REL';
  const resolved = value === undefined
    ? (buildClass === 'acceptance' || releaseRequired ? 'release' : 'debug')
    : value;
  if (resolved !== 'debug' && resolved !== 'release') {
    fail('--build-mode must be debug or release', 2);
  }
  if (releaseRequired && resolved !== 'release') {
    fail('RC/REL builds require --build-mode release', 2);
  }
  return resolved;
}

/** Return true only when Hvigor exited cleanly from an ArkTS compile error without daemon or native/packaging failure. */
export function isCleanArkTsCompileFailure(result) {
  if (!result || result.error !== undefined || (result.signal !== null && result.signal !== undefined)) return false;
  if (!Number.isInteger(result.status) || result.status === 0) return false;
  const output = stripVTControlCharacters(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  if (!/> hvigor ERROR: Failed :entry:default@CompileArkTS\b/.test(output)) return false;
  if (!/COMPILE RESULT:FAIL\s*\{ERROR:\d+/.test(output)) return false;
  if (/Server has disconnected|ABORT_WORK|Failed :entry:default@(?:BuildNative|ConfigureCmake|PackageHap|SignHap|ProcessLibs|DoNativeStrip)/i.test(output)) {
    return false;
  }
  return true;
}

export function measureBuildStep(label, action) {
  const timing = activeBuildTimings;
  if (!timing) return action();
  const parent = timing.parent;
  const key = parent ? `${parent}.${label}` : label;
  const started = performance.now();
  timing.parent = key;
  try {
    return action();
  } finally {
    timing.parent = parent;
    timing.steps.set(key, (timing.steps.get(key) ?? 0) + performance.now() - started);
  }
}

export function buildTimingBreakdown() {
  return Object.fromEntries([...activeBuildTimings.steps].map(([key, milliseconds]) =>
    [key, Math.round(milliseconds * 100) / 100]));
}

export function recordBuildElapsed(label, started) {
  const steps = activeBuildTimings?.steps;
  if (steps) steps.set(label, (steps.get(label) ?? 0) + performance.now() - started);
}

export function finishBuildAttempt(error, env = process.env) {
  if (activeBuildTimings) activeBuildAttempt.report.timingBreakdownMs = buildTimingBreakdown();
  let lease;
  try { lease = acquireBuildLease(env); }
  catch { /* A busy lease may have caused this failure. Preserve the receipt and defer pruning. */ }
  try {
    activeBuildAttempt.finish(error);
    if (lease) activeBuildAttempt.prune();
  } finally {
    try { lease?.release(); }
    catch (releaseError) { console.warn(`Reader HAP attempt retention could not release the build lease: ${releaseError.message}`); }
  }
}

export function run(binary, args, options = {}) {
  const started = performance.now();
  // Only commands whose diagnostics were already public/inherited are logged.
  // ZIP bytes and signer/CMS inspection may contain private material.
  const stage = options.stdio === 'inherit' ? activeBuildAttempt?.begin(binary, args) : undefined;
  const result = portableSpawnSync(binary, args, {
    cwd: options.cwd ?? REPO_ROOT,
    encoding: options.encoding !== undefined ? options.encoding : 'utf8',
    maxBuffer: options.maxBuffer ?? 256 * 1024 * 1024,
    stdio: activeBuildAttempt && options.stdio === 'inherit' ? 'pipe' : options.stdio ?? 'pipe',
    env: options.env ?? process.env,
    timeout: options.timeoutMs,
    killSignal: 'SIGKILL',
  });
  if (stage) {
    activeBuildAttempt.end(stage, result, Math.ceil(performance.now() - started));
    if (options.stdio === 'inherit') process.stdout.write(activeBuildAttempt.redact(`${result.stdout ?? ''}${result.stderr ?? ''}`));
  }
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0 && !options.allowFailure) {
    const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : '';
    const stdout = typeof result.stdout === 'string' ? result.stdout.trim() : '';
    fail(`${binary} failed (${result.status}): ${stderr || stdout || '<no output>'}`);
  }
  return result;
}

// The worker runs the existing synchronous command and reports the child's
// duration independently of synchronous probes on the main thread.
export async function prepareDuringNativePreflight(args, prepare, onNativeTiming) {
  const worker = new Worker(HAP_PIPELINE_ENTRY, { workerData: { hapNativePreflight: args } });
  const native = new Promise((resolveResult, reject) => {
    let result;
    let workerError;
    worker.once('message', message => { result = message; });
    worker.once('error', error => { workerError = error; });
    worker.once('exit', code => {
      if (workerError || code !== 0 || !result) {
        reject(workerError ?? new Error('Native preflight worker exited without a result (' + code + ')'));
      } else resolveResult(result);
    });
  });
  const [verification, prepared] = await Promise.allSettled([native, Promise.resolve().then(prepare)]);
  if (verification.status === 'rejected') throw verification.reason;
  const { milliseconds, error } = verification.value;
  onNativeTiming?.(milliseconds);
  if (error) throw Object.assign(new Error(error.message), error);
  if (prepared.status === 'rejected') throw prepared.reason;
  return prepared.value;
}

export function runNativePreflightWorker(args) {
  const started = performance.now();
  let failure;
  try {
    run(process.execPath, args);
  } catch (error) {
    failure = { name: error.name, message: error.message, code: error.code, exitCode: error.exitCode };
  }
  return { milliseconds: performance.now() - started, error: failure };
}

export function capture(binary, args, options = {}) {
  const result = run(binary, args, options);
  return typeof result.stdout === 'string' ? result.stdout.trim() : result.stdout;
}

export function option(options, key, fallback = undefined) {
  const value = options.get(key);
  return typeof value === 'string' ? value : fallback;
}

export function requiredOption(options, key) {
  const value = option(options, key);
  if (value === undefined || value.length === 0) fail(`missing ${key}`, 2);
  return value;
}

export function retentionLimit(options) {
  const value = option(options, '--keep-runs', process.env.READER_HAP_KEEP_RUNS ?? String(DEFAULT_RETAIN_RUNS));
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 100) fail('--keep-runs must be 1..100', 2);
  return Number(value);
}

export function gitRecord(repo, includeMain = false) {
  const commit = capture('git', ['-C', repo, 'rev-parse', 'HEAD']);
  const statusText = capture('git', [
    '-C', repo, 'status', '--porcelain=v1', '--untracked-files=normal',
  ]);
  return {
    repo,
    commit,
    ...(includeMain ? { mainCommit: capture('git', ['-C', repo, 'rev-parse', 'refs/heads/main']) } : {}),
    dirty: statusText.length > 0,
    status: statusText.length > 0 ? statusText.split('\n') : [],
  };
}

export function hapMainlineSources() {
  const sources = Object.fromEntries([['harmony', REPO_ROOT], ['core', CORE_ROOT]].map(([name, repo]) => {
    const source = gitRecord(repo, true);
    const branches = capture('git', ['-C', repo, 'for-each-ref', '--no-merged', 'refs/heads/main',
      '--format=%(refname:short) %(objectname)', 'refs/heads']);
    return [name, { ...source, unmerged: branches ? branches.split('\n') : [] }];
  }));
  const { core } = sources;
  if (!core.dirty && core.commit === core.mainCommit) {
    const snapshot = coreBuildSnapshot(CORE_ROOT);
    if (snapshot.gitIdentity.gitCommit !== core.commit || snapshot.gitIdentity.gitDirty) {
      fail('Core main changed while reading its build inputs');
    }
    core.inputFingerprint = snapshot.fingerprint;
    const pin = JSON.parse(readFileSync(resolve(REPO_ROOT, 'scripts/core-dependency.json'), 'utf8'));
    if (/^[a-f0-9]{40}$/.test(pin.coreCommit ?? '') && pin.coreInputFingerprint === core.inputFingerprint &&
        run('git', ['-C', CORE_ROOT, 'merge-base', '--is-ancestor', pin.coreCommit, core.mainCommit],
          { allowFailure: true }).status === 0) core.equivalentPin = pin.coreCommit;
  }
  return sources;
}
