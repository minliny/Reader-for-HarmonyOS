import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SearchBook } from '../../entry/src/main/ets/common/SearchContracts.ts';
import {
  resolveSearchRowCoverUrl, type SearchResultRow,
} from '../../entry/src/main/ets/features/search/presentation/SearchResults.ts';

function book(sourceId: string, coverUrl: string | undefined): SearchBook {
  return {
    sourceId,
    sourceName: sourceId,
    bookSourceUrl: `https://${sourceId}.example`,
    bookId: `book-${sourceId}`,
    detailUrl: `/book/${sourceId}`,
    searchRequestId: 'search-1',
    sourceRuleVersion: 'v1',
    category: 'novel',
    title: 'Fixture Novel',
    author: 'Fixture Author',
    coverUrl,
    variables: [],
  };
}

function row(primary: SearchBook, variants: SearchBook[]): SearchResultRow {
  return { key: 'online:fixture', book: primary, variants, inBookshelf: false };
}

test('search row cover falls back to a healthy variant when the primary cover is in the failure cache', () => {
  const primary = book('source-a', 'https://a.example/bad.jpg');
  const alternate = book('source-b', 'https://b.example/ok.jpg');
  const failed = new Set<string>(['https://a.example/bad.jpg']);
  assert.equal(resolveSearchRowCoverUrl(row(primary, [primary, alternate]), failed), 'https://b.example/ok.jpg');
});

test('search row cover skips an invalid primary and a failed first variant before choosing the second variant', () => {
  const primary = book('source-a', 'javascript:alert(1)');
  const firstVariant = book('source-b', 'https://b.example/bad.jpg');
  const secondVariant = book('source-c', 'https://c.example/ok.jpg');
  const failed = new Set<string>(['https://b.example/bad.jpg']);
  assert.equal(resolveSearchRowCoverUrl(row(primary, [primary, firstVariant, secondVariant]), failed),
    'https://c.example/ok.jpg');
});

test('search row cover is absent when every candidate cover is in the failure cache', () => {
  const primary = book('source-a', 'https://a.example/bad.jpg');
  const alternate = book('source-b', 'https://b.example/bad.jpg');
  const failed = new Set<string>(['https://a.example/bad.jpg', 'https://b.example/bad.jpg']);
  assert.equal(resolveSearchRowCoverUrl(row(primary, [primary, alternate]), failed), undefined);
});

test('search row cover keeps the healthy primary cover ahead of variants', () => {
  const primary = book('source-a', 'https://a.example/ok.jpg');
  const alternate = book('source-b', 'https://b.example/ok.jpg');
  const failed = new Set<string>(['https://b.example/ok.jpg']);
  assert.equal(resolveSearchRowCoverUrl(row(primary, [primary, alternate]), failed), 'https://a.example/ok.jpg');
});
