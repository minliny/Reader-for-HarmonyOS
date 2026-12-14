import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isHermeticHarmonyT0Ci, resolveSiblingRepository } from './workspace-repositories.mjs';

const COMMIT_RE = /^[0-9a-f]{40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const TOOLCHAIN_RE = /^\d+\.\d+\.\d+$/;
export const VENDORED_PROTOCOL_BINDING_FILES = [
  'index.ts',
  'ReaderProtocolModels.ts',
  'ReaderProtocolCommandParams.ts',
  'ReaderProtocolM1.ts',
  'ReaderProtocolM2.ts',
  'ReaderProtocolM2Models.ts',
  'ReaderProtocolM3.ts',
  'ReaderProtocolM4.ts',
];
const GENERATED_HEADER_LINE = '// GENERATED FILE — DO NOT EDIT.';
const SCHEMA_FINGERPRINT_LINE_RE = /^\/\/\s+(protocol\/[a-z0-9._-]+\.schema\.json)\s+([0-9a-f]{64})\s*$/;

function parseGeneratedSchemaHeader(text, label) {
  const lines = text.split('\n');
  if (lines[0] !== GENERATED_HEADER_LINE) {
    throw new Error(`Vendored protocol binding ${label} is missing generated header`);
  }
  const fingerprints = {};
  for (const line of lines) {
    if (!line.startsWith('//') && line.trim().length > 0) break;
    const match = line.match(SCHEMA_FINGERPRINT_LINE_RE);
    if (match) {
      fingerprints[match[1]] = match[2];
    }
  }
  if (Object.keys(fingerprints).length === 0) {
    throw new Error(`Vendored protocol binding ${label} does not declare any protocol schema fingerprints`);
  }
  return fingerprints;
}

export function assertVendoredProtocolBindingsParity({
  repoRoot,
  coreRoot,
  env = process.env,
}) {
  const vendorGeneratedDir = resolve(repoRoot, 'entry/vendor/core-harmony/sdk/generated');
  if (!existsSync(vendorGeneratedDir)) {
    throw new Error(`Missing vendored protocol bindings directory: ${vendorGeneratedDir}`);
  }
  const resolvedCore = coreRoot !== undefined
    ? { root: resolve(coreRoot), explicitKey: 'coreRoot' }
    : resolveSiblingRepository('Reader-Core', { repoRoot, env });
  const coreGeneratedDir = resolve(resolvedCore.root, 'bindings/harmony/sdk/generated');
  const hasCoreCheckout = existsSync(coreGeneratedDir);
  if (!hasCoreCheckout && !isHermeticHarmonyT0Ci({ repoRoot, env, explicitKey: resolvedCore.explicitKey })) {
    throw new Error(`Missing Reader-Core protocol bindings directory: ${coreGeneratedDir}`);
  }
  let canonicalSchemas = null;
  let canonicalKey = null;

  for (const fileName of VENDORED_PROTOCOL_BINDING_FILES) {
    const vendoredPath = resolve(vendorGeneratedDir, fileName);
    if (!existsSync(vendoredPath)) {
      throw new Error(`Missing vendored protocol binding file: entry/vendor/core-harmony/sdk/generated/${fileName}`);
    }
    const vendoredBytes = readFileSync(vendoredPath);
    const fingerprints = parseGeneratedSchemaHeader(vendoredBytes.toString('utf8'), fileName);
    const serialized = JSON.stringify(Object.entries(fingerprints).sort((a, b) => a[0].localeCompare(b[0])));
    if (canonicalSchemas === null) {
      canonicalSchemas = fingerprints;
      canonicalKey = serialized;
    } else if (serialized !== canonicalKey) {
      throw new Error(`Vendored protocol binding ${fileName} schema fingerprints disagree with ${VENDORED_PROTOCOL_BINDING_FILES[0]}`);
    }
    if (hasCoreCheckout) {
      const corePath = resolve(coreGeneratedDir, fileName);
      if (!existsSync(corePath)) {
        throw new Error(`Missing Core protocol binding file: bindings/harmony/sdk/generated/${fileName}`);
      }
      const vendoredSha = createHash('sha256').update(vendoredBytes).digest('hex');
      const coreSha = createHash('sha256').update(readFileSync(corePath)).digest('hex');
      if (vendoredSha !== coreSha) {
        throw new Error(
          `Vendored protocol binding ${fileName} (${vendoredSha}) differs from Reader-Core (${coreSha})`,
        );
      }
    }
  }
  return {
    fileCount: VENDORED_PROTOCOL_BINDING_FILES.length,
    schemaCount: Object.keys(canonicalSchemas).length,
    schemaFingerprints: canonicalSchemas,
  };
}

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

export function assertCoreDependencyParity({ repoRoot, coreRoot, env = process.env, checkProtocolBindings = true }) {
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
  const protocolBindings = checkProtocolBindings
    ? assertVendoredProtocolBindingsParity({ repoRoot, coreRoot, env })
    : null;
  return {
    coreCommit: lock.coreCommit,
    coreInputFingerprint: lock.coreInputFingerprint,
    rustToolchain: lock.rustToolchain,
    ...(protocolBindings ? { protocolBindings } : {}),
  };
}
