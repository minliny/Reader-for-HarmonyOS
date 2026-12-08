import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  interactiveCookieDomainScopes,
  isCookieVisibleToScript,
  isInteractiveCookieDomainScope,
} from '../../entry/src/main/ets/platform/network/CookieSecurityPolicy.ts';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type DnsRecord = { route: 'direct' | 'systemProxy'; host: string; port: number; addresses: string[] };
const state = {
  setHostIpCalls: [] as Array<{ host: string; ip: string; ttl: number }>,
  clearHostIpCalls: [] as string[],
  dnsTargets: new Map<string, DnsRecord>(),
  loadUrlCalls: [] as Array<{ url: string; headers: unknown }>,
  stopCalls: 0,
  controllerAttached: false,
  onAttach: undefined as ((controller: unknown) => void) | undefined,
};
(globalThis as Record<string, unknown>).__arkWebPolicyState = state;

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.PerformanceAnalysisKit': 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };',
    '@ohos.security.asset': 'const enums = new Proxy({}, { get: () => new Proxy({}, { get: (_t, k) => String(k) }) }); export default new Proxy({ async query() { return []; }, async add() {}, async update() {}, async remove() {} }, { get(target, prop) { return prop in target ? target[prop] : enums[prop]; } });',
    '@ohos.url': 'export default { URL: { parseURL(raw) { return new URL(raw); } } };',
    '@ohos.util': 'export default { TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } }, TextDecoder: { create() { return { decodeToString(b) { return new globalThis.TextDecoder().decode(b); } }; } }, Base64Helper: class { encodeToStringSync(b) { return Buffer.from(b).toString("base64"); } decodeSync(t) { return Uint8Array.from(Buffer.from(t, "base64")); } } };',
    '@ohos.net.http': 'export default { RequestMethod: { GET: "GET", POST: "POST", HEAD: "HEAD", OPTIONS: "OPTIONS", PUT: "PUT", DELETE: "DELETE", TRACE: "TRACE", CONNECT: "CONNECT" } };',
    '@ohos.systemDateTime': 'export default { TimeType: { ACTIVE: 1 }, getUptime() { return 1000; } };',
    '@ohos.web.netErrorList': 'export const WebNetErrorList = { ERR_ABORTED: -3, ERR_PROXY_CONNECTION_FAILED: -130, ERR_TUNNEL_CONNECTION_FAILED: -111, ERR_PROXY_AUTH_UNSUPPORTED: -115, ERR_PROXY_AUTH_REQUESTED: -127, ERR_MANDATORY_PROXY_CONFIGURATION_FAILED: -131, ERR_PROXY_CERTIFICATE_INVALID: -136, ERR_HTTPS_PROXY_TUNNEL_RESPONSE_REDIRECT: -140, ERR_UNABLE_TO_REUSE_CONNECTION_FOR_PROXY_AUTH: -170, ERR_UNEXPECTED_PROXY_AUTH: -323, ERR_PROXY_AUTH_REQUESTED_WITH_NO_CONNECTION: -364, ERR_PROXY_HTTP_1_1_REQUIRED: -365, ERR_CERT_COMMON_NAME_INVALID: -200, ERR_CERT_END: -219, ERR_SSL_PROTOCOL_ERROR: -107, ERR_SSL_VERSION_OR_CIPHER_MISMATCH: -113, ERR_BAD_SSL_CLIENT_AUTH_CERT: -117, ERR_SSL_CLIENT_AUTH_CERT_NEEDED: -110 };',
    '@ohos.web.webview': `
      const s = globalThis.__arkWebPolicyState;
      export default {
        WebHttpCookieSameSitePolicy: { STRICT: 0, LAX: 1, NONE: 2 },
        WebCookieManager: {
          clearAllCookiesSync() {},
          configCookieSync() {},
          fetchCookieSync() { return ''; },
          fetchAllCookies() { return Promise.resolve([]); },
        },
        ProxyConfig: class { insertDirectRule() {} },
        ProxyController: {
          applyProxyOverride(_c, cb) { cb?.(); },
          removeProxyOverride(cb) { cb?.(); },
        },
        WebviewController: class {
          loadUrl(url, headers) { s.loadUrlCalls.push({ url, headers }); }
          loadData() {}
          runJavaScript() { return Promise.resolve('"<html></html>"'); }
          getUrl() { return 'https://sso.partner.example/done'; }
          getTitle() { return 'Login'; }
          stop() { s.stopCalls += 1; }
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
hooks.deregister();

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
  let finishTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const interactivePromise = executor.openInteractive(
      'https://login.jjwxc.net/auth',
      'profile-sso',
      'Login',
      () => true,
      undefined,
      undefined,
      ['https://cdn.captcha.example/challenge.png'],
    );
    // Wait until initial loadUrl runs (meaning both login.jjwxc.net and cdn.captcha.example are pinned).
    while (state.loadUrlCalls.length === 0) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(attachedSurface !== undefined);
    // Both seed host and pre-pinned subresource host got setHostIP.
    assert.deepEqual(
      state.setHostIpCalls.map((c) => c.host).sort(),
      ['cdn.captcha.example', 'login.jjwxc.net'],
    );

    // 1. Pinned subresource host allowed on subresource (mainFrame=false), NOT added to observedHosts.
    assert.equal(executor.blockNetworkUrl('https://cdn.captcha.example/challenge.png', attachedSurface as never, false), false);
    // 2. Private IP & unpinned third-party subresource are blocked.
    assert.equal(executor.blockNetworkUrl('http://127.0.0.1/admin', attachedSurface as never, true), true);
    assert.equal(executor.blockNetworkUrl('http://192.168.1.1/router', attachedSurface as never, false), true);
    assert.equal(executor.blockNetworkUrl('https://unpinned-tracker.example/x.js', attachedSurface as never, false), true);

    // 3. Unpinned main-frame redirect returns true synchronously, validates DNS + pins IP + reloads.
    assert.equal(executor.blockNetworkUrl('https://sso.partner.example/oauth', attachedSurface as never, true), true);
    while (!state.loadUrlCalls.some((c) => c.url === 'https://sso.partner.example/oauth')) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(state.setHostIpCalls.some((c) => c.host === 'sso.partner.example' && c.ip === '203.0.113.20'));
    // Once pinned, sso.partner.example is now admitted synchronously!
    assert.equal(executor.blockNetworkUrl('https://sso.partner.example/callback', attachedSurface as never, true), false);

    executor.onPageEnd('https://sso.partner.example/done', attachedSurface as never);
    finishTimer = setTimeout(() => {
      if (attachedSurface !== undefined) executor.finishInteractive(attachedSurface as never);
    }, 550);
    await interactivePromise;
    assert.ok(state.clearHostIpCalls.includes('login.jjwxc.net'));
    assert.ok(state.clearHostIpCalls.includes('cdn.captcha.example'));
    assert.ok(state.clearHostIpCalls.includes('sso.partner.example'));

    // 4. Default interactive mode (no subresourceUrls) admits unpinned public third-party CDN subresources,
    // while DNS failure does NOT poison pinnedHosts or route.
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
      const freePromise = freeExecutor.openInteractive(
        'https://login.jjwxc.net/auth',
        'profile-free',
        'Login',
        () => true,
      );
      while (state.loadUrlCalls.length === 0) {
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.ok(freeSurface !== undefined);
      assert.equal(freeExecutor.blockNetworkUrl('https://public-cdn.example/challenge.js', freeSurface as never, false), false);
      assert.equal(freeExecutor.blockNetworkUrl('http://127.0.0.1/private.js', freeSurface as never, false), true);
      assert.equal(freeExecutor.blockNetworkUrl('http://localhost/secret.js', freeSurface as never, false), true);
      assert.equal(freeExecutor.blockNetworkUrl('https://sub.localhost/x.js', freeSurface as never, false), true);
      // DNS lookup failure for unpinned main-frame redirect rejects the active job and must NOT poison setHostIpCalls.
      const freeRejection = assert.rejects(freePromise, /DNS_FAILED/);
      (state as { dnsFailures?: Set<string> }).dnsFailures = new Set(['fail.partner.example']);
      assert.equal(freeExecutor.blockNetworkUrl('https://fail.partner.example/oauth', freeSurface as never, true), true);
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(state.setHostIpCalls.some((c) => c.host === 'fail.partner.example'), false);
      await freeRejection;
    } finally {
      freeExecutor.detachSurfaceHost(freeListener as never);
    }
  } finally {
    if (finishTimer !== undefined) clearTimeout(finishTimer);
    executor.detachSurfaceHost(surfaceListener as never);
    delete (globalThis as Record<string, unknown>).__arkWebPolicyState;
  }
});
