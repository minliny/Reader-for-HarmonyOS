import type { JsonObject } from '@reader/core-harmony';

export interface OfflineDetectSourceLike {
  readonly sourceId: string;
  readonly baseUrl: string;
  readonly name: string;
  readonly group?: string;
  readonly enabled: boolean;
  readonly enabledExplore: boolean;
  readonly sourceVersion?: string;
}

export type SourceOfflineDetectMatcher = (source: OfflineDetectSourceLike, raw: JsonObject) => boolean;

let offlineDetectMatcher: SourceOfflineDetectMatcher | undefined;

export function registerSourceOfflineDetectMatcher(matcher: SourceOfflineDetectMatcher): void {
  offlineDetectMatcher = matcher;
}

export function matchesSourceOfflineDetectFixture(source: OfflineDetectSourceLike, raw: JsonObject): boolean {
  return offlineDetectMatcher !== undefined ? offlineDetectMatcher(source, raw) : false;
}
