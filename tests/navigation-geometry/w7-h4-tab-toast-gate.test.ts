import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readEts(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function block(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `missing block start: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `missing block end: ${end}`);
  return source.slice(from, to);
}

function privateMethod(source: string, name: string): string {
  const start = source.indexOf(`private ${name}(`);
  assert.ok(start >= 0, `missing private method: ${name}`);
  return block(source.slice(start), `private ${name}(`, '\n  }\n');
}

test('W7-H4 #14 route stack slides horizontal primary tabs and fades non-tab roots without scale flicker', () => {
  const stack = readEts('entry/src/main/ets/app/navigation/ReaderRouteStackSurface.ets');
  assert.match(stack, /@Prop tabOrder: ReaderRouteSurfaceKey\[\] = \[\];/);

  const direction = privateMethod(stack, 'tabSlideDirection');
  assert.match(direction, /if \(this\.reduceMotion \|\| previous === undefined \|\| previous === this\.rootRoute\) return 0;/);
  assert.match(direction, /const fromIndex = this\.tabOrder\.indexOf\(previous\);/);
  assert.match(direction, /const toIndex = this\.tabOrder\.indexOf\(this\.rootRoute\);/);
  assert.match(direction, /if \(fromIndex < 0 \|\| toIndex < 0 \|\| fromIndex === toIndex\) return 0;/);
  assert.match(direction, /return toIndex > fromIndex \? 1 : -1;/);

  const translate = privateMethod(stack, 'rootTabTranslateX');
  assert.match(translate, /const direction = this\.tabSlideDirection\(\);\s*if \(direction === 0\) return 0;/);
  assert.match(translate, /direction \* width \* \(1 - this\.tabProgress\) : -direction \* width \* this\.tabProgress;/);

  const opacity = privateMethod(stack, 'rootTabOpacity');
  assert.match(opacity, /if \(route !== this\.rootRoute\) return 1;/);
  assert.match(opacity, /return this\.tabSlideDirection\(\) !== 0 \? 1 : this\.tabProgress;/);
  assert.equal(stack.includes('rootTabScale'), false);
  assert.equal(stack.includes('.72 + .28'), false);
  assert.equal(stack.includes('.992'), false);
  assert.equal(/\.scale\(\s*\{[^}]*rootTab/.test(stack), false);

  const rootContent = block(stack, 'private rootContent()', '\n  @Builder\n  private standardNavigation()');
  assert.match(rootContent, /ForEach\(this\.rootTabs\(\)/);
  assert.match(rootContent, /\.translate\(\{ x: this\.rootTabTranslateX\(route\) \}\)/);
  assert.match(rootContent, /\.opacity\(this\.rootTabOpacity\(route\)\)/);

  // W6 locks that must stay intact alongside the new tab animation.
  assert.match(stack, /@Prop useHdsNavigation: boolean = false;/);
  assert.match(stack, /if \(this\.useHdsNavigation\) \{\s*this\.hdsNavigation\(\);\s*\} else \{\s*this\.standardNavigation\(\);\s*\}/);
  assert.match(stack, /\.hitTestBehavior\(this\.laneAcceptsInput\(route\)\s*\?\s*HitTestMode\.Default\s*:\s*HitTestMode\.None\)/);
  assert.equal(/\.enabled\(this\.laneAcceptsInput\(/.test(stack), false);
  assert.match(rootContent, /\.ignoreLayoutSafeArea\(\[LayoutSafeAreaType\.SYSTEM\], this\.paddedTitleBar\(\) && this\.extendsToWindowEdges \?\s*\[LayoutSafeAreaEdge\.TOP\] : \[\]\)/);
});

test('W7-H4 #14 Index passes bottom tab order only and nested stacks keep the empty default', () => {
  const index = readEts('entry/src/main/ets/pages/Index.ets');
  assert.match(index, /import \{ isReaderMainTabEnabled \} from '\.\.\/app\/ReaderProductScope';/);
  const order = block(index, 'private mainTabOrder(): ReaderRouteSurfaceKey[]', '\n  build()');
  assert.match(order, /const key = this\.usesBottomMainNavigation\(\) \? 'bottom' : 'other';/);
  assert.match(order, /if \(key === 'bottom'\) \{\s*order\.push\('bookshelf'\);\s*if \(isReaderMainTabEnabled\('discover'\)\) order\.push\('discover'\);\s*order\.push\('settings'\);\s*\}/);
  assert.match(index, /surfaceId: 'reader-app-route-stack',\s*tabOrder: this\.mainTabOrder\(\),/);

  const secondary = readEts('entry/src/main/ets/pages/AppSecondaryRouteStack.ets');
  assert.equal(secondary.includes('tabOrder:'), false);
  const settings = readEts('entry/src/main/ets/features/settings/ui/SettingsPage.ets');
  assert.equal(settings.includes('tabOrder:'), false);
});

test('W7-H4 #9 source.action gate suppresses interactive checks, active checks and teardown before any publish', () => {
  const host = readEts('entry/src/main/ets/app/ReaderHostRegistry.ts');
  const gate = privateMethod(host, 'sourceActionSuppressed');
  assert.match(gate, /return this\.isSourceCheckInteractiveRequest\(event\) \|\| this\.sourceChecks\.has\(event\.requestId\) \|\|\s*!this\.startsNewWork\(\) \|\| AppStorage\.get<boolean>\('readerAppForeground'\) === false;/);

  const action = block(host, "router.register('source.action'", "router.register('persistence.get'");
  const gateCalls = action.match(/if \(this\.sourceActionSuppressed\(event\)\) \{\s*return Promise\.resolve\(\{ accepted: false, action, sourceId: sourceId \?\? '', suppressed: true, reason: 'source action suppressed' \}\);\s*\}/g) ?? [];
  assert.equal(gateCalls.length, 2);
  const feedback = action.indexOf('publishReaderTransientFeedbackFromHost(');
  const sourceAction = action.indexOf('publishReaderSourceActionFromHost(');
  assert.ok(feedback > 0 && sourceAction > feedback);
  assert.ok(action.indexOf('this.sourceActionSuppressed(event)') < feedback);
  const lastGate = action.lastIndexOf('this.sourceActionSuppressed(event)');
  assert.ok(lastGate < sourceAction);
  assert.equal(action.split('publishReaderTransientFeedbackFromHost(').length - 1, 1);
  assert.equal(action.split('publishReaderSourceActionFromHost(').length - 1, 1);
});

test('W7-H4 #9 bottom sheets mount toast hosts and the search filter sheet uses the measured form width', () => {
  const bookshelf = readEts('entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets');
  assert.match(bookshelf, /reduceMotion: this\.reduceMotion, drainPendingClose: true, hostTransientToast: true,/);

  const results = readEts('entry/src/main/ets/features/search/ui/LibrarySearchResults.ets');
  const toastHosts = results.match(/hostTransientToast: true,/g) ?? [];
  assert.ok(toastHosts.length >= 2, `expected at least 2 toast hosts, got ${toastHosts.length}`);
  const filterWidth = privateMethod(results, 'sheetFilterFormWidth');
  assert.match(filterWidth, /const spec = resolveSheetSpec\('search-result-filter'\);/);
  assert.match(filterWidth, /const sheetWidth = this\.viewport\.width > 0 \? Math\.min\(spec\.maxWidth, this\.viewport\.width\) : spec\.maxWidth;/);
  assert.match(filterWidth, /return Math\.max\(0, sheetWidth - 2 \* spec\.horizontalInset\);/);
  assert.match(results, /availableWidth: \$\$\.surfaceContext === 'paper'\s*\?\s*this\.sheetFilterFormWidth\(\)\s*:\s*\(\$\$\.horizontalAxis\s*\?\s*this\.inlineFilterChipsWidth\(\)\s*:\s*Math\.max\(0, searchFilterContentWidth\(this\.viewport\.width, this\.expandedLayout, TOK_BORDER_W\)\)\),/);
});

test('W7-H4 #9 toast clearance lifts only primary tabs and keeps every W6-H3 lock intact', () => {
  const toast = readEts('entry/src/main/ets/ui/feedback/ReaderTransientToast.ets');
  assert.match(toast, /const TRANSIENT_TOAST_MIN_BOTTOM_OFFSET_VP = 98;/);
  assert.match(toast, /@Prop route: string = '';/);
  assert.match(toast, /private routeBottomClearance\(\): number/);
  assert.match(toast, /this\.route === 'detail' \|\| this\.route === 'downloads' \|\| this\.route === 'bookshelfMultiSelect' \|\|\s*this\.route === 'source' \|\| this\.route === 'sourceTools'/);
  assert.match(toast, /const minimum = Math\.max\(52, routeClearance\);/);

  const clearance = privateMethod(toast, 'routeBottomClearance');
  assert.match(clearance, /let clearance = this\.route === 'bookshelf' \|\| this\.route === 'discover' \|\| this\.route === 'settings' \?\s*Math\.max\(TRANSIENT_TOAST_MIN_BOTTOM_OFFSET_VP, tabBar\) : 0;/);
  assert.match(clearance, /clearance = Math\.max\(clearance, bottomDock\);/);
});
