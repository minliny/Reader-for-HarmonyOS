#!/usr/bin/env node

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, win32 } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { latestHapInstallReceipt, latestPublishedSignedHap } from './hap-pipeline/locks-and-retention.mjs';
import { harmonySccacheEnv, nativeInputPaths } from './hap-pipeline/native-inputs.mjs';
import { sha256Bytes } from './hap-pipeline/workspace-fingerprint.mjs';
import { parseConnectedTargets } from './hap-pipeline/deploy-and-verify.mjs';
import { resolveCargoBuildDir, resolveCargoTargetDir } from './lib/cargo-target-dir.mjs';
import { parsePackageManifest } from './lib/native-package-manifest.mjs';
import { portableSpawnSync, resolveHarmonyTool } from './lib/harmony-toolchain.mjs';
import { resolveReaderCoreRoot, resolveWorkspaceRoot } from './lib/workspace-repositories.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE_ROOT = resolveWorkspaceRoot(REPO_ROOT);
const CORE_ROOT = resolveReaderCoreRoot({ repoRoot: REPO_ROOT });

function usage() {
  console.log(`Usage: node scripts/deliver-local.mjs [options]
Cross-platform local HarmonyOS delivery helper (Cargo NAPI + HAP build + fused preserve-data install).

Options:
  --abi <x86_64|arm64-v8a|both>   Target ABI(s) to build (default: x86_64)
  --clean                         Disable --incremental HAP build (default: incremental enabled)
  --fast                          DEV iteration preset: enables --core-profile smoke (unless overridden)
  --rebuild-core                  Rebuild Core NAPI (WSL2 on Windows; native bash on macOS/Linux), then sync-native
  --core-profile <release|smoke>  Core Cargo profile (default: release; smoke under --fast)
  --install-vm                    Install built x86_64 signed HAP onto emulator/VM preserving data
  --install-physical              Install built arm64-v8a signed HAP onto connected physical device preserving data
  --backup-storage                Opt-in: pull device DB before install for external backup & storage_inspect
  --no-launch                     Pass --no-launch when installing onto target device
  --timings                       Enable READER_HAP_TIMINGS=1 breakdown for HAP builds
  --vm-target <endpoint>          VM HDC target (auto-discovered if omitted)
  --physical-target <serial>      Physical HDC target (auto-discovered if omitted)
  --vm-server <endpoint>          HDC server override (default: 127.0.0.1:8710, or auto WSL gateway for --backup-storage)
  --vm-log <path>                 VM Emulator.log path (auto-discovered newest deployed Emulator.log if omitted)
  --wsl-distro <name>             Windows-only WSL2 distro override (auto-detected if omitted)
  --dry-run                       Print planned steps without running them
  -h, --help                      Show this help`);
}

function fail(message, exitCode = 2) {
  throw Object.assign(new Error(message), { exitCode });
}

function parseArgs(argv) {
  let coreProfileSet = false;
  const options = {
    abi: 'x86_64',
    incremental: true,
    fast: false,
    rebuildCore: false,
    coreProfile: 'release',
    installVm: false,
    installPhysical: false,
    backupStorage: false,
    noLaunch: false,
    timings: false,
    vmTarget: process.env.READER_VM_TARGET || '',
    physicalTarget: process.env.READER_PHYSICAL_TARGET || '',
    vmServer: process.env.READER_HDC_SERVER_KEY || '',
    vmLog: process.env.READER_VM_LOG || '',
    wslDistro: process.env.READER_WSL_DISTRO || '',
    dryRun: false,
    help: false,
  };
  const takeValue = (flag, i) => {
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) fail(`${flag} requires a value`);
    return value;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--clean') options.incremental = false;
    else if (arg === '--fast') options.fast = true;
    else if (arg === '--rebuild-core') options.rebuildCore = true;
    else if (arg === '--install-vm') options.installVm = true;
    else if (arg === '--install-physical') options.installPhysical = true;
    else if (arg === '--backup-storage') options.backupStorage = true;
    else if (arg === '--no-launch') options.noLaunch = true;
    else if (arg === '--timings') options.timings = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--abi') {
      options.abi = takeValue('--abi', i);
      i += 1;
    } else if (arg === '--core-profile') {
      options.coreProfile = takeValue('--core-profile', i);
      coreProfileSet = true;
      i += 1;
    } else if (arg === '--vm-target') {
      options.vmTarget = takeValue('--vm-target', i);
      i += 1;
    } else if (arg === '--physical-target') {
      options.physicalTarget = takeValue('--physical-target', i);
      i += 1;
    } else if (arg === '--vm-server') {
      options.vmServer = takeValue('--vm-server', i);
      i += 1;
    } else if (arg === '--vm-log') {
      options.vmLog = takeValue('--vm-log', i);
      i += 1;
    } else if (arg === '--wsl-distro') {
      options.wslDistro = takeValue('--wsl-distro', i);
      i += 1;
    } else {
      fail(`unknown argument: ${arg}`);
    }
  }
  if (!['x86_64', 'arm64-v8a', 'both'].includes(options.abi)) {
    fail('--abi must be x86_64, arm64-v8a, or both');
  }
  if (!['release', 'smoke'].includes(options.coreProfile)) {
    fail('--core-profile must be release or smoke');
  }
  if (options.fast) {
    if (!coreProfileSet) options.coreProfile = 'smoke';
  }
  const abis = options.abi === 'both' ? ['x86_64', 'arm64-v8a'] : [options.abi];
  if (options.installVm && !abis.includes('x86_64')) {
    fail('--install-vm requires x86_64 (use --abi x86_64 or --abi both)');
  }
  if (options.installPhysical && !abis.includes('arm64-v8a')) {
    fail('--install-physical requires arm64-v8a (use --abi arm64-v8a or --abi both)');
  }
  return { ...options, abis };
}

function shQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function toPosixPath(inputPath, wslDistro) {
  if (inputPath.startsWith('/')) return inputPath;
  const resolved = win32.isAbsolute(inputPath) ? inputPath : resolve(inputPath);
  const wslShare = /^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)(\\.*)$/i.exec(resolved);
  if (wslShare) {
    if (wslShare[1].toLowerCase() !== wslDistro?.toLowerCase()) fail('The path belongs to another WSL distribution');
    return wslShare[2].replaceAll('\\', '/');
  }
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(resolved);
  if (!match) return resolved.replaceAll('\\', '/');
  return `/mnt/${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}`;
}

function cleanWslText(value) {
  return String(value ?? '').replaceAll('\u0000', '').replace(/^\uFEFF/, '');
}

function detectWslDistro(override) {
  if (process.platform !== 'win32') return undefined;
  if (override) return override;
  const result = portableSpawnSync('wsl.exe', ['-l', '-q'], { encoding: 'utf8' });
  if (result.status === 0) {
    const first = cleanWslText(result.stdout).split(/\r?\n/).map(line => line.trim()).find(Boolean);
    if (first) return first;
  }
  return 'Ubuntu-24.04';
}

function runPosixShell(wslDistro, script) {
  if (process.platform !== 'win32') {
    return ['bash', ['-lc', script]];
  }
  return ['wsl.exe', ['-d', wslDistro, '--', 'bash', '-lc', script]];
}

export function queryPosixShell(wslDistro, script) {
  const [command, args] = runPosixShell(wslDistro, script);
  const result = portableSpawnSync(command, args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) return '';
  const output = cleanWslText(result.stdout);
  return output.endsWith('\n') ? output.slice(0, -1) : output;
}

export function wslCargoDirectoryCommand(wslDistro, corePosix, hostPosix, env = process.env) {
  const translateOverride = value => value && !value.startsWith('/') ? toPosixPath(resolve(CORE_ROOT, value), wslDistro) : value;
  const intermediate = env.CARGO_BUILD_BUILD_DIR;
  // Cargo expands relative expressions and templates from the WSL workspace.
  const buildDir = intermediate?.startsWith('/') ? intermediate : win32.isAbsolute(intermediate ?? '')
    ? toPosixPath(intermediate, wslDistro) : intermediate?.replaceAll('\\', '/');
  const overrides = Object.entries({
    CARGO_TARGET_DIR: translateOverride(env.CARGO_TARGET_DIR) ?? env.READER_WSL_CARGO_TARGET_DIR,
    CARGO_BUILD_TARGET_DIR: translateOverride(env.CARGO_BUILD_TARGET_DIR),
    CARGO_BUILD_BUILD_DIR: buildDir,
  }).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${shQuote(value)} `).join('');
  const resolver = `${hostPosix}/scripts/lib/cargo-target-dir.mjs`;
  const fallback = /^\/mnt\/[a-z](?:\/|$)/i.test(corePosix) ? ' "$HOME/.cache/reader-cargo-target"' : '';
  return `cd ${shQuote(corePosix)} && ${overrides}node ${shQuote(resolver)} --json ${shQuote(corePosix)}${fallback}`;
}

function resolvePosixCargoDirs(wslDistro, corePosix, hostPosix) {
  if (!wslDistro) {
    const targetDir = resolveCargoTargetDir(CORE_ROOT);
    return { targetDir, buildDir: resolveCargoBuildDir(CORE_ROOT, { ...process.env, CARGO_TARGET_DIR: targetDir }) };
  }
  const result = queryPosixShell(wslDistro, wslCargoDirectoryCommand(wslDistro, corePosix, hostPosix));
  if (result) return JSON.parse(result);
}

function resolveWslHostHdcServer(wslDistro) {
  const gateway = queryPosixShell(wslDistro, "ip route show default 2>/dev/null | awk '{print $3; exit}'").trim();
  return gateway ? `${gateway}:8710` : '127.0.0.1:8710';
}

function discoverWindowsDevEcoSdk() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  for (const base of roots) {
    for (const rel of ['Huawei/DevEco Studio', 'Huawei/DevEcoStudio', 'DevEco Studio']) {
      const studioDir = resolve(base, rel);
      const sdkDir = resolve(studioDir, 'sdk');
      if (existsSync(sdkDir)) return { studioDir, sdkDir };
    }
  }
  return undefined;
}

function resolveHostBuildEnv(baseEnv, wslDistro, posixCargoTargetDir) {
  const targetDir = wslDistro && posixCargoTargetDir
    ? `\\\\wsl.localhost\\${wslDistro}${posixCargoTargetDir.replaceAll('/', '\\')}`
    : posixCargoTargetDir ?? resolveCargoTargetDir(CORE_ROOT, baseEnv);
  const env = harmonySccacheEnv({ ...baseEnv, CARGO_TARGET_DIR: targetDir });
  if (process.platform !== 'win32') return env;
  const discovered = discoverWindowsDevEcoSdk();
  if (discovered && (!env.READER_HARMONY_SDK_HOME || /harmony-clt-6\.1\.0/i.test(env.READER_HARMONY_SDK_HOME))) {
    env.READER_DEVECO_HOME = env.READER_DEVECO_HOME || discovered.studioDir;
    env.READER_HARMONY_SDK_HOME = discovered.sdkDir;
  }
  return env;
}

function discoverNewestEmulatorLog() {
  const roots = [];
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) roots.push(resolve(process.env.LOCALAPPDATA, 'Huawei/Emulator/deployed'));
    roots.push(resolve(homedir(), 'AppData/Local/Huawei/Emulator/deployed'));
  } else if (process.platform === 'darwin') {
    const appSupport = resolve(homedir(), 'Library/Application Support/Huawei');
    if (existsSync(appSupport)) {
      for (const entry of readdirSync(appSupport, { withFileTypes: true })) {
        if (entry.isDirectory()) roots.push(resolve(appSupport, entry.name, 'emulator/deployed'));
      }
    }
    roots.push(resolve(homedir(), '.Huawei/Emulator/deployed'));
  } else {
    roots.push(resolve(homedir(), '.Huawei/Emulator/deployed'));
  }
  let best;
  for (const root of new Set(roots)) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate = resolve(root, entry.name, 'Log/Emulator.log');
      try {
        const stat = lstatSync(candidate);
        if (stat.isFile() && (!best || stat.mtimeMs > best.mtimeMs)) {
          best = { path: candidate, mtimeMs: stat.mtimeMs };
        }
      } catch { /* Ignore incomplete emulator directories. */ }
    }
  }
  return best?.path;
}

function discoverConnectedTargets(hostEnv, serverKey) {
  try {
    const hdc = resolveHarmonyTool('hdc', { cwd: REPO_ROOT, env: hostEnv });
    const result = portableSpawnSync(hdc, ['-s', serverKey, 'list', 'targets', '-v'], {
      cwd: REPO_ROOT,
      env: hostEnv,
      encoding: 'utf8',
    });
    if (result.status !== 0) return [];
    return parseConnectedTargets(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  } catch {
    return [];
  }
}

function isTcpTarget(target) {
  return /^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(target) || /^\[[^\]]+\]:\d+$/.test(target);
}

function resolveVmTarget(explicit, hostEnv, serverKey) {
  if (explicit) return explicit;
  const tcp = discoverConnectedTargets(hostEnv, serverKey).filter(isTcpTarget);
  if (tcp.length === 1) return tcp[0];
  if (tcp.length > 1) fail(`multiple TCP VM targets connected (${tcp.join(', ')}); pass --vm-target <endpoint>`);
  return '127.0.0.1:5555';
}

function resolvePhysicalTarget(explicit, hostEnv, serverKey, dryRun) {
  if (explicit) return explicit;
  const physical = discoverConnectedTargets(hostEnv, serverKey).filter(target => !isTcpTarget(target));
  if (physical.length === 1) return physical[0];
  if (physical.length > 1) fail(`multiple physical targets connected (${physical.join(', ')}); pass --physical-target <serial>`);
  if (dryRun) return '<connected-physical-target>';
  fail('no connected physical target found; connect a device via USB/HDC or pass --physical-target <serial>');
}

function vendorMatchesNativePackage(abi, coreProfile, hostEnv) {
  try {
    const inputs = nativeInputPaths(CORE_ROOT, {
      ...hostEnv,
      READER_HARMONY_ABI: abi,
      READER_HARMONY_CORE_PROFILE: coreProfile,
    });
    const hostSoPath = resolve(REPO_ROOT, 'entry/libs', abi, 'libreader_core_napi.so');
    const hostContractPath = resolve(REPO_ROOT, 'entry/vendor/core-harmony/storage-contract.v1.json');
    const hostPkgPath = resolve(REPO_ROOT, 'entry/vendor/core-harmony/oh-package.json5');
    if (!existsSync(inputs.packageManifest) || !existsSync(hostSoPath) ||
        !existsSync(hostContractPath) || !existsSync(hostPkgPath)) {
      return false;
    }
    const { map: hashes } = parsePackageManifest(inputs.packageManifest);
    const expectedSo = hashes.get(`libs/${abi}/libreader_core_napi.so`) ?? hashes.get(`package/libs/${abi}/libreader_core_napi.so`);
    const expectedContract = hashes.get('storage-contract.v1.json') ?? hashes.get('package/storage-contract.v1.json');
    if (!expectedSo || !expectedContract) return false;
    return sha256Bytes(readFileSync(hostSoPath)) === expectedSo &&
      sha256Bytes(readFileSync(hostContractPath)) === expectedContract;
  } catch {
    return false;
  }
}

function runStep(name, command, args, { cwd = REPO_ROOT, env = process.env } = {}) {
  const started = performance.now();
  const result = portableSpawnSync(command, args, { cwd, env, stdio: 'inherit' });
  const milliseconds = Math.round(performance.now() - started);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw Object.assign(new Error(`${name} failed with exit code ${result.status ?? 1}`), {
      exitCode: result.status ?? 1,
    });
  }
  return { status: result.status ?? 0, milliseconds };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }
  if (options.rebuildCore && !existsSync(CORE_ROOT)) {
    fail(`Reader-Core sibling repository not found: ${CORE_ROOT}`, 1);
  }
  const wslDistro = detectWslDistro(options.wslDistro);
  const corePosix = toPosixPath(CORE_ROOT, wslDistro);
  const hostPosix = toPosixPath(REPO_ROOT, wslDistro);
  const { targetDir: posixCargoTargetDir, buildDir: posixCargoBuildDir } = resolvePosixCargoDirs(wslDistro, corePosix, hostPosix) ?? {};
  const needsPosixCargo = options.rebuildCore || (options.backupStorage && (options.installVm || options.installPhysical));
  if (needsPosixCargo && (!posixCargoTargetDir || !posixCargoBuildDir)) fail('Could not resolve the WSL Cargo directories');
  const hostBaseEnv = resolveHostBuildEnv(process.env, wslDistro, posixCargoTargetDir);
  const hostBuildEnv = options.timings ? { ...hostBaseEnv, READER_HAP_TIMINGS: '1' } : hostBaseEnv;
  const localServerKey = options.vmServer || '127.0.0.1:8710';
  const vmTarget = options.installVm ? resolveVmTarget(options.vmTarget, hostBaseEnv, localServerKey) : undefined;
  const physicalTarget = options.installPhysical
    ? resolvePhysicalTarget(options.physicalTarget, hostBaseEnv, localServerKey, options.dryRun)
    : undefined;
  const vmLog = options.installVm ? (options.vmLog || discoverNewestEmulatorLog()) : undefined;
  const resolvedVmLocation = options.installVm ? (vmLog ? 'local' : 'remote') : undefined;
  if (options.installVm && resolvedVmLocation === 'local' && !vmLog) {
    fail('VM emulator log not found; pass --vm-log <path> or --vm-server <endpoint>');
  }

  const pipeline = resolve(REPO_ROOT, 'scripts/hap-pipeline.mjs');
  const posixCargoEnv = posixCargoTargetDir ? `CARGO_TARGET_DIR=${shQuote(posixCargoTargetDir)}` : '';
  const buildDirEnv = posixCargoBuildDir ? ` CARGO_BUILD_BUILD_DIR=${shQuote(posixCargoBuildDir)}` : '';
  const cacheLimit = shQuote(hostBaseEnv.SCCACHE_CACHE_SIZE);
  const posixBuildEnv = `${posixCargoEnv}${buildDirEnv} SCCACHE_CACHE_SIZE=${wslDistro && !process.env.SCCACHE_CACHE_SIZE
    ? `\${SCCACHE_CACHE_SIZE:-${cacheLimit}}` : cacheLimit}`;

  const plannedSteps = [];
  let hostVendorDirty = false;
  const installTargets = new Map();
  if (options.installVm && !options.backupStorage) {
    installTargets.set('x86_64', {
      kind: 'vm',
      target: vmTarget,
      serverKey: localServerKey,
      flags: [
        '--target', vmTarget, '--target-kind', 'vm',
        '--vm-location', resolvedVmLocation,
        ...(vmLog ? ['--vm-log', vmLog] : []),
        ...(options.noLaunch ? ['--no-launch'] : []),
      ],
    });
  }
  if (options.installPhysical && !options.backupStorage) {
    installTargets.set('arm64-v8a', {
      kind: 'physical',
      target: physicalTarget,
      serverKey: localServerKey,
      flags: [
        '--target', physicalTarget, '--target-kind', 'physical',
        ...(options.noLaunch ? ['--no-launch'] : []),
      ],
    });
  }

  for (const abi of options.abis) {
    if (options.rebuildCore) {
      const [cmd, args] = runPosixShell(
        wslDistro,
        `cd ${shQuote(corePosix)} && ${posixBuildEnv} bash scripts/build-harmony-napi.sh --abi ${shQuote(abi)} --profile ${shQuote(options.coreProfile)}`,
      );
      plannedSteps.push({ name: `core-napi-${abi}`, command: cmd, args, cwd: WORKSPACE_ROOT });
      plannedSteps.push({
        name: `sync-native-${abi}`,
        command: process.execPath,
        args: [pipeline, 'sync-native', '--abi', abi, '--core-profile', options.coreProfile],
        cwd: REPO_ROOT,
        env: hostBaseEnv,
      });
      hostVendorDirty = true;
    } else if (hostVendorDirty || !vendorMatchesNativePackage(abi, options.coreProfile, hostBaseEnv)) {
      plannedSteps.push({
        name: `sync-native-${abi}`,
        command: process.execPath,
        args: [pipeline, 'sync-native', '--abi', abi, '--core-profile', options.coreProfile],
        cwd: REPO_ROOT,
        env: hostBaseEnv,
      });
      hostVendorDirty = true;
    }

    const fused = installTargets.get(abi);
    const commonBuildArgs = [
      '--class', 'iteration',
      ...(options.incremental ? ['--incremental'] : []),
      '--abi', abi, '--core-profile', options.coreProfile,
    ];
    if (fused) {
      plannedSteps.push({
        name: `hap-build-and-install-${abi}`,
        abi,
        fusedTarget: fused,
        command: process.execPath,
        args: [pipeline, 'build-and-install', ...commonBuildArgs, ...fused.flags],
        cwd: REPO_ROOT,
        env: { ...hostBuildEnv, READER_HDC_SERVER_KEY: fused.serverKey },
      });
    } else {
      plannedSteps.push({
        name: `hap-build-${abi}`,
        abi,
        command: process.execPath,
        args: [pipeline, 'build', ...commonBuildArgs],
        cwd: REPO_ROOT,
        env: hostBuildEnv,
      });
    }
  }

  const backupServerKey = options.vmServer ||
    (process.platform === 'win32' && options.installVm && options.backupStorage
      ? resolveWslHostHdcServer(wslDistro)
      : localServerKey);

  if (options.dryRun) {
    const backupPlan = [];
    if (options.backupStorage && options.installVm) {
      const vmLogPosix = vmLog ? toPosixPath(vmLog, wslDistro) : '';
      backupPlan.push({
        abi: 'x86_64',
        kind: 'vm',
        mode: 'posix-backup-storage',
        storageInspectorCheck: `verifyStorageInspector -> rebuild only if stale`,
        command: runPosixShell(
          wslDistro,
          `cd ${shQuote(hostPosix)} && READER_HDC_SERVER_KEY=${shQuote(backupServerKey)} ${posixCargoEnv} ` +
          `node scripts/hap-pipeline.mjs install --manifest <built-x86_64-manifest> ` +
          `--target ${shQuote(vmTarget)} --target-kind vm --vm-location ${vmLog ? 'remote' : 'remote'} ` +
          `${vmLog ? `--vm-log ${shQuote(vmLogPosix)} ` : ''}--artifact signed --backup-storage${options.noLaunch ? ' --no-launch' : ''}`,
        ),
      });
    }
    if (options.backupStorage && options.installPhysical) {
      backupPlan.push({
        abi: 'arm64-v8a',
        kind: 'physical',
        mode: 'posix-backup-storage',
        storageInspectorCheck: `verifyStorageInspector -> rebuild only if stale`,
        command: runPosixShell(
          wslDistro,
          `cd ${shQuote(hostPosix)} && READER_HDC_SERVER_KEY=${shQuote(backupServerKey)} ${posixCargoEnv} ` +
          `node scripts/hap-pipeline.mjs install --manifest <built-arm64-manifest> ` +
          `--target ${shQuote(physicalTarget)} --target-kind physical ` +
          `--artifact signed --backup-storage${options.noLaunch ? ' --no-launch' : ''}`,
        ),
      });
    }
    console.log(JSON.stringify({
      status: 'DRY_RUN',
      platform: process.platform,
      wslDistro: wslDistro ?? null,
      posixCargoTargetDir,
      posixCargoBuildDir,
      abis: options.abis,
      incremental: options.incremental,
      fast: options.fast,
      coreProfile: options.coreProfile,
      rebuildCore: options.rebuildCore,
      installVm: options.installVm,
      installPhysical: options.installPhysical,
      backupStorage: options.backupStorage,
      steps: plannedSteps.map(({ name, command, args }) => ({ name, command, args })),
      backupPlan,
    }, null, 2));
    return;
  }

  const totalStarted = performance.now();
  const timingsMs = {};
  const runs = {};
  const installs = {};

  for (const step of plannedSteps) {
    const res = runStep(step.name, step.command, step.args, { cwd: step.cwd, env: step.env });
    timingsMs[step.name] = res.milliseconds;
    if (step.abi) {
      const latest = latestPublishedSignedHap(step.abi);
      if (!latest) fail(`signed manifest missing after ${step.name}`, 1);
      runs[step.abi] = {
        runId: latest.manifest.runId,
        appBuildId: latest.manifest.expectedVersion?.appBuildId,
        incremental: latest.manifest.incremental,
        manifest: latest.path,
        hapSha256: latest.manifest.artifacts.find(a => a.kind === 'signed')?.sha256,
      };
      if (step.fusedTarget) {
        const receiptInfo = latestHapInstallReceipt(dirname(latest.path), {
          targetKind: step.fusedTarget.kind,
          targetRef: sha256Bytes(step.fusedTarget.target).slice(0, 12),
        });
        if (receiptInfo) {
          installs[step.fusedTarget.kind] = {
            receipt: resolve(dirname(latest.path), receiptInfo.file),
            install: receiptInfo.receipt.install,
            launch: receiptInfo.receipt.launch,
            dataPolicy: receiptInfo.receipt.dataPolicy,
            uid: receiptInfo.receipt.postInstall?.uid,
            timingsMs: receiptInfo.receipt.timingsMs,
          };
        }
      }
    }
  }

  if (options.backupStorage && (options.installVm || options.installPhysical)) {
    const backupTargets = [];
    if (options.installVm) {
      backupTargets.push({ abi: 'x86_64', kind: 'vm', target: vmTarget, vmLocation: 'remote', vmLog: vmLog ? toPosixPath(vmLog, wslDistro) : '' });
    }
    if (options.installPhysical) {
      backupTargets.push({ abi: 'arm64-v8a', kind: 'physical', target: physicalTarget });
    }
    let inspectorChecked = false;
    for (const item of backupTargets) {
      const runInfo = runs[item.abi];
      if (!runInfo) fail(`missing ${item.abi} run for ${item.kind} install`, 1);
      const manifestPosix = toPosixPath(runInfo.manifest, wslDistro);
      if (!inspectorChecked) {
        const inspectorVerifyScript =
          `cd ${shQuote(corePosix)} && ${posixCargoEnv} node --input-type=module -e ` +
          shQuote(
            'import { readFileSync } from "node:fs"; import { resolve } from "node:path"; ' +
            'import { verifyStorageInspector } from "./scripts/storage-inspector-identity.mjs"; ' +
            'const manifest = JSON.parse(readFileSync(process.argv[1], "utf8")); ' +
            'const candidate = manifest.artifacts?.find(a => a.kind === "signed")?.storageCapability; ' +
            'verifyStorageInspector(resolve(process.env.CARGO_TARGET_DIR, "storage-inspector"), candidate);',
          ) + ` ${shQuote(manifestPosix)} >/dev/null 2>&1`;
        const [checkCmd, checkArgs] = runPosixShell(wslDistro, inspectorVerifyScript);
        const checkStarted = performance.now();
        const checkResult = portableSpawnSync(checkCmd, checkArgs, { cwd: REPO_ROOT, stdio: 'inherit' });
        timingsMs.storageInspectorCheck = Math.round(performance.now() - checkStarted);
        if (checkResult.error) throw checkResult.error;
        if (checkResult.status !== 0) {
          const [buildCmd, buildArgs] = runPosixShell(
            wslDistro,
            `cd ${shQuote(corePosix)} && ${posixBuildEnv} bash scripts/build-storage-inspector.sh`,
          );
          timingsMs.storageInspectorBuild = runStep('storage-inspector-build', buildCmd, buildArgs).milliseconds;
        }
        inspectorChecked = true;
      }
      const routeArgs = item.kind === 'vm'
        ? `--target-kind vm --vm-location ${item.vmLocation}${item.vmLog ? ` --vm-log ${shQuote(item.vmLog)}` : ''}`
        : '--target-kind physical';
      const [installCmd, installArgs] = runPosixShell(
        wslDistro,
        `cd ${shQuote(hostPosix)} && READER_HDC_SERVER_KEY=${shQuote(backupServerKey)} ${posixCargoEnv} ` +
        `node scripts/hap-pipeline.mjs install --manifest ${shQuote(manifestPosix)} ` +
        `--target ${shQuote(item.target)} ${routeArgs} --artifact signed --backup-storage${options.noLaunch ? ' --no-launch' : ''}`,
      );
      timingsMs[`backup-install-${item.kind}`] = runStep(`backup-install-${item.kind}`, installCmd, installArgs).milliseconds;
      const receiptInfo = latestHapInstallReceipt(dirname(runInfo.manifest), {
        targetKind: item.kind,
        targetRef: sha256Bytes(item.target).slice(0, 12),
      });
      if (receiptInfo) {
        installs[item.kind] = {
          receipt: resolve(dirname(runInfo.manifest), receiptInfo.file),
          install: receiptInfo.receipt.install,
          launch: receiptInfo.receipt.launch,
          dataPolicy: receiptInfo.receipt.dataPolicy,
          uid: receiptInfo.receipt.postInstall?.uid,
          timingsMs: receiptInfo.receipt.timingsMs,
        };
      }
    }
  }

  timingsMs.total = Math.round(performance.now() - totalStarted);
  console.log(JSON.stringify({
    status: 'PASS',
    incremental: options.incremental,
    fast: options.fast,
    abis: options.abis,
    runs,
    ...(Object.keys(installs).length > 0 ? { installs } : {}),
    timingsMs,
  }, null, 2));
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1;
  }
}
