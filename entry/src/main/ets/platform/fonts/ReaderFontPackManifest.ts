import {
  READER_FONT_HARMONYOS_SANS,
  READER_FONT_LXGW_WENKAI_GB_LITE,
  READER_FONT_LXGW_WENKAI_LITE,
  READER_FONT_NOTO_SANS_SC,
  READER_FONT_NOTO_SANS_SC_UI_550,
  READER_FONT_NOTO_SANS_SC_UI_600,
  READER_FONT_NOTO_SANS_SC_UI_650,
  READER_FONT_NOTO_SANS_SC_UI_BOLD,
  READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
  READER_FONT_NOTO_SANS_SC_UI_REGULAR,
  READER_FONT_NOTO_SERIF_SC_BOLD,
  READER_FONT_NOTO_SERIF_SC_REGULAR,
  READER_FONT_SARASA_MONO_SC,
  READER_FONT_ZHUQUE_FANGSONG,
} from '../../ui/foundation/ReaderFontFamilies';

export const FONT_PACK_MANIFEST_SCHEMA = 'reader-harmony-font-packs.v1';
export const MAXIMUM_FONT_PACK_BYTES = 32 * 1024 * 1024;
export const MINIMUM_FONT_PACK_BYTES = 12;

export interface FontPackSlotSpec {
  readonly id: string;
  readonly family: string;
  readonly fileName: string;
  readonly fallbackFamily: string;
  readonly licenseFile: string;
  readonly licenseName: string;
}

export interface FontPackEntry {
  readonly id: string;
  readonly family: string;
  readonly fallbackFamily: string;
  readonly fileName: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly url: string;
  readonly licenseFile: string;
  readonly licenseName: string;
  readonly licenseVersion: string;
}

export interface FontPackManifest {
  readonly schema: string;
  readonly packVersion: string;
  readonly packs: readonly FontPackEntry[];
}

export const ON_DEMAND_FONT_SLOTS: readonly FontPackSlotSpec[] = [
  {
    id: 'lxgw-wenkai-gb-lite-regular',
    family: READER_FONT_LXGW_WENKAI_GB_LITE,
    fileName: 'LXGWWenKaiGBLite-Regular.ttf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'LXGWWenKaiGBLite-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'lxgw-wenkai-lite-regular',
    family: READER_FONT_LXGW_WENKAI_LITE,
    fileName: 'LXGWWenKaiLite-Regular.ttf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'LXGWWenKaiLite-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'noto-sans-sc-ui-bold',
    family: READER_FONT_NOTO_SANS_SC_UI_BOLD,
    fileName: 'NotoSansSC-UIBold.otf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'Noto-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'noto-sans-sc-ui-medium',
    family: READER_FONT_NOTO_SANS_SC_UI_MEDIUM,
    fileName: 'NotoSansSC-UIMedium.otf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'Noto-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'noto-sans-sc-ui-regular',
    family: READER_FONT_NOTO_SANS_SC_UI_REGULAR,
    fileName: 'NotoSansSC-UIRegular.otf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'Noto-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'noto-sans-sc-vf',
    family: READER_FONT_NOTO_SANS_SC,
    fileName: 'NotoSansSC-VF.otf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'Noto-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'noto-serif-sc-bold',
    family: READER_FONT_NOTO_SERIF_SC_BOLD,
    fileName: 'NotoSerifSC-Bold.ttf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'Noto-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'noto-serif-sc-regular',
    family: READER_FONT_NOTO_SERIF_SC_REGULAR,
    fileName: 'NotoSerifSC-Regular.ttf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'Noto-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'reader-manga-sans-550',
    family: READER_FONT_NOTO_SANS_SC_UI_550,
    fileName: 'ReaderMangaSans550.otf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'Noto-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'reader-manga-sans-600',
    family: READER_FONT_NOTO_SANS_SC_UI_600,
    fileName: 'ReaderMangaSans600.otf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'Noto-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'reader-manga-sans-650',
    family: READER_FONT_NOTO_SANS_SC_UI_650,
    fileName: 'ReaderMangaSans650.otf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'Noto-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'sarasa-mono-sc-regular',
    family: READER_FONT_SARASA_MONO_SC,
    fileName: 'SarasaMonoSC-Regular.ttf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'SarasaGothic-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
  {
    id: 'zhuque-fangsong-regular',
    family: READER_FONT_ZHUQUE_FANGSONG,
    fileName: 'ZhuqueFangsong-Regular.ttf',
    fallbackFamily: READER_FONT_HARMONYOS_SANS,
    licenseFile: 'ZhuqueFangsong-OFL.txt',
    licenseName: 'SIL Open Font License 1.1',
  },
];

export function findFontPackSlotByFamily(family: string): FontPackSlotSpec | undefined {
  for (const slot of ON_DEMAND_FONT_SLOTS) {
    if (slot.family === family) return slot;
  }
  return undefined;
}

export function findFontPackSlotById(id: string): FontPackSlotSpec | undefined {
  for (const slot of ON_DEMAND_FONT_SLOTS) {
    if (slot.id === id) return slot;
  }
  return undefined;
}

export function resolveFontPackFallbackFamily(family: string): string {
  const slot = findFontPackSlotByFamily(family);
  return slot === undefined ? family : slot.fallbackFamily;
}

export function resolveActiveFontFamily(family: string, installedFamilies: ReadonlySet<string>): string {
  const slot = findFontPackSlotByFamily(family);
  if (slot === undefined) return family;
  return installedFamilies.has(family) ? family : slot.fallbackFamily;
}

export function isValidSha256Hex(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

export function isSingleSegmentFileName(value: string): boolean {
  if (value.length === 0 || value.includes('/') || value.includes('\\') || value.includes('..')) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.(ttf|otf)$/.test(value);
}

export function isSingleSegmentIdentifier(value: string): boolean {
  if (value.length === 0 || value.includes('/') || value.includes('\\') || value.includes('..')) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

export function isHttpsDownloadUrl(value: string): boolean {
  if (!value.startsWith('https://') || value.length <= 'https://'.length) return false;
  if (/[\s\u0000-\u001f]/.test(value)) return false;
  const hostAndPath = value.slice('https://'.length);
  const slashIndex = hostAndPath.indexOf('/');
  const authority = slashIndex >= 0 ? hostAndPath.slice(0, slashIndex) : hostAndPath;
  return authority.length > 0 && !authority.includes('@');
}

function asNonEmptyString(record: Record<string, Object>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Font pack manifest field "${key}" must be a non-empty string`);
  }
  return value.trim();
}

function asValidByteLength(record: Record<string, Object>, key: string): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) ||
    value < MINIMUM_FONT_PACK_BYTES || value > MAXIMUM_FONT_PACK_BYTES) {
    throw new Error(`Font pack manifest field "${key}" must be a safe byte count within 12..33554432`);
  }
  return value;
}

function asObjectRecord(raw: Object, label: string): Record<string, Object> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return raw as Record<string, Object>;
}

/** Validates and normalizes a versioned on-demand font pack manifest JSON payload. */
export function parseFontPackManifest(rawJson: string): FontPackManifest {
  let parsedValue: Object;
  try {
    parsedValue = JSON.parse(rawJson) as Object;
  } catch (error) {
    throw new Error(`Font pack manifest is not valid JSON: ${error}`);
  }
  const root = asObjectRecord(parsedValue, 'Font pack manifest');
  const schema = asNonEmptyString(root, 'schema');
  if (schema !== FONT_PACK_MANIFEST_SCHEMA) {
    throw new Error(`Unsupported font pack manifest schema "${schema}"`);
  }
  const packVersion = asNonEmptyString(root, 'packVersion');
  if (!isSingleSegmentIdentifier(packVersion)) {
    throw new Error(`Unsafe packVersion "${packVersion}"`);
  }
  const rawPacks = root['packs'];
  if (!Array.isArray(rawPacks) || rawPacks.length === 0) {
    throw new Error('Font pack manifest must declare at least one pack entry');
  }
  const seenIds = new Set<string>();
  const seenFamilies = new Set<string>();
  const entries: FontPackEntry[] = [];
  for (let index = 0; index < rawPacks.length; index += 1) {
    const item = asObjectRecord(rawPacks[index] as Object, `packs[${index}]`);
    const id = asNonEmptyString(item, 'id');
    const family = asNonEmptyString(item, 'family');
    const fallbackFamily = asNonEmptyString(item, 'fallbackFamily');
    const fileName = asNonEmptyString(item, 'fileName');
    const bytes = asValidByteLength(item, 'bytes');
    const sha256 = asNonEmptyString(item, 'sha256').toLowerCase();
    const url = asNonEmptyString(item, 'url');
    const licenseFile = asNonEmptyString(item, 'licenseFile');
    const licenseName = asNonEmptyString(item, 'licenseName');
    const licenseVersion = asNonEmptyString(item, 'licenseVersion');

    const slot = findFontPackSlotByFamily(family);
    if (slot === undefined) {
      throw new Error(`Unknown on-demand font family "${family}" in manifest`);
    }
    if (slot.id !== id || slot.fileName !== fileName || slot.fallbackFamily !== fallbackFamily) {
      throw new Error(`Font pack entry "${id}" does not match built-in slot contract for "${family}"`);
    }
    if (!isSingleSegmentIdentifier(id) || !isSingleSegmentFileName(fileName) || !isSingleSegmentIdentifier(licenseFile)) {
      throw new Error(`Font pack entry "${id}" contains an unsafe path segment`);
    }
    if (!isValidSha256Hex(sha256)) {
      throw new Error(`Font pack entry "${id}" has an invalid SHA-256 digest`);
    }
    if (!isHttpsDownloadUrl(url)) {
      throw new Error(`Font pack entry "${id}" requires an HTTPS download URL`);
    }
    if (seenIds.has(id) || seenFamilies.has(family)) {
      throw new Error(`Duplicate font pack entry for "${id}" / "${family}"`);
    }
    seenIds.add(id);
    seenFamilies.add(family);
    entries.push({
      id,
      family,
      fallbackFamily,
      fileName,
      bytes,
      sha256,
      url,
      licenseFile,
      licenseName,
      licenseVersion,
    });
  }
  return {
    schema,
    packVersion,
    packs: entries,
  };
}
