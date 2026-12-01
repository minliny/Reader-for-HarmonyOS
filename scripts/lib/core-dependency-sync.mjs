import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const COMMIT_RE = /^[0-9a-f]{40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const TOOLCHAIN_RE = /^\d+\.\d+\.\d+$/;

export function readCoreRustToolchain(coreRoot) {
  const raw = readFileSync(resolve(coreRoot, 'rust-toolchain.toml'), 'utf8');
  const match = raw.match(/^channel\s*=\s*"(\d+\.\d+\.\d+)"\s*$/m);
  if (!match) {
    throw new Error(`Core rust-toolchain.toml channel pin is missing: ${coreRoot}`);
  }
  return match[1];
}

export function computeCoreDependencyUpdate({
  lockPath,
  coreIdentity,
  coreInputSnapshot,
  storageContract,
  abi,
  rustToolchain,
}) {
  if (!storageContract || storageContract.coreInputFingerprint !== coreInputSnapshot?.fingerprint) {
    throw new Error(
      `Storage contract fingerprint ${storageContract?.coreInputFingerprint} does not match Core snapshot ${coreInputSnapshot?.fingerprint}`,
    );
  }
  const lock = JSON.parse(readFileSync(resolve(lockPath), 'utf8'));
  if (coreIdentity?.gitDirty !== false || coreIdentity?.rustProfile !== 'release') {
    return { updated: false, reason: 'dirty-or-non-release-core', nextBytes: null };
  }
  if (!Array.isArray(lock.abis) || !lock.abis.includes(abi)) {
    return { updated: false, reason: 'non-locked-abi', nextBytes: null };
  }
  if (!COMMIT_RE.test(coreIdentity.gitCommit ?? '')) {
    throw new Error(`Invalid Core gitCommit in build identity: ${coreIdentity.gitCommit}`);
  }
  if (!SHA256_RE.test(coreInputSnapshot.fingerprint ?? '')) {
    throw new Error(`Invalid Core input fingerprint: ${coreInputSnapshot.fingerprint}`);
  }
  if (!TOOLCHAIN_RE.test(rustToolchain ?? '')) {
    throw new Error(`Invalid Core rustToolchain: ${rustToolchain}`);
  }
  const nextLock = {
    ...lock,
    coreCommit: coreIdentity.gitCommit,
    coreInputFingerprint: coreInputSnapshot.fingerprint,
    rustToolchain,
  };
  return {
    updated: true,
    reason: 'clean-release-core',
    nextLock,
    nextBytes: `${JSON.stringify(nextLock, null, 2)}\n`,
  };
}

export function assertCoreDependencyParity({ repoRoot }) {
  const lockPath = resolve(repoRoot, 'scripts/core-dependency.json');
  const contractPath = resolve(repoRoot, 'entry/vendor/core-harmony/storage-contract.v1.json');
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));

  if (!COMMIT_RE.test(lock.coreCommit ?? '')) {
    throw new Error(`Invalid scripts/core-dependency.json coreCommit: ${lock.coreCommit}`);
  }
  if (!SHA256_RE.test(lock.coreInputFingerprint ?? '')) {
    throw new Error(`Invalid scripts/core-dependency.json coreInputFingerprint: ${lock.coreInputFingerprint}`);
  }
  if (!Array.isArray(lock.abis) || lock.abis.length === 0 || lock.abis.some(item => typeof item !== 'string' || !item)) {
    throw new Error('scripts/core-dependency.json must declare a non-empty abis array');
  }
  if (typeof lock.rustTarget !== 'string' || !lock.rustTarget) {
    throw new Error('scripts/core-dependency.json must declare rustTarget');
  }
  if (!TOOLCHAIN_RE.test(lock.rustToolchain ?? '')) {
    throw new Error(`Invalid scripts/core-dependency.json rustToolchain: ${lock.rustToolchain}`);
  }
  if (typeof lock.canonicalBuild !== 'string' || !lock.canonicalBuild) {
    throw new Error('scripts/core-dependency.json must declare canonicalBuild');
  }
  if (lock.ciUnsignedOnly !== true) {
    throw new Error('scripts/core-dependency.json must keep ciUnsignedOnly === true');
  }

  const contract = JSON.parse(readFileSync(contractPath, 'utf8'));
  if (!SHA256_RE.test(contract.coreInputFingerprint ?? '')) {
    throw new Error(`Invalid storage-contract.v1.json coreInputFingerprint: ${contract.coreInputFingerprint}`);
  }
  if (contract.coreInputFingerprint !== lock.coreInputFingerprint) {
    throw new Error(
      `core-dependency.json coreInputFingerprint (${lock.coreInputFingerprint}) differs from vendored storage-contract.v1.json (${contract.coreInputFingerprint})`,
    );
  }
  return {
    coreCommit: lock.coreCommit,
    coreInputFingerprint: lock.coreInputFingerprint,
    rustToolchain: lock.rustToolchain,
  };
}
