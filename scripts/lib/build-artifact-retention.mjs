import { lstatSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';

const stat = path => lstatSync(path, { throwIfNoEntry: false });

function readReceipt(path) {
  if (!stat(path)?.isFile()) return undefined;
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) {
    if (!(error instanceof SyntaxError) && error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

function pruneCompletedDirectories(root, currentName, keep, { pattern, receiptFile, completedOrder, isActive }) {
  if (!stat(dirname(root))?.isDirectory() || !stat(root)?.isDirectory()) {
    throw new Error(`retention requires a real directory: ${root}`);
  }
  const candidates = [];
  let retainedSlots = keep - 1; // The current directory always occupies a slot.
  for (const name of readdirSync(root)) {
    if (name === currentName || !pattern.test(name)) continue;
    const path = join(root, name);
    const identity = stat(path);
    if (!identity?.isDirectory()) continue;
    const receipt = readReceipt(join(path, receiptFile));
    const order = completedOrder(receipt, path, identity);
    if (!Number.isFinite(order)) continue;
    if (isActive?.(receipt)) retainedSlots--;
    else candidates.push({ name, path, order, identity });
  }
  candidates.sort((left, right) => right.order - left.order || right.name.localeCompare(left.name));
  for (const { path, identity } of candidates.slice(Math.max(0, retainedSlots))) {
    const current = stat(path);
    if (current?.isDirectory() && current.dev === identity.dev && current.ino === identity.ino) {
      rmSync(path, { recursive: true, force: true });
    }
  }
}

function isLegacyNativeBackup(path) {
  const preflight = readReceipt(join(path, 'preflight.json'));
  if (preflight?.schemaVersion !== 1 || preflight.name !== 'reader-native-preflight' ||
      !['arm64-v8a', 'x86_64'].includes(preflight.abi)) return false;

  const { abi, buildId, coreInputFingerprint, nativeSo, vendor, storageBuildContract } = preflight;
  const isSha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const stageName = basename(path);
  const nativeSuffix = `${sep}${join('package', 'libs', abi, 'libreader_core_napi.so')}`;
  const vendorSuffix = `${sep}${join('native-sync', stageName, 'sdk')}`;
  if (!isSha(buildId) || !isSha(coreInputFingerprint) || !isSha(nativeSo?.sha256) || !isSha(vendor?.sha256) ||
      typeof nativeSo.path !== 'string' || !nativeSo.path.endsWith(nativeSuffix) ||
      typeof vendor.root !== 'string' || !vendor.root.endsWith(vendorSuffix) ||
      !Number.isSafeInteger(nativeSo.bytes) || nativeSo.bytes < 1 ||
      storageBuildContract?.format !== 'reader.storage-build-contract' || storageBuildContract.version !== 1 ||
      storageBuildContract.coreInputFingerprint !== coreInputFingerprint || storageBuildContract.coreBuildId !== buildId ||
      storageBuildContract.nativeBytes !== nativeSo.bytes || storageBuildContract.nativeSha256 !== nativeSo.sha256) return false;

  // A successful legacy replacement consumed every staged input. Require the
  // prior SDK, SO and both bootstrap backups in their original types, with
  // only the optional dependency backup also allowed. Ambiguous stages remain.
  const requiredFiles = ['preflight.json', 'previous-native.so', 'previous-storage-bootstrap.json',
    `previous-${abi}-storage-bootstrap.json`];
  const dependency = 'previous-core-dependency.json';
  const expected = new Set([...requiredFiles, 'previous-sdk', dependency]);
  if (readdirSync(path).some(name => !expected.has(name))) return false;
  const dependencyStat = stat(join(path, dependency));
  return stat(join(path, 'previous-sdk'))?.isDirectory() && requiredFiles.every(name => stat(join(path, name))?.isFile()) &&
    (!dependencyStat || dependencyStat.isFile());
}

export function nativeSyncBackupLimit(env) {
  const value = env.READER_NATIVE_SYNC_KEEP_RUNS ?? '3';
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw Object.assign(new Error('READER_NATIVE_SYNC_KEEP_RUNS must be a positive integer'), { exitCode: 2 });
  }
  return Number(value);
}

export function completeNativeSyncBackup(stage, abi, keep) {
  // A marker distinguishes successful replacements from stages whose process
  // stopped between moving the old inputs and installing the new ones.
  try {
    writeFileSync(join(stage, 'sync-complete.json'), JSON.stringify({
      name: 'reader-native-sync-backup', abi, completedAt: new Date().toISOString(),
    }), { flag: 'wx', mode: 0o600 });
    pruneCompletedDirectories(dirname(stage), basename(stage), keep, {
      pattern: /^sync-[A-Za-z0-9]{6}$/,
      receiptFile: 'sync-complete.json',
      completedOrder: (record, path, identity) => {
        const marked = record?.name === 'reader-native-sync-backup' && Number.isFinite(Date.parse(record.completedAt));
        return marked || isLegacyNativeBackup(path) ? identity.mtimeMs : undefined;
      },
    });
  } catch (error) {
    console.warn(`Reader native-sync backup retention failed for ${stage}: ${error.message}`);
  }
}

function attemptOwnerActive({ ownerPid }) {
  if (!Number.isSafeInteger(ownerPid) || ownerPid < 1) return false;
  try { process.kill(ownerPid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

export function pruneHapBuildAttempts(root, currentId) {
  pruneCompletedDirectories(root, currentId, 5, {
    pattern: /^\d+-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
    receiptFile: 'stages.json',
    completedOrder: (record, path) =>
      record?.schemaVersion === 1 && record.name === 'reader-hap-build-stages' && record.id === basename(path) &&
      ['PASS', 'FAIL'].includes(record.status) ? Date.parse(record.endedAt) : undefined,
    isActive: attemptOwnerActive,
  });
}
