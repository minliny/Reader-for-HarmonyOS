import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const DETAIL_SOURCE = readFileSync(fileURLToPath(new URL(
  '../../entry/src/main/ets/features/reading/ui/LocalBookDetail.ets', import.meta.url)), 'utf8');
const SUMMARY_SOURCE = readFileSync(fileURLToPath(new URL(
  '../../entry/src/main/ets/features/reading/ui/DetailDirectorySummary.ets', import.meta.url)), 'utf8');

const STUBS: Record<string, string> = {
  '/ReaderSurfaceSpecs': `
    export const PopupSurfaceSpec = {};
    export function resolvePopupSpec() { return {}; }
    export const ActionSheetSurfaceSpec = {};
    export function resolveActionSheetSpec() { return {}; }
  `,
  '/ReaderAppColors': 'export function readerAppColor(role, scheme) { return role + "@" + scheme; }',
  '/ReaderActionIconResources': 'export function readerUiSymbol(name) { return "sym:" + name; }',
  '/ReaderSymbolIcon': 'export function ReaderSymbolIcon() {}',
  '/ReaderWindowEnvironment': 'export function readerWindowMetrics() { return {}; }',
  '/ReaderPressFeedback': 'export class ReaderPressFeedback { constructor() {} }',
  '/ReaderPressMotion': `
    export class ReaderDelayedRowPress { constructor() {} }
    export function readerPressAnimation() { return {}; }
    export function readerPressOpacity() { return 1; }
    export function readerPressScale() { return { x: 1, y: 1 }; }
  `,
  '/ReaderOverlayGeometry': `
    export function readerOverlayListHeight() { return 0; }
    export function readerOverlayViewport() { return {}; }
  `,
  '/ReaderLayoutInvariantSignals': `
    export const READER_LAYOUT_DEBUG_BUILD = false;
    export const READER_LAYOUT_NATIVE_MATERIAL = '';
    export const READER_LAYOUT_SURFACE_HINT = '';
    export class ReaderLayoutOverlayRoot {}
  `,
  '/ReaderSurfaceMaterial': 'export function readerNativeSurfaceOutline() { return undefined; }',
};

registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@kit.ArkUI': 'export class FrameCallback {}',
  },
  suffixes: STUBS,
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return undefined;
    if (!parsed.pathname.endsWith('/ReaderActionMenuSurface.ets')) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    const marker = '\n@Component\nexport struct ReaderActionMenuSurface';
    const index = raw.indexOf(marker);
    assert.ok(index > 0, 'missing ReaderActionMenuSurface struct boundary');
    return {
      format: 'module',
      source: stripTypeScriptTypes(raw.slice(0, index), { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});

const model = await import('../../entry/src/main/ets/features/reading/ui/LocalBookDetailModel.ets');

function book(overrides: Record<string, unknown> = {}): never {
  return {
    sourceId: 'local',
    sourceName: '本地',
    bookId: `local:${'a'.repeat(64)}`,
    title: '书名',
    author: '作者',
    kind: 'txt',
    contentKind: 'text',
    ...overrides,
  } as never;
}

function menuInput(overrides: Record<string, unknown> = {}) {
  return {
    scheme: 'day',
    book: book(),
    sourceSwitchEnabled: true,
    downloadsEnabled: true,
    groupEnabled: true,
    inBookshelf: true,
    removing: false,
    bookAvailable: true,
    shareAvailable: true,
    retainedShareFile: undefined,
    ...overrides,
  } as never;
}

function byId(actions: Array<{ id: string }>): Record<string, Record<string, unknown>> {
  const result: Record<string, Record<string, unknown>> = {};
  for (const action of actions) result[action.id] = action as unknown as Record<string, unknown>;
  return result;
}

test('detail availability and reading action copy cover local removal, manga position and chapter progress', () => {
  assert.equal(model.detailBookIsAvailable('local', false), false);
  assert.equal(model.detailBookIsAvailable('local', true), true);
  assert.equal(model.detailBookIsAvailable('remote', false), true);

  assert.equal(model.detailReadingActionText(book(), false, -1), '请重新导入');
  assert.equal(
    model.detailReadingActionText(book({ contentKind: 'manga', mangaPosition: { chapterIndex: 1, pageOrdinal: 0 } }), false, 2),
    '请重新导入',
  );
  assert.equal(model.detailReadingActionText(book({ sourceId: 'remote' }), false, -1), '开始阅读');
  assert.equal(model.detailReadingActionText(book({ sourceId: 'remote' }), false, 3), '继续阅读');
  assert.equal(model.detailReadingActionText(book({ sourceId: 'remote', contentKind: 'manga' }), true, 3), '开始阅读');
  assert.equal(
    model.detailReadingActionText(
      book({ sourceId: 'remote', contentKind: 'manga', mangaPosition: { chapterIndex: 2, pageOrdinal: 0 } }),
      true,
      3,
    ),
    '继续阅读',
  );
});

test('detail more-menu actions keep local, grouping, manga, availability and share admission rules', () => {
  const local = byId(model.buildDetailMenuActions(menuInput()));
  assert.deepEqual(Object.keys(local), ['source', 'cover', 'downloads', 'group', 'share-book', 'share-copy']);
  assert.equal(local.cover.label, '更换封面');
  assert.equal(local.cover.enabled, true);
  assert.equal(local.cover.secondary, '也可长按封面');
  assert.equal(local.cover.symbol, 'sym:palette');
  assert.equal(local.cover.showChevron, true);
  assert.equal(local.source.label, '更换书源');
  assert.equal(local.source.enabled, true);
  assert.equal(local.source.secondary, '本地书籍不支持换源');
  assert.equal(local.source.symbol, 'sym:source');
  assert.equal(local.source.tone, 'default');
  assert.equal(local.source.showChevron, true);
  assert.equal(local.downloads.label, '缓存与下载');
  assert.equal(local.downloads.symbol, 'sym:download');
  assert.equal(local.group.label, '编辑书籍分组');
  assert.equal(local.group.secondary, '');
  assert.equal(local.group.symbol, 'sym:folder');
  assert.equal(local['share-book'].label, '分享书籍信息');
  assert.equal(local['share-book'].symbol, 'sym:share');
  assert.equal(local['share-book'].showChevron, false);
  assert.equal(local['share-copy'].label, '复制书籍信息');
  assert.equal(local['share-copy'].symbol, 'sym:copy');
  assert.equal(local['share-file'], undefined);
  assert.equal(local['share-save'], undefined);

  const remoteUnshelved = byId(model.buildDetailMenuActions(menuInput({
    book: book({ sourceId: 'remote', bookId: 'remote:1' }),
    inBookshelf: false,
  })));
  assert.equal(remoteUnshelved.source.secondary, '');
  assert.equal(remoteUnshelved.cover.enabled, false);
  assert.equal(remoteUnshelved.cover.secondary, '加入书架后可更换封面');
  assert.equal(remoteUnshelved.group.secondary, '加入书架后可分组');

  const removing = byId(model.buildDetailMenuActions(menuInput({ removing: true })));
  assert.equal(removing.source.enabled, false);
  assert.equal(removing.cover.enabled, false);
  assert.equal(removing.downloads.enabled, false);
  assert.equal(removing.group.enabled, false);

  const toggles = byId(model.buildDetailMenuActions(menuInput({
    sourceSwitchEnabled: false,
    downloadsEnabled: false,
    groupEnabled: false,
    shareAvailable: false,
  })));
  assert.equal(toggles.source.enabled, false);
  assert.equal(toggles.downloads.enabled, false);
  assert.equal(toggles.group.enabled, false);
  assert.equal(toggles['share-book'].enabled, false);
  assert.equal(toggles['share-copy'].enabled, false);

  const manga = byId(model.buildDetailMenuActions(menuInput({
    book: book({ sourceId: 'remote', bookId: 'remote:2', contentKind: 'manga' }),
  })));
  assert.deepEqual(Object.keys(manga), ['source', 'cover', 'downloads', 'group']);

  const unavailable = byId(model.buildDetailMenuActions(menuInput({ bookAvailable: false })));
  assert.deepEqual(Object.keys(unavailable), ['source', 'cover', 'downloads', 'group']);
});

test('detail more-menu adds original-file share actions only for a retained shareable local original', () => {
  const retained = () => Promise.resolve('/tmp/original.txt');
  const localOriginal = byId(model.buildDetailMenuActions(menuInput({ retainedShareFile: retained })));
  assert.deepEqual(Object.keys(localOriginal), [
    'source', 'cover', 'downloads', 'group', 'share-book', 'share-copy', 'share-file', 'share-save',
  ]);
  assert.equal(localOriginal['share-file'].label, '分享原文件');
  assert.equal(localOriginal['share-file'].symbol, 'sym:import');
  assert.equal(localOriginal['share-save'].label, '保存原书');
  assert.equal(localOriginal['share-save'].symbol, 'sym:storage');
  assert.equal(localOriginal['share-file'].enabled, true);
  assert.equal(localOriginal['share-save'].enabled, true);

  const shareDisabled = byId(model.buildDetailMenuActions(menuInput({
    retainedShareFile: retained,
    shareAvailable: false,
  })));
  assert.equal(shareDisabled['share-file'].enabled, false);
  assert.equal(shareDisabled['share-save'].enabled, false);

  const remoteRetained = byId(model.buildDetailMenuActions(menuInput({
    book: book({ sourceId: 'remote', bookId: 'remote:1' }),
    retainedShareFile: retained,
  })));
  assert.deepEqual(Object.keys(remoteRetained), ['source', 'cover', 'downloads', 'group', 'share-book', 'share-copy']);

  const badLocalId = byId(model.buildDetailMenuActions(menuInput({
    book: book({ bookId: 'local:not-a-sha256' }),
    retainedShareFile: retained,
  })));
  assert.deepEqual(Object.keys(badLocalId), ['source', 'cover', 'downloads', 'group', 'share-book', 'share-copy']);

  const unsupportedKind = byId(model.buildDetailMenuActions(menuInput({
    book: book({ kind: 'unknown-format' }),
    retainedShareFile: retained,
  })));
  assert.deepEqual(Object.keys(unsupportedKind), ['source', 'cover', 'downloads', 'group', 'share-book', 'share-copy']);
});

test('DetailDirectoryFocusFrame forwards its frame callback once and ignores idle', () => {
  let calls = 0;
  const frame = new model.DetailDirectoryFocusFrame(() => { calls += 1; });
  frame.onFrame(0);
  frame.onIdle(0);
  assert.equal(calls, 1);
});

test('detail and directory components keep real model wiring and stale shortcut guards', () => {
  assert.ok(DETAIL_SOURCE.includes('DetailDirectorySummary({'));
  assert.ok(DETAIL_SOURCE.includes('buildDetailMenuActions({'));
  assert.ok(DETAIL_SOURCE.includes('detailReadingActionText(this.book, this.inBookshelf, this.currentChapterIndex)'));
  assert.ok(DETAIL_SOURCE.includes('detailBookIsAvailable(this.book.sourceId, this.inBookshelf)'));

  assert.ok(SUMMARY_SOURCE.includes(
    'if (opening !== this.directoryFocusId || this.catalogBusy || this.summary.chapterCount === 0 ||',
  ));
  assert.ok(SUMMARY_SOURCE.includes('!detailDirectoryTargetIsCurrent(displayed, this.summary, kind)) return;'));
  assert.ok(SUMMARY_SOURCE.includes('if (this.canOpenDirectory()) this.onOpenDirectory();'));
  assert.ok(SUMMARY_SOURCE.includes('else if (this.canSelectChapter()) this.onSelectChapter(displayed.chapterIndex);'));
  assert.ok(SUMMARY_SOURCE.includes('return `${this.summary.readingLabel}，${target.title}${meta}`;'));
  assert.ok(SUMMARY_SOURCE.includes("return this.isCurrentChapter(target) ? `当前，${target.title}` : target.title;"));
  assert.ok(SUMMARY_SOURCE.includes(
    'return target.chapterIndex === undefined ? this.directoryEnabled : this.chapterEnabled;',
  ));
  assert.ok(SUMMARY_SOURCE.includes('this.summary = resolveDetailDirectorySummary({ toc: this.toc, manga: this.book.contentKind === \'manga\','));
  assert.ok(SUMMARY_SOURCE.includes('.accessibilitySelected(this.isCurrentChapter($$.target))'));
});
