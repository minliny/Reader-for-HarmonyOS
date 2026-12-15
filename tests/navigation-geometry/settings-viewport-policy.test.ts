import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readerRebaseSettingsViewport,
  readerRootPrimaryFooterVisible,
  readerSettingsPresentationPlan,
} from '../../entry/src/main/ets/app/navigation/ReaderSettingsPresentationPolicy.ts';

test('a settings-owned secondary route keeps Settings as its root when its wide pane collapses', () => {
  const wide = readerSettingsPresentationPlan('sourceTools', true, true, false, true);
  const narrow = readerSettingsPresentationPlan('sourceTools', true, false, false, true);
  assert.equal(wide.lane, 'settings');
  assert.equal(narrow.lane, 'sourceTools');
  assert.equal(narrow.settingsRoot, 'settings');
  assert.equal(readerRebaseSettingsViewport(true, false, true), true);
  assert.equal(readerRebaseSettingsViewport(true, false, false), false);
  assert.equal(readerRebaseSettingsViewport(false, false, true), false);
});

test('wide Settings reserves the global bottom footer only in the bottom-navigation mode', () => {
  const rail = readerSettingsPresentationPlan('settings', true, true, true, false);
  const bottom = readerSettingsPresentationPlan('settings', true, true, true, true);
  assert.equal(rail.primaryFooter, false);
  assert.equal(rail.reserveSharedFooter, false);
  assert.equal(bottom.primaryFooter, true);
  assert.equal(bottom.reserveSharedFooter, true);
  assert.equal(readerSettingsPresentationPlan('settings', true, false, false, true).primaryFooter, false);
  assert.equal(readerSettingsPresentationPlan('discover', false, false, false, true).primaryFooter, true);
  assert.equal(readerSettingsPresentationPlan('discover', false, false, false, false).primaryFooter, false);
});

test('primary bottom footer binds to painted bookshelf search state during search push and back preview', () => {
  // Bookshelf idle shows the primary bottom footer, including when detail/management covers idle bookshelf.
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'bookshelf', 'idle', false, true, true), true);
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'detail', 'idle', false, true, true), true);
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'bookshelfManagement', 'idle', false, true, true), true);

  // Active search hides the footer, and pushing detail/source/sourceTools/directory from search must keep it hidden.
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'search', 'input', false, true, true), false);
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'search', 'results', false, true, true), false);
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'detail', 'results', false, true, true), false);
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'directory', 'results', false, true, true), false);
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'source', 'results', false, true, true), false);
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'source', 'input', false, true, true), false);
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'sourceTools', 'results', false, true, true), false);
  // Transient openSearch frame before search mode leaves idle also keeps footer hidden.
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'search', 'idle', false, true, true), false);

  // Discover/settings-home retain bottom footer in bottom mode, and rail mode never shows primaryFooter.
  assert.equal(readerRootPrimaryFooterVisible('discover', 'detail', 'results', false, true, true), true);
  assert.equal(readerRootPrimaryFooterVisible('settings', 'source', 'results', false, true, true), true);
  assert.equal(readerRootPrimaryFooterVisible('settings', 'settings', 'idle', false, false, true), false);
  assert.equal(readerRootPrimaryFooterVisible('bookshelf', 'bookshelf', 'idle', false, true, false), false);
});
