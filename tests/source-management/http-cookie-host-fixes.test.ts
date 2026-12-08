import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const portModules = new Map<string, string>([
  ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
  ['@ohos.security.asset', 'const enums = new Proxy({}, { get: () => new Proxy({}, { get: (_t, k) => String(k) }) }); export default new Proxy({ async query() { return []; }, async add() { globalThis.__cookieAssetWrites = (globalThis.__cookieAssetWrites || 0) + 1; }, async update() {}, async remove() {} }, { get(target, prop) { return prop in target ? target[prop] : enums[prop]; } });'],
  ['@ohos.url', `export default { URL: { parseURL(raw) { return new URL(raw); } } };`],
  ['@ohos.util', `
    export default {
      TextEncoder: class {
        encodeInto(value) { return new globalThis.TextEncoder().encode(value); }
      },
      TextDecoder: {
        create(encoding = 'utf-8', options = {}) {
          const dec = new globalThis.TextDecoder(encoding, options);
          return { decodeToString(bytes) { return dec.decode(bytes); } };
        },
      },
      Base64Helper: class {
        encodeToStringSync(bytes) { return Buffer.from(bytes).toString('base64'); }
        decodeSync(text) { return Uint8Array.from(Buffer.from(text, 'base64')); }
      },
    };
  `],
  ['@ohos.net.http', 'export default { RequestMethod: { GET: "GET", POST: "POST", HEAD: "HEAD", OPTIONS: "OPTIONS", PUT: "PUT", DELETE: "DELETE", TRACE: "TRACE", CONNECT: "CONNECT" } };'],
  ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
]);

const hooks = registerStrictHarmonyHooks({
  specifiers: portModules,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { buildResponse } = await import('../../entry/src/main/ets/platform/network/HttpExecuteCodec.ts');
const { CookieSessionStore } = await import('../../entry/src/main/ets/platform/network/CookieSessionStore.ts');
const { SourceHttpTransportError, isProxyTransportFailureCode } = await import('../../entry/src/main/ets/platform/network/HttpExecuteModels.ts');
hooks.deregister();

test('SourceHttpTransportError classifies RCP transient and proxy failure codes consistently', () => {
  for (const code of [1007900005, 1007900006, 1007900007, 1007900028, 1007900052, 1007900055, 1007900056, 1007900097, 1007900999]) {
    assert.equal(new SourceHttpTransportError('rcp err', code).retryable, true, `RCP ${code} retryable`);
  }
  for (const code of [2300005, 2300007, 2300097, 1007900005, 1007900007, 1007900097]) {
    assert.equal(isProxyTransportFailureCode(code), true, `proxy ${code}`);
  }
  assert.equal(isProxyTransportFailureCode(2300028), false);
});

test('HttpExecuteCodec binarySink accepts non-2xx HTML/XML error payloads while rejecting 200 text/html', () => {
  const errBytes = new Uint8Array(Buffer.from('<Error>Denied</Error>', 'utf8'));
  const sink403: { maxBytes: number; response?: { status: number; bytes: Uint8Array } } = { maxBytes: 1024 };
  buildResponse(
    {
      status: 403,
      headers: { 'content-type': 'application/xml; charset=utf-8' },
      rawHeaders: { 'content-type': 'application/xml; charset=utf-8' },
      bytes: errBytes,
    },
    'https://cdn.example/img/1.webp',
    [],
    [],
    null,
    undefined,
    sink403,
  );
  assert.equal(sink403.response?.status, 403);
  assert.deepEqual(sink403.response?.bytes, errBytes);

  const sink200: { maxBytes: number } = { maxBytes: 1024 };
  assert.throws(
    () => buildResponse(
      {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        rawHeaders: { 'content-type': 'text/html; charset=utf-8' },
        bytes: new Uint8Array(Buffer.from('<html>blocked</html>', 'utf8')),
      },
      'https://cdn.example/img/1.webp',
      [],
      [],
      null,
      undefined,
      sink200,
    ),
    /binary consumer requires a binary content type/,
  );
});

test('CookieSessionStore clamps non-PSL parent domains strictly to request host and skips unsafe cookie names', async () => {
  const store = CookieSessionStore.instance;
  const sessionId = `src-cookie-test-${Date.now()}`;
  try {
    const stored = await store.storeResponseCookies(
      sessionId,
      'https://m.example.com/book/1',
      [
        'bad name=ignored; Path=/',
        'sid=abc123; Domain=.example.com; Path=/; HttpOnly',
        'publicSuffix=nope; Domain=.com; Path=/',
        'foreign=nope; Domain=evil.test; Path=/',
        'ok=yes; Path=/',
      ],
    );
    // Only non-HttpOnly valid cookies are exposed in observedCookies.
    assert.deepEqual(stored.map((c) => [c.name, c.value]), [['ok', 'yes']]);

    const sameHostHeader = await store.cookieHeader(sessionId, 'https://m.example.com/chapter/2');
    assert.match(sameHostHeader, /(^|;\s*)sid=abc123\b/);
    assert.match(sameHostHeader, /(^|;\s*)ok=yes\b/);

    // Clamped host-only cookie must never leak to sibling subdomains.
    const siblingHeader = await store.cookieHeader(sessionId, 'https://other.example.com/chapter/2');
    assert.equal(siblingHeader, '');
  } finally {
    await store.clearSession(sessionId);
  }
});

test('H-4167-2: CookieSessionStore.flushPendingPersist immediately persists debounced cookies before 1500ms timer', async () => {
  const store = CookieSessionStore.instance;
  const sessionId = `src-cookie-flush-${Date.now()}`;
  const g = globalThis as { __cookieAssetWrites?: number };
  try {
    const writesBefore = g.__cookieAssetWrites ?? 0;
    await store.storeResponseCookies(
      sessionId,
      'https://m.example.com/login',
      ['auth=token123; Max-Age=3600; Path=/; HttpOnly'],
    );
    // Debounce timer has not fired yet -> no immediate AssetStore write.
    assert.equal(g.__cookieAssetWrites ?? 0, writesBefore);
    await store.flushPendingPersist();
    assert.ok((g.__cookieAssetWrites ?? 0) > writesBefore);
  } finally {
    await store.clearSession(sessionId);
    await store.flushPendingPersist();
  }
});
