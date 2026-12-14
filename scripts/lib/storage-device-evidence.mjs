// Fixed production collector: official bundle sandbox, stopped application UID,
// complete DB/WAL/SHM bytes, then the candidate's compiled read-only inspector.
// There is deliberately no CLI argument for an externally asserted PASS JSON.
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { otherHdcLeaseActive } from '../../tools/reader-hdc-lease.mjs';
import { portableSpawnSync, resolveHarmonyTool } from './harmony-toolchain.mjs';
import { coreModuleUrl, resolveReaderCoreRoot } from './workspace-repositories.mjs';
const { storageSha256: sha } = await import(coreModuleUrl('scripts/storage-build-contract.mjs'));
const { verifyStorageInspector } = await import(coreModuleUrl('scripts/storage-inspector-identity.mjs'));
import { resolveCargoTargetDir } from './cargo-target-dir.mjs';
import { installedStorageIdentity } from './storage-deployment-admission.mjs';
import { assertSameTargetBoot } from './hap-delivery-evidence.mjs';
import { restrictPrivateDirectoryPermissions } from './private-file.cjs';
import { regularInputSnapshot } from './regular-input-snapshot.mjs';

const hostRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const coreRoot = resolveReaderCoreRoot({ repoRoot: hostRoot });
const storageRoot = 'data/storage/el2/base/haps/entry/files/reader-core';
const names = ['reader-core.sqlite3', 'reader-core.sqlite3-wal', 'reader-core.sqlite3-shm', 'storage-meta.json', 'reader-core.sqlite3-journal'];
const quote = value => `'${String(value).replaceAll("'", "'\\''")}'`;
const json = value => JSON.stringify(value);
const errorText = /Permission denied|No such file|Connect server failed|Device not found|No devices|\berror:|\bfailed\b/i;
const hdcRefusal = /^\[Fail\]\[(E[0-9]{6})\](?=[ \t]|$)/m;
const ohosUidUserStride = 200_000;
const debugMountRefusal = /^\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+\s+\d+\s+\d+\s+[DIWEF]\s+\S+\/HDC_LOG:\s+\[CheckBundlePath:\d+\] debug path (\/mnt\/debug\/\d+\/debug_hap)\/ not found$/;
const recoveryQueryOptions = { timeoutMs: 5000, allowFailure: true };
const deploymentId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const storageStagingPrefix = '.capture-';
const storageRecoveryEntries = new Set(['analysis', 'raw', 'capture.json', 'backup.json', 'snapshot.json']);
const captureOwnerFormat = 'reader.storage-capture-owner';
const readerBundleName = 'io.reader.minliny';
const sha256Pattern = /^[a-f0-9]{64}$/;
function successful(result, label) {
  const output = `${result.stdout ?? ''}`;
  if (result.error || result.status !== 0 || result.stderr?.trim() || errorText.test(output)) throw new Error(`${label} did not complete with verified output`);
  return output;
}
function successfulHdc(result, label) {
  // HDC can report a guest-side refusal while the client exits successfully.
  const refusal = hdcRefusal.exec(result.stdout ?? '') ?? hdcRefusal.exec(result.stderr ?? '');
  if (refusal) {
    const code = refusal[1];
    throw Object.assign(new Error(`${label} failed (HDC ${code})`), { code });
  }
  return successful(result, label);
}
function localCommand(program, args, label) {
  const result = portableSpawnSync(program, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    timeout: 120000, killSignal: 'SIGKILL', cwd: hostRoot });
  if (result.status !== 0) {
    let refused;
    try { refused = JSON.parse(result.stdout); } catch { /* Preserve non-JSON process failure below. */ }
    if (refused?.format === 'reader.storage-observation' && typeof refused.error === 'string') throw new Error(`${label}: ${refused.error}`);
  }
  return successful(result, label);
}
function localRecord(path) {
  const stat = lstatSync(path);
  if (!stat.isFile()) throw new Error('storage transferred input must be a regular file');
  const bytes = readFileSync(path);
  return { bytes: bytes.length, sha256: sha(bytes), dev: stat.dev, ino: stat.ino, mtimeMs: stat.mtimeMs };
}
function sameLocalStat(path, expected) {
  const stat = lstatSync(path);
  return stat.isFile() && stat.dev === expected.dev && stat.ino === expected.ino &&
    stat.size === expected.bytes && stat.mtimeMs === expected.mtimeMs;
}
function storageDeploymentLimit(env) {
  const value = env.READER_STORAGE_DEPLOYMENT_KEEP_RUNS ?? '2';
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error('READER_STORAGE_DEPLOYMENT_KEEP_RUNS must be a positive integer');
  }
  return Number(value);
}

function storageReceipt(entry, name, format) {
  const path = resolve(entry, name);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('invalid storage retention receipt');
  const value = JSON.parse(readFileSync(path, 'utf8'));
  if (value?.format !== format || value.version !== 1) throw new Error('unrecognized storage retention receipt');
  return { value, mtimeMs: stat.mtimeMs };
}

function validStorageBackup(backup, rawFiles) {
  const receipts = backup?.rawFiles;
  return backup?.quickCheck === 'ok' && sha256Pattern.test(backup.logical?.sha256) &&
    rawFiles.has(names[0]) && Array.isArray(receipts) && receipts.length === rawFiles.size &&
    [...rawFiles].every(([name, stat]) => receipts.some(record =>
      record?.name === name && record.bytes === stat.size && sha256Pattern.test(record.sha256)));
}

function matchesLegacyRaw(raw, rawFiles, receipts) {
  const { files } = regularInputSnapshot(raw, [...rawFiles.keys()], 'Legacy storage backup');
  return files.length === receipts.length && files.every(file => receipts.some(record =>
    record?.name === file.path && record.bytes === file.bytes && record.sha256 === file.sha256));
}

function storageRun(entry, id) {
  const stat = lstatSync(entry);
  if (!stat.isDirectory()) return undefined;
  const contents = readdirSync(entry);
  if (contents.some(name => !storageRecoveryEntries.has(name))) return undefined;
  const owner = storageReceipt(entry, 'capture.json', captureOwnerFormat)?.value;
  if (owner && (owner.id !== id || owner.bundleName !== readerBundleName)) return undefined;
  const incomplete = { entry, completed: false, mtimeMs: stat.mtimeMs };
  const raw = resolve(entry, 'raw');
  const rawStat = lstatSync(raw, { throwIfNoEntry: false });
  if (!rawStat) return owner && contents.length === 1 ? incomplete : undefined;
  if (!rawStat.isDirectory()) return undefined;
  const rawFiles = new Map(readdirSync(raw).map(name => [name, lstatSync(resolve(raw, name))]));
  if ([...rawFiles].some(([name, stat]) => !names.includes(name) || !stat.isFile())) return undefined;
  if (contents.includes('analysis') && !lstatSync(resolve(entry, 'analysis')).isDirectory()) return undefined;
  let backup, snapshot;
  try {
    backup = storageReceipt(entry, 'backup.json', 'reader.storage-snapshot')?.value;
    snapshot = storageReceipt(entry, 'snapshot.json', 'reader.storage-device-snapshot');
  } catch (error) {
    // A killed collector can leave a partial JSON receipt after writing its owner.
    if (owner && error instanceof SyntaxError) return incomplete;
    throw error;
  }
  const verifiedBackup = validStorageBackup(backup, rawFiles) &&
    (Boolean(owner) || matchesLegacyRaw(raw, rawFiles, backup.rawFiles));
  if (!snapshot) return owner || verifiedBackup ? incomplete : undefined;
  if (!verifiedBackup || snapshot.value.binding?.bundleName !== readerBundleName ||
      snapshot.value.logicalSha256 !== backup.logical.sha256) return undefined;
  return { entry, completed: true, mtimeMs: snapshot.mtimeMs };
}

function removeStoragePath(path) {
  try { rmSync(path, { recursive: true, force: true }); } catch { /* Best-effort retention cleanup. */ }
}

export function pruneOldStorageDeployments(baseDir, { keepRuns = storageDeploymentLimit(process.env), lease, currentDirectory } = {}) {
  if (!existsSync(baseDir)) return;
  const candidates = readdirSync(baseDir).map(name => ({
    name, id: name.startsWith(storageStagingPrefix) ? name.slice(storageStagingPrefix.length) : name,
  })).filter(({ id }) => deploymentId.test(id));
  // Old collectors create their final UUID and new collectors create a
  // staging UUID under their leases. A later lease cannot add to this census.
  if (candidates.length === 0 || otherHdcLeaseActive(lease)) return;
  const completed = [], incomplete = [];
  for (const { name, id } of candidates) {
    try {
      const run = storageRun(resolve(baseDir, name), id);
      if (run) (run.completed ? completed : incomplete).push(run);
    } catch { /* Unreadable, malformed or concurrently removed entries stay outside retention. */ }
  }
  const mostRecentFirst = (a, b) => Number(b.entry === currentDirectory) - Number(a.entry === currentDirectory) ||
    b.mtimeMs - a.mtimeMs || b.entry.localeCompare(a.entry);
  completed.sort(mostRecentFirst);
  incomplete.sort(mostRecentFirst);
  for (const old of [...completed.slice(keepRuns), ...incomplete.slice(keepRuns)]) removeStoragePath(old.entry);
  for (const kept of completed.slice(0, keepRuns)) removeStoragePath(resolve(kept.entry, 'analysis'));
}

function publishStorageDeployment(staging, directory) {
  try { renameSync(staging, directory); }
  catch (error) {
    return new Error(`could not publish retained storage evidence; available at ${staging}: ${error.message}`, { cause: error });
  }
}
function checkedShell(context, command, label, sandbox = false, timeoutMs = 30000) {
  const sentinel = `READER_STORAGE_OK_${randomUUID().replaceAll('-', '')}`;
  const guarded = `set -e; ${command}; printf '\\n${sentinel}\\n'`;
  const options = { timeoutMs, allowFailure: true };
  const result = sandbox ? context.runHdc(['-t', context.target, 'shell', '-b', context.bundleName, guarded], options) :
    context.query(guarded, options);
  const output = successfulHdc(result, label);
  const marker = `\n${sentinel}\n`;
  if (!output.endsWith(marker)) throw new Error(`${label} did not return its success sentinel`);
  return output.slice(0, -marker.length).trim();
}
export function parseStorageBundleDetails(output, bundleName) {
  const value = JSON.parse(output.slice(output.indexOf('{')));
  const uid = value.applicationInfo?.uid;
  if ((value.name ?? value.bundleName) !== bundleName || !Number.isSafeInteger(uid) || uid <= 0) throw new Error('installed application UID is unavailable');
  return { uid, metadataSha256: sha(json(value)), value };
}
function bundleDetails(context) {
  const output = successfulHdc(context.query(`bm dump -n ${context.bundleName}`, { timeoutMs: 30000, allowFailure: true }), 'installed bundle metadata');
  return parseStorageBundleDetails(output, context.bundleName);
}
export function assertStorageProcessInventory(output, uid) {
  if (!Number.isSafeInteger(uid) || uid <= 0) throw new Error('application UID is not established');
  const rows = output.split(/\r?\n/);
  if (!/^\s*UID\s+PID\s+PPID\s+NAME\s*$/.test(rows.shift() ?? '') || rows.length === 0 ||
      rows.some(row => !/^\s*\d+\s+\d+\s+\d+\s+.+$/.test(row))) throw new Error('complete application process inventory is unavailable');
  if (rows.some(row => Number(row.trim().split(/\s+/)[0]) === uid)) throw new Error('application UID still has a writer process; no storage admission');
}
function requireStopped(context, uid) {
  assertStorageProcessInventory(checkedShell(context, 'ps -A -o UID,PID,PPID,NAME', 'stopped application UID inventory'), uid);
}
function requireInstalledTarget(context, uid) {
  const current = context.observeInstalled();
  if (installedStorageIdentity(current) !== context.installedIdentitySha256 || current.uid !== uid) throw new Error('installed application changed during storage admission');
  assertSameTargetBoot(context.initialReadiness, context.observeReadiness(context.initialReadiness));
}
function probeSandbox(context, timeoutMs) {
  const operation = 'official bundle sandbox access preflight';
  if (checkedShell(context, 'true', operation, true, timeoutMs) !== '') throw new Error(`${operation} returned unexpected output`);
}
function debugMountRefusalLog(context) {
  // Stream the guest log to avoid the external printf argument limit. An empty
  // match is a valid baseline, but any failed pipeline stage blocks the probe.
  const command = `set -o pipefail; hilog -x -T HDC_LOG | (grep -F '] debug path /mnt/debug/' || test "$?" -eq 1) | tail -n 64`;
  const output = checkedShell(context, command, 'remote VM HDC daemon log', false, recoveryQueryOptions.timeoutMs);
  return new Map(output.split(/\r?\n/).flatMap(line => {
    const entry = line.trimEnd();
    const match = debugMountRefusal.exec(entry);
    return match ? [[entry, match[1]]] : [];
  }));
}
function debugMountIsMissing(context, previousLog, uid) {
  const roots = new Set([...debugMountRefusalLog(context)]
    .filter(([line]) => !previousLog.has(line)).map(([, root]) => root));
  // OpenHarmony assigns application UIDs within a range for each OS account.
  // A daemon message for another account cannot explain the Reader probe.
  const root = `/mnt/debug/${Math.floor(uid / ohosUidUserStride)}/debug_hap`;
  if (roots.size !== 1 || !roots.has(root)) return false;
  const mounts = checkedShell(context, 'mount', 'remote VM mount table', false, recoveryQueryOptions.timeoutMs);
  const mountPoints = mounts.split(/\r?\n/).map(line => /\s+on\s+(\S+)\s+type\s+\S+\s+\(.+\)$/.exec(line)?.[1]);
  if (mountPoints.some(point => !point || point === root || point.startsWith(`${root}/`))) return false;
  const listing = context.query(`ls -ld ${quote(root)}`, recoveryQueryOptions);
  const output = `${listing.stdout ?? ''}\n${listing.stderr ?? ''}`.trim();
  return !listing.error && [0, 1, 2].includes(listing.status) && output === `ls: ${root}: No such file or directory`;
}
function ensureSandboxForInstall(context, bundle) {
  try {
    probeSandbox(context);
    return false;
  } catch (error) {
    const app = bundle.value.applicationInfo;
    if (error.code !== 'E003001' || context.targetKind !== 'vm' || context.vmLocation !== 'remote' || context.noLaunch ||
        bundle.uid !== context.installed.uid || (app.appProvisionType ?? bundle.value.appProvisionType) !== 'debug' ||
        (app.debug ?? bundle.value.debug) !== true || (app.enabled ?? bundle.value.enabled) !== true) throw error;
  }

  // A generic E003001 does not name the missing mount. Match the guest's fresh
  // daemon log to a second read-only probe and corroborate it in the guest.
  const previousLog = debugMountRefusalLog(context);
  try {
    probeSandbox(context, recoveryQueryOptions.timeoutMs);
  } catch (error) {
    if (error.code !== 'E003001' || !debugMountIsMissing(context, previousLog, bundle.uid)) throw error;
    requireInstalledTarget(context, bundle.uid);
    return restoreDebugSandbox(context, bundle.uid);
  }
  requireInstalledTarget(context, bundle.uid);
  return false;
}
function restoreDebugSandbox(context, uid) {
  requireStopped(context, uid);
  const started = successfulHdc(context.query(`aa start -a EntryAbility -b ${context.bundleName} -m entry`,
    recoveryQueryOptions), 'start installed Reader to restore the remote VM debug sandbox');
  if (!/^start ability successfully\.$/.test(started.trim())) throw new Error('start of installed Reader was not acknowledged');

  // Keep the same lease and only retry the read-only probe while the guest mounts the sandbox.
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  for (const waitMs of [1000, 2000]) {
    Atomics.wait(sleeper, 0, 0, waitMs);
    try {
      probeSandbox(context, recoveryQueryOptions.timeoutMs);
    } catch (error) {
      if (error.code !== 'E003001') throw error;
      continue;
    }
    requireInstalledTarget(context, uid);
    return true;
  }
  throw Object.assign(new Error('remote VM debug sandbox is still unavailable after starting installed Reader'), { code: 'E003001' });
}
export function parseStorageFileObservation(output) {
  const lines = output.split(/\r?\n/);
  if (lines.length !== names.length) throw new Error('storage file observation is incomplete');
  const records = names.map((name, index) => {
    if (lines[index] === `MISSING ${name}`) return { name, sha256: null };
    const match = /^([a-f0-9]{64})\s+(.+)$/.exec(lines[index]);
    if (!match || match[2] !== `${storageRoot}/${name}`) throw new Error('storage file identity response is invalid');
    return { name, sha256: match[1] };
  });
  if (records.at(-1).sha256 !== null) throw new Error('SQLite rollback journal needs a separately supported consistent snapshot path');
  return records;
}
export function assertStorageFilesUnchanged(expected, observed) {
  if (json(observed) !== json(expected)) throw new Error('device DB/WAL/SHM/sidecar changed after storage admission');
}
function deviceFiles(context) {
  const output = checkedShell(context, `test -d ${quote(storageRoot)}; test ! -L ${quote(storageRoot)}; ` +
    names.map(name => { const path = `${storageRoot}/${name}`; return `if test -e ${quote(path)}; then test -f ${quote(path)}; test ! -L ${quote(path)}; sha256sum ${quote(path)}; else printf 'MISSING ${name}\\n'; fi`; }).join('; '), 'official sandbox storage file observation', true);
  return parseStorageFileObservation(output);
}
function probeCopy(inspectorBytes, database) {
  // Recovery storage may be on a noexec mount.
  const commandDirectory = mkdtempSync(resolve(tmpdir(), 'reader-storage-inspector-'));
  const executable = resolve(commandDirectory, 'storage_inspect');
  let output;
  try {
    writeFileSync(executable, inspectorBytes, { flag: 'wx', mode: 0o700 });
    output = localCommand(executable, [dirname(database)], 'candidate Core storage inspector');
  } finally { rmSync(commandDirectory, { recursive: true, force: true }); }
  const observed = JSON.parse(output);
  const admission = observed.admission;
  if (observed.format !== 'reader.storage-observation' || observed.version !== 1 || observed.admitted !== true ||
      admission?.freshStorage !== false || typeof admission.requiresMigration !== 'boolean' ||
      (admission.requiresMigration ? admission.layout !== null || !admission.explicitMigration : !admission.layout || admission.explicitMigration !== null)) throw new Error('candidate Core storage admission is incomplete');
  return admission;
}

function mainStorageCheckout(checkoutRoot) {
  const dotGit = resolve(checkoutRoot, '.git');
  if (lstatSync(dotGit, { throwIfNoEntry: false })?.isFile()) {
    const gitdir = /^gitdir: (.+)$/.exec(readFileSync(dotGit, 'utf8').trim())?.[1];
    if (gitdir) {
      const worktrees = dirname(resolve(checkoutRoot, gitdir));
      const mainGitDir = dirname(worktrees);
      if (basename(worktrees) === 'worktrees' && basename(mainGitDir) === '.git') {
        return dirname(mainGitDir);
      }
    }
  }
  return checkoutRoot;
}

export function resolveStorageDeploymentRoot(checkoutRoot = hostRoot, env = process.env, platform = process.platform) {
  const configured = env.READER_STORAGE_DEPLOYMENT_DIR?.trim();
  if (configured) return resolve(configured);
  const main = mainStorageCheckout(checkoutRoot);
  const mountedWindowsDrive = /^\/mnt\/[a-z]\//i;
  if (platform === 'linux' && (mountedWindowsDrive.test(checkoutRoot) || mountedWindowsDrive.test(main)) &&
      (Boolean(env.WSL_DISTRO_NAME) || existsSync('/proc/sys/fs/binfmt_misc/WSLInterop'))) {
    // Stage 100MB+ SQLite backup/quick_check/inspector I/O on native Linux ext4 rather than WSL2 9P DrvFs.
    return resolve(homedir(), '.local/share/reader-storage-deployment');
  }
  return resolve(main, '.reader-local/storage-deployment');
}

export function collectStorageDeviceEvidence(context) {
  if (context.bundleName !== readerBundleName || !context.installed?.bundlePresent) throw new Error('a readable installed Reader sandbox is required to establish retained storage facts');
  const deploymentRoot = resolveStorageDeploymentRoot();
  const keepRuns = storageDeploymentLimit(process.env);
  // Missing/stale tools fail before stopping the application or acquiring data.
  const inspector = verifyStorageInspector(resolve(resolveCargoTargetDir(coreRoot), 'storage-inspector'), context.candidate);
  // A concurrent Core build can replace the executable at the shared path.
  const inspectorBytes = readFileSync(inspector.binaryPath);
  if (inspectorBytes.length !== inspector.identity.binaryBytes || sha(inspectorBytes) !== inspector.identity.binarySha256) {
    throw new Error('storage inspector changed during admission');
  }
  const python = resolveHarmonyTool('python', { cwd: hostRoot });
  const bundle = bundleDetails(context);
  let sandboxRestored = false;
  if (context.mode === 'install') {
    // Establish that the official sandbox channel works before stopping the app.
    sandboxRestored = ensureSandboxForInstall(context, bundle);
    const stopped = successfulHdc(context.query(`aa force-stop ${context.bundleName}`, { timeoutMs: 30000, allowFailure: true }), 'application force-stop');
    if (!/force stop process successfully\./.test(stopped)) throw new Error('application stop was not acknowledged');
  }
  requireStopped(context, bundle.uid);
  const before = deviceFiles(context);
  if (before[0].sha256 === null) throw new Error('no database found; missing or empty storage has not been proven by this collector');
  mkdirSync(deploymentRoot, { recursive: true, mode: 0o700 });
  pruneOldStorageDeployments(deploymentRoot, { keepRuns, lease: context });
  const id = randomUUID();
  const directory = resolve(deploymentRoot, id);
  // Older collectors also ignore dot-prefixed entries during retention.
  const staging = resolve(deploymentRoot, `${storageStagingPrefix}${id}`);
  const raw = resolve(staging, 'raw');
  const prunePublished = () => {
    try { pruneOldStorageDeployments(deploymentRoot, { keepRuns, lease: context, currentDirectory: directory }); }
    catch (error) { console.warn(`storage retention could not clean older evidence: ${error.message}`); }
  };
  mkdirSync(staging, { mode: 0o700 });
  try {
    restrictPrivateDirectoryPermissions(staging);
    writeFileSync(resolve(staging, 'capture.json'), json({
      format: captureOwnerFormat, version: 1, id, bundleName: readerBundleName,
    }), { flag: 'wx', mode: 0o600 });
  }
  catch (error) { removeStoragePath(staging); throw error; }
  try {
    mkdirSync(raw, { mode: 0o700 });
    const records = [];
    for (const source of before.filter(row => row.sha256 !== null)) {
      const destination = resolve(raw, source.name);
      const output = successfulHdc(context.runHdc(['-t', context.target, 'file', 'recv', '-b', context.bundleName,
        `${storageRoot}/${source.name}`, destination], { timeoutMs: 120000, allowFailure: true }), 'official sandbox transfer');
      if (!/FileTransfer finish,.*File count = 1\b/.test(output)) throw new Error('sandbox transfer has no complete-file receipt');
      const actual = localRecord(destination);
      if (actual.sha256 !== source.sha256) throw new Error('transferred storage bytes do not match the stopped application');
      records.push({ name: source.name, ...actual });
    }
    requireStopped(context, bundle.uid);
    const rawRecords = records.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 }));
    const analysis = resolve(staging, 'analysis');
    const snapshotOutput = localCommand(python, [resolve(hostRoot, 'scripts/lib/storage-snapshot.py'), raw, analysis], 'SQLite consistent snapshot');
    const backup = JSON.parse(snapshotOutput);
    if (backup.format !== 'reader.storage-snapshot' || backup.version !== 1 || backup.quickCheck !== 'ok' ||
        json([...backup.rawFiles].sort((a, b) => a.name.localeCompare(b.name))) !== json([...rawRecords].sort((a, b) => a.name.localeCompare(b.name)))) throw new Error('consistent storage backup receipt does not bind the transferred files');
    const database = resolve(analysis, 'admission/reader-core.sqlite3');
    const databaseRecord = localRecord(database);
    if (databaseRecord.sha256 !== backup.logical?.sha256) throw new Error('logical storage backup changed');
    const sidecar = resolve(analysis, 'admission/storage-meta.json');
    const sourceSidecar = before.find(record => record.name === 'storage-meta.json');
    const sidecarRecord = sourceSidecar.sha256 !== null ? localRecord(sidecar) : null;
    if (sidecarRecord && sidecarRecord.sha256 !== sourceSidecar.sha256) throw new Error('storage admission sidecar is not the captured source');
    const observation = probeCopy(inspectorBytes, database);
    const layout = observation.layout === null ? null : { ...observation.layout, dataFormatGeneration: observation.observedDataFormatGeneration };
    const backupBytes = JSON.stringify(backup, null, 2) + '\n';
    writeFileSync(resolve(staging, 'backup.json'), backupBytes, { flag: 'wx', mode: 0o600 });
    const binding = { serverKey: context.serverKey, target: context.target, bootIdSha256: context.bootIdSha256,
      bundleName: context.bundleName, installedIdentitySha256: context.installedIdentitySha256 };
    const manifest = { format: 'reader.storage-device-snapshot', version: 1, binding, readiness: context.initialReadiness, uid: bundle.uid,
      ...(sandboxRestored ? { sandboxRecovery: 'started-installed-reader-after-debug-mount-absence' } : {}),
      files: before, transferred: rawRecords, logicalSha256: backup.logical.sha256,
      inspector: inspector.identity, layout, storageObservation: observation, candidateHapSha256: context.candidate.hapSha256 };
    const manifestBytes = JSON.stringify(manifest, null, 2) + '\n';
    writeFileSync(resolve(staging, 'snapshot.json'), manifestBytes, { flag: 'wx', mode: 0o600 });
    const facts = { binding, barrier: { kind: 'stopped-application-uid-and-frozen-files', held: context.mode === 'install',
        tokenSha256: sha(`${randomUUID()}:${bundle.uid}:${json(before)}`) },
      snapshot: { manifestSha256: sha(manifestBytes), databaseSha256: before[0].sha256,
        walSha256: before[1].sha256, backupReceiptSha256: sha(backupBytes) }, layout,
      dataFormatGeneration: observation.observedDataFormatGeneration,
      requiresMigration: observation.requiresMigration, explicitMigration: observation.explicitMigration };
    let active = true;
    return { facts, recovery: { directory, snapshot: 'snapshot.json', backup: 'backup.json' },
      revalidate() {
        if (!active) throw new Error('storage collector was released');
        requireInstalledTarget(context, bundle.uid);
        requireStopped(context, bundle.uid);
        assertStorageFilesUnchanged(before, deviceFiles(context));
        if (localRecord(resolve(staging, 'snapshot.json')).sha256 !== facts.snapshot.manifestSha256 ||
            localRecord(resolve(staging, 'backup.json')).sha256 !== facts.snapshot.backupReceiptSha256 ||
            records.some(record => !sameLocalStat(resolve(raw, record.name), record)) ||
            (sidecarRecord && localRecord(sidecar).sha256 !== sourceSidecar.sha256) ||
            !sameLocalStat(database, databaseRecord)) throw new Error('retained storage recovery bytes changed');
        return facts;
      },
      // Do not restart an old application on failure or kill the newly launched
      // application after success. The pipeline releases its own server lease.
      release({ requireRecovery = false } = {}) {
        if (!active) return;
        active = false;
        removeStoragePath(analysis);
        const error = publishStorageDeployment(staging, directory);
        if (error && requireRecovery) throw error;
        if (error) console.warn(error.message);
        else prunePublished();
      },
    };
  } catch (error) {
    const publication = publishStorageDeployment(staging, directory);
    if (publication) console.warn(publication.message);
    else prunePublished();
    throw new Error(`${error.message}; retained storage evidence: ${publication ? staging : directory}`, { cause: error });
  }
}
