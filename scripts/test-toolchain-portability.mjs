#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { queryPosixShell, wslCargoDirectoryCommand } from './deliver-local.mjs';
import { portableSpawnSync, resolveHarmonyTool, windowsBatchCommand } from './lib/harmony-toolchain.mjs';
import { privateWindowsAcl } from './lib/private-file.cjs';
import { findBuiltHaps, nativeInputPaths, requireAcceptanceInputs } from './hap-pipeline.mjs';

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'reader-toolchain-portability-')));
const put = (path, bytes = '') => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); return path; };
const env = { PATH: '', READER_DEVECO_HOME: join(root, 'Studio With Spaces') };
const scripts = dirname(fileURLToPath(import.meta.url));
try {
  const sdk = join(env.READER_DEVECO_HOME, 'sdk/default/openharmony');
  mkdirSync(join(sdk, 'ets/build-tools/ets-loader'), { recursive: true });
  const hdc = put(join(sdk, 'toolchains/hdc.exe'));
  const cli = put(join(env.READER_DEVECO_HOME, 'tools/hvigor/bin/hvigorw.js'));
  const ohpm = put(join(env.READER_DEVECO_HOME, 'tools/ohpm/bin/ohpm.bat'));
  assert.equal(resolveHarmonyTool('sdkHome', { env, platform: 'win32' }), sdk);
  assert.equal(resolveHarmonyTool('hdc', { env, platform: 'win32' }), hdc);
  assert.equal(resolveHarmonyTool('hvigorw', { env, platform: 'win32' }), cli);
  assert.equal(resolveHarmonyTool('ohpm', { env, platform: 'win32' }), ohpm);
  assert.equal(resolveHarmonyTool('etsLoader', { env, platform: 'linux' }), join(sdk, 'ets/build-tools/ets-loader'));
  const explicit = put(join(root, 'explicit/hdc.exe'));
  assert.equal(resolveHarmonyTool('hdc', { env: { ...env, HDC: explicit }, platform: 'win32' }), explicit);
  assert.throws(() => resolveHarmonyTool('hdc', { env: { ...env, HDC: join(root, 'missing') }, required: false }), /explicit setting/);
  assert.throws(() => resolveHarmonyTool('sdkHome', { env: { PATH: '', READER_HARMONY_SDK_HOME: join(root, 'missing') } }), /READER_HARMONY_SDK_HOME/);
  const bin = join(root, 'path bin');
  put(join(bin, 'hdc.exe'));
  assert.equal(resolveHarmonyTool('hdc', { env: { PATH: `${bin};${root}` }, platform: 'win32' }), join(bin, 'hdc.exe'));
  const project = join(root, 'project');
  put(join(project, 'local.properties'), `sdk.dir=${join(env.READER_DEVECO_HOME, 'sdk').replaceAll('\\', '\\\\')}\n`);
  assert.equal(resolveHarmonyTool('sdkHome', { env: { PATH: '' }, cwd: project }), sdk);
  const nodeCli = put(join(root, 'echo.mjs'), 'console.log(JSON.stringify(process.argv.slice(2)))');
  assert.deepEqual(JSON.parse(portableSpawnSync(nodeCli, ['path with spaces', 'a&b'], { encoding: 'utf8' }).stdout), ['path with spaces', 'a&b']);
  const devEcoBuild = (...args) => portableSpawnSync(process.execPath, [join(scripts, 'deveco-build.mjs'), ...args], {
    env: { ...process.env, READER_NODE: process.execPath, HVIGORW: nodeCli }, encoding: 'utf8',
  });
  const receivedHvigorArgs = (...args) => {
    const result = devEcoBuild(...args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const debugModule = ['--mode', 'module', '-p', 'module=entry@default', '-p', 'product=default',
    '-p', 'requiredDeviceType=phone', '-p', 'buildMode=debug'];
  const incrementalFlags = ['--analyze=normal', '--parallel', '--incremental', '--daemon'];
  assert.deepEqual(receivedHvigorArgs('--compile-only'), [...debugModule, 'default@CompileArkTS', ...incrementalFlags]);
  assert.deepEqual(receivedHvigorArgs(), [...debugModule, 'assembleHap', ...incrementalFlags]);
  assert.deepEqual(receivedHvigorArgs('tasks', '--no-daemon'), ['tasks', '--no-daemon']);
  const mixedTasks = devEcoBuild('--compile-only', 'assembleHap');
  assert.equal(mixedTasks.status, 1);
  assert.equal(mixedTasks.stdout, '');
  assert.match(mixedTasks.stderr, /--compile-only must be used on its own/);
  assert.equal(windowsBatchCommand('C:\\Program Files (x86)\\ohpm.cmd', ['--cache', 'D:\\build cache', '']),
    '"C:\\Program Files (x86)\\ohpm.cmd" "--cache" "D:\\build cache" ""');
  assert.throws(() => windowsBatchCommand('ohpm.cmd', ['name & command']), /shell syntax/);
  assert.throws(() => windowsBatchCommand('ohpm.cmd', ['%SECRET%']), /shell syntax/);
  assert.equal(windowsBatchCommand('ohpm.cmd', ['D:\\build cache\\']), '"ohpm.cmd" "D:\\build cache\\\\"');
  const sid = 'S-1-5-21-111-222-333-1001';
  assert.equal(privateWindowsAcl(`D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;${sid})`, sid), true);
  assert.equal(privateWindowsAcl(`D:\\private\\profile.json\r\nD:PAI(A;;FA;;;SY)(A;;FA;;;${sid})\r\n`, sid), true);
  assert.equal(privateWindowsAcl('D:(A;;FR;;;WD)', sid), false);
  assert.equal(privateWindowsAcl('D:(A;;FR;;;AU)', sid), false);
  assert.equal(privateWindowsAcl(`D:(OA;;FA;;;${sid})`, sid), false);
  assert.equal(privateWindowsAcl('', sid), false);
  const core = join(root, 'core');
  const cargoEnv = { CARGO_HOME: join(root, 'cargo home') };
  const identityTail = 'harmony-napi/arm64-v8a/core-build-identity.json';
  const oldInputs = nativeInputPaths(core, cargoEnv);
  assert.equal(oldInputs.identity, join(core, 'target', identityTail));
  for (const path of Object.values(oldInputs)) put(path, 'stale default output');
  const external = join(root, 'external cargo outputs');
  const redirected = nativeInputPaths(core, { CARGO_TARGET_DIR: external });
  assert.equal(redirected.identity, join(external, 'harmony-napi/arm64-v8a/core-build-identity.json'));
  assert.equal(nativeInputPaths(core, { CARGO_TARGET_DIR: external, READER_HARMONY_CORE_PROFILE: 'smoke' }).identity,
    join(external, 'harmony-napi/arm64-v8a/smoke/core-build-identity.json'));
  assert.throws(() => requireAcceptanceInputs(core, { CARGO_TARGET_DIR: external }), /acceptance input missing/);
  for (const path of Object.values(redirected)) put(path, 'current external output');
  assert.deepEqual(requireAcceptanceInputs(core, { CARGO_TARGET_DIR: external }), redirected);
  assert.equal(nativeInputPaths(core, { CARGO_TARGET_DIR: '../relative-cache' }).identity,
    join(root, 'relative-cache/harmony-napi/arm64-v8a/core-build-identity.json'));
  const main = join(root, 'main Core');
  const checkout = join(root, 'linked Core');
  const gitDir = join(main, '.git/worktrees/linked');
  put(join(main, 'Cargo.toml'), '[workspace]\n');
  put(join(checkout, '.git'), `gitdir: ${gitDir}\n`);
  put(join(gitDir, 'commondir'), '../..\n');
  const producerOutput = (env, ...args) => {
    const child = portableSpawnSync(process.execPath, [join(scripts, 'lib/cargo-target-dir.mjs'), ...args], {
      cwd: root, env, encoding: 'utf8',
    });
    assert.equal(child.status, 0, child.stderr);
    return child.stdout.slice(0, -1);
  };
  const producerTarget = env => producerOutput(env, checkout);
  assert.equal(producerTarget(cargoEnv), join(main, 'target'));
  assert.equal(nativeInputPaths(checkout, cargoEnv).identity, join(main, 'target', identityTail));
  const fallback = join(root, 'WSL private home target');
  assert.equal(JSON.parse(producerOutput(cargoEnv, '--json', checkout, fallback)).targetDir, fallback);
  put(join(cargoEnv.CARGO_HOME, 'config.toml'), `[build]\ntarget-dir = ${JSON.stringify(external)}\n`);
  assert.equal(producerTarget(cargoEnv), external);
  assert.equal(JSON.parse(producerOutput(cargoEnv, '--json', checkout, fallback)).targetDir, external);
  assert.equal(nativeInputPaths(checkout, cargoEnv).identity, join(external, identityTail));
  const explicitCargoEnv = { ...cargoEnv, CARGO_TARGET_DIR: '../relative-cache' };
  assert.equal(producerTarget(explicitCargoEnv), join(root, 'relative-cache'));
  assert.equal(nativeInputPaths(checkout, explicitCargoEnv).identity, join(root, 'relative-cache', identityTail));
  const linkedDirs = JSON.parse(producerOutput(cargoEnv, '--json', checkout));
  const mainDirs = JSON.parse(producerOutput(cargoEnv, '--json', main));
  assert.equal(linkedDirs.targetDir, external);
  assert.equal(linkedDirs.targetDir, mainDirs.targetDir);
  assert.equal(linkedDirs.buildDir, join(external, 'intermediate', '{workspace-path-hash}'));
  assert.equal(linkedDirs.buildDir, mainDirs.buildDir);
  if (process.platform !== 'win32') {
    assert.equal(queryPosixShell(undefined, `printf '%s\\n' '/wsl-cache/target  '`), '/wsl-cache/target  ');
    const windowsCargoEnv = { CARGO_BUILD_TARGET_DIR: join(root, 'forwarded target  ') };
    const wslDirectories = settings => {
      const script = wslCargoDirectoryCommand('fixture-distro', checkout, dirname(scripts), { ...windowsCargoEnv, ...settings });
      const output = queryPosixShell(undefined, `unset CARGO_TARGET_DIR CARGO_BUILD_TARGET_DIR CARGO_BUILD_BUILD_DIR; ${script}`);
      return JSON.parse(output);
    };
    assert.equal(wslDirectories({}).targetDir, windowsCargoEnv.CARGO_BUILD_TARGET_DIR);
    assert.equal(wslDirectories({ READER_WSL_CARGO_TARGET_DIR: fallback }).targetDir, fallback);
    assert.equal(wslDirectories({ READER_WSL_CARGO_TARGET_DIR: fallback, CARGO_TARGET_DIR: external }).targetDir, external);
    assert.equal(wslDirectories({ CARGO_BUILD_BUILD_DIR: '{cargo-cache-home}/reader/{workspace-path-hash}' }).buildDir,
      '{cargo-cache-home}/reader/{workspace-path-hash}');
    assert.equal(wslDirectories({ CARGO_BUILD_BUILD_DIR: '{workspace-root}\\reader\\{workspace-path-hash}' }).buildDir,
      '{workspace-root}/reader/{workspace-path-hash}');
    assert.equal(wslDirectories({ CARGO_BUILD_BUILD_DIR: 'C:\\cache\\{workspace-path-hash}' }).buildDir,
      '/mnt/c/cache/{workspace-path-hash}');
    assert.equal(wslDirectories({ CARGO_BUILD_BUILD_DIR: 'C:\\cache\\{workspace-path-hash}\\..\\archive' }).buildDir,
      '/mnt/c/cache/{workspace-path-hash}/../archive');
    assert.equal(wslDirectories({ CARGO_BUILD_BUILD_DIR: '\\\\wsl.localhost\\fixture-distro\\home\\cache\\{workspace-path-hash}\\..\\archive' }).buildDir,
      '/home/cache/{workspace-path-hash}/../archive');
    const forcedBuildDir = join(root, 'isolated intermediates  ');
    const dryRunEnv = { ...process.env, CARGO_BUILD_TARGET_DIR: external, CARGO_BUILD_BUILD_DIR: forcedBuildDir };
    delete dryRunEnv.CARGO_TARGET_DIR;
    const deliver = portableSpawnSync(process.execPath, [join(scripts, 'deliver-local.mjs'), '--rebuild-core', '--dry-run'], {
      cwd: root, env: dryRunEnv, encoding: 'utf8',
    });
    assert.equal(deliver.status, 0, deliver.stderr);
    const { posixCargoTargetDir, posixCargoBuildDir, steps } = JSON.parse(deliver.stdout);
    assert.equal(posixCargoTargetDir, external);
    assert.equal(posixCargoBuildDir, forcedBuildDir);
    const buildCommand = steps.find(step => step.name === 'core-napi-x86_64')?.args.at(-1);
    assert.ok(buildCommand?.includes(`CARGO_TARGET_DIR='${external}'`));
    assert.ok(buildCommand?.includes(`CARGO_BUILD_BUILD_DIR='${forcedBuildDir}'`));
  }
  const pipelineEntry = join(scripts, 'hap-pipeline.mjs');
  const invalidAcceptance = (...args) => portableSpawnSync(process.execPath,
    [pipelineEntry, 'build', '--class', 'acceptance', ...args], {
      env: { ...process.env, READER_HARMONY_ABI: 'arm64-v8a', READER_HARMONY_CORE_PROFILE: 'release' }, encoding: 'utf8',
    });
  const incrementalAcceptance = invalidAcceptance('--incremental');
  assert.equal(incrementalAcceptance.status, 2);
  assert.match(incrementalAcceptance.stderr, /--incremental.*--class iteration/);
  const smokeAcceptance = invalidAcceptance('--core-profile', 'smoke');
  assert.equal(smokeAcceptance.status, 2);
  assert.match(smokeAcceptance.stderr, /acceptance.*release|release.*acceptance/i);
  const hapOutputs = join(root, 'hap-outputs');
  put(join(hapOutputs, 'entry-default-signed.hap'));
  put(join(hapOutputs, 'entry-default-unsigned.hap'));
  assert.deepEqual(findBuiltHaps(hapOutputs, 'local', 'iteration'), ['entry-default-signed.hap']);
  assert.deepEqual(findBuiltHaps(hapOutputs, 'local', 'acceptance'), ['entry-default-signed.hap', 'entry-default-unsigned.hap']);
  rmSync(join(hapOutputs, 'entry-default-unsigned.hap'));
  assert.deepEqual(findBuiltHaps(hapOutputs, 'local', 'iteration'), ['entry-default-signed.hap']);
  assert.throws(() => findBuiltHaps(hapOutputs, 'local', 'acceptance'), /did not produce the unsigned HAP/);
  const pipelineSources = [pipelineEntry, ...[
    'locks-and-retention', 'workspace-fingerprint', 'pipeline-runtime', 'sandbox-sync', 'signing-and-verify',
    'native-inputs', 'build-and-sign', 'deploy-and-verify',
  ].map(name => join(scripts, 'hap-pipeline', `${name}.mjs`))];
  for (const path of pipelineSources) {
    const source = readFileSync(path, 'utf8').replace(/^#!.*\n/, '');
    assert.doesNotMatch(source, /\/Applications\/|\/usr\/bin\/|run\('rsync'/, path);
  }
  console.log('HarmonyOS toolchain portability: PASS (tool discovery, CLI routing, private ACL policy, acceptance arguments).');
} finally { rmSync(root, { recursive: true, force: true }); }
