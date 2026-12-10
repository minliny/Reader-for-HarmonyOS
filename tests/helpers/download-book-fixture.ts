import assert from 'node:assert/strict';
import type { createRealCoreCliRuntime } from './real-core-cli-runtime.ts';

type Runtime = Awaited<ReturnType<typeof createRealCoreCliRuntime>>;

export async function importDownloadSource(cli: Runtime, sourceId: string, bookSourceType: number | null = 0): Promise<void> {
  const baseUrl = `https://example.test/${sourceId}`;
  await cli.request('source.import', {
    sourceId,
    baseUrl,
    bookSource: {
      bookSourceName: 'Plain Text Source',
      bookSourceUrl: baseUrl,
      bookSourceType,
      ruleToc: { chapterList: 'ol li', chapterName: 'a@text', chapterUrl: 'a@href' },
      ruleContent: { content: 'article@text' },
    },
  });
}

export function downloadChapterUrl(bookId: string, index: number): string {
  return `https://example.test/${bookId}/chapter/${index}`;
}

export async function installDownloadCatalog(
  cli: Runtime,
  book: { sourceId: string; bookId: string; title: string; author: string },
  count: number,
): Promise<void> {
  const { sourceId, bookId, title, author } = book;
  const bookUrl = `https://example.test/${bookId}`;
  await cli.request('book.detail', {
    sourceId, book: { bookId, title, author }, bookUrl, detailResponse: '<main>Book detail</main>',
  });
  const chapters = Array.from({ length: count }, (_, index) =>
    `<li><a href="${downloadChapterUrl(bookId, index)}">Chapter ${index}</a></li>`);
  const { data } = await cli.request('book.toc', {
    sourceId, bookId, tocUrl: bookUrl, tocResponse: `<ol>${chapters.join('')}</ol>`,
  });
  assert.equal(data['catalogInstalled'], true);
  assert.equal((data['toc'] as unknown[]).length, count);
}

export async function cacheDownloadChapter(
  cli: Runtime,
  book: { sourceId: string; bookId: string },
  chapterIndex: number,
  content: string,
): Promise<void> {
  const { sourceId, bookId } = book;
  const { data } = await cli.request('chapter.content', {
    sourceId, bookId, chapterIndex, chapterUrl: downloadChapterUrl(bookId, chapterIndex),
    chapterTitle: `Chapter ${chapterIndex}`, chapterResponse: `<article>${content}</article>`,
  });
  assert.equal(data['content'], content);
}
