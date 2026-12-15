import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ReaderCoreRequestError } from '../../entry/vendor/core-harmony/sdk/reader_core.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { CORE_CYCLING_PAGE_AUTHORITY, CORE_INPUT_RULE_AUTHORITY } from '../helpers/search-page-dispatch.ts';

const baseUrl = 'https://isolated.example.test';

async function withSource(sourceId: string, pages: string,
  run: (cli: Awaited<ReturnType<typeof createRealCoreCliRuntime>>) => Promise<void>) {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-search-page-'));
  try {
    const cli = await createRealCoreCliRuntime({ dataDirectory, freshStorageFormat: 'library50' });
    try {
      await cli.request('source.import', {
        sourceId, baseUrl,
        bookSource: {
          bookSourceName: 'test', bookSourceUrl: baseUrl,
          enabled: true, bookSourceType: 0,
          searchUrl: '/search?q={{key}}&p=' + pages,
          ruleSearch: { bookList: '$.books[*]', name: '$.name', bookUrl: '$.url', author: '$.author' },
        },
      });
      await run(cli);
    } finally {
      await cli.close();
    }
  } finally {
    await rm(dataDirectory, { recursive: true, force: true });
  }
}

test('real Core reproduces the cyclic request and distinct response fingerprints used by the Host', async () => {
  const { sourceId, keyword, pages } = CORE_CYCLING_PAGE_AUTHORITY;
  assert.equal(pages.length, 3);
  await withSource(sourceId, '<1,2,1,4>', async cli => {
    for (const [index, expected] of pages.entries()) {
      const page = index + 1;
      // The response fingerprint covers the original bytes, including whitespace.
      const searchResponse = `{"books": [{"name": "book${page}", "url": "/b${page}", "author": "W"}]}`;
      const result = await cli.request('book.search', { sourceId, keyword, pageReceipt: true, page, searchResponse });
      assert.equal(result.protocolVersion, 1);
      assert.deepEqual(result.data, expected, `page ${page}`);
    }
  });
});

test('real Core reproduces default, explicit and rejected page requests used by the Host', async () => {
  const samples = CORE_INPUT_RULE_AUTHORITY;
  const searchResponse = '{"books": [{"name": "Book", "url": "/b", "author": "Writer"}]}';
  await withSource(samples.sourceId, '{{page}}', async cli => {
    for (const [request, expected] of [
      [samples.missingPageRequest, samples.defaultedPageResult],
      [samples.zeroPageRequest, samples.defaultedPageResult],
      [samples.explicitPageTwoRequest, samples.explicitPageTwoResult],
    ] as const) {
      const actual = await cli.request('book.search', { ...request, searchResponse });
      assert.equal(actual.protocolVersion, expected.protocolVersion);
      assert.deepEqual(actual.data, expected.data);
    }
    for (const [request, expected] of [
      [samples.stringPageRequest, samples.stringPageError],
      [samples.outOfU32PageRequest, samples.outOfU32PageError],
      [samples.wrongVersionRequest, samples.wrongVersionError],
    ] as const) {
      await assert.rejects(cli.request('book.search', { ...request, searchResponse }), (error: unknown) => {
        assert.ok(error instanceof ReaderCoreRequestError);
        assert.equal(error.event.protocolVersion, expected.protocolVersion);
        assert.deepEqual(error.event.error, expected.error);
        return true;
      });
    }
  });
});
