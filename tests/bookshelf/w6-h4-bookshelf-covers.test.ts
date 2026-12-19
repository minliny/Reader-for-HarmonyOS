import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  bookCoverDisplayUrl,
  rememberBookCoverFailure,
} from '../../entry/src/main/ets/app/library/BookCoverDisplay.ts';

function source(relative: string): string {
  return readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');
}

const bookshelfScene = source('entry/src/main/ets/features/bookshelf/ui/BookshelfScene.ets');
const bookshelfSecondary = source('entry/src/main/ets/features/bookshelf/ui/BookshelfSecondary.ets');
const bookshelfDialogs = source('entry/src/main/ets/features/bookshelf/ui/BookshelfDialogs.ets');
const localRecovery = source('entry/src/main/ets/features/bookshelf/ui/LocalRecoveryPanel.ets');
const discoverPage = source('entry/src/main/ets/features/discover/ui/DiscoverPage.ets');
const librarySearch = source('entry/src/main/ets/features/search/ui/LibrarySearchResults.ets');

test('W6-H4 cover sourceSize uses vp instead of px-vp conversion on shelf surfaces', () => {
  assert.doesNotMatch(bookshelfScene, /vp2px\(this\.coverWidth\)/);
  assert.doesNotMatch(bookshelfScene, /vp2px\(this\.coverHeight\)/);
  assert.match(bookshelfScene, /width: Math\.max\(1, Math\.round\(this\.coverWidth\)\)/);
  assert.match(bookshelfScene, /height: Math\.max\(1, Math\.round\(this\.coverHeight\)\)/);
  assert.doesNotMatch(bookshelfSecondary, /vp2px\(54\)/);
  assert.doesNotMatch(bookshelfSecondary, /vp2px\(76\)/);
  assert.match(bookshelfSecondary, /\.sourceSize\(\{ width: 54, height: 76 \}\)/);
});

test('W6-H4 shelf, secondary, and search results share BookCoverFailureCache with failure short-circuit', () => {
  for (const file of [bookshelfScene, bookshelfSecondary, librarySearch]) {
    assert.match(file, /BookCoverFailureCache/);
    assert.match(file, /snapshotUrls\(\)/);
  }
  assert.match(bookshelfScene, /BookCoverFailureCache\.recordFailure\(coverUrl\)/);
  assert.match(bookshelfSecondary, /BookCoverFailureCache\.recordFailure\(coverUrl\)/);
  assert.match(librarySearch, /BookCoverFailureCache\.recordFailure\(url\)/);
  assert.match(librarySearch, /resolveSearchRowCoverUrl\(row,\s*failedCovers\)/);
  assert.match(librarySearch, /\.autoResize\(true\)\s*\.sourceSize\(\{ width: 60, height: 84 \}\)/);
  assert.match(librarySearch, /backgroundColor\(readerAppColor\(this\.hasCover\(\) \? 'app\.cover\.placeholder' : 'TOK_META_BG', this\.scheme\)\)/);
});

test('W6-H4 discover covers are normalized with bookCoverDisplayUrl and request 52x74 sourceSize', () => {
  assert.match(discoverPage, /import \{[^}]*bookCoverDisplayUrl[^}]*\} from '\.\.\/\.\.\/\.\.\/app\/library\/BookCoverDisplay'/);
  assert.match(discoverPage, /const url = bookCoverDisplayUrl\(book\.coverUrl\);/);
  assert.match(discoverPage, /bookCoverDisplayUrl\(book\.coverUrl\) === url/);
  assert.match(discoverPage, /\.autoResize\(true\)/);
  assert.match(discoverPage, /\.sourceSize\(\{ width: 52, height: 74 \}\)/);
  assert.equal(bookCoverDisplayUrl('  https://covers.example/a.jpg  '), 'https://covers.example/a.jpg');
  assert.equal(bookCoverDisplayUrl('not a cover url'), undefined);
  const failed = rememberBookCoverFailure([], 'https://covers.example/b.jpg');
  assert.equal(rememberBookCoverFailure(failed, 'https://covers.example/b.jpg'), failed);
});

test('W6-H4 projection card restores long-press menu and cancels pressed feedback', () => {
  assert.match(bookshelfScene, /LongPressGesture\(\{ fingers: 1, repeat: false, duration: 500 \}\)/);
  assert.match(bookshelfScene, /\.priorityGesture\(LongPressGesture[\s\S]*?this\.onOpenMenu\(this\.book\)/);
  assert.match(bookshelfScene, /this\.rowPress\.cancel\(\);\s*\n\s*if \(this\.pressed !== ''\) this\.pressed = '';/);
});

test('W6-H4 group dialog exposes inline create and manage actions through BookshelfManagementPresentation', () => {
  assert.match(bookshelfDialogs, /lane\.saveGroup\(/);
  assert.match(bookshelfDialogs, /toggleGroupShown\(/);
  assert.match(bookshelfDialogs, /deleteGroup\(/);
  assert.match(bookshelfDialogs, /'新建分组'/);
  assert.match(bookshelfDialogs, /'管理分组'/);
  assert.match(bookshelfDialogs, /ReaderFormField\(\{/);
  assert.match(bookshelfDialogs, /specId: 'shelf-native'/);
  assert.match(bookshelfDialogs, /specId: 'shelf-order'/);
  const groupSheet = bookshelfDialogs.slice(bookshelfDialogs.indexOf('struct BookshelfGroupDialogCard'),
    bookshelfDialogs.indexOf('export struct BookshelfGroupDialog'));
  assert.match(groupSheet, /ReaderButton\(\{ label: '新建分组'[^}]*this\.onDialogAction\('create'\)/);
  assert.match(groupSheet, /ReaderButton\(\{ label: '管理分组'[^}]*this\.onDialogAction\('manage'\)/);
  assert.match(groupSheet, /ReaderBoundedSurfaceHeader\(\{[\s\S]*?onClose: [^}]*this\.closeDialog\(\)/);
  assert.match(groupSheet, /ReaderBottomSheet\(\{[\s\S]*?onRequestClose: [^}]*this\.closeDialog\(\)/);
  assert.match(bookshelfDialogs, /assignGroup\(this\.identity, name\)/);
});

test('W6-H4 secondary pages remove duplicate horizontal padding and mount settings recovery in bounded overlay', () => {
  assert.doesNotMatch(bookshelfSecondary, /padding\(\{ left: TOK_SPACE_MD, right: TOK_SPACE_MD, bottom: 8 \}\)/);
  assert.doesNotMatch(bookshelfSecondary, /padding\(\{ top: this\.contentTopPadding\(\), left: TOK_SPACE_MD, right: TOK_SPACE_MD, bottom: TOK_SPACE_MD \}\)/);
  assert.match(bookshelfSecondary, /boundedOverlayVisible: this\.hasRecovery\(\)/);
  assert.match(bookshelfSecondary, /boundedOverlayContent: \(\): void => \{ this\.recoveryNotices\(\); \}/);
  assert.match(bookshelfSecondary, /private hasRecovery\(\): boolean \{/);
});

test('W6-H4 filter option groups receive real available width and paper context in bottom sheet', () => {
  assert.doesNotMatch(bookshelfScene, /availableWidth: \$\$\.inline \? this\.filterAxisChipsWidth\(\) : 0/);
  assert.match(bookshelfScene, /availableWidth: \$\$\.inline \? this\.filterAxisChipsWidth\(\) : this\.filterCardContentWidth\(\)/);
  assert.doesNotMatch(librarySearch, /availableWidth: \$\$\.horizontalAxis \? this\.inlineFilterChipsWidth\(\) : 0/);
  assert.match(librarySearch, /availableWidth: \$\$\.surfaceContext === 'paper'\s*\?\s*this\.sheetFilterFormWidth\(\)\s*:\s*\(\$\$\.horizontalAxis\s*\?\s*this\.inlineFilterChipsWidth\(\)\s*:\s*Math\.max\(0, searchFilterContentWidth\(this\.viewport\.width, this\.expandedLayout, TOK_BORDER_W\)\)\),/);
  assert.match(librarySearch, /surfaceContext: \$\$\.surfaceContext/);
  assert.match(librarySearch, /this\.filters\(\{ opening, horizontalAxis: false, surfaceContext: 'paper' \}\)/);
  assert.match(librarySearch, /this\.filters\(\{ opening, horizontalAxis: this\.inlineFilterAxis\(\), surfaceContext: 'card' \}\)/);
});

test('W6-H4 local recovery dialog body uses spaced column layout', () => {
  assert.match(localRecovery, /@Builder private dialogBody\(\) \{\s*Column\(\{ space: TOK_SPACE_SM \}\) \{/);
});
