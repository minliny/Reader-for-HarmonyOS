import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  executeBrowserInteractiveCapability,
  executeCaptchaVerifyCapability,
  resolveInteractiveProfileId,
} from '../../entry/src/main/ets/app/InteractiveHostCapabilityAdapter.ts';
import type { ReaderRuntimeOwner } from '../../entry/src/main/ets/app/ReaderRuntimeOwner.ts';
import { SearchGateway, type SearchSource } from '../../entry/src/main/ets/features/search/application/SearchGateway.ts';

const fixture = JSON.parse(readFileSync(new URL('./rpc-projections.json', import.meta.url), 'utf8'));

test('resolveInteractiveProfileId falls back from profileId -> sourceId -> hostname -> interactive-default', () => {
  assert.equal(
    resolveInteractiveProfileId({ profileId: '  custom-profile  ', sourceId: 'src-1' }, 'https://example.com/login'),
    'custom-profile',
  );
  assert.equal(
    resolveInteractiveProfileId({ sourceId: 'src-1' }, 'https://example.com/login'),
    'src-1',
  );
  assert.equal(
    resolveInteractiveProfileId({}, 'https://Example.COM:8443/login', (raw) => new URL(raw).hostname),
    'interactive:example.com',
  );
  assert.equal(
    resolveInteractiveProfileId({}, 'not-a-valid-url', () => {
      throw new Error('bad url');
    }),
    'interactive-default',
  );
});

test('browser.interactive consumes Core authoritative request and returns strict HostBrowserInteractiveResponse shape', async () => {
  const coreBrowser = fixture.hostCapabilities.browserInteractive;
  const calls: Array<{ url: string; profileId: string; title: string; requestId?: number }> = [];
  const response = await executeBrowserInteractiveCapability(
    coreBrowser.params,
    42,
    async (targetUrl, profileId, title, requestId) => {
      calls.push({ url: targetUrl, profileId, title, requestId });
      return {
        value: '<html>ok</html>',
        title: 'Ignored Title',
        finalUrl: coreBrowser.response.finalUrl,
      };
    },
    (raw) => new URL(raw).hostname,
  );

  assert.deepEqual(calls, [{
    url: coreBrowser.params.url,
    profileId: coreBrowser.params.profileId,
    title: coreBrowser.params.title,
    requestId: 42,
  }]);
  assert.deepEqual(response, coreBrowser.response);

  // URL without profileId is trimmed once and derives fallback profile.
  const untrimmedCalls: Array<{ url: string; profileId: string }> = [];
  await executeBrowserInteractiveCapability(
    { url: '  https://books.example.test/verify  ', title: '验证' },
    43,
    async (targetUrl, profileId) => {
      untrimmedCalls.push({ url: targetUrl, profileId });
      return { finalUrl: 'https://books.example.test/done' };
    },
    (raw) => new URL(raw).hostname,
  );
  assert.deepEqual(untrimmedCalls, [{
    url: 'https://books.example.test/verify',
    profileId: 'interactive:books.example.test',
  }]);
});

test('browser.interactive rejects blank url', async () => {
  await assert.rejects(
    () => executeBrowserInteractiveCapability({ url: '   ' }, 1, async () => ({})),
    /browser\.interactive requires url/,
  );
});

test('interactive browser and CAPTCHA forward only bounded, approved HTTP dependencies', async () => {
  const approved = ['https://cdn.example.test/challenge.js', 'http://sso.example.test:8080/submit', 'https://login.example.test./style.css'];
  const subresourceUrls = [
    '  HTTPS://CDN.example.test:443/challenge.js  ', approved[0], approved[1], 18,
    'file:///private', 'https://', 'http://127.0.0.1/x', 'https://[::1]/x', 'http://192.168.1.1/x',
    'https://login.localhost./x', 'http://printer.local/x', 'http://0x7f000001/x',
    'https://%31%32%37.0.0.1/x', 'https://example.test:99999/x', 'https://example.test\\@127.0.0.1/x',
    approved[2], 'https://outside-limit.example.test/x',
  ];
  const target = 'https://login.example.test/challenge';
  const params = { url: target, subresourceUrls };
  for (const execute of [executeBrowserInteractiveCapability, executeCaptchaVerifyCapability]) {
    let calls = 0;
    await execute(params, 42, async (url, profileId, _title, requestId, urls) => {
      calls += 1;
      assert.equal(url, target);
      assert.equal(profileId, 'interactive:login.example.test');
      assert.equal(requestId, 42);
      assert.deepEqual(urls, approved);
      return { code: '123456' };
    });
    assert.equal(calls, 1);
  }
});

test('captcha.verify consumes Core authoritative imageUrl, returns strict { code }, and rejects outerHTML-only value', async () => {
  const coreCaptcha = fixture.hostCapabilities.captchaVerify;
  const calls: Array<{ url: string; profileId: string; title: string; requestId?: number }> = [];
  const response = await executeCaptchaVerifyCapability(
    coreCaptcha.params,
    99,
    async (imageUrl, profileId, title, requestId) => {
      calls.push({ url: imageUrl, profileId, title, requestId });
      return {
        code: `  ${coreCaptcha.response.code}  `,
        finalUrl: 'https://captcha.example.test/done',
      };
    },
    (raw) => new URL(raw).hostname,
  );

  assert.deepEqual(calls, [{
    url: coreCaptcha.params.imageUrl,
    profileId: coreCaptcha.params.profileId,
    title: '验证码',
    requestId: 99,
  }]);
  assert.deepEqual(response, coreCaptcha.response);

  // Must reject ArkWeb outerHTML responses that omit an explicit `code` string.
  await assert.rejects(
    () => executeCaptchaVerifyCapability(
      { imageUrl: '  https://captcha.example.test/challenge.png  ' },
      100,
      async () => ({ value: '<html><body>captcha</body></html>', finalUrl: 'https://captcha.example.test/challenge.png' }),
    ),
    /captcha\.verify requires explicit user code input/,
  );
});

test('SearchGateway decodes Core authoritative searchPageReceipt payload cleanly', async () => {
  const rawSearch = fixture.searchPageReceipt;
  const source: SearchSource = {
    sourceId: rawSearch.sourceId,
    sourceVersion: rawSearch.sourceVersion,
    name: rawSearch.sourceId,
    enabled: true,
    category: 'novel',
  };
  const owner = {
    async request(method: string, params: Record<string, unknown>) {
      assert.equal(method, 'book.search');
      assert.equal(params.pageReceipt, true);
      assert.equal(params.expectedSourceVersion, rawSearch.sourceVersion);
      return { data: rawSearch };
    },
    supportsCoreCapability(capability: string) {
      return capability === 'book.search.page-receipt.v1';
    },
  } as unknown as ReaderRuntimeOwner;
  const outcome = await new SearchGateway(owner).searchBySource(source, 'Fixture novel', () => true, 'fixture-query');
  assert.equal(outcome.ok, true);
  if (outcome.ok) {
    assert.equal(outcome.results.length, 1);
    assert.deepEqual(outcome.pageReceipt, {
      sourceId: rawSearch.sourceId,
      sourceVersion: rawSearch.sourceVersion,
      query: 'Fixture novel',
      requestedPage: 1,
      state: 'next',
      nextPage: 2,
      reason: undefined,
      requestFingerprint: rawSearch.pageReceipt.requestFingerprint,
      responseFingerprint: rawSearch.pageReceipt.responseFingerprint,
      candidateFingerprint: rawSearch.pageReceipt.candidateFingerprint,
    });
  }
});
