import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { registerStrictHarmonyHooks, STRICT_PERFORMANCE_KIT_STUB } from '../helpers/strict-harmony-hooks.ts';

let uuidSeq = 0;
(globalThis as { __n03UuidSeq?: number }).__n03UuidSeq = uuidSeq;
const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': `
      export default {
        TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
        generateRandomUUID: () => '99999999-1234-4234-8123-' + String(++globalThis.__n03UuidSeq).padStart(12, '0'),
      };
    `,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': `
      export class ReaderRuntimeOwner {
        static isCurrent(runtime) { return Boolean(runtime); }
      }
    `,
  },
});

const { registerRuntimeRequestPort } = await import('../../entry/src/main/ets/app/ReaderRuntimePort.ts');
const { ReaderDirectoryRulesGateway } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryRulesGateway.ts');
hooks.deregister();

test('N03 ReaderDirectoryRulesGateway aligns get/prepare/preview/apply with real reader-cli Core RPCs', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-n03-dir-rules-'));
  const dispatched: Array<{ method: string; params: JsonObject }> = [];
  try {
    const cliRuntime = await createRealCoreCliRuntime({
      dataDirectory,
      beforeDispatch: (method, params) => {
        dispatched.push({ method, params });
      },
    });
    registerRuntimeRequestPort(() => cliRuntime as never, (candidate) => candidate === cliRuntime);

    const text = [
      '第一卷 晨光',
      '第一章 出发',
      '正文甲。',
      '第二章 继续',
      '正文乙。',
      '第二卷 远方',
      '第三章 山河',
      '正文丙。',
    ].join('\n');
    const bytes = Buffer.from(text, 'utf8');
    const bookId = `local:${createHash('sha256').update(bytes).digest('hex')}`;
    await cliRuntime.request('local_book.import', {
      bookId,
      bytesBase64: bytes.toString('base64'),
      fileName: 'n03-fixture.txt',
    });

    const gateway = new ReaderDirectoryRulesGateway(cliRuntime as never);
    assert.equal(gateway.supportsPreview(), true);
    assert.equal(gateway.supportsApply(), true);

    const initialGet = await gateway.read(bookId, () => true);
    assert.equal(initialGet['status'], 'ready');
    assert.deepEqual(initialGet['rules'], []);

    const prepared = await gateway.prepare(bookId, () => true);
    assert.equal(prepared['status'], 'ready');

    const rules: JsonObject[] = [{ pattern: '^第[一二三四五六七八九十]+卷.*', level: 0, boundary: 'title' }];
    const previewRes = await gateway.preview(bookId, rules, () => true);
    assert.equal(previewRes['status'], 'ready');
    assert.equal(typeof previewRes['navigationRevision'], 'string');
    assert.equal(previewRes['structureRevision'], previewRes['navigationRevision']);
    assert.ok((previewRes['nodeCount'] as number) > 0);
    assert.ok(Array.isArray(previewRes['nodes']));

    const previewed = gateway.currentPreview();
    assert.ok(previewed !== undefined);
    assert.equal(previewed.proof.navigationRevision, previewRes['navigationRevision']);
    assert.equal(previewed.nodes.length, (previewRes['nodes'] as unknown[]).length);

    // Must never send removed protocol methods or unknown fields (previewView / expectedPreview).
    const previewDispatch = dispatched.find((entry) => entry.method === 'reading.directory.rules.preview.v2');
    assert.ok(previewDispatch !== undefined);
    assert.deepEqual(Object.keys(previewDispatch.params).sort(), ['bookId', 'rules', 'sourceId']);

    const applyRes = await gateway.apply(bookId, rules, () => true);
    assert.equal(applyRes['status'], 'ready');
    assert.equal(applyRes['navigationRevision'], previewRes['navigationRevision']);

    const afterGet = await gateway.read(bookId, () => true);
    assert.equal(afterGet['status'], 'ready');
    assert.deepEqual(afterGet['rules'], rules);

    gateway.releasePreview();
    assert.equal(gateway.currentPreview(), undefined);
    assert.equal(
      dispatched.some(
        (entry) =>
          entry.method === 'reading.directory.rules.preview.page.v2' ||
          entry.method === 'reading.directory.rules.preview.close.v2',
      ),
      false,
    );
  } finally {
    await rm(dataDirectory, { recursive: true, force: true });
  }
});
