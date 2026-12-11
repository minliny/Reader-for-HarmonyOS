import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  createStrictOhosHttpStub,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type MockRcpSession = {
  id: number;
  closed: boolean;
  fetch: (req: unknown) => Promise<unknown>;
  cancel: (req: unknown) => void;
  close: () => void;
};

type MockNetState = {
  rcpCapability: boolean;
  createSessionCalls: number;
  createSessionFailCount: number;
  createdSessions: MockRcpSession[];
  activeRcpFetches: number;
  maxConcurrentRcpFetches: number;
  rcpFetchImpl: (session: MockRcpSession, req: unknown) => Promise<unknown>;
  httpRequestCalls: number;
  httpRequestImpl: (url: string, options: Record<string, unknown>) => Promise<Record<string, unknown>>;
  defaultProxy: { host: string; port: number; exclusionList: string[] };
  pacFileUrl: string;
  findProxyForUrlImpl: (url: string) => string;
  dnsAddresses: string[];
  addCustomDnsRuleCalls: Array<{ host: string; addresses: string[] }>;
  removeCustomDnsRuleCalls: string[];
  netListeners: Map<string, Array<() => void>>;
  netRegisterError: Error | undefined;
  netRegisterImpl: ((callback: (error?: Error) => void) => void) | undefined;
  netRegisterCalls: number;
  networkCap: number[] | undefined;
  bearerTypes: number[] | undefined;
  defaultNetLookup: (() => Promise<{ netId: number }>) | undefined;
  capabilitiesByNetId: Map<number, { networkCap?: number[]; bearerTypes?: number[] }>;
  capabilitiesLookup: ((network: { netId: number }) =>
    Promise<{ networkCap?: number[]; bearerTypes?: number[] }>) | undefined;
};

const state: MockNetState = {
  rcpCapability: true,
  createSessionCalls: 0,
  createSessionFailCount: 0,
  createdSessions: [],
  activeRcpFetches: 0,
  maxConcurrentRcpFetches: 0,
  rcpFetchImpl: async () => ({ statusCode: 200, headers: { 'content-type': 'text/plain' }, body: Uint8Array.from(Buffer.from('ok')).buffer }),
  httpRequestCalls: 0,
  httpRequestImpl: async () => ({
    responseCode: 200,
    header: { 'content-type': 'application/octet-stream' },
    result: new Uint8Array([1, 2, 3]).buffer,
  }),
  defaultProxy: { host: '', port: 0, exclusionList: [] },
  pacFileUrl: '',
  findProxyForUrlImpl: () => 'DIRECT',
  dnsAddresses: ['93.184.216.34'],
  addCustomDnsRuleCalls: [],
  removeCustomDnsRuleCalls: [],
  netListeners: new Map(),
  netRegisterError: undefined,
  netRegisterImpl: undefined,
  netRegisterCalls: 0,
  networkCap: undefined,
  bearerTypes: undefined,
  defaultNetLookup: undefined,
  capabilitiesByNetId: new Map(),
  capabilitiesLookup: undefined,
};

function resetMockState(): void {
  state.rcpCapability = true;
  state.createSessionCalls = 0;
  state.createSessionFailCount = 0;
  state.createdSessions = [];
  state.activeRcpFetches = 0;
  state.maxConcurrentRcpFetches = 0;
  state.rcpFetchImpl = async () => ({
    statusCode: 200,
    headers: { 'content-type': 'text/plain' },
    body: Uint8Array.from(Buffer.from('ok')).buffer,
  });
  state.httpRequestCalls = 0;
  state.httpRequestImpl = async () => ({
    responseCode: 200,
    header: { 'content-type': 'application/octet-stream' },
    result: new Uint8Array([1, 2, 3]).buffer,
  });
  state.defaultProxy = { host: '', port: 0, exclusionList: [] };
  state.pacFileUrl = '';
  state.findProxyForUrlImpl = () => 'DIRECT';
  state.dnsAddresses = ['93.184.216.34'];
  state.addCustomDnsRuleCalls = [];
  state.removeCustomDnsRuleCalls = [];
  state.netRegisterError = undefined;
  state.netRegisterImpl = undefined;
  state.netRegisterCalls = 0;
  state.networkCap = undefined;
  state.bearerTypes = undefined;
  state.defaultNetLookup = undefined;
  state.capabilitiesByNetId.clear();
  state.capabilitiesLookup = undefined;
}

(globalThis as Record<string, unknown>)['__testNetState'] = state;
(globalThis as Record<string, unknown>)['canIUse'] = () => state.rcpCapability;

const stubModules = new Map<string, string>([
  ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
  ['@ohos.url', STRICT_OHOS_URL_STUB],
  ['@ohos.util', STRICT_OHOS_UTIL_STUB],
  ['@ohos.security.asset', 'const enums = new Proxy({}, { get: () => new Proxy({}, { get: (_t, k) => String(k) }) }); export default new Proxy({ async query() { return []; }, async add() {}, async update() {}, async remove() {} }, { get(target, prop) { return prop in target ? target[prop] : enums[prop]; } });'],
  ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
  ['@ohos.net.http', createStrictOhosHttpStub({ stateGlobal: '__testNetState' })],
  ['@kit.RemoteCommunicationKit', `
    export const rcp = {
      Request: class {
        constructor(url, method, headers, content) {
          this.url = url;
          this.method = method;
          this.headers = headers;
          this.content = content;
          this.configuration = undefined;
        }
      },
      createSession() {
        const st = globalThis.__testNetState;
        st.createSessionCalls += 1;
        if (st.createSessionFailCount > 0) {
          st.createSessionFailCount -= 1;
          throw new Error('transient createSession error');
        }
        const session = {
          id: st.createdSessions.length + 1,
          closed: false,
          async fetch(req) {
            if (session.closed) {
              const err = new Error('session closed');
              err.code = 1007900999;
              throw err;
            }
            st.activeRcpFetches += 1;
            st.maxConcurrentRcpFetches = Math.max(st.maxConcurrentRcpFetches, st.activeRcpFetches);
            try {
              return await st.rcpFetchImpl(session, req);
            } finally {
              st.activeRcpFetches -= 1;
            }
          },
          cancel() {},
          close() {
            session.closed = true;
          },
        };
        st.createdSessions.push(session);
        return session;
      },
    };
  `],
  ['@ohos.net.connection', `
    export default {
      async getAppNet() { return { netId: 0 }; },
      async getDefaultNet() {
        const st = globalThis.__testNetState;
        const selected = st.defaultNetLookup === undefined ? { netId: 100 } : await st.defaultNetLookup();
        return {
          netId: selected.netId,
          async getAddressesByName() {
            return globalThis.__testNetState.dnsAddresses.map((address) => ({ address }));
          },
        };
      },
      async getAddressesByName() {
        return globalThis.__testNetState.dnsAddresses.map((address) => ({ address }));
      },
      async getDefaultHttpProxy() {
        const p = globalThis.__testNetState.defaultProxy;
        return { host: p.host, port: p.port, exclusionList: [...p.exclusionList] };
      },
      getPacFileUrl() {
        return globalThis.__testNetState.pacFileUrl;
      },
      findProxyForUrl(url) {
        return globalThis.__testNetState.findProxyForUrlImpl(url);
      },
      async getConnectionProperties() {
        return { interfaceName: 'eth0', routes: [] };
      },
      async getNetCapabilities(network) {
        const st = globalThis.__testNetState;
        if (st.capabilitiesLookup !== undefined) return st.capabilitiesLookup(network);
        return st.capabilitiesByNetId.get(network.netId) ?? {
          networkCap: globalThis.__testNetState.networkCap,
          bearerTypes: globalThis.__testNetState.bearerTypes,
        };
      },
      async addCustomDnsRule(host, addresses) {
        globalThis.__testNetState.addCustomDnsRuleCalls.push({ host, addresses: [...addresses] });
      },
      async removeCustomDnsRule(host) {
        globalThis.__testNetState.removeCustomDnsRuleCalls.push(host);
      },
      createNetConnection() {
        return {
          register(callback) {
            const st = globalThis.__testNetState;
            st.netRegisterCalls += 1;
            if (st.netRegisterImpl !== undefined) {
              st.netRegisterImpl(callback);
              return;
            }
            callback(st.netRegisterError);
          },
          unregister() {},
          on(event, cb) {
            const st = globalThis.__testNetState;
            const list = st.netListeners.get(event) ?? [];
            list.push(cb);
            st.netListeners.set(event, list);
          },
        };
      },
      NetCap: { NET_CAPABILITY_NOT_METERED: 11 },
      NetBearType: { BEARER_CELLULAR: 0, BEARER_WIFI: 1 },
    };
  `],
]);

const hooks = registerStrictHarmonyHooks({
  specifiers: stubModules,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
});

const { HttpExecuteHost } = await import('../../entry/src/main/ets/platform/network/HttpExecuteHost.ts');
const {
  NetworkEnvironmentError,
  prepareNetworkTarget,
  readPreparationNetworkAdmission,
  resetNetworkDnsResolutionCacheForTests,
  resetNetworkMetadataObserverForTests,
} = await import('../../entry/src/main/ets/platform/network/NetworkRoutePolicy.ts');
hooks.deregister();

test('RCP session recovers from transient createSession failure and rebuilds cleanly without premature close across concurrent fetches', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  (HttpExecuteHost as unknown as { resetRcpSession?: () => void }).resetRcpSession?.();

  // 1. Transient createSession failure falls back to @ohos.net.http, then recovers on next call.
  state.createSessionFailCount = 1;
  const fallbackResp = await HttpExecuteHost.instance.execute({ url: 'https://book1.example/a', method: 'GET' });
  assert.equal(fallbackResp['status'], 200);
  assert.equal(state.httpRequestCalls, 1);

  const rcpResp = await HttpExecuteHost.instance.execute({ url: 'https://book2.example/b', method: 'GET' });
  assert.equal(rcpResp['status'], 200);
  assert.equal(state.createdSessions.length, 1);

  // 2. Concurrent RCP fetches share session 1 without a global mutex; retiring/resetting session 1
  // defers close() until the in-flight request completes, and session 2 is created for subsequent calls.
  const slowGate = Promise.withResolvers<void>();
  const slowStarted = Promise.withResolvers<void>();
  let callIndex = 0;
  state.rcpFetchImpl = async (session, req) => {
    const idx = ++callIndex;
    const reqUrl = (req as { url: string }).url;
    if (reqUrl.includes('/slow')) {
      slowStarted.resolve();
      await slowGate.promise;
      // Fail AFTER session 2 was already created to prove stale generation cannot retire session 2!
      const err = new Error('late slow failure on session 1') as Error & { code?: number };
      err.code = 1007900999;
      throw err;
    }
    if (idx === 2) {
      const err = new Error('session transport reset') as Error & { code?: number };
      err.code = 1007900999;
      throw err;
    }
    return { statusCode: 200, headers: { 'content-type': 'text/plain' }, body: Uint8Array.from(Buffer.from(`ok-${session.id}`)).buffer };
  };

  const pSlow = HttpExecuteHost.instance.execute({ url: 'https://slow.example/slow', method: 'GET' }).catch(e => e);
  await slowStarted.promise;

  // Trigger a broken-session error on a concurrent request while pSlow is still in flight on session 1.
  await assert.rejects(() => HttpExecuteHost.instance.execute({ url: 'https://err.example/fail', method: 'GET' }));
  // Session 1 MUST NOT be closed while pSlow is still in-flight!
  assert.equal(state.createdSessions[0].closed, false);

  // Next request must rebuild and use session 2 immediately (no global mutex blocking on pSlow).
  const pNew = await HttpExecuteHost.instance.execute({ url: 'https://fresh.example/next', method: 'GET' });
  assert.equal(pNew['body'], 'ok-2');
  assert.equal(state.createdSessions.length, 2);
  assert.equal(state.createdSessions[0].closed, false);
  assert.equal(state.createdSessions[1].closed, false);

  // Finish pSlow on session 1: session 1 now closes, while session 2 stays open!
  slowGate.resolve();
  await pSlow;
  assert.equal(state.createdSessions[0].closed, true);
  assert.equal(state.createdSessions[1].closed, false);

  // Network change event invalidates and retires session 2 cleanly once idle.
  for (const cb of state.netListeners.get('netCapabilitiesChange') ?? []) cb();
  assert.equal(state.createdSessions[1].closed, true);
  const pAfterNet = await HttpExecuteHost.instance.execute({ url: 'https://fresh2.example/after', method: 'GET' });
  assert.equal(pAfterNet['body'], 'ok-3');
  assert.equal(state.createdSessions.length, 3);
});

test('concurrent RCP and @ohos.net.http requests execute in parallel without global lock and honor dnsPins boundary', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  (HttpExecuteHost as unknown as { resetRcpSession?: () => void }).resetRcpSession?.();

  const rcpGate = Promise.withResolvers<void>();
  const rcpTwoEntered = Promise.withResolvers<void>();
  const httpGate = Promise.withResolvers<void>();
  const httpEntered = Promise.withResolvers<void>();
  let rcpEnteredCount = 0;

  state.rcpFetchImpl = async () => {
    rcpEnteredCount += 1;
    if (rcpEnteredCount === 2) rcpTwoEntered.resolve();
    await rcpGate.promise;
    return { statusCode: 200, headers: { 'content-type': 'text/plain' }, body: Uint8Array.from(Buffer.from('rcp-ok')).buffer };
  };
  state.httpRequestImpl = async () => {
    httpEntered.resolve();
    await httpGate.promise;
    return {
      responseCode: 200,
      header: { 'content-type': 'application/octet-stream' },
      result: new Uint8Array([9, 8]).buffer,
    };
  };

  // Start 2 concurrent RCP requests + 1 concurrent @ohos.net.http request (executeBytes) simultaneously.
  const r1 = HttpExecuteHost.instance.execute({ url: 'https://rcp-a.example/1', method: 'GET', timeoutMs: 2000 });
  const r2 = HttpExecuteHost.instance.execute({ url: 'https://rcp-b.example/2', method: 'GET', timeoutMs: 2000 });
  const h1 = HttpExecuteHost.instance.executeBytes({ url: 'https://http-c.example/bin', method: 'GET', timeoutMs: 2000 }, 1024);

  try {
    await Promise.all([rcpTwoEntered.promise, httpEntered.promise]);
    assert.equal(state.maxConcurrentRcpFetches, 2, 'RCP requests must run concurrently without a global mutex');
    assert.equal(state.addCustomDnsRuleCalls.length, 1);
  } finally {
    rcpGate.resolve();
    httpGate.resolve();
  }
  const [res1, res2, resH] = await Promise.all([r1, r2, h1]);
  assert.equal(res1['body'], 'rcp-ok');
  assert.equal(res2['body'], 'rcp-ok');
  assert.deepEqual(Array.from(resH.bytes), [9, 8]);
  assert.deepEqual(state.removeCustomDnsRuleCalls, ['http-c.example']);
});

test('NetworkRoutePolicy refreshes stale proxy cache on PAC toggle, admits PAC-only DIRECT/PROXY, and classifies retryable', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();

  // 1. Prime cachedDefaultHttpProxy with empty proxy (no PAC).
  const initialTarget = await prepareNetworkTarget('https://novel.example/1');
  assert.equal(initialTarget.route, 'direct');

  // Within the 1200ms cache TTL, user enables PAC + system proxy:
  state.pacFileUrl = 'http://127.0.0.1:7890/proxy.pac';
  state.defaultProxy = { host: '127.0.0.1', port: 7890, exclusionList: [] };
  state.findProxyForUrlImpl = () => 'PROXY 127.0.0.1:7890';
  const pacProxyTarget = await prepareNetworkTarget('https://novel.example/2');
  assert.equal(pacProxyTarget.route, 'systemProxy');
  assert.equal(pacProxyTarget.systemProxy?.host, '127.0.0.1');

  // 2. PAC-only configuration (defaultProxy empty, PAC returns DIRECT or PROXY host:port)
  resetNetworkDnsResolutionCacheForTests();
  state.defaultProxy = { host: '', port: 0, exclusionList: [] };
  state.pacFileUrl = 'http://127.0.0.1:9000/auto.pac';
  state.findProxyForUrlImpl = () => 'DIRECT';
  const pacDirectTarget = await prepareNetworkTarget('https://novel.example/direct');
  assert.equal(pacDirectTarget.route, 'direct');

  state.findProxyForUrlImpl = () => 'PROXY 127.0.0.1:8888; DIRECT';
  const pacParsedProxy = await prepareNetworkTarget('https://novel.example/proxied');
  assert.equal(pacParsedProxy.route, 'systemProxy');
  assert.deepEqual(pacParsedProxy.systemProxy, { host: '127.0.0.1', port: 8888, exclusionList: [] });

  // PAC HTTPS proxy directive must preserve https:// scheme and never downgrade to bare plaintext host.
  state.findProxyForUrlImpl = () => 'HTTPS proxy.example:8443; DIRECT';
  const pacHttpsProxy = await prepareNetworkTarget('https://novel.example/https-proxied');
  assert.equal(pacHttpsProxy.route, 'systemProxy');
  assert.deepEqual(pacHttpsProxy.systemProxy, { host: 'https://proxy.example', port: 8443, exclusionList: [] });

  // 3. NetworkEnvironmentError.fromPlatform marks non-transient TypeError as retryable=false, while transient errors remain retryable=true.
  const transientErr = new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试');
  assert.equal(transientErr.retryable, true);
  const typeErr = NetworkEnvironmentError.fromPlatform('route', 'bad type', 'getPacFileUrl', new TypeError('bad'));
  assert.equal(typeErr.retryable, false);
});

test('optional preparation requires a registered observer and a current non-metered route', async () => {
  resetMockState();
  resetNetworkMetadataObserverForTests();
  state.netRegisterError = new Error('observer unavailable');
  assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: false, deep: false });
  assert.equal(state.netRegisterCalls, 1);

  state.netRegisterError = undefined;
  state.networkCap = [11];
  state.bearerTypes = [1];
  assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: true });
  assert.equal(state.netRegisterCalls, 2, 'registration failure must be retried');

  state.bearerTypes = [1, 0];
  assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: false });
  state.networkCap = [];
  state.bearerTypes = [1];
  assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: false, deep: false });
  resetNetworkMetadataObserverForTests();
});

test('network admission discards a stale in-flight selection after invalidation', async () => {
  resetMockState();
  resetNetworkMetadataObserverForTests();
  state.networkCap = [11];
  state.bearerTypes = [1];
  try {
    assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: true });
    resetNetworkDnsResolutionCacheForTests();

    const staleLookup = Promise.withResolvers<{ netId: number }>();
    const lookupStarted = Promise.withResolvers<void>();
    state.defaultNetLookup = () => {
      lookupStarted.resolve();
      return staleLookup.promise;
    };
    state.capabilitiesByNetId.set(100, { networkCap: [11], bearerTypes: [1] });
    state.capabilitiesByNetId.set(200, { networkCap: [11], bearerTypes: [0] });
    const staleAdmission = readPreparationNetworkAdmission();
    await lookupStarted.promise;

    state.defaultNetLookup = async () => ({ netId: 200 });
    for (const listener of state.netListeners.get('netCapabilitiesChange') ?? []) listener();
    staleLookup.resolve({ netId: 100 });

    assert.deepEqual(await staleAdmission, { allowed: false, deep: false });
    assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: false },
      'the next admission must query the current cellular handle instead of reusing stale Wi-Fi cache');
  } finally {
    state.defaultNetLookup = undefined;
    resetNetworkMetadataObserverForTests();
  }
});

test('network admission fails closed when capabilities cross an invalidation', async () => {
  resetMockState();
  resetNetworkMetadataObserverForTests();
  state.networkCap = [11];
  state.bearerTypes = [1];
  try {
    assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: true });

    const staleCapabilities = Promise.withResolvers<{ networkCap: number[]; bearerTypes: number[] }>();
    const lookupStarted = Promise.withResolvers<void>();
    state.capabilitiesLookup = () => {
      lookupStarted.resolve();
      return staleCapabilities.promise;
    };
    state.capabilitiesByNetId.set(200, { networkCap: [11], bearerTypes: [0] });
    const crossingAdmission = readPreparationNetworkAdmission();
    await lookupStarted.promise;

    state.defaultNetLookup = async () => ({ netId: 200 });
    for (const listener of state.netListeners.get('netCapabilitiesChange') ?? []) listener();
    staleCapabilities.resolve({ networkCap: [11], bearerTypes: [1] });

    assert.deepEqual(await crossingAdmission, { allowed: false, deep: false });
    state.capabilitiesLookup = undefined;
    assert.deepEqual(await readPreparationNetworkAdmission(), { allowed: true, deep: false });
  } finally {
    state.defaultNetLookup = undefined;
    state.capabilitiesLookup = undefined;
    resetNetworkMetadataObserverForTests();
  }
});

test('observer registration completion does not invalidate an in-flight ordinary route read', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  resetNetworkMetadataObserverForTests();
  let registrationCallback: ((error?: Error) => void) | undefined;
  state.netRegisterImpl = callback => { registrationCallback = callback; };
  const routeLookup = Promise.withResolvers<{ netId: number }>();
  const lookupStarted = Promise.withResolvers<void>();
  let lookupCalls = 0;
  state.defaultNetLookup = async () => {
    lookupCalls += 1;
    if (lookupCalls === 1) {
      lookupStarted.resolve();
      return await routeLookup.promise;
    }
    return { netId: 100 };
  };
  try {
    const preparation = prepareNetworkTarget('https://example.test/chapter');
    await lookupStarted.promise;
    assert.notEqual(registrationCallback, undefined);
    registrationCallback!(undefined);
    routeLookup.resolve({ netId: 100 });

    const target = await preparation;
    assert.equal(target.host, 'example.test');
    assert.deepEqual(target.addresses, ['93.184.216.34']);
    assert.equal(target.route, 'direct');
  } finally {
    routeLookup.resolve({ netId: 100 });
    state.netRegisterImpl = undefined;
    resetNetworkMetadataObserverForTests();
  }
});

test('RCP singleHopRcp enforces streaming response byte limits via tracing.httpEventsHandler and cancels overflow', async () => {
  resetMockState();
  resetNetworkDnsResolutionCacheForTests();
  (HttpExecuteHost as unknown as { resetRcpSession?: () => void }).resetRcpSession?.();

  // 1. Streaming chunks under maxBytes reassemble cleanly even when response.body is undefined per RCP spec.
  state.rcpFetchImpl = async (_session, req) => {
    const handler = (req as {
      configuration?: {
        tracing?: {
          httpEventsHandler?: {
            onStatusCodeReceive?: (status: number) => void;
            onHeaderReceive?: (headers: Record<string, string>) => void;
            onDataReceive?: (buf: ArrayBuffer) => number;
          };
        };
      };
    }).configuration?.tracing?.httpEventsHandler;
    assert.ok(handler?.onHeaderReceive && handler?.onDataReceive);
    handler.onStatusCodeReceive?.(200);
    handler.onHeaderReceive({ 'content-type': 'text/plain', 'content-length': '11' });
    handler.onDataReceive(Uint8Array.from(Buffer.from('hello')).buffer);
    handler.onDataReceive(Uint8Array.from(Buffer.from(' world')).buffer);
    return { statusCode: 200, headers: { 'content-type': 'text/plain' }, body: undefined };
  };
  const streamed = await HttpExecuteHost.instance.execute({ url: 'https://stream.example/ok', method: 'GET' });
  assert.equal(streamed['body'], 'hello world');

  // 2. Streaming chunk exceeding maxBytes triggers session.cancel and fails without allocating unbounded body.
  let cancelledOnChunk = false;
  state.rcpFetchImpl = async (session, req) => {
    const origCancel = session.cancel;
    session.cancel = (target) => {
      cancelledOnChunk = true;
      origCancel.call(session, target);
    };
    const handler = (req as {
      configuration?: {
        tracing?: {
          httpEventsHandler?: {
            onStatusCodeReceive?: (status: number) => void;
            onHeaderReceive?: (headers: Record<string, string>) => void;
            onDataReceive?: (buf: ArrayBuffer) => number;
          };
        };
      };
    }).configuration?.tracing?.httpEventsHandler;
    handler?.onStatusCodeReceive?.(200);
    handler?.onHeaderReceive?.({ 'content-type': 'application/octet-stream' });
    const halfPlusOne = new ArrayBuffer(32 * 1024 * 1024 + 1);
    handler?.onDataReceive?.(halfPlusOne);
    handler?.onDataReceive?.(halfPlusOne);
    throw new Error('request canceled');
  };
  await assert.rejects(
    () => HttpExecuteHost.instance.execute({ url: 'https://stream.example/too-big', method: 'GET' }),
    /exceeds 67108864 byte limit/,
  );
  assert.equal(cancelledOnChunk, true);

  // 3. Declared Content-Length exceeding maxBytes triggers session.cancel in onHeaderReceive.
  let cancelledOnHeader = false;
  state.rcpFetchImpl = async (session, req) => {
    const origCancel = session.cancel;
    session.cancel = (target) => {
      cancelledOnHeader = true;
      origCancel.call(session, target);
    };
    const handler = (req as {
      configuration?: {
        tracing?: {
          httpEventsHandler?: {
            onStatusCodeReceive?: (status: number) => void;
            onHeaderReceive?: (headers: Record<string, string>) => void;
          };
        };
      };
    }).configuration?.tracing?.httpEventsHandler;
    handler?.onStatusCodeReceive?.(200);
    handler?.onHeaderReceive?.({ 'content-length': '67108865' });
    throw new Error('request canceled');
  };
  await assert.rejects(
    () => HttpExecuteHost.instance.execute({ url: 'https://stream.example/header-too-big', method: 'GET' }),
    /exceeds 67108864 byte limit/,
  );
  assert.equal(cancelledOnHeader, true);
});
