import { hilog } from '@kit.PerformanceAnalysisKit';
import connection from '@ohos.net.connection';
import { HttpDnsLookupCoordinator } from './HttpRequestOwnership';
import { httpUrlHostname, isPrivateNetworkTarget, isWebDavLanAddress } from './HttpTransportPolicy';

const DNS_LOOKUP_CONCURRENCY = 6;
const DNS_CACHE_TTL_MS = 30_000;
const DNS_CACHE_MAX_ENTRIES = 256;
const DNS_RETRY_DELAY_MS = 250;
const NETWORK_METADATA_CACHE_TTL_MS = 1_200;

const networkDnsLookupCoordinator = new HttpDnsLookupCoordinator({
  maxConcurrent: DNS_LOOKUP_CONCURRENCY,
  cacheTtlMs: DNS_CACHE_TTL_MS,
  negativeCacheTtlMs: 1_500,
  maxCacheEntries: DNS_CACHE_MAX_ENTRIES,
  retryDelayMs: DNS_RETRY_DELAY_MS,
});

type CachedMetadataEntry<T> = { value: T; expiresAt: number };

let cachedSelectedNetworkEntry: CachedMetadataEntry<SelectedNetwork> | undefined;
let cachedDefaultHttpProxyEntry: CachedMetadataEntry<connection.HttpProxy> | undefined;
let lastObservedPacFileUrl: string | undefined;
const cachedConnectionPropertiesByNetId = new Map<number, CachedMetadataEntry<connection.ConnectionProperties>>();
let retainedNetConnections: connection.NetConnection[] = [];
let netMetadataObserverReady: Promise<boolean> | undefined;
let netMetadataObserverRegistered = false;
let networkMetadataGeneration = 0;
const networkMetadataInvalidatedListeners = new Set<() => void>();

export function registerNetworkMetadataInvalidatedListener(listener: () => void): () => void {
  networkMetadataInvalidatedListeners.add(listener);
  return (): void => {
    networkMetadataInvalidatedListeners.delete(listener);
  };
}

function invalidateNetworkMetadataCache(): void {
  networkMetadataGeneration += 1;
  clearNetworkMetadataCache();
}

function clearNetworkMetadataCache(): void {
  cachedSelectedNetworkEntry = undefined;
  cachedDefaultHttpProxyEntry = undefined;
  lastObservedPacFileUrl = undefined;
  cachedConnectionPropertiesByNetId.clear();
  networkDnsLookupCoordinator.clearCache();
  for (const listener of networkMetadataInvalidatedListeners) {
    try { listener(); } catch (_) {
      hilog.warn(0x5244, 'Reader', 'Network metadata invalidation listener failed');
    }
  }
}

function readFreshPacFileUrl(): string {
  const pacFileUrl = connection.getPacFileUrl();
  if (typeof pacFileUrl !== 'string') throw new TypeError('Invalid PAC file URL result type');
  return pacFileUrl;
}

function attachNetConnectionEvents(netConnection: connection.NetConnection, includeUnavailable: boolean = true): void {
  netConnection.on('netAvailable', invalidateNetworkMetadataCache);
  netConnection.on('netCapabilitiesChange', invalidateNetworkMetadataCache);
  netConnection.on('netConnectionPropertiesChange', invalidateNetworkMetadataCache);
  netConnection.on('netLost', invalidateNetworkMetadataCache);
  if (includeUnavailable) netConnection.on('netUnavailable', invalidateNetworkMetadataCache);
}

function unregisterNetConnectionSafely(target: connection.NetConnection): void {
  try { target.unregister((): void => {}); } catch (_) {
    // A native monitor can already be retired while its process route is released.
  }
}

function ensureNetConnectionObserver(): Promise<boolean> {
  if (netMetadataObserverReady !== undefined) return netMetadataObserverReady;
  let resolveRegistration: (registered: boolean) => void = (): void => {};
  const registration = new Promise<boolean>((resolve): void => { resolveRegistration = resolve; });
  netMetadataObserverReady = registration;
  const activeConnections: connection.NetConnection[] = [];
  retainedNetConnections = activeConnections;
  try {
    const netConnection = connection.createNetConnection();
    activeConnections.push(netConnection);
    attachNetConnectionEvents(netConnection, true);
    netConnection.register((error): void => {
      netMetadataObserverRegistered = !error;
      if (error) {
        if (retainedNetConnections === activeConnections) {
          for (const entry of activeConnections) unregisterNetConnectionSafely(entry);
          activeConnections.length = 0;
          retainedNetConnections = [];
        }
        if (netMetadataObserverReady === registration) netMetadataObserverReady = undefined;
      } else {
        // Registration installs the observer. It does not replace the active
        // route, so cache freshness can be reset without fencing an in-flight
        // ordinary HTTP request as a network switch.
        clearNetworkMetadataCache();
      }
      resolveRegistration(netMetadataObserverRegistered);
    });
    // Default registration may invoke its callback synchronously with an error.
    if (retainedNetConnections !== activeConnections) return registration;
    if (connection.NetBearType?.BEARER_VPN !== undefined) {
      try {
        const vpnConnection = connection.createNetConnection({
          netCapabilities: { bearerTypes: [connection.NetBearType.BEARER_VPN] },
        });
        activeConnections.push(vpnConnection);
        // Omit netUnavailable for BEARER_VPN: when no VPN is active, HarmonyOS
        // fires netUnavailable immediately on register without a route change.
        attachNetConnectionEvents(vpnConnection, false);
        vpnConnection.register((error): void => {
          if (error) {
            if (retainedNetConnections === activeConnections) {
              const index = activeConnections.indexOf(vpnConnection);
              if (index >= 0) activeConnections.splice(index, 1);
              unregisterNetConnectionSafely(vpnConnection);
            }
            const failure = NetworkEnvironmentError.fromPlatform('route', 'VPN network observer registration failed',
              'vpn.register', error);
            hilog.warn(0x5244, 'Reader', 'VPN network observer registration failed: type=%{public}s code=%{public}d',
              failure.details.platformType ?? 'unknown', failure.details.platformCode ?? 0);
          } else if (retainedNetConnections === activeConnections) {
            clearNetworkMetadataCache();
          }
        });
      } catch (error) {
        const failure = NetworkEnvironmentError.fromPlatform('route', 'VPN network observer unavailable',
          'vpn.create', error);
        hilog.warn(0x5244, 'Reader', 'VPN network observer unavailable: type=%{public}s code=%{public}d',
          failure.details.platformType ?? 'unknown', failure.details.platformCode ?? 0);
      }
    }
  } catch (_) {
    netMetadataObserverRegistered = false;
    for (const entry of activeConnections) unregisterNetConnectionSafely(entry);
    activeConnections.length = 0;
    retainedNetConnections = [];
    if (netMetadataObserverReady === registration) netMetadataObserverReady = undefined;
    resolveRegistration(false);
  }
  return registration;
}

/** Optional preparation requires an installed process observer and a current
 * non-metered route. Deep prefetch narrows the same route to Wi-Fi without a
 * simultaneous cellular bearer. */
export async function readPreparationNetworkAdmission(): Promise<{ allowed: boolean; deep: boolean }> {
  if (!await ensureNetConnectionObserver()) return { allowed: false, deep: false };
  const generation = networkMetadataGeneration;
  let selected: SelectedNetwork;
  try {
    selected = await selectedNetwork();
  } catch (error) {
    if (error instanceof NetworkEnvironmentError && error.details.operation === 'networkSwitch') {
      return { allowed: false, deep: false };
    }
    throw error;
  }
  if (generation !== networkMetadataGeneration) return { allowed: false, deep: false };
  const capabilities = await connection.getNetCapabilities(selected.handle);
  if (generation !== networkMetadataGeneration) return { allowed: false, deep: false };
  const allowed = capabilities.networkCap?.includes(connection.NetCap.NET_CAPABILITY_NOT_METERED) === true;
  const bearers = capabilities.bearerTypes;
  return {
    allowed,
    deep: allowed && bearers?.includes(connection.NetBearType.BEARER_WIFI) === true &&
      !bearers.includes(connection.NetBearType.BEARER_CELLULAR),
  };
}

export function resetNetworkDnsResolutionCacheForTests(): void {
  networkDnsLookupCoordinator.clearCache();
  invalidateNetworkMetadataCache();
}

export function resetNetworkMetadataObserverForTests(): void {
  const retained = retainedNetConnections;
  retainedNetConnections = [];
  netMetadataObserverReady = undefined;
  netMetadataObserverRegistered = false;
  for (const entry of retained) unregisterNetConnectionSafely(entry);
}

export type NetworkTarget = {
  host: string;
  addresses: string[];
  route: 'direct' | 'systemProxy' | 'systemSynthetic';
  /** Selected system proxy for this hop only; never persisted or logged. */
  proxyUrl?: string;
  bypassSystemProxy?: boolean;
};

type NetworkEnvironmentDetails = {
  category: string;
  phase: string;
  operation?: string;
  platformCode?: number;
  platformType?: string;
};

export class NetworkEnvironmentError extends Error {
  readonly code: string = 'NETWORK_ERROR';
  readonly retryable: boolean;
  readonly details: NetworkEnvironmentDetails;
  constructor(phase: 'dns' | 'route' | 'transport', message: string, operation?: string, retryable: boolean = true) {
    super(message);
    this.name = 'NetworkEnvironmentError';
    this.retryable = retryable;
    this.details = { category: 'NETWORK_ENVIRONMENT', phase };
    if (operation !== undefined) this.details.operation = operation;
  }
  static fromPlatform(phase: 'dns' | 'route' | 'transport', message: string,
    operation: string, cause: unknown): NetworkEnvironmentError {
    const retryable = !(cause instanceof TypeError || cause instanceof RangeError);
    const failure = new NetworkEnvironmentError(phase, message, operation, retryable);
    // Native messages may contain a PAC URL, proxy endpoint or credentials.
    // Retain only the numeric platform code and a fixed language-level type.
    failure.details.platformType = cause instanceof TypeError ? 'TypeError' :
      cause instanceof RangeError ? 'RangeError' : cause instanceof Error ? 'Error' :
        cause === null ? 'null' : typeof cause;
    if (cause !== null && typeof cause === 'object') {
      const code = (cause as { code?: unknown }).code;
      if (typeof code === 'number' && Number.isSafeInteger(code)) failure.details.platformCode = code;
      // Some native bindings expose BusinessError.code as a decimal string.
      // Accept only a bounded integer, never an arbitrary diagnostic message.
      if (typeof code === 'string' && /^-?\d{1,15}$/.test(code)) {
        failure.details.platformCode = Number(code);
      }
    }
    return failure;
  }
  toJSON(): { code: string; message: string; retryable: boolean; details: NetworkEnvironmentDetails } {
    // Error.message is non-enumerable. The SDK forwards typed Host errors to
    // NAPI through JSON.stringify, so explicitly retain the required message.
    return { code: this.code, message: this.message, retryable: this.retryable, details: this.details };
  }
}

/** OpenHarmony NetStack CommonUtils::IsMatch/ReplaceCharacters adapter.
 * Apache-2.0, pinned 76e2ca18189c86d46203cca227afe6947292ee30.
 * Only the platform's exclusion syntax is translated; RegExp owns matching.
 */
export function isSystemProxyExcluded(host: string, exclusions: string[]): boolean {
  return exclusions.some((entry: string): boolean => entry.split(',').some((item: string): boolean => {
    const pattern = item.trim();
    if (pattern.length === 0) return false;
    if (pattern === '*') return true;
    if (!/^[a-zA-Z0-9\-_.*]+$/.test(pattern)) return pattern === host;
    const expression = pattern.replace(/\*/g, '.*').replace(/\.(?!\*)/g, '\\.');
    return new RegExp(`^(?:${expression})$`).test(host);
  }));
}

function isSyntheticDnsAddress(address: string): boolean {
  // A DNS result is transport metadata here, never a source-authored URL.
  return /^198\.(18|19)\.(\d{1,3})\.(\d{1,3})$/.test(address) &&
    address.split('.').every((part: string): boolean => Number(part) <= 255);
}

/** Whether this selected system interface has a route for this synthetic IPv4 address. */
function ownsSyntheticAddress(route: connection.RouteInfo, address: string): boolean {
  if (route.isExcludedRoute === true || route.interface.length === 0) return false;
  const prefix = route.destination.prefixLength;
  const network = route.destination.address.address.split('.');
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32 || network.length !== 4 ||
    network.some((part: string): boolean => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const size = Math.pow(2, 32 - prefix);
  const target = address.split('.').reduce((value: number, part: string): number => value * 256 + Number(part), 0);
  const base = network.reduce((value: number, part: string): number => value * 256 + Number(part), 0);
  return Math.floor(target / size) === Math.floor(base / size);
}

type SelectedNetwork = { handle: connection.NetHandle; appBound: boolean };

async function selectedNetwork(bypassCache: boolean = false): Promise<SelectedNetwork> {
  void ensureNetConnectionObserver();
  const now = Date.now();
  if (!bypassCache && cachedSelectedNetworkEntry !== undefined && cachedSelectedNetworkEntry.expiresAt > now) {
    return cachedSelectedNetworkEntry.value;
  }
  const generation = networkMetadataGeneration;
  // Never bind the process to a different network or replace the user's DNS.
  const bound = await connection.getAppNet();
  let selected: SelectedNetwork;
  if (bound !== null && bound !== undefined && bound.netId > 0) {
    selected = { handle: bound, appBound: true };
  } else {
    const network = await connection.getDefaultNet();
    if (network === null || network === undefined || network.netId <= 0) {
      throw new NetworkEnvironmentError('route', '当前没有可用的系统网络，请检查代理或网络连接后重试');
    }
    selected = { handle: network, appBound: false };
  }
  if (generation !== networkMetadataGeneration) {
    throw new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试', 'networkSwitch');
  }
  cachedSelectedNetworkEntry = { value: selected, expiresAt: Date.now() + NETWORK_METADATA_CACHE_TTL_MS };
  return selected;
}

async function cachedDefaultHttpProxy(bypassCache: boolean = false): Promise<connection.HttpProxy> {
  void ensureNetConnectionObserver();
  const now = Date.now();
  if (!bypassCache && cachedDefaultHttpProxyEntry !== undefined && cachedDefaultHttpProxyEntry.expiresAt > now) {
    return cachedDefaultHttpProxyEntry.value;
  }
  const generation = networkMetadataGeneration;
  const proxy = await connection.getDefaultHttpProxy();
  if (generation !== networkMetadataGeneration) {
    throw new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试', 'networkSwitch');
  }
  if (proxy === null || typeof proxy !== 'object' || typeof proxy.host !== 'string' ||
    typeof proxy.port !== 'number' || !Number.isInteger(proxy.port) || proxy.port < 0 || proxy.port > 65535 ||
    !Array.isArray(proxy.exclusionList) || proxy.exclusionList.some((item: string): boolean => typeof item !== 'string')) {
    throw new TypeError('Invalid system proxy result type');
  }
  const normalized: connection.HttpProxy = {
    host: proxy.host,
    port: proxy.port,
    exclusionList: [...proxy.exclusionList],
  };
  cachedDefaultHttpProxyEntry = { value: normalized, expiresAt: Date.now() + NETWORK_METADATA_CACHE_TTL_MS };
  return normalized;
}

function proxyEndpointUrl(scheme: string, host: string, port: number): string {
  // PAC and the default proxy can supply an IPv6 literal without URL brackets.
  const authority = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `${scheme}://${authority}:${port}`;
}

function parsePacProxyEndpoint(pacResult: string): string | undefined {
  const firstDirective = pacResult.split(';')[0]?.trim() ?? '';
  const match = /^(PROXY|HTTP|HTTPS)\s+(\[[^\]]+\]|[^:\s]+):(\d{1,5})$/i.exec(firstDirective);
  if (match === null) return undefined;
  const port = Number(match[3]);
  if (port <= 0 || port > 65535) return undefined;
  const scheme = match[1].toUpperCase() === 'HTTPS' ? 'https' : 'http';
  return proxyEndpointUrl(scheme, match[2], port);
}

async function cachedConnectionProperties(network: connection.NetHandle): Promise<connection.ConnectionProperties> {
  void ensureNetConnectionObserver();
  const now = Date.now();
  const cached = cachedConnectionPropertiesByNetId.get(network.netId);
  if (cached !== undefined && cached.expiresAt > now) {
    return cached.value;
  }
  const generation = networkMetadataGeneration;
  const properties = await connection.getConnectionProperties(network);
  if (generation !== networkMetadataGeneration) {
    throw new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试', 'networkSwitch');
  }
  if (cachedConnectionPropertiesByNetId.size >= 16) {
    cachedConnectionPropertiesByNetId.clear();
  }
  cachedConnectionPropertiesByNetId.set(network.netId, {
    value: properties,
    expiresAt: Date.now() + NETWORK_METADATA_CACHE_TTL_MS,
  });
  return properties;
}

function propertiesOwnSyntheticAddresses(properties: connection.ConnectionProperties, addresses: string[]): boolean {
  return addresses.every((address: string): boolean => {
    const excluded = properties.routes.some((route: connection.RouteInfo): boolean =>
      route.interface === properties.interfaceName && route.isExcludedRoute === true &&
        ownsSyntheticAddress({ ...route, isExcludedRoute: false }, address));
    return !excluded && properties.routes.some((route: connection.RouteInfo): boolean =>
      route.interface === properties.interfaceName && ownsSyntheticAddress(route, address));
  });
}

async function hasSyntheticSystemRoute(network: SelectedNetwork, addresses: string[]): Promise<boolean> {
  const properties = await cachedConnectionProperties(network.handle);
  if (propertiesOwnSyntheticAddresses(properties, addresses)) return true;
  if (network.appBound || typeof connection.getAllNets !== 'function' || connection.NetBearType.BEARER_VPN === undefined) {
    return false;
  }
  const generation = networkMetadataGeneration;
  const allNets = await connection.getAllNets();
  if (generation !== networkMetadataGeneration) {
    throw new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试', 'networkSwitch');
  }
  for (const candidate of allNets) {
    if (candidate.netId <= 0 || candidate.netId === network.handle.netId) continue;
    try {
      const capabilities = await connection.getNetCapabilities(candidate);
      if (generation !== networkMetadataGeneration) {
        throw new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试', 'networkSwitch');
      }
      if (capabilities.bearerTypes?.includes(connection.NetBearType.BEARER_VPN) !== true) continue;
      const vpnProperties = await cachedConnectionProperties(candidate);
      if (propertiesOwnSyntheticAddresses(vpnProperties, addresses)) return true;
    } catch (error) {
      if (error instanceof NetworkEnvironmentError && error.details.operation === 'networkSwitch') throw error;
      hilog.warn(0x5244, 'Reader', 'VPN candidate route probe failed: %{private}s',
        error instanceof Error ? error.message : String(error));
    }
  }
  return false;
}

/** System proxy configuration is a user-owned transport trust boundary.
 * Direct DNS addresses are checked and pinned. A selected system proxy owns
 * remote DNS; its endpoint and PAC are never taken from a book/source rule.
 * DNS-only synthetic addresses follow the selected system network's route,
 * including a transparent proxy on a VM host or router without a local VPN.
 * A matching route proves routing delegation, not the proxy's final address.
 * Transports pin this original DNS answer while preserving the URL/Host/TLS.
 */
export async function prepareNetworkTarget(requestUrl: string, webDavOrigin: boolean = false): Promise<NetworkTarget> {
  const host = httpUrlHostname(requestUrl);
  if (host === undefined || (isPrivateNetworkTarget(host) && !(webDavOrigin && isWebDavLanAddress(host)))) {
    throw new Error('url targets a private, loopback, link-local or invalid address and is not allowed');
  }
  let bypassSystemProxy = false;
  // A saved WebDAV endpoint may resolve to a NAS. Keep its credential-bearing
  // route direct and DNS-pinned, without delegating the private address to a proxy.
  if (!webDavOrigin) {
    let operation = 'getPacFileUrl';
    try {
      // API 20+ getPacFileUrl reports the script used to enable system PAC and
      // returns '' when none is configured (Phone PAC support starts at API 23).
      // Legacy getPacUrl may throw 2100003 for an absent script; its setter only
      // stores an address and does not enable the system proxy. Do not query it.
      // Keep this read fresh: caching it without a configuration revision could
      // route a PAC DIRECT request through a proxy, bypassing DNS admission.
      const pacFileUrl = readFreshPacFileUrl();
      const pacConfigured = pacFileUrl.length > 0;
      const pacToggled = lastObservedPacFileUrl !== undefined && pacFileUrl !== lastObservedPacFileUrl;
      lastObservedPacFileUrl = pacFileUrl;
      operation = 'getDefaultHttpProxy';
      let proxy = await cachedDefaultHttpProxy(pacToggled);
      operation = 'proxy.configuration';
      let hasProxy = proxy.host.trim().length > 0 && proxy.port > 0;
      if (pacConfigured && !hasProxy && !pacToggled) {
        proxy = await cachedDefaultHttpProxy(true);
        hasProxy = proxy.host.trim().length > 0 && proxy.port > 0;
      }
      bypassSystemProxy = hasProxy || pacConfigured;
      if ((hasProxy || pacConfigured) && !isSystemProxyExcluded(host, proxy.exclusionList)) {
        // Reuse the system PAC engine. For DIRECT, the transport must explicitly
        // bypass the local PAC proxy so the validated application DNS pin applies.
        operation = 'findProxyForUrl';
        const pac = pacConfigured ? connection.findProxyForUrl(requestUrl).trim() : '';
        if (pacConfigured && pac.length === 0) {
          throw new NetworkEnvironmentError('route', '系统代理配置尚未就绪，请稍后重试', operation);
        }
        if (!pacConfigured || !/^DIRECT(?:\s*;|$)/i.test(pac)) {
          const pacProxy = pacConfigured ? parsePacProxyEndpoint(pac) : undefined;
          const proxyUrl = pacProxy ?? (hasProxy ? proxyEndpointUrl('http', proxy.host.trim(), proxy.port) : undefined);
          if (proxyUrl === undefined) {
            throw new NetworkEnvironmentError('route', '系统代理配置尚未就绪，请稍后重试', 'proxy.configuration');
          }
          return { host, addresses: [], route: 'systemProxy', proxyUrl };
        }
      }
    } catch (error) {
      if (error instanceof NetworkEnvironmentError) throw error;
      throw NetworkEnvironmentError.fromPlatform('route', '无法读取系统网络代理配置，请检查网络连接后重试', operation, error);
    }
  }
  if (host.includes(':') || /^[0-9.]+$/.test(host)) return { host, addresses: [host], route: 'direct', bypassSystemProxy };
  let network: SelectedNetwork;
  try { network = await selectedNetwork(); } catch (error) {
    if (error instanceof NetworkEnvironmentError) throw error;
    throw new NetworkEnvironmentError('route', '无法确定当前系统网络，请检查代理或网络连接后重试');
  }
  const metadataGeneration = networkMetadataGeneration;
  let dnsFetched = false;
  let addresses: string[];
  const dnsKey = `${network.handle.netId}:${network.appBound ? 1 : 0}:${host.toLowerCase()}`;
  try {
    addresses = await networkDnsLookupCoordinator.resolve(dnsKey, async (): Promise<string[]> => {
      dnsFetched = true;
      // Only an existing app binding selects an explicit DNS network. The global
      // API preserves the OS's UID/VPN DNS policy when the app has no binding.
      const resolved = network.appBound ? await network.handle.getAddressesByName(host) : await connection.getAddressesByName(host);
      const normalized = resolved
        .map((item: connection.NetAddress): string =>
          item.address.trim().replace(/^\[/, '').replace(/\]$/, '').split('%')[0])
        .filter((address: string): boolean => address.length > 0);
      if (normalized.length === 0) {
        throw new NetworkEnvironmentError('dns', '当前网络未返回书源地址，请稍后重试', 'getAddressesByName');
      }
      return normalized;
    }, (): void => { dnsFetched = true; });
  } catch (error) {
    if (error instanceof NetworkEnvironmentError) throw error;
    throw NetworkEnvironmentError.fromPlatform('dns', '当前网络无法解析书源域名，请检查代理或网络连接后重试',
      'getAddressesByName', error);
  }
  if (metadataGeneration !== networkMetadataGeneration) {
    throw new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试', 'networkSwitch');
  }
  if (addresses.length === 0) throw new NetworkEnvironmentError('dns', '当前网络未返回书源地址，请稍后重试', 'getAddressesByName');
  const synthetic = addresses.filter((address: string): boolean => isSyntheticDnsAddress(address));
  for (const address of addresses) {
    const allowedPrivateAddress = webDavOrigin ? isWebDavLanAddress(address) : isSyntheticDnsAddress(address);
    if (address.length === 0 || (!address.includes(':') && !/^[0-9.]+$/.test(address)) ||
      (isPrivateNetworkTarget(address) && !allowedPrivateAddress)) {
      throw new Error('url resolves to a private, loopback, link-local or invalid address and is not allowed');
    }
  }
  if (synthetic.length > 0) {
    let ownsRoute = false;
    try { ownsRoute = await hasSyntheticSystemRoute(network, synthetic); } catch (error) {
      if (error instanceof NetworkEnvironmentError && error.details.operation === 'networkSwitch') throw error;
      hilog.warn(0x5244, 'Reader', 'Synthetic system route probe failed: %{private}s', error instanceof Error ? error.message : String(error));
    }
    if (metadataGeneration !== networkMetadataGeneration) {
      throw new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试', 'networkSwitch');
    }
    if (!ownsRoute) throw new NetworkEnvironmentError('route', '代理合成地址缺少可用的系统网络路由，请检查代理连接后重试');
  }
  // Do not admit DNS from a network that was replaced while it was resolving.
  if (dnsFetched) {
    try {
      const current = await selectedNetwork(true);
      if (metadataGeneration !== networkMetadataGeneration ||
        current.handle.netId !== network.handle.netId || current.appBound !== network.appBound) {
        invalidateNetworkMetadataCache();
        cachedSelectedNetworkEntry = { value: current, expiresAt: Date.now() + NETWORK_METADATA_CACHE_TTL_MS };
        throw new NetworkEnvironmentError('route', '系统网络已切换，请稍后重试', 'networkSwitch');
      }
    } catch (error) {
      if (error instanceof NetworkEnvironmentError) throw error;
      throw new NetworkEnvironmentError('route', '系统网络状态已变化，请稍后重试', 'networkSwitch');
    }
  }
  return { host, addresses, route: synthetic.length > 0 ? 'systemSynthetic' : 'direct', bypassSystemProxy };
}
