import { httpUrlHostname, isPrivateNetworkTarget } from './HttpTransportPolicy';

const MAX_SUBRESOURCE_URLS = 16;
const MAX_URL_LENGTH = 8192;

export function isBlockedInteractiveHost(host: string): boolean {
  const hostname = host.toLowerCase().replace(/\.+$/, '');
  return isPrivateNetworkTarget(hostname) ||
    hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local');
}

function publicHttpUrl(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length > MAX_URL_LENGTH || /[\s\\\u0000-\u001f\u007f]/.test(trimmed)) return undefined;
  // Use the same literal hostname for validation and DNS admission. Reject
  // credentials, escaped hosts and ambiguous numeric forms.
  const match = /^(https?):\/\/(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::([0-9]{1,5}))?([/?#].*)?$/i.exec(trimmed);
  if (match === null) return undefined;
  const scheme = match[1].toLowerCase();
  const hostname = httpUrlHostname(trimmed);
  if (hostname === undefined || isBlockedInteractiveHost(hostname)) return undefined;
  const dnsName = hostname.replace(/\.$/, '');
  if (!hostname.includes(':') && !/^[0-9.]+$/.test(hostname) &&
    (dnsName.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(dnsName))) return undefined;
  if (hostname !== dnsName && /^[0-9.]+$/.test(hostname)) return undefined;
  const port = match[3] === undefined ? undefined : Number(match[3]);
  if (port !== undefined && (port === 0 || port > 65535)) return undefined;
  const host = hostname.includes(':') ? `[${hostname}]` : hostname;
  const defaultPort = scheme === 'https' ? 443 : 80;
  const origin = `${scheme}://${host}${port === undefined || port === defaultPort ? '' : `:${port}`}`;
  const suffix = match[4] === '/' ? '' : match[4] ?? '';
  return `${origin}${suffix}`;
}

export function approvedInteractiveSubresourceUrls(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const urls = new Set<string>();
  for (const entry of value.slice(0, MAX_SUBRESOURCE_URLS)) {
    if (typeof entry !== 'string') continue;
    const url = publicHttpUrl(entry);
    if (url !== undefined) urls.add(url);
  }
  return urls.size > 0 ? [...urls] : undefined;
}
