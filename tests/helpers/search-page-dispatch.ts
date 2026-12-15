type AuthoritativePageReceipt = {
  candidateFingerprint: string;
  nextPage?: number;
  query: string;
  requestFingerprint?: string;
  requestedPage: number;
  responseFingerprint: string;
  sourceId: string;
  sourceVersion: string;
  state: 'next' | 'end' | 'unknown';
  reason?: string;
};

type AuthoritativePageData = {
  books: Array<{ author: string; bookId: string; title: string; variables: Record<string, string> }>;
  contentKind: string;
  pageReceipt: AuthoritativePageReceipt;
  sourceId: string;
  sourceVersion: string;
};

type AuthoritativeCoreResult = { type: 'result'; protocolVersion: number; requestId: number; data: AuthoritativePageData };
type AuthoritativeCoreError = {
  type: 'error';
  protocolVersion: number;
  requestId: number;
  error: { code: string; message: string; retryable: boolean; details: Record<string, unknown> };
};

/**
 * Authoritative Core page receipts from real reader-cli dispatch (Core gitCommit
 * 40a5df302d78f0e22271457843f06df2aa392071, buildId d9631784408248e4a1676201cc2f067a752c2b2615ca3ff7e06167c4675e0d78,
 * gitDirty=false, freshStorageFormat library50, keyword 'fiction', sourceId 'b',
 * baseUrl https://isolated.example.test, searchUrl '/search?q={{key}}&p=<1,2,1,4>',
 * ruleSearch {bookList:'$.books[*]', name:'$.name', bookUrl:'$.url', author:'$.author'}).
 * Synthetic searchResponse per page: page 1 {"books": [{"name": "book1", "url": "/b1", "author": "W"}]},
 * page 2 book2/b2, page 3 book3/b3. The two source definitions also include
 * bookSourceName 'test', enabled true and bookSourceType 0.
 * See search-page-dispatch-core.test.ts for the real CLI replay.
 */
export const CORE_CYCLING_PAGE_AUTHORITY: {
  buildIdentity: { gitCommit: string; buildId: string; gitDirty: boolean };
  sourceId: string;
  keyword: string;
  pages: AuthoritativePageData[];
} = {
  buildIdentity: {
    gitCommit: '40a5df302d78f0e22271457843f06df2aa392071',
    buildId: 'd9631784408248e4a1676201cc2f067a752c2b2615ca3ff7e06167c4675e0d78',
    gitDirty: false,
  },
  sourceId: 'b',
  keyword: 'fiction',
  pages: [
    {
      books: [{
        author: 'W', bookId: 'https://isolated.example.test/b1', title: 'book1',
        variables: { 'book.author': 'W', 'book.name': 'book1', 'searchUrl': 'https://isolated.example.test' },
      }],
      contentKind: 'text',
      pageReceipt: {
        candidateFingerprint: 'd6d2d15f215d0c1c9f595e000c7da8f51aa9b708619324bc911ff52fec32a1eb',
        nextPage: 2,
        query: 'fiction',
        requestFingerprint: '49b0eb80cc86b0a4692aa2ec3ee070bc9b944bd037330145e5faa1de6248043d',
        requestedPage: 1,
        responseFingerprint: 'a31668b1083c9e449ac326e0a2313103a6f2beb19c0ade145a6e93f2387d8e39',
        sourceId: 'b',
        sourceVersion: '1b0ccda9fefe1fcd3ddc2be9d112138230b269c1dcf4f82f24fc7ebc7ddb4a7f',
        state: 'next',
      },
      sourceId: 'b',
      sourceVersion: '1b0ccda9fefe1fcd3ddc2be9d112138230b269c1dcf4f82f24fc7ebc7ddb4a7f',
    },
    {
      books: [{
        author: 'W', bookId: 'https://isolated.example.test/b2', title: 'book2',
        variables: { 'book.author': 'W', 'book.name': 'book2', 'searchUrl': 'https://isolated.example.test' },
      }],
      contentKind: 'text',
      pageReceipt: {
        candidateFingerprint: 'fbef46a71bf9b2392dd8c07d1485aeee6d699677fcf60c3d1c09e6a3e28ce97f',
        nextPage: 3,
        query: 'fiction',
        requestFingerprint: '6f9ea73aa763cc4260354f5cd4e03855daee56da7c27c60f915ac088addfbf3a',
        requestedPage: 2,
        responseFingerprint: '67d226c2ee66b3e0b63c8f4c83f376441e7370f900c7ac796782d1caf029ab3f',
        sourceId: 'b',
        sourceVersion: '1b0ccda9fefe1fcd3ddc2be9d112138230b269c1dcf4f82f24fc7ebc7ddb4a7f',
        state: 'next',
      },
      sourceId: 'b',
      sourceVersion: '1b0ccda9fefe1fcd3ddc2be9d112138230b269c1dcf4f82f24fc7ebc7ddb4a7f',
    },
    {
      books: [{
        author: 'W', bookId: 'https://isolated.example.test/b3', title: 'book3',
        variables: { 'book.author': 'W', 'book.name': 'book3', 'searchUrl': 'https://isolated.example.test' },
      }],
      contentKind: 'text',
      pageReceipt: {
        candidateFingerprint: 'dc3389ea17652d3061dbf5a3fbe07ec35c17a5495d3865750e1eb8e03633a5b1',
        nextPage: 4,
        query: 'fiction',
        requestFingerprint: '49b0eb80cc86b0a4692aa2ec3ee070bc9b944bd037330145e5faa1de6248043d',
        requestedPage: 3,
        responseFingerprint: 'fcad00b56b67050177eb008188bc08a2aef3ed9b6adebcc6427fdf815a94ba12',
        sourceId: 'b',
        sourceVersion: '1b0ccda9fefe1fcd3ddc2be9d112138230b269c1dcf4f82f24fc7ebc7ddb4a7f',
        state: 'next',
      },
      sourceId: 'b',
      sourceVersion: '1b0ccda9fefe1fcd3ddc2be9d112138230b269c1dcf4f82f24fc7ebc7ddb4a7f',
    },
  ],
};

/**
 * Authoritative Core book.search input samples from the same real reader-cli dispatch
 * (Core 40a5df302d..., buildId d96317844082..., gitDirty=false; freshStorageFormat library50,
 * sourceId 'a', baseUrl https://isolated.example.test, searchUrl '/search?q={{key}}&p={{page}}',
 * keyword 'fiction', pageReceipt true, synthetic searchResponse
 * {"books": [{"name": "Book", "url": "/b", "author": "Writer"}]}). These are Core's actual
 * responses, not a Host fixture: missing page and page 0 return requestedPage 1; page 2 returns
 * requestedPage 2; string page and 4294967296 are rejected as INVALID_PARAMS; a wrong
 * expectedSourceVersion is rejected with details.reason sourceVersionDrift.
 */
export const CORE_INPUT_RULE_AUTHORITY: {
  buildIdentity: { gitCommit: string; buildId: string; gitDirty: boolean };
  sourceId: string;
  sourceVersion: string;
  missingPageRequest: Record<string, unknown>;
  zeroPageRequest: Record<string, unknown>;
  explicitPageTwoRequest: Record<string, unknown>;
  stringPageRequest: Record<string, unknown>;
  outOfU32PageRequest: Record<string, unknown>;
  wrongVersionRequest: Record<string, unknown>;
  defaultedPageResult: AuthoritativeCoreResult;
  explicitPageTwoResult: AuthoritativeCoreResult;
  stringPageError: AuthoritativeCoreError;
  outOfU32PageError: AuthoritativeCoreError;
  wrongVersionError: AuthoritativeCoreError;
} = {
  buildIdentity: CORE_CYCLING_PAGE_AUTHORITY.buildIdentity,
  sourceId: 'a',
  sourceVersion: '8aba31390be918a753e50228e0b25841de3b88492337eab180672a9cd9a502d9',
  missingPageRequest: { sourceId: 'a', keyword: 'fiction', pageReceipt: true },
  zeroPageRequest: { sourceId: 'a', keyword: 'fiction', pageReceipt: true, page: 0 },
  explicitPageTwoRequest: { sourceId: 'a', keyword: 'fiction', pageReceipt: true, page: 2 },
  stringPageRequest: { sourceId: 'a', keyword: 'fiction', pageReceipt: true, page: '2' },
  outOfU32PageRequest: { sourceId: 'a', keyword: 'fiction', pageReceipt: true, page: 4294967296 },
  wrongVersionRequest: {
    sourceId: 'a', keyword: 'fiction', pageReceipt: true, page: 2, expectedSourceVersion: 'wrong',
  },
  defaultedPageResult: {
    type: 'result', protocolVersion: 1, requestId: 1,
    data: {
      books: [{
        author: 'Writer', bookId: 'https://isolated.example.test/b', title: 'Book',
        variables: { 'book.author': 'Writer', 'book.name': 'Book', 'searchUrl': 'https://isolated.example.test' },
      }],
      contentKind: 'text',
      pageReceipt: {
        candidateFingerprint: '48c05bddf643c835f09859117c9f4e72cb3583f5f72ec6cf12310c7f9cec7558',
        nextPage: 2,
        query: 'fiction',
        requestFingerprint: '49b0eb80cc86b0a4692aa2ec3ee070bc9b944bd037330145e5faa1de6248043d',
        requestedPage: 1,
        responseFingerprint: '715282710cc2420837c4847f39be1a46418c75cd2c7644b82d27bf75f437c2be',
        sourceId: 'a',
        sourceVersion: '8aba31390be918a753e50228e0b25841de3b88492337eab180672a9cd9a502d9',
        state: 'next',
      },
      sourceId: 'a',
      sourceVersion: '8aba31390be918a753e50228e0b25841de3b88492337eab180672a9cd9a502d9',
    },
  },
  explicitPageTwoResult: {
    type: 'result', protocolVersion: 1, requestId: 1,
    data: {
      books: [{
        author: 'Writer', bookId: 'https://isolated.example.test/b', title: 'Book',
        variables: { 'book.author': 'Writer', 'book.name': 'Book', 'searchUrl': 'https://isolated.example.test' },
      }],
      contentKind: 'text',
      pageReceipt: {
        candidateFingerprint: '48c05bddf643c835f09859117c9f4e72cb3583f5f72ec6cf12310c7f9cec7558',
        nextPage: 3,
        query: 'fiction',
        requestFingerprint: '6f9ea73aa763cc4260354f5cd4e03855daee56da7c27c60f915ac088addfbf3a',
        requestedPage: 2,
        responseFingerprint: '715282710cc2420837c4847f39be1a46418c75cd2c7644b82d27bf75f437c2be',
        sourceId: 'a',
        sourceVersion: '8aba31390be918a753e50228e0b25841de3b88492337eab180672a9cd9a502d9',
        state: 'next',
      },
      sourceId: 'a',
      sourceVersion: '8aba31390be918a753e50228e0b25841de3b88492337eab180672a9cd9a502d9',
    },
  },
  stringPageError: {
    type: 'error', protocolVersion: 1, requestId: 1,
    error: {
      code: 'INVALID_PARAMS', message: 'invalid params for book.search', retryable: false,
      details: { method: 'book.search', source: 'invalid type: string "2", expected u32' },
    },
  },
  outOfU32PageError: {
    type: 'error', protocolVersion: 1, requestId: 1,
    error: {
      code: 'INVALID_PARAMS', message: 'invalid params for book.search', retryable: false,
      details: { method: 'book.search', source: 'invalid value: integer `4294967296`, expected u32' },
    },
  },
  wrongVersionError: {
    type: 'error', protocolVersion: 1, requestId: 1,
    error: {
      code: 'INVALID_PARAMS', message: 'book source version changed for a', retryable: false,
      details: {
        actualSourceVersion: '8aba31390be918a753e50228e0b25841de3b88492337eab180672a9cd9a502d9',
        expectedSourceVersion: 'wrong',
        reason: 'sourceVersionDrift',
        sourceId: 'a',
      },
    },
  },
};
