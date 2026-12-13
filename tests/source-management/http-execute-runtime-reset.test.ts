import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

type NetState = {
  cancelledRequests: unknown[];
  rcpFetchImpl: (session: { id: number }, req: unknown) => Promise<unknown>;
};

const netState: NetState = {
  cancelledRequests: [],
  rcpFetchImpl: async () => ({
    statusCode: 200,
    headers: { 'content-type': 'text/plain' },
    body: Uint8Array.from(Buffer.from('ok')).buffer,
  }),
};

(globalThis as Record<string, unknown>)['__httpResetTestState'] = netState;
(globalThis as Record<string, unknown>)['canIUse'] = () => true;

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: new Map<string, string>([
    ['@kit.PerformanceAnalysisKit', STRICT_PERFORMANCE_KIT_STUB],
    ['@ohos.url', STRICT_OHOS_URL_STUB],
    ['@ohos.util', STRICT_OHOS_UTIL_STUB],
    ['@ohos.security.asset', 'export default { async query() { return []; }, async add() {}, async update() {}, async remove() {} };'],
    ['libreader_core_napi.so', STRICT_CORE_NAPI_HOST_STUB],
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
          const st = globalThis.__httpResetTestState;
          return {
            fetch(req) { return st.rcpFetchImpl(this, req); },
            cancel(req) { st.cancelledRequests.push(req); },
            close() {},
          };
        },
      };
    `],
    ['@ohos.net.connection', `
      export default {
        async getAppNet() { return { netId: 0 }; },
        async getDefaultNet() {
          return {
            netId: 100,
            async getAddressesByName() { return [{ address: '93.184.216.34' }]; },
          };
        },
        async getAddressesByName() { return [{ address: '93.184.216.34' }]; },
        async getDefaultHttpProxy() { return { host: '', port: 0, exclusionList: [] }; },
        getPacFileUrl() { return ''; },
        findProxyForUrl() { return 'DIRECT'; },
        async getConnectionProperties() { return { interfaceName: 'eth0', routes: [] }; },
        async getNetCapabilities() { return { networkCap: [12, 16], bearerTypes: [1] }; },
        createNetConnection() { return { register(cb) { cb(); }, unregister() {}, on() {} }; },
        NetCap: { NET_CAPABILITY_NOT_METERED: 11 },
        NetBearType: { BEARER_CELLULAR: 0, BEARER_WIFI: 1 },
      };
    `],
  ]),
});

const { HttpExecuteHost } = await import('../../entry/src/main/ets/platform/network/HttpExecuteHost.ts');
hooks.deregister();

test('HttpExecuteHost.clearRuntimeState clears sourceDiagnosticsByRequestId and cancels remaining active requests', async () => {
  HttpExecuteHost.resetRcpSession();
  netState.cancelledRequests.length = 0;

  // 1. Record diagnostics for a completed request, then clearRuntimeState() must wipe them.
  netState.rcpFetchImpl = async () => ({
    statusCode: 200,
    headers: { 'content-type': 'text/plain' },
    body: Uint8Array.from(Buffer.from('hello')).buffer,
  });
  await HttpExecuteHost.instance.execute(
    {
      url: 'https://example.com/ok',
      method: 'GET',
      diagnostic: {
        traceId: 't-1',
        requestId: 101,
        sourceId: 'src-a',
        stage: 'search',
      },
    },
    101,
  );
  HttpExecuteHost.instance.clearRuntimeState();
  assert.deepEqual(HttpExecuteHost.instance.takeSourceDiagnostics(101), []);

  // 2. Active in-flight request is cancelled immediately when clearRuntimeState() runs.
  const fetchStarted = Promise.withResolvers<void>();
  const neverSettled = Promise.withResolvers<unknown>();
  netState.rcpFetchImpl = async () => {
    fetchStarted.resolve();
    return neverSettled.promise;
  };
  const inFlight = HttpExecuteHost.instance.execute(
    {
      url: 'https://example.com/hanging',
      method: 'GET',
      timeoutMs: 30_000,
      diagnostic: {
        traceId: 't-2',
        requestId: 202,
        sourceId: 'src-a',
        stage: 'search',
      },
    },
    202,
  );
  await fetchStarted.promise;
  HttpExecuteHost.instance.clearRuntimeState();

  await assert.rejects(() => inFlight, /http\.execute: runtime closed/);
  assert.equal(netState.cancelledRequests.length, 1);
  // Cancelled pre-reset request must not re-populate diagnostics after clearRuntimeState().
  assert.deepEqual(HttpExecuteHost.instance.takeSourceDiagnostics(202), []);

  // Subsequent request on the same requestId runs cleanly with no leftover active state.
  netState.rcpFetchImpl = async () => ({
    statusCode: 200,
    headers: { 'content-type': 'text/plain' },
    body: Uint8Array.from(Buffer.from('recovered')).buffer,
  });
  const afterReset = await HttpExecuteHost.instance.execute({ url: 'https://example.com/after', method: 'GET' }, 202);
  assert.equal(afterReset['status'], 200);
});
