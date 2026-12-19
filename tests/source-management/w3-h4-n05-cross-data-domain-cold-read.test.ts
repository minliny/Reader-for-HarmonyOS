import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { test } from 'node:test';
import { createStrictHarmonyFsStub } from '../helpers/atomic-file-fs-stub.ts';
import {
  STRICT_ARKTS_UTIL_STUB,
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type StubCookieRecord = {
  name: string;
  value: string;
  domain: string;
  path: string;
  isSecure: boolean;
  isHttpOnly: boolean;
  isSessionCookie: boolean;
  expiresDate: string;
  samesitePolicy: number;
};

type StubConfigCookieCall = {
  url: string;
  value: string;
  incognito?: boolean;
  includeHttpOnly?: boolean;
};

const state = {
  cookies: [] as StubCookieRecord[],
  beforeAssetWrite: undefined as undefined | ((alias: string) => Promise<void>),
  cookieHeaderSync: '',
  configCookieCalls: [] as StubConfigCookieCall[],
  clearAllCookiesCalls: 0,
  fetchAllCookiesCalls: 0,
  fetchCookieSyncCalls: 0,
  htmlResult: JSON.stringify('<html><body>ok</body></html>'),
  pageTitle: 'Normal Page',
  pageUrl: 'https://source.example/chapter',
  navigation: new EventEmitter(),
  fetchAllCookiesImpl: undefined as undefined | (() => Promise<StubCookieRecord[]>),
  runJavaScriptImpl: undefined as undefined | ((script: string) => Promise<string>),
  getUrlImpl: undefined as undefined | (() => string),
  httpRequests: [] as Array<{ url: string; method: string; headers: Record<string, string> }>,
};
(globalThis as Record<string, unknown>).__w3h4N05CookieState = state;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.file.fs': createStrictHarmonyFsStub(),
    '@ohos.security.asset': `
      const enums = new Proxy({}, { get: () => new Proxy({}, { get: (_t, k) => String(k) }) });
      const records = new Map();
      const aliasOf = (map) => Buffer.from(map.get('ALIAS')).toString('utf8');
      export default new Proxy({
        async query(map) {
          const val = records.get(aliasOf(map));
          if (!val) return [];
          return [new Map([['SECRET', val]])];
        },
        async add(map) {
          await globalThis.__w3h4N05CookieState.beforeAssetWrite?.(aliasOf(map));
          records.set(aliasOf(map), new Uint8Array(map.get('SECRET')));
        },
        async update() {},
        async remove(map) {
          records.delete(aliasOf(map));
        },
      }, { get(t, p) { return p in t ? t[p] : enums[p]; } });
    `,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.systemDateTime': 'export default { TimeType: { ACTIVE: 1 }, getUptime() { return 1000; } };',
    '@ohos.web.netErrorList': 'export const WebNetErrorList = { ERR_ABORTED: -3, ERR_PROXY_CONNECTION_FAILED: -130, ERR_TUNNEL_CONNECTION_FAILED: -111, ERR_PROXY_AUTH_UNSUPPORTED: -115, ERR_PROXY_AUTH_REQUESTED: -127, ERR_MANDATORY_PROXY_CONFIGURATION_FAILED: -131, ERR_PROXY_CERTIFICATE_INVALID: -136, ERR_HTTPS_PROXY_TUNNEL_RESPONSE_REDIRECT: -140, ERR_UNABLE_TO_REUSE_CONNECTION_FOR_PROXY_AUTH: -170, ERR_UNEXPECTED_PROXY_AUTH: -323, ERR_PROXY_AUTH_REQUESTED_WITH_NO_CONNECTION: -364, ERR_PROXY_HTTP_1_1_REQUIRED: -365, ERR_CERT_COMMON_NAME_INVALID: -200, ERR_CERT_END: -219, ERR_SSL_PROTOCOL_ERROR: -107, ERR_SSL_VERSION_OR_CIPHER_MISMATCH: -113, ERR_BAD_SSL_CLIENT_AUTH_CERT: -117, ERR_SSL_CLIENT_AUTH_CERT_NEEDED: -110, ERR_FAILED: -2 };',
    '@ohos.web.webview': `
      const s = globalThis.__w3h4N05CookieState;
      export default {
        WebHttpCookieSameSitePolicy: { STRICT: 0, LAX: 1, NONE: 2 },
        WebCookieManager: {
          clearAllCookiesSync() {
            s.clearAllCookiesCalls += 1;
            s.cookies = [];
            s.cookieHeaderSync = '';
          },
          configCookieSync(url, value, incognito, includeHttpOnly) {
            s.configCookieCalls.push({ url, value, incognito, includeHttpOnly });
          },
          fetchCookieSync() {
            s.fetchCookieSyncCalls += 1;
            return s.cookieHeaderSync;
          },
          fetchAllCookies() {
            s.fetchAllCookiesCalls += 1;
            if (typeof s.fetchAllCookiesImpl === 'function') {
              return s.fetchAllCookiesImpl();
            }
            return Promise.resolve(s.cookies);
          },
        },
        ProxyConfig: class { insertDirectRule() {} },
        ProxyController: {
          applyProxyOverride(_c, cb) { cb?.(); },
          removeProxyOverride(cb) { cb?.(); },
        },
        WebviewController: class {
          loadUrl(url, headers) {
            s.pageUrl = url;
            s.navigation.emit('loadUrl', url, headers);
          }
          loadData(body) { s.navigation.emit('loadData', body); }
          runJavaScript(script) {
            if (typeof s.runJavaScriptImpl === 'function') {
              return s.runJavaScriptImpl(script);
            }
            return Promise.resolve(s.htmlResult);
          }
          getUrl() {
            if (typeof s.getUrlImpl === 'function') {
              return s.getUrlImpl();
            }
            return s.pageUrl;
          }
          getTitle() { return s.pageTitle; }
          stop() {}
          accessBackward() { return false; }
          accessForward() { return false; }
          static setHostIP() {}
          static clearHostIP() {}
        },
      };
    `,
    '@kit.RemoteCommunicationKit': `
      const s = globalThis.__w3h4N05CookieState;
      class MockRequest {
        constructor(url, method, headers, content) {
          this.url = url;
          this.method = method;
          this.headers = headers || {};
          this.content = content;
          this.configuration = {};
        }
      }
      export const rcp = {
        Request: MockRequest,
        createSession() {
          return {
            async fetch(req) {
              s.httpRequests.push({
                url: req.url,
                method: req.method,
                headers: { ...(req.headers || {}) },
              });
              const body = new TextEncoder().encode('<html>next-hop-ok</html>').buffer;
              return { statusCode: 200, headers: { 'content-type': 'text/html' }, body };
            },
            cancel() {},
            close() {},
          };
        },
      };
    `,
    './NetworkRoutePolicy': `
      export class NetworkEnvironmentError extends Error {
        constructor(kind, message) { super(message); this.kind = kind; }
        static fromPlatform(_kind, message) { return new NetworkEnvironmentError('dns', message); }
      }
      export function registerNetworkMetadataInvalidatedListener() { return () => {}; }
      export async function prepareNetworkTarget(rawUrl) {
        const host = new URL(rawUrl).hostname;
        return { route: 'direct', host, port: 443, addresses: ['93.184.216.34'] };
      }
    `,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { ArkWebExecutor } = await import('../../entry/src/main/ets/platform/network/ArkWebExecutor.ts');
const { CookieSessionStore } = await import('../../entry/src/main/ets/platform/network/CookieSessionStore.ts');
const { HttpExecuteHost } = await import('../../entry/src/main/ets/platform/network/HttpExecuteHost.ts');
hooks.deregister();

type ExecutorInstance = InstanceType<typeof ArkWebExecutor>;
type Surface = Parameters<ExecutorInstance['attachController']>[0];

function resetState(): void {
  state.cookies = [];
  state.beforeAssetWrite = undefined;
  state.cookieHeaderSync = '';
  state.configCookieCalls = [];
  state.clearAllCookiesCalls = 0;
  state.fetchAllCookiesCalls = 0;
  state.fetchCookieSyncCalls = 0;
  state.htmlResult = JSON.stringify('<html><body>ok</body></html>');
  state.pageTitle = 'Normal Page';
  state.pageUrl = 'https://source.example/chapter';
  state.fetchAllCookiesImpl = undefined;
  state.runJavaScriptImpl = undefined;
  state.getUrlImpl = undefined;
  state.httpRequests = [];
}

function makeBrowserCookie(value: string): StubCookieRecord {
  return {
    name: 'sid',
    value,
    domain: 'source.example',
    path: '/',
    isSecure: true,
    isHttpOnly: true,
    isSessionCookie: false,
    expiresDate: new Date(Date.now() + 3600_000).toISOString(),
    samesitePolicy: 1,
  };
}

function makeNamedCookie(name: string, value: string, domain: string = 'source.example'): StubCookieRecord {
  return {
    name,
    value,
    domain,
    path: '/',
    isSecure: true,
    isHttpOnly: true,
    isSessionCookie: false,
    expiresDate: new Date(Date.now() + 3600_000).toISOString(),
    samesitePolicy: 1,
  };
}

async function seedFormalLoginCookie(profileId: string, url: string): Promise<void> {
  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  await CookieSessionStore.instance.reconcileArkWebCookies(
    profileId,
    [],
    [{
      name: 'sid',
      value: 'formal-login',
      domain: 'source.example',
      path: '/',
      expiresAt: futureExpiry,
      secure: true,
      httpOnly: true,
      hostOnly: true,
    }],
    undefined,
    ['source.example'],
  );
  assert.equal(await CookieSessionStore.instance.cookieHeader(profileId, url), 'sid=formal-login');
}

async function withAttachedExecutor(
  fn: (executor: ExecutorInstance, getSurface: () => Surface) => Promise<void>,
): Promise<void> {
  const executor = new ArkWebExecutor();
  let currentSurface: Surface | undefined;
  const listener = (surface?: Surface): void => {
    if (surface !== undefined) {
      currentSurface = surface;
      executor.attachController(surface);
    } else if (currentSurface !== undefined) {
      executor.detachController(currentSurface);
      currentSurface = undefined;
    }
  };
  executor.attachSurfaceHost(listener);
  try {
    await fn(executor, () => {
      assert.ok(currentSurface !== undefined, 'Expected attached ArkWeb surface');
      return currentSurface;
    });
  } finally {
    executor.detachSurfaceHost(listener);
  }
}

async function interactiveLogin(
  executor: ExecutorInstance,
  getSurface: () => Surface,
  profileId: string,
  url: string,
  cookies: StubCookieRecord[],
  id: number,
): Promise<void> {
  const loaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
  const login = executor.openInteractive(url, profileId, 'Login', () => true, undefined, id);
  await loaded;
  const surface = getSurface();
  assert.equal(executor.observeDiagnosticPageBegin(url, surface), true);
  assert.equal(executor.onPageEnd(url, surface), true);
  state.cookies = cookies;
  executor.finishInteractive(surface);
  const result = await login;
  assert.equal(result['finalUrl'], url);
}

test('N-05 cross-data-domain cold read: interactive login cookies stay isolated per profile across fresh stores and next-hop HTTP', async (t) => {
  resetState();
  const profileA = 'w3h4-n05-cold-login-a';
  const profileB = 'w3h4-n05-cold-login-b';
  const unknownProfile = 'w3h4-n05-cold-login-unknown';
  const loginUrl = 'https://source.example/login';
  const nextHopUrl = 'https://source.example/api/chapters';
  const backgroundUrl = 'https://source.example/chapter-bg';
  t.after(async () => {
    await CookieSessionStore.instance.clearSession(profileA);
    await CookieSessionStore.instance.clearSession(profileB);
  });
  await seedFormalLoginCookie(profileA, loginUrl);
  await seedFormalLoginCookie(profileB, loginUrl);

  await withAttachedExecutor(async (executor, getSurface) => {
    await interactiveLogin(executor, getSurface, profileA, loginUrl,
      [makeBrowserCookie('a-interactive'), makeNamedCookie('csrf', 'a-csrf')], 9601);
    await interactiveLogin(executor, getSurface, profileB, loginUrl,
      [makeBrowserCookie('b-interactive')], 9602);

    // A background job on profile A may mutate its isolated WebView jar, but never the persisted credential.
    const bgLoaded = once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
    const bgEval = executor.execute({
      document: { kind: 'url', url: backgroundUrl },
      javaScript: 'document.documentElement.outerHTML',
      timeoutMillis: 5000,
      profileId: profileA,
    }, 9603);
    await bgLoaded;
    state.cookies = [makeBrowserCookie('background-pollute'), makeNamedCookie('csrf', 'background-csrf')];
    assert.equal(executor.onPageEnd(backgroundUrl, getSurface()), true);
    await bgEval;
  });

  // A fresh store cold-reads each data domain independently and never leaks one profile into another.
  const cold = new CookieSessionStore();
  assert.equal(await cold.cookieHeader(profileA, nextHopUrl), 'sid=a-interactive; csrf=a-csrf');
  assert.equal(await cold.cookieHeader(profileB, nextHopUrl), 'sid=b-interactive');
  assert.equal(await cold.cookieHeader(unknownProfile, nextHopUrl), '');
  assert.equal((await cold.cookieHeader(profileA, nextHopUrl)).includes('b-interactive'), false);
  assert.equal((await cold.cookieHeader(profileB, nextHopUrl)).includes('a-csrf'), false);

  // The next-hop HTTP entry reads the same isolated cold values per opaque session.
  state.httpRequests = [];
  await HttpExecuteHost.instance.execute({
    url: nextHopUrl, method: 'GET', usePlatformCookieJar: true, session: { id: profileA },
  }, 9604);
  await HttpExecuteHost.instance.execute({
    url: nextHopUrl, method: 'GET', usePlatformCookieJar: true, session: { id: profileB },
  }, 9605);
  await HttpExecuteHost.instance.execute({
    url: nextHopUrl, method: 'GET', usePlatformCookieJar: true, session: { id: unknownProfile },
  }, 9606);
  assert.equal(state.httpRequests.length, 3);
  assert.equal(state.httpRequests[0].headers['Cookie'], 'sid=a-interactive; csrf=a-csrf');
  assert.equal(state.httpRequests[1].headers['Cookie'], 'sid=b-interactive');
  assert.equal(state.httpRequests[2].headers['Cookie'], undefined);
});

test('N-05 cross-data-domain cold read: domain, path and secure boundaries filter cold cookies and clearing one profile preserves another', async (t) => {
  resetState();
  const profileA = 'w3h4-n05-cold-scope-a';
  const profileB = 'w3h4-n05-cold-scope-b';
  const unknownProfile = 'w3h4-n05-cold-scope-unknown';
  const store = CookieSessionStore.instance;
  t.after(async () => {
    await store.clearSession(profileA);
    await store.clearSession(profileB);
  });

  await store.storeResponseCookies(profileA, 'https://source.example/api/login', [
    'sid=root; Path=/; Secure; HttpOnly; Max-Age=3600',
    'scoped=api; Path=/api; Secure; HttpOnly; Max-Age=3600',
    'plain=open; Path=/; Max-Age=3600',
  ]);
  await store.storeResponseCookies(profileA, 'https://other.example/pixel', [
    'other=domain; Path=/; Max-Age=3600',
  ]);
  await store.storeResponseCookies(profileB, 'https://source.example/login', [
    'sid=b-only; Path=/; Secure; HttpOnly; Max-Age=3600',
  ]);
  await store.flushPendingPersist();

  const cold = new CookieSessionStore();
  assert.equal(await cold.cookieHeader(profileA, 'https://source.example/api/chapters'),
    'scoped=api; sid=root; plain=open');
  assert.equal(await cold.cookieHeader(profileA, 'https://source.example/other'), 'sid=root; plain=open');
  assert.equal(await cold.cookieHeader(profileA, 'http://source.example/api/chapters'), 'plain=open');
  assert.equal(await cold.cookieHeader(profileA, 'https://other.example/'), 'other=domain');
  assert.equal(await cold.cookieHeader(profileA, 'https://unrelated.example/'), '');
  assert.equal(await cold.cookieHeader(profileB, 'https://source.example/'), 'sid=b-only');
  assert.equal(await cold.cookieHeader(unknownProfile, 'https://source.example/'), '');

  // Clearing profile A rotates only its own session generation and durably removes only its cookies.
  const generationA = store.sessionGeneration(profileA);
  const generationB = store.sessionGeneration(profileB);
  await store.clearSession(profileA);
  await store.flushPendingPersist();
  assert.equal(store.sessionGeneration(profileA), generationA + 1);
  assert.equal(store.sessionGeneration(profileB), generationB);

  const afterClear = new CookieSessionStore();
  assert.equal(await afterClear.cookieHeader(profileA, 'https://source.example/'), '');
  assert.equal(await afterClear.cookieHeader(profileA, 'https://source.example/api/chapters'), '');
  assert.equal(await afterClear.cookieHeader(profileA, 'https://other.example/'), '');
  assert.equal(await afterClear.cookieHeader(profileB, 'https://source.example/'), 'sid=b-only');
  assert.equal(await afterClear.cookieHeader(unknownProfile, 'https://source.example/'), '');

  state.httpRequests = [];
  await HttpExecuteHost.instance.execute({
    url: 'https://source.example/', method: 'GET', usePlatformCookieJar: true, session: { id: profileA },
  }, 9611);
  await HttpExecuteHost.instance.execute({
    url: 'https://source.example/', method: 'GET', usePlatformCookieJar: true, session: { id: profileB },
  }, 9612);
  assert.equal(state.httpRequests.length, 2);
  assert.equal(state.httpRequests[0].headers['Cookie'], undefined);
  assert.equal(state.httpRequests[1].headers['Cookie'], 'sid=b-only');
});

test('form login header removal clears the source host cookies durably and preserves other scopes', async t => {
  const sourceA = 'form-login-remove-source-a';
  const sourceB = 'form-login-remove-source-b';
  const sourceUrl = 'https://source.example/login';
  const otherUrl = 'https://external.example/oauth';
  const store = CookieSessionStore.instance;
  t.after(async () => {
    await store.clearSession(sourceA);
    await store.clearSession(sourceB);
  });
  await store.storeResponseCookies(sourceA, sourceUrl, ['sid=source-a; Max-Age=3600; Path=/; HttpOnly']);
  await store.storeResponseCookies(sourceA, otherUrl, ['sso=external; Max-Age=3600; Path=/; HttpOnly']);
  await store.storeResponseCookies(sourceB, sourceUrl, ['sid=source-b; Max-Age=3600; Path=/; HttpOnly']);
  await store.flushPendingPersist();
  const before = new CookieSessionStore();
  assert.equal(await before.cookieHeader(sourceA, sourceUrl), 'sid=source-a');
  assert.equal(await before.cookieHeader(sourceA, otherUrl), 'sso=external');
  assert.equal(await before.cookieHeader(sourceB, sourceUrl), 'sid=source-b');

  await store.clearSession(sourceA, sourceUrl);

  const cold = new CookieSessionStore();
  for (const current of [store, cold]) {
    assert.equal(await current.cookieHeader(sourceA, sourceUrl), '');
    assert.equal(await current.cookieHeader(sourceA, otherUrl), 'sso=external');
    assert.equal(await current.cookieHeader(sourceB, sourceUrl), 'sid=source-b');
  }
});
