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
  canGoBack: false,
  controllerAttached: false,
  proxyApply: undefined as ((ack: () => void) => void) | undefined,
  proxyRemove: undefined as ((ack: () => void) => void) | undefined,
  onAttach: undefined as ((controller: unknown) => void) | undefined,
  onLoadUrl: undefined as ((url: string, headers: unknown) => void) | undefined,
  runJavaScriptImpl: undefined as ((script: string) => Promise<string>) | undefined,
  currentUrl: undefined as string | undefined,
  getUrlImpl: undefined as (() => string) | undefined,
  fetchAllCookiesImpl: undefined as (() => Promise<typeof state.cookies>) | undefined,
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
          fetchAllCookies() { return s.fetchAllCookiesImpl ? s.fetchAllCookiesImpl() : Promise.resolve(s.cookies); },
        },
        ProxyConfig: class { insertDirectRule() {} },
        ProxyController: {
          applyProxyOverride(_c, cb) { if (s.proxyApply) s.proxyApply(cb); else cb?.(); },
          removeProxyOverride(cb) { if (s.proxyRemove) s.proxyRemove(cb); else cb?.(); },
        },
        WebviewController: class {
          loadUrl(url, headers) {
            s.currentUrl = url;
            s.loadUrlCalls.push({ url, headers });
            if (s.onLoadUrl) s.onLoadUrl(url, headers);
            s.navigation.emit('loadUrl', url);
          }
          loadData(body) { s.navigation.emit('loadData', body); }
          runJavaScript(script) {
            return s.runJavaScriptImpl ? s.runJavaScriptImpl(script) : Promise.resolve('"<html></html>"');
          }
          getUrl() { return s.getUrlImpl ? s.getUrlImpl() : (s.currentUrl ?? 'https://sso.partner.example/done'); }
          getTitle() { return 'Login'; }
          stop() { s.stopCalls += 1; }
          refresh() { s.navigation.emit('refresh'); }
          backward() { s.navigation.emit('backward'); }
          forward() { s.navigation.emit('forward'); }
          accessBackward() { return s.canGoBack; }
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
      export function registerNetworkMetadataInvalidatedListener() { return () => {}; }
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

    state.getUrlImpl = () => 'https://sso.partner.example/done';
    executor.onPageEnd('https://sso.partner.example/done', attachedSurface as never);
    executor.finishInteractive(attachedSurface as never);
    await interactivePromise;
    state.getUrlImpl = undefined;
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
      // DNS lookup failure for unpinned main-frame redirect keeps interactive login open in recoverable error state and must NOT poison setHostIpCalls.
      let freeSettled = false;
      const freeCancelled = assert.rejects(freePromise.finally(() => { freeSettled = true; }), { code: 'CANCELLED' });
      (state as { dnsFailures?: Set<string> }).dnsFailures = new Set(['fail.partner.example']);
      assert.equal(freeExecutor.blockNetworkUrl('https://fail.partner.example/oauth', freeSurface as never, true, 'GET'), true);
      await nextTurn();
      assert.equal(freeSettled, false);
      assert.equal(state.setHostIpCalls.some((c) => c.host === 'fail.partner.example'), false);
      delete (state as { dnsFailures?: Set<string> }).dnsFailures;
      freeExecutor.cancelInteractive(freeSurface as never);
      await freeCancelled;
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
    state.getUrlImpl = undefined;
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

test('P0-B2 Defect 1: stopping before first pageEnd does not deadlock finish, clear, refresh, or cancel', async () => {
  state.dnsTargets.set('stop-deadlock.example', { route: 'direct', host: 'stop-deadlock.example', port: 443, addresses: ['203.0.113.61'] });
  state.cookies = [];
  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    // Part A: Initial load -> Stop before pageEnd -> Finish -> Cancel MUST immediately cancel (no 601s lock-out).
    const load1 = nextLoadUrl();
    const p1 = executor.openInteractive('https://stop-deadlock.example/login', 'p0b2-stop-cancel', 'Login', () => true, undefined, 8601);
    const rejected1 = assert.rejects(p1, { code: 'CANCELLED' });
    await load1;
    const s1 = harness.surface!;
    assert.ok(s1);
    executor.observeDiagnosticPageBegin('https://stop-deadlock.example/login', s1);
    assert.equal(executor.navigateInteractive(s1, 'stop'), true);
    // Tap finish while page is stopped (no pageEnd), then tap cancel -> must not lock out cancel!
    executor.finishInteractive(s1);
    executor.cancelInteractive(s1);
    await Promise.race([
      rejected1,
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('DEADLOCK_CANCEL_AFTER_FINISH')), 500)),
    ]);

    // Part B: Initial load -> Stop before pageEnd -> Finish (without further action) must NOT hang 601s waiting for a dead pageEnd.
    harness.reset();
    const load2 = nextLoadUrl();
    const p2 = executor.openInteractive('https://stop-deadlock.example/login', 'p0b2-stop-finish', 'Login', () => true, undefined, 8602);
    await load2;
    const s2 = harness.surface!;
    executor.observeDiagnosticPageBegin('https://stop-deadlock.example/login', s2);
    assert.equal(executor.navigateInteractive(s2, 'stop'), true);
    executor.finishInteractive(s2);
    await Promise.race([
      p2,
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('DEADLOCK_FINISH_AFTER_STOP')), 1000)),
    ]);

    // Part C: Tap finish while initial load is still in-flight (before pageEnd) -> Clear session interrupts wait immediately and reopens.
    harness.reset();
    let clearCalls = 0;
    const load3 = nextLoadUrl();
    const p3 = executor.openInteractive(
      'https://stop-deadlock.example/login',
      'p0b2-finish-then-clear',
      'Login',
      () => true,
      async () => {
        clearCalls += 1;
        await CookieSessionStore.instance.clearSession('p0b2-finish-then-clear');
        return { cookiesCleared: true, report: 'cleared' };
      },
      8603,
    );
    const rejected3 = assert.rejects(p3, { code: 'CANCELLED' });
    await load3;
    const s3 = harness.surface!;
    executor.observeDiagnosticPageBegin('https://stop-deadlock.example/login', s3);
    executor.finishInteractive(s3);
    const reopened = nextLoadUrl();
    assert.equal(executor.requestInteractiveSessionClear(s3), true);
    await Promise.race([
      reopened,
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('DEADLOCK_CLEAR_AFTER_FINISH')), 1000)),
    ]);
    assert.equal(clearCalls, 1);
    assert.ok(harness.surface && harness.surface.id !== s3.id);
    executor.cancelInteractive(harness.surface!);
    await rejected3;

    // Part D: Tap finish while initial load is in-flight -> Refresh still works, cancels premature finish, then real pageEnd + finish succeeds.
    harness.reset();
    const load4 = nextLoadUrl();
    const p4 = executor.openInteractive('https://stop-deadlock.example/login', 'p0b2-finish-then-refresh', 'Login', () => true, undefined, 8604);
    await load4;
    const s4 = harness.surface!;
    executor.observeDiagnosticPageBegin('https://stop-deadlock.example/login', s4);
    executor.finishInteractive(s4);
    const refreshed = once(state.navigation, 'refresh', { signal: AbortSignal.timeout(1000) });
    assert.equal(executor.navigateInteractive(s4, 'refresh'), true);
    await refreshed;
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(harness.latest?.visible, true);
    assert.equal(executor.onPageEnd('https://stop-deadlock.example/login', s4), true);
    executor.finishInteractive(s4);
    await p4;

    // Part E: Stop before first pageEnd -> Refresh MUST reload the stopped URL, accept pageBegin/pageEnd, and complete.
    harness.reset();
    const load5 = nextLoadUrl();
    const p5 = executor.openInteractive('https://stop-deadlock.example/login', 'p0b2-stop-then-refresh', 'Login', () => true, undefined, 8605);
    await load5;
    const s5 = harness.surface!;
    executor.observeDiagnosticPageBegin('https://stop-deadlock.example/login', s5);
    assert.equal(executor.navigateInteractive(s5, 'stop'), true);
    const reloadAfterStop = nextLoadUrl();
    assert.equal(executor.navigateInteractive(s5, 'refresh'), true);
    await reloadAfterStop;
    assert.equal(executor.observeDiagnosticPageBegin('https://stop-deadlock.example/login', s5), true);
    assert.equal(executor.onPageEnd('https://stop-deadlock.example/login', s5), true);
    executor.finishInteractive(s5);
    await p5;
  } finally {
    executor.cancel(8601);
    executor.cancel(8602);
    executor.cancel(8603);
    executor.cancel(8604);
    executor.cancel(8605);
    state.dnsTargets.delete('stop-deadlock.example');
    harness.detach();
  }
});

test('P0-B2 Defect 2A/2B: late A callbacks (-3, -107, HTTP 403, pageEnd, pageBegin) cannot defeat or prematurely ready B in interactive or background execute', async () => {
  state.dnsTargets.set('origin-a.example', { route: 'direct', host: 'origin-a.example', port: 443, addresses: ['203.0.113.71'] });
  state.dnsTargets.set('target-b.example', { route: 'direct', host: 'target-b.example', port: 443, addresses: ['203.0.113.72'] });
  state.dnsTargets.set('bg-nav.example', { route: 'direct', host: 'bg-nav.example', port: 443, addresses: ['203.0.113.73'] });

  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    // Part 1: Interactive mode — A superseded by B
    const loadA = nextLoadUrl();
    let settled = false;
    const loginPromise = executor.openInteractive('https://origin-a.example/step1', 'p0b2-nav-int', 'Login', () => true, undefined, 8611)
      .finally(() => { settled = true; });
    await loadA;
    const surface = harness.surface!;
    executor.observeDiagnosticPageBegin('https://origin-a.example/step1', surface);

    const loadB = nextLoadUrl();
    assert.equal(executor.blockNetworkUrl('https://target-b.example/step2', surface, true, 'GET'), true);
    await loadB;
    executor.observeDiagnosticPageBegin('https://target-b.example/step2', surface);

    // Late A pageEnd & pageBegin must be rejected and NOT prematurely ready B or overwrite active URL.
    assert.equal(executor.onPageEnd('https://origin-a.example/step1', surface), false);
    assert.equal(executor.observeDiagnosticPageBegin('https://origin-a.example/step1', surface), false);
    // Late A -3, -107 (TLS), HTTP 403, HTTP 407 must be discarded and NOT put B into error state.
    executor.onNativeError('https://origin-a.example/step1', true, -3, 'net::ERR_ABORTED', surface);
    executor.onNativeError('https://origin-a.example/step1', true, -107, 'net::ERR_SSL_PROTOCOL_ERROR', surface);
    executor.onNativeHttpError('https://origin-a.example/step1', true, 403, surface);
    executor.onNativeHttpError('https://origin-a.example/step1', true, 407, surface);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(settled, false);
    assert.equal(harness.latest?.navigationError, undefined);

    // B finishes cleanly; late A -107 even after B pageEnd is still ignored!
    assert.equal(executor.onPageEnd('https://target-b.example/step2', surface), true);
    executor.onNativeError('https://origin-a.example/step1', true, -107, 'net::ERR_SSL_PROTOCOL_ERROR', surface);
    assert.equal(harness.latest?.navigationError, undefined);
    executor.finishInteractive(surface);
    await loginPromise;

    // Part 2: Non-interactive background execute() — same-host A -> B
    harness.reset();
    const bgLoad = nextLoadUrl();
    const bgPromise = executor.execute({ document: { kind: 'url', url: 'https://bg-nav.example/a' }, javaScript: 'document.title', timeoutMillis: 5000 }, 8612);
    await bgLoad;
    const bgSurface = harness.surface!;
    executor.observeDiagnosticPageBegin('https://bg-nav.example/a', bgSurface);
    // Same-host redirect from /a to /b
    assert.equal(executor.blockNetworkUrl('https://bg-nav.example/b', bgSurface, true, 'GET'), false);
    executor.observeDiagnosticPageBegin('https://bg-nav.example/b', bgSurface);

    // Late A pageEnd must NOT prematurely ready B; late A -3, -107, HTTP 403 must NOT kill B!
    assert.equal(executor.onPageEnd('https://bg-nav.example/a', bgSurface), false);
    executor.onNativeError('https://bg-nav.example/a', true, -3, 'net::ERR_ABORTED', bgSurface);
    executor.onNativeError('https://bg-nav.example/a', true, -107, 'net::ERR_SSL_PROTOCOL_ERROR', bgSurface);
    executor.onNativeHttpError('https://bg-nav.example/a', true, 403, bgSurface);

    // B finishes cleanly and resolves!
    assert.equal(executor.onPageEnd('https://bg-nav.example/b', bgSurface), true);
    const bgResult = await bgPromise;
    assert.equal(bgResult['value'], '<html></html>');

    // Part 3: Strict security preserved — real -107 on CURRENT navigation B still fails!
    harness.reset();
    const bgTlsLoad = nextLoadUrl();
    const bgTlsPromise = executor.execute({ document: { kind: 'url', url: 'https://bg-nav.example/tls' }, javaScript: 'document.title', timeoutMillis: 5000 }, 8613);
    const bgTlsRejected = assert.rejects(bgTlsPromise, (err: { code?: string }) => err?.code === 'TLS_ERROR');
    await bgTlsLoad;
    const bgTlsSurface = harness.surface!;
    executor.observeDiagnosticPageBegin('https://bg-nav.example/tls', bgTlsSurface);
    executor.onNativeError('https://bg-nav.example/tls', true, -107, 'net::ERR_SSL_PROTOCOL_ERROR', bgTlsSurface);
    await bgTlsRejected;
  } finally {
    executor.cancel(8611);
    executor.cancel(8612);
    executor.cancel(8613);
    state.dnsTargets.delete('origin-a.example');
    state.dnsTargets.delete('target-b.example');
    state.dnsTargets.delete('bg-nav.example');
    harness.detach();
  }
});

test('P0-B2 Defect 2C: late async DNS success or failure for superseded redirect A does not reload B back to A or kill B', async () => {
  state.dnsTargets.set('dns-origin.example', { route: 'direct', host: 'dns-origin.example', port: 443, addresses: ['203.0.113.81'] });
  state.dnsTargets.set('dns-b.example', { route: 'direct', host: 'dns-b.example', port: 443, addresses: ['203.0.113.82'] });

  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    // Subcase 1: Late async DNS SUCCESS for A must NOT setHostIP or loadUrl(A) after B starts.
    const load1 = nextLoadUrl();
    const p1 = executor.openInteractive('https://dns-origin.example/start', 'p0b2-dns-succ', 'Login', () => true, undefined, 8621);
    await load1;
    const s1 = harness.surface!;

    const heldDnsA = Promise.withResolvers<DnsRecord>();
    const dnsADelivered = Promise.withResolvers<void>();
    (state.dnsTargets as Map<string, unknown>).set('slow-a.example', {
      then(onFulfilled: (v: DnsRecord) => void) {
        return heldDnsA.promise.then((v) => { onFulfilled(v); dnsADelivered.resolve(); });
      },
    });
    assert.equal(executor.blockNetworkUrl('https://slow-a.example/oauth', s1, true, 'GET'), true);
    // Before slow-a DNS completes, redirect B supersedes it and loads.
    const loadB = nextLoadUrl();
    assert.equal(executor.blockNetworkUrl('https://dns-b.example/step2', s1, true, 'GET'), true);
    await loadB;
    const loadsBefore = state.loadUrlCalls.length;
    const setIpBefore = state.setHostIpCalls.length;

    // Now stale slow-a DNS resolves!
    heldDnsA.resolve({ route: 'direct', host: 'slow-a.example', port: 443, addresses: ['203.0.113.83'] });
    await dnsADelivered.promise;
    await nextTurn();
    assert.equal(state.setHostIpCalls.slice(setIpBefore).some((c) => c.host === 'slow-a.example'), false);
    assert.equal(state.loadUrlCalls.slice(loadsBefore).some((c) => c.url === 'https://slow-a.example/oauth'), false);
    assert.equal(executor.onPageEnd('https://dns-b.example/step2', s1), true);
    executor.finishInteractive(s1);
    await p1;

    // Subcase 2: Late async DNS FAILURE for A must NOT failNativeJob on B.
    harness.reset();
    const load2 = nextLoadUrl();
    let settled2 = false;
    const p2 = executor.openInteractive('https://dns-origin.example/start', 'p0b2-dns-fail', 'Login', () => true, undefined, 8622)
      .finally(() => { settled2 = true; });
    await load2;
    const s2 = harness.surface!;

    const heldFailA = Promise.withResolvers<DnsRecord>();
    const failADelivered = Promise.withResolvers<void>();
    (state.dnsTargets as Map<string, unknown>).set('slow-fail-a.example', {
      then(_onFulfilled: (v: DnsRecord) => void, onRejected: (e: unknown) => void) {
        return heldFailA.promise.then(_onFulfilled, (e) => { onRejected(e); failADelivered.resolve(); });
      },
    });
    assert.equal(executor.blockNetworkUrl('https://slow-fail-a.example/oauth', s2, true, 'GET'), true);
    const loadB2 = nextLoadUrl();
    assert.equal(executor.blockNetworkUrl('https://dns-b.example/step2', s2, true, 'GET'), true);
    await loadB2;

    heldFailA.reject(new Error('DNS_FAILED'));
    await failADelivered.promise;
    await nextTurn();
    assert.equal(settled2, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(executor.onPageEnd('https://dns-b.example/step2', s2), true);
    executor.finishInteractive(s2);
    await p2;
  } finally {
    executor.cancel(8621);
    executor.cancel(8622);
    state.dnsTargets.delete('dns-origin.example');
    state.dnsTargets.delete('dns-b.example');
    state.dnsTargets.delete('slow-a.example');
    state.dnsTargets.delete('slow-fail-a.example');
    harness.detach();
  }
});

test('P0-B2 Boundary 3.5: queued background execute honors cancel and timeout while interactive login occupies ArkWebExecutor', async () => {
  state.dnsTargets.set('queue-host.example', { route: 'direct', host: 'queue-host.example', port: 443, addresses: ['203.0.113.91'] });
  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    const loginLoad = nextLoadUrl();
    const loginPromise = executor.openInteractive('https://queue-host.example/login', 'p0b2-queue-login', 'Login', () => true, undefined, 8631);
    await loginLoad;
    const loginSurface = harness.surface!;

    // 1. Background execute with short timeout rejects with TIMEOUT while interactive login stays open.
    const timedOut = executor.execute({ document: { kind: 'url', url: 'https://queue-host.example/bg1' }, javaScript: '1', timeoutMillis: 50 }, 8632);
    await Promise.race([
      assert.rejects(timedOut, (err: { code?: string }) => err?.code === 'TIMEOUT'),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('QUEUED_BG_TIMEOUT_STALLED')), 500)),
    ]);

    // 2. Background execute cancelled while queued rejects immediately with CANCELLED while interactive login stays open.
    const cancelled = executor.execute({ document: { kind: 'url', url: 'https://queue-host.example/bg2' }, javaScript: '1', timeoutMillis: 30_000 }, 8633);
    executor.cancel(8633);
    await Promise.race([
      assert.rejects(cancelled, (err: { code?: string }) => err?.code === 'CANCELLED'),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('QUEUED_BG_CANCEL_STALLED')), 500)),
    ]);

    // Interactive login is unaffected and completes cleanly.
    assert.equal(executor.onPageEnd('https://queue-host.example/login', loginSurface), true);
    executor.finishInteractive(loginSurface);
    await loginPromise;
  } finally {
    executor.cancel(8631);
    executor.cancel(8632);
    executor.cancel(8633);
    state.dnsTargets.delete('queue-host.example');
    harness.detach();
  }
});

test('P0-B2: onInterceptRequest after onPageBegin and history back to prior URL do not swallow real ERR_ABORTED', async () => {
  state.dnsTargets.set('revisit.example', { route: 'direct', host: 'revisit.example', port: 443, addresses: ['203.0.113.92'] });
  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    // Subcase 1: onPageBegin followed by onInterceptRequest (blockNetworkUrl) for the same in-flight URL
    // must NOT falsely push a self-superseded entry that swallows a real -3.
    const load1 = nextLoadUrl();
    const p1 = executor.openInteractive('https://revisit.example/step1', 'p0b2-self-abort', 'Login', () => true, undefined, 8641);
    const rejected1 = assert.rejects(p1, { code: 'CANCELLED' });
    await load1;
    const s1 = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin('https://revisit.example/step1', s1), true);
    assert.equal(executor.blockNetworkUrl('https://revisit.example/step1', s1, true, 'GET'), false);
    executor.onNativeError('https://revisit.example/step1', true, -3, 'net::ERR_ABORTED', s1);
    await nextTurn();
    assert.equal(harness.latest?.navigationError?.kind, 'network');
    executor.cancelInteractive(s1);
    await rejected1;

    // Subcase 2: Navigating A -> B -> Back to A accepts A and does NOT let A's ancient gen-1 superseded entry swallow a real -3 on A.
    harness.reset();
    const load2 = nextLoadUrl();
    const p2 = executor.openInteractive('https://revisit.example/a', 'p0b2-back-abort', 'Login', () => true, undefined, 8642);
    const rejected2 = assert.rejects(p2, { code: 'CANCELLED' });
    await load2;
    const s2 = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin('https://revisit.example/a', s2), true);
    assert.equal(executor.onPageEnd('https://revisit.example/a', s2), true);
    assert.equal(executor.blockNetworkUrl('https://revisit.example/b', s2, true, 'GET'), false);
    assert.equal(executor.observeDiagnosticPageBegin('https://revisit.example/b', s2), true);
    assert.equal(executor.onPageEnd('https://revisit.example/b', s2), true);

    state.canGoBack = true;
    const backNav = once(state.navigation, 'backward', { signal: AbortSignal.timeout(1000) });
    assert.equal(executor.navigateInteractive(s2, 'back'), true);
    await backNav;
    assert.equal(executor.observeDiagnosticPageBegin('https://revisit.example/a', s2), true);
    executor.onNativeError('https://revisit.example/a', true, -3, 'net::ERR_ABORTED', s2);
    await nextTurn();
    assert.equal(harness.latest?.navigationError?.kind, 'network');
    executor.cancelInteractive(s2);
    await rejected2;
  } finally {
    state.canGoBack = false;
    executor.cancel(8641);
    executor.cancel(8642);
    state.dnsTargets.delete('revisit.example');
    harness.detach();
  }
});

test('R1-A Defect 1: tapping finish while cross-origin redirect B is awaiting DNS admission must NOT succeed with old page A', async () => {
  state.dnsTargets.set('r1a-origin.example', { route: 'direct', host: 'r1a-origin.example', port: 443, addresses: ['203.0.113.101'] });
  const heldDnsB = Promise.withResolvers<DnsRecord>();
  const dnsBStarted = Promise.withResolvers<void>();
  (state.dnsTargets as Map<string, unknown>).set('r1a-pending-b.example', {
    then(onFulfilled: (v: DnsRecord) => void) {
      dnsBStarted.resolve();
      return heldDnsB.promise.then(onFulfilled);
    },
  });
  state.getUrlImpl = () => 'https://r1a-origin.example/login';
  state.runJavaScriptImpl = async () => '"<html>A</html>"';

  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    const loadA = nextLoadUrl();
    let settled = false;
    const loginPromise = executor.openInteractive('https://r1a-origin.example/login', 'r1a-defect1', 'Login', () => true, undefined, 8701)
      .finally(() => { settled = true; });
    await loadA;
    const surface = harness.surface!;
    assert.ok(surface);
    assert.equal(executor.observeDiagnosticPageBegin('https://r1a-origin.example/login', surface), true);
    assert.equal(executor.onPageEnd('https://r1a-origin.example/login', surface), true);
    await new Promise((r) => setTimeout(r, 550));

    // Cross-origin redirect B starts and blocks on DNS admission.
    assert.equal(executor.blockNetworkUrl('https://r1a-pending-b.example/oauth', surface, true, 'GET'), true);
    await dnsBStarted.promise;
    assert.equal((harness.latest as { navigationPending?: boolean } | undefined)?.navigationPending, true);

    // User taps finish while B is still awaiting DNS admission -> must NOT settle with A!
    executor.finishInteractive(surface);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(settled, false);
    assert.equal(harness.latest?.visible, true);

    // Resolve B DNS -> B loads and completes -> still waits for explicit user finish on B.
    const loadB = nextLoadUrl();
    heldDnsB.resolve({ route: 'direct', host: 'r1a-pending-b.example', port: 443, addresses: ['203.0.113.102'] });
    await loadB;
    assert.equal((harness.latest as { navigationPending?: boolean } | undefined)?.navigationPending, false);
    state.getUrlImpl = () => 'https://r1a-pending-b.example/oauth';
    state.runJavaScriptImpl = async () => '"<html>B</html>"';
    assert.equal(executor.observeDiagnosticPageBegin('https://r1a-pending-b.example/oauth', surface), true);
    assert.equal(executor.onPageEnd('https://r1a-pending-b.example/oauth', surface), true);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(settled, false);

    executor.finishInteractive(surface);
    const result = await loginPromise;
    assert.equal(result['value'], '<html>B</html>');
    assert.equal(result['finalUrl'], 'https://r1a-pending-b.example/oauth');

    // Also verify cancel and clear remain allowed during cross-origin DNS admission.
    harness.reset();
    const heldDnsCancel = Promise.withResolvers<DnsRecord>();
    const cancelDnsStarted = Promise.withResolvers<void>();
    (state.dnsTargets as Map<string, unknown>).set('r1a-pending-cancel.example', {
      then(onFulfilled: (v: DnsRecord) => void) {
        cancelDnsStarted.resolve();
        return heldDnsCancel.promise.then(onFulfilled);
      },
    });
    let clearCalled = 0;
    const loadClear = nextLoadUrl();
    const clearPromise = executor.openInteractive(
      'https://r1a-origin.example/login',
      'r1a-defect1-clear',
      'Login',
      () => true,
      async () => {
        clearCalled += 1;
        await CookieSessionStore.instance.clearSession('r1a-defect1-clear');
        return { cookiesCleared: true, report: 'cleared' };
      },
      8706,
    );
    const clearRejected = assert.rejects(clearPromise, { code: 'CANCELLED' });
    await loadClear;
    const clearSurface = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin('https://r1a-origin.example/login', clearSurface), true);
    assert.equal(executor.onPageEnd('https://r1a-origin.example/login', clearSurface), true);
    assert.equal(executor.blockNetworkUrl('https://r1a-pending-cancel.example/oauth', clearSurface, true, 'GET'), true);
    await cancelDnsStarted.promise;
    assert.equal(harness.latest?.navigationPending, true);
    const reopenedLoad = nextLoadUrl();
    assert.equal(executor.requestInteractiveSessionClear(clearSurface), true);
    await reopenedLoad;
    assert.equal(clearCalled, 1);
    assert.ok(harness.surface && harness.surface.id !== clearSurface.id);
    executor.cancelInteractive(harness.surface!);
    await clearRejected;
    heldDnsCancel.resolve({ route: 'direct', host: 'r1a-pending-cancel.example', port: 443, addresses: ['203.0.113.109'] });
  } finally {
    state.getUrlImpl = undefined;
    state.runJavaScriptImpl = undefined;
    executor.cancel(8701);
    executor.cancel(8706);
    state.dnsTargets.delete('r1a-origin.example');
    state.dnsTargets.delete('r1a-pending-b.example');
    state.dnsTargets.delete('r1a-pending-cancel.example');
    harness.detach();
  }
});

test('R1-A Defect 2A: cross-origin redirect DNS failure keeps login UI visible with retryable error (no visible true->false)', async () => {
  state.dnsTargets.set('r1a-dns-a.example', { route: 'direct', host: 'r1a-dns-a.example', port: 443, addresses: ['203.0.113.103'] });
  (state as { dnsFailures?: Set<string> }).dnsFailures = new Set(['r1a-dns-fail-b.example']);

  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    const loadA = nextLoadUrl();
    let settled = false;
    const loginPromise = executor.openInteractive('https://r1a-dns-a.example/login', 'r1a-defect2a', 'Login', () => true, undefined, 8702)
      .finally(() => { settled = true; });
    const rejected = assert.rejects(loginPromise, { code: 'CANCELLED' });
    await loadA;
    const surface = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin('https://r1a-dns-a.example/login', surface), true);
    assert.equal(executor.onPageEnd('https://r1a-dns-a.example/login', surface), true);
    const presentationStartIdx = harness.presentations.length;

    assert.equal(executor.blockNetworkUrl('https://r1a-dns-fail-b.example/oauth', surface, true, 'GET'), true);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(settled, false);
    assert.equal(harness.presentations.slice(presentationStartIdx).some((p) => p.visible === false), false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError?.kind, 'network');
    assert.equal(harness.latest?.navigationError?.retryable, true);

    // Fix DNS and retry -> loads B and succeeds.
    delete (state as { dnsFailures?: Set<string> }).dnsFailures;
    state.dnsTargets.set('r1a-dns-fail-b.example', { route: 'direct', host: 'r1a-dns-fail-b.example', port: 443, addresses: ['203.0.113.104'] });
    const retryLoad = nextLoadUrl();
    assert.equal(executor.retryInteractive(surface, harness.latest?.navigationError?.generation), true);
    assert.deepEqual(await retryLoad, ['https://r1a-dns-fail-b.example/oauth']);
    assert.equal(harness.latest?.navigationError, undefined);
    assert.equal(executor.onPageEnd('https://r1a-dns-fail-b.example/oauth', surface), true);

    executor.cancelInteractive(surface);
    await rejected;
  } finally {
    delete (state as { dnsFailures?: Set<string> }).dnsFailures;
    executor.cancel(8702);
    state.dnsTargets.delete('r1a-dns-a.example');
    state.dnsTargets.delete('r1a-dns-fail-b.example');
    harness.detach();
  }
});

test('R1-A Defect 2B: synchronous controller.loadUrl throw after beginNavigation is NOT swallowed by generation mismatch and enters retryable error', async () => {
  state.dnsTargets.set('r1a-sync-a.example', { route: 'direct', host: 'r1a-sync-a.example', port: 443, addresses: ['203.0.113.105'] });
  state.dnsTargets.set('r1a-sync-b.example', { route: 'direct', host: 'r1a-sync-b.example', port: 443, addresses: ['203.0.113.106'] });
  let shouldThrowLoad = true;
  state.onLoadUrl = (url: string) => {
    if (shouldThrowLoad && url === 'https://r1a-sync-b.example/oauth') {
      throw new Error('SYNC_LOAD_URL_FAILED');
    }
  };

  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    const loadA = nextLoadUrl();
    let settled = false;
    const loginPromise = executor.openInteractive('https://r1a-sync-a.example/login', 'r1a-defect2b', 'Login', () => true, undefined, 8703)
      .finally(() => { settled = true; });
    await loadA;
    const surface = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin('https://r1a-sync-a.example/login', surface), true);
    assert.equal(executor.onPageEnd('https://r1a-sync-a.example/login', surface), true);

    assert.equal(executor.blockNetworkUrl('https://r1a-sync-b.example/oauth', surface, true, 'GET'), true);
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(settled, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError?.kind, 'network');
    assert.equal(harness.latest?.navigationError?.retryable, true);

    // Retry when loadUrl no longer throws succeeds cleanly.
    shouldThrowLoad = false;
    const retryLoad = nextLoadUrl();
    assert.equal(executor.retryInteractive(surface, harness.latest?.navigationError?.generation), true);
    assert.deepEqual(await retryLoad, ['https://r1a-sync-b.example/oauth']);
    assert.equal(harness.latest?.navigationError, undefined);
    assert.equal(executor.onPageEnd('https://r1a-sync-b.example/oauth', surface), true);
    executor.finishInteractive(surface);
    await loginPromise;
  } finally {
    state.onLoadUrl = undefined;
    executor.cancel(8703);
    state.dnsTargets.delete('r1a-sync-a.example');
    state.dnsTargets.delete('r1a-sync-b.example');
    harness.detach();
  }
});

test('R1-A Defect 3: commit races during JS evaluation reject stale value+finalUrl combinations and abort on -107 TLS error', async () => {
  state.dnsTargets.set('r1a-commit-a.example', { route: 'direct', host: 'r1a-commit-a.example', port: 443, addresses: ['203.0.113.107'] });
  state.dnsTargets.set('r1a-commit-b.example', { route: 'direct', host: 'r1a-commit-b.example', port: 443, addresses: ['203.0.113.108'] });

  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    // Subcase A: While A's runJavaScript is awaiting, B completes loading. Must NOT return value=A + finalUrl=B!
    const jsStartedA = Promise.withResolvers<void>();
    const heldJsA = Promise.withResolvers<string>();
    let currentUrl = 'https://r1a-commit-a.example/login';
    state.getUrlImpl = () => currentUrl;
    let jsCallCount = 0;
    state.runJavaScriptImpl = () => {
      jsCallCount += 1;
      if (jsCallCount === 1) {
        jsStartedA.resolve();
        return heldJsA.promise;
      }
      return Promise.resolve('"<html>B</html>"');
    };

    const loadA = nextLoadUrl();
    let settledA = false;
    const promiseA = executor.openInteractive('https://r1a-commit-a.example/login', 'r1a-defect3a', 'Login', () => true, undefined, 8704)
      .finally(() => { settledA = true; });
    await loadA;
    const surfaceA = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin('https://r1a-commit-a.example/login', surfaceA), true);
    assert.equal(executor.onPageEnd('https://r1a-commit-a.example/login', surfaceA), true);

    executor.finishInteractive(surfaceA);
    await jsStartedA.promise;

    // B loads and completes while A's JS evaluation is still pending.
    const loadB = nextLoadUrl();
    assert.equal(executor.blockNetworkUrl('https://r1a-commit-b.example/done', surfaceA, true, 'GET'), true);
    await loadB;
    currentUrl = 'https://r1a-commit-b.example/done';
    assert.equal(executor.observeDiagnosticPageBegin('https://r1a-commit-b.example/done', surfaceA), true);
    assert.equal(executor.onPageEnd('https://r1a-commit-b.example/done', surfaceA), true);

    // Now stale A JS resolves with A's HTML -> MUST be discarded!
    heldJsA.resolve('"<html>A</html>"');
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(settledA, false);
    assert.equal(harness.latest?.visible, true);

    // Explicit finish on B returns B's value + B's URL cleanly.
    executor.finishInteractive(surfaceA);
    const resA = await promiseA;
    assert.equal(resA['value'], '<html>B</html>');
    assert.equal(resA['finalUrl'], 'https://r1a-commit-b.example/done');

    // Subcase B: While A's JS evaluation is waiting, main-frame -107 TLS error arrives -> must NOT resolve/close!
    harness.reset();
    const jsStartedTls = Promise.withResolvers<void>();
    const heldJsTls = Promise.withResolvers<string>();
    currentUrl = 'https://r1a-commit-a.example/login';
    state.runJavaScriptImpl = () => {
      jsStartedTls.resolve();
      return heldJsTls.promise;
    };

    const loadTls = nextLoadUrl();
    let settledTls = false;
    const promiseTls = executor.openInteractive('https://r1a-commit-a.example/login', 'r1a-defect3b', 'Login', () => true, undefined, 8705)
      .finally(() => { settledTls = true; });
    const rejectedTls = assert.rejects(promiseTls, { code: 'CANCELLED' });
    await loadTls;
    const surfaceTls = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin('https://r1a-commit-a.example/login', surfaceTls), true);
    assert.equal(executor.onPageEnd('https://r1a-commit-a.example/login', surfaceTls), true);

    executor.finishInteractive(surfaceTls);
    await jsStartedTls.promise;

    executor.onNativeError('https://r1a-commit-a.example/login', true, -107, 'net::ERR_SSL_PROTOCOL_ERROR', surfaceTls);
    heldJsTls.resolve('"<html>A</html>"');
    await new Promise((r) => setTimeout(r, 100));

    assert.equal(settledTls, false);
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.navigationError?.kind, 'tls');
    assert.equal(harness.latest?.navigationError?.code, -107);

    executor.cancelInteractive(surfaceTls);
    await rejectedTls;
  } finally {
    state.getUrlImpl = undefined;
    state.runJavaScriptImpl = undefined;
    executor.cancel(8704);
    executor.cancel(8705);
    state.dnsTargets.delete('r1a-commit-a.example');
    state.dnsTargets.delete('r1a-commit-b.example');
    harness.detach();
  }
});

test('R2-A Invariant 1A: same-document revisit /login -> /done -> /login during JS capture discards stale /done HTML and waits for /login completion', async () => {
  state.dnsTargets.set('r2a-samedoc-js.example', { route: 'direct', host: 'r2a-samedoc-js.example', port: 443, addresses: ['203.0.113.111'] });
  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    const loginUrl = 'https://r2a-samedoc-js.example/login';
    const doneUrl = 'https://r2a-samedoc-js.example/done';
    let currentUrl = loginUrl;
    state.getUrlImpl = () => currentUrl;
    const jsStartedDone = Promise.withResolvers<void>();
    const heldJsDone = Promise.withResolvers<string>();
    let jsPhase: 'done' | 'revisit' = 'done';
    state.runJavaScriptImpl = () => {
      if (jsPhase === 'done') {
        jsStartedDone.resolve();
        return heldJsDone.promise;
      }
      return Promise.resolve('"<html>LOGIN_REVISIT</html>"');
    };

    const loadA = nextLoadUrl();
    let settled = false;
    const loginPromise = executor.openInteractive(loginUrl, 'r2a-samedoc-js', 'Login', () => true, undefined, 8801)
      .finally(() => { settled = true; });
    await loadA;
    const surface = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, surface), true);
    assert.equal(executor.onPageEnd(loginUrl, surface), true);

    // Move to /done so /login is recorded in supersededNavigations.
    assert.equal(executor.blockNetworkUrl(doneUrl, surface, true, 'GET'), false);
    currentUrl = doneUrl;
    assert.equal(executor.observeDiagnosticPageBegin(doneUrl, surface), true);
    assert.equal(executor.onPageEnd(doneUrl, surface), true);

    executor.finishInteractive(surface);
    await jsStartedDone.promise;

    // While /done JS capture is pending, WebView navigates back to /login via same-document navigation.
    currentUrl = loginUrl;
    executor.onSameDocumentNavigation(loginUrl, surface);
    jsPhase = 'revisit';
    heldJsDone.resolve('"<html>DONE</html>"');
    await new Promise((r) => setTimeout(r, 120));

    assert.equal(settled, false, 'Must NOT resolve with value=/done + finalUrl=/login');
    assert.equal(harness.latest?.visible, true);
    assert.equal(harness.latest?.currentUrl, 'https://r2a-samedoc-js.example/…');

    // Wait for page settle on revisited /login and explicitly finish.
    await new Promise((r) => setTimeout(r, 550));
    executor.finishInteractive(surface);
    const result = await loginPromise;
    assert.equal(result['value'], '<html>LOGIN_REVISIT</html>');
    assert.equal(result['finalUrl'], loginUrl);
  } finally {
    state.getUrlImpl = undefined;
    state.runJavaScriptImpl = undefined;
    executor.cancel(8801);
    state.dnsTargets.delete('r2a-samedoc-js.example');
    harness.detach();
  }
});

test('R2-A Invariant 1B: same-document revisit /login -> /done -> /login during Cookie capture discards stale commit and never writes old cookies', async () => {
  state.dnsTargets.set('r2a-samedoc-ck.example', { route: 'direct', host: 'r2a-samedoc-ck.example', port: 443, addresses: ['203.0.113.112'] });
  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  const profileId = 'r2a-samedoc-cookie';
  try {
    const loginUrl = 'https://r2a-samedoc-ck.example/login';
    const doneUrl = 'https://r2a-samedoc-ck.example/done';
    let currentUrl = loginUrl;
    state.getUrlImpl = () => currentUrl;
    state.runJavaScriptImpl = async () => currentUrl === doneUrl ? '"<html>DONE</html>"' : '"<html>LOGIN_OK</html>"';

    const cookieFetchStarted = Promise.withResolvers<void>();
    const heldCookieFetch = Promise.withResolvers<typeof state.cookies>();
    let holdFirstCookieFetch = true;
    state.fetchAllCookiesImpl = () => {
      if (holdFirstCookieFetch) {
        holdFirstCookieFetch = false;
        cookieFetchStarted.resolve();
        return heldCookieFetch.promise;
      }
      return Promise.resolve(state.cookies);
    };

    const loadA = nextLoadUrl();
    let settled = false;
    const loginPromise = executor.openInteractive(loginUrl, profileId, 'Login', () => true, undefined, 8802)
      .finally(() => { settled = true; });
    await loadA;
    const surface = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin(loginUrl, surface), true);
    assert.equal(executor.onPageEnd(loginUrl, surface), true);

    assert.equal(executor.blockNetworkUrl(doneUrl, surface, true, 'GET'), false);
    currentUrl = doneUrl;
    assert.equal(executor.observeDiagnosticPageBegin(doneUrl, surface), true);
    assert.equal(executor.onPageEnd(doneUrl, surface), true);

    executor.finishInteractive(surface);
    await cookieFetchStarted.promise;

    // Same-document revisit to /login occurs while Cookie capture for /done is in-flight.
    currentUrl = loginUrl;
    executor.onSameDocumentNavigation(loginUrl, surface);
    heldCookieFetch.resolve([
      { name: 'stale_done_sid', value: 'done_secret', domain: 'r2a-samedoc-ck.example', path: '/', isSecure: true, isHttpOnly: true, isSessionCookie: true },
    ]);
    await new Promise((r) => setTimeout(r, 120));

    assert.equal(settled, false, 'Must NOT commit success when /login revisit occurs during cookie capture');
    assert.equal(await CookieSessionStore.instance.cookieHeader(profileId, loginUrl), '');

    // Set real cookies for revisited /login, settle, and finish cleanly.
    state.cookies = [
      { name: 'fresh_login_sid', value: 'login_ok', domain: 'r2a-samedoc-ck.example', path: '/', isSecure: true, isHttpOnly: true, isSessionCookie: true },
    ];
    await new Promise((r) => setTimeout(r, 550));
    executor.finishInteractive(surface);
    const result = await loginPromise;
    assert.equal(result['value'], '<html>LOGIN_OK</html>');
    assert.equal(result['finalUrl'], loginUrl);
    assert.equal(await CookieSessionStore.instance.cookieHeader(profileId, loginUrl), 'fresh_login_sid=login_ok');
  } finally {
    state.cookies = [];
    state.getUrlImpl = undefined;
    state.runJavaScriptImpl = undefined;
    state.fetchAllCookiesImpl = undefined;
    executor.cancel(8802);
    state.dnsTargets.delete('r2a-samedoc-ck.example');
    harness.detach();
  }
});

test('R2-A Invariant 2: A->B awaiting DNS -> Stop -> immediate Refresh B triggers fresh loadUrl without stale A commit or finally clobbering', async () => {
  state.dnsTargets.set('r2a-stop-a.example', { route: 'direct', host: 'r2a-stop-a.example', port: 443, addresses: ['203.0.113.113'] });
  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    const urlA = 'https://r2a-stop-a.example/login';
    const urlB = 'https://r2a-stop-b.example/oauth';
    let currentUrl = urlA;
    state.getUrlImpl = () => currentUrl;
    state.runJavaScriptImpl = async () => currentUrl === urlB ? '"<html>B</html>"' : '"<html>A</html>"';

    const dnsB1Started = Promise.withResolvers<void>();
    const heldDnsB1 = Promise.withResolvers<DnsRecord>();
    (state.dnsTargets as Map<string, unknown>).set('r2a-stop-b.example', {
      then(onFulfilled: (v: DnsRecord) => void) {
        dnsB1Started.resolve();
        return heldDnsB1.promise.then(onFulfilled);
      },
    });

    const loadA = nextLoadUrl();
    let settled = false;
    const loginPromise = executor.openInteractive(urlA, 'r2a-stop-refresh-b', 'Login', () => true, undefined, 8803)
      .finally(() => { settled = true; });
    await loadA;
    const surface = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin(urlA, surface), true);
    assert.equal(executor.onPageEnd(urlA, surface), true);

    // Start cross-origin redirect to B, wait for DNS admission to block.
    assert.equal(executor.blockNetworkUrl(urlB, surface, true, 'GET'), true);
    await dnsB1Started.promise;
    assert.equal(harness.latest?.navigationPending, true);

    // User taps Stop, then immediately taps Refresh for B.
    assert.equal(executor.navigateInteractive(surface, 'stop'), true);
    assert.equal(harness.latest?.navigationPending, false);

    // Prepare a second held DNS for the refreshed attempt so we can also test stale gen-1 finally & premature finish!
    const dnsB2Started = Promise.withResolvers<void>();
    const heldDnsB2 = Promise.withResolvers<DnsRecord>();
    let bLookups = 0;
    (state.dnsTargets as Map<string, unknown>).set('r2a-stop-b.example', {
      then(onFulfilled: (v: DnsRecord) => void) {
        bLookups += 1;
        dnsB2Started.resolve();
        return heldDnsB2.promise.then(onFulfilled);
      },
    });

    const loadsBeforeRefresh = state.loadUrlCalls.length;
    assert.equal(executor.navigateInteractive(surface, 'refresh'), true);
    await Promise.race([
      dnsB2Started.promise,
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('REFRESH_DID_NOT_REISSUE_ADMISSION')), 400)),
    ]);
    assert.equal(bLookups, 1, 'Refresh after Stop must initiate a fresh DNS admission for B');
    assert.equal(harness.latest?.navigationPending, true);

    // Stale first DNS resolves while refreshed B is awaiting DNS -> must NOT trigger loadUrl, must NOT clear new pendingRedirectUrls!
    heldDnsB1.resolve({ route: 'direct', host: 'r2a-stop-b.example', port: 443, addresses: ['203.0.113.114'] });
    await nextTurn();
    assert.equal(state.loadUrlCalls.slice(loadsBeforeRefresh).some((c) => c.url === urlB), false);

    // Duplicate blockNetworkUrl for B during refreshed admission must still be deduped (old finally must NOT delete new entry).
    assert.equal(executor.blockNetworkUrl(urlB, surface, true, 'GET'), true);
    await nextTurn();
    assert.equal(bLookups, 1, 'Old finally must NOT delete active generation pendingRedirectUrls entry');

    // Attempting to finish while refreshed B is pending must NOT mistakenly commit old page A!
    executor.finishInteractive(surface);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(settled, false, 'Must NOT mistakenly commit old page A');

    // Complete refreshed B DNS -> must trigger new loadUrl(B) and complete with B.
    const loadB = nextLoadUrl();
    heldDnsB2.resolve({ route: 'direct', host: 'r2a-stop-b.example', port: 443, addresses: ['203.0.113.115'] });
    assert.deepEqual(await loadB, [urlB]);
    assert.equal(harness.latest?.navigationPending, false);
    currentUrl = urlB;
    assert.equal(executor.observeDiagnosticPageBegin(urlB, surface), true);
    assert.equal(executor.onPageEnd(urlB, surface), true);
    executor.finishInteractive(surface);
    const result = await loginPromise;
    assert.equal(result['value'], '<html>B</html>');
    assert.equal(result['finalUrl'], urlB);
  } finally {
    state.getUrlImpl = undefined;
    state.runJavaScriptImpl = undefined;
    executor.cancel(8803);
    state.dnsTargets.delete('r2a-stop-a.example');
    state.dnsTargets.delete('r2a-stop-b.example');
    harness.detach();
  }
});

test('R2-A Invariant 3: clicking same-origin link C while cross-origin B awaits DNS clears navigationPending synchronously on navigation switch', async () => {
  state.dnsTargets.set('r2a-sync-ui-a.example', { route: 'direct', host: 'r2a-sync-ui-a.example', port: 443, addresses: ['203.0.113.116'] });
  const executor = new ArkWebExecutor();
  const harness = attachInteractiveHarness(executor);
  try {
    const urlA = 'https://r2a-sync-ui-a.example/login';
    const urlB = 'https://r2a-sync-ui-b.example/oauth';
    const urlC = 'https://r2a-sync-ui-a.example/step2';
    let currentUrl = urlA;
    state.getUrlImpl = () => currentUrl;
    state.runJavaScriptImpl = async () => currentUrl === urlC ? '"<html>C</html>"' : '"<html>A</html>"';

    const dnsBStarted = Promise.withResolvers<void>();
    const heldDnsB = Promise.withResolvers<DnsRecord>();
    (state.dnsTargets as Map<string, unknown>).set('r2a-sync-ui-b.example', {
      then(onFulfilled: (v: DnsRecord) => void) {
        dnsBStarted.resolve();
        return heldDnsB.promise.then(onFulfilled);
      },
    });

    const loadA = nextLoadUrl();
    const loginPromise = executor.openInteractive(urlA, 'r2a-sameorigin-switch', 'Login', () => true, undefined, 8804);
    await loadA;
    const surface = harness.surface!;
    assert.equal(executor.observeDiagnosticPageBegin(urlA, surface), true);
    assert.equal(executor.onPageEnd(urlA, surface), true);

    // Cross-origin redirect B blocks on DNS -> presentation publishes navigationPending=true.
    assert.equal(executor.blockNetworkUrl(urlB, surface, true, 'GET'), true);
    await dnsBStarted.promise;
    assert.equal(harness.latest?.navigationPending, true);

    // User clicks same-origin link C on A and finishes loading C.
    assert.equal(executor.blockNetworkUrl(urlC, surface, true, 'GET'), false);
    assert.equal(harness.latest?.navigationPending, false, 'beginNavigation must clear admission and publish navigationPending=false');
    currentUrl = urlC;
    assert.equal(executor.observeDiagnosticPageBegin(urlC, surface), true);
    assert.equal(executor.onPageEnd(urlC, surface), true);
    assert.equal(harness.latest?.navigationPending, false);
    assert.equal(harness.latest?.navigationError, undefined);

    // Late DNS rejection for superseded B must keep navigationPending=false and not surface an error.
    heldDnsB.resolve({ route: 'direct', host: 'r2a-sync-ui-b.example', port: 443, addresses: ['203.0.113.117'] });
    await nextTurn();
    assert.equal(harness.latest?.navigationPending, false);
    assert.equal(harness.latest?.navigationError, undefined);

    // Finish button is usable and completes cleanly with C.
    executor.finishInteractive(surface);
    const result = await loginPromise;
    assert.equal(result['value'], '<html>C</html>');
    assert.equal(result['finalUrl'], urlC);
  } finally {
    state.getUrlImpl = undefined;
    state.runJavaScriptImpl = undefined;
    executor.cancel(8804);
    state.dnsTargets.delete('r2a-sync-ui-a.example');
    state.dnsTargets.delete('r2a-sync-ui-b.example');
    harness.detach();
  }
});
