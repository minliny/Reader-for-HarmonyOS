import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_FONTS_PACK_DIR = join(REPO_ROOT, 'fonts-pack');
const DEFAULT_LICENSES_DIR = join(REPO_ROOT, 'entry/src/main/resources/rawfile');

export const FONT_PACK_MANIFEST_SCHEMA = 'reader-harmony-font-packs.v1';

const SLOT_METADATA_BY_FILE = Object.freeze({
  'LXGWWenKaiGBLite-Regular.ttf': {
    id: 'lxgw-wenkai-gb-lite-regular',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: '1.522',
  },
  'LXGWWenKaiLite-Regular.ttf': {
    id: 'lxgw-wenkai-lite-regular',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: '1.522',
  },
  'NotoSansSC-UIBold.otf': {
    id: 'noto-sans-sc-ui-bold',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: 'noto-cjk',
  },
  'NotoSansSC-UIMedium.otf': {
    id: 'noto-sans-sc-ui-medium',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: 'noto-cjk',
  },
  'NotoSansSC-UIRegular.otf': {
    id: 'noto-sans-sc-ui-regular',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: 'noto-cjk',
  },
  'NotoSansSC-VF.otf': {
    id: 'noto-sans-sc-vf',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: 'noto-cjk',
  },
  'NotoSerifSC-Bold.ttf': {
    id: 'noto-serif-sc-bold',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: 'noto-cjk',
  },
  'NotoSerifSC-Regular.ttf': {
    id: 'noto-serif-sc-regular',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: 'noto-cjk',
  },
  'ReaderMangaSans550.otf': {
    id: 'reader-manga-sans-550',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: 'noto-cjk',
  },
  'ReaderMangaSans600.otf': {
    id: 'reader-manga-sans-600',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: 'noto-cjk',
  },
  'ReaderMangaSans650.otf': {
    id: 'reader-manga-sans-650',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: 'noto-cjk',
  },
  'SarasaMonoSC-Regular.ttf': {
    id: 'sarasa-mono-sc-regular',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: '1.0.41',
  },
  'ZhuqueFangsong-Regular.ttf': {
    id: 'zhuque-fangsong-regular',
    licenseName: 'SIL Open Font License 1.1',
    licenseVersion: '0.212',
  },
});

function sha256FileHex(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function assertSafeIdentifier(value, label) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) || value.includes('..')) {
    throw new Error(`Invalid ${label}: "${value}"`);
  }
}

function assertHttpsBaseUrl(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl.startsWith('https://') || /[\s\u0000-\u001f]/.test(baseUrl)) {
    throw new Error(`--base-url must be an https:// URL (received "${baseUrl}")`);
  }
  const normalized = baseUrl.replace(/\/+$/, '');
  const authority = normalized.slice('https://'.length).split('/')[0];
  if (!authority || authority.includes('@')) {
    throw new Error(`Invalid --base-url authority in "${baseUrl}"`);
  }
  return normalized;
}

function assertValidSfntHeader(filePath) {
  const bytes = readFileSync(filePath).subarray(0, 4);
  if (bytes.length < 4) throw new Error(`Font binary too small: ${filePath}`);
  const trueType = bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00;
  const openType = bytes[0] === 0x4f && bytes[1] === 0x54 && bytes[2] === 0x54 && bytes[3] === 0x4f;
  const appleTrueType = bytes[0] === 0x74 && bytes[1] === 0x72 && bytes[2] === 0x75 && bytes[3] === 0x65;
  if (!trueType && !openType && !appleTrueType) {
    throw new Error(`Font binary is not a valid SFNT TTF/OTF file: ${filePath}`);
  }
}

function readFontsPackInventory(fontsPackDir) {
  const manifestPath = join(fontsPackDir, 'fonts-pack.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing fonts-pack.json in ${fontsPackDir}`);
  }
  const config = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (config?.schemaVersion !== 1 || !Array.isArray(config.files) || config.files.length === 0) {
    throw new Error(`Invalid fonts-pack.json schema in ${fontsPackDir}`);
  }
  const entries = [...config.files].sort((left, right) => String(left.file).localeCompare(String(right.file)));
  for (const item of entries) {
    assertSafeIdentifier(item?.file, 'fonts-pack file');
    assertSafeIdentifier(item?.license, 'fonts-pack license');
    if (typeof item?.family !== 'string' || !item.family) {
      throw new Error(`Missing family for "${item?.file}" in fonts-pack.json`);
    }
    if (!SLOT_METADATA_BY_FILE[item.file]) {
      throw new Error(`Missing slot metadata mapping for "${item.file}"`);
    }
  }
  return entries;
}

export function buildFontPacks({
  fontsPackDir = DEFAULT_FONTS_PACK_DIR,
  licensesDir = DEFAULT_LICENSES_DIR,
  outputDir,
  packVersion,
  baseUrl,
}) {
  if (!outputDir) throw new Error('--output directory is required');
  assertSafeIdentifier(packVersion, 'packVersion');
  const normalizedBaseUrl = assertHttpsBaseUrl(baseUrl);

  const inventory = readFontsPackInventory(fontsPackDir);
  const outRoot = resolve(outputDir);
  const outFontsDir = join(outRoot, 'fonts');
  const outLicensesDir = join(outRoot, 'licenses');
  mkdirSync(outFontsDir, { recursive: true });
  mkdirSync(outLicensesDir, { recursive: true });

  const checksumRows = [];
  const copiedLicenses = new Set();
  const packs = [];

  const allowReaderUiFallback = resolve(fontsPackDir) === DEFAULT_FONTS_PACK_DIR;
  const readerUiFontsDir = resolve(process.env.READER_UI_DIR || resolve(REPO_ROOT, '..', 'Reader-UI'), 'fonts');

  for (const item of inventory) {
    const fileName = item.file;
    const meta = SLOT_METADATA_BY_FILE[fileName];
    const localFont = join(fontsPackDir, fileName);
    const fallbackFont = allowReaderUiFallback ? join(readerUiFontsDir, fileName) : '';
    const sourceFont = existsSync(localFont) ? localFont :
      (fallbackFont && existsSync(fallbackFont) ? fallbackFont : '');
    if (!sourceFont) {
      throw new Error(
        `Missing source font binary: ${localFont}. Run: node ../Reader-UI/scripts/sync-fonts.mjs --write --target harmony`,
      );
    }
    assertValidSfntHeader(sourceFont);
    const destFont = join(outFontsDir, fileName);
    copyFileSync(sourceFont, destFont);
    const bytes = statSync(destFont).size;
    const sha256 = sha256FileHex(destFont);
    checksumRows.push(`${sha256}  fonts/${fileName}`);

    if (!copiedLicenses.has(item.license)) {
      const sourceLicense = join(licensesDir, item.license);
      if (!existsSync(sourceLicense)) {
        throw new Error(`Missing font license file: ${sourceLicense}`);
      }
      const destLicense = join(outLicensesDir, item.license);
      copyFileSync(sourceLicense, destLicense);
      checksumRows.push(`${sha256FileHex(destLicense)}  licenses/${item.license}`);
      copiedLicenses.add(item.license);
    }

    packs.push({
      id: meta.id,
      family: item.family,
      fallbackFamily: 'HarmonyOS Sans',
      fileName,
      bytes,
      sha256,
      url: `${normalizedBaseUrl}/fonts/${fileName}`,
      licenseFile: item.license,
      licenseName: meta.licenseName,
      licenseVersion: meta.licenseVersion,
    });
  }

  const sourceNoticePath = join(licensesDir, 'FONT-SOURCES.txt');
  if (!existsSync(sourceNoticePath)) {
    throw new Error(`Missing FONT-SOURCES.txt provenance notice: ${sourceNoticePath}`);
  }
  const destNoticePath = join(outLicensesDir, 'FONT-SOURCES.txt');
  copyFileSync(sourceNoticePath, destNoticePath);
  checksumRows.push(`${sha256FileHex(destNoticePath)}  licenses/FONT-SOURCES.txt`);

  const manifest = {
    schema: FONT_PACK_MANIFEST_SCHEMA,
    packVersion,
    packs,
  };
  const manifestPath = join(outRoot, 'manifest.v1.json');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  checksumRows.push(`${sha256FileHex(manifestPath)}  manifest.v1.json`);

  checksumRows.sort((left, right) => left.localeCompare(right));
  const checksumPath = join(outRoot, 'SHA256SUMS.txt');
  writeFileSync(checksumPath, `${checksumRows.join('\n')}\n`, 'utf8');

  return {
    outputDir: outRoot,
    manifestPath,
    checksumPath,
    manifest,
  };
}

export function verifyFontPackDirectory(outputDir, { expectedCount = Object.keys(SLOT_METADATA_BY_FILE).length } = {}) {
  const outRoot = resolve(outputDir);
  const manifestPath = join(outRoot, 'manifest.v1.json');
  const checksumPath = join(outRoot, 'SHA256SUMS.txt');
  const noticePath = join(outRoot, 'licenses/FONT-SOURCES.txt');
  if (!existsSync(manifestPath)) throw new Error(`Missing manifest.v1.json in ${outRoot}`);
  if (!existsSync(checksumPath)) throw new Error(`Missing SHA256SUMS.txt in ${outRoot}`);
  if (!existsSync(noticePath) || statSync(noticePath).size === 0) {
    throw new Error(`Missing or empty licenses/FONT-SOURCES.txt in ${outRoot}`);
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.schema !== FONT_PACK_MANIFEST_SCHEMA) {
    throw new Error(`Unexpected manifest schema "${manifest.schema}"`);
  }
  assertSafeIdentifier(manifest.packVersion, 'packVersion');
  if (!Array.isArray(manifest.packs) || manifest.packs.length !== expectedCount) {
    throw new Error(`Manifest pack count mismatch: expected ${expectedCount}, got ${manifest.packs?.length ?? 0}`);
  }

  const seenFiles = new Set();
  for (const entry of manifest.packs) {
    if (!SLOT_METADATA_BY_FILE[entry.fileName]) {
      throw new Error(`Unexpected font pack entry fileName "${entry.fileName}"`);
    }
    if (seenFiles.has(entry.fileName)) {
      throw new Error(`Duplicate font pack fileName "${entry.fileName}"`);
    }
    seenFiles.add(entry.fileName);
    if (!String(entry.url).startsWith('https://')) {
      throw new Error(`Non-HTTPS URL in manifest for ${entry.id}: ${entry.url}`);
    }
    const fontPath = join(outRoot, 'fonts', entry.fileName);
    if (!existsSync(fontPath)) throw new Error(`Missing packaged font file: ${fontPath}`);
    assertValidSfntHeader(fontPath);
    const actualBytes = statSync(fontPath).size;
    if (actualBytes !== entry.bytes) {
      throw new Error(`Byte size mismatch for ${entry.fileName}: expected ${entry.bytes}, got ${actualBytes}`);
    }
    const actualSha = sha256FileHex(fontPath);
    if (actualSha !== entry.sha256) {
      throw new Error(`SHA-256 mismatch for ${entry.fileName}: expected ${entry.sha256}, got ${actualSha}`);
    }
    const licensePath = join(outRoot, 'licenses', entry.licenseFile);
    if (!existsSync(licensePath) || statSync(licensePath).size === 0) {
      throw new Error(`Missing or empty license file ${licensePath}`);
    }
  }

  const sumLines = readFileSync(checksumPath, 'utf8').split(/\r?\n/).filter(Boolean);
  const actualSums = new Map();
  for (const line of sumLines) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!match) throw new Error(`Malformed SHA256SUMS line: "${line}"`);
    actualSums.set(match[2], match[1]);
  }
  if (actualSums.get('manifest.v1.json') !== sha256FileHex(manifestPath)) {
    throw new Error('SHA256SUMS mismatch for manifest.v1.json');
  }
  for (const entry of manifest.packs) {
    const rel = `fonts/${entry.fileName}`;
    if (actualSums.get(rel) !== entry.sha256) {
      throw new Error(`SHA256SUMS mismatch for ${rel}`);
    }
    const licRel = `licenses/${entry.licenseFile}`;
    if (actualSums.get(licRel) !== sha256FileHex(join(outRoot, licRel))) {
      throw new Error(`SHA256SUMS mismatch for ${licRel}`);
    }
  }
  if (actualSums.get('licenses/FONT-SOURCES.txt') !== sha256FileHex(noticePath)) {
    throw new Error('SHA256SUMS mismatch for licenses/FONT-SOURCES.txt');
  }

  return manifest;
}

function readFlag(args, flag) {
  const index = args.indexOf(flag);
  if (index < 0 || index + 1 >= args.length) return undefined;
  return args[index + 1];
}

function main(argv) {
  const outputDir = readFlag(argv, '--output');
  const packVersion = readFlag(argv, '--pack-version');
  const baseUrl = readFlag(argv, '--base-url');
  const fontsPackDir = readFlag(argv, '--fonts-pack-dir') ?? DEFAULT_FONTS_PACK_DIR;
  const licensesDir = readFlag(argv, '--licenses-dir') ?? DEFAULT_LICENSES_DIR;
  const verifyOnly = argv.includes('--verify') && !packVersion && !baseUrl;

  if (verifyOnly) {
    if (!outputDir) throw new Error('--output is required with --verify');
    const verified = verifyFontPackDirectory(outputDir);
    console.log(`VERIFIED font packs (${verified.packs.length} entries, packVersion=${verified.packVersion})`);
    return;
  }

  if (!outputDir || !packVersion || !baseUrl) {
    throw new Error(
      'Usage: node scripts/package-font-packs.mjs --pack-version <ver> --base-url <https://...> --output <dir> [--fonts-pack-dir <dir>] [--licenses-dir <dir>] [--verify]',
    );
  }
  const built = buildFontPacks({ fontsPackDir, licensesDir, outputDir, packVersion, baseUrl });
  const verified = verifyFontPackDirectory(built.outputDir, { expectedCount: built.manifest.packs.length });
  console.log(`PACKAGED ${verified.packs.length} on-demand font packs into ${built.outputDir}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : `${error}`);
    process.exitCode = 1;
  }
}
