import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyCachedNativePackage } from '../../scripts/ci/verify-cached-native.mjs';
import { CORE_CLI_HOST_TESTS, CORE_DEPENDENT_SCRIPTS_LIB_TESTS } from '../../scripts/test-host.mjs';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const ciWorkflowPath = resolve(repoRoot, '.github/workflows/ci.yml');
const buildScriptPath = resolve(repoRoot, 'scripts/ci/build-unsigned-hap.sh');
const ciText = readFileSync(ciWorkflowPath, 'utf8').replace(/\r\n/g, '\n');
const bash = process.env.READER_BASH || 'bash';

function trustedStep(id: string) {
  const job = ciText.split('\n  core-cli-contracts:\n')[1].split('\n  unsigned-hap-build:\n')[0];
  const step = job.split('\n      - ').find(block => block.includes('\n        id: ' + id + '\n'));
  assert.ok(step, 'Missing trusted step ' + id);
  const body = step.split('\n        run: |\n')[1];
  assert.ok(body, 'Missing run block for ' + id);
  return body.split('\n').map(line => line.slice(10)).join('\n');
}

test('trusted T1 reports portability, propagates failure and skips unrelated changes', t => {
  const root = mkdtempSync(join(tmpdir(), 'reader CI portability '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, 'Reader-for-HarmonyOS/scripts');
  mkdirSync(scripts, { recursive: true });
  const script = trustedStep('portability');
  assert.match(ciText, /toolchain_portability: \$\{\{ steps\.impact\.outputs\.toolchain_portability \}\}/);
  assert.match(ciText, /TOOLCHAIN_PORTABILITY: \$\{\{ needs\.host-fast-checks\.outputs\.toolchain_portability \}\}/);
  for (const [selected, status, outcome] of [
    ['true', 0, 'PASS'], ['true', 17, 'FAIL'], ['false', 17, 'NOT_RUN'], ['', 0, 'PASS'],
  ] as const) {
    const summary = join(root, 'summary');
    writeFileSync(summary, '');
    writeFileSync(join(scripts, 'test-toolchain-portability.mjs'),
      'console.log("toolchain fixture invoked"); process.exitCode = ' + status + ';\n');
    const result = spawnSync(bash, ['-eo', 'pipefail', '-c', script], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: summary, TOOLCHAIN_PORTABILITY: selected },
    });
    assert.equal(result.status, outcome === 'FAIL' ? status : 0, result.stderr);
    assert.equal(result.stdout.includes('toolchain fixture invoked'), outcome !== 'NOT_RUN');
    assert.match(readFileSync(summary, 'utf8'), new RegExp('Toolchain portability: ' + outcome));
  }
});

test('T1 workflow publishes evidence only for the exact selected and executed registry entries', t => {
  const root = mkdtempSync(join(tmpdir(), 'reader T1 report '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(repoRoot, join(root, 'Reader-for-HarmonyOS'), 'junction');
  const block = trustedStep('t1');
  const offset = block.indexOf('REPORT_PATH="$report_path"');
  assert.ok(offset > block.indexOf('node scripts/test-host.mjs') && block.includes('node scripts/test-host.mjs'));
  const verify = (overrides = {}) => {
    const output = join(root, 'output');
    const summary = join(root, 'summary');
    const reportPath = join(root, 'report.json');
    const host = [...CORE_CLI_HOST_TESTS];
    const lib = [...CORE_DEPENDENT_SCRIPTS_LIB_TESTS];
    const total = host.length + lib.length;
    writeFileSync(reportPath, JSON.stringify({
      tier: 't1', layerMode: 'all', selector: 'all', status: 'PASS',
      selectedFiles: host, executedFiles: [...host].reverse(),
      scriptsLibFiles: lib, executedScriptsLibFiles: [...lib].reverse(), skippedSdkScriptsLibFiles: [],
      totalTests: total, passedTests: total, failedTests: 0, skippedTests: 0,
      ...overrides,
    }));
    writeFileSync(output, '');
    writeFileSync(summary, '');
    const run = spawnSync(bash, ['-eo', 'pipefail', '-c', block.slice(offset)], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, report_path: reportPath },
    });
    return { status: run.status, stderr: run.stderr, output: readFileSync(output, 'utf8'), summary: readFileSync(summary, 'utf8') };
  };
  const valid = verify();
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(valid.output.trim(), 'executed_count=' + CORE_CLI_HOST_TESTS.size);
  assert.match(valid.summary, /T1 Host contracts executed/);
  assert.match(valid.summary, /T1 scripts\/lib tests executed/);
  const reject = (overrides, diagnostic: RegExp) => {
    const result = verify(overrides);
    assert.equal(result.status, 1, JSON.stringify(overrides));
    assert.match(result.stderr, diagnostic);
    assert.equal(result.output, '');
    assert.equal(result.summary, '');
  };
  for (const [field, registry] of [
    ['executedFiles', CORE_CLI_HOST_TESTS], ['selectedFiles', CORE_CLI_HOST_TESTS],
    ['executedScriptsLibFiles', CORE_DEPENDENT_SCRIPTS_LIB_TESTS], ['scriptsLibFiles', CORE_DEPENDENT_SCRIPTS_LIB_TESTS],
  ] as const) {
    const files = [...registry];
    assert.ok(files.length > 1);
    for (const wrong of [[...files.slice(1), 'other.test.ts'], [...files.slice(1), files[1]], [...files, files[0]]]) {
      reject({ [field]: wrong }, new RegExp(field));
    }
  }
  reject({ tier: 't0' }, /T1/);
  reject({ status: 'FAIL' }, /FAIL/);
  reject({ passedTests: 0, skippedTests: 1, totalTests: 1 }, /skipped/);
  reject({ failedTests: 1 }, /failed/);
  reject({ passedTests: 1, totalTests: 1 }, /passing test per file/);
  reject({ totalTests: 1 }, /exceed the total/);
});

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function extractGateScript() {
  const gateSection = ciText.split(/\n  harmonyos-ci-gate:\n/)[1];
  assert.ok(gateSection, 'harmonyos-ci-gate job must exist');
  const marker = '        run: |\n';
  const start = gateSection.indexOf(marker);
  assert.notEqual(start, -1, 'harmonyos-ci-gate run block must exist');
  return gateSection
    .slice(start + marker.length)
    .split('\n')
    .map((line) => (line.startsWith('          ') ? line.slice(10) : line))
    .join('\n');
}

function runGateScript(overrides = {}) {
  const script = extractGateScript();
  const env = {
    ...process.env,
    GITHUB_REPOSITORY: 'minliny/Reader-for-HarmonyOS',
    GITHUB_ACTOR: 'minliny',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_REF: 'refs/pull/42/merge',
    HOST_RESULT: 'success',
    CORE_FIXTURE_RESULT: 'success',
    CORE_CLI_RESULT: 'success',
    CORE_CLI_EXECUTED: '5',
    BUILD_RESULT: 'success',
    NON_DOCUMENT: 'true',
    SELECTED: '2',
    EXECUTED: '2',
    SAME_REPO_PR: 'true',
    DRAFT_PR: 'false',
    DELETED_PUSH: 'false',
    ...overrides,
  };
  return spawnSync(bash, ['-c', script], { env, encoding: 'utf8' });
}

function buildSyntheticCacheFixture(tempRoot) {
  const abi = 'arm64-v8a';
  const rustTarget = 'aarch64-unknown-linux-ohos';
  const coreCommit = 'a'.repeat(40);
  const coreInputFingerprint = 'b'.repeat(64);

  const lockPath = join(tempRoot, 'core-dependency.json');
  writeFileSync(
    lockPath,
    JSON.stringify({
      coreCommit,
      coreInputFingerprint,
      abis: [abi],
      rustTarget,
      rustToolchain: '1.97.1',
      canonicalBuild: 'scripts/build-harmony-napi.sh',
      ciUnsignedOnly: true,
    }),
  );

  const cacheDir = join(tempRoot, 'native-cache');
  const pkgDir = join(cacheDir, 'package');
  mkdirSync(join(pkgDir, 'libs', abi), { recursive: true });
  mkdirSync(join(pkgDir, 'sdk'), { recursive: true });

  const nativeBytes = Buffer.from('ELF-synthetic-native-so');
  const storageBytes = Buffer.from('{"schemaVersion":1,"contract":"synthetic"}\n');
  const indexBytes = Buffer.from('export const version = 1;\n');

  writeFileSync(join(pkgDir, 'libs', abi, 'libreader_core_napi.so'), nativeBytes);
  writeFileSync(join(pkgDir, 'storage-contract.v1.json'), storageBytes);
  writeFileSync(join(pkgDir, 'sdk', 'index.ts'), indexBytes);

  const manifestLines = [
    `${sha256(nativeBytes)}  ${nativeBytes.length}  libs/${abi}/libreader_core_napi.so`,
    `${sha256(indexBytes)}  ${indexBytes.length}  sdk/index.ts`,
    `${sha256(storageBytes)}  ${storageBytes.length}  storage-contract.v1.json`,
  ].join('\n') + '\n';
  const manifestPath = join(cacheDir, 'harmony-package-manifest.sha256');
  writeFileSync(manifestPath, manifestLines);

  const identityPath = join(cacheDir, 'core-build-identity.json');
  const identityBytes = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      gitCommit: coreCommit,
      gitDirty: false,
      rustProfile: 'release',
      buildId: 'c'.repeat(64),
      cargoLockSha256: 'd'.repeat(64),
      protocolSha256: 'e'.repeat(64),
    }),
  );
  writeFileSync(identityPath, identityBytes);

  const snapshotPath = join(cacheDir, 'core-input-snapshot.json');
  const snapshotBytes = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      fingerprint: coreInputFingerprint,
      files: [],
    }),
  );
  writeFileSync(snapshotPath, snapshotBytes);

  const evidencePath = join(cacheDir, 'harmony-napi-build-evidence.txt');
  const evidenceLines = [
    'name=reader-core-native-harmony-napi',
    `target=${rustTarget}`,
    'rust_profile=release',
    `ohos_arch=${abi}`,
    `artifact_sha256=${sha256(nativeBytes)}`,
    `artifact_bytes=${nativeBytes.length}`,
    `package_manifest_sha256=${sha256(Buffer.from(manifestLines))}`,
    `core_build_identity_sha256=${sha256(identityBytes)}`,
    `core_input_snapshot_sha256=${sha256(snapshotBytes)}`,
    `storage_contract_sha256=${sha256(storageBytes)}`,
  ].join('\n') + '\n';
  writeFileSync(evidencePath, evidenceLines);

  return { cacheDir, lockPath, abi, rustTarget, pkgDir, nativeBytes, storageBytes };
}

test('ci.yml pins actions, includes ready_for_review, withholds gate on draft PRs, omits Core native cache, and runs T1 core-cli contracts', () => {
  assert.match(ciText, /pull_request:\s*\n\s*types:\s*\[opened,\s*synchronize,\s*reopened,\s*ready_for_review\]/);
  assert.match(ciText, /!github\.event\.pull_request\.draft/);
  assert.match(
    ciText,
    /name:\s*\$\{\{\s*github\.event_name == 'pull_request' && github\.base_ref == 'main' && !github\.event\.pull_request\.draft && 'harmonyos-ci-gate' \|\| 'harmonyos-ci-result'\s*\}\}/,
  );
  assert.match(ciText, /if:\s*matrix\.sdk == 'api26r' && github\.event_name != 'schedule'/);
  assert.match(ciText, /uses:\s*actions\/cache@[0-9a-f]{40}\b/);
  assert.doesNotMatch(ciText, /harmony-core-native-v1-/);
  assert.match(ciText, /key:\s*harmony-hap-tools-v1-/);
  assert.match(ciText, /core-cli-contracts:/);
  assert.doesNotMatch(ciText, /restore-keys:/);

  for (const match of ciText.matchAll(/uses:\s*([^\s]+)/g)) {
    const ref = match[1];
    if (!ref.startsWith('./')) {
      assert.match(ref, /^[\w./-]+@[0-9a-f]{40}$/, `Action must be pinned to a 40-hex commit SHA: ${ref}`);
    }
  }
});

test('harmonyos-ci-gate script enforces draft PR, ready PR, docs-only PR, and push rules', () => {
  // Draft PR skips trusted jobs and passes when host-fast-checks passes.
  assert.equal(
    runGateScript({ DRAFT_PR: 'true', CORE_FIXTURE_RESULT: 'skipped', CORE_CLI_RESULT: 'skipped', CORE_CLI_EXECUTED: '', BUILD_RESULT: 'skipped' }).status,
    0,
  );
  assert.notEqual(
    runGateScript({ DRAFT_PR: 'true', CORE_FIXTURE_RESULT: 'success', CORE_CLI_RESULT: 'success', BUILD_RESULT: 'success' }).status,
    0,
  );
  assert.notEqual(
    runGateScript({ DRAFT_PR: 'true', HOST_RESULT: 'failure', CORE_FIXTURE_RESULT: 'skipped', CORE_CLI_RESULT: 'skipped', BUILD_RESULT: 'skipped' }).status,
    0,
  );

  // Ready PR with code changes requires host checks, core-cli-contracts, and trusted HAP build.
  assert.equal(runGateScript().status, 0);
  assert.notEqual(runGateScript({ BUILD_RESULT: 'skipped' }).status, 0);
  assert.notEqual(runGateScript({ CORE_FIXTURE_RESULT: 'failure' }).status, 0);
  assert.notEqual(runGateScript({ CORE_CLI_RESULT: 'failure' }).status, 0);
  assert.notEqual(runGateScript({ CORE_CLI_EXECUTED: '0' }).status, 0);

  // Docs-only PR skips trusted jobs.
  assert.equal(
    runGateScript({
      NON_DOCUMENT: 'false',
      SELECTED: '0',
      EXECUTED: '0',
      CORE_FIXTURE_RESULT: 'skipped',
      CORE_CLI_RESULT: 'skipped',
      CORE_CLI_EXECUTED: '',
      BUILD_RESULT: 'skipped',
    }).status,
    0,
  );

  // Push to main requires trusted jobs; feature branch push skips them.
  assert.equal(
    runGateScript({ GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main' }).status,
    0,
  );
  assert.equal(
    runGateScript({
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF: 'refs/heads/feat/example',
      CORE_FIXTURE_RESULT: 'skipped',
      CORE_CLI_RESULT: 'skipped',
      CORE_CLI_EXECUTED: '',
      BUILD_RESULT: 'skipped',
    }).status,
    0,
  );
});

test('build-unsigned-hap.sh passes bash syntax check', () => {
  execFileSync(bash, ['-n', buildScriptPath], { stdio: 'pipe' });
});

test('verifyCachedNativePackage validates exact lock/manifest/evidence and fails closed on tampering', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'reader-native-cache-test-'));
  try {
    const valid = buildSyntheticCacheFixture(tempRoot);
    const verified = await verifyCachedNativePackage({
      cacheDir: valid.cacheDir,
      lockPath: valid.lockPath,
      abi: valid.abi,
      rustTarget: valid.rustTarget,
    });
    assert.equal(verified.coreCommit, 'a'.repeat(40));
    assert.equal(verified.coreInputFingerprint, 'b'.repeat(64));
    assert.equal(verified.nativeBytes, valid.nativeBytes.length);
    assert.equal(verified.packageFileCount, 3);

    // 1. Tampered native SO fails.
    const soPath = join(valid.pkgDir, 'libs', valid.abi, 'libreader_core_napi.so');
    writeFileSync(soPath, Buffer.from('tampered-so'));
    await assert.rejects(
      () => verifyCachedNativePackage({ cacheDir: valid.cacheDir, lockPath: valid.lockPath, abi: valid.abi, rustTarget: valid.rustTarget }),
      /mismatch/i,
    );
    writeFileSync(soPath, valid.nativeBytes);

    // 2. Unexpected extra file fails.
    const extraPath = join(valid.cacheDir, 'unexpected.txt');
    writeFileSync(extraPath, 'noise');
    await assert.rejects(
      () => verifyCachedNativePackage({ cacheDir: valid.cacheDir, lockPath: valid.lockPath, abi: valid.abi, rustTarget: valid.rustTarget }),
      /Unexpected entry/,
    );
    rmSync(extraPath);

    // 3. Symlink inside package fails.
    const linkPath = join(valid.pkgDir, 'evil-link');
    symlinkSync('/etc/passwd', linkPath);
    await assert.rejects(
      () => verifyCachedNativePackage({ cacheDir: valid.cacheDir, lockPath: valid.lockPath, abi: valid.abi, rustTarget: valid.rustTarget }),
      /symbolic links/,
    );
    rmSync(linkPath);

    // 4. Mismatched lock fingerprint fails.
    const lockObj = JSON.parse(readFileSync(valid.lockPath, 'utf8'));
    writeFileSync(valid.lockPath, JSON.stringify({ ...lockObj, coreInputFingerprint: 'f'.repeat(64) }));
    await assert.rejects(
      () => verifyCachedNativePackage({ cacheDir: valid.cacheDir, lockPath: valid.lockPath, abi: valid.abi, rustTarget: valid.rustTarget }),
      /fingerprint/,
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('all HarmonyOS .github/workflows/*.yml enforce --tier, --skip-sdk-gates, and --require-non-empty on ubuntu runners', () => {
  const workflowsDir = resolve(repoRoot, '.github/workflows');
  const workflowFiles = readdirSync(workflowsDir).filter(name => /\.ya?ml$/.test(name)).sort();
  assert.ok(workflowFiles.includes('ci.yml'));
  assert.ok(workflowFiles.includes('contracts.yml'));

  for (const fileName of workflowFiles) {
    const content = readFileSync(join(workflowsDir, fileName), 'utf8');
    const lines = content.split(/\r?\n/);
    let matchedCount = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!/node\s+(?:\.\/)?scripts\/(?:test-host|ci\/run-impact-checks)\.mjs\b/.test(line)) continue;
      matchedCount += 1;
      // Join backslash-continued shell commands cleanly.
      let cmd = line.trim();
      let j = i;
      while (cmd.endsWith('\\') && j + 1 < lines.length) {
        j += 1;
        cmd = `${cmd.slice(0, -1).trim()} ${lines[j].trim()}`;
      }
      if (cmd.includes('scripts/test-host.mjs')) {
        assert.match(cmd, /--tier\s+(?:t0|t1)\b/, `${fileName}:${i + 1} missing --tier t0|t1`);
        assert.match(cmd, /--require-non-empty\b/, `${fileName}:${i + 1} missing --require-non-empty`);
        if (!/--tier\s+t1\b/.test(cmd)) {
          assert.match(cmd, /--skip-sdk-gates\b/, `${fileName}:${i + 1} ubuntu t0 test-host must pass --skip-sdk-gates`);
        }
      } else if (cmd.includes('scripts/ci/run-impact-checks.mjs')) {
        assert.match(cmd, /--tier\s+t0\b/, `${fileName}:${i + 1} ubuntu run-impact-checks must pass --tier t0`);
        assert.match(cmd, /--skip-sdk-gates\b/, `${fileName}:${i + 1} ubuntu run-impact-checks must pass --skip-sdk-gates`);
      }
    }
    if (fileName === 'ci.yml' || fileName === 'contracts.yml') {
      assert.ok(matchedCount > 0, `${fileName} must invoke test-host.mjs or run-impact-checks.mjs`);
    }
  }
});
