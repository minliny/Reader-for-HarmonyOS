import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  authorizeChapterPay,
  chapterPayConfirmationMessage,
  chapterPayConfirmationTitle,
  needsChapterPayConfirmation,
} from '../../entry/src/main/ets/common/reading/ChapterPayActionPolicy.ts';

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

test('a synchronous or late decline leaves no authorized chapter request', async () => {
  const paidChapter = { isVip: true, isPay: false };
  const title = 'Chapter 12';
  let active = true;
  const allow = () => active;
  const decide = async (actualTitle: string, kind: 'text' | 'manga', current: () => boolean) => {
    assert.equal(actualTitle, title);
    assert.equal(kind, 'manga');
    assert.equal(current(), true);
    return false;
  };
  assert.equal(await authorizeChapterPay('manga', paidChapter, title, allow, decide), false);
  assert.equal(await authorizeChapterPay('text', paidChapter, title, allow), false);
  assert.equal(await authorizeChapterPay('text', paidChapter, title, allow, async () => true), true);
  assert.equal(await authorizeChapterPay('text', paidChapter, title, allow, async () => { active = false; return true; }), false);
  assert.equal(await authorizeChapterPay('text', {}, title, () => true, async () => assert.fail('no prompt')), true);
});
