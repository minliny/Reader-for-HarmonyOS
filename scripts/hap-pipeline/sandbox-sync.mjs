import { randomUUID } from 'node:crypto';
import { chmodSync, constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { coreModuleUrl } from '../lib/workspace-repositories.mjs';
const { contentSnapshot } = await import(coreModuleUrl('scripts/build-input-snapshot.mjs'));
import { assertBuildTools } from '../../tools/reader-build-tools.mjs';
import { resolveHarmonyTool } from '../lib/harmony-toolchain.mjs';
import { assertPrivateFilePermissions, restrictPrivateFilePermissions } from '../lib/private-file.cjs';
import { regularInputSnapshot, sameIdentity, snapshotFileRecords as snapshottedFiles,
  captureSealedInputSnapshot } from '../lib/regular-input-snapshot.mjs';
import { measureBuildStep, run } from './pipeline-runtime.mjs';
import { BUILD_INPUTS, DEPENDENCY_INPUTS, REPO_ROOT, assertResolvedCorePackage, assertSnapshotUnchanged,
  fail, fileRecord, sha256Bytes, snapshotSubset, sourceSnapshot } from './workspace-fingerprint.mjs';

export function writeSandboxFile(path, bytes, mode) {
  const expectedMode = process.platform === 'win32' ? ((mode & 0o200) ? 0o666 : 0o444) : mode;
  const needsWindowsPrivateAcl = process.platform === 'win32' && (mode & 0o077) === 0;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat?.isFile() && (stat.mode & 0o777) === expectedMode && readFileSync(path).equals(bytes)) {
    if (!needsWindowsPrivateAcl) return;
    try {
      assertPrivateFilePermissions(path);
    } catch {
      restrictPrivateFilePermissions(path);
    }
    return;
  }
  if (stat && !stat.isFile()) rmSync(path, { recursive: true });
  writeFileSync(path, bytes, { mode });
  chmodSync(path, mode);
  if (needsWindowsPrivateAcl) restrictPrivateFilePermissions(path);
}

export function copySourceSandbox(source, destination, sandboxRoot, {
  before = sourceSnapshot(source), incremental = false, overrides = new Map(), omitted = [],
} = {}) {
  source = resolve(source);
  destination = resolve(destination);
  sandboxRoot = resolve(sandboxRoot);
  const within = relative(sandboxRoot, destination);
  if (!within || within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) {
    fail('sandbox destination must be inside its temporary root');
  }
  // Validate before copying can write through a destination link. The
  // caller owns sandboxRoot (fresh mkdtemp in builds); tmpdir's platform alias
  // is a trusted boundary rather than an arbitrary destination parent.
  for (let path = destination; path !== sandboxRoot; path = dirname(path)) {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) {
      fail('sandbox destination must contain real directories, not symbolic links');
    }
  }
  const existingDestination = existsSync(destination);
  mkdirSync(destination, { recursive: true });
  const rootExcludes = [
    '.github',
    '.pytest_cache',
    '.worktrees',
    'docs',
    'evidence',
    'fonts-pack',
    'tests',
    'tools',
  ];
  const excludes = [
    '.git',
    '.reader-artifacts',
    '.reader-local',
    '.hvigor',
    '.idea',
    '.appanalyzer',
    '.claude',
    'build',
    'entry/build',
    'entry/.cxx',
    'node_modules',
    'oh_modules',
    '.reader-app-build.json',
    '.reader-pipeline-session.json',
  ];
  const toPosix = path => relative(source, path).split(sep).join('/');
  const matchesRootExclude = local =>
    rootExcludes.some(entry => local === entry || local.startsWith(`${entry}/`));
  const matchesExcludedCache = local =>
    excludes.some(entry => entry.includes('/') ? local === entry || local.startsWith(`${entry}/`)
      : local.split('/').includes(entry));
  // Node's filesystem API preserves the same filtered sandbox without a
  // platform-specific rsync executable. Preserve excluded local build outputs
  // while removing stale source entries and newly excluded root/omitted paths.
  const omit = local => {
    const posix = local.split(sep).join('/');
    return omitted.some(entry => {
      const normalized = entry.split(sep).join('/');
      return posix === normalized || posix.startsWith(`${normalized}/`);
    });
  };
  const skipCopy = path => {
    const local = toPosix(path);
    return matchesRootExclude(local) || matchesExcludedCache(local) || omit(local) || overrides.has(local);
  };
  const copyOptions = { recursive: true, force: true, mode: constants.COPYFILE_FICLONE,
    preserveTimestamps: true, verbatimSymlinks: true, filter: path => !skipCopy(path) };
  const inputs = new Map(before.files.map(file => [file.path, file]));
  // These proofs belong to this copy only. Everything recopied, overridden,
  // or changed since its comparison is hashed during the verification walk.
  const validatedDigests = incremental && existingDestination ? new Map() : undefined;
  const syncDirectory = (origin, target) => {
    for (const name of readdirSync(target)) {
      const input = resolve(origin, name);
      const local = toPosix(input);
      const inTargetOnly = !lstatSync(input, { throwIfNoEntry: false });
      if (matchesRootExclude(local) || omit(local) || (!matchesExcludedCache(local) && !overrides.has(local) && inTargetOnly)) {
        rmSync(resolve(target, name), { recursive: true, force: true });
      }
    }
    for (const name of readdirSync(origin)) {
      const input = resolve(origin, name);
      if (skipCopy(input)) continue;
      const local = toPosix(input);
      const output = resolve(target, name);
      const originStat = lstatSync(input, { bigint: true });
      const targetStat = lstatSync(output, { bigint: true, throwIfNoEntry: false });
      if (originStat.isDirectory() && targetStat?.isDirectory()) {
        syncDirectory(input, output);
        continue;
      }
      if (originStat.isSymbolicLink() && targetStat?.isSymbolicLink() && readlinkSync(input) === readlinkSync(output)) continue;
      if (originStat.isFile() && targetStat?.isFile() && originStat.size === targetStat.size &&
          (originStat.mode & 0o777n) === (targetStat.mode & 0o777n)) {
        const sourceRecord = inputs.get(local);
        if (sourceRecord && originStat.dev === targetStat.dev && originStat.ino === targetStat.ino) {
          if (validatedDigests) {
            const after = lstatSync(output, { bigint: true, throwIfNoEntry: false });
            if (sameIdentity(targetStat, after)) validatedDigests.set(output, { stat: after, sha256: sourceRecord.sha256 });
          }
          continue;
        }
        const expected = sourceRecord?.sha256 ?? sha256Bytes(readFileSync(input));
        const sha256 = sha256Bytes(readFileSync(output));
        if (expected === sha256) {
          if (validatedDigests && sourceRecord) {
            const after = lstatSync(output, { bigint: true, throwIfNoEntry: false });
            if (sameIdentity(targetStat, after)) validatedDigests.set(output, { stat: after, sha256 });
          }
          continue;
        }
      }
      if (targetStat && (!originStat.isFile() || !targetStat.isFile())) rmSync(output, { recursive: true });
      cpSync(input, output, copyOptions);
    }
  };
  if (incremental || existingDestination) syncDirectory(source, destination);
  else cpSync(source, destination, copyOptions);
  for (const path of omitted) rmSync(resolve(destination, path), { recursive: true, force: true });
  for (const [path, { bytes, mode }] of overrides) writeSandboxFile(resolve(destination, path), bytes, mode);
  const files = before.files.filter(file => !omit(file.path)).map(file => {
    const override = overrides.get(file.path);
    if (!override) return file;
    const effectiveMode = process.platform === 'win32'
      ? ((override.mode & 0o200) ? 0o666 : 0o444)
      : override.mode;
    return { ...file, mode: effectiveMode, bytes: override.bytes.length, sha256: sha256Bytes(override.bytes) };
  });
  const expected = snapshottedFiles(files, BUILD_INPUTS);
  assertSnapshotUnchanged(expected, measureBuildStep('verifyCopiedInputs', () =>
    regularInputSnapshot(destination, BUILD_INPUTS, 'Host build inputs', validatedDigests)),
    'copied sandbox inputs');
  return expected;
}

export function resolveSandboxDependencies(sandboxRoot, sandboxRepo, sourceBefore, incremental) {
  const dependencies = snapshotSubset(sourceBefore, DEPENDENCY_INPUTS);
  const vendor = snapshotSubset(dependencies, ['entry/vendor/core-harmony'], 'entry/vendor/core-harmony');
  const ohpm = resolveHarmonyTool('ohpm', { cwd: REPO_ROOT });
  const cacheStamp = resolve(sandboxRoot, 'ohpm-inputs.sha256');
  const cacheKey = Buffer.from(sha256Bytes(JSON.stringify([dependencies.fingerprint, ohpm, fileRecord(ohpm).sha256])));
  const stat = lstatSync(cacheStamp, { throwIfNoEntry: false });
  if (incremental && stat?.isFile() && readFileSync(cacheStamp).equals(cacheKey)) {
    try {
      measureBuildStep('verifyCachedCorePackage', () => assertResolvedCorePackage(sandboxRepo, vendor));
      console.log(JSON.stringify({ stage: 'ohpmInstall', status: 'REUSED' }));
      return vendor;
    } catch { /* Retry dependency resolution when cached bytes or links no longer match. */ }
  }
  if (incremental) {
    rmSync(cacheStamp, { force: true });
    for (const modules of ['oh_modules', 'entry/oh_modules']) rmSync(resolve(sandboxRepo, modules), { recursive: true, force: true });
  }
  measureBuildStep('ohpm', () => run(ohpm, ['install', '--no-link', '--cache', resolve(sandboxRoot, 'ohpm-cache')], {
    cwd: resolve(sandboxRepo, 'entry'), stdio: 'inherit',
  }));
  if (process.platform === 'win32') {
    for (const file of dependencies.files) {
      if (!/(?:^|\/)oh-package-lock\.json5$/.test(file.path)) continue;
      const lockPath = resolve(sandboxRepo, file.path);
      if (!existsSync(lockPath)) continue;
      const raw = readFileSync(lockPath);
      if (raw.includes(0x0d)) {
        const normalized = Buffer.from(raw.toString('utf8').replaceAll('\r\n', '\n'), 'utf8');
        if (normalized.length === file.bytes && sha256Bytes(normalized) === file.sha256) {
          writeFileSync(lockPath, normalized);
        }
      }
    }
  }
  measureBuildStep('verifyDependencyInputs', () => assertSnapshotUnchanged(dependencies,
    regularInputSnapshot(sandboxRepo, DEPENDENCY_INPUTS, 'Sandbox dependency inputs'), 'dependency manifests and vendor SDK'));
  measureBuildStep('verifyInstalledCorePackage', () => assertResolvedCorePackage(sandboxRepo, vendor));
  if (incremental) writeSandboxFile(cacheStamp, cacheKey, 0o600);
  return vendor;
}

export function incrementalDaemonToken(sandboxRoot, configuration, stopExistingDaemon) {
  const path = resolve(sandboxRoot, 'daemon-session.json');
  const configurationSha256 = sha256Bytes(JSON.stringify(configuration));
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) fail('incremental daemon state must be a regular private file');
  let previous;
  if (stat) {
    assertPrivateFilePermissions(path);
    try { previous = JSON.parse(readFileSync(path, 'utf8')); } catch { /* Restart a daemon with incomplete state. */ }
  }
  // Hvigor refreshes an allowlist of environment variables between requests.
  // Its inherited token must stay stable while this private daemon is alive;
  // the build marker still binds each invocation's profile and app identity.
  if (previous?.configurationSha256 === configurationSha256 && /^[0-9a-f-]{36}$/.test(previous.token)) return previous.token;
  stopExistingDaemon();
  const token = randomUUID();
  writeSandboxFile(path, Buffer.from(JSON.stringify({ configurationSha256, token })), 0o600);
  return token;
}

export function readWrapperTools(buildClass, incremental, beforeCopy = false) {
  const sharedHvigorTools = resolve(process.env.HVIGOR_SHARED_TOOLS || resolve(homedir(), '.hvigor/wrapper/tools'));
  if (!existsSync(sharedHvigorTools)) fail('prepared Hvigor wrapper tools are missing: ' + sharedHvigorTools);

  // The version check follows the two pnpm paths. Seal their resolved files
  // as well as the wrapper tree's own link entries until the result is used.
  const pnpmInputs = beforeCopy ? ['node_modules/pnpm/package.json', 'node_modules/pnpm/bin/pnpm.cjs'].map(file => {
    const path = resolve(sharedHvigorTools, file);
    const target = existsSync(path) ? realpathSync(path) : undefined;
    const proof = target && captureSealedInputSnapshot(dirname(target), [basename(target)], 'Prepared pnpm input');
    return { path, target, proof };
  }) : [];
  const packageManager = measureBuildStep('toolchain.packageManager', () =>
    assertBuildTools(sharedHvigorTools, { profile: buildClass === 'acceptance' ? 'release' : 'development' }));
  // Preserve the old handling of a linked tools root by capturing its
  // fingerprint at the normal point, close to materialization.
  const proof = beforeCopy && incremental && lstatSync(sharedHvigorTools).isDirectory()
    ? measureBuildStep('toolchain.snapshot', () =>
      captureSealedInputSnapshot(sharedHvigorTools, ['.'], 'Shared Hvigor wrapper tools', { allowLinks: true }))
    : undefined;
  return { sharedHvigorTools, packageManager, sourceTools: proof?.snapshot,
    assertUnchanged() {
      for (const { path, target, proof } of pnpmInputs) {
        if (!target || !existsSync(path) || realpathSync(path) !== target) fail('Prepared pnpm inputs changed after version verification');
        proof.assertUnchanged();
      }
      proof?.assertUnchanged();
    },
  };
}

export function prepareHvigorWrapperTools(shared, destination, fingerprint, sourceTools, stopExistingDaemon) {
  const copyOptions = { recursive: true, mode: constants.COPYFILE_FICLONE, preserveTimestamps: true, verbatimSymlinks: true };
  if (fingerprint === undefined) {
    mkdirSync(destination, { recursive: true });
    cpSync(shared, destination, copyOptions);
    return;
  }
  const parent = dirname(destination);
  const stamp = resolve(parent, 'tools-inputs.sha256');
  const preparedPnpm = resolve(destination, 'node_modules/pnpm/package.json');
  const expected = Buffer.from(fingerprint);
  const installed = lstatSync(destination, { throwIfNoEntry: false });
  if (installed && !installed.isDirectory()) fail('incremental Hvigor tools must be a real private directory');
  if (installed && lstatSync(stamp, { throwIfNoEntry: false })?.isFile() && readFileSync(stamp).equals(expected) &&
      lstatSync(preparedPnpm, { throwIfNoEntry: false })?.isFile() &&
      fileRecord(preparedPnpm).sha256 === fileRecord(resolve(shared, 'node_modules/pnpm/package.json')).sha256) {
    return;
  }
  stopExistingDaemon();
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, '.tools-'));
  const next = resolve(staging, 'next');
  const previous = resolve(staging, 'previous');
  try {
    cpSync(shared, next, copyOptions);
    // CopyFile may apply the caller's umask, even for a CoW clone.
    const umask = process.umask();
    for (const file of sourceTools.files) {
      if (file.type === 'file' && (file.mode & umask) !== 0) chmodSync(resolve(next, file.path), file.mode);
    }
    assertSnapshotUnchanged(sourceTools, contentSnapshot(next, ['.']), 'prepared Hvigor wrapper tools');
    if (installed) renameSync(destination, previous);
    try { renameSync(next, destination); }
    catch (error) {
      if (installed) renameSync(previous, destination);
      throw error;
    }
    writeSandboxFile(stamp, expected, 0o600);
  } finally { rmSync(staging, { recursive: true, force: true }); }
}
