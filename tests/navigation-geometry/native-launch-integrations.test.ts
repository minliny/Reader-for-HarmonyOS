import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractSystemFileOpenUris } from '../../entry/src/main/ets/app/composition/system-open/SystemFileOpenUriParser.ts';
import { parseReaderShortcutAction } from '../../entry/src/main/ets/app/composition/ReaderAppShortcutHost.ts';
import {
  ReaderContinuationState,
  parseReaderContinuationPayload,
  serializeReaderContinuationPayload,
} from '../../entry/src/main/ets/app/ReaderContinuationState.ts';

test('extractSystemFileOpenUris collects single and multi-file URIs with dedupe and cap', () => {
  const uris = extractSystemFileOpenUris('file:///books/a.epub', {
    'ability.params.stream': ['file:///books/a.epub', 'file:///books/b.txt', '  '],
    'ohos.aafwk.param.uriList': ['file:///books/c.epub', 42 as unknown as Object],
  }, 10);
  assert.deepEqual(uris, [
    'file:///books/a.epub',
    'file:///books/b.txt',
    'file:///books/c.epub',
  ]);
  assert.deepEqual(extractSystemFileOpenUris(undefined, {
    'ability.params.stream': ['1', '2', '3', '4'],
  }, 2), ['1', '2']);
});

test('parseReaderShortcutAction admits only documented shortcut actions', () => {
  assert.equal(parseReaderShortcutAction({ readerShortcutAction: 'continueReading' as unknown as Object }), 'continueReading');
  assert.equal(parseReaderShortcutAction({ readerShortcutAction: 'search' as unknown as Object }), 'search');
  assert.equal(parseReaderShortcutAction({ readerShortcutAction: 'importLocal' as unknown as Object }), 'importLocal');
  assert.equal(parseReaderShortcutAction({ readerShortcutAction: 'unknown' as unknown as Object }), undefined);
  assert.equal(parseReaderShortcutAction(undefined), undefined);
});

test('ReaderContinuationState round-trips valid continuation payloads and rejects invalid data', () => {
  ReaderContinuationState.clear();
  const emptyParam: Record<string, Object> = {};
  assert.equal(ReaderContinuationState.writeToWantParam(emptyParam), false);

  ReaderContinuationState.setActive({
    version: 1,
    sourceId: 'local',
    bookId: 'book-42',
    chapterIndex: 7,
    bookTitle: '百年孤独',
    bookAuthor: '马尔克斯',
  });
  const wantParam: Record<string, Object> = {};
  assert.equal(ReaderContinuationState.writeToWantParam(wantParam), true);

  assert.equal(ReaderContinuationState.stageFromWant(wantParam), true);
  assert.deepEqual(ReaderContinuationState.consumeIncoming(), {
    version: 1,
    sourceId: 'local',
    bookId: 'book-42',
    chapterIndex: 7,
    bookTitle: '百年孤独',
    bookAuthor: '马尔克斯',
  });
  assert.equal(ReaderContinuationState.peekIncoming(), undefined);

  assert.equal(parseReaderContinuationPayload('not-json'), undefined);
  assert.equal(parseReaderContinuationPayload(serializeReaderContinuationPayload({
    version: 1,
    sourceId: '',
    bookId: 'b',
    bookTitle: 't',
  })), undefined);
  ReaderContinuationState.clear();
});
