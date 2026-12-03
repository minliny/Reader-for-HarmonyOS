import http from '@ohos.net.http';
import url from '@ohos.url';
import util from '@ohos.util';
import { encodeSharedText, type JsonObject } from '@reader/core-harmony';
import { errorMessageOf } from '../../common/ErrorMessage';
import {
  isPrivateNetworkTarget,
  isWebDavLanAddress,
  normalizeCharsetLabel,
  redirectMethodDecision,
  resolveResponseCharset,
  retryBackoffMillis,
} from './HttpTransportPolicy';
import {
  type BinaryResponseSink,
  type DeadlineState,
  DEFAULT_MAX_REDIRECTS,
  type EncodedBody,
  type HopResponse,
  type HttpAssetSink,
  MAX_FORM_FIELDS,
  MAX_FORM_FIELD_CHARS,
  MAX_HEADER_NAME_LENGTH,
  MAX_HEADER_VALUE_LENGTH,
  MAX_MULTIPART_FILES,
  MAX_MULTIPART_METADATA_CHARS,
  MAX_REDIRECTS,
  MAX_REQUEST_BODY_BYTES,
  MAX_REQUEST_HEADERS,
  MAX_RETRY_ATTEMPTS,
  MAX_RETRY_BACKOFF_MILLIS,
  type MultipartFileWire,
  type ParsedMethod,
  type RedirectHop,
  type ResponseHeaders,
  type RetryPolicy,
} from './HttpExecuteModels';

export function buildResponse(
  response: HopResponse,
  finalUrl: string,
  redirects: RedirectHop[],
  cookies: JsonObject[],
  sessionId: string | null,
  requestCharset: string | undefined,
  binarySink?: BinaryResponseSink,
  assetSink?: HttpAssetSink,
): JsonObject {
  const contentType = headerValue(response.headers, 'content-type');
  // Binary payloads (images, fonts, downloads) have no text representation;
  // the strict TextDecoder below must never be asked to fail on them. The
  // reading body image flow consumes `bodyBase64`, so `body` is left empty
  // and the raw bytes remain the authoritative transport value.
  const binaryBody = contentType !== null && isBinaryContentType(contentType);
  let responseCharset = 'utf-8';
  let decoded = '';
  if (binarySink !== undefined) {
    if (response.status >= 200 && response.status < 300 && !binaryBody && binarySink.exactBytes !== true && response.bytes.length > 0) {
      throw new Error('http.execute: binary consumer requires a binary content type');
    }
    binarySink.response = { status: response.status, headers: response.headers, bytes: response.bytes, finalUrl };
  }
  if (!binaryBody && binarySink === undefined) {
    responseCharset = resolveResponseCharset(response.headers, requestCharset);
    decoded = decodeTextStrictly(response.bytes, responseCharset, requestCharset);
  }
  const result: JsonObject = {
    status: response.status,
    body: decoded,
    headers: response.headers,
    charsetHint: responseCharset,
    finalUrl,
    redirects,
    cookies,
  };
  // Text rules consume the already-decoded body. Keeping a second Base64
  // string for the same payload adds another full encoding pass and roughly
  // four thirds of the response size. Binary consumers still need it.
  if (binaryBody && response.bytes.length > 0 && binarySink === undefined && assetSink === undefined) {
    result['bodyBase64'] = new util.Base64Helper().encodeToStringSync(response.bytes);
  }
  if (binaryBody && response.bytes.length > 0 && binarySink === undefined && assetSink !== undefined) {
    let assetId: number | undefined;
    try {
      assetId = assetSink.bridge.begin(assetSink.requestId, assetSink.operationId, response.bytes.byteLength);
      const chunkBytes = 1024 * 1024;
      for (let offset = 0; offset < response.bytes.byteLength; offset += chunkBytes) {
        assetSink.bridge.write(
          assetSink.requestId,
          assetSink.operationId,
          assetId,
          response.bytes.subarray(offset, Math.min(response.bytes.byteLength, offset + chunkBytes)),
        );
      }
      const committedBytes = assetSink.bridge.commit(assetSink.requestId, assetSink.operationId, assetId);
      if (committedBytes !== response.bytes.byteLength) {
        throw new Error('Core response asset length mismatch after commit');
      }
      result['body'] = '';
      result['bodyAsset'] = {
        assetId,
        operationId: assetSink.operationId,
        bytes: committedBytes,
        contentType: contentType ?? undefined,
      };
    } catch (error) {
      if (assetId !== undefined) {
        try { assetSink.bridge.release(assetSink.requestId, assetSink.operationId, assetId); } catch (_) { /* Core teardown owns cleanup. */ }
      }
      throw error;
    }
  }
  if (sessionId !== null) {
    result['session'] = { id: sessionId };
  }
  return result;
}

/**
 * Returns the extraData payload (if any) for a body, applying request
 * charset encoding and, for Multipart, overriding the Content-Type header
 * with the generated boundary.
 */
export function requestPayload(
  body: EncodedBody,
  requestCharset: string | undefined,
  headers: Record<string, string>,
): string | ArrayBuffer | undefined {
  if (body.kind === 'none') {
    return undefined;
  }
  if (body.kind === 'multipart') {
    if (body.bytes.length > MAX_REQUEST_BODY_BYTES) {
      throw new Error(`http.execute: multipart body exceeds ${MAX_REQUEST_BODY_BYTES} byte limit`);
    }
    setHeader(headers, 'Content-Type', body.contentType);
    return body.bytes.buffer;
  }
  if (body.kind === 'form') {
    const bytes = encodeFormFields(body.fields, requestCharset);
    if (bytes.length > MAX_REQUEST_BODY_BYTES) {
      throw new Error(`http.execute: form body exceeds ${MAX_REQUEST_BODY_BYTES} byte limit`);
    }
    return bytes.buffer;
  }
  return encodeRequestText(body.text, requestCharset);
}

export function encodeRequestText(text: string, requestCharset: string | undefined): ArrayBuffer {
  const charset = requestCharset === undefined ? 'utf-8' : requestCharset;
  // Use the same Core encoder for UTF-8 and legacy charsets, including
  // empty input. This preserves byte limits without relying on the native
  // util.TextEncoder.encode result shape or asking HTTP to encode again.
  return encodeSharedText(text, charset, MAX_REQUEST_BODY_BYTES).buffer;
}

export function encodeFormFields(
  fields: Array<[string, string]>,
  requestCharset: string | undefined,
): Uint8Array {
  const charset = requestCharset === undefined ? 'utf-8' : requestCharset;
  const parts: string[] = [];
  let encodedBytes = 0;
  for (const [name, fieldValue] of fields) {
    const encodedName = formPercentEncode(name, charset);
    const encodedValue = formPercentEncode(fieldValue, charset);
    const partBytes = encodedName.length + 1 + encodedValue.length + (parts.length > 0 ? 1 : 0);
    if (partBytes > MAX_REQUEST_BODY_BYTES - encodedBytes) {
      throw new Error(`http.execute: form body exceeds ${MAX_REQUEST_BODY_BYTES} byte limit`);
    }
    encodedBytes += partBytes;
    parts.push(`${encodedName}=${encodedValue}`);
  }
  return encodeSharedText(parts.join('&'), 'utf-8', MAX_REQUEST_BODY_BYTES);
}

export function formPercentEncode(value: string, charset: string): string {
  const bytes = encodeSharedText(value, charset, MAX_REQUEST_BODY_BYTES);
  let out = '';
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    const alphaNumeric = byte >= 0x30 && byte <= 0x39 || byte >= 0x41 && byte <= 0x5a ||
      byte >= 0x61 && byte <= 0x7a;
    if (alphaNumeric || byte === 0x2d || byte === 0x2e || byte === 0x5f || byte === 0x2a) {
      out += String.fromCharCode(byte);
    } else if (byte === 0x20) {
      out += '+';
    } else {
      out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}

export function parseMethod(value: unknown): ParsedMethod {
  const raw = typeof value === 'string' ? value.trim() : 'GET';
  if (raw.length === 0) {
    throw new Error('http.execute: method must be a non-empty HTTP token');
  }
  switch (raw.toUpperCase()) {
    case 'GET':
      return { wireMethod: 'GET', enumMethod: http.RequestMethod.GET, customVerb: undefined };
    case 'POST':
      return { wireMethod: 'POST', enumMethod: http.RequestMethod.POST, customVerb: undefined };
    case 'PUT':
      return { wireMethod: 'PUT', enumMethod: http.RequestMethod.PUT, customVerb: undefined };
    case 'DELETE':
      return { wireMethod: 'DELETE', enumMethod: http.RequestMethod.DELETE, customVerb: undefined };
    case 'HEAD':
      return { wireMethod: 'HEAD', enumMethod: http.RequestMethod.HEAD, customVerb: undefined };
    case 'OPTIONS':
      return { wireMethod: 'OPTIONS', enumMethod: http.RequestMethod.OPTIONS, customVerb: undefined };
    case 'CONNECT':
      return { wireMethod: 'CONNECT', enumMethod: http.RequestMethod.CONNECT, customVerb: undefined };
    case 'TRACE':
      return { wireMethod: 'TRACE', enumMethod: http.RequestMethod.TRACE, customVerb: undefined };
    default:
      if (!isValidHttpToken(raw)) {
        throw new Error('http.execute: method must be a valid HTTP token');
      }
      // WebDAV/PATCH verbs are not in the enum; API 23's customMethod passes
      // the exact token through (HTTP methods are case-sensitive). Never
      // send a wrong substitute method.
      return { wireMethod: raw, enumMethod: http.RequestMethod.GET, customVerb: raw };
  }
}

export function redirectMethod(
  status: number,
  method: ParsedMethod,
  body: EncodedBody,
): { method: ParsedMethod; body: EncodedBody } {
  const decision = redirectMethodDecision(status, method.wireMethod, body.kind !== 'none');
  if (decision.method === method.wireMethod) {
    return { method, body };
  }
  return {
    method: parseMethod('GET'),
    body: { kind: 'none' },
  };
}

export function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

export function resolveRedirectUrl(location: string, baseUrl: string): string {
  let resolved: string;
  try {
    resolved = url.URL.parseURL(location, baseUrl).toString();
  } catch (error) {
    const message = errorMessageOf(error);
    throw new Error(`http.execute: invalid redirect Location: ${message}`);
  }
  return requireHttpUrl(resolved);
}

export function requireHttpsIfNeeded(value: string, deadline: DeadlineState): void {
  if (!deadline.httpsOnly) return;
  let parsed: url.URL;
  try {
    parsed = url.URL.parseURL(value);
  } catch (error) {
    const message = errorMessageOf(error);
    throw new Error(`http.execute: invalid url: ${message}`);
  }
  if (parsed.protocol.toLowerCase() !== 'https:') {
    throw new Error('http.execute: HTTPS is required for this request and its redirects');
  }
}

export function sameOrigin(left: string, right: string): boolean {
  const leftUrl = url.URL.parseURL(left);
  const rightUrl = url.URL.parseURL(right);
  const effectivePort = (parsed: url.URL): string => {
    if (parsed.port.length > 0) {
      const numeric = Number(parsed.port);
      return Number.isSafeInteger(numeric) ? `${numeric}` : parsed.port;
    }
    return parsed.protocol.toLowerCase() === 'https:' ? '443' : '80';
  };
  return leftUrl.protocol.toLowerCase() === rightUrl.protocol.toLowerCase() &&
    leftUrl.hostname.toLowerCase() === rightUrl.hostname.toLowerCase() &&
    effectivePort(leftUrl) === effectivePort(rightUrl);
}

export function requireHttpUrl(value: string): string {
  let parsed: url.URL;
  try {
    parsed = url.URL.parseURL(value);
  } catch (error) {
    const message = errorMessageOf(error);
    throw new Error(`http.execute: invalid url: ${message}`);
  }
  const protocol = parsed.protocol.toLowerCase();
  if ((protocol !== 'http:' && protocol !== 'https:') || parsed.hostname.length === 0) {
    throw new Error('http.execute: url must use http or https');
  }
  return parsed.toString();
}

/** Literal targets are checked at entry and before following a redirect.
 * DNS and the selected system route are validated together in singleHop.
 */
export function rejectPrivateNetworkUrl(requestUrl: string, webDavOrigin: boolean = false): void {
  const hostname = url.URL.parseURL(requestUrl).hostname.replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
  if (isPrivateNetworkTarget(hostname) && !(webDavOrigin && isWebDavLanAddress(hostname))) {
    throw new Error('http.execute: url targets a private, loopback, or link-local address and is not allowed');
  }
}

export function parseSession(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('http.execute: session must be an object');
  }
  const id = (value as Record<string, unknown>)['id'];
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('http.execute: session.id must be a non-empty string');
  }
  return id.trim();
}

export function copyHeaders(headers: Record<string, string>): Record<string, string> {
  const copy: Record<string, string> = {};
  for (const key of Object.keys(headers)) {
    copy[key] = headers[key];
  }
  return copy;
}

export function headerValue(headers: ResponseHeaders, wanted: string): string | null {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted.toLowerCase()) {
      return headers[key];
    }
  }
  return null;
}

export function setHeader(headers: Record<string, string>, preferredName: string, value: string): void {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === preferredName.toLowerCase()) {
      headers[key] = value;
      return;
    }
  }
  headers[preferredName] = value;
}

export function deleteHeader(headers: Record<string, string>, wanted: string): void {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted.toLowerCase()) {
      delete headers[key];
    }
  }
}

export function isValidHttpToken(value: string): boolean {
  if (value.length === 0) {
    return false;
  }
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    const alpha = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    const digit = code >= 48 && code <= 57;
    const tchar = '!#$%&\'*+-.^_`|~'.indexOf(ch) >= 0;
    if (!alpha && !digit && !tchar) {
      return false;
    }
  }
  return true;
}

export function parseRedirect(followRedirects: unknown, maxRedirects: unknown): number {
  if (followRedirects !== undefined && followRedirects !== null && typeof followRedirects !== 'boolean') {
    throw new Error('http.execute: followRedirects must be a boolean');
  }
  let requestedMax: number | undefined = undefined;
  if (maxRedirects !== undefined && maxRedirects !== null) {
    if (typeof maxRedirects !== 'number' || !Number.isFinite(maxRedirects) ||
      !Number.isInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > MAX_REDIRECTS) {
      throw new Error(`http.execute: maxRedirects must be an integer between 0 and ${MAX_REDIRECTS}`);
    }
    requestedMax = maxRedirects;
  }
  if (followRedirects === false) {
    if (requestedMax !== undefined && requestedMax !== 0) {
      throw new Error('http.execute: followRedirects=false conflicts with maxRedirects > 0');
    }
    return 0;
  }
  if (requestedMax !== undefined) {
    return requestedMax;
  }
  // Contract: the Host always enforces a redirect cap — Core's explicit
  // value, or this controlled default — for both `true` and omitted
  // followRedirects. It never delegates to an unbounded platform default.
  return DEFAULT_MAX_REDIRECTS;
}

export function parseHeaders(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (value === undefined || value === null) {
    return out;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('http.execute: headers must be an object');
  }
  const keys = Object.keys(value);
  if (keys.length > MAX_REQUEST_HEADERS) {
    throw new Error(`http.execute: headers exceed ${MAX_REQUEST_HEADERS} entries`);
  }
  let totalBytes = 0;
  for (const key of keys) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      throw new Error(`http.execute: header name ${key} is not allowed`);
    }
    if (key.length > MAX_HEADER_NAME_LENGTH || !isValidHttpToken(key)) {
      throw new Error(`http.execute: header name ${key} must be a valid HTTP token`);
    }
    const raw = (value as Record<string, unknown>)[key];
    if (typeof raw !== 'string') {
      throw new Error(`http.execute: header ${key} must be a string`);
    }
    assertNoCrLf(raw, `header ${key}`);
    if (raw.length > MAX_HEADER_VALUE_LENGTH ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(raw)) {
      throw new Error(`http.execute: header ${key} contains an invalid value`);
    }
    totalBytes += key.length + raw.length;
    if (totalBytes > MAX_REQUEST_BODY_BYTES) {
      throw new Error(`http.execute: headers exceed ${MAX_REQUEST_BODY_BYTES} bytes`);
    }
    out[key] = raw;
  }
  return out;
}

/**
 * Core serializes `HttpBody` on the wire as:
 *   None -> null | Raw -> JSON string | Form -> { fields: [[k, v]] }
 *   | Multipart -> { fields, files }.
 */
export function parseBody(value: unknown): EncodedBody {
  if (value === undefined || value === null) {
    return { kind: 'none' };
  }
  if (typeof value === 'string') {
    return { kind: 'text', text: value };
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (obj['files'] !== undefined) {
      const fields = parseFormFields(obj['fields']);
      const files = parseMultipartFiles(obj['files']);
      const multipart = buildMultipart(fields, files);
      return { kind: 'multipart', contentType: multipart.contentType, bytes: multipart.bytes };
    }
    if (obj['fields'] !== undefined) {
      return { kind: 'form', fields: parseFormFields(obj['fields']) };
    }
  }
  throw new Error('http.execute: unsupported body shape');
}

export function parseFormFields(value: unknown): Array<[string, string]> {
  const fields: Array<[string, string]> = [];
  if (value === undefined || value === null) {
    return fields;
  }
  if (!Array.isArray(value)) {
    throw new Error('http.execute: form fields must be an array of [name, value]');
  }
  const entries = value as Array<unknown>;
  if (entries.length > MAX_FORM_FIELDS) {
    throw new Error(`http.execute: form fields exceed ${MAX_FORM_FIELDS} entries`);
  }
  let totalBytes = 0;
  for (const entry of entries) {
    if (Array.isArray(entry) && entry.length === 2 &&
      typeof entry[0] === 'string' && typeof entry[1] === 'string') {
      if (entry[0].length > MAX_FORM_FIELD_CHARS || entry[1].length > MAX_FORM_FIELD_CHARS) {
        throw new Error(`http.execute: form field exceeds ${MAX_FORM_FIELD_CHARS} characters`);
      }
      totalBytes += entry[0].length + entry[1].length;
      if (totalBytes > MAX_REQUEST_BODY_BYTES) {
        throw new Error(`http.execute: form fields exceed ${MAX_REQUEST_BODY_BYTES} bytes`);
      }
      fields.push([entry[0], entry[1]]);
    }
  }
  return fields;
}

export function parseMultipartFiles(value: unknown): MultipartFileWire[] {
  const files: MultipartFileWire[] = [];
  if (!Array.isArray(value)) {
    throw new Error('http.execute: multipart files must be an array');
  }
  const entries = value as Array<unknown>;
  if (entries.length > MAX_MULTIPART_FILES) {
    throw new Error(`http.execute: multipart files exceed ${MAX_MULTIPART_FILES} entries`);
  }
  let totalDataBytes = 0;
  let totalMetadataBytes = 0;
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('http.execute: multipart file entry must be an object');
    }
    const obj = entry as Record<string, unknown>;
    const fieldName = obj['fieldName'];
    const filename = obj['filename'];
    const contentType = obj['contentType'];
    if (typeof fieldName !== 'string' || typeof filename !== 'string' || typeof contentType !== 'string') {
      throw new Error('http.execute: multipart file requires fieldName, filename, contentType');
    }
    if (fieldName.length > MAX_MULTIPART_METADATA_CHARS ||
      filename.length > MAX_MULTIPART_METADATA_CHARS ||
      contentType.length > MAX_MULTIPART_METADATA_CHARS) {
      throw new Error(`http.execute: multipart metadata exceeds ${MAX_MULTIPART_METADATA_CHARS} characters`);
    }
    totalMetadataBytes += fieldName.length + filename.length + contentType.length;
    if (totalMetadataBytes > MAX_REQUEST_BODY_BYTES) {
      throw new Error(`http.execute: multipart metadata exceeds ${MAX_REQUEST_BODY_BYTES} bytes`);
    }
    const data = obj['data'];
    if (data !== undefined && !Array.isArray(data)) {
      throw new Error('http.execute: multipart file data must be a byte array');
    }
    const filePath = obj['filePath'];
    if (typeof filePath !== 'string' && filePath !== undefined && filePath !== null) {
      throw new Error('http.execute: multipart file filePath must be a string');
    }
    const bytes: number[] = data === undefined ? [] : (data as Array<unknown>) as number[];
    if (bytes.length > MAX_REQUEST_BODY_BYTES ||
      totalDataBytes > MAX_REQUEST_BODY_BYTES - bytes.length) {
      throw new Error(`http.execute: multipart file data exceeds ${MAX_REQUEST_BODY_BYTES} bytes`);
    }
    totalDataBytes += bytes.length;
    if (bytes.length === 0 && typeof filePath === 'string' && filePath.trim().length > 0) {
      // Security: Core turns a source `@/path` verbatim into filePath
      // (analyze_url.rs:1674). This Host has no user-authorized
      // attachment-handle -> restricted-path mapping, so reading a
      // source-supplied path would expose every App-readable file to a
      // malicious source. Refuse until such an authorized handle exists;
      // inline `data` remains the only accepted upload form.
      throw new Error('http.execute: multipart filePath is not authorized by this Host; no attachment-handle mapping exists');
    }
    files.push({
      fieldName,
      filename,
      contentType,
      data: bytes,
      filePath: typeof filePath === 'string' ? filePath : undefined,
    });
  }
  return files;
}

export function buildMultipart(
  fields: Array<[string, string]>,
  files: MultipartFileWire[],
): { contentType: string; bytes: Uint8Array } {
  const boundary = `reader-${Date.now()}-${Math.floor(Math.random() * 1000000000)}`;
  const chunks: Uint8Array[] = [];
  const pushText = (text: string): void => {
    chunks.push(encodeSharedText(text, 'utf-8', MAX_REQUEST_BODY_BYTES));
  };
  const pushBytes = (bytes: Uint8Array): void => {
    chunks.push(bytes);
  };
  for (const [name, fieldValue] of fields) {
    assertNoCrLf(name, 'multipart field name');
    pushText(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${fieldValue}\r\n`);
  }
  for (const file of files) {
    assertNoCrLf(file.fieldName, 'multipart field name');
    assertNoCrLf(file.filename, 'multipart filename');
    assertNoCrLf(file.contentType, 'multipart Content-Type');
    pushText(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; ` +
      `filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
    );
    pushBytes(numberArrayToBytes(file.data));
    pushText('\r\n');
  }
  pushText(`--${boundary}--\r\n`);
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  if (total > MAX_REQUEST_BODY_BYTES) {
    throw new Error(`http.execute: multipart body exceeds ${MAX_REQUEST_BODY_BYTES} byte limit`);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return { contentType: `multipart/form-data; boundary=${boundary}`, bytes };
}

export function numberArrayToBytes(data: number[]): Uint8Array {
  const bytes = new Uint8Array(data.length);
  for (let index = 0; index < data.length; index += 1) {
    const value = data[index];
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new Error('http.execute: multipart file data must contain integers in 0..255');
    }
    bytes[index] = value;
  }
  return bytes;
}

export function assertNoCrLf(value: string, field: string): void {
  if (value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0) {
    throw new Error(`http.execute: ${field} must not contain CR/LF`);
  }
}

/**
 * Every candidate label is decoded strictly (fatal:true); only the label
 * list grows. HarmonyOS TextDecoder rejects the legacy 'gb2312' label
 * Chinese sources declare (normalizeCharsetLabel maps it to 'gbk'), some
 * servers send unusable charset values, and legacy pages omit the header
 * entirely — so the attempt list walks declared charsets first, then
 * UTF-8, then GBK for undeclared GB-family pages. All candidates failing
 * falls back to a replacement decode using the first candidate so a valid
 * HTML response with an isolated malformed byte remains usable.
 */
const TEXT_DECODER_CACHE_LIMIT = 32;
const textDecoderCache = new Map<string, util.TextDecoder>();

function cachedTextDecoder(label: string, fatal: boolean): util.TextDecoder {
  const key = `${label.toLowerCase()}:${fatal ? '1' : '0'}`;
  const cached = textDecoderCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const decoder = util.TextDecoder.create(label, { fatal });
  if (textDecoderCache.size >= TEXT_DECODER_CACHE_LIMIT) {
    const oldest = textDecoderCache.keys().next().value;
    if (oldest !== undefined) textDecoderCache.delete(oldest);
  }
  textDecoderCache.set(key, decoder);
  return decoder;
}

export function decodeTextStrictly(
  bytes: Uint8Array,
  primaryCharset: string,
  descriptorCharset?: string,
): string {
  const candidates: string[] = [];
  for (const label of [primaryCharset, descriptorCharset, 'utf-8', 'gbk']) {
    if (label === undefined || label.trim().length === 0) {
      continue;
    }
    const normalized = normalizeCharsetLabel(label);
    if (!candidates.some((existing) => existing.toLowerCase() === normalized.toLowerCase())) {
      candidates.push(normalized);
    }
  }
  const failures: string[] = [];
  for (const candidate of candidates) {
    try {
      return cachedTextDecoder(candidate, true).decodeToString(bytes);
    } catch (error) {
      const message = errorMessageOf(error);
      failures.push(`${candidate}: ${message}`);
    }
  }
  const fallback = candidates[0] ?? 'utf-8';
  try {
    return cachedTextDecoder(fallback, false).decodeToString(bytes);
  } catch (_) {
    try {
      return cachedTextDecoder('utf-8', false).decodeToString(bytes);
    } catch (_) {
      throw new Error(
        `http.execute: cannot decode response (tried ${candidates.join(', ')}): ${failures.join('; ')}`,
      );
    }
  }
}

export function parseCharset(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('http.execute: charset must be a non-empty string');
  }
  return value.trim();
}

export function parseRetry(value: unknown): RetryPolicy | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('http.execute: retry must be an object');
  }
  const obj = value as Record<string, unknown>;
  const attempts = obj['maxAttempts'];
  if (typeof attempts !== 'number' || !Number.isFinite(attempts) ||
    !Number.isInteger(attempts) || attempts < 1 || attempts > MAX_RETRY_ATTEMPTS) {
    throw new Error(`http.execute: retry.maxAttempts must be an integer between 1 and ${MAX_RETRY_ATTEMPTS}`);
  }
  const backoff = obj['backoffMillis'];
  if (backoff !== undefined && (typeof backoff !== 'number' || !Number.isFinite(backoff) || backoff < 0)) {
    throw new Error('http.execute: retry.backoffMillis must be a non-negative number');
  }
  return {
    maxAttempts: attempts,
    backoffMillis: typeof backoff === 'number' ? backoff : null,
  };
}

export async function sleepRetryBackoff(retry: RetryPolicy | null, attempt: number, remainingMs: number): Promise<void> {
  if (retry === null || retry.backoffMillis === null || retry.backoffMillis <= 0) {
    return;
  }
  const backoff = retryBackoffMillis(
    retry.backoffMillis,
    attempt,
    MAX_RETRY_BACKOFF_MILLIS,
    remainingMs,
  );
  if (backoff <= 0) {
    throw new Error('http.execute: exceeded total deadline');
  }
  await new Promise<void>((resolve: () => void): void => {
    setTimeout(resolve, backoff);
  });
}

export function flattenHeaders(header: Object): ResponseHeaders {
  const out: ResponseHeaders = {};
  for (const key of Object.keys(header)) {
    const value = (header as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      const parts: string[] = [];
      for (const item of value) {
        parts.push(typeof item === 'string' ? item : `${item}`);
      }
      // Set-Cookie cannot be comma-folded because Expires itself contains a
      // comma. Cookie metadata is returned separately; newline keeps the
      // diagnostic header readable without inventing a different cookie.
      out[key] = key.toLowerCase() === 'set-cookie' ? parts.join('\n') : parts.join(', ');
    } else {
      out[key] = typeof value === 'string' ? value : `${value}`;
    }
  }
  return out;
}

export function headerValues(header: Object, wanted: string): string[] {
  const values: string[] = [];
  for (const key of Object.keys(header)) {
    if (key.toLowerCase() !== wanted.toLowerCase()) {
      continue;
    }
    const value = (header as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        values.push(...splitCombinedSetCookie(typeof item === 'string' ? item : `${item}`));
      }
    } else {
      values.push(...splitCombinedSetCookie(typeof value === 'string' ? value : `${value}`));
    }
  }
  return values;
}

export function splitCombinedSetCookie(value: string): string[] {
  // Some transports collapse repeated Set-Cookie headers. Split only at a
  // comma followed by a new cookie-name token and '=', never at the comma
  // inside `Expires=Wed, 09 Jun ...`.
  const parts: string[] = [];
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value.charAt(index) !== ',') {
      continue;
    }
    let cursor = index + 1;
    while (cursor < value.length && value.charAt(cursor) === ' ') {
      cursor += 1;
    }
    const tokenStart = cursor;
    while (cursor < value.length &&
      ('!#$%&\'*+-.^_`|~'.indexOf(value.charAt(cursor)) >= 0 ||
        /[A-Za-z0-9]/.test(value.charAt(cursor)))) {
      cursor += 1;
    }
    if (cursor > tokenStart && value.charAt(cursor) === '=') {
      const part = value.substring(start, index).trim();
      if (part.length > 0) {
        parts.push(part);
      }
      start = index + 1;
    }
  }
  const tail = value.substring(start).trim();
  if (tail.length > 0) {
    parts.push(tail);
  }
  return parts;
}

export function isBinaryContentType(contentType: string): boolean {
  const mediaType = contentType.trim().toLowerCase().split(';', 1)[0].trim();
  if (mediaType.startsWith('image/') || mediaType.startsWith('audio/') ||
    mediaType.startsWith('video/') || mediaType.startsWith('font/')) {
    return true;
  }
  return mediaType === 'application/octet-stream' || mediaType === 'application/pdf' ||
    mediaType === 'application/zip' || mediaType === 'application/gzip';
}

