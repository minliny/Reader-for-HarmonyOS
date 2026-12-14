const DYNAMIC_JS_URL_PREFIX_RE = /^\s*(?:@js:|<js>)/i;

const REFRESHABLE_OPTION_KEYS = new Set<string>([
  'headers',
  'webView',
  'webJs',
  'webViewDelayTime',
  'charset',
  'retry',
  'type',
  'js',
  'referer',
  'referrer',
  'follow_redirects',
  'followRedirects',
]);

const LEGACY_METHODS = new Set<string>([
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'PATCH',
  'HEAD',
  'OPTIONS',
]);

interface SplitLegadoOptions {
  baseUrl: string;
  optionsJson: string;
}

function parseLegacyMethodPrefix(trimmed: string): { method: string; restUrl: string } | undefined {
  const commaIndex = trimmed.indexOf(',');
  if (commaIndex < 0) return undefined;
  const method = trimmed.slice(0, commaIndex).trim().toUpperCase();
  if (!LEGACY_METHODS.has(method)) return undefined;
  return { method, restUrl: trimmed.slice(commaIndex + 1).trim() };
}

/**
 * Split off a trailing `@js:` or `<js>...</js>` suffix outside quotes/braces so
 * `#fragment` stripping and query canonicalization never truncate or reorder
 * characters inside the JS code (mirrors Core `identity.rs::split_trailing_js_suffix`).
 */
function splitTrailingJsSuffix(trimmed: string): { urlPart: string; jsSuffix: string | undefined } {
  const lower = trimmed.toLowerCase();
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  let braceDepth = 0;

  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && (inDouble || inSingle)) {
      escaped = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '\'' && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (inDouble || inSingle) {
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      continue;
    }
    if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
      continue;
    }
    if (braceDepth === 0 && (lower.startsWith('@js:', index) || lower.startsWith('<js>', index))) {
      return {
        urlPart: trimmed.slice(0, index).trimEnd(),
        jsSuffix: trimmed.slice(index),
      };
    }
  }
  return { urlPart: trimmed, jsSuffix: undefined };
}

function findBalancedJsonEnd(text: string): number {
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && (inDouble || inSingle)) {
      escaped = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '\'' && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (inDouble || inSingle) {
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return -1;
}

function splitLegadoInlineUrlOptions(trimmed: string): SplitLegadoOptions | undefined {
  if (trimmed.length === 0 || parseLegacyMethodPrefix(trimmed) !== undefined) {
    return undefined;
  }
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  let bracketDepth = 0;
  let braceDepth = 0;
  let inJsTemplate = false;
  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index];
    if (inJsTemplate) {
      if (ch === '}' && trimmed[index + 1] === '}') {
        inJsTemplate = false;
        index += 1;
      }
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && (inDouble || inSingle)) {
      escaped = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '\'' && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (inDouble || inSingle) {
      continue;
    }
    if (ch === '{' && trimmed[index + 1] === '{') {
      inJsTemplate = true;
      index += 1;
      continue;
    }
    if (ch === '[') {
      bracketDepth += 1;
      continue;
    }
    if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      continue;
    }
    if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
      continue;
    }
    if (ch === ',' && bracketDepth === 0 && braceDepth === 0) {
      const baseUrl = trimmed.slice(0, index).trim();
      const rest = trimmed.slice(index + 1).trimStart();
      if (baseUrl.length > 0 && rest.startsWith('{') && !rest.startsWith('{{')) {
        const end = findBalancedJsonEnd(rest);
        if (end >= 0 && rest.slice(end + 1).trim().length === 0) {
          return { baseUrl, optionsJson: rest.slice(0, end + 1) };
        }
      }
    }
  }
  return undefined;
}

/**
 * Detect any unparsed `,{...` suffix (malformed JSON, unclosed brace, or
 * trailing `@js:` after options) so rule e fails closed to opaque identity.
 */
function hasUnparsedInlineOptionsBrace(trimmed: string): boolean {
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  let inJsTemplate = false;
  for (let index = 0; index < trimmed.length; index += 1) {
    const ch = trimmed[index];
    if (inJsTemplate) {
      if (ch === '}' && trimmed[index + 1] === '}') {
        inJsTemplate = false;
        index += 1;
      }
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && (inDouble || inSingle)) {
      escaped = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === '\'' && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (inDouble || inSingle) {
      continue;
    }
    if (ch === '{' && trimmed[index + 1] === '{') {
      inJsTemplate = true;
      index += 1;
      continue;
    }
    if (ch === ',') {
      const rest = trimmed.slice(index + 1).trimStart();
      if (rest.startsWith('{') && !rest.startsWith('{{')) {
        return true;
      }
    }
  }
  return false;
}

/** Returns true when `raw` carries generic Legado inline `,{...}` options. */
export function hasLegadoInlineUrlOptions(raw: string): boolean {
  return splitLegadoInlineUrlOptions(raw.trim()) !== undefined;
}

function normalizeSingleQuotedLegadoJson(text: string): string {
  let out = '';
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (escaped) {
      if (inSingle && ch === '\'') {
        out += '\'';
      } else if (inSingle && ch === '"') {
        out += '\\"';
      } else {
        out += '\\' + ch;
      }
      escaped = false;
      continue;
    }
    if (ch === '\\' && (inDouble || inSingle)) {
      escaped = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      out += ch;
      continue;
    }
    if (ch === '\'' && !inDouble) {
      inSingle = !inSingle;
      out += '"';
      continue;
    }
    if (inSingle && ch === '"') {
      out += '\\"';
      continue;
    }
    out += ch;
  }
  if (escaped) {
    out += '\\';
  }
  return out;
}

function parsePlainOptionsObject(jsonText: string): Record<string, Object | null> | undefined {
  const candidates = [jsonText];
  const singleNormalized = normalizeSingleQuotedLegadoJson(jsonText);
  if (singleNormalized !== jsonText) {
    candidates.push(singleNormalized);
  }
  for (const candidate of candidates) {
    try {
      const parsed: Object | null = JSON.parse(candidate) as Object | null;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, Object | null>;
      }
    } catch (_parseErr) {
      // Try next Legado JSON normalization candidate.
    }
  }
  return undefined;
}

function parseJsonObjectOrArray(jsonText: string): Object | undefined {
  try {
    const parsed: Object | null = JSON.parse(jsonText) as Object | null;
    if (parsed !== null && typeof parsed === 'object') {
      return parsed;
    }
  } catch (_parseErr) {
    // Non-JSON body string stays a plain trimmed string.
  }
  return undefined;
}

function canonicalJsonValue(value: Object | null | undefined): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const element = value[i] as Object | null | undefined;
      items.push(element === undefined ? 'null' : canonicalJsonValue(element));
    }
    return `[${items.join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, Object | null | undefined>;
    const keys = Object.keys(obj).sort();
    const parts: string[] = [];
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      const prop = obj[key];
      if (prop !== undefined) {
        parts.push(`${JSON.stringify(key)}:${canonicalJsonValue(prop)}`);
      }
    }
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(String(value));
}

export function decodeQueryComponentSafe(raw: string): string {
  const plusAsSpace = raw.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(plusAsSpace);
  } catch (_decodeErr) {
    return plusAsSpace;
  }
}

function canonicalizeQueryString(rawQuery: string): string {
  if (rawQuery.length === 0) return '';
  const pairs: Array<[string, string]> = [];
  const segments = rawQuery.split('&');
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (segment.length === 0) continue;
    const eq = segment.indexOf('=');
    const rawKey = eq >= 0 ? segment.slice(0, eq) : segment;
    const rawVal = eq >= 0 ? segment.slice(eq + 1) : '';
    pairs.push([decodeQueryComponentSafe(rawKey), decodeQueryComponentSafe(rawVal)]);
  }
  pairs.sort((a: [string, string], b: [string, string]): number => {
    if (a[0] < b[0]) return -1;
    if (a[0] > b[0]) return 1;
    if (a[1] < b[1]) return -1;
    if (a[1] > b[1]) return 1;
    return 0;
  });
  if (pairs.length === 0) return '';
  return pairs
    .map((pair: [string, string]): string => `${encodeURIComponent(pair[0])}=${encodeURIComponent(pair[1])}`)
    .join('&');
}

function normalizeAuthority(scheme: string, authority: string): string {
  const atIndex = authority.lastIndexOf('@');
  const userInfo = atIndex >= 0 ? authority.slice(0, atIndex + 1) : '';
  const hostPort = atIndex >= 0 ? authority.slice(atIndex + 1) : authority;
  let host = hostPort;
  let port = '';
  if (hostPort.startsWith('[')) {
    const closeBracket = hostPort.indexOf(']');
    if (closeBracket >= 0) {
      host = hostPort.slice(0, closeBracket + 1).toLowerCase();
      const rest = hostPort.slice(closeBracket + 1);
      if (rest.startsWith(':')) port = rest.slice(1);
    } else {
      host = hostPort.toLowerCase();
    }
  } else {
    const colon = hostPort.lastIndexOf(':');
    if (colon >= 0) {
      host = hostPort.slice(0, colon).toLowerCase();
      port = hostPort.slice(colon + 1);
    } else {
      host = hostPort.toLowerCase();
    }
  }
  const omitDefaultPort = (scheme === 'http' && port === '80') || (scheme === 'https' && port === '443');
  const portSuffix = port.length > 0 && !omitDefaultPort ? `:${port}` : '';
  return `${userInfo}${host}${portSuffix}`;
}

function canonicalizeBaseUrl(rawBase: string): string {
  const trimmed = rawBase.trim();
  if (trimmed.length === 0 || DYNAMIC_JS_URL_PREFIX_RE.test(trimmed)) return trimmed;

  const { urlPart, jsSuffix } = splitTrailingJsSuffix(trimmed);

  // Rule a: discard #fragment for both absolute and relative URLs (excluding trailing JS).
  const hashIndex = urlPart.indexOf('#');
  const withoutFragment = hashIndex >= 0 ? urlPart.slice(0, hashIndex) : urlPart;

  // Rule b: canonicalize query parameters for both absolute and relative URLs.
  let working = withoutFragment;
  let query = '';
  const queryIndex = working.indexOf('?');
  if (queryIndex >= 0) {
    query = canonicalizeQueryString(working.slice(queryIndex + 1));
    working = working.slice(0, queryIndex);
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)(\/.*)?$/.exec(working);
  let basePart: string;
  if (schemeMatch !== null) {
    const scheme = schemeMatch[1].toLowerCase();
    const authority = normalizeAuthority(scheme, schemeMatch[2]);
    const path = schemeMatch[3] !== undefined && schemeMatch[3].length > 0 ? schemeMatch[3] : '/';
    basePart = `${scheme}://${authority}${path}`;
  } else {
    basePart = working;
  }

  const canonicalPrefix = query.length > 0 ? `${basePart}?${query}` : basePart;
  return jsSuffix !== undefined ? `${canonicalPrefix}${jsSuffix}` : canonicalPrefix;
}

function normalizeRequestBody(rawBody: Object | null | undefined): string | undefined {
  if (rawBody === undefined || rawBody === null) {
    return undefined;
  }
  if (typeof rawBody === 'string') {
    const trimmedBody = rawBody.trim();
    if (trimmedBody.length === 0) {
      return undefined;
    }
    if (trimmedBody.startsWith('{') || trimmedBody.startsWith('[')) {
      const parsed = parseJsonObjectOrArray(trimmedBody);
      if (parsed !== undefined) {
        return canonicalJsonValue(parsed);
      }
    }
    return trimmedBody;
  }
  if (typeof rawBody === 'object') {
    return canonicalJsonValue(rawBody);
  }
  return String(rawBody);
}

export interface ParsedLegadoBookRequestDetails {
  readonly url: string;
  readonly method: string;
  readonly body?: string;
  readonly bodyJs?: string;
  readonly extraOptionsJson?: string;
}

export function parseLegadoBookRequestIdentityDetails(rawUrl: string): ParsedLegadoBookRequestDetails | undefined {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || DYNAMIC_JS_URL_PREFIX_RE.test(trimmed)) {
    return undefined;
  }

  const legacy = parseLegacyMethodPrefix(trimmed);
  if (legacy !== undefined) {
    if (legacy.restUrl.length === 0) {
      return undefined;
    }
    return {
      url: canonicalizeBaseUrl(legacy.restUrl),
      method: legacy.method,
    };
  }

  const split = splitLegadoInlineUrlOptions(trimmed);
  if (split === undefined) {
    // Rule e: any unparsed/malformed `,{...` stays opaque (never downgrades to GET).
    if (hasUnparsedInlineOptionsBrace(trimmed)) {
      return undefined;
    }
    return {
      url: canonicalizeBaseUrl(trimmed),
      method: 'GET',
    };
  }

  const options = parsePlainOptionsObject(split.optionsJson);
  if (options === undefined) {
    return undefined;
  }

  const rawMethod = options['method'];
  if (rawMethod !== undefined && rawMethod !== null && typeof rawMethod !== 'string') {
    return undefined;
  }
  const method = typeof rawMethod === 'string' && rawMethod.trim().length > 0
    ? rawMethod.trim().toUpperCase()
    : 'GET';

  const body = normalizeRequestBody(options['body']);

  const rawBodyJs = options['bodyJs'];
  if (rawBodyJs !== undefined && rawBodyJs !== null && typeof rawBodyJs !== 'string') {
    return undefined;
  }
  const bodyJs = typeof rawBodyJs === 'string' && rawBodyJs.trim().length > 0
    ? rawBodyJs.trim()
    : undefined;

  const extraOptions: Record<string, Object | null> = {};
  const optionKeys = Object.keys(options).sort();
  let hasExtraOptions = false;
  for (let i = 0; i < optionKeys.length; i += 1) {
    const key = optionKeys[i];
    if (key === 'method' || key === 'body' || key === 'bodyJs' || REFRESHABLE_OPTION_KEYS.has(key)) {
      continue;
    }
    const val = options[key];
    if (val !== undefined) {
      extraOptions[key] = val;
      hasExtraOptions = true;
    }
  }

  const canonicalUrl = canonicalizeBaseUrl(split.baseUrl);
  if (canonicalUrl.length === 0) {
    return undefined;
  }

  return {
    url: canonicalUrl,
    method,
    body,
    bodyJs,
    extraOptionsJson: hasExtraOptions ? canonicalJsonValue(extraOptions) : undefined,
  };
}

/**
 * Computes a strict canonical request identity for a Legado book detail/book URL.
 *
 * Aligns 1:1 with Core `analyze_url::identity` across rules a-f:
 * - Discards `#fragment` on both absolute and relative URLs.
 * - Decodes and stably sorts query parameters by `(key, value)` on both absolute and relative URLs.
 * - Preserves `bodyJs` and all non-refreshable custom option keys, stripping only the 12 refreshable keys.
 * - Ignores empty/whitespace `body`; trims string `body` and canonically serializes JSON object/array bodies.
 * - Fails closed to opaque raw-string identity on malformed/unparsed inline options JSON (never downgrades to `GET`).
 * - Parses `METHOD,url` legacy prefixes into `{ method, url }` and preserves trailing `@js:` / `<js>` suffixes on `url`.
 */
export function canonicalLegadoBookRequestIdentity(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return '';
  const details = parseLegadoBookRequestIdentityDetails(trimmed);
  if (details === undefined) {
    return JSON.stringify({ raw: trimmed });
  }
  const identity: Record<string, Object> = {
    url: details.url,
    method: details.method,
  };
  if (details.body !== undefined) identity['body'] = details.body;
  if (details.bodyJs !== undefined) identity['bodyJs'] = details.bodyJs;
  if (details.extraOptionsJson !== undefined) identity['options'] = details.extraOptionsJson;
  return JSON.stringify(identity);
}

export function isSameLegadoBookRequestIdentity(leftUrl: string, rightUrl: string): boolean {
  const left = canonicalLegadoBookRequestIdentity(leftUrl);
  const right = canonicalLegadoBookRequestIdentity(rightUrl);
  return left.length > 0 && left === right;
}

export function isStaticLegadoBookUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  return trimmed.length > 0 && !DYNAMIC_JS_URL_PREFIX_RE.test(trimmed);
}
