#!/usr/bin/env node
import { lstatSync, readdirSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  assertRegularFile,
  parseBuildEvidence,
  parsePackageManifest,
  readRegularFile,
  regularFileRecord,
  walkRegularFiles,
} from '../lib/native-package-manifest.mjs';

const REQUIRED_FILES = [
  'core-build-identity.json',
  'core-input-snapshot.json',
  'harmony-package-manifest.sha256',
  'harmony-napi-build-evidence.txt',
];
const ALLOWED_TOP_LEVEL = new Set([...REQUIRED_FILES, 'package']);

function fileRecord(path, label) {
  return regularFileRecord(path, label, `Cached Core Native ${label}`);
}

export async function verifyCachedNativePackage({ cacheDir, lockPath, abi, rustTarget, coreRepo }) {
  if (!cacheDir) throw new Error('Provide cacheDir');
  if (!lockPath) throw new Error('Provide lockPath');
  if (!abi) throw new Error('Provide abi');
  if (!rustTarget) throw new Error('Provide rustTarget');

  const resolvedCache = resolve(cacheDir);
  walkRegularFiles(resolvedCache, 'Cached Core Native directory');

  const topEntries = readdirSync(resolvedCache).sort();
  for (const required of REQUIRED_FILES) {
    if (!topEntries.includes(required)) {
      throw new Error(`Cached Core Native directory is missing required file: ${required}`);
    }
    assertRegularFile(join(resolvedCache, required), `Cached Core Native ${required}`);
  }
  if (!topEntries.includes('package')) {
    throw new Error('Cached Core Native directory is missing package directory');
  }
  const packageStat = lstatSync(join(resolvedCache, 'package'));
  if (!packageStat.isDirectory() || packageStat.isSymbolicLink()) {
    throw new Error('Cached Core Native package entry must be a real directory');
  }
  for (const entry of topEntries) {
    if (!ALLOWED_TOP_LEVEL.has(entry)) {
      throw new Error(`Unexpected entry in cached Core Native directory: ${entry}`);
    }
  }

  const dependency = JSON.parse(readRegularFile(resolve(lockPath), 'utf8', 'Cached Core Native core-dependency lock'));
  const identityPath = join(resolvedCache, 'core-build-identity.json');
  const snapshotPath = join(resolvedCache, 'core-input-snapshot.json');
  const manifestPath = join(resolvedCache, 'harmony-package-manifest.sha256');
  const evidencePath = join(resolvedCache, 'harmony-napi-build-evidence.txt');
  const packageRoot = join(resolvedCache, 'package');

  const identity = JSON.parse(readRegularFile(identityPath, 'utf8', 'Cached Core Native core-build-identity.json'));
  if (identity?.schemaVersion !== 1 || identity.gitDirty !== false || identity.rustProfile !== 'release') {
    throw new Error('Cached Core build identity has invalid schema, dirty state, or non-release profile');
  }
  if (identity.gitCommit !== dependency.coreCommit) {
    throw new Error(`Cached Core build identity commit ${identity.gitCommit} does not match locked ${dependency.coreCommit}`);
  }

  const snapshot = JSON.parse(readRegularFile(snapshotPath, 'utf8', 'Cached Core Native core-input-snapshot.json'));
  if (snapshot?.schemaVersion !== 1 || !Array.isArray(snapshot.files)) {
    throw new Error('Cached Core input snapshot has invalid schema');
  }
  if (snapshot.fingerprint !== dependency.coreInputFingerprint) {
    throw new Error(
      `Cached Core input fingerprint ${snapshot.fingerprint} does not match locked ${dependency.coreInputFingerprint}`,
    );
  }
  if (coreRepo) {
    const snapshotModule = await import(pathToFileURL(resolve(coreRepo, 'scripts/build-input-snapshot.mjs')).href);
    snapshotModule.verifyCoreBuildSnapshot(resolve(coreRepo), snapshot);
  }

  const { entries: manifestEntries } = parsePackageManifest(manifestPath, {
    label: 'Cached Core Native package manifest',
    validatePaths: true,
  });
  const actualPackageFiles = walkRegularFiles(packageRoot, 'Cached Core Native directory')
    .map((file) => relative(packageRoot, file).split(sep).join('/'));
  const expectedSet = new Set(manifestEntries.map((entry) => entry.path));
  if (expectedSet.size !== manifestEntries.length) {
    throw new Error('Cached Core Native package manifest contains duplicate paths');
  }
  if (actualPackageFiles.length !== expectedSet.size || actualPackageFiles.some((path) => !expectedSet.has(path))) {
    throw new Error('Cached Core Native package files do not match package manifest');
  }
  for (const entry of manifestEntries) {
    const actual = fileRecord(join(packageRoot, entry.path), `package/${entry.path}`);
    if (actual.bytes !== entry.bytes || actual.sha256 !== entry.sha256) {
      throw new Error(`Cached Core Native package file mismatch for ${entry.path}`);
    }
  }

  const evidence = parseBuildEvidence(evidencePath, 'Cached Core Native build evidence');
  if (evidence.ohos_arch !== abi) {
    throw new Error(`Cached Core Native arch ${evidence.ohos_arch} does not match ${abi}`);
  }
  if (evidence.target !== rustTarget) {
    throw new Error(`Cached Core Native target ${evidence.target} does not match ${rustTarget}`);
  }
  if (evidence.rust_profile !== 'release') {
    throw new Error(`Cached Core Native rust_profile ${evidence.rust_profile} must be release`);
  }

  const identityRecord = fileRecord(identityPath, 'core-build-identity.json');
  const snapshotRecord = fileRecord(snapshotPath, 'core-input-snapshot.json');
  const manifestRecord = fileRecord(manifestPath, 'harmony-package-manifest.sha256');
  const nativeSoRel = `libs/${abi}/libreader_core_napi.so`;
  const nativeSoRecord = fileRecord(join(packageRoot, nativeSoRel), nativeSoRel);
  const storageContractRecord = fileRecord(join(packageRoot, 'storage-contract.v1.json'), 'storage-contract.v1.json');

  const checks = [
    ['core_build_identity_sha256', identityRecord.sha256],
    ['core_input_snapshot_sha256', snapshotRecord.sha256],
    ['package_manifest_sha256', manifestRecord.sha256],
    ['artifact_sha256', nativeSoRecord.sha256],
    ['artifact_bytes', String(nativeSoRecord.bytes)],
    ['storage_contract_sha256', storageContractRecord.sha256],
  ];
  for (const [key, expected] of checks) {
    if (evidence[key] !== expected) {
      throw new Error(`Cached Core Native build evidence ${key} mismatch: ${evidence[key]} !== ${expected}`);
    }
  }

  return {
    coreCommit: identity.gitCommit,
    coreInputFingerprint: snapshot.fingerprint,
    nativeSha256: nativeSoRecord.sha256,
    nativeBytes: nativeSoRecord.bytes,
    packageFileCount: manifestEntries.length,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      'cache-dir': { type: 'string' },
      lock: { type: 'string' },
      abi: { type: 'string' },
      'rust-target': { type: 'string' },
      'core-repo': { type: 'string' },
      help: { type: 'boolean' },
    },
    allowPositionals: false,
  });
  if (values.help) {
    console.log('Usage: node scripts/ci/verify-cached-native.mjs --cache-dir <dir> --lock <core-dependency.json> --abi <abi> --rust-target <triple> [--core-repo <dir>]');
    return;
  }
  const result = await verifyCachedNativePackage({
    cacheDir: values['cache-dir'],
    lockPath: values.lock,
    abi: values.abi,
    rustTarget: values['rust-target'],
    coreRepo: values['core-repo'],
  });
  console.log(JSON.stringify({ status: 'PASS', ...result }));
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isEntry) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
