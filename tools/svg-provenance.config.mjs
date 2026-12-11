import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const SVG_PROVENANCE_SCHEMA_VERSION = 1;
export const SVG_FIGMA_FILE_KEY = 'klhs2jMM4MncaJFqZMfqEK';
export const SVG_FIGMA_ICON_PAGE_NODE_ID = '259:4';
export const SVG_TABLER_VERSION = '3.44.0';
export const SVG_TABLER_LICENSE = 'MIT';
export const SVG_PROVENANCE_CONFIG_SHA256 = createHash('sha256')
  .update(readFileSync(new URL(import.meta.url), 'utf8'))
  .digest('hex');

function icon(file, component, color, semanticRole, options = {}) {
  return {
    file,
    semanticRole,
    originType: 'figma-component-derived',
    component: `Icon/${component}`,
    sourceFile: `Icon__${component.replaceAll('/', '__')}.svg`,
    color,
    rotation: options.rotation ?? 0,
    fillNone: options.fillNone ?? false,
    fillInterior: options.fillInterior ?? false,
  };
}

function paper(file, sourceNodeId, semanticRole, width, height, gradientTransform, stops) {
  return {
    file,
    semanticRole,
    originType: 'figma-css-primitive',
    sourceNodeId,
    width,
    height,
    gradientTransform,
    stops,
  };
}

export function svgThemeVariantRecipe(baseFile) {
  return {
    file: `${baseFile}_theme_night`,
    baseFile,
    semanticRole: `${baseFile} night app palette`,
    originType: 'theme-palette-derived',
  };
}

export const READER_MORE_THREE_DOTS_SOURCE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">\n' +
  '  <circle cx="5.8" cy="12" r="2.2" fill="#000000"/>\n' +
  '  <circle cx="12" cy="12" r="2.2" fill="#000000"/>\n' +
  '  <circle cx="18.2" cy="12" r="2.2" fill="#000000"/>\n' +
  '</svg>\n';

export const READER_MORE_THREE_DOTS_SHA256 =
  createHash('sha256').update(READER_MORE_THREE_DOTS_SOURCE).digest('hex');

const icons = [
  icon('bookshelf_compass_active', 'Discover', '#FFFAF4', 'bookshelf discover active navigation'),
  icon('bookshelf_compass_outline', 'Discover', '#756F69', 'bookshelf discover inactive navigation'),
  icon('bookshelf_library_active', 'Bookshelf', '#FFFAF4', 'bookshelf library active navigation'),
  icon('bookshelf_library_outline', 'Bookshelf', '#756F69', 'bookshelf library inactive navigation'),
  icon('bookshelf_settings_active', 'Settings', '#FFFAF4', 'bookshelf settings active navigation'),
  icon('bookshelf_settings_outline', 'Settings', '#756F69', 'bookshelf settings inactive navigation'),
];

const paperPrimitives = [
  paper('reading_paper_phone_highlight', '1023:18356', 'phone paper highlight', 388.89, 842.88,
    'matrix(0 -71.799 -71.799 0 194.44 151.72)', [
      ['rgba(255,255,255,0.7)', 0],
      ['rgba(191,191,191,0.525)', 0.105],
      ['rgba(128,128,128,0.35)', 0.21],
      ['rgba(64,64,64,0.175)', 0.315],
      ['rgba(0,0,0,0)', 0.42],
    ]),
  paper('reading_paper_phone_shade', '1023:18356', 'phone paper shade', 388.89, 842.88,
    'matrix(0 -59.601 -27.499 0 194.44 421.44)', [
      ['rgba(0,0,0,0)', 0.56],
      ['rgba(89,70,50,0.1)', 1],
    ]),
  paper('reading_paper_tablet_highlight', '1023:18372', 'tablet paper highlight', 758.89, 958.89,
    'matrix(0 -81.681 -140.11 0 379.44 172.6)', [
      ['rgba(255,255,255,0.7)', 0],
      ['rgba(191,191,191,0.525)', 0.105],
      ['rgba(128,128,128,0.35)', 0.21],
      ['rgba(64,64,64,0.175)', 0.315],
      ['rgba(0,0,0,0)', 0.42],
    ]),
  paper('reading_paper_tablet_shade', '1023:18372', 'tablet paper shade', 758.89, 958.89,
    'matrix(0 -67.804 -53.662 0 379.44 479.44)', [
      ['rgba(0,0,0,0)', 0.56],
      ['rgba(89,70,50,0.1)', 1],
    ]),
];

const themeVariants = JSON.parse(
  readFileSync(new URL('./theme-svg-variants.json', import.meta.url), 'utf8'),
).map(svgThemeVariantRecipe);

const explicitPaletteVariants = [{
  file: 'bookshelf_compass_active_theme_night',
  baseFile: 'bookshelf_compass_active',
  scheme: 'night',
  paletteRole: 'TOK_ON_PRIMARY',
  semanticRole: 'main tab compass selected night foreground',
  originType: 'theme-palette-derived',
}];

const readerAuthoredSvgs = [{
  file: 'reader_more_three_dots',
  semanticRole: 'classic main UI more action; 24vp three-dot SVG fallback',
  originType: 'reader-authored-svg',
  license: 'Reader project design',
  sourceFile: 'tools/svg-provenance.config.mjs',
  sourceSha256: SVG_PROVENANCE_CONFIG_SHA256,
  transform: {
    pathMutation: 'none',
    viewBox: '0 0 24 24',
    authoredShapes: 'three-circles',
    authoredSourceSha256: READER_MORE_THREE_DOTS_SHA256,
  },
}];

export const svgAssetRecipes = [
  ...icons,
  ...paperPrimitives,
  ...themeVariants,
  ...explicitPaletteVariants,
  ...readerAuthoredSvgs,
].sort((left, right) => left.file.localeCompare(right.file));
