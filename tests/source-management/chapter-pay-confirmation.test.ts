import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  chapterPayConfirmationMessage,
  chapterPayConfirmationTitle,
  needsChapterPayConfirmation,
} from '../../entry/src/main/ets/features/reading/presentation/ChapterPayActionPolicy.ts';

test('pay confirmation is required for unpaid VIP text and manga chapters only', () => {
  assert.equal(needsChapterPayConfirmation('text', { isVip: true, isPay: false }), true);
  assert.equal(needsChapterPayConfirmation('manga', { isVip: true }), true);
  assert.equal(needsChapterPayConfirmation('text', { isVip: true, isPay: true }), false);
  assert.equal(needsChapterPayConfirmation('manga', { isVip: false, isPay: false }), false);
  assert.equal(needsChapterPayConfirmation('audio', { isVip: true, isPay: false }), false);
  assert.equal(needsChapterPayConfirmation(undefined, { isVip: true, isPay: false }), false);
});

test('pay confirmation copy states the source payAction and keeps content kind explicit', () => {
  assert.equal(chapterPayConfirmationTitle('text'), '确认购买章节');
  assert.equal(chapterPayConfirmationTitle('manga'), '确认购买漫画章节');
  assert.match(chapterPayConfirmationMessage('第 12 章', 'text'), /payAction/);
  assert.match(chapterPayConfirmationMessage('第 3 话', 'manga'), /漫画/);
});

test('unknown or incomplete catalog metadata fails closed', () => {
  assert.equal(needsChapterPayConfirmation('text', undefined), false);
  assert.equal(needsChapterPayConfirmation('text', {}), false);
  assert.equal(needsChapterPayConfirmation('text', { isVip: false }), false);
});

test('reading entry gates Core chapter.content behind a cancellable Host decision', () => {
  const actions = readFileSync(new URL('../../entry/src/main/ets/app/composition/ReaderReadingEntryActions.ets', import.meta.url), 'utf8');
  const bindings = readFileSync(new URL('../../entry/src/main/ets/app/composition/AppRouteJourneyBindings.ets', import.meta.url), 'utf8');
  assert.match(actions, /chapterRequiresPayConfirmation/);
  assert.match(actions, /confirmChapterPay/);
  assert.match(actions, /startReading\(owner, chapterIndex, proof, mangaOfflineChapterId\)/);
  assert.match(bindings, /confirmation-cancelable/);
  assert.match(bindings, /继续阅读/);
  assert.match(bindings, /取消/);
});
