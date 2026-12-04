import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../../entry/src/main/ets');
const read = (relative: string): string => readFileSync(resolve(root, relative), 'utf8');

test('multi-select keeps one dock and exposes grouped batch actions', () => {
  const source = read('features/bookshelf/ui/BookshelfMultiSelectPage.ets');
  const footerHost = read('ui/layout/ReaderFooterHost.ets');
  assert.match(source, /footerMode:\s*'floatingActionBar'/);
  assert.match(footerHost, /ReaderBottomActionDock\s*\(/);
  assert.match(source, /onGroupSelected/);
  assert.match(source, /id\('reader-bookshelf-multiselect-group'\)/);
  assert.match(source, /alignItems\(VerticalAlign\.Center\)[\s\S]*?justifyContent\(FlexAlign\.Center\)/);
  assert.match(source, /Text\(this\.selectedVisibleCount\(\) > 0 \? `移出书架 \(\$\{this\.selectedVisibleCount\(\)\}\)` : '移出书架'\)/);
  const dockContent = source.slice(source.indexOf('private removeDockContent()'), source.indexOf('private onGeometryInputsChanged()'));
  assert.equal(dockContent.includes("backgroundColor(readerAppColor('app.surface.dock'"), false);
  assert.equal(dockContent.includes('.border({ width: { top: 1 }'), false);
  assert.equal(dockContent.includes('padding({ top: 12, bottom: this.bottomInset() })'), false);
});

test('batch grouping stays on the serialized Core management lane', () => {
  const orchestrator = read('features/bookshelf/application/BookshelfManagementOrchestrator.ets');
  const presentation = read('features/bookshelf/presentation/BookshelfGroupPresentation.ets');
  assert.match(orchestrator, /assignBooksGroup\(books: ShelfBook\[\], group: string, identity: string\)/);
  assert.match(orchestrator, /for \(const book of uniqueBooks\)/);
  assert.match(orchestrator, /const write = await this\.performWrite/);
  assert.match(orchestrator, /const failedTitles: string\[\] = \[\]/);
  assert.match(orchestrator, /else failedTitles\.push\(book\.title\)/);
  assert.match(orchestrator, /批量分组完成/);
  assert.equal(orchestrator.includes('break;'), false);
  assert.match(presentation, /uniqueBooksByIdentity/);
  assert.match(presentation, /MIXED_BOOKSHELF_GROUP/);
  assert.match(presentation, /openMany\(owner: ReaderRuntimeOwner, books: ShelfBook\[\]/);
  assert.match(presentation, /host\.assignBooksGroup\(opening\.books, group, identity\)/);
  assert.match(presentation, /confirmedRefreshFailed.*onNotice[\s\S]*onApplied/);
});

test('multi-select grouping mounts its dialog and intercepts Back before leaving the route', () => {
  const overlay = read('pages/AppOverlayHost.ets');
  const stack = read('pages/AppSecondaryRouteStack.ets');
  const navigation = read('app/navigation/ReaderNavigation.ts');
  const bindings = read('app/composition/AppRouteJourneyBindings.ets');
  assert.match(overlay, /route === 'bookshelfMultiSelect'/);
  assert.match(stack, /bookshelfFeedback/);
  assert.match(navigation, /this\.current\.route === 'bookshelf' \|\| this\.current\.route === 'bookshelfMultiSelect'/);
  assert.match(navigation, /if \(ports\.bookshelfGroup\(\)\) return true;/);
  assert.match(bindings, /bookshelfGroup:\s*\(\):\s*boolean\s*=>\s*this\.shelfGroupPresentation\.back\(\)/);
});
