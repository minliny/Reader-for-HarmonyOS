import type { JsonObject } from '@reader/core-harmony';
import { readerRuleMutationEffects } from '../../../app/ReaderRuleMutationEffects';

export type PreparationMutationScope =
  | { kind: 'global' }
  | { kind: 'source'; sourceId: string }
  | { kind: 'book'; sourceId: string; bookId: string };

export interface ReadingMutationEffects {
  readonly method: string;
  readonly params: JsonObject;
  readonly changesSources: boolean;
  readonly changesSourceReceipts: boolean;
  readonly changesAddedBook: boolean;
}

const SOURCE_WRITES = ['source.import', 'source.update', 'source.update.batch', 'source.delete', 'runtime.storage.apply', 'runtime.storage.restore'];
const BOOK_ADMISSION_WRITES = [
  'manga.sourceSwitch.commit', 'cache.clear', 'reader.chinese-conversion.put',
  'replace.persist', 'replace-rule.put', 'replace-rule.delete', 'rule-bundle.import',
  'replace.undo', 'replace-rule.create', 'replace-rule.update',
  'bookshelf.remove', 'bookshelf.removeBatch', 'source.switch.commit',
];

function record(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}

export function classifyReadingMutationEffects(method: string, params: JsonObject = {}): ReadingMutationEffects {
  const resolved = readerRuleMutationEffects(method, params);
  const effectMethod = resolved.method;
  const effectParams = resolved.params;
  const sourceSupplyReceipt = effectMethod === 'source.supply' &&
    (effectParams['operation'] === 'apply' || effectParams['operation'] === 'applyBatch' || effectParams['operation'] === 'withdraw');
  const changesSources = SOURCE_WRITES.includes(effectMethod);
  const changesAddedBook = changesSources || BOOK_ADMISSION_WRITES.includes(effectMethod) ||
    (effectMethod === 'chapter.content' &&
      (effectParams['forceRefresh'] === true || effectParams['upgradeCachedContent'] === true));
  return { method: effectMethod, params: effectParams, changesSources, changesSourceReceipts: sourceSupplyReceipt,
    changesAddedBook };
}

export function affectsSnapshot(method: string, params: JsonObject): boolean {
  const effects = classifyReadingMutationEffects(method, params);
  if (effects.changesAddedBook || effects.changesSourceReceipts) return true;
  return method === 'reading.progress.update' || method.startsWith('import.') ||
    method === 'local_book.import' || method === 'local_book.reimport' || method === 'local_book.remove' ||
    method === 'local_book.delete' || method === 'bookshelf.add';
}

function bookScope(params: JsonObject): PreparationMutationScope {
  const sourceId = params['sourceId'];
  const bookId = params['bookId'];
  if (typeof sourceId !== 'string' || sourceId.trim().length === 0) return { kind: 'global' };
  if (typeof bookId !== 'string' || bookId.trim().length === 0) return { kind: 'source', sourceId };
  return { kind: 'book', sourceId, bookId };
}

function sourceScopes(ids: unknown[]): PreparationMutationScope[] {
  if (ids.length === 0 || !ids.every((id): boolean => typeof id === 'string' && id.trim().length > 0)) {
    return [{ kind: 'global' }];
  }
  return Array.from(new Set(ids as string[])).map((sourceId: string): PreparationMutationScope => ({ kind: 'source', sourceId }));
}

function bookScopes(rows: JsonObject[]): PreparationMutationScope[] {
  const scopes = new Map<string, PreparationMutationScope>();
  for (const row of rows) {
    const scope = bookScope(row);
    if (scope.kind !== 'book') return [{ kind: 'global' }];
    scopes.set(JSON.stringify([scope.sourceId, scope.bookId]), scope);
  }
  return Array.from(scopes.values());
}

export function mutationScopes(method: string, params: JsonObject): PreparationMutationScope[] {
  if (method === 'source.supply' && params['operation'] === 'applyBatch') {
    const items = params['items'];
    return sourceScopes(Array.isArray(items) ? items.map(raw => record(raw)['sourceId']) : []);
  }
  if (method === 'source.update.batch') {
    const updates = params['updates'];
    return sourceScopes(Array.isArray(updates) ? updates.map(raw => record(raw)['sourceId']) : []);
  }
  if (method === 'source.update' || method === 'source.supply') return sourceScopes([params['sourceId']]);
  if (method === 'source.delete') {
    const ids = params['sourceIds'];
    return sourceScopes(Array.isArray(ids) ? ids : []);
  }
  if (method === 'bookshelf.removeBatch') {
    const targets = params['targets'];
    return Array.isArray(targets) ? bookScopes(targets.map(record)) : [{ kind: 'global' }];
  }
  if (method === 'manga.sourceSwitch.commit') {
    return bookScopes([{ sourceId: params['fromSourceId'], bookId: params['fromBookId'] }, record(record(params['firstImage'])['chapter'])]);
  }
  if (method === 'source.switch.commit') return bookScopes([record(params['from']), record(params['target'])]);
  if (method === 'source.switch.rollback') {
    const books = [params['restoredBook'], params['reinstatedTargetBook']].filter(value => value !== undefined).map(record);
    return bookScopes(books).filter(scope => scope.kind === 'book');
  }
  if (method === 'cache.clear') {
    return params['scope'] === 'book' || params['scope'] === 'chapter' ? [bookScope(params)] : [{ kind: 'global' }];
  }
  if (method === 'book.detail' || method === 'book.toc') {
    const book = record(params['book']);
    return [bookScope({ sourceId: params['sourceId'], bookId: params['bookId'] ?? book['bookId'] ?? book['bookUrl'] })];
  }
  if (method === 'reading.progress.update' || method === 'bookshelf.add' ||
    method === 'bookshelf.remove' || method === 'chapter.content') {
    return [bookScope(params)];
  }
  if (method.startsWith('import.') || method.startsWith('local_book.')) {
    return [bookScope({ sourceId: 'local', bookId: params['bookId'] })];
  }
  // Rule edits can change their former scope, imports can replace several
  // identities. The request does not prove a narrower impact set.
  return [{ kind: 'global' }];
}
