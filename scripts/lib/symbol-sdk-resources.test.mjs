import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveHarmonyTool } from './harmony-toolchain.mjs';
import {
  READER_UI_SYMBOL_KINDS,
  readerUiSymbolName,
} from '../../entry/src/main/ets/ui/foundation/ReaderUiSymbolCatalog.ts';

test('every shipping SymbolGlyph name exists in the installed HarmonyOS SDK', () => {
  const etsLoader = resolveHarmonyTool('etsLoader');
  const sysResource = readFileSync(join(etsLoader, 'sysResource.js'), 'utf8');
  const symbolBlock = /symbol:\s*\{([\s\S]*?)\n\s*\}\s*,?\s*\n\s*\}/.exec(sysResource)?.[1];
  assert.ok(symbolBlock, 'sysResource.js must expose the SDK symbol table');
  const sdkNames = new Set([...symbolBlock.matchAll(/^\s{8}([A-Za-z0-9_]+):\s*\d+,?$/gm)]
    .map(match => match[1]));
  assert.ok(sdkNames.size > 4000, `SDK symbol table unexpectedly small: ${sdkNames.size}`);

  const referenced = new Set(READER_UI_SYMBOL_KINDS.map(readerUiSymbolName));
  const etsRoot = new URL('../../entry/src/main/ets/', import.meta.url);
  for (const file of readdirSync(etsRoot, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !/\.(?:ets|ts)$/.test(file.name)) continue;
    const source = readFileSync(join(file.parentPath, file.name), 'utf8');
    for (const match of source.matchAll(/sys\.symbol\.([A-Za-z0-9_]+)/g)) {
      referenced.add(match[1]);
    }
  }
  const missing = [...referenced].filter(name => !sdkNames.has(name)).sort();
  assert.deepEqual(missing, [], `Unknown sys.symbol names: ${missing.join(', ')}`);
});
