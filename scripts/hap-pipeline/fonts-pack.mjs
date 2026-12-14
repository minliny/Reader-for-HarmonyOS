import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { BUNDLE_NAME, option, requiredOption } from './build-and-sign.mjs';
import { resolveHdcServer, runTargetHdc, withDeploymentHdcSession } from './deploy-and-verify.mjs';
import { timestampId, writeJson } from './locks-and-retention.mjs';
import { REPO_ROOT, fail } from './workspace-fingerprint.mjs';
import { resolveHarmonyTool } from '../lib/harmony-toolchain.mjs';
import { resolveReaderUiRoot } from '../lib/workspace-repositories.mjs';

const DEVICE_FONTS_ROOT = 'data/storage/el2/base/haps/entry/files/fonts';

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function assertSafeSingleSegment(name, label) {
  if (typeof name !== 'string' || !name || name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
    fail(`invalid ${label}: ${name}`);
  }
}

function resolveFontPackAssetPath(packDir, fileName, repo) {
  const localPath = resolve(packDir, fileName);
  const localStat = lstatSync(localPath, { throwIfNoEntry: false });
  if (localStat) {
    if (localStat.isSymbolicLink() || !localStat.isFile()) {
      fail(`missing or non-regular font pack asset: ${localPath}`);
    }
    return localPath;
  }
  const uiRoot = resolveReaderUiRoot({ repoRoot: repo });
  const fallbackPath = resolve(uiRoot, 'fonts', fileName);
  const fallbackStat = lstatSync(fallbackPath, { throwIfNoEntry: false });
  if (fallbackStat && !fallbackStat.isSymbolicLink() && fallbackStat.isFile()) {
    return fallbackPath;
  }
  fail(`missing or non-regular font pack asset: ${localPath} (run: node ../Reader-UI/scripts/sync-fonts.mjs --write --target harmony)`);
}

export function loadFontsPackInventory(repo = REPO_ROOT) {
  const packDir = resolve(repo, 'fonts-pack');
  const configPath = resolve(packDir, 'fonts-pack.json');
  if (!lstatSync(configPath, { throwIfNoEntry: false })?.isFile()) {
    fail(`missing fonts-pack manifest: ${configPath}`);
  }
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  if (config?.schemaVersion !== 1 || !Array.isArray(config.files) || config.files.length === 0) {
    fail('invalid fonts-pack.json schema');
  }
  const seenFiles = new Set();
  const records = [];
  const sourcePaths = new Map();
  for (const entry of config.files) {
    assertSafeSingleSegment(entry?.file, 'font file name');
    if (typeof entry?.family !== 'string' || !entry.family) fail(`missing family for ${entry?.file}`);
    if (seenFiles.has(entry.file)) fail(`duplicate font file in fonts-pack.json: ${entry.file}`);
    seenFiles.add(entry.file);
    const resolvedPath = resolveFontPackAssetPath(packDir, entry.file, repo);
    sourcePaths.set(entry.file, resolvedPath);
    const bytes = readFileSync(resolvedPath);
    records.push({
      file: entry.file,
      family: entry.family,
      license: entry.license ?? '',
      bytes: bytes.length,
      sha256: sha256Bytes(bytes),
    });
  }
  records.sort((a, b) => a.file.localeCompare(b.file));
  const fingerprint = sha256Bytes(records.map(item => `${item.file}:${item.bytes}:${item.sha256}`).join('\n') + '\n');
  return {
    schemaVersion: 1,
    name: 'reader-harmonyos-fonts-pack',
    packDir,
    sourcePaths,
    fingerprint,
    totalBytes: records.reduce((sum, item) => sum + item.bytes, 0),
    fileCount: records.length,
    files: records,
  };
}

export function buildFontsPack({ repo = REPO_ROOT, artifactRoot = resolve(repo, '.reader-artifacts/fonts') } = {}) {
  const inventory = loadFontsPackInventory(repo);
  const runId = `${timestampId()}-${inventory.fingerprint.slice(0, 12)}`;
  const publishedDir = resolve(artifactRoot, runId);
  const stagingDir = resolve(artifactRoot, `.staging-${runId}-${process.pid}`);
  mkdirSync(artifactRoot, { recursive: true, mode: 0o700 });
  mkdirSync(stagingDir, { recursive: true, mode: 0o700 });
  try {
    const manifest = {
      schemaVersion: inventory.schemaVersion,
      name: inventory.name,
      runId,
      createdAt: new Date().toISOString(),
      fingerprint: inventory.fingerprint,
      fileCount: inventory.fileCount,
      totalBytes: inventory.totalBytes,
      files: inventory.files,
    };
    writeJson(resolve(stagingDir, 'fonts-manifest.json'), manifest);
    renameSync(stagingDir, publishedDir);
    const manifestPath = resolve(publishedDir, 'fonts-manifest.json');
    return { status: 'PASS', runId, fingerprint: inventory.fingerprint, fileCount: inventory.fileCount,
      totalBytes: inventory.totalBytes, manifest: manifestPath };
  } catch (error) {
    rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

function verifyFontsManifestFile(manifestPath, repo = REPO_ROOT) {
  const absolute = resolve(manifestPath);
  const manifest = JSON.parse(readFileSync(absolute, 'utf8'));
  const live = loadFontsPackInventory(repo);
  if (manifest?.schemaVersion !== 1 || manifest?.name !== 'reader-harmonyos-fonts-pack' ||
      manifest.fingerprint !== live.fingerprint ||
      JSON.stringify(manifest.files) !== JSON.stringify(live.files)) {
    fail(`fonts-manifest.json does not match current fonts-pack/: ${absolute}`);
  }
  return live;
}

function querySandboxFontHashes(hdc, target, serverKey, files) {
  const quote = value => `'${String(value).replaceAll("'", "'\\''")}'`;
  const script = `set -e; mkdir -p ${quote(DEVICE_FONTS_ROOT)}; ` +
    files.map(file => {
      const p = `${DEVICE_FONTS_ROOT}/${file}`;
      return `if test -f ${quote(p)}; then sha256sum ${quote(p)}; else printf 'MISSING ${file}\\n'; fi`;
    }).join('; ');
  const res = runTargetHdc(hdc, target, serverKey, ['-t', target, 'shell', '-b', BUNDLE_NAME, script]);
  const lines = `${res.stdout ?? ''}`.trim().split(/\r?\n/).filter(Boolean);
  const hashes = new Map();
  for (const line of lines) {
    if (line.startsWith('MISSING ')) {
      hashes.set(line.slice('MISSING '.length).trim(), null);
      continue;
    }
    const match = /^([a-f0-9]{64})\s+(.+)$/.exec(line);
    if (match) hashes.set(basename(match[2].trim()), match[1]);
  }
  return hashes;
}

export async function syncFontsPack(options) {
  const target = requiredOption(options, '--target');
  const targetKind = requiredOption(options, '--target-kind');
  const route = resolveHdcServer({ targetKind, vmLocation: option(options, '--vm-location'), configuredServer: process.env.READER_HDC_SERVER_KEY });
  const manifestOpt = option(options, '--manifest');
  const inventory = manifestOpt ? verifyFontsManifestFile(manifestOpt, REPO_ROOT) : loadFontsPackInventory(REPO_ROOT);
  const hdc = resolveHarmonyTool('hdc', { cwd: REPO_ROOT });

  return withDeploymentHdcSession(options, () => {
    const dump = runTargetHdc(hdc, target, route.serverKey, ['-t', target, 'shell', `bm dump -n ${BUNDLE_NAME}`], { allowFailure: true });
    if (dump.status !== 0 || !`${dump.stdout ?? ''}`.includes(BUNDLE_NAME)) {
      fail(`Reader bundle ${BUNDLE_NAME} must be installed before sync-fonts`);
    }
    const remoteBefore = querySandboxFontHashes(hdc, target, route.serverKey, inventory.files.map(item => item.file));
    const transferred = [];
    const skipped = [];
    for (const item of inventory.files) {
      if (remoteBefore.get(item.file) === item.sha256) {
        skipped.push(item.file);
        continue;
      }
      const localPath = inventory.sourcePaths?.get(item.file) ?? resolve(inventory.packDir, item.file);
      const send = runTargetHdc(hdc, target, route.serverKey, [
        '-t', target, 'file', 'send', '-b', BUNDLE_NAME, localPath, `${DEVICE_FONTS_ROOT}/${item.file}`,
      ], { timeoutMs: 120_000 });
      const out = `${send.stdout ?? ''}\n${send.stderr ?? ''}`;
      if (!/FileTransfer finish/i.test(out)) {
        fail(`failed to transfer font ${item.file}: ${out.trim()}`);
      }
      transferred.push(item);
    }
    if (transferred.length > 0) {
      const remoteAfter = querySandboxFontHashes(hdc, target, route.serverKey, transferred.map(item => item.file));
      for (const item of transferred) {
        if (remoteAfter.get(item.file) !== item.sha256) {
          fail(`remote font SHA-256 mismatch after sync-fonts: ${item.file}`);
        }
      }
    }
    mkdirSync(join(REPO_ROOT, '.reader-local'), { recursive: true, mode: 0o700 });
    const tempDir = mkdtempSync(join(REPO_ROOT, '.reader-local', 'fonts-sync-'));
    try {
      const manifestStage = resolve(tempDir, 'fonts-manifest.json');
      writeFileSync(manifestStage, JSON.stringify({
        schemaVersion: inventory.schemaVersion,
        name: inventory.name,
        fingerprint: inventory.fingerprint,
        syncedAt: new Date().toISOString(),
        files: inventory.files,
      }, null, 2) + '\n', { mode: 0o600 });
      runTargetHdc(hdc, target, route.serverKey, [
        '-t', target, 'file', 'send', '-b', BUNDLE_NAME, manifestStage, `${DEVICE_FONTS_ROOT}/fonts-manifest.json`,
      ], { timeoutMs: 30_000 });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
    const result = {
      status: 'PASS',
      operation: 'sync-fonts',
      fingerprint: inventory.fingerprint,
      totalFiles: inventory.fileCount,
      transferredCount: transferred.length,
      skippedCount: skipped.length,
      totalBytes: inventory.totalBytes,
      transferredBytes: transferred.reduce((sum, item) => sum + item.bytes, 0),
    };
    console.log(JSON.stringify(result));
    return result;
  }, { preflight: true, verifyManifest: false });
}
