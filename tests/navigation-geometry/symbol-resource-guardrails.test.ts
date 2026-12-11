import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  readerCustomTabIconResource,
  readerMainTabIconResource,
  readerNativeMainTabIconResource,
} from '../../entry/src/main/ets/app/navigation/ReaderMainTabs.ts';
import {
  READER_UI_SYMBOL_KINDS,
  readerMorePresentation,
  readerMoreSymbolKind,
  readerUiSymbolName,
} from '../../entry/src/main/ets/ui/foundation/ReaderUiSymbolCatalog.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const MEDIA_ROOT = path.join(ROOT, 'entry/src/main/resources/base/media');
const TAB_KEYS = ['bookshelf', 'discover', 'settings'] as const;
const TAB_SCHEMES = ['day', 'night'] as const;
const CLASSIC_MORE_FILE = 'reader_more_three_dots.svg';
const NON_ICON_MEDIA_FILES = [
  'reading_paper_phone_highlight.svg',
  'reading_paper_phone_shade.svg',
  'reading_paper_tablet_highlight.svg',
  'reading_paper_tablet_shade.svg',
  'reading_paper_texture.png',
  'start_icon.png',
];
const CLASSIC_TAB_ROOTS: Readonly<Record<string, string>> = {
  bookshelf: 'library',
  discover: 'compass',
  settings: 'settings',
};

function classicTabResource(key: string, active: boolean, scheme: string): string {
  return `bookshelf_${CLASSIC_TAB_ROOTS[key]}_${active ? 'active' : 'outline'}${scheme === 'night' ? '_theme_night' : ''}`;
}

function nativeTabResource(key: string, active: boolean, scheme: string): string {
  return `bookshelf_${CLASSIC_TAB_ROOTS[key]}_native_${active ? 'active' : 'outline'}${scheme === 'night' ? '_theme_night' : ''}`;
}

function resourceStem(file: string): string {
  return path.basename(file, path.extname(file));
}

test('every catalog kind is unique and has a system symbol name', () => {
  assert.equal(new Set(READER_UI_SYMBOL_KINDS).size, READER_UI_SYMBOL_KINDS.length);
  for (const kind of READER_UI_SYMBOL_KINDS) {
    assert.match(readerUiSymbolName(kind), /^[a-z][a-z0-9_]*$/, kind);
  }
});

test('the more action splits between Huawei four dots and the documented classic three-dot SVG', () => {
  assert.equal(readerMoreSymbolKind(true), 'moreNative');
  assert.equal(readerMoreSymbolKind(false), 'more');
  assert.equal(readerUiSymbolName(readerMoreSymbolKind(true)), 'dot_grid_2x2');
  assert.equal(readerUiSymbolName(readerMoreSymbolKind(false)), 'more');
  assert.equal(readerMorePresentation(true), 'system');
  assert.equal(readerMorePresentation(false), 'classicMore');

  const svg = fs.readFileSync(path.join(MEDIA_ROOT, CLASSIC_MORE_FILE), 'utf8');
  assert.match(svg, /width="24" height="24" viewBox="0 0 24 24"/);
  const circles = [...svg.matchAll(/<circle\s+cx="([0-9.]+)"\s+cy="([0-9.]+)"\s+r="([0-9.]+)"/g)];
  assert.equal(circles.length, 3, 'the fallback must be a plain three-dot glyph');
  const centerY = circles[0]?.[2];
  assert.ok(centerY !== undefined);
  for (const circle of circles) assert.equal(circle[2], centerY, 'all three dots must share one baseline');
  const xs = circles.map((circle: RegExpMatchArray): number => Number(circle[1]));
  assert.ok(xs[0] < xs[1] && xs[1] < xs[2], 'three dots must run left to right');
});

test('tab resource policy selects protected assets and the packaged inventory stays closed', () => {
  const expected = [...NON_ICON_MEDIA_FILES, CLASSIC_MORE_FILE];
  for (const key of TAB_KEYS) {
    for (const scheme of TAB_SCHEMES) {
      for (const active of [false, true]) {
        const classic = classicTabResource(key, active, scheme);
        const native = nativeTabResource(key, active, scheme);
        assert.equal(readerMainTabIconResource(key, active, scheme), classic);
        assert.equal(readerNativeMainTabIconResource(key, active, scheme), native);
        assert.equal(readerCustomTabIconResource(key, active, scheme, false), classic);
        assert.equal(readerCustomTabIconResource(key, active, scheme, true), native);
        expected.push(classic + '.svg', native + '.png');
      }
    }
  }

  const mediaEntries = fs.readdirSync(MEDIA_ROOT, { withFileTypes: true });
  assert.ok(mediaEntries.every(entry => entry.isFile()), 'packaged media entries must be regular files');
  assert.deepEqual(mediaEntries.map(entry => entry.name).sort(), expected.sort());
});

test('bottom navigation assets remain present at their committed dimensions', () => {
  const svgNames = TAB_KEYS.flatMap((key: string): string[] => [
    classicTabResource(key, false, 'day') + '.svg',
    classicTabResource(key, true, 'day') + '.svg',
    classicTabResource(key, false, 'night') + '.svg',
    classicTabResource(key, true, 'night') + '.svg',
  ]);
  const pngNames = TAB_KEYS.flatMap((key: string): string[] => [
    nativeTabResource(key, false, 'day') + '.png',
    nativeTabResource(key, true, 'day') + '.png',
    nativeTabResource(key, false, 'night') + '.png',
    nativeTabResource(key, true, 'night') + '.png',
  ]);
  const pngSha256: Readonly<Record<string, string>> = {
    bookshelf_library_native_outline: '2e6dd5c2b5c4d6fdc1ae267b2571d0e43450ca7b08e8661499a48b2a2878a114',
    bookshelf_library_native_active: '43b08387cc865e085371537592353dfc0e42eae914d0b911265a37f2c9e914c5',
    bookshelf_library_native_outline_theme_night: '69c9d096a996fa8c4dbf03e4c3575de2edc9f0fb94cba8ea7365f4087d56f69a',
    bookshelf_library_native_active_theme_night: 'c16c9559eca56d9acf1518f15e9b49ecc3862682926a9a025abea0d39248f513',
    bookshelf_compass_native_outline: 'da428eae8dd6c491387bfaa080a74c3d2e38308861c7a5f05582d4e869c00b9e',
    bookshelf_compass_native_active: '83e95e94b15872565473c063a45333305e4d33b57c67437b872783fa2ce386c9',
    bookshelf_compass_native_outline_theme_night: 'e5bca646a21aff83ef03d6f2669b40fc6b971c287530eb122ac83617d4369623',
    bookshelf_compass_native_active_theme_night: '14073fff10836a83916899d5439b44e36bdf33573db2ca78d9aa296a95e49b54',
    bookshelf_settings_native_outline: '450117ce9bd639bb572d1e3f1cc00909f9e7635f9a1146d22e12180f6eb6ae58',
    bookshelf_settings_native_active: '7ef328321557c7f7292582bd87cf7e72d3201e38d27335eaa0f3f2f03b22e54b',
    bookshelf_settings_native_outline_theme_night: '627b2e1ffc588d5f57852b2fb351e4c941defc4baeb58033bfaa6b76bba58b8b',
    bookshelf_settings_native_active_theme_night: 'c63bfa275c26bc2ad585e0ce981828deef0e3fc78ca64ada1112f2d6ca81085c',
  };
  for (const name of svgNames) {
    const source = fs.readFileSync(path.join(MEDIA_ROOT, name), 'utf8');
    assert.match(source, /<svg[^>]*width="48"[^>]*height="48"[^>]*viewBox="0 0 48 48"/, `${name} must remain the 48vp classic tab asset`);
  }
  for (const name of pngNames) {
    const bytes = fs.readFileSync(path.join(MEDIA_ROOT, name));
    assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG', `${name} must remain a PNG`);
    assert.equal(bytes.readUInt32BE(16), 144, `${name} width must remain 144px`);
    assert.equal(bytes.readUInt32BE(20), 144, `${name} height must remain 144px`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pngSha256[resourceStem(name)],
      `${name} must remain byte-identical to the protected bottom-navigation asset`);
  }
});

test('theme provenance hashes the packaged base asset bytes', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/ui-design/SVG_PROVENANCE.json'), 'utf8'));
  const entries = new Map<string, { file: string; originType: string; baseAsset?: string; baseSha256?: string }>(
    manifest.entries.map((entry: { file: string; originType: string; baseAsset?: string; baseSha256?: string }) =>
      [entry.file, entry]));
  const themed = [...entries.values()].filter((entry): boolean => entry.originType === 'theme-palette-derived');
  assert.ok(themed.length > 0, 'expected packaged theme variants');
  for (const entry of themed) {
    assert.ok(entry.baseAsset, `${entry.file} must name its packaged base`);
    const bytes = fs.readFileSync(path.join(MEDIA_ROOT, entry.baseAsset));
    assert.equal(entry.baseSha256, createHash('sha256').update(bytes).digest('hex'),
      `${entry.file} must hash the exact packaged bytes of ${entry.baseAsset}`);
  }
});
