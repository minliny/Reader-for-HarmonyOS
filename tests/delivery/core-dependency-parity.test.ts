import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertCoreDependencyParity,
  assertVendoredProtocolBindingsParity,
  computeCoreDependencyUpdate,
  VENDORED_PROTOCOL_BINDING_FILES,
} from '../../scripts/lib/core-dependency-sync.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));

function writeFixtureRepo(root, { lockFingerprint, contractFingerprint }) {
  mkdirSync(join(root, 'scripts'), { recursive: true });
  mkdirSync(join(root, 'entry/vendor/core-harmony'), { recursive: true });
  writeFileSync(
    join(root, 'scripts/core-dependency.json'),
    `${JSON.stringify({
      coreCommit: 'a'.repeat(40),
      coreInputFingerprint: lockFingerprint,
      abis: ['arm64-v8a'],
      rustTarget: 'aarch64-unknown-linux-ohos',
      rustToolchain: '1.97.1',
      canonicalBuild: 'scripts/build-harmony-napi.sh',
      ciUnsignedOnly: true,
    }, null, 2)}\n`,
  );
  writeFileSync(
    join(root, 'entry/vendor/core-harmony/storage-contract.v1.json'),
    `${JSON.stringify({
      format: 'reader.storage-build-contract',
      version: 1,
      coreInputFingerprint: contractFingerprint,
    }, null, 2)}\n`,
  );
}

test('assertCoreDependencyParity passes on the HarmonyOS repository', () => {
  const result = assertCoreDependencyParity({ repoRoot: REPO_ROOT });
  assert.match(result.coreCommit, /^[0-9a-f]{40}$/);
  assert.match(result.coreInputFingerprint, /^[0-9a-f]{64}$/);
  assert.equal(result.protocolBindings?.fileCount, VENDORED_PROTOCOL_BINDING_FILES.length);
  assert.ok((result.protocolBindings?.schemaCount ?? 0) >= 15);
});

test('assertVendoredProtocolBindingsParity detects missing files, schema drift, and Core divergence', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'reader-protocol-parity-'));
  try {
    const harmonyRoot = join(tempRoot, 'Reader-for-HarmonyOS');
    const coreRoot = join(tempRoot, 'Reader-Core');
    const vendorGen = join(harmonyRoot, 'entry/vendor/core-harmony/sdk/generated');
    const coreGen = join(coreRoot, 'bindings/harmony/sdk/generated');
    mkdirSync(vendorGen, { recursive: true });
    mkdirSync(coreGen, { recursive: true });
    const header = `// GENERATED FILE — DO NOT EDIT.\n//   protocol/reader-command.schema.json  ${'a'.repeat(64)}\nexport type Stub = string;\n`;
    for (const fileName of VENDORED_PROTOCOL_BINDING_FILES) {
      writeFileSync(join(vendorGen, fileName), header, 'utf8');
      writeFileSync(join(coreGen, fileName), header, 'utf8');
    }
    const ok = assertVendoredProtocolBindingsParity({ repoRoot: harmonyRoot, coreRoot });
    assert.equal(ok.fileCount, VENDORED_PROTOCOL_BINDING_FILES.length);
    assert.equal(ok.schemaCount, 1);

    // Core byte drift rejects
    writeFileSync(join(coreGen, 'ReaderProtocolM4.ts'), `${header}// drifted\n`, 'utf8');
    assert.throws(
      () => assertVendoredProtocolBindingsParity({ repoRoot: harmonyRoot, coreRoot }),
      /differs from Reader-Core/,
    );

    // Restore Core match, then tamper schema fingerprint in one vendored file
    writeFileSync(join(coreGen, 'ReaderProtocolM4.ts'), header, 'utf8');
    const badHeader = `// GENERATED FILE — DO NOT EDIT.\n//   protocol/reader-command.schema.json  ${'b'.repeat(64)}\nexport type Stub = string;\n`;
    writeFileSync(join(vendorGen, 'ReaderProtocolM4.ts'), badHeader, 'utf8');
    assert.throws(
      () => assertVendoredProtocolBindingsParity({ repoRoot: harmonyRoot, coreRoot }),
      /schema fingerprints disagree/,
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('computeCoreDependencyUpdate syncs clean release builds and skips dirty, smoke, or non-locked ABIs', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'reader-core-dep-sync-'));
  try {
    const oldFp = '1'.repeat(64);
    const newFp = '2'.repeat(64);
    const newCommit = 'b'.repeat(40);
    writeFixtureRepo(tempRoot, { lockFingerprint: oldFp, contractFingerprint: oldFp });
    const lockPath = join(tempRoot, 'scripts/core-dependency.json');

    const dirty = computeCoreDependencyUpdate({
      lockPath,
      coreIdentity: { gitCommit: newCommit, gitDirty: true, rustProfile: 'release' },
      coreInputSnapshot: { fingerprint: newFp },
      storageContract: { coreInputFingerprint: newFp },
      abi: 'arm64-v8a',
      rustToolchain: '1.97.1',
    });
    assert.deepEqual(dirty, { updated: false, reason: 'dirty-or-non-release-core', nextBytes: null });

    const smoke = computeCoreDependencyUpdate({
      lockPath,
      coreIdentity: { gitCommit: newCommit, gitDirty: false, rustProfile: 'smoke' },
      coreInputSnapshot: { fingerprint: newFp },
      storageContract: { coreInputFingerprint: newFp },
      abi: 'arm64-v8a',
      rustToolchain: '1.97.1',
    });
    assert.deepEqual(smoke, { updated: false, reason: 'dirty-or-non-release-core', nextBytes: null });

    const otherAbi = computeCoreDependencyUpdate({
      lockPath,
      coreIdentity: { gitCommit: newCommit, gitDirty: false, rustProfile: 'release' },
      coreInputSnapshot: { fingerprint: newFp },
      storageContract: { coreInputFingerprint: newFp },
      abi: 'x86_64',
      rustToolchain: '1.97.1',
    });
    assert.deepEqual(otherAbi, { updated: false, reason: 'non-locked-abi', nextBytes: null });

    assert.throws(() => computeCoreDependencyUpdate({
      lockPath,
      coreIdentity: { gitCommit: newCommit, gitDirty: false, rustProfile: 'release' },
      coreInputSnapshot: { fingerprint: newFp },
      storageContract: { coreInputFingerprint: oldFp },
      abi: 'arm64-v8a',
      rustToolchain: '1.97.1',
    }), /does not match Core snapshot/);

    const clean = computeCoreDependencyUpdate({
      lockPath,
      coreIdentity: { gitCommit: newCommit, gitDirty: false, rustProfile: 'release' },
      coreInputSnapshot: { fingerprint: newFp },
      storageContract: { coreInputFingerprint: newFp },
      abi: 'arm64-v8a',
      rustToolchain: '1.98.0',
    });
    assert.equal(clean.updated, true);
    assert.equal(clean.reason, 'clean-release-core');
    assert.equal(clean.nextLock.coreCommit, newCommit);
    assert.equal(clean.nextLock.coreInputFingerprint, newFp);
    assert.equal(clean.nextLock.rustToolchain, '1.98.0');
    assert.equal(JSON.parse(readFileSync(lockPath, 'utf8')).coreCommit, 'a'.repeat(40));
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('assertCoreDependencyParity rejects mismatched lock and vendored storage-contract fingerprints', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'reader-core-dep-parity-'));
  try {
    writeFixtureRepo(tempRoot, { lockFingerprint: '1'.repeat(64), contractFingerprint: '2'.repeat(64) });
    assert.throws(
      () => assertCoreDependencyParity({ repoRoot: tempRoot }),
      /differs from vendored storage-contract\.v1\.json/,
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
