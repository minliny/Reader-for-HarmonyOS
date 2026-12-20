import { randomUUID, X509Certificate } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { assertSigningCertificateAuthority, assertSigningMaterialAuthority } from '../../tools/reader-signing-authority.mjs';
import { assertAppVersion, packagedAppVersion } from '../lib/app-build-identity.mjs';
import { prepareAppIdentity } from '../lib/app-build-context.mjs';
import { canOverlapHapSignature, startHapSignatureProcess } from '../lib/hap-signature-process.mjs';
import { verifyRequiredHapResources } from '../lib/hap-delivery-evidence.mjs';
import { embeddedStorageCompatibility } from '../lib/hap-storage-admission.mjs';
import { withHapZip } from '../lib/hap-zip-reader.mjs';
import { resolveHarmonyTool } from '../lib/harmony-toolchain.mjs';
import { assertPrivateFilePermissions } from '../lib/private-file.cjs';
import { STORAGE_BOOTSTRAP_RESOURCE } from '../lib/storage-delivery-contract.mjs';
import { BUNDLE_NAME, DEFAULT_SIGNING_PROFILE, EXPECTED_NATIVE_ENTRIES, measureBuildStep, option,
  recordBuildElapsed, resolveHarmonyAbi, run } from './pipeline-runtime.mjs';
import { APP_CONTENT_INPUTS, REPO_ROOT, fail, fileRecord, sha256Bytes } from './workspace-fingerprint.mjs';

export const bundledSourceEntry = 'resources/rawfile/bundled-sources/index.json';
export const legacyDuplicateBundledSourceEntry = 'resources/rawfile/reader-tested-book-source-collection.json';
const storageBootstrapEntry = `resources/rawfile/${STORAGE_BOOTSTRAP_RESOURCE}`;

export function verifyBundledSourceArchive(zip, expectedBundledSources, hapPath = '<hap>') {
  if (zip.names.includes(legacyDuplicateBundledSourceEntry)) {
    fail(`${hapPath} must not bundle duplicate full collection ${legacyDuplicateBundledSourceEntry}`);
  }
  const indexBytes = zip.read(bundledSourceEntry);
  const bundled = { path: bundledSourceEntry, bytes: indexBytes.length, sha256: sha256Bytes(indexBytes) };
  if (bundled.bytes !== expectedBundledSources.bytes || bundled.sha256 !== expectedBundledSources.sha256) {
    fail(`${hapPath} bundled source bytes differ from the current build input`);
  }
  let parsed;
  try { parsed = JSON.parse(indexBytes.toString('utf8')); }
  catch { fail(`${hapPath} bundled source index is invalid JSON`); }
  if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.items) || parsed.items.length === 0) {
    fail(`${hapPath} bundled source index schema is invalid`);
  }
  const seen = new Set();
  for (const item of parsed.items) {
    if (!item || typeof item.file !== 'string' || !/^bundled-sources\/[0-9a-f]{64}\.json$/.test(item.file) ||
        typeof item.itemDigest !== 'string' || !/^[0-9a-f]{64}$/.test(item.itemDigest) || seen.has(item.file)) {
      fail(`${hapPath} bundled source index contains an invalid item`);
    }
    seen.add(item.file);
    const entry = `resources/rawfile/${item.file}`;
    const matches = zip.names.filter(name => name === entry).length;
    if (matches !== 1) fail(`${hapPath} bundled source entry missing or duplicated: ${entry}`);
    const itemBytes = zip.read(entry);
    if (sha256Bytes(itemBytes) !== item.itemDigest) {
      fail(`${hapPath} bundled source entry digest mismatch: ${entry}`);
    }
  }
  return { indexBytes: bundled.bytes, itemCount: seen.size };
}

// BMS appId uses i2d_PublicKey bytes, not SubjectPublicKeyInfo DER.
// See security_appverify GetPublickeyBase64 and BMS SetProvisionId.
export function profileIdentity(profile) {
  const info = profile['bundle-info'];
  if (info?.['bundle-name'] !== BUNDLE_NAME) fail('verified Profile bundle identity mismatch');
  const certificate = info['distribution-certificate'] || info['development-certificate'];
  if (typeof certificate !== 'string' || !certificate) fail('verified Profile has no application certificate');
  const cert = new X509Certificate(certificate);
  const key = cert.publicKey;
  let publicBytes;
  if (key.asymmetricKeyType === 'ec') {
    const jwk = key.export({ format: 'jwk' });
    publicBytes = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  } else if (key.asymmetricKeyType === 'rsa') {
    publicBytes = key.export({ type: 'pkcs1', format: 'der' });
  } else {
    fail('unsupported application certificate public key type');
  }
  const appIdentifier = info['app-identifier'];
  return {
    appIdSha256: sha256Bytes(`${BUNDLE_NAME}_${publicBytes.toString('base64')}`),
    appIdentifierSha256: typeof appIdentifier === 'string' && appIdentifier ? sha256Bytes(appIdentifier) : '',
    certificateSha256: sha256Bytes(cert.raw),
  };
}

export function verifiedProfileIdentity(profilePath) {
  const bytes = readFileSync(profilePath);
  let decoded;
  if (bytes.toString('utf8').trimStart().startsWith('{')) {
    decoded = bytes.toString('utf8');
  } else {
    // The HAP verifier has already authenticated the embedded Profile. Decode
    // its CMS content without logging the certificate or other material.
    const result = run(resolveHarmonyTool('openssl'), ['cms', '-verify', '-noverify', '-inform', 'DER', '-in', profilePath],
      { allowFailure: true });
    if (result.status !== 0) fail('verified Profile identity could not be decoded');
    decoded = result.stdout;
  }
  try {
    return profileIdentity(JSON.parse(decoded));
  } catch {
    fail('verified Profile application identity is invalid');
  }
}

function signatureArguments(hapPath, verifyRoot) {
  const signTool = resolveHarmonyTool('signTool');
  return ['-jar', signTool, 'verify-app', '-inFile', hapPath,
    '-outCertChain', resolve(verifyRoot, 'cert-chain.cer'), '-outProfile', resolve(verifyRoot, 'profile.p7b')];
}

function verifiedSignatureResult(result, verifyRoot) {
  if (result.commandError) fail(`HAP signature verifier process failed (${result.commandError})`);
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (result.status === 0 && output.includes('verify-app success') &&
      output.includes('verify codesign success') && output.includes('Digest verify result: true')) {
    const profile = output.match(/profile type is:\s*([^\s]+)/i)?.[1]?.toLowerCase() ?? 'unknown';
    const identity = measureBuildStep('signerProfile', () => verifiedProfileIdentity(resolve(verifyRoot, 'profile.p7b')));
    assertSigningCertificateAuthority(identity.certificateSha256);
    return { status: 'signed', verified: true, profileType: profile, ...identity };
  }
  if (/signature not found|No Hap Signing Block/i.test(output)) {
    return { status: 'unsigned', verified: false, profileType: 'none' };
  }
  fail('HAP signature verification failed');
}

function verifySignature(hapPath) {
  const java = resolveHarmonyTool('java');
  const verifyRoot = mkdtempSync(join(tmpdir(), 'reader-hap-signature-'));
  try {
    const args = signatureArguments(hapPath, verifyRoot);
    const result = measureBuildStep('signTool', () => run(java, args, { allowFailure: true }));
    return verifiedSignatureResult(result, verifyRoot);
  } finally {
    rmSync(verifyRoot, { recursive: true, force: true });
  }
}

export function inspectHap(hapPath, kind, publicPath = basename(hapPath), requiredResources, abi = 'arm64-v8a', expectedVersion) {
  return inspectHapForSeal(hapPath, kind, publicPath, requiredResources, abi, expectedVersion).artifact;
}

export async function inspectHapAsync(hapPath, kind, publicPath = basename(hapPath), requiredResources, abi = 'arm64-v8a', expectedVersion) {
  return (await inspectBuiltHapForSeal(hapPath, kind, publicPath, requiredResources, abi, expectedVersion)).artifact;
}

function inspectHapForSeal(hapPath, kind, publicPath, requiredResources, abi, expectedVersion, expectedBundledSources) {
  let signature;
  const archive = readHapForSeal(hapPath, kind, publicPath, requiredResources, abi, expectedVersion, expectedBundledSources, () => {
    signature = verifySignature(hapPath);
    checkExpectedSignature(hapPath, kind, signature);
  });
  return archive.seal(signature);
}

function checkExpectedSignature(hapPath, kind, signature) {
  if (kind === 'signed' && signature.status !== 'signed') fail(`${hapPath} is not signed`);
  if (kind === 'unsigned' && signature.status !== 'unsigned') fail(`${hapPath} is not unsigned`);
}

/** Build-only path. One JVM may run while the already opened ZIP is inspected. */
export async function inspectBuiltHapForSeal(hapPath, kind, publicPath, requiredResources, abi, expectedVersion, expectedBundledSources, onWhileSigning) {
  const java = resolveHarmonyTool('java');
  if (!canOverlapHapSignature(java)) {
    const sealed = measureBuildStep('inspectHap.synchronousSigner', () =>
      inspectHapForSeal(hapPath, kind, publicPath, requiredResources, abi, expectedVersion, expectedBundledSources));
    if (onWhileSigning) onWhileSigning();
    return sealed;
  }
  const verifyRoot = mkdtempSync(join(tmpdir(), 'reader-hap-signature-'));
  let task;
  try {
    const args = signatureArguments(hapPath, verifyRoot);
    const archive = measureBuildStep('inspectHap.archive', () => readHapForSeal(
      hapPath, kind, publicPath, requiredResources, abi, expectedVersion, expectedBundledSources, () => {
        task = startHapSignatureProcess(java, args, REPO_ROOT);
      }));
    if (onWhileSigning) onWhileSigning();
    const waiting = performance.now();
    const result = await task.result;
    recordBuildElapsed('inspectHap.signToolWait', waiting);
    archive.assertUnchanged(hapPath);
    const signature = measureBuildStep('inspectHap.signatureResult', () => verifiedSignatureResult(result, verifyRoot));
    checkExpectedSignature(hapPath, kind, signature);
    return archive.seal(signature);
  } finally {
    try { await task?.stop(); }
    finally { rmSync(verifyRoot, { recursive: true, force: true }); }
  }
}

function readHapForSeal(hapPath, kind, publicPath, requiredResources, abi, expectedVersion, expectedBundledSources, admitSignature) {
  if (abi !== 'arm64-v8a' && abi !== 'x86_64') fail(`unsupported HAP inspection ABI: ${abi}`);
  return withHapZip(hapPath, zip => {
    const record = (path, bytes) => ({ path, bytes: bytes.length, sha256: sha256Bytes(bytes) });
    const appVersion = measureBuildStep('moduleJson', () =>
      packagedAppVersion(JSON.parse(zip.read('module.json').toString('utf8')), { required: expectedVersion !== undefined }));
    if (expectedVersion) assertAppVersion(expectedVersion, appVersion, 'HAP');
    const nativeEntries = zip.names.filter(name => name.startsWith('libs/')).sort();
    const expectedNativeEntries = EXPECTED_NATIVE_ENTRIES.map(name => name.replace('arm64-v8a', abi));
    if (JSON.stringify(nativeEntries) !== JSON.stringify(expectedNativeEntries)) {
      fail(`unexpected native archive layout in ${hapPath}: ${JSON.stringify(nativeEntries)}`);
    }
    const hapRecord = measureBuildStep('hapDigest', () => zip.fileRecord(publicPath));
    admitSignature();
    zip.assertUnchanged();
    let embeddedBootstrap;
    if (requiredResources) measureBuildStep('requiredResources', () =>
      verifyRequiredHapResources(requiredResources, zip.names, (entry) => {
        const bytes = zip.read(entry);
        if (entry === storageBootstrapEntry) embeddedBootstrap = record(entry, bytes);
        return bytes;
      }));
    if (expectedBundledSources) measureBuildStep('bundledSources', () =>
      verifyBundledSourceArchive(zip, expectedBundledSources, hapPath));
    const nativePath = `libs/${abi}/libreader_core_napi.so`;
    const { embeddedNative, compatibility } = measureBuildStep('embeddedNative', () => {
      const bytes = zip.read(nativePath);
      return { embeddedNative: record(nativePath, bytes), compatibility: embeddedStorageCompatibility(bytes) };
    });
    const assertUnchanged = candidate => {
      if (candidate !== hapPath) fail('HAP does not match the inspected staging path');
      zip.assertUnchanged();
    };
    return {
      assertUnchanged,
      seal(signature) {
        assertUnchanged(hapPath);
        if (expectedBundledSources) {
          console.log(`${hapPath}: bundled source byte identity PASS (${expectedBundledSources.bytes} bytes); source behavior NOT_RUN`);
        }
        return {
          artifact: { kind, ...hapRecord, signature, appVersion, nativeEntries,
            embeddedCoreNapi: { ...embeddedNative, storageCompatibility: compatibility },
            ...(requiredResources ? { requiredResources } : {}) },
          inspectedHap: { hapRecord, embeddedNative, embeddedBootstrap }, assertUnchanged,
        };
      },
    };
  });
}

export function validateLocalSigningProfile(path) {
  assertPrivateFilePermissions(path);
  const relativePath = relative(REPO_ROOT, path);
  if (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath)) {
    const tracked = run('git', ['-C', REPO_ROOT, 'ls-files', '--error-unmatch', '--', relativePath], {
      allowFailure: true,
    });
    if (tracked.status === 0) fail(`local signing profile must not be tracked by Git: ${path}`);
  }
}

export function parseBuildProfile(path, expected) {
  // Use the JSON5 parser bundled with the official build tools, including
  // DevEco's comments/trailing commas; never echo parser excerpts of secrets.
  const plugin = resolveHarmonyTool('hvigorPlugin', { cwd: REPO_ROOT });
  const bytes = readFileSync(path);
  if (expected && sha256Bytes(bytes) !== expected.sha256) fail('source build profile changed after its snapshot');
  try { return createRequire(plugin)('json5').parse(bytes.toString('utf8')); }
  catch { fail('signing build profile could not be parsed; no secret content was logged'); }
}

export function composeSigningProfile(baseline, local) {
  const products = local?.app?.products;
  const defaults = Array.isArray(products) ? products.filter(item => item.name === 'default') : [];
  const name = defaults.length === 1 ? defaults[0].signingConfig : undefined;
  const configs = local?.app?.signingConfigs;
  const matches = Array.isArray(configs) ? configs.filter(item => item.name === name) : [];
  if (typeof name !== 'string' || !name || matches.length !== 1) {
    fail('default product must explicitly reference exactly one local signing configuration');
  }
  const material = matches[0].material;
  for (const field of ['certpath', 'profile', 'storeFile', 'keyAlias', 'keyPassword', 'storePassword']) {
    if (typeof material?.[field] !== 'string' || !material[field]) fail('local signing material is incomplete');
  }
  const result = structuredClone(baseline);
  const target = result?.app?.products?.filter(item => item.name === 'default');
  if (!target || target.length !== 1) fail('baseline must contain exactly one default product');
  // Local credentials must not silently replace current SDK, ABI or build options.
  result.app.signingConfigs = [structuredClone(matches[0])];
  target[0].signingConfig = name;
  return result;
}

export function resolveSigningMode(requested, profileExists) {
  if (requested === 'unsigned') return 'unsigned';
  if (!profileExists) fail('local signing profile is missing; automatic builds never fall back to unsigned');
  return 'local';
}

// DevEco development builds use the same private signer admission as the
// isolated pipeline. Credentials stay in memory; the tracked profile is never
// rewritten and IDE builds do not claim full-contract/acceptance evidence.
export function prepareIdeSigningProfile(baseline) {
  const localProfile = resolve(process.env.READER_HARMONY_SIGNING_PROFILE || DEFAULT_SIGNING_PROFILE);
  validateLocalSigningProfile(localProfile);
  const profile = composeSigningProfile(baseline, parseBuildProfile(localProfile));
  assertSigningMaterialAuthority(profile, verifiedProfileIdentity);
  const snapshot = { configuration: fileRecord(localProfile, 'local-signing-config'),
    material: signingMaterialSnapshot(profile) };
  return { profile, localProfile, snapshot };
}

export function assertIdeSigningUnchanged(session) {
  const actual = { configuration: fileRecord(session.localProfile, 'local-signing-config'),
    material: signingMaterialSnapshot(session.profile) };
  if (JSON.stringify(actual) !== JSON.stringify(session.snapshot)) {
    fail('Private signing inputs changed during the DevEco build; rebuild with the current signer.');
  }
}

export function prepareIdeAppBuildIdentity({ buildMode, product }, env = process.env) {
  const abi = resolveHarmonyAbi(env.READER_HARMONY_ABI);
  return prepareAppIdentity(REPO_ROOT, APP_CONTENT_INPUTS, { abi, buildMode, product, env });
}

function passwordMaterialTree(directory, destination) {
  const records = [];
  function visit(path, output, label) {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error('linked password material');
    if (stat.isDirectory()) {
      if (output) mkdirSync(output, { recursive: true, mode: 0o700 });
      for (const name of readdirSync(path).filter(name => name !== '.DS_Store').sort()) {
        visit(resolve(path, name), output ? resolve(output, name) : undefined, `${label}/${name}`);
      }
    } else if (stat.isFile()) {
      const bytes = readFileSync(path);
      records.push({ label, bytes: bytes.length, sha256: sha256Bytes(bytes) });
      if (output) writeFileSync(output, bytes, { mode: 0o600, flag: 'wx' });
    } else throw new Error('invalid password material');
  }
  visit(directory, destination, '');
  if (!records.length) throw new Error('empty password material');
  return { fileCount: records.length, bytes: records.reduce((sum, item) => sum + item.bytes, 0),
    sha256: sha256Bytes(JSON.stringify(records)) };
}

export function signingMaterialSnapshot(profile) {
  const material = profile.app.signingConfigs[0].material;
  const records = {};
  for (const field of ['certpath', 'profile', 'storeFile']) {
    try {
      if (!lstatSync(material[field]).isFile()) fail('invalid material');
      records[field] = fileRecord(material[field], field);
    } catch { fail('signing material must reference readable regular files; paths were not logged'); }
  }
  try { records.passwordMaterial = passwordMaterialTree(resolve(dirname(material.storeFile), 'material')); }
  catch { fail('encrypted signing passwords require the matching private material directory beside the keystore'); }
  return records;
}

export function freezeSigningMaterial(profile, directory) {
  const result = structuredClone(profile);
  const material = result.app.signingConfigs[0].material;
  const before = signingMaterialSnapshot(result);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const frozen = mkdtempSync(join(directory, 'material-'));
  try {
    passwordMaterialTree(resolve(dirname(material.storeFile), 'material'), resolve(frozen, 'material'));
    for (const field of ['certpath', 'profile', 'storeFile']) {
      const destination = resolve(frozen, { certpath: 'certificate.cer', profile: 'profile.p7b', storeFile: 'keystore.p12' }[field]);
      copyFileSync(material[field], destination);
      chmodSync(destination, 0o600);
      if (fileRecord(destination, field).sha256 !== before[field].sha256) fail('signing material changed while being copied');
      material[field] = destination;
    }
    if (JSON.stringify(signingMaterialSnapshot(result)) !== JSON.stringify(before)) fail('signing material changed while being copied');
    return result;
  } catch {
    rmSync(frozen, { recursive: true, force: true });
    fail('could not freeze signing material; the active local profile was not changed');
  }
}

export function syncSigning(options) {
  const source = resolve(option(options, '--profile', process.env.READER_HARMONY_SIGNING_PROFILE || DEFAULT_SIGNING_PROFILE));
  const destination = resolve(process.env.READER_HARMONY_SIGNING_PROFILE || DEFAULT_SIGNING_PROFILE);
  validateLocalSigningProfile(source);
  if (existsSync(destination)) validateLocalSigningProfile(destination);
  const before = fileRecord(source, 'signing-config').sha256;
  const composed = composeSigningProfile(parseBuildProfile(resolve(REPO_ROOT, 'build-profile.json5')), parseBuildProfile(source));
  assertSigningMaterialAuthority(composed, verifiedProfileIdentity);
  // Keep an independent copy, so a later DevEco auto-generation cannot replace
  // the keystore underneath this configuration's matching password fields.
  const frozen = freezeSigningMaterial(composed, resolve(dirname(destination), 'materials'));
  if (before !== fileRecord(source, 'signing-config').sha256) fail('signing configuration changed during synchronization');
  const staged = `${destination}.${randomUUID()}.tmp`;
  try {
    writeFileSync(staged, JSON.stringify(frozen, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(staged, destination);
  } finally { if (existsSync(staged)) rmSync(staged); }
  console.log(JSON.stringify({ status: 'PASS', operation: 'local-signing-material-frozen',
    configurationSha256: fileRecord(destination, 'signing-config').sha256,
    material: signingMaterialSnapshot(frozen), privateKeyChanged: false, buildVerification: 'REQUIRED' }));
}

export function findBuiltHaps(outputDir, signingMode, buildClass) {
  const names = readdirSync(outputDir).filter((name) => name.endsWith('.hap')).sort();
  const allowed = ['entry-default-signed.hap', 'entry-default-unsigned.hap'];
  if (names.some((name) => !allowed.includes(name))) {
    fail(`isolated output contains non-canonical HAPs: ${names.join(', ')}`);
  }
  if (signingMode === 'local' && !names.includes('entry-default-signed.hap')) {
    fail('local signing was requested but the signed HAP was not produced');
  }
  if (buildClass === 'iteration' && signingMode === 'local') return ['entry-default-signed.hap'];
  if (!names.includes('entry-default-unsigned.hap')) fail('isolated build did not produce the unsigned HAP');
  if (signingMode === 'unsigned' && names.includes('entry-default-signed.hap')) fail('unsigned build unexpectedly produced a signed HAP');
  return names;
}
