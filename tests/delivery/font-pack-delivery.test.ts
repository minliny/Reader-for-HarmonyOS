import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  FONT_PACK_MANIFEST_SCHEMA,
  ON_DEMAND_FONT_SLOTS,
  parseFontPackManifest,
  resolveActiveFontFamily,
  resolveFontPackFallbackFamily,
} from '../../entry/src/main/ets/platform/fonts/ReaderFontPackManifest';
import type {
  FontPackCancellationSignal,
  FontPackRegistrarPort,
  FontPackStoragePort,
  FontPackTransportPort,
} from '../../entry/src/main/ets/platform/fonts/ReaderFontPackCoordinator';
import { ReaderFontPackCoordinator } from '../../entry/src/main/ets/platform/fonts/ReaderFontPackCoordinator';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function validSfntFontBytes(label) {
  const body = Buffer.from(label, 'utf8');
  return Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00]), Buffer.alloc(16, 0x41), body]);
}

function buildTestManifestJson(entries) {
  return JSON.stringify({
    schema: FONT_PACK_MANIFEST_SCHEMA,
    packVersion: 'font-packs-2026.11',
    packs: entries,
  });
}

function makeTestHarness() {
  const files = new Map();
  const registered = new Map();
  let transportCalls = 0;

  const sampleBytes = validSfntFontBytes('sarasa-mono-test-payload');
  const sampleSha = sha256Hex(sampleBytes);
  const sarasaSlot = ON_DEMAND_FONT_SLOTS.find(slot => slot.fileName === 'SarasaMonoSC-Regular.ttf');
  assert.ok(sarasaSlot);

  const manifest = parseFontPackManifest(buildTestManifestJson([
    {
      id: sarasaSlot.id,
      family: sarasaSlot.family,
      fallbackFamily: sarasaSlot.fallbackFamily,
      fileName: sarasaSlot.fileName,
      bytes: sampleBytes.length,
      sha256: sampleSha,
      url: 'https://assets.example.test/font-packs/v1/SarasaMonoSC-Regular.ttf',
      licenseFile: sarasaSlot.licenseFile,
      licenseName: sarasaSlot.licenseName,
      licenseVersion: '1.0.41',
    },
  ]));

  const storage: FontPackStoragePort = {
    stagingPathFor(packVersion, entry) {
      return `/app-files/font-packs/v1/.tmp/${packVersion}-${entry.id}.part`;
    },
    finalPathFor(packVersion, entry) {
      return `/app-files/font-packs/v1/${packVersion}/${entry.fileName}`;
    },
    fileUriFor(finalPath) {
      return `file://${finalPath}`;
    },
    async existsValid(finalPath, entry) {
      const data = files.get(finalPath);
      if (!data) return false;
      if (data.length !== entry.bytes || sha256Hex(data) !== entry.sha256) {
        files.delete(finalPath);
        return false;
      }
      return true;
    },
    async verifyStagedFile(stagingPath, entry) {
      const data = files.get(stagingPath);
      if (!data) throw new Error('missing staged file');
      if (data.length !== entry.bytes) throw new Error('byte count mismatch');
      if (sha256Hex(data) !== entry.sha256) throw new Error('sha256 mismatch');
    },
    async promoteStagedFile(stagingPath, finalPath) {
      const data = files.get(stagingPath);
      if (!data) throw new Error('missing staged payload for promotion');
      files.set(finalPath, data);
      files.delete(stagingPath);
    },
    async removeIfPresent(path) {
      files.delete(path);
    },
  };

  const registrar: FontPackRegistrarPort = {
    async registerVerifiedFont(family, uri) {
      registered.set(family, uri);
    },
  };

  let downloadImpl = async (
    _entry,
    stagingPath: string,
    signal: FontPackCancellationSignal,
    onProgress: (received: number, total: number) => void,
  ) => {
    transportCalls += 1;
    onProgress(10, sampleBytes.length);
    await Promise.resolve();
    if (signal.isCancelled()) return;
    files.set(stagingPath, sampleBytes);
    onProgress(sampleBytes.length, sampleBytes.length);
  };

  const transport: FontPackTransportPort = {
    download(entry, stagingPath, signal, onProgress) {
      return downloadImpl(entry, stagingPath, signal, onProgress);
    },
  };

  const coordinator = new ReaderFontPackCoordinator(manifest, transport, storage, registrar);

  return {
    manifest,
    files,
    registered,
    sampleBytes,
    sampleSha,
    sarasaSlot,
    coordinator,
    getTransportCalls: () => transportCalls,
    setDownloadImpl: (fn) => { downloadImpl = fn; },
  };
}

test('ON_DEMAND_FONT_SLOTS aligns 1-to-1 with fonts-pack/fonts-pack.json and HarmonyOS Sans fallback', () => {
  const fontsPackConfig = JSON.parse(readFileSync(resolve(REPO_ROOT, 'fonts-pack/fonts-pack.json'), 'utf8'));
  const expectedPairs = fontsPackConfig.files
    .map(item => `${item.file}|${item.family}|${item.license}`)
    .sort();
  const actualPairs = ON_DEMAND_FONT_SLOTS
    .map(slot => `${slot.fileName}|${slot.family}|${slot.licenseFile}`)
    .sort();

  assert.equal(ON_DEMAND_FONT_SLOTS.length, 13);
  assert.deepEqual(actualPairs, expectedPairs);
  for (const slot of ON_DEMAND_FONT_SLOTS) {
    assert.equal(resolveFontPackFallbackFamily(slot.family), 'HarmonyOS Sans');
  }
  assert.equal(resolveFontPackFallbackFamily('ReaderInter'), 'ReaderInter');
  assert.equal(resolveActiveFontFamily('ReaderNotoSansSC', new Set()), 'HarmonyOS Sans');
  assert.equal(resolveActiveFontFamily('ReaderNotoSansSC', new Set(['ReaderNotoSansSC'])), 'ReaderNotoSansSC');
});

test('parseFontPackManifest rejects unsafe URLs, malformed digests, path traversal, and wrong schema', () => {
  const bytes = validSfntFontBytes('ok');
  const validEntry = {
    id: 'sarasa-mono-sc-regular',
    family: 'ReaderSarasaMonoSC',
    fallbackFamily: 'HarmonyOS Sans',
    fileName: 'SarasaMonoSC-Regular.ttf',
    bytes: bytes.length,
    sha256: sha256Hex(bytes),
    url: 'https://assets.example.test/SarasaMonoSC-Regular.ttf',
    licenseFile: 'SarasaGothic-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: '1.0.41',
  };

  assert.throws(
    () => parseFontPackManifest(JSON.stringify({ schema: 'wrong.v0', packVersion: 'v1', packs: [validEntry] })),
    /Unsupported font pack manifest schema/,
  );
  assert.throws(
    () => parseFontPackManifest(buildTestManifestJson([{ ...validEntry, url: 'http://assets.example.test/a.ttf' }])),
    /HTTPS/,
  );
  assert.throws(
    () => parseFontPackManifest(buildTestManifestJson([{ ...validEntry, sha256: 'deadbeef' }])),
    /SHA-256/,
  );
  assert.throws(
    () => parseFontPackManifest(buildTestManifestJson([{ ...validEntry, fileName: '../SarasaMonoSC-Regular.ttf' }])),
    /slot contract|unsafe path/,
  );
  assert.throws(
    () => parseFontPackManifest(buildTestManifestJson([{ ...validEntry, bytes: 0 }])),
    /safe byte count/,
  );
});

test('coordinator keeps fallback offline, deduplicates concurrent downloads, verifies hash, and promotes atomically', async () => {
  const h = makeTestHarness();
  assert.equal(h.coordinator.effectiveFamily(h.sarasaSlot.family), 'HarmonyOS Sans');

  const eventsA: string[] = [];
  const eventsB: string[] = [];
  const [stateA, stateB] = await Promise.all([
    h.coordinator.ensureInstalled(h.sarasaSlot.family, state => eventsA.push(state.status)),
    h.coordinator.ensureInstalled(h.sarasaSlot.family, state => eventsB.push(state.status)),
  ]);

  assert.equal(h.getTransportCalls(), 1);
  assert.equal(stateA.status, 'installed');
  assert.equal(stateB.status, 'installed');
  assert.ok(eventsA.includes('downloading'));
  assert.ok(eventsA.includes('verifying'));
  assert.equal(eventsA.at(-1), 'installed');
  assert.equal(eventsB.at(-1), 'installed');
  assert.equal(h.coordinator.effectiveFamily(h.sarasaSlot.family), h.sarasaSlot.family);
  assert.ok(h.registered.get(h.sarasaSlot.family)?.startsWith('file:///app-files/font-packs/v1/'));
});

test('coordinator rejects corrupt payloads, cleans staging files, preserves fallback, and allows retry', async () => {
  const h = makeTestHarness();
  h.setDownloadImpl(async (_entry, stagingPath) => {
    h.files.set(stagingPath, validSfntFontBytes('corrupted-payload-bytes'));
  });

  const failed = await h.coordinator.ensureInstalled(h.sarasaSlot.family);
  assert.equal(failed.status, 'failed');
  assert.equal(h.registered.size, 0);
  assert.equal(h.files.size, 0);
  assert.equal(h.coordinator.effectiveFamily(h.sarasaSlot.family), 'HarmonyOS Sans');

  h.setDownloadImpl(async (_entry, stagingPath) => {
    h.files.set(stagingPath, h.sampleBytes);
  });
  const recovered = await h.coordinator.ensureInstalled(h.sarasaSlot.family);
  assert.equal(recovered.status, 'installed');
  assert.equal(h.coordinator.effectiveFamily(h.sarasaSlot.family), h.sarasaSlot.family);
});

test('coordinator cancels active download cleanly and removes staged partial artifact', async () => {
  const h = makeTestHarness();
  let releaseDownload: (() => void) | undefined;
  h.setDownloadImpl(async (_entry, stagingPath, signal) => {
    h.files.set(stagingPath, Buffer.from([0x00, 0x01, 0x00, 0x00, 0x99]));
    await new Promise<void>(resolve => {
      releaseDownload = resolve;
      signal.onCancel(resolve);
    });
  });

  const pending = h.coordinator.ensureInstalled(h.sarasaSlot.family);
  await Promise.resolve();
  assert.equal(h.coordinator.cancel(h.sarasaSlot.family), true);
  releaseDownload?.();
  const state = await pending;
  assert.equal(state.status, 'cancelled');
  assert.equal(h.files.size, 0);
  assert.equal(h.coordinator.effectiveFamily(h.sarasaSlot.family), 'HarmonyOS Sans');
});

test('hydrateInstalled verifies persisted files, purges tampered files, and remove restores fallback', async () => {
  const h = makeTestHarness();
  const finalPath = `/app-files/font-packs/v1/${h.manifest.packVersion}/${h.sarasaSlot.fileName}`;

  h.files.set(finalPath, validSfntFontBytes('tampered'));
  const afterTamper = await h.coordinator.hydrateInstalled();
  assert.equal(afterTamper[0].status, 'not_installed');
  assert.equal(h.files.has(finalPath), false);
  assert.equal(h.registered.size, 0);

  h.files.set(finalPath, h.sampleBytes);
  const afterValid = await h.coordinator.hydrateInstalled();
  assert.equal(afterValid[0].status, 'installed');
  assert.equal(h.coordinator.effectiveFamily(h.sarasaSlot.family), h.sarasaSlot.family);

  await h.coordinator.remove(h.sarasaSlot.family);
  assert.equal(h.coordinator.stateOf(h.sarasaSlot.family).status, 'not_installed');
  assert.equal(h.coordinator.effectiveFamily(h.sarasaSlot.family), 'HarmonyOS Sans');
});
