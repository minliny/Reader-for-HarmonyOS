import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READER_UI_SYMBOL_KINDS,
  readerMorePresentation,
  readerMoreSymbolName,
  readerUiSymbolName,
} from '../../entry/src/main/ets/ui/foundation/ReaderUiSymbolCatalog.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ETS_ROOT = path.join(ROOT, 'entry/src/main/ets');
const MAIN_ROOT = path.join(ROOT, 'entry/src/main');
const MEDIA_ROOT = path.join(MAIN_ROOT, 'resources/base/media');
const TAB_KEYS = ['bookshelf', 'discover', 'settings'] as const;
const TAB_SCHEMES = ['day', 'night'] as const;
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

function collectFiles(root: string, extensions: readonly string[]): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) files.push(...collectFiles(full, extensions));
    else if (extensions.some((extension: string): boolean => entry.name.endsWith(extension))) files.push(full);
  }
  return files;
}

function resourceStem(file: string): string {
  return path.basename(file, path.extname(file));
}

function supportedTabResourceStems(): Set<string> {
  const stems = new Set<string>();
  for (const key of TAB_KEYS) {
    for (const scheme of TAB_SCHEMES) {
      for (const active of [false, true]) {
        stems.add(classicTabResource(key, active, scheme));
        stems.add(nativeTabResource(key, active, scheme));
      }
    }
  }
  return stems;
}

test('every semantic icon kind maps to the resource declared by its catalog', () => {
  const resources = fs.readFileSync(path.join(ETS_ROOT, 'ui/foundation/ReaderActionIconResources.ets'), 'utf8');
  const resourceMappings = new Map<string, string>();
  for (const match of resources.matchAll(/case '([A-Za-z0-9_]+)': return \$r\('sys\.symbol\.([A-Za-z0-9_]+)'\)/g)) {
    resourceMappings.set(match[1], match[2]);
  }
  assert.equal(resourceMappings.size, READER_UI_SYMBOL_KINDS.length,
    'ReaderActionIconResources must map every closed semantic kind exactly once');
  for (const kind of READER_UI_SYMBOL_KINDS) {
    assert.equal(resourceMappings.get(kind), readerUiSymbolName(kind), `${kind} resource mapping drifted from its host-testable catalog`);
  }
});

test('the more action splits between Huawei four dots and the documented classic three-dot SVG', () => {
  assert.equal(readerMoreSymbolName(true), 'dot_grid_2x2');
  assert.equal(readerMoreSymbolName(false), 'more');
  assert.equal(readerMorePresentation(true), 'system');
  assert.equal(readerMorePresentation(false), 'classicMore');

  const iconSource = fs.readFileSync(path.join(ETS_ROOT, 'ui/foundation/ReaderSymbolIcon.ets'), 'utf8');
  assert.match(iconSource, /@Prop presentation: ReaderSymbolPresentation = 'system';/);
  assert.match(iconSource, /Image\(\$r\('app\.media\.reader_more_three_dots'\)\)/);
  assert.match(iconSource, /\.supportSvg2\(true\)/);
  assert.match(iconSource, /\.antialiased\(true\)/);
  assert.match(iconSource, /\.interpolation\(ImageInterpolation\.High\)/);
  assert.match(iconSource, /createBlendModeColorFilter\(/);
  assert.match(iconSource, /ColorMetrics\.resourceColor\(color\)/);
  assert.match(iconSource, /\.fontSize\(`\$\{this\.iconSize\}vp`\)/);
  assert.match(iconSource, /\.minFontScale\(1\)\s*\.maxFontScale\(1\)/);

  const svg = fs.readFileSync(path.join(MEDIA_ROOT, 'reader_more_three_dots.svg'), 'utf8');
  assert.match(svg, /width="24" height="24" viewBox="0 0 24 24"/);
  const circles = [...svg.matchAll(/<circle\s+cx="([0-9.]+)"\s+cy="([0-9.]+)"\s+r="([0-9.]+)"/g)];
  assert.equal(circles.length, 3, 'the fallback must be a plain three-dot glyph');
  const centerY = circles[0]?.[2];
  assert.ok(centerY !== undefined);
  for (const circle of circles) assert.equal(circle[2], centerY, 'all three dots must share one baseline');
  const xs = circles.map((circle: RegExpMatchArray): number => Number(circle[1]));
  assert.ok(xs[0] < xs[1] && xs[1] < xs[2], 'three dots must run left to right');

  const moreCallers = collectFiles(ETS_ROOT, ['.ets']).filter((file: string): boolean =>
    !file.endsWith('ui/foundation/ReaderActionIconResources.ets') &&
      fs.readFileSync(file, 'utf8').includes('readerMoreSymbol('));
  assert.ok(moreCallers.length >= 11, `expected all more actions to use the split, found ${moreCallers.length}`);
  for (const file of moreCallers) {
    const source = fs.readFileSync(file, 'utf8');
    const calls = source.split('readerMoreSymbol(').slice(1);
    assert.ok(calls.length > 0, 'each more caller must render the more action through the split');
    for (let i = 0; i < calls.length; i++) {
      assert.match(calls[i].slice(0, 500), /presentation:[^\n]*readerMorePresentation\(/,
        `${path.relative(ROOT, file)}: more call must pair the resource with the closed presentation variant`);
    }
  }
  for (const rel of ['ui/controls/ReaderIconButton.ets', 'ui/controls/ReaderFloatingGlassButton.ets']) {
    const source = fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');
    assert.match(source, /@Prop presentation: ReaderSymbolPresentation = 'system';/);
    assert.match(source, /presentation: this\.presentation/);
  }
});

test('text-only more labels and glyph buttons cannot bypass the symbol renderer', () => {
  const sourceFiles = collectFiles(ETS_ROOT, ['.ets']);
  for (const file of sourceFiles) {
    const source = fs.readFileSync(file, 'utf8');
    if (/(?:Text|Button)\(\s*['"]更多[^'"]*['"]/.test(source)) {
      assert.match(source, /readerMoreSymbol\(/,
        `${path.relative(ROOT, file)}: a textual more action must include the shared more symbol split`);
    }
    assert.doesNotMatch(source,
      /(?:Text|Button)\(\s*['"](?:\+|−|-|A|✓|!)['"]\s*\)|label:\s*['"](?:\+|−|-|A|✓|!)['"]/,
      `${path.relative(ROOT, file)}: icon-only glyphs must use ReaderSymbolIcon`);
  }
});

test('no production SymbolGlyph bypasses the shared ReaderSymbolIcon renderer', () => {
  const direct: string[] = [];
  for (const file of collectFiles(ETS_ROOT, ['.ets', '.ts'])) {
    if (file.endsWith('ui/foundation/ReaderSymbolIcon.ets')) continue;
    if (/\bSymbolGlyph\s*\(/.test(fs.readFileSync(file, 'utf8'))) direct.push(file);
  }
  assert.deepEqual(direct, [], `Direct SymbolGlyph nodes bypass ReaderSymbolIcon: ${direct.join(', ')}`);
});

test('select and choice chevrons keep a square 12-unit symbol box', () => {
  const select = fs.readFileSync(path.join(ETS_ROOT, 'ui/controls/ReaderSelect.ets'), 'utf8');
  assert.match(select, /const CHEVRON_SIZE = 12;/);
  assert.doesNotMatch(select, /CHEVRON_(?:W|H)\b/);
  assert.match(select, /iconSize: CHEVRON_SIZE,/);
  assert.match(select, /\.width\(CHEVRON_SIZE\)\.height\(CHEVRON_SIZE\)\.flexShrink\(0\)/);

  const choice = fs.readFileSync(path.join(ETS_ROOT, 'ui/controls/ReaderChoiceRow.ets'), 'utf8');
  assert.match(choice, /iconSize: number;/);
  assert.doesNotMatch(choice, /iconWidth|iconHeight/);
  assert.match(choice, /CHOICE_DEFAULT_SELECTED\.iconSize = 12;/);
  assert.equal((choice.match(/iconSize: this\.spec\(\)\.iconSize/g) ?? []).length, 2);
  assert.equal((choice.match(/\.width\(this\.spec\(\)\.iconSize\)\.height\(this\.spec\(\)\.iconSize\)/g) ?? []).length,
    2);
});

test('all shipped media references exist and no icon asset is orphaned', () => {
  const supportedTabStems = supportedTabResourceStems();
  const dynamicTabReferences = [
    'app/navigation/MainTabBar.ets',
    'app/navigation/ReaderBottomNavigation.ets',
    'app/navigation/ReaderSystemNavigationBar.ets',
  ];
  for (const rel of dynamicTabReferences) {
    const source = fs.readFileSync(path.join(ETS_ROOT, rel), 'utf8');
    assert.match(source, /\$r\(`app\.media\.\$\{(?:readerCustomTabIconResource|readerNativeMainTabIconResource)\(/,
      `${rel} must keep its tab icon resource name in the reviewed helper`);
  }

  const referencedStems = new Set<string>(supportedTabStems);
  for (const file of collectFiles(MAIN_ROOT, ['.ets', '.ts', '.json', '.json5'])) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/app\.media\.([A-Za-z0-9_]+)/g)) referencedStems.add(match[1]);
    for (const match of source.matchAll(/\$media:([A-Za-z0-9_]+)/g)) referencedStems.add(match[1]);
  }

  const mediaFiles = fs.readdirSync(MEDIA_ROOT, { withFileTypes: true })
    .filter((entry: fs.Dirent): boolean => entry.isFile())
    .map((entry: fs.Dirent): string => entry.name)
    .sort();
  const mediaStems = new Set(mediaFiles.map(resourceStem));
  const missingResources = [...referencedStems].filter((stem: string): boolean => !mediaStems.has(stem)).sort();
  assert.deepEqual(missingResources, [], `Missing media resources: ${missingResources.join(', ')}`);

  const orphaned = mediaFiles.filter((name: string): boolean => !referencedStems.has(resourceStem(name)));
  assert.deepEqual(orphaned, [], `Zero-reference media assets must be removed: ${orphaned.join(', ')}`);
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
