import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HARMONY_REPO_ROOT, resolveReaderUiRoot } from '../scripts/lib/workspace-repositories.mjs';
const harmonyRoot = HARMONY_REPO_ROOT;
const uiRoot = resolveReaderUiRoot({ repoRoot: harmonyRoot });
const source=path.join(uiRoot,'theme/registry.json');
const check=process.argv.includes('--check');
let raw=fs.readFileSync(source,'utf8');
const registry=JSON.parse(raw);
if(registry.schemaVersion!==1) throw Error('THEME_SCHEMA_UNSUPPORTED');
const schemes=['day','night'];
function argb(c){
  if(!c || ![c.r,c.g,c.b].every(v=>Number.isInteger(v)&&v>=0&&v<=255)||!Number.isFinite(c.a)||c.a<0||c.a>1) throw Error('THEME_RGBA_INVALID');
  const bytes=[Math.round(c.a*255),c.r,c.g,c.b];
  return '#'+bytes.map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();
}
const appRoles=Object.keys(registry.appRoles).sort();
if(!appRoles.length) throw Error('APP_PALETTE_EMPTY');
const resolvedAliases = new Set();
const resolvingAliases = new Set();
const changedAliases = [];

function resolveAlias(role) {
  const value = registry.appRoles[role];
  if (resolvedAliases.has(role) || value.sourceRole === undefined) return value;
  if (resolvingAliases.has(role)) throw Error('THEME_ALIAS_CYCLE ' + role);
  if (typeof value.sourceRole !== 'string' || !Object.hasOwn(registry.appRoles, value.sourceRole)) {
    throw Error('THEME_ALIAS_SOURCE_MISSING ' + role + ' -> ' + value.sourceRole);
  }
  resolvingAliases.add(role);
  const canonical = resolveAlias(value.sourceRole);
  let changed = false;
  for (const scheme of schemes) {
    const color = canonical[scheme];
    argb(color);
    if (['r', 'g', 'b', 'a'].every(channel => value[scheme]?.[channel] === color[channel])) continue;
    value[scheme] = { ...color };
    changed = true;
  }
  if (changed) changedAliases.push(role);
  resolvingAliases.delete(role);
  resolvedAliases.add(role);
  return value;
}

appRoles.forEach(resolveAlias);
if (changedAliases.length > 0) {
  if (check) throw Error('THEME_ALIASES_STALE ' + changedAliases.join(', '));
  raw = JSON.stringify(registry, null, 2) + '\n';
}
for(const role of appRoles)for(const scheme of schemes) argb(registry.appRoles[role][scheme]);
const ids=Object.keys(registry.reader).sort((a,b)=>registry.reader[a].order-registry.reader[b].order);
const readerKeys=['paperStart','paperEnd','ink','chromeMeta','statusBackground','statusForeground','swatch','selection','paperBack','turnShadow'];
for(const id of ids){const v=registry.reader[id];if(!schemes.includes(v.scheme)||!v.provenance)throw Error('READER_THEME_INVALID '+id); for(const role of readerKeys)argb(v.roles[role]);}
if(!ids.includes('day')||!ids.includes('night'))throw Error('DEFAULT_THEME_MISSING');
const header=`// Generated from Reader-UI/theme/registry.json. Do not edit.\n// SHA256 ${crypto.createHash('sha256').update(raw).digest('hex')}\n`;
const colorsDecls=`export type ReaderThemeScheme = 'day' | 'night';\nexport type ReaderAppThemeMode = ReaderThemeScheme | 'system';\nexport type ReaderAppColorRole = ${appRoles.map(JSON.stringify).join(' | ')};\n\n`+
  `const DAY: Record<ReaderAppColorRole, string> = ${JSON.stringify(Object.fromEntries(appRoles.map(k=>[k,argb(registry.appRoles[k].day)])),null,2)};\n`+
  `const NIGHT: Record<ReaderAppColorRole, string> = ${JSON.stringify(Object.fromEntries(appRoles.map(k=>[k,argb(registry.appRoles[k].night)])),null,2)};\n`+
  `export function readerAppColor(role: ReaderAppColorRole, scheme: string): string {\n  return scheme === 'night' ? NIGHT[role] : DAY[role];\n}\n`;
const registryBody=`export type ReaderThemeId = ${ids.map(JSON.stringify).join(' | ')};\n`+
  `export interface ReaderThemeDefinition {\n  id: ReaderThemeId; scheme: ReaderThemeScheme; order: number; displayName: string;\n  paperStart: string; paperEnd: string; ink: string; chromeMeta: string;\n  statusBackground: string; statusForeground: string; swatch: string; selection: string; paperBack: string; turnShadow: string;\n  paperTexture: boolean; sourcePaperLighting: boolean;\n}\n`+
  `export const READER_THEME_DEFINITIONS: ReaderThemeDefinition[] = ${JSON.stringify(ids.map(id=>{const d=registry.reader[id];return {id,scheme:d.scheme,order:d.order,displayName:d.displayName,...Object.fromEntries(readerKeys.map(k=>[k,argb(d.roles[k])])),...d.effects}}),null,2)};\n`+
  `export function findReaderTheme(id: string): ReaderThemeDefinition | undefined {\n  return READER_THEME_DEFINITIONS.find((theme: ReaderThemeDefinition): boolean => theme.id === id);\n}\nexport function readerThemeDefinition(id: string): ReaderThemeDefinition {\n  return findReaderTheme(id) ?? READER_THEME_DEFINITIONS[0];\n}\n`;
const harmonyColorsCode=header+colorsDecls;
const harmonyRegistryCode=header+
  `import { readerAppColor, type ReaderThemeScheme, type ReaderAppThemeMode, type ReaderAppColorRole } from './ReaderAppColors.ts';\n`+
  `export { readerAppColor, type ReaderThemeScheme, type ReaderAppThemeMode, type ReaderAppColorRole };\n`+
  registryBody;
const uiRegistryCode=header+`export type ReaderThemeScheme = 'day' | 'night';\nexport type ReaderAppThemeMode = ReaderThemeScheme | 'system';\nexport type ReaderThemeId = ${ids.map(JSON.stringify).join(' | ')};\nexport type ReaderAppColorRole = ${appRoles.map(JSON.stringify).join(' | ')};\n\n`+
  `const DAY: Record<ReaderAppColorRole, string> = ${JSON.stringify(Object.fromEntries(appRoles.map(k=>[k,argb(registry.appRoles[k].day)])),null,2)};\n`+
  `const NIGHT: Record<ReaderAppColorRole, string> = ${JSON.stringify(Object.fromEntries(appRoles.map(k=>[k,argb(registry.appRoles[k].night)])),null,2)};\n`+
  `export function readerAppColor(role: ReaderAppColorRole, scheme: string): string {\n  return scheme === 'night' ? NIGHT[role] : DAY[role];\n}\n`+
  `export interface ReaderThemeDefinition {\n  id: ReaderThemeId; scheme: ReaderThemeScheme; order: number; displayName: string;\n  paperStart: string; paperEnd: string; ink: string; chromeMeta: string;\n  statusBackground: string; statusForeground: string; swatch: string; selection: string; paperBack: string; turnShadow: string;\n  paperTexture: boolean; sourcePaperLighting: boolean;\n}\n`+
  `export const READER_THEME_DEFINITIONS: ReaderThemeDefinition[] = ${JSON.stringify(ids.map(id=>{const d=registry.reader[id];return {id,scheme:d.scheme,order:d.order,displayName:d.displayName,...Object.fromEntries(readerKeys.map(k=>[k,argb(d.roles[k])])),...d.effects}}),null,2)};\n`+
  `export function findReaderTheme(id: string): ReaderThemeDefinition | undefined {\n  return READER_THEME_DEFINITIONS.find((theme: ReaderThemeDefinition): boolean => theme.id === id);\n}\nexport function readerThemeDefinition(id: string): ReaderThemeDefinition {\n  return findReaderTheme(id) ?? READER_THEME_DEFINITIONS[0];\n}\n`;
const harmonyColorsOutput=path.join(harmonyRoot,'entry/src/main/ets/ui/foundation/ReaderAppColors.ts');
const harmonyRegistryOutput=path.join(harmonyRoot,'entry/src/main/ets/ui/foundation/ReaderThemeRegistry.ts');
const uiRegistryOutput=path.join(uiRoot,'theme/ReaderThemeRegistry.ts');

const selectionSource=fs.readFileSync(path.join(uiRoot,'theme/ReaderThemeSelection.ts'),'utf8');
const selectionOutput=path.join(harmonyRoot,'entry/src/main/ets/app/ReaderThemeSelection.ts');
const canonicalSelectionImport="from './ReaderThemeRegistry.ts';";
if(!selectionSource.includes(canonicalSelectionImport))throw Error('THEME_SELECTION_REGISTRY_IMPORT_MISSING');
const selectionCode='// Generated copy of Reader-UI/theme/ReaderThemeSelection.ts. Do not edit.\n'+
  selectionSource.replace(canonicalSelectionImport,"from '../ui/foundation/ReaderThemeRegistry.ts';");
if (check) {
  if (fs.readFileSync(harmonyColorsOutput, 'utf8') !== harmonyColorsCode) throw Error('THEME_ADAPTER_STALE ' + harmonyColorsOutput);
  if (fs.readFileSync(harmonyRegistryOutput, 'utf8') !== harmonyRegistryCode) throw Error('THEME_ADAPTER_STALE ' + harmonyRegistryOutput);
  if (fs.readFileSync(uiRegistryOutput, 'utf8') !== uiRegistryCode) throw Error('THEME_ADAPTER_STALE ' + uiRegistryOutput);
  if (fs.readFileSync(selectionOutput, 'utf8') !== selectionCode) throw Error('THEME_SELECTION_ADAPTER_STALE');
} else {
  if (changedAliases.length > 0) fs.writeFileSync(source, raw);
  fs.writeFileSync(harmonyColorsOutput, harmonyColorsCode);
  fs.writeFileSync(harmonyRegistryOutput, harmonyRegistryCode);
  fs.writeFileSync(uiRegistryOutput, uiRegistryCode);
  fs.writeFileSync(selectionOutput, selectionCode);
}
console.log(`Theme registry: ${appRoles.length} complete App roles × 2; ${ids.length} Reader palettes; canonical hash verified.`);
