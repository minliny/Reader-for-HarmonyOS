import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  FONT_PACK_MANIFEST_SCHEMA,
  buildFontPacks,
  verifyFontPackDirectory,
} from '../package-font-packs.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const REPO_FONTS_PACK_DIR = join(REPO_ROOT, 'fonts-pack');
const REPO_RAWFILE_DIR = join(REPO_ROOT, 'entry/src/main/resources/rawfile');

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-font-packs-test-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('buildFontPacks packages synthetic fonts-pack cleanly and detects tampering', () => {
  withTempDir((root) => {
    const repoManifest = JSON.parse(readFileSync(join(REPO_FONTS_PACK_DIR, 'fonts-pack.json'), 'utf8'));
    const fontsPackDir = join(root, 'fonts-pack');
    const licensesDir = join(root, 'rawfile');
    const outDir = join(root, 'dist-packs');
    mkdirSync(fontsPackDir, { recursive: true });
    mkdirSync(licensesDir, { recursive: true });
    writeFileSync(join(fontsPackDir, 'fonts-pack.json'), JSON.stringify(repoManifest, null, 2));

    for (const item of repoManifest.files) {
      const sfnt = Buffer.concat([Buffer.from([0x00, 0x01, 0x00, 0x00]), Buffer.from(item.file, 'utf8')]);
      writeFileSync(join(fontsPackDir, item.file), sfnt);
    }
    for (const licenseFile of [
      'SarasaGothic-OFL.txt',
      'Noto-OFL.txt',
      'LXGWWenKaiGBLite-OFL.txt',
      'LXGWWenKaiLite-OFL.txt',
      'ZhuqueFangsong-OFL.txt',
      'FONT-SOURCES.txt',
    ]) {
      writeFileSync(join(licensesDir, licenseFile), `License notice for ${licenseFile}\n`);
    }

    assert.throws(
      () => buildFontPacks({
        fontsPackDir,
        licensesDir,
        outputDir: outDir,
        packVersion: 'font-packs-test-v1',
        baseUrl: 'http://insecure.example.test',
      }),
      /https:\/\//,
    );

    const built = buildFontPacks({
      fontsPackDir,
      licensesDir,
      outputDir: outDir,
      packVersion: 'font-packs-test-v1',
      baseUrl: 'https://cdn.example.test/font-packs/v1/',
    });
    assert.equal(built.manifest.schema, FONT_PACK_MANIFEST_SCHEMA);
    assert.equal(built.manifest.packs.length, 13);
    for (const entry of built.manifest.packs) {
      assert.equal(entry.fallbackFamily, 'HarmonyOS Sans');
      assert.equal(entry.url, `https://cdn.example.test/font-packs/v1/fonts/${entry.fileName}`);
      assert.ok(existsSync(join(outDir, 'fonts', entry.fileName)));
      assert.ok(existsSync(join(outDir, 'licenses', entry.licenseFile)));
    }
    assert.ok(existsSync(join(outDir, 'licenses/FONT-SOURCES.txt')));
    verifyFontPackDirectory(outDir);

    writeFileSync(join(outDir, 'fonts', built.manifest.packs[0].fileName), Buffer.from('corrupt-bytes'));
    assert.throws(() => verifyFontPackDirectory(outDir), /not a valid SFNT|SHA-256 mismatch|Byte size mismatch/);
  });
});

test('repository fonts-pack directory and licenses match buildFontPacks dry-run cleanly', () => {
  withTempDir((outDir) => {
    const built = buildFontPacks({
      fontsPackDir: REPO_FONTS_PACK_DIR,
      licensesDir: REPO_RAWFILE_DIR,
      outputDir: outDir,
      packVersion: '2026.11.29',
      baseUrl: 'https://assets.reader.example/harmonyos/font-packs/v1',
    });
    const verified = verifyFontPackDirectory(outDir);
    assert.equal(verified.packs.length, 13);
    assert.equal(built.manifest.packVersion, '2026.11.29');
    const sumsText = readFileSync(join(outDir, 'SHA256SUMS.txt'), 'utf8');
    assert.ok(sumsText.includes('manifest.v1.json'));
    assert.ok(sumsText.includes('licenses/FONT-SOURCES.txt'));
  });
});
