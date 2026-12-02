export function httpUrlHostname(value: string): string | undefined {
  const trimmed = value.trim();
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(trimmed);
  if (schemeMatch === null) {
    return undefined;
  }
  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') {
    return undefined;
  }
  const authority = trimmed.slice(schemeMatch[0].length).split(/[/?#]/)[0];
  if (authority.length === 0) {
    return undefined;
  }
  const atSign = authority.lastIndexOf('@');
  const hostPort = atSign >= 0 ? authority.slice(atSign + 1) : authority;
  if (hostPort.startsWith('[')) {
    const bracketEnd = hostPort.indexOf(']');
    if (bracketEnd < 0) {
      return undefined;
    }
    return hostPort.slice(1, bracketEnd).toLowerCase();
  }
  const colon = hostPort.indexOf(':');
  const host = colon >= 0 ? hostPort.slice(0, colon) : hostPort;
  return host.length === 0 ? undefined : host.toLowerCase();
}

/** Privacy projection for UI/error evidence. Paths, userinfo, query strings,
 * fragments and ports are intentionally omitted; only the scheme and host
 * classification needed by a user to identify the site remain.
 */
export function redactedHttpUrl(value: string): string {
  const host = httpUrlHostname(value);
  if (host === undefined) {
    return '[invalid-url]';
  }
  const scheme = /^https:\/\//i.test(value.trim()) ? 'https' : 'http';
  const displayHost = host.indexOf(':') >= 0 ? `[${host}]` : host;
  return `${scheme}://${displayHost}/…`;
}
