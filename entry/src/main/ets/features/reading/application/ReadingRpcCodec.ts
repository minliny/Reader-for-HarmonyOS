import type { JsonObject } from '@reader/core-harmony';

export type ReadingRpcErrorKind = 'invalidInput' | 'invalidResponse' | 'identityMismatch';
export type ReadingRpcErrorFactory = (kind: ReadingRpcErrorKind, message: string) => Error;

function defaultRpcError(_kind: ReadingRpcErrorKind, message: string): Error {
  return new Error(message);
}

export function objectValue(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined;
}

export function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function requireObject(
  value: unknown,
  context: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw fail('invalidResponse', `${context} returned a non-object value`);
  }
  return value as JsonObject;
}

export function requireString(
  value: JsonObject,
  key: string,
  context: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): string {
  const candidate = value[key];
  if (typeof candidate !== 'string') {
    throw fail('invalidResponse', `${context} returned invalid ${key}`);
  }
  return candidate;
}

export function requireNonBlankString(
  value: JsonObject,
  key: string,
  context: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): string {
  const candidate = requireString(value, key, context, fail);
  if (candidate.trim().length === 0) {
    throw fail('invalidResponse', `${context} returned blank ${key}`);
  }
  return candidate;
}

export function optionalString(
  value: JsonObject,
  key: string,
  context: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): string | undefined {
  const candidate = value[key];
  if (candidate === undefined || candidate === null) {
    return undefined;
  }
  if (typeof candidate !== 'string') {
    throw fail('invalidResponse', `${context} returned invalid ${key}`);
  }
  return candidate;
}

export function optionalArray(
  value: JsonObject,
  field: string,
  context: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): unknown[] | undefined {
  const raw = value[field];
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    throw fail('invalidResponse', `${context} returned invalid ${field}`);
  }
  return raw;
}

export function requireNonNegativeInteger(
  value: JsonObject,
  key: string,
  context: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): number {
  const candidate = value[key];
  if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate) || candidate < 0) {
    throw fail('invalidResponse', `${context} returned invalid ${key}`);
  }
  return candidate;
}

export function requireSafeInteger(
  value: JsonObject,
  key: string,
  context: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): number {
  const candidate = value[key];
  if (typeof candidate !== 'number' || !Number.isSafeInteger(candidate)) {
    throw fail('invalidResponse', `${context} returned invalid ${key}`);
  }
  return candidate;
}

export function requireFiniteNumber(
  value: JsonObject,
  key: string,
  context: string,
  limit: number,
  integer: boolean,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): number {
  const candidate = value[key];
  if (typeof candidate !== 'number' || !Number.isFinite(candidate) || candidate < 0 || candidate > limit ||
    (integer && !Number.isSafeInteger(candidate))) {
    throw fail('invalidResponse', `${context} returned invalid ${key}`);
  }
  return candidate;
}

export function requireChapterIndex(
  value: JsonObject,
  key: string,
  context: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
  maxChapterIndex: number = 0x7fffffff,
): number {
  const candidate = requireNonNegativeInteger(value, key, context, fail);
  if (candidate > maxChapterIndex) {
    throw fail('invalidResponse', `${context} returned a chapter index unsupported by chapter.content`);
  }
  return candidate;
}

export function assertIdentity(
  value: JsonObject,
  sourceId: string,
  bookId: string,
  command: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): void {
  if (value['sourceId'] !== sourceId || value['bookId'] !== bookId) {
    throw fail('identityMismatch', `${command} returned a mismatched composite key`);
  }
}

export function assertNonBlankString(
  value: string,
  field: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw fail('invalidInput', `${field} must be a non-blank string`);
  }
}

export function assertNonNegativeInteger(
  value: number,
  field: string,
  fail: ReadingRpcErrorFactory = defaultRpcError,
): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw fail('invalidInput', `${field} must be a non-negative safe integer`);
  }
}
