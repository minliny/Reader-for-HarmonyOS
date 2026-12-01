/**
 * Reader book-source cookies deliberately use an exact-host scope.
 *
 * HarmonyOS exposes no registrable-domain/Public-Suffix API and this target
 * has no PSL dependency that is compatible with ArkTS. Accepting only the
 * response/request host is a stricter RFC6265 policy: it prevents `Domain=com`
 * and parent-domain expansion without maintaining a partial, stale suffix
 * table. Source isolation still allows each host to establish its own jar.
 */
export function isExactCookieDomainScope(originHost: string, requestedDomain: string): boolean {
  const origin = normalizeCookieHost(originHost);
  const requested = normalizeCookieHost(requestedDomain);
  return origin !== undefined && requested !== undefined && origin === requested;
}

/**
 * Normalize a host/domain before it enters the cookie scope policy. Domain
 * attributes may carry the RFC leading dot, while ArkWeb can return bracketed
 * IPv6 literals. Empty, malformed, and single-label values are rejected by
 * the callers that use the interactive scope helpers.
 */
export function normalizeCookieHost(value: string): string | undefined {
  const normalized = value.trim().toLowerCase()
    .replace(/^\.+/, '').replace(/^\[/, '').replace(/\]$/, '').split('%')[0];
  if (normalized.length === 0 || normalized.length > 255 ||
    /[\s/@?#\\[\],:;=\u0000-\u001f\u007f]/.test(normalized)) return undefined;
  return normalized;
}

// Without a platform PSL API, do not manufacture a parent scope for a known
// public second-level suffix. This small structural guard still rejects .com,
// .co.uk, and equivalent broad scopes without pretending to be a PSL.
const PUBLIC_SECOND_LEVEL_SUFFIXES = new Set<string>([
  'ac', 'co', 'com', 'edu', 'gov', 'mil', 'net', 'org',
]);

function isIpLiteral(host: string): boolean {
  return /^[0-9.]+$/.test(host) || host.indexOf(':') >= 0;
}

function parentCookieDomain(host: string): string | undefined {
  const labels = host.split('.');
  if (labels.length < 2 || isIpLiteral(host)) return undefined;
  const secondLevel = labels[labels.length - 2];
  const topLevel = labels[labels.length - 1];
  if (secondLevel.length === 0 || topLevel.length < 2 ||
    PUBLIC_SECOND_LEVEL_SUFFIXES.has(secondLevel) && labels.length < 3) return undefined;
  const parent = labels.length >= 3 && PUBLIC_SECOND_LEVEL_SUFFIXES.has(secondLevel) ?
    labels.slice(-3).join('.') : labels.slice(-2).join('.');
  return parent.length > 0 && parent.split('.').length >= 2 ? parent : undefined;
}

/**
 * Return the exact observed host and the one parent/registrable candidate
 * that can be safely derived without a Public Suffix List. The result is
 * intentionally finite and is only useful for an interactive login job.
 */
export function interactiveCookieDomainScopes(observedHosts: readonly string[]): string[] {
  const scopes = new Set<string>();
  for (const rawHost of observedHosts) {
    const host = normalizeCookieHost(rawHost);
    if (host === undefined || isIpLiteral(host)) continue;
    scopes.add(host);
    const parent = parentCookieDomain(host);
    if (parent !== undefined) scopes.add(parent);
  }
  return [...scopes];
}

/**
 * Interactive WebView SSO may carry a cookie to a parent or redirect domain
 * only when that domain was derived from a host actually observed by the same
 * user-triggered job. Ordinary HTTP requests never call this helper.
 */
export function isInteractiveCookieDomainScope(
  originHost: string,
  requestedDomain: string,
  observedHosts: readonly string[],
): boolean {
  const origin = normalizeCookieHost(originHost);
  const requested = normalizeCookieHost(requestedDomain);
  if (origin === undefined || requested === undefined || !observedHosts.some((host: string): boolean =>
    normalizeCookieHost(host) === origin)) return false;
  return interactiveCookieDomainScopes(observedHosts).indexOf(requested) >= 0;
}

/** HttpOnly is a transport-only credential and never crosses cookie.get or
 * an HTTP response's script-visible cookie observation channel.
 */
export function isCookieVisibleToScript(httpOnly: boolean): boolean {
  return !httpOnly;
}
