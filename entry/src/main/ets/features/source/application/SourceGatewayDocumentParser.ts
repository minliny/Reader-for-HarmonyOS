import type { JsonObject } from '@reader/core-harmony';
import { errorMessageOf } from '../../../common/ErrorMessage';
import { httpUrlHostname, isPrivateNetworkTarget } from '../../../platform/network/HttpTransportPolicy';
import { classifyReaderSource } from '../../../common/ReaderSourceCategory';
import type {
  SourceGroupedImportPreview,
  SourceImportCandidate,
  SourceImportFailure,
  SourceSubscriptionDocument,
  SourceSubscriptionItem,
} from '../../../common/SourceContracts';
import { optionalString } from './SourceGatewayWireDecoders';

export const MAX_BOOK_SOURCE_DOCUMENT_ENTRIES = 5000;

export interface SourceParsedUrl {
  protocol: string;
  hostname: string;
}

export function parseBookSourceDocument(text: string): unknown[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    const message = errorMessageOf(error);
    throw new Error(`Book-source document is not valid JSON: ${message}`);
  }
  const rawSources: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  if (rawSources.length === 0) {
    throw new Error('Book-source document contains no sources');
  }
  if (rawSources.length > MAX_BOOK_SOURCE_DOCUMENT_ENTRIES) {
    throw new Error(
      `Book-source document exceeds ${MAX_BOOK_SOURCE_DOCUMENT_ENTRIES} source limit`,
    );
  }
  return rawSources;
}

export function requireBookSourceObject(value: unknown, index: number): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Book-source document item ${index + 1} must be a JSON object`);
  }
  const source = value as JsonObject;
  for (const field of ['bookSourceName', 'searchUrl', 'bookSourceGroup']) {
    if (source[field] !== undefined && source[field] !== null && typeof source[field] !== 'string') {
      throw new Error(`第 ${index + 1} 项的 ${field} 应为文字`);
    }
  }
  for (const field of ['ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent']) {
    let rule: unknown = source[field];
    // Legacy exports encode a rule object as JSON text, or use [] for an
    // absent rule. Validate that envelope without rewriting the source.
    if (typeof rule === 'string') {
      try {
        rule = JSON.parse(rule) as unknown;
      } catch (_) {
        throw new Error(`第 ${index + 1} 项的 ${field} 包含无效 JSON`);
      }
    }
    if (Array.isArray(rule) && rule.length === 0) continue;
    if (rule !== undefined && rule !== null &&
      (typeof rule !== 'object' || Array.isArray(rule))) {
      throw new Error(`第 ${index + 1} 项的 ${field} 应为规则对象`);
    }
  }
  return value as JsonObject;
}

export function requireBookSourceUrl(bookSource: JsonObject, index: number): string {
  const value = bookSource['bookSourceUrl'];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(
      `Book-source document item ${index + 1} requires a non-empty bookSourceUrl`,
    );
  }
  // Import-time SSRF gate (P1-5): a source primary key must be an http(s)
  // URL on a public host, judged by the shared HttpTransportPolicy byte
  // rules. IP literals (private/loopback/link-local, and non-canonical
  // numeric forms) are rejected here; domains are only shape-checked — the
  // authoritative per-request gate lives in HttpExecuteHost, which resolves
  // DNS before every fetch.
  const hostname = httpUrlHostname(value);
  if (hostname === undefined || isPrivateNetworkTarget(hostname)) {
    throw new Error(
      `Book-source document item ${index + 1} bookSourceUrl must be an http(s) URL on a public host`,
    );
  }
  return value;
}

export function prepareImportCandidate(
  value: unknown,
  index: number,
  parseUrl: (rawUrl: string) => SourceParsedUrl,
): SourceImportCandidate {
  const bookSource = requireBookSourceObject(value, index);
  const sourceId = requireBookSourceUrl(bookSource, index).trim();
  // The Legado remark belongs to the published identity, not the network URL.
  const networkUrl = sourceId.split('#')[0];
  try {
    if (/\s/.test(networkUrl)) throw new Error('invalid address');
    const parsed = parseUrl(networkUrl);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      isPrivateNetworkTarget(parsed.hostname)) {
      throw new Error('invalid address');
    }
  } catch (_) {
    throw new Error(`第 ${index + 1} 项的 bookSourceUrl 需要有效的公开 HTTP(S) 地址`);
  }
  const name = optionalString(bookSource, 'bookSourceName')?.trim() ?? '';
  const category = classifyReaderSource({
    bookSourceType: bookSource['bookSourceType'],
    name,
    group: optionalString(bookSource, 'bookSourceGroup'),
    sourceId,
    baseUrl: sourceId,
  });
  const supported = category === 'novel' || category === 'comic';
  if (supported && name.length === 0) throw new Error(`第 ${index + 1} 项需要书源名称`);
  return { index, sourceId, bookSource, name: name.length > 0 ? name : sourceId, category, supported };
}

export function prepareGroupedSourceDocument(
  text: string,
  parseUrl: (rawUrl: string) => SourceParsedUrl,
): SourceGroupedImportPreview {
  const raw = parseBookSourceDocument(text);
  const items: SourceImportCandidate[] = [];
  const failures: SourceImportFailure[] = [];
  let filteredUnsupportedCount = 0;
  for (let index = 0; index < raw.length; index += 1) {
    try {
      const item = prepareImportCandidate(raw[index], index, parseUrl);
      items.push(item);
      if (!item.supported) filteredUnsupportedCount += 1;
    } catch (error) {
      failures.push({ index, sourceId: '', message: errorMessageOf(error) });
    }
  }
  return { items, failures, filteredUnsupportedCount };
}

export function prepareSubscriptionDocument(text: string): SourceSubscriptionDocument {
  const rawSources = parseBookSourceDocument(text);
  const items: SourceSubscriptionItem[] = [];
  const failures: SourceImportFailure[] = [];
  for (let index = 0; index < rawSources.length; index++) {
    try {
      const bookSource = requireBookSourceObject(rawSources[index], index);
      const sourceId = requireBookSourceUrl(bookSource, index);
      items.push({ index, sourceId, bookSource });
    } catch (error) {
      failures.push({ index, sourceId: '', message: errorMessageOf(error) });
    }
  }
  return { items, failures };
}
