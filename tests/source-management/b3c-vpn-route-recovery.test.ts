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

interface NetRoute {
  interface: string;
  isExcludedRoute?: boolean;
  destination: { prefixLength: number; address: { address: string } };
}

interface NetState {
  appNetId: number;
  defaultNetId: number;
  allNets: Array<{ netId: number }>;
  dnsAddresses: string[];
  dnsLookupImpl?: (host: string) => Promise<string[]>;
  proxy: { host: string; port: number; exclusionList: string[] };
  proxyLookupImpl?: () => Promise<{ host: string; port: number; exclusionList: string[] }>;
  propertiesByNetId: Map<number, { interfaceName: string; routes: NetRoute[] }>;
  propertiesLookupImpl?: (netId: number) => Promise<{ interfaceName: string; routes: NetRoute[] }>;
  capabilitiesByNetId: Map<number, { networkCap?: number[]; bearerTypes?: number[] }>;
  createdSessions: Array<{ id: number; closed: boolean }>;
  capabilitiesLookup?: (netId: number) => Promise<{ networkCap?: number[]; bearerTypes?: number[] }>;
  netListeners: Map<string, Array<() => void>>;
  vpnListeners: Map<string, Array<() => void>>;
  createdConnections: Array<{ specifier?: unknown; unregistered: boolean }>;
  failDefaultRegisterSync: boolean;
}

const state: NetState = {
  appNetId: 0,
  defaultNetId: 100,
  allNets: [{ netId: 100 }],
  dnsAddresses: ['93.184.216.34'],
  proxy: { host: '', port: 0, exclusionList: [] },
  propertiesByNetId: new Map(),
  capabilitiesByNetId: new Map(),
  createdSessions: [],
  netListeners: new Map(),
  vpnListeners: new Map(),
  createdConnections: [],
  failDefaultRegisterSync: false,
};

(globalThis as Record<string, unknown>)['__b3cNetState'] = state;
(globalThis as Record<string, unknown>)['canIUse'] = () => true;

const hooks = registerStrictHarmonyHooks({
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@kit.RemoteCommunicationKit': `
      export const rcp = {
        Request: class { constructor(url, method, headers, content) { this.url = url; this.method = method; this.headers = headers; this.content = content; } },
        createSession() {
          const st = globalThis.__b3cNetState;
          const session = {
            id: st.createdSessions.length + 1,
            closed: false,
            async fetch() { return { statusCode: 200, headers: {}, body: new ArrayBuffer(0) }; },
            cancel() {},
            close() { session.closed = true; },
          };
          st.createdSessions.push(session);
          return session;
        },
      };
    `,
    '@ohos.net.connection': `
      function makeHandle(netId) {
        return {
          netId,
          async getAddressesByName(host) {
            const st = globalThis.__b3cNetState;
            const list = st.dnsLookupImpl ? await st.dnsLookupImpl(host) : st.dnsAddresses;
            return list.map((address) => ({ address }));
          },
        };
      }
      export default {
        async getAppNet() { return makeHandle(globalThis.__b3cNetState.appNetId); },
        async getDefaultNet() { return makeHandle(globalThis.__b3cNetState.defaultNetId); },
        async getAllNets() { return globalThis.__b3cNetState.allNets.map((n) => makeHandle(n.netId)); },
        async getAddressesByName(host) {
          const st = globalThis.__b3cNetState;
          const list = st.dnsLookupImpl ? await st.dnsLookupImpl(host) : st.dnsAddresses;
          return list.map((address) => ({ address }));
        },
        async getDefaultHttpProxy() {
          const st = globalThis.__b3cNetState;
          return st.proxyLookupImpl ? await st.proxyLookupImpl() : { ...st.proxy, exclusionList: [...st.proxy.exclusionList] };
        },
        getPacFileUrl() { return ''; },
        findProxyForUrl() { return 'DIRECT'; },
        async getConnectionProperties(network) {
          const st = globalThis.__b3cNetState;
          if (st.propertiesLookupImpl) return await st.propertiesLookupImpl(network.netId);
          return st.propertiesByNetId.get(network.netId) ?? { interfaceName: 'eth0', routes: [] };
        },
        async getNetCapabilities(network) {
          const st = globalThis.__b3cNetState;
          if (st.capabilitiesLookup) return await st.capabilitiesLookup(network.netId);
          return st.capabilitiesByNetId.get(network.netId) ?? { networkCap: [11], bearerTypes: [1] };
        },
        createNetConnection(specifier) {
          const st = globalThis.__b3cNetState;
          const isVpn = Boolean(specifier?.netCapabilities?.bearerTypes?.includes(4));
          const targetMap = isVpn ? st.vpnListeners : st.netListeners;
          const record = { specifier, unregistered: false };
          st.createdConnections.push(record);
          return {
            register(callback) {
              if (!isVpn && st.failDefaultRegisterSync) {
                callback(new Error('sync register failure'));
                return;
              }
              callback(undefined);
            },
            unregister() { record.unregistered = true; },
            on(event, cb) {
              const list = targetMap.get(event) ?? [];
              list.push(cb);
              targetMap.set(event, list);
            },
          };
        },
        NetCap: { NET_CAPABILITY_NOT_METERED: 11 },
        NetBearType: { BEARER_CELLULAR: 0, BEARER_WIFI: 1, BEARER_VPN: 4 },
      };
    `,
  },
});

const {
  NetworkEnvironmentError,
  prepareNetworkTarget,
  resetNetworkDnsResolutionCacheForTests,
  resetNetworkMetadataObserverForTests,
} = await import('../../entry/src/main/ets/platform/network/NetworkRoutePolicy.ts');
const { HttpExecuteHost } = await import('../../entry/src/main/ets/platform/network/HttpExecuteHost.ts');
hooks.deregister();

function resetState(): void {
  state.appNetId = 0;
  state.defaultNetId = 100;
  state.allNets = [{ netId: 100 }];
  state.dnsAddresses = ['93.184.216.34'];
  state.dnsLookupImpl = undefined;
  state.proxy = { host: '', port: 0, exclusionList: [] };
  state.proxyLookupImpl = undefined;
  state.propertiesByNetId.clear();
  state.propertiesLookupImpl = undefined;
  state.capabilitiesByNetId.clear();
  state.capabilitiesLookup = undefined;
  state.createdSessions.length = 0;
  resetNetworkDnsResolutionCacheForTests();
}

function fireNetEvent(event: string): void {
  for (const cb of state.netListeners.get(event) ?? []) cb();
}

function fireVpnEvent(event: string): void {
  for (const cb of state.vpnListeners.get(event) ?? []) cb();
}

test('B3-C item 5A: DNS resolution invalidated by netCapabilitiesChange rejects even when netId stays unchanged', async () => {
  resetState();
  const dnsEntered = Promise.withResolvers<void>();
  const releaseDns = Promise.withResolvers<string[]>();
  state.dnsLookupImpl = async () => {
    dnsEntered.resolve();
    return releaseDns.promise;
  };
  const targetPromise = prepareNetworkTarget('https://vpn-toggle.example/chapter');
  await dnsEntered.promise;
  // Simulate BEARER_VPN capability change on the SAME default netId 100.
  fireNetEvent('netCapabilitiesChange');
  releaseDns.resolve(['198.18.0.12']);
  await assert.rejects(
    targetPromise,
    (error: unknown) => error instanceof NetworkEnvironmentError && error.details.operation === 'networkSwitch',
    'stale DNS resolved across netCapabilitiesChange with unchanged netId must fail as networkSwitch',
  );
  resetNetworkMetadataObserverForTests();
});

test('B3-C item 5B: stale proxy and connection properties fetched across invalidation do not repopulate cache', async () => {
  resetState();
  const proxyEntered = Promise.withResolvers<void>();
  const releaseProxy = Promise.withResolvers<{ host: string; port: number; exclusionList: string[] }>();
  state.proxyLookupImpl = async () => {
    proxyEntered.resolve();
    return releaseProxy.promise;
  };
  const staleCall = prepareNetworkTarget('https://proxy-race.example/a');
  await proxyEntered.promise;
  fireNetEvent('netCapabilitiesChange');
  releaseProxy.resolve({ host: '127.0.0.1', port: 7890, exclusionList: [] });
  await assert.rejects(
    staleCall,
    (error: unknown) => error instanceof NetworkEnvironmentError && error.details.operation === 'networkSwitch',
    'proxy read crossing network invalidation must not succeed or poison cache',
  );
  state.proxyLookupImpl = undefined;
  state.proxy = { host: '', port: 0, exclusionList: [] };
  const fresh = await prepareNetworkTarget('https://proxy-race.example/b');
  assert.equal(fresh.route, 'direct', 'fresh request must not reuse stale pre-invalidation proxy cache');

  resetState();
  state.dnsAddresses = ['198.18.0.25'];
  const propsEntered = Promise.withResolvers<void>();
  const releaseProps = Promise.withResolvers<{ interfaceName: string; routes: NetRoute[] }>();
  state.propertiesLookupImpl = async () => {
    propsEntered.resolve();
    return releaseProps.promise;
  };
  const staleRouteCall = prepareNetworkTarget('https://props-race.example/a');
  await propsEntered.promise;
  fireNetEvent('netConnectionPropertiesChange');
  releaseProps.resolve({
    interfaceName: 'tun0',
    routes: [{ interface: 'tun0', destination: { prefixLength: 15, address: { address: '198.18.0.0' } } }],
  });
  await assert.rejects(
    staleRouteCall,
    (error: unknown) => error instanceof NetworkEnvironmentError && error.details.operation === 'networkSwitch',
    'connection properties crossing invalidation must fail as networkSwitch and not poison cache',
  );
  state.propertiesLookupImpl = undefined;
  state.propertiesByNetId.set(100, { interfaceName: 'eth0', routes: [] });
  await assert.rejects(
    prepareNetworkTarget('https://props-race.example/b'),
    NetworkEnvironmentError,
    'fresh request must not admit Fake-IP using stale pre-invalidation route cache',
  );
  resetNetworkMetadataObserverForTests();
});

test('B3-C item 5C: Fake-IP route lookup accepts active BEARER_VPN interface when default net is non-VPN and app is unbound', async () => {
  resetState();
  state.appNetId = 0;
  state.defaultNetId = 100;
  state.allNets = [{ netId: 100 }, { netId: 300 }];
  state.dnsAddresses = ['198.18.0.42'];
  state.capabilitiesByNetId.set(100, { networkCap: [11], bearerTypes: [1] });
  state.capabilitiesByNetId.set(300, { networkCap: [11], bearerTypes: [4] });
  state.propertiesByNetId.set(100, { interfaceName: 'wlan0', routes: [] });
  state.propertiesByNetId.set(300, {
    interfaceName: 'tun0',
    routes: [{ interface: 'tun0', destination: { prefixLength: 15, address: { address: '198.18.0.0' } } }],
  });

  const target = await prepareNetworkTarget('https://fakeip-vpn.example/chapter');
  assert.equal(target.route, 'systemSynthetic');
  assert.deepEqual(target.addresses, ['198.18.0.42']);

  // Must still reject when the VPN route explicitly excludes the address or when app is bound to non-VPN net.
  state.propertiesByNetId.set(300, {
    interfaceName: 'tun0',
    routes: [
      { interface: 'tun0', destination: { prefixLength: 15, address: { address: '198.18.0.0' } } },
      { interface: 'tun0', isExcludedRoute: true, destination: { prefixLength: 32, address: { address: '198.18.0.42' } } },
    ],
  });
  resetNetworkDnsResolutionCacheForTests();
  await assert.rejects(prepareNetworkTarget('https://fakeip-vpn-excluded.example/chapter'), NetworkEnvironmentError);

  state.propertiesByNetId.set(300, {
    interfaceName: 'tun0',
    routes: [{ interface: 'tun0', destination: { prefixLength: 15, address: { address: '198.18.0.0' } } }],
  });
  state.appNetId = 100;
  resetNetworkDnsResolutionCacheForTests();
  await assert.rejects(prepareNetworkTarget('https://fakeip-appbound.example/chapter'), NetworkEnvironmentError);
  resetNetworkMetadataObserverForTests();
});

test('B3-C item 5D: failing capabilities probe on a dying net does not abort probing later BEARER_VPN candidates', async () => {
  resetState();
  state.appNetId = 0;
  state.defaultNetId = 100;
  state.allNets = [{ netId: 100 }, { netId: 250 }, { netId: 300 }];
  state.dnsAddresses = ['198.18.0.55'];
  state.propertiesByNetId.set(100, { interfaceName: 'wlan0', routes: [] });
  state.propertiesByNetId.set(300, {
    interfaceName: 'tun0',
    routes: [{ interface: 'tun0', destination: { prefixLength: 15, address: { address: '198.18.0.0' } } }],
  });
  state.capabilitiesLookup = async (netId) => {
    if (netId === 250) throw new Error('dying net handle');
    if (netId === 300) return { networkCap: [11], bearerTypes: [4] };
    return { networkCap: [11], bearerTypes: [1] };
  };
  const target = await prepareNetworkTarget('https://fakeip-survives-dying-net.example/chapter');
  assert.equal(target.route, 'systemSynthetic');
  assert.deepEqual(target.addresses, ['198.18.0.55']);
  resetNetworkMetadataObserverForTests();
});

test('B3-C item 5E: netCapabilitiesChange retires the active HttpExecuteHost RCP session pool entry and opens a replacement', async () => {
  resetState();
  HttpExecuteHost.resetRcpSession();
  await HttpExecuteHost.instance.execute({ url: 'https://rcp-pool.example/first' });
  assert.equal(state.createdSessions.length, 1);
  assert.equal(state.createdSessions[0].closed, false);

  fireNetEvent('netCapabilitiesChange');
  assert.equal(state.createdSessions[0].closed, true, 'idle RCP session must close immediately on netCapabilitiesChange');

  await HttpExecuteHost.instance.execute({ url: 'https://rcp-pool.example/second' });
  assert.equal(state.createdSessions.length, 2, 'next request after VPN capability change must create a fresh RCP session');
  assert.equal(state.createdSessions[1].closed, false);
  HttpExecuteHost.resetRcpSession();
  resetNetworkMetadataObserverForTests();
});

test('U-P0-7: BEARER_VPN observer invalidates cache, retires/closes RCP pool, and unregisters symmetrically', async () => {
  resetState();
  state.netListeners.clear();
  state.vpnListeners.clear();
  state.createdConnections.length = 0;
  state.failDefaultRegisterSync = false;
  HttpExecuteHost.resetRcpSession();

  await HttpExecuteHost.instance.execute({ url: 'https://vpn-observer.example/first' });
  assert.equal(state.createdSessions.length, 1);
  assert.equal(state.createdSessions[0].closed, false);
  assert.ok(
    state.createdConnections.some((conn) => {
      const spec = conn.specifier as { netCapabilities?: { bearerTypes?: number[] } } | undefined;
      return spec?.netCapabilities?.bearerTypes?.includes(4) === true;
    }),
    'NetworkRoutePolicy must register a dedicated BEARER_VPN NetConnection observer',
  );
  assert.equal(
    state.vpnListeners.has('netUnavailable'),
    false,
    'BEARER_VPN observer must not listen to netUnavailable (fires immediately when no VPN is active)',
  );

  // Fire only on the BEARER_VPN observer (default net callback stays silent on same Wi-Fi).
  state.dnsAddresses = ['198.18.0.77'];
  state.propertiesByNetId.set(100, { interfaceName: 'wlan0', routes: [] });
  state.allNets = [{ netId: 100 }, { netId: 300 }];
  state.capabilitiesByNetId.set(300, { networkCap: [11], bearerTypes: [4] });
  state.propertiesByNetId.set(300, {
    interfaceName: 'tun0',
    routes: [{ interface: 'tun0', destination: { prefixLength: 15, address: { address: '198.18.0.0' } } }],
  });
  fireVpnEvent('netConnectionPropertiesChange');
  assert.equal(state.createdSessions[0].closed, true, 'VPN event alone must close idle RCP session');

  await HttpExecuteHost.instance.execute({ url: 'https://vpn-observer.example/second' });
  assert.equal(state.createdSessions.length, 2, 'request after VPN event must open a fresh RCP session');

  resetNetworkMetadataObserverForTests();
  assert.ok(state.createdConnections.length >= 2);
  assert.ok(state.createdConnections.every((conn) => conn.unregistered), 'teardown must unregister default and VPN observers');
  HttpExecuteHost.resetRcpSession();
});

test('U-P0-7: synchronous default net registration failure does not create or leak BEARER_VPN observer', async () => {
  resetState();
  state.netListeners.clear();
  state.vpnListeners.clear();
  state.createdConnections.length = 0;
  resetNetworkMetadataObserverForTests();

  state.failDefaultRegisterSync = true;
  await prepareNetworkTarget('https://sync-fail.example/chapter');
  assert.ok(state.createdConnections.length >= 1, 'default observer registration should be attempted');
  assert.equal(
    state.createdConnections.some((conn) => {
      const spec = conn.specifier as { netCapabilities?: { bearerTypes?: number[] } } | undefined;
      return spec?.netCapabilities?.bearerTypes?.includes(4) === true;
    }),
    false,
    'VPN observer must not be created after default registration failed synchronously',
  );
  assert.ok(
    state.createdConnections.every((conn) => conn.unregistered),
    'every failed default observer must be unregistered',
  );
  assert.equal(state.vpnListeners.size, 0);

  state.failDefaultRegisterSync = false;
  resetNetworkMetadataObserverForTests();
});
