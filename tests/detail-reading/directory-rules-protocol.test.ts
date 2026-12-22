import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { ATOMIC_FILE_FS_STUB } from '../helpers/atomic-file-fs-stub.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import {
  STRICT_PERFORMANCE_KIT_STUB,
  STRICT_ARKTS_UTIL_STUB,
  createStrictOhosUtilStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.file.fs': ATOMIC_FILE_FS_STUB,
    '@ohos.util': createStrictOhosUtilStub({ uuidMode: 'sequence', uuidPrefix: '99999999-1234-4234-8123-' }),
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
const { ReaderDirectoryNavigationGateway, clearReaderDirectoryBookStatesForRuntime, openReaderDirectoryNavigation } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryNavigation.ts');
const { ReaderDirectoryPageWindow, cacheReaderDirectoryNavigationPage, cachedDirectoryPage, sameDirectoryView } =
  await import('../../entry/src/main/ets/features/reading/application/ReaderDirectoryPageCache.ts');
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
    try {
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
      await cliRuntime.close();
    }
  } finally {
    await rm(dataDirectory, { recursive: true, force: true });
  }
});

test('Real Core directory pages survive same-owner handoff and isolate restarted owners reusing view IDs', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-directory-pages-'));
  const bytes = await readFile(new URL('../bookshelf/fixtures/local-import.epub', import.meta.url));
  const epub = `local:${createHash('sha256').update(bytes).digest('hex')}`;
  const text = Buffer.from(Array.from({ length: 300 }, (_, i) => `第${i + 1}章 Alpha\n正文。\n`).join('\n'));
  const bookId = `local:${createHash('sha256').update(text).digest('hex')}`;
  const open = async (gateway: InstanceType<typeof ReaderDirectoryNavigationGateway>, id: string,
    filter: { descending?: boolean; collapsedNodeIds?: string[]; query?: string } = {}) => {
    const view = await openReaderDirectoryNavigation(gateway, { bookId: id, sourceId: 'local', ...filter }, () => true);
    assert.ok(view && view.status === 'ready');
    return view;
  };
  const rtInitial = {} as never;
  clearReaderDirectoryBookStatesForRuntime(rtInitial);
  let second;
  try {
    const first = await createRealCoreCliRuntime({ dataDirectory });
    const window = new ReaderDirectoryPageWindow();
    let oldView;
    let oldEpub;
    try {
      await first.request('local_book.import', { bookId: epub, fileName: 'local.epub', format: 'epub', bytesBase64: bytes.toString('base64') });
      await first.request('local_book.import', { bookId, fileName: 'books.txt', bytesBase64: text.toString('base64') });
      await first.request('reading.directory.rules.prepare.v2', { sourceId: 'local', bookId });
      await first.request('reading.directory.rules.apply.v2', { sourceId: 'local', bookId,
        rules: [{ pattern: '^第[0-9]+章.*', level: 0, boundary: 'title' }] });
      const v1 = new ReaderDirectoryNavigationGateway({ request: first.request } as never);
      oldEpub = await open(v1, epub);
      assert.equal(oldEpub.identity, undefined);
      assert.equal(oldEpub.nodes[0].title, 'Chapter One');
      cacheReaderDirectoryNavigationPage(oldEpub, 0, oldEpub);
      const gateway = new ReaderDirectoryNavigationGateway(first as never);
      oldView = await open(gateway, bookId);
      assert.equal(oldView.identity?.bookId, bookId);
      assert.equal(oldView.nodes.length, 256);
      assert.equal(oldView.nextOffset, 256);
      assert.deepEqual(cacheReaderDirectoryNavigationPage(oldView, 0, oldView).nodes, []);
      const page = await gateway.page(bookId, oldView.viewId, 256, () => true);
      assert.equal(page.nodes.length, 44);
      assert.equal(page.nextOffset, undefined);
      cacheReaderDirectoryNavigationPage(oldView, 256, page);
      window.bind(oldView);
      assert.equal(window.get(0)?.length, 256);
      assert.equal(window.get(256)?.[0].title, '第257章 Alpha');
      assert.equal(cachedDirectoryPage(oldView, 256)?.nodes.length, 44);
      assert.equal(cachedDirectoryPage(oldView, 256)?.nextOffset, undefined);
      const byQuery = await open(gateway, bookId, { query: 'Alpha' });
      const byOrder = await open(gateway, bookId, { descending: true });
      const byFold = await open(gateway, bookId, { collapsedNodeIds: [oldView.nodes[0].nodeId] });
      const byBook = await open(gateway, epub);
      const views = [oldView, byQuery, byOrder, byFold, byBook];
      assert.equal(new Set(views.map(v => v.viewId)).size, views.length);
      for (const v of views.slice(1)) assert.equal(cachedDirectoryPage(v, 256), undefined);
    } finally { await first.close(); }

    let resetDuringPage = false;
    second = await createRealCoreCliRuntime({ dataDirectory, beforeDispatch: (method) => {
      if (resetDuringPage && method === 'reading.directory.view.page.v2') clearReaderDirectoryBookStatesForRuntime(second as never);
    } });
    try {
      const newEpub = await open(new ReaderDirectoryNavigationGateway({ request: second.request } as never), epub);
      const gateway = new ReaderDirectoryNavigationGateway(second as never);
      const reopened = await open(gateway, bookId);
      assert.equal(newEpub.viewId, oldEpub.viewId);
      assert.equal(reopened.viewId, oldView.viewId);
      assert.equal(cachedDirectoryPage(newEpub, 0), undefined);
      assert.equal(cachedDirectoryPage(reopened, 256), undefined);
      assert.equal(sameDirectoryView(oldView, reopened), false);
      assert.equal(sameDirectoryView(reopened, reopened), true);
      const fresh = await gateway.page(bookId, reopened.viewId, 256, () => true);
      cacheReaderDirectoryNavigationPage(reopened, 256, fresh);
      window.clear();
      assert.equal(cachedDirectoryPage(reopened, 256)?.nodes[0].title, '第257章 Alpha');
      resetDuringPage = true;
      await assert.rejects(gateway.page(bookId, reopened.viewId, 256), /directory request was superseded/);
      assert.equal(cachedDirectoryPage(reopened, 256), undefined);
    } finally { await second.close(); }
  } finally {
    if (second !== undefined) clearReaderDirectoryBookStatesForRuntime(second as never);
    clearReaderDirectoryBookStatesForRuntime(rtInitial);
    await rm(dataDirectory, { recursive: true, force: true });
  }
});
