import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { STRICT_HARMONY_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

let nextPickerUris: string[] = [];

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@ohos.file.fs': STRICT_HARMONY_FS_STUB,
    '@ohos.file.statvfs': 'export default { async getFreeSize() { return 512 * 1024 * 1024; } };',
    '@ohos.file.fileuri': 'export default { FileUri: class { constructor(uri) { this.name = uri.split("/").pop() || ""; } } };',
    '@ohos.file.picker': `
      export default {
        DocumentSelectOptions: class {},
        DocumentViewPicker: class {
          async select() { return globalThis.__pickerUriSelection ?? []; }
        },
      };
    `,
    '@kit.AbilityKit': 'export const common = {}; export default {};',
    '@ohos.app.ability.common': 'export default {};',
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': 'export default { info() {}, warn() {}, error() {}, debug() {} };',
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.arkui.UIContext': 'export class Font {}',
    '@ohos.zlib': 'export default { async compressFile() {}, async decompressFile() {} };',
    '@kit.RemoteCommunicationKit': 'export const rcp = {};',
    '@ohos.security.cryptoFramework': `
      import { createHash, randomBytes } from 'node:crypto';
      export default {
        createMd: () => {
          const h = createHash('sha256');
          return { async update({ data }) { h.update(data); }, async digest() { return { data: new Uint8Array(h.digest()) }; } };
        },
        createRandom: () => ({ async generateRandom(n) { return { data: new Uint8Array(randomBytes(n)) }; } }),
      };
    `,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  suffixes: {
    '/MangaImagePlatform': 'export class MangaImageTransferHost { static instance = { inspect: async () => ({}) }; }',
    '/ReadingBodyImageHost': 'export class ReadingBodyImageHost { static instance = { setMangaMetadataInspector() {} }; }',
    '/ReaderFontLoadHost': 'export async function loadReaderFontChecked() {}',
    '/ReaderDocumentPickerActivity': 'export class ReaderDocumentPickerActivity { static begin() { return { finish() {} }; } }',
  },
});

const { readBoundedUtf8Document } = await import('../../entry/src/main/ets/app/ReaderHostJsonDocuments.ts');
const { ReaderHostLocalBookAssets } = await import('../../entry/src/main/ets/app/ReaderHostLocalBookAssets.ts');
const { ReaderCustomFontHost } = await import('../../entry/src/main/ets/app/ReaderCustomFontHost.ts');
const { recoveryHashFile } = await import('../../entry/src/main/ets/platform/backup/LocalRecoveryFile.ts');
hooks.deregister();

test('file://docs picker grant URIs succeed across JSON, local book, custom font, and recovery hosts under strict stat/lstat rules', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'reader-picker-uris-'));
  try {
    const sourceDir = join(dir, 'docs-grant');
    const sandboxDir = join(dir, 'sandbox');
    await mkdir(sourceDir, { recursive: true });
    await mkdir(sandboxDir, { recursive: true });

    // 1. JSON document import (`readBoundedUtf8Document`)
    const jsonFile = join(sourceDir, 'sources.json');
    const jsonPayload = JSON.stringify([{ bookSourceName: 'Test', bookSourceUrl: 'https://src.example' }]);
    await writeFile(jsonFile, jsonPayload, 'utf8');
    assert.equal(await readBoundedUtf8Document(`file://docs${jsonFile}`, 1024 * 1024), jsonPayload);

    // 2. Local book import (`ReaderHostLocalBookAssets.prepareSystemLocalBookInput`)
    const bookFile = join(sourceDir, 'novel.txt');
    const bookBytes = '第一章 启程\n你好世界。';
    await writeFile(bookFile, bookBytes, 'utf8');
    const assets = new ReaderHostLocalBookAssets({ filesDir: sandboxDir } as never);
    const prepared = await assets.prepareSystemLocalBookInput(`file://docs${bookFile}`);
    assert.equal(prepared.state, 'ready');
    if (prepared.state === 'ready') {
      assert.equal(prepared.input.bookId, `local:${createHash('sha256').update(bookBytes, 'utf8').digest('hex')}`);
      await assets.discardLocalBookInput(prepared.input);
    }

    // 3. Recovery backup file hashing (`recoveryHashFile`)
    const recoveryFile = join(sourceDir, 'backup.readerbackup');
    const recoveryPayload = 'READER-BACKUP-PAYLOAD';
    await writeFile(recoveryFile, recoveryPayload, 'utf8');
    const recHash = await recoveryHashFile(`file://docs${recoveryFile}`);
    assert.equal(recHash, createHash('sha256').update(recoveryPayload, 'utf8').digest('hex'));

    // 4. Custom font import (`ReaderCustomFontHost.selectAndRegister`)
    const fontFile = join(sourceDir, 'custom.ttf');
    // Valid SFNT header (0x00 0x01 0x00 0x00) + minimal padding >= 12 bytes
    const fontBytes = Buffer.from([0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    await writeFile(fontFile, fontBytes);
    nextPickerUris = [`file://docs${fontFile}`];
    (globalThis as Record<string, unknown>).__pickerUriSelection = nextPickerUris;
    const fontHost = new ReaderCustomFontHost({ filesDir: sandboxDir } as never);
    const descriptor = await fontHost.selectAndRegister();
    assert.ok(descriptor);
    assert.equal(descriptor.fingerprint, createHash('sha256').update(fontBytes).digest('hex'));
  } finally {
    delete (globalThis as Record<string, unknown>).__pickerUriSelection;
    await rm(dir, { recursive: true, force: true });
  }
});
