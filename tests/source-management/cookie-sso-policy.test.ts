import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  executeCaptchaVerifyCapability,
} from '../../entry/src/main/ets/app/InteractiveHostCapabilityAdapter.ts';
import {
  interactiveCookieDomainScopes,
  isCookieVisibleToScript,
  isInteractiveCookieDomainScope,
} from '../../entry/src/main/ets/platform/network/CookieSecurityPolicy.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type DnsRecord = { bypassSystemProxy?: boolean; route: 'direct' | 'systemProxy'; host: string; port: number; addresses: string[] };
const state = {
  setHostIpCalls: [] as Array<{ host: string; ip: string; ttl: number }>,
  clearHostIpCalls: [] as string[],
  dnsTargets: new Map<string, DnsRecord>(),
  dnsLookups: [] as string[],
  cookies: [] as { name: string; value: string; domain: string; path: string; isSecure: boolean;
    isHttpOnly: boolean; isSessionCookie: boolean }[],
  loadUrlCalls: [] as Array<{ url: string; headers: unknown }>,
  navigation: new EventEmitter(),
  stopCalls: 0,
  controllerAttached: false,
  proxyApply: undefined as ((ack: () => void) => void) | undefined,
  proxyRemove: undefined as ((ack: () => void) => void) | undefined,
  onAttach: undefined as ((controller: unknown) => void) | undefined,
};
(globalThis as Record<string, unknown>).__arkWebPolicyState = state;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.security.asset': 'const enums = new Proxy({}, { get: () => new Proxy({}, { get: (_t, k) => String(k) }) }); export default new Proxy({ async query() { return []; }, async add() {}, async update() {}, async remove() {} }, { get(target, prop) { return prop in target ? target[prop] : enums[prop]; } });',
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    '@ohos.systemDateTime': 'export default { TimeType: { ACTIVE: 1 }, getUptime() { return 1000; } };',
    '@ohos.web.netErrorList': 'export const WebNetErrorList = { ERR_FAILED: -2, ERR_ABORTED: -3, ERR_INTERNET_DISCONNECTED: -106, ERR_CONNECTION_TIMED_OUT: -118, ERR_PROXY_CONNECTION_FAILED: -130, ERR_TUNNEL_CONNECTION_FAILED: -111, ERR_PROXY_AUTH_UNSUPPORTED: -115, ERR_PROXY_AUTH_REQUESTED: -127, ERR_MANDATORY_PROXY_CONFIGURATION_FAILED: -131, ERR_PROXY_CERTIFICATE_INVALID: -136, ERR_HTTPS_PROXY_TUNNEL_RESPONSE_REDIRECT: -140, ERR_UNABLE_TO_REUSE_CONNECTION_FOR_PROXY_AUTH: -170, ERR_UNEXPECTED_PROXY_AUTH: -323, ERR_PROXY_AUTH_REQUESTED_WITH_NO_CONNECTION: -364, ERR_PROXY_HTTP_1_1_REQUIRED: -365, ERR_CERT_COMMON_NAME_INVALID: -200, ERR_CERT_AUTHORITY_INVALID: -202, ERR_CERT_END: -219, ERR_SSL_PROTOCOL_ERROR: -107, ERR_SSL_VERSION_OR_CIPHER_MISMATCH: -113, ERR_BAD_SSL_CLIENT_AUTH_CERT: -117, ERR_SSL_CLIENT_AUTH_CERT_NEEDED: -110 };',
    '@ohos.web.webview': `
      const s = globalThis.__arkWebPolicyState;
      export default {
        WebHttpCookieSameSitePolicy: { STRICT: 0, LAX: 1, NONE: 2 },
        WebCookieManager: {
          clearAllCookiesSync() {},
          configCookieSync() {},
          fetchCookieSync() { return ''; },
          fetchAllCookies() { return Promise.resolve(s.cookies); },
        },
        ProxyConfig: class { insertDirectRule() {} },
        ProxyController: {
          applyProxyOverride(_c, cb) { if (s.proxyApply) s.proxyApply(cb); else cb?.(); },
          removeProxyOverride(cb) { if (s.proxyRemove) s.proxyRemove(cb); else cb?.(); },
        },
        WebviewController: class {
          loadUrl(url, headers) {
            s.loadUrlCalls.push({ url, headers });
            s.navigation.emit('loadUrl', url);
          }
          loadData(body) { s.navigation.emit('loadData', body); }
          runJavaScript() { return Promise.resolve('"<html></html>"'); }
          getUrl() { return 'https://sso.partner.example/done'; }
          getTitle() { return 'Login'; }
          stop() { s.stopCalls += 1; }
          refresh() { s.navigation.emit('refresh'); }
          backward() { s.navigation.emit('backward'); }
          forward() { s.navigation.emit('forward'); }
          accessBackward() { return false; }
          accessForward() { return false; }
          static setHostIP(host, ip, ttl) { s.setHostIpCalls.push({ host, ip, ttl }); }
          static clearHostIP(host) { s.clearHostIpCalls.push(host); }
        },
      };
    `,
    './NetworkRoutePolicy': `
      const s = globalThis.__arkWebPolicyState;
      export class NetworkEnvironmentError extends Error {
        constructor(kind, message) { super(message); this.kind = kind; }
        static fromPlatform(_kind, message) { return new NetworkEnvironmentError('dns', message); }
      }
      export async function prepareNetworkTarget(rawUrl) {
        const host = new URL(rawUrl).hostname;
        s.dnsLookups.push(host);
        if (s.dnsFailures?.has(host)) throw new NetworkEnvironmentError('dns', 'DNS_FAILED');
        const custom = s.dnsTargets.get(host);
        if (custom !== undefined) return custom;
        return { route: 'direct', host, port: 443, addresses: ['93.184.216.34'] };
      }
    `,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
  },
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});
const { ArkWebExecutor } = await import('../../entry/src/main/ets/platform/network/ArkWebExecutor.ts');
const { CookieSessionStore } = await import('../../entry/src/main/ets/platform/network/CookieSessionStore.ts');
hooks.deregister();

function nextLoadUrl(): Promise<unknown[]> {
  return once(state.navigation, 'loadUrl', { signal: AbortSignal.timeout(5000) });
}

test('interactive SSO derives only finite exact and parent scopes from observed hosts', () => {
  const observed = ['login.jjwxc.net', 'sso.qq.com'];
  assert.deepEqual(interactiveCookieDomainScopes(observed).sort(),
    ['jjwxc.net', 'login.jjwxc.net', 'qq.com', 'sso.qq.com']);
  assert.equal(isInteractiveCookieDomainScope('login.jjwxc.net', '.jjwxc.net', observed), true);
  assert.equal(isInteractiveCookieDomainScope('sso.qq.com', '.qq.com', observed), true);
  assert.equal(isInteractiveCookieDomainScope('login.jjwxc.net', '.com', observed), false);
  assert.equal(isInteractiveCookieDomainScope('login.jjwxc.net', '.evil.com', observed), false);
  assert.equal(isInteractiveCookieDomainScope('evil.com', '.jjwxc.net', observed), false);
});

test('public second-level suffixes and script visibility remain fail-closed', () => {
  const observed = ['auth.example.co.uk'];
  assert.ok(interactiveCookieDomainScopes(observed).includes('example.co.uk'));
  assert.ok(!interactiveCookieDomainScopes(observed).includes('co.uk'));
  assert.equal(isCookieVisibleToScript(false), true);
  assert.equal(isCookieVisibleToScript(true), false);
});

test('only the original Host loadData document can supply the initial main-frame receipt', async () => {
  const executor = new ArkWebExecutor();
  let attached: Parameters<typeof executor.attachController>[0] | undefined;
  const listener = (surface?: Parameters<typeof executor.attachController>[0]): void => {
    if (surface === undefined) return;
    attached = surface;
    executor.attachController(surface);
  };
  executor.attachSurfaceHost(listener);
  try {
    const html = '<p>验证码</p>';
    const loaded = once(state.navigation, 'loadData', { signal: AbortSignal.timeout(5000) });
    const evaluation = executor.execute({ document: { kind: 'html', body: html }, javaScript: 'fixture', timeoutMillis: 5000 }, 501);
    void evaluation.catch(() => undefined);
    assert.deepEqual(await loaded, [html]);
    assert.ok(attached);
    assert.equal(executor.blockNetworkUrl('data:text/html,other', attached, true), true);
    assert.equal(executor.onPageEnd('data:text/html,other', attached), false);
    const ownDocument = `data:text/html;charset=UTF-8,${encodeURIComponent(html)}`;
    assert.equal(executor.blockNetworkUrl(ownDocument, attached, true), false);
    assert.equal(executor.onPageEnd(ownDocument, attached), true);
    assert.equal(executor.blockNetworkUrl(ownDocument, attached, true), true);
    assert.equal((await evaluation)['value'], '<html></html>');
  } finally { executor.detachSurfaceHost(listener); }
});

test('H-4167-4: ArkWebExecutor pins interactive hosts and subresources, blocks unpinned requests & private IPs, and DNS-pins main-frame SSO redirects before reloading', async () => {
  state.setHostIpCalls.length = 0;
  state.clearHostIpCalls.length = 0;
  state.loadUrlCalls.length = 0;
  state.dnsTargets.set('cdn.captcha.example', { route: 'direct', host: 'cdn.captcha.example', port: 443, addresses: ['203.0.113.10'] });
  state.dnsTargets.set('sso.partner.example', { route: 'direct', host: 'sso.partner.example', port: 443, addresses: ['203.0.113.20'] });

  const executor = new ArkWebExecutor();
  let attachedSurface: { id: number; requestId: number; controller: unknown } | undefined;
  const surfaceListener = (surface?: { id: number; requestId: number; controller: unknown }) => {
    if (surface !== undefined) {
      attachedSurface = surface;
      executor.attachController(surface as never);
    }
  };
  executor.attachSurfaceHost(surfaceListener as never);
  try {
    const initialLoad = nextLoadUrl();
    const interactivePromise = executor.openInteractive(
      'https://login.jjwxc.net/auth',
      'profile-sso',
      'Login',
      () => true,
      undefined,
      undefined,
      ['https://cdn.captcha.example/challenge.png', 'http://192.168.1.1/router', 'http://login.localhost./x'],
    );
    // Wait until initial loadUrl runs (meaning both login.jjwxc.net and cdn.captcha.example are pinned).
    await initialLoad;
    assert.ok(attachedSurface !== undefined);
    // Both seed host and pre-pinned subresource host got setHostIP.
    assert.deepEqual(
      state.setHostIpCalls.map((c) => c.host).sort(),
      ['cdn.captcha.example', 'login.jjwxc.net'],
    );

    // 1. Pinned subresource host allowed on subresource (mainFrame=false), NOT added to observedHosts.
    assert.equal(executor.blockNetworkUrl('https://cdn.captcha.example/challenge.png', attachedSurface as never, false), false);
    assert.equal(executor.blockNetworkUrl('https://cdn.captcha.example/submit', attachedSurface as never, true, 'POST'), false);
    // 2. Private IP & unpinned third-party subresource are blocked.
    assert.equal(executor.blockNetworkUrl('http://127.0.0.1/admin', attachedSurface as never, true), true);
    assert.equal(executor.blockNetworkUrl('http://192.168.1.1/router', attachedSurface as never, false), true);
    assert.equal(executor.blockNetworkUrl('http://login.localhost./x', attachedSurface as never, false), true);
    assert.equal(executor.blockNetworkUrl('https://unpinned-tracker.example/submit', attachedSurface as never, true, 'POST'), true);
    assert.equal(executor.blockNetworkUrl('https://unpinned-tracker.example/x.js', attachedSurface as never, false), true);

    // 3. Unpinned main-frame redirect returns true synchronously, validates DNS + pins IP + reloads.
    const redirectLoad = nextLoadUrl();
    assert.equal(executor.blockNetworkUrl('https://sso.partner.example/oauth', attachedSurface as never, true, 'GET'), true);
    assert.deepEqual(await redirectLoad, ['https://sso.partner.example/oauth']);
    assert.ok(state.setHostIpCalls.some((c) => c.host === 'sso.partner.example' && c.ip === '203.0.113.20'));
    // Once pinned, sso.partner.example is now admitted synchronously!
    assert.equal(executor.blockNetworkUrl('https://sso.partner.example/callback', attachedSurface as never, true), false);

    executor.onPageEnd('https://sso.partner.example/done', attachedSurface as never);
    executor.finishInteractive(attachedSurface as never);
    await interactivePromise;
    assert.ok(state.clearHostIpCalls.includes('login.jjwxc.net'));
    assert.ok(state.clearHostIpCalls.includes('cdn.captcha.example'));
    assert.ok(state.clearHostIpCalls.includes('sso.partner.example'));

    // 4. Default interactive mode (no subresourceUrls) cannot synchronously
    // DNS-validate an unpinned public host, so it fails closed. Inline page
    // schemes remain usable for base64/blob captcha assets.
    state.setHostIpCalls.length = 0;
    state.loadUrlCalls.length = 0;
    const freeExecutor = new ArkWebExecutor();
    let freeSurface: { id: number; requestId: number; controller: unknown } | undefined;
    const freeListener = (surface?: { id: number; requestId: number; controller: unknown }) => {
      if (surface !== undefined) {
        freeSurface = surface;
        freeExecutor.attachController(surface as never);
      }
    };
    freeExecutor.attachSurfaceHost(freeListener as never);
    try {
      const freeLoad = nextLoadUrl();
      const freePromise = freeExecutor.openInteractive(
        'https://login.jjwxc.net/auth',
        'profile-free',
        'Login',
        () => true,
      );
      await freeLoad;
      assert.ok(freeSurface !== undefined);
      assert.equal(freeExecutor.blockNetworkUrl('https://public-cdn.example/challenge.js', freeSurface as never, false), true);
      assert.equal(freeExecutor.blockNetworkUrl('data:image/png;base64,AA==', freeSurface as never, false), false);
      assert.equal(freeExecutor.blockNetworkUrl('blob:https://login.jjwxc.net/captcha', freeSurface as never, false), false);
      assert.equal(freeExecutor.blockNetworkUrl('about:blank', freeSurface as never, true), true);
      assert.equal(freeExecutor.blockNetworkUrl('data:text/html,inline', freeSurface as never, true), true);
      assert.equal(freeExecutor.blockNetworkUrl('blob:https://login.jjwxc.net/captcha', freeSurface as never, true), true);
      assert.equal(freeExecutor.blockNetworkUrl('javascript:alert(1)', freeSurface as never, false), true);
      assert.equal(freeExecutor.blockNetworkUrl('http://127.0.0.1/private.js', freeSurface as never, false), true);
      assert.equal(freeExecutor.blockNetworkUrl('http://localhost/secret.js', freeSurface as never, false), true);
      assert.equal(freeExecutor.blockNetworkUrl('https://sub.localhost/x.js', freeSurface as never, false), true);
      // DNS lookup failure for unpinned main-frame redirect rejects the active job and must NOT poison setHostIpCalls.
      const freeRejection = assert.rejects(freePromise, /DNS_FAILED/);
      (state as { dnsFailures?: Set<string> }).dnsFailures = new Set(['fail.partner.example']);
      assert.equal(freeExecutor.blockNetworkUrl('https://fail.partner.example/oauth', freeSurface as never, true, 'GET'), true);
      await freeRejection;
      assert.equal(state.setHostIpCalls.some((c) => c.host === 'fail.partner.example'), false);
    } finally {
      freeExecutor.detachSurfaceHost(freeListener as never);
    }

    // 5. R03: captcha.verify passes requireCodeInput=true, and finishInteractive(surface, code) forwards explicit code.
    state.setHostIpCalls.length = 0;
    state.loadUrlCalls.length = 0;
    const captchaExecutor = new ArkWebExecutor();
    let captchaSurface: { id: number; requestId: number; controller: unknown } | undefined;
    const captchaPresentations: Array<{ visible: boolean; requireCodeInput?: boolean }> = [];
    const captchaSurfaceListener = (surface?: { id: number; requestId: number; controller: unknown }) => {
      if (surface !== undefined) {
        captchaSurface = surface;
        captchaExecutor.attachController(surface as never);
      } else if (captchaSurface !== undefined) {
        captchaExecutor.detachController(captchaSurface as never);
        captchaSurface = undefined;
      }
    };
    const captchaPresentationListener = (presentation: { visible: boolean; requireCodeInput?: boolean }) => {
      captchaPresentations.push({ visible: presentation.visible, requireCodeInput: presentation.requireCodeInput });
    };
    captchaExecutor.attachSurfaceHost(captchaSurfaceListener as never);
    captchaExecutor.attachPresentation(captchaPresentationListener as never);
    try {
      const captchaLoad = nextLoadUrl();
      const captchaPromise = executeCaptchaVerifyCapability(
        { imageUrl: 'https://login.jjwxc.net/captcha.png', profileId: 'profile-captcha' },
        501,
        (targetUrl, profileId, title, requestId) =>
          captchaExecutor.openInteractive(targetUrl, profileId, title, () => true, undefined, requestId, undefined, true),
        (raw) => new URL(raw).hostname,
      );
      await captchaLoad;
      assert.ok(captchaSurface !== undefined);
      assert.ok(captchaPresentations.some((p) => p.visible && p.requireCodeInput === true));
      captchaExecutor.onPageEnd('https://login.jjwxc.net/captcha.png', captchaSurface as never);
      captchaExecutor.finishInteractive(captchaSurface as never, '  AB12  ');
      assert.deepEqual(await captchaPromise, { code: 'AB12' });

      // Submitting blank code via finishInteractive still rejects at capability adapter boundary.
      state.loadUrlCalls.length = 0;
      captchaSurface = undefined;
      const blankLoad = nextLoadUrl();
      const blankPromise = executeCaptchaVerifyCapability(
        { imageUrl: 'https://login.jjwxc.net/captcha.png', profileId: 'profile-captcha' },
        502,
        (targetUrl, profileId, title, requestId) =>
          captchaExecutor.openInteractive(targetUrl, profileId, title, () => true, undefined, requestId, undefined, true),
        (raw) => new URL(raw).hostname,
      );
      await blankLoad;
      assert.ok(captchaSurface !== undefined);
      captchaExecutor.onPageEnd('https://login.jjwxc.net/captcha.png', captchaSurface as never);
      captchaExecutor.finishInteractive(captchaSurface as never, '   ');
      await assert.rejects(blankPromise, /captcha\.verify requires explicit user code input/);
    } finally {
      captchaExecutor.detachPresentation(captchaPresentationListener as never);
      captchaExecutor.detachSurfaceHost(captchaSurfaceListener as never);
    }
  } finally {
    executor.detachSurfaceHost(surfaceListener as never);
    delete (globalThis as Record<string, unknown>).__arkWebPolicyState;
  }
});

test('only GET main-frame redirects are replayed and interactive completion excludes cookies from unpinned domains', async () => {
  const executor = new ArkWebExecutor();
  let surface: Parameters<typeof executor.attachController>[0] | undefined;
  const listener = (next?: Parameters<typeof executor.attachController>[0]): void => {
    if (next === undefined) return;
    surface = next;
    executor.attachController(next);
  };
  executor.attachSurfaceHost(listener);
  const loginUrl = 'https://login.partner.example/form';
  const unpinnedUrl = 'https://submit.partner.example/auth';
  const redirectUrl = 'https://sso.partner.example/complete';
  const profileId = 'profile-method-and-cookie-policy';
  try {
    const loaded = nextLoadUrl();
    const completed = executor.openInteractive(loginUrl, profileId, 'Login', () => true);
    void completed.catch(() => undefined);
    await loaded;
    assert.ok(surface);
    const previousLoads = state.loadUrlCalls.length;
    const previousLookups = state.dnsLookups.length;
    for (const method of [undefined, '', 'HEAD', 'POST']) {
      assert.equal(executor.blockNetworkUrl(unpinnedUrl, surface, true, method), true, String(method));
    }
    await nextTurn();
    assert.equal(state.loadUrlCalls.length, previousLoads);
    assert.equal(state.dnsLookups.length, previousLookups);
    executor.observeDiagnosticPageBegin(unpinnedUrl, surface);
    executor.onSameDocumentNavigation(unpinnedUrl + '#next', surface);
    assert.equal(executor.onPageEnd(unpinnedUrl, surface), false);
    assert.equal(executor.blockNetworkUrl('http://127.0.0.1/submit', surface, true, 'POST'), true);
    assert.equal(executor.blockNetworkUrl(loginUrl, surface, true, 'POST'), false);

    const redirected = nextLoadUrl();
    assert.equal(executor.blockNetworkUrl(redirectUrl, surface, true, 'GET'), true);
    assert.deepEqual(await redirected, [redirectUrl]);
    assert.deepEqual(state.dnsLookups.slice(previousLookups), ['sso.partner.example']);
    state.cookies = [
      { name: 'login', value: 'one', domain: 'login.partner.example' },
      { name: 'redirect', value: 'two', domain: 'sso.partner.example' },
      { name: 'denied', value: 'three', domain: 'submit.partner.example' },
    ].map(cookie => ({ ...cookie, path: '/', isSecure: true, isHttpOnly: true, isSessionCookie: true }));
    assert.equal(executor.onPageEnd(redirectUrl, surface), true);
    executor.finishInteractive(surface);
    await completed;
    const store = CookieSessionStore.instance;
    assert.equal(await store.cookieHeader(profileId, loginUrl), 'login=one');
    assert.equal(await store.cookieHeader(profileId, redirectUrl), 'redirect=two');
    assert.equal(await store.cookieHeader(profileId, unpinnedUrl), '');
  } finally {
    state.cookies = [];
    executor.detachSurfaceHost(listener);
  }
});

test('M39: retiring the interactive surface during GET redirect admission aborts before setHostIP', async () => {
  state.setHostIpCalls.length = 0;
  state.loadUrlCalls.length = 0;
  delete (state as { dnsFailures?: Set<string> }).dnsFailures;
  const executor = new ArkWebExecutor();
  let activeSurface: { id: number; requestId: number; controller: unknown } | undefined;
  const surfaceListener = (surface?: { id: number; requestId: number; controller: unknown }) => {
    if (surface !== undefined) {
      activeSurface = surface;
      executor.attachController(surface as never);
    } else if (activeSurface !== undefined) {
      executor.detachController(activeSurface as never);
      activeSurface = undefined;
    }
  };
  executor.attachSurfaceHost(surfaceListener as never);

  try {
    const loginLoad = nextLoadUrl();
    const loginPromise = executor.openInteractive(
      'https://login.partner.example/form',
      'profile-post',
      'Login',
      () => true,
      undefined,
      601,
    );
    await loginLoad;
    const surface = activeSurface!;
    assert.ok(surface !== undefined);

    // M39: Async DNS lookup for a main-frame GET redirect whose surface detaches mid-flight must NOT call setHostIP.
    const lookup = new EventEmitter();
    const lookupStarted = once(lookup, 'started', { signal: AbortSignal.timeout(5000) });
    const heldLookup = Promise.withResolvers<DnsRecord>();
    const lookupDelivered = Promise.withResolvers<void>();
    (state.dnsTargets as Map<string, unknown>).set('slow.partner.example', {
      then(onFulfilled: (v: DnsRecord) => void) {
        lookup.emit('started');
        return heldLookup.promise.then((target) => {
          onFulfilled(target);
          lookupDelivered.resolve();
        });
      },
    });
    const setHostIpBefore = state.setHostIpCalls.length;
    const loginRejected = assert.rejects(loginPromise, { code: 'CANCELLED' });
    assert.equal(executor.blockNetworkUrl('https://slow.partner.example/oauth', surface as never, true, 'GET'), true);
    await lookupStarted;
    executor.detachController(surface as never);
    heldLookup.resolve({ route: 'direct', host: 'slow.partner.example', port: 443, addresses: ['93.184.216.99'] });
    await Promise.all([loginRejected, lookupDelivered.promise]);
    // The redirect pin and cancellation continuations only use promises after DNS delivery.
    await nextTurn();
    assert.equal(state.setHostIpCalls.some((c, idx) => idx >= setHostIpBefore && c.host === 'slow.partner.example'), false);
    assert.equal(state.loadUrlCalls.some(({ url }) => url === 'https://slow.partner.example/oauth'), false);
  } finally {
    state.dnsTargets.delete('slow.partner.example');
    executor.detachSurfaceHost(surfaceListener as never);
  }
});

test('opening interactive login preempts an in-flight background page and waits for its surface teardown', async () => {
  const executor = new ArkWebExecutor();
  type Surface = Parameters<typeof executor.attachController>[0];
  const surfaces: Surface[] = [];
  const detach = Promise.withResolvers<Surface>();
  let attached: Surface | undefined;
  const listener = (surface?: Surface): void => {
    if (surface === undefined) {
      if (attached !== undefined) detach.resolve(attached);
      return;
    }
    attached = surface;
    surfaces.push(surface);
    executor.attachController(surface);
  };
  executor.attachSurfaceHost(listener);
  try {
    const backgroundLoad = nextLoadUrl();
    const evaluation = executor.execute({ document: { kind: 'url', url: 'https://fetch.example/data' },
      javaScript: 'fixture', timeoutMillis: 30_000 }, 8301);
    const cancelled = assert.rejects(evaluation, (error: { code: string }) => error.code === 'CANCELLED');
    await backgroundLoad;
    const interactiveLoad = nextLoadUrl();
    const login = executor.openInteractive('https://login.example/auth', 'interactive-preemption', 'Login',
      () => true, undefined, 8302);
    const loginDone = assert.rejects(login, (error: { code: string }) => error.code === 'CANCELLED');
    const retired = await detach.promise;
    await cancelled;
    assert.deepEqual(surfaces.map(surface => surface.requestId), [8301]);
    assert.equal(executor.isSurfaceCurrent(retired), false);
    assert.ok(state.clearHostIpCalls.includes('fetch.example'));
    executor.detachController(retired);
    await interactiveLoad;
    assert.deepEqual(surfaces.map(surface => surface.requestId), [8301, 8302]);
    executor.cancel(8302);
    await loginDone;
  } finally { executor.detachSurfaceHost(listener); }
});

test('interactive preemption waits for proxy restoration after the superseded configure deadline', { timeout: 9_000 }, async () => {
  const executor = new ArkWebExecutor();
  const configured = Promise.withResolvers<void>();
  const restoring = Promise.withResolvers<() => void>();
  state.dnsTargets.set('proxy-fetch.example', { route: 'direct', bypassSystemProxy: true, host: 'proxy-fetch.example',
    port: 443, addresses: ['93.184.216.34'] });
  state.proxyApply = () => configured.resolve();
  let removals = 0;
  state.proxyRemove = ack => { if (++removals === 1) restoring.resolve(ack); else ack(); };
  type Surface = Parameters<typeof executor.attachController>[0];
  let attached: Surface | undefined;
  const listener = (surface?: Surface): void => {
    if (surface) { attached = surface; executor.attachController(surface); }
    else if (attached) { executor.detachController(attached); attached = undefined; }
  };
  executor.attachSurfaceHost(listener);
  try {
    const evaluation = executor.execute({ document: { kind: 'url', url: 'https://proxy-fetch.example/data' },
      javaScript: 'fixture', timeoutMillis: 800 }, 8401);
    const cancelled = assert.rejects(evaluation, (error: { code: string }) => error.code === 'CANCELLED');
    await configured.promise;
    let loginSettled = false;
    const login = executor.openInteractive('https://login.example/auth', 'proxy-preemption', 'Login', () => true, undefined, 8402);
    const result = assert.rejects(login.finally(() => { loginSettled = true; }),
      (error: { code: string }) => error.code === 'CANCELLED');
    await cancelled;
    const restored = await restoring.promise;
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(loginSettled, false);
    assert.equal(attached, undefined);
    const loaded = nextLoadUrl();
    restored();
    await loaded;
    assert.equal((attached as Surface | undefined)?.requestId, 8402);
    executor.cancel(8402);
    await result;
  } finally {
    state.proxyApply = state.proxyRemove = undefined;
    state.dnsTargets.delete('proxy-fetch.example');
    executor.detachSurfaceHost(listener);
  }
});

type ExecutorInstance = InstanceType<typeof ArkWebExecutor>;
type ExecutorSurface = Parameters<ExecutorInstance['attachController']>[0];
type ExecutorPresentation = Parameters<Parameters<ExecutorInstance['attachPresentation']>[0]>[0];

function attachInteractiveHarness(executor: ExecutorInstance) {
  let attached: ExecutorSurface | undefined;
  let latestPresentation: ExecutorPresentation | undefined;
  const presentations: ExecutorPresentation[] = [];
  const surfaceListener = (surface?: ExecutorSurface): void => {
    if (surface !== undefined) {
      attached = surface;
      executor.attachController(surface);
    } else if (attached !== undefined) {
      executor.detachController(attached);
      attached = undefined;
    }
  };
  const presentationListener = (presentation: ExecutorPresentation): void => {
    latestPresentation = presentation;
    presentations.push(presentation);
  };
  executor.attachSurfaceHost(surfaceListener);
  executor.attachPresentation(presentationListener);
  return {
    get surface() { return attached; },
    get latest() { return latestPresentation; },
    presentations,
    reset() {
      attached = undefined;
      latestPresentation = undefined;
    },
    detach() {
      executor.detachPresentation(presentationListener);
      executor.detachSurfaceHost(surfaceListener);
    },
  };
}

test('P0-B: interactive login survives ERR_ABORTED (-3) during cross-origin redirect and target reload, while rejecting unsuperseded aborts into in-host error state', async () => {
  state.setHostIpCalls.length = 0;
  state.clearHostIpCalls.length = 0;
  state.loadUrlCalls.length = 0;
  state.cookies = [];
  state.dnsTargets.set('login.origin.example', { route: 'direct', host: 'login.origin.example', port: 443, addresses: ['203.0.113.31'] });
  state.dnsTargets.set('sso.target.example', { route: 'direct', host: 'sso.target.example', port: 443, addresses: ['203.0.113.32'] });

  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    const initialLoad = nextLoadUrl();
    let settled = false;
    const loginPromise = executor.openInteractive(
      'https://login.origin.example/auth?token=secret',
      'profile-p0b-redirect',
      'Login',
      () => true,
      undefined,
      8501,
    ).finally(() => { settled = true; });
    await initialLoad;
    const surface = harness.surface!;
    assert.ok(surface);
    executor.observeDiagnosticPageBegin('https://login.origin.example/auth?token=secret', surface);

    // 1. Cross-origin GET redirect begins: original main frame receives ERR_ABORTED (-3) during takeover.
    const redirectLoad = nextLoadUrl();
    assert.equal(executor.blockNetworkUrl('https://sso.target.example/oauth', surface, true, 'GET'), true);
    executor.onNativeError('https://login.origin.example/auth?token=secret', true, -3, 'net::ERR_ABORTED', surface);
    await redirectLoad;
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(settled, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError, undefined);

    // 2. Target domain pre-pin blocked abort emits ERR_ABORTED (-3): ignored cleanly without killing session.
    executor.onNativeError('https://sso.target.example/oauth', true, -3, 'net::ERR_ABORTED', surface);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(settled, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError, undefined);

    // 3. Pinned-host double blockNetworkUrl (onOverrideUrlLoading + onInterceptRequest) must NOT mark target as self-superseded.
    assert.equal(executor.blockNetworkUrl('https://sso.target.example/step2', surface, true, 'GET'), false);
    assert.equal(executor.blockNetworkUrl('https://sso.target.example/step2', surface, true, 'GET'), false);
    executor.observeDiagnosticPageBegin('https://sso.target.example/step2', surface);

    // 4. Target domain initiates a reload while loading, emitting ERR_ABORTED (-3) for previous attempt.
    const refreshed = once(state.navigation, 'refresh', { signal: AbortSignal.timeout(5000) });
    assert.equal(executor.navigateInteractive(surface, 'refresh'), true);
    await refreshed;
    executor.onNativeError('https://sso.target.example/step2', true, -3, 'net::ERR_ABORTED', surface);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(settled, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError, undefined);

    // 5. Unsuperseded ERR_ABORTED (-3) on current navigation is NOT silently swallowed: surfaces in-host error with retry.
    executor.onNativeError('https://sso.target.example/step2', true, -3, 'net::ERR_ABORTED', surface);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(settled, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError?.kind, 'network');
    assert.equal(harness.latest?.navigationError?.retryable, true);

    // 6. finishInteractive while navigationError is active must be ignored; retry clears error and completes cleanly.
    executor.finishInteractive(surface);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(settled, false);

    const retryLoad = nextLoadUrl();
    assert.equal(executor.retryInteractive(surface, harness.latest?.navigationError?.generation), true);
    assert.deepEqual(await retryLoad, ['https://sso.target.example/step2']);
    assert.equal(harness.latest?.navigationError, undefined);
    state.cookies = [
      { name: 'sid', value: 'ok', domain: 'sso.target.example', path: '/', isSecure: true, isHttpOnly: true, isSessionCookie: true },
    ];
    assert.equal(executor.onPageEnd('https://sso.target.example/step2', surface), true);
    executor.finishInteractive(surface);
    await loginPromise;
    assert.equal(harness.presentations.at(-1)?.visible, false);
    assert.ok(state.clearHostIpCalls.includes('login.origin.example'));
    assert.ok(state.clearHostIpCalls.includes('sso.target.example'));
  } finally {
    state.cookies = [];
    state.dnsTargets.delete('login.origin.example');
    state.dnsTargets.delete('sso.target.example');
    harness.detach();
  }
});

test('P0-B: redirect without pre-pin abort does not leak stale -3 allowance after pageEnd, and finish racing a native error stays open', async () => {
  state.dnsTargets.set('origin2.example', { route: 'direct', host: 'origin2.example', port: 443, addresses: ['203.0.113.51'] });
  state.dnsTargets.set('target2.example', { route: 'direct', host: 'target2.example', port: 443, addresses: ['203.0.113.52'] });

  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    const initialLoad = nextLoadUrl();
    let settled = false;
    const loginPromise = executor.openInteractive('https://origin2.example/auth', 'profile-p0b-noleak', 'Login', () => true, undefined, 8504)
      .finally(() => { settled = true; });
    const rejected = assert.rejects(loginPromise, { code: 'CANCELLED' });
    await initialLoad;
    const surface = harness.surface!;

    // Redirect without injecting a pre-pin -3; page finishes normally.
    const redirectLoad = nextLoadUrl();
    assert.equal(executor.blockNetworkUrl('https://target2.example/oauth', surface, true, 'GET'), true);
    await redirectLoad;
    assert.equal(executor.onPageEnd('https://target2.example/oauth', surface), true);

    // A later unsuperseded -3 must NOT be swallowed by an unused pre-pin abort allowance.
    executor.observeDiagnosticPageBegin('https://target2.example/oauth', surface);
    // User taps finish during in-flight load which then fails -> error must cancel premature completion and stay open!
    executor.finishInteractive(surface);
    executor.onNativeError('https://target2.example/oauth', true, -3, 'net::ERR_ABORTED', surface);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(settled, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError?.kind, 'network');

    executor.cancelInteractive(surface);
    await rejected;
  } finally {
    state.dnsTargets.delete('origin2.example');
    state.dnsTargets.delete('target2.example');
    harness.detach();
  }
});

test('P0-B: interactive network failure and TLS error keep host visible with in-host error, preserve strict TLS, allow retry and user cancel cleanup', async () => {
  state.setHostIpCalls.length = 0;
  state.clearHostIpCalls.length = 0;
  state.loadUrlCalls.length = 0;
  state.dnsTargets.set('netfail.example', { route: 'direct', host: 'netfail.example', port: 443, addresses: ['203.0.113.41'] });
  state.dnsTargets.set('badtls.example', { route: 'direct', host: 'badtls.example', port: 443, addresses: ['203.0.113.42'] });

  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    // Part A: Network connection timeout keeps interactive host open and allows retry to succeed (even after HTTP 403).
    const netLoad = nextLoadUrl();
    let netSettled = false;
    const netPromise = executor.openInteractive(
      'https://netfail.example/login?secret=abc',
      'profile-p0b-netfail',
      'Login',
      () => true,
      undefined,
      8502,
    ).finally(() => { netSettled = true; });
    await netLoad;
    const netSurface = harness.surface!;
    assert.ok(netSurface);

    executor.onNativeError('https://netfail.example/login?secret=abc', true, -118, 'net::ERR_CONNECTION_TIMED_OUT', netSurface);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(netSettled, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError?.kind, 'network');
    assert.equal(harness.latest?.navigationError?.code, -118);
    assert.equal(harness.latest?.navigationError?.retryable, true);
    assert.ok(!harness.latest?.navigationError?.message.includes('secret=abc'));
    // Stale generation retry must be rejected.
    assert.equal(executor.retryInteractive(netSurface, (harness.latest?.navigationError?.generation ?? 0) + 99), false);

    // Real retry reloads URL and keeps HTTP error pages interactive.
    const retriedLoad = nextLoadUrl();
    assert.equal(executor.retryInteractive(netSurface, harness.latest?.navigationError?.generation), true);
    assert.deepEqual(await retriedLoad, ['https://netfail.example/login?secret=abc']);
    assert.equal(harness.latest?.navigationError, undefined);
    executor.onNativeHttpError('https://netfail.example/login?secret=abc', true, 403, netSurface);
    assert.equal(netSettled, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(executor.onPageEnd('https://netfail.example/login?secret=abc', netSurface), true);
    executor.finishInteractive(netSurface);
    await netPromise;

    // Part B: TLS error never bypasses certificate validation, keeps host open with TLS error even if onPageEnd fires for error page, and user cancel releases all resources.
    harness.reset();
    const tlsLoad = nextLoadUrl();
    let tlsSettled = false;
    const tlsPromise = executor.openInteractive(
      'https://badtls.example/login',
      'profile-p0b-tls',
      'Login',
      () => true,
      undefined,
      8503,
    ).finally(() => { tlsSettled = true; });
    const tlsRejected = assert.rejects(tlsPromise, { code: 'CANCELLED' });
    await tlsLoad;
    const tlsSurface = harness.surface!;
    assert.ok(tlsSurface);

    executor.onNativeError('https://badtls.example/login', true, -202, 'net::ERR_CERT_AUTHORITY_INVALID', tlsSurface);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(tlsSettled, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError?.kind, 'tls');
    assert.equal(harness.latest?.navigationError?.code, -202);
    assert.match(harness.latest?.navigationError?.title ?? '', /安全|证书/);

    // Subsequent onPageEnd for the same failed navigation generation must NOT clear the TLS error state.
    assert.equal(executor.onPageEnd('https://badtls.example/login', tlsSurface), false);
    assert.equal(harness.latest?.navigationError?.kind, 'tls');

    // User cancels cleanly -> rejects with CANCELLED, hides presentation, clears host IP pin.
    executor.cancelInteractive(tlsSurface);
    await tlsRejected;
    assert.equal(harness.latest?.visible, false);
    assert.ok(state.clearHostIpCalls.includes('badtls.example'));
  } finally {
    state.dnsTargets.delete('netfail.example');
    state.dnsTargets.delete('badtls.example');
    harness.detach();
  }
});

test('P0-B: relative loginUrl passed to openInteractive throws clear diagnosable error', async () => {
  const executor = new ArkWebExecutor();
  await assert.rejects(
    executor.openInteractive('/login', 'profile-p0b-rel', 'Login', () => true),
    (error: Error & { code?: string }) =>
      error.code === 'RELATIVE_LOGIN_URL' && /相对路径|loginUrl/.test(error.message),
  );
});
