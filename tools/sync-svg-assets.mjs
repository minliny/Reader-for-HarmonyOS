import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  READER_MORE_THREE_DOTS_SHA256,
  READER_MORE_THREE_DOTS_SOURCE,
  SVG_FIGMA_FILE_KEY,
  SVG_FIGMA_ICON_PAGE_NODE_ID,
  SVG_PROVENANCE_CONFIG_SHA256,
  SVG_PROVENANCE_SCHEMA_VERSION,
  SVG_TABLER_LICENSE,
  SVG_TABLER_VERSION,
  svgAssetRecipes,
  svgThemeVariantRecipe,
} from './svg-provenance.config.mjs';

import { readerAppColor } from '../entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts';
import { resolveReaderUiRoot } from '../scripts/lib/workspace-repositories.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MEDIA_DIR = path.join(ROOT, 'entry/src/main/resources/base/media');
const ICON_SOURCE_DIR = path.join(ROOT, 'docs/ui-design/svg-provenance/figma-icons');
const MANIFEST_PATH = path.join(ROOT, 'docs/ui-design/SVG_PROVENANCE.json');
const THEME_VARIANTS_PATH = path.join(ROOT, 'tools/theme-svg-variants.json');
const MAIN_SOURCE_DIR = path.join(ROOT, 'entry/src/main');
const BANNED_PROVENANCE = /reference-only|readerseed|unknown|manual|approximation/i;
const SVG_COLOR = /#[0-9a-f]{6}\b/gi;
const readerThemeColorRoles = new Map(svgAssetRecipes
  .filter(recipe => recipe.themeColorRole !== undefined)
  .map(recipe => [recipe.file, recipe.themeColorRole]));

function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

function figmaNodeIdFromExport(svg, file) {
  const match = svg.match(/clip0_([0-9]+)_([0-9]+)/);
  assert.ok(match, `${file}: official Figma export has no embedded component node id`);
  return `${match[1]}:${match[2]}`;
}

function renderIcon(recipe, source) {
  assert.match(source, /#1F1B17/i, `${recipe.sourceFile}: expected canonical Figma icon ink`);
  let result = source.replaceAll('#1F1B17', recipe.color).replaceAll('#1f1b17', recipe.color);
  if (recipe.rotation !== 0) {
    result = result.replace(/<g([^>]*)>/, `<g transform="rotate(${recipe.rotation} 24 24)"$1>`);
  }
  if (recipe.fillInterior) {
    assert.ok(!/<path[^>]*\bfill=/.test(result), `${recipe.sourceFile}: paths already carry a fill attribute`);
    result = result.replace(/<path\b/g, `<path fill="${recipe.color}"`);
  }
  if (recipe.fillNone) {
    assert.ok(!/<path[^>]*\bfill=/.test(result), `${recipe.sourceFile}: paths already carry a fill attribute`);
    result = result.replace(/<path\b/g, '<path fill="none"');
  }
  return `${result.trim()}\n`;
}

function renderPaperPrimitive(recipe) {
  const stops = recipe.stops
    .map(([color, offset]) => `<stop stop-color="${color}" offset="${offset}"/>`)
    .join('');
  return `<svg viewBox="0 0 ${recipe.width} ${recipe.height}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="none"><rect x="0" y="0" height="100%" width="100%" fill="url(#grad)" opacity="1"/><defs><radialGradient id="grad" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="10" gradientTransform="${recipe.gradientTransform}">${stops}</radialGradient></defs></svg>\n`;
}

const SVG_BUILD_COLORS_PATH = path.resolve(resolveReaderUiRoot({ repoRoot: ROOT }), 'theme/svg-build-colors.json');
const SVG_BUILD_ICON_ROLES = JSON.parse(readFileSync(SVG_BUILD_COLORS_PATH, 'utf8')).iconRoles ?? {};

function svgArgb(c) {
  const bytes = [Math.round(c.a * 255), c.r, c.g, c.b];
  return '#' + bytes.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function svgBuildColor(role, scheme) {
  const iconEntry = SVG_BUILD_ICON_ROLES[role];
  if (iconEntry?.[scheme] !== undefined) return svgArgb(iconEntry[scheme]);
  return readerAppColor(role, scheme);
}

export function svgThemeColorRole(file, color) {
  return readerThemeColorRoles.get(file) ?? `app.icon.${file}.${color.slice(1).toUpperCase()}`;
}

function themePaint(role, scheme) {
  const target = svgBuildColor(role, scheme);
  if (target === undefined) return undefined;
  assert.match(target, /^#FF[0-9A-F]{6}$/i, `${role}: SVG adapter preserves original opacity`);
  return `#${target.slice(3)}`;
}

function paintThemeDay(file, source) {
  const roles = new Set();
  const content = source.replace(SVG_COLOR, color => {
    const role = svgThemeColorRole(file, color);
    const target = themePaint(role, 'day');
    if (target === undefined || target.toUpperCase() === color.toUpperCase()) return color;
    roles.add(role);
    return target;
  });
  return { content, roles: [...roles] };
}

const ARKUI_CLIP_PATH_STRIP_FILES = new Set([
  'bookshelf_compass_outline', 'bookshelf_compass_outline_theme_night',
  'bookshelf_library_outline', 'bookshelf_library_outline_theme_night',
  'bookshelf_settings_outline', 'bookshelf_settings_outline_theme_night',
]);

function stripArkUiClipPath(recipe, result) {
  if (!ARKUI_CLIP_PATH_STRIP_FILES.has(recipe.file)) return result;
  const clipIds = [...result.content.matchAll(/clip-path="url\(#([^)]*)\)"/g)].map(match => match[1]);
  let content = result.content.replace(/\sclip-path="url\(#[^)]+\)"/g, '');
  for (const id of clipIds) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    content = content.replace(new RegExp(`<clipPath id="${escaped}">[\\s\\S]*?<\\/clipPath>\\s*`, 'g'), '');
  }
  content = content.replace(/<defs>\s*<\/defs>\s*/g, '');
  return {
    ...result,
    content,
    manifest: {
      ...result.manifest,
      transform: { ...result.manifest.transform, clipPathRemoval: 'arkui-flat-icon-viewport-clip' },
    },
  };
}

async function renderDayRecipe(recipe, result) {
  const { content, roles } = paintThemeDay(recipe.file, result.content);
  if (roles.length === 0) return stripArkUiClipPath(recipe, result);
  const themeSource = await readFile(path.join(ROOT, 'entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts'), 'utf8');
  return stripArkUiClipPath(recipe, {
    content,
    manifest: {
      ...result.manifest,
      themeRegistrySha256: sha256(themeSource),
      transform: { ...result.manifest.transform, palette: 'day', colorRoles: roles },
    },
  });
}

export async function renderRecipe(recipe) {
  const result = await renderSvgSource(recipe);
  if (recipe.originType === 'theme-palette-derived') return stripArkUiClipPath(recipe, result);
  return renderDayRecipe(recipe, result);
}

export async function renderSvgSource(recipe) {
  if (recipe.originType === 'reader-authored-svg') {
    assert.equal(recipe.file, 'reader_more_three_dots', 'only the documented classic more fallback is Reader-authored');
    assert.equal(recipe.sourceSha256, SVG_PROVENANCE_CONFIG_SHA256, 'Reader-authored fallback config source changed');
    assert.equal(recipe.transform.authoredSourceSha256, READER_MORE_THREE_DOTS_SHA256,
      'Reader-authored fallback vector source changed');
    return {
      content: READER_MORE_THREE_DOTS_SOURCE,
      manifest: {
        file: `${recipe.file}.svg`,
        semanticRole: recipe.semanticRole,
        originType: recipe.originType,
        license: recipe.license,
        sourceFile: recipe.sourceFile,
        sourceSha256: recipe.sourceSha256,
        transform: recipe.transform,
      },
    };
  }
  if (recipe.originType === 'theme-palette-derived') {
    const base = svgAssetRecipes.find(value => value.file === recipe.baseFile);
    assert.ok(base && base.originType !== 'theme-palette-derived',
      'night variant requires an original trusted design asset');
    if (recipe.paletteRole) {
      assert.ok(['bookshelf_compass_active_theme_night'].includes(recipe.file),
        'explicit palette role is limited to the retained active compass tab');
    }
    const source = await renderSvgSource(base);
    const daytime = await renderDayRecipe(base, source);
    const original = recipe.paletteRole ? daytime : source;
    const roles = [];
    const scheme = recipe.scheme ?? 'night';
    const content = original.content.replace(SVG_COLOR, color => {
      const role = recipe.paletteRole ?? svgThemeColorRole(recipe.baseFile, color);
      const target = themePaint(role, scheme);
      assert.ok(target, `${role}: registry color missing`);
      roles.push(role);
      return target;
    });
    const themeSource = await readFile(path.join(ROOT, 'entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts'), 'utf8');
    return {
      content,
      manifest: {
        ...original.manifest,
        file: `${recipe.file}.svg`,
        semanticRole: recipe.semanticRole,
        originType: recipe.originType,
        baseAsset: `${recipe.baseFile}.svg`,
        baseSha256: sha256(daytime.content),
        themeRegistrySha256: sha256(themeSource),
        transform: {
          pathMutation: 'none',
          palette: scheme,
          colorRoles: [...new Set(roles)],
        },
      },
    };
  }
  if (recipe.originType === 'figma-component-derived') {
    const sourcePath = path.join(ICON_SOURCE_DIR, recipe.sourceFile);
    const source = await readFile(sourcePath, 'utf8');
    const figmaNodeId = figmaNodeIdFromExport(source, recipe.sourceFile);
    return {
      content: renderIcon(recipe, source),
      manifest: {
        file: `${recipe.file}.svg`,
        semanticRole: recipe.semanticRole,
        originType: recipe.originType,
        figmaFileKey: SVG_FIGMA_FILE_KEY,
        figmaPageNodeId: SVG_FIGMA_ICON_PAGE_NODE_ID,
        figmaNodeId,
        componentName: recipe.component,
        upstreamName: recipe.component.replace(/^Icon\//, ''),
        upstreamVersion: SVG_TABLER_VERSION,
        license: SVG_TABLER_LICENSE,
        sourceFile: path.relative(ROOT, sourcePath),
        sourceSha256: sha256(source),
        transform: {
          pathMutation: recipe.fillInterior
            ? 'fill-interior-for-explicit-state'
            : recipe.fillNone ? 'fill-none-on-stroke-paths' : 'none',
          recolor: recipe.color,
          rotationDegrees: recipe.rotation,
        },
      },
    };
  }
  assert.equal(recipe.originType, 'figma-css-primitive', `${recipe.file}: unsupported provenance type`);
  return {
    content: renderPaperPrimitive(recipe),
    manifest: {
      file: `${recipe.file}.svg`,
      semanticRole: recipe.semanticRole,
      originType: recipe.originType,
      figmaFileKey: SVG_FIGMA_FILE_KEY,
      figmaNodeId: recipe.sourceNodeId,
      license: 'Reader project design',
      sourceFile: 'Figma get_design_context inline SVG background layer',
      sourceSha256: null,
      transform: {
        pathMutation: 'not-applicable',
        width: recipe.width,
        height: recipe.height,
        gradientTransform: recipe.gradientTransform,
        stops: recipe.stops,
      },
    },
  };
}

async function collectFiles(directory, suffix) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await collectFiles(absolute, suffix));
    } else if (entry.name.endsWith(suffix)) {
      files.push(absolute);
    }
  }
  return files;
}

async function assertSourceCatalogue() {
  const sources = (await readdir(ICON_SOURCE_DIR)).filter(file => file.endsWith('.svg')).sort();
  assert.equal(sources.length, 139, 'official Figma icon catalogue must contain all 139 components');
  const nodeIds = new Set();
  for (const file of sources) {
    const source = await readFile(path.join(ICON_SOURCE_DIR, file), 'utf8');
    assert.doesNotMatch(source, BANNED_PROVENANCE, `${file}: banned provenance marker`);
    const nodeId = figmaNodeIdFromExport(source, file);
    assert.ok(!nodeIds.has(nodeId), `${file}: duplicate official Figma component node ${nodeId}`);
    nodeIds.add(nodeId);
  }
}

async function assertProductionReferences(expectedNames) {
  const sourceFiles = await collectFiles(MAIN_SOURCE_DIR, '.ets');
  sourceFiles.push(...await collectFiles(MAIN_SOURCE_DIR, '.ts'));
  let source = '';
  for (const file of sourceFiles) {
    source += `\n${await readFile(file, 'utf8')}`;
  }
  const allowedNames = new Set();
  for (const name of expectedNames) {
    const quotedSingle = `'${name}'`;
    const quotedDouble = `"${name}"`;
    const resource = `app.media.${name}`;
    if (source.includes(quotedSingle) || source.includes(quotedDouble) || source.includes(resource)) {
      allowedNames.add(name);
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const recipe of svgAssetRecipes) {
      if (recipe.baseFile && allowedNames.has(recipe.file) && !allowedNames.has(recipe.baseFile)) {
        allowedNames.add(recipe.baseFile);
        changed = true;
      }
      if (recipe.baseFile && allowedNames.has(recipe.baseFile) && !allowedNames.has(recipe.file)) {
        allowedNames.add(recipe.file);
        changed = true;
      }
      if (recipe.file.endsWith('_theme_night')) {
        const baseName = recipe.file.replace(/_theme_night$/, '');
        if (allowedNames.has(baseName) && !allowedNames.has(recipe.file)) {
          allowedNames.add(recipe.file);
          changed = true;
        }
      }
    }
  }
  for (const name of expectedNames) {
    assert.ok(allowedNames.has(name), `${name}.svg: production resource has no ArkTS reference`);
  }
}

/** Read-only exact asset proof for an explicit recipe subset. */
export async function verifySvgAssets({ files } = {}) {
  assert.ok(Array.isArray(files) && files.length > 0 && new Set(files).size === files.length,
    'explicit unique SVG recipe IDs required');
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  for (const file of files) {
    const recipes = svgAssetRecipes.filter(value => value.file === file);
    assert.equal(recipes.length, 1, `${file}: exact current recipe`);
    const { content, manifest: entry } = await renderRecipe(recipes[0]);
    entry.sha256 = sha256(content);
    assert.equal(await readFile(path.join(MEDIA_DIR, file + '.svg'), 'utf8'), content,
      `${file}: packaged bytes match pinned source adapter`);
    const rows = manifest.entries.filter(value => value.file === file + '.svg');
    assert.equal(rows.length, 1, `${file}: exact provenance row`);
    assert.deepEqual(rows[0], entry, `${file}: current source/license/transform provenance`);
  }
  return { count: files.length };
}

export async function verifySvgCatalogue() {
  const names = svgAssetRecipes.map(value => value.file + '.svg');
  assert.equal(new Set(names).size, names.length, 'unique registry IDs');
  assert.doesNotMatch(JSON.stringify(svgAssetRecipes), BANNED_PROVENANCE,
    'SVG provenance recipes may not contain untrusted origin categories');
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  assert.equal(manifest.schemaVersion, SVG_PROVENANCE_SCHEMA_VERSION);
  assert.deepEqual(manifest.entries.map(value => value.file).sort(), [...names].sort(),
    'manifest owns exactly the declared registry');
  assert.deepEqual((await readdir(MEDIA_DIR)).filter(file => file.endsWith('.svg')).sort(), [...names].sort(),
    'packaged SVG catalogue exactly matches current declared inputs');
  return { count: names.length };
}

async function readCurrentSvgOutput(destination) {
  try {
    return await readFile(destination, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

async function writeSvgOutputs(outputs) {
  const changes = outputs.filter(output => output.previous !== output.content);
  if (changes.length === 0) return;
  const staging = path.join(ROOT, '.reader-svg-write.lock');
  await mkdir(staging);
  const installed = [];
  let preserveStaging = false;
  try {
    for (const [index, output] of changes.entries()) {
      if (await readCurrentSvgOutput(output.destination) !== output.previous) {
        throw Error(`${output.destination}: changed during SVG generation; rerun with current inputs`);
      }
      output.next = path.join(staging, `next-${index}`);
      await writeFile(output.next, output.content);
      if (output.previous !== null) {
        output.backup = path.join(staging, `previous-${index}`);
        await writeFile(output.backup, output.previous);
      }
    }
    for (const output of changes) {
      await rename(output.next, output.destination);
      installed.push(output);
    }
  } catch (error) {
    const failures = [error];
    for (const output of installed.reverse()) {
      try {
        if (output.backup) await rename(output.backup, output.destination);
        else await rm(output.destination);
      } catch (restoreError) {
        failures.push(restoreError);
      }
    }
    if (failures.length > 1) {
      preserveStaging = true;
      throw new AggregateError(failures, `SVG publication rollback needs recovery in ${staging}`);
    }
    throw error;
  } finally {
    if (!preserveStaging) await rm(staging, { recursive: true, force: true });
  }
}

export function syncSvgAssets({ check = false, files } = {}) {
  return materializeSvgAssets({ check, files, recipes: svgAssetRecipes });
}

export function syncThemeSvgAssets({ check, files, variants, previousVariants }) {
  const recipes = new Map(svgAssetRecipes.map(recipe => [recipe.file, recipe]));
  for (const base of variants) {
    const recipe = svgThemeVariantRecipe(base);
    const previous = recipes.get(recipe.file);
    assert.ok(!previous || (previous.originType === 'theme-palette-derived' && !previous.paletteRole),
      `${recipe.file}: theme generation cannot replace an explicit SVG recipe`);
    recipes.set(recipe.file, recipe);
  }
  const selected = new Set(files ?? recipes.keys());
  for (const recipe of recipes.values()) {
    if (recipe.baseFile && selected.has(recipe.baseFile)) selected.add(recipe.file);
  }
  return materializeSvgAssets({
    check,
    files: files === undefined ? undefined : [...selected],
    recipes: [...recipes.values()],
    themeVariants: { previous: previousVariants, content: JSON.stringify(variants, null, 2) + '\n' },
  });
}

async function materializeSvgAssets({ check, files, recipes, themeVariants }) {
  const selected = files === undefined ? undefined : new Set(files);
  if (selected) {
    assert.ok(selected.size > 0 && selected.size === files.length,
      'selected SVG files must be nonempty and unique');
  }
  if (!selected) await assertSourceCatalogue();

  const recipeNames = recipes.map(recipe => recipe.file);
  assert.equal(new Set(recipeNames).size, recipeNames.length, 'SVG provenance recipes must be unique');
  assert.doesNotMatch(JSON.stringify(recipes), BANNED_PROVENANCE,
    'SVG provenance recipes may not contain untrusted origin categories');
  if (selected) {
    for (const file of selected) assert.ok(recipeNames.includes(file), `${file}: selected SVG recipe does not exist`);
  }
  if (!themeVariants) await assertProductionReferences(files ?? recipeNames);

  const rendered = [];
  for (const recipe of recipes) {
    if (selected && !selected.has(recipe.file)) continue;
    const item = await renderRecipe(recipe);
    item.manifest.sha256 = sha256(item.content);
    rendered.push({ recipe, ...item });
  }

  const renderedDigests = new Map(rendered.map(({ recipe, manifest }) => [recipe.file, manifest.sha256]));
  for (const { recipe, manifest } of rendered) {
    const baseDigest = renderedDigests.get(recipe.baseFile);
    if (baseDigest !== undefined) {
      assert.equal(manifest.baseSha256, baseDigest,
        `${recipe.file}: rendered base SVG changed during generation. Rerun with stable sources`);
    }
  }

  const expectedFiles = rendered.map(({ recipe }) => `${recipe.file}.svg`).sort();
  const actualFiles = (await readdir(MEDIA_DIR)).filter(file => file.endsWith('.svg')).sort();
  if (!selected) {
    if (check) {
      assert.deepEqual(actualFiles, expectedFiles,
        'production SVG set must exactly match the trusted provenance registry');
    } else {
      const expected = new Set(expectedFiles);
      const unexpected = actualFiles.filter(file => !expected.has(file));
      assert.equal(unexpected.length, 0,
        `Remove unregistered SVG assets before full sync: ${unexpected.join(', ')}`);
    }
  }

  const outputs = [];
  for (const { recipe, content } of rendered) {
    const destination = path.join(MEDIA_DIR, `${recipe.file}.svg`);
    outputs.push({ destination, content, previous: await readCurrentSvgOutput(destination) });
  }

  const previousManifest = await readCurrentSvgOutput(MANIFEST_PATH);
  const previousEntries = [];
  if (selected) {
    const previousCatalogue = JSON.parse(previousManifest);
    assert.equal(previousCatalogue.schemaVersion, SVG_PROVENANCE_SCHEMA_VERSION);
    const registeredFiles = previousCatalogue.entries.map(entry => entry.file);
    assert.equal(new Set(registeredFiles).size, registeredFiles.length, 'SVG provenance has duplicate entries');
    previousEntries.push(...previousCatalogue.entries
      .filter(entry => !selected.has(entry.file.replace(/\.svg$/, ''))));
  }
  const manifest = `${JSON.stringify({
    schemaVersion: SVG_PROVENANCE_SCHEMA_VERSION,
    generatedBy: 'tools/sync-svg-assets.mjs',
    policy: {
      allowedOrigins: [
        'figma-component-derived',
        'figma-css-primitive',
        'theme-palette-derived',
        'reader-authored-svg',
      ],
      unknownAllowed: false,
      manualPathMutationAllowed: false,
    },
    entries: [...previousEntries, ...rendered.map(({ manifest: entry }) => entry)]
      .sort((left, right) => left.file.localeCompare(right.file)),
  }, null, 2)}\n`;

  if (themeVariants) {
    assert.equal(await readCurrentSvgOutput(THEME_VARIANTS_PATH), themeVariants.previous,
      'Theme SVG variants changed during generation; rerun with current inputs');
    outputs.push({ destination: THEME_VARIANTS_PATH, ...themeVariants });
  }
  outputs.push({ destination: MANIFEST_PATH, content: manifest, previous: previousManifest });

  if (check) {
    for (const { destination, content, previous } of outputs) {
      if (previous !== content) throw Error(`${path.relative(ROOT, destination)}: generated bytes or provenance drifted`);
    }
  } else {
    await writeSvgOutputs(outputs);
  }

  return { count: rendered.length, manifestPath: MANIFEST_PATH };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const filesIndex = process.argv.indexOf('--files');
  const files = filesIndex < 0 ? undefined : process.argv[filesIndex + 1]?.split(',').filter(Boolean);
  if (filesIndex >= 0) assert.ok(files?.length, '--files requires a comma-separated recipe list');
  const result = await syncSvgAssets({ check, files });
  console.log(`${check ? 'verified' : 'synced'} ${result.count} trusted SVG assets`);
}
