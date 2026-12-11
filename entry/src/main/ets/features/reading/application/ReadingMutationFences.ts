import type { JsonObject } from '@reader/core-harmony';
import { readerRuleMutationEffects } from '../../../app/ReaderRuleMutationEffects';

export type PreparationMutationScope =
  | { kind: 'global' }
  | { kind: 'source'; sourceId: string }
  | { kind: 'book'; sourceId: string; bookId: string };

export type PreparationFence = 'entry' | 'content' | 'mangaImages';

export class PreparationMutationState {
  sourceId: string;
  bookId: string;
  revision: number = 0;
  contentRevision: number = 0;
  imageContentRevision: number = 0;
  mutations: number = 0;
  contentMutations: number = 0;
  imageContentMutations: number = 0;
  catalogMutations: number = 0;

  constructor(sourceId: string = '', bookId: string = '') {
    this.sourceId = sourceId;
    this.bookId = bookId;
  }
}

export interface ReadingMutationEffects {
  readonly method: string;
  readonly params: JsonObject;
  readonly changesSources: boolean;
  readonly changesSourceReceipts: boolean;
  readonly changesProjection: boolean;
  readonly changesAddedBook: boolean;
}

export interface ReadingMutationFenceRegistry {
  readonly globalState: PreparationMutationState;
  readonly sourceStates: Map<string, PreparationMutationState>;
  readonly bookStates: Map<string, PreparationMutationState>;
  readonly contentIdleWaiters: Set<() => void>;
  closed: boolean;
  onInvalidate?: (scope: PreparationMutationScope, content: boolean, method: string) => void;
  onIdle?: () => void;
}

export function createReadingMutationFenceRegistry(
  onInvalidate?: (scope: PreparationMutationScope, content: boolean, method: string) => void,
  onIdle?: () => void,
): ReadingMutationFenceRegistry {
  return {
    globalState: new PreparationMutationState(),
    sourceStates: new Map(),
    bookStates: new Map(),
    contentIdleWaiters: new Set(),
    closed: false,
    onInvalidate,
    onIdle,
  };
}

function fenceObject(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}

export function fenceBookKey(sourceId: string, bookId: string): string {
  return JSON.stringify([sourceId, bookId]);
}

export function classifyReadingMutationEffects(method: string, params: JsonObject = {}): ReadingMutationEffects {
  const resolved = readerRuleMutationEffects(method, params);
  const effectMethod = resolved.method;
  const effectParams = resolved.params;
  const sourceSupplyReceipt = effectMethod === 'source.supply' &&
    (effectParams['operation'] === 'apply' || effectParams['operation'] === 'applyBatch' || effectParams['operation'] === 'withdraw');
  const changesSources =
    effectMethod === 'source.import' ||
    effectMethod === 'source.update' ||
    effectMethod === 'source.delete' ||
    effectMethod === 'runtime.storage.apply' ||
    effectMethod === 'runtime.storage.restore';
  const changesProjection =
    changesSources ||
    effectMethod === 'manga.sourceSwitch.commit' ||
    effectMethod === 'reader.chinese-conversion.put' ||
    effectMethod === 'replace.persist' ||
    effectMethod === 'replace-rule.put' ||
    effectMethod === 'replace-rule.delete' ||
    effectMethod === 'rule-bundle.import' ||
    effectMethod === 'cache.clear' ||
    (effectMethod === 'chapter.content' &&
      (effectParams['forceRefresh'] === true || effectParams['upgradeCachedContent'] === true));
  const changesAddedBook =
    changesProjection ||
    effectMethod === 'replace.undo' ||
    effectMethod === 'replace-rule.create' ||
    effectMethod === 'replace-rule.update' ||
    effectMethod === 'bookshelf.remove' ||
    effectMethod === 'bookshelf.removeBatch' ||
    (effectMethod.startsWith('source.switch.') && effectMethod !== 'source.switch.pending.list');
  return { method: effectMethod, params: effectParams, changesSources, changesSourceReceipts: sourceSupplyReceipt,
    changesProjection, changesAddedBook };
}

export function affectsSnapshot(method: string, params: JsonObject): boolean {
  const effects = classifyReadingMutationEffects(method, params);
  if (effects.changesAddedBook || effects.changesSourceReceipts) return true;
  return method === 'reading.progress.update' || method.startsWith('import.') ||
    method === 'local_book.import' || method === 'local_book.reimport' || method === 'local_book.remove' ||
    method === 'local_book.delete' || method === 'bookshelf.add';
}

export function affectsMangaImages(method: string, content: boolean): boolean {
  // Detail/TOC install metadata; shelf admission records ownership and its
  // verified first-image receipt without replacing an immutable manifest.
  // Keep remove, rules, switches, refresh, clear and restore destructive.
  return content && method !== 'book.detail' && method !== 'book.toc' && method !== 'bookshelf.add';
}

function sourceScope(sourceId: unknown): PreparationMutationScope[] {
  return typeof sourceId === 'string' && sourceId.trim().length > 0 ? [{ kind: 'source', sourceId }] : [{ kind: 'global' }];
}

function bookScope(params: JsonObject): PreparationMutationScope {
  const sourceId = params['sourceId'];
  const bookId = params['bookId'];
  if (typeof sourceId !== 'string' || sourceId.trim().length === 0) return { kind: 'global' };
  if (typeof bookId !== 'string' || bookId.trim().length === 0) return { kind: 'source', sourceId };
  return { kind: 'book', sourceId, bookId };
}

export function mutationScopes(method: string, params: JsonObject): PreparationMutationScope[] {
  if (method === 'source.supply' && params['operation'] === 'applyBatch') {
    const items = params['items'];
    if (!Array.isArray(items) || items.length === 0) return [{ kind: 'global' }];
    const sourceIds = new Set<string>();
    for (const raw of items) {
      const sourceId = fenceObject(raw)['sourceId'];
      if (typeof sourceId !== 'string' || sourceId.trim().length === 0) return [{ kind: 'global' }];
      sourceIds.add(sourceId);
    }
    return Array.from(sourceIds).map((sourceId: string): PreparationMutationScope => ({ kind: 'source', sourceId }));
  }
  if (method === 'source.update' || method === 'source.supply') return sourceScope(params['sourceId']);
  if (method === 'source.delete') {
    const ids = params['sourceIds'];
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id): boolean => typeof id === 'string' && id.trim().length > 0)) {
      return [{ kind: 'global' }];
    }
    return Array.from(new Set(ids as string[])).map((sourceId: string): PreparationMutationScope => ({ kind: 'source', sourceId }));
  }
  if (method === 'bookshelf.removeBatch') {
    const targets = params['targets'];
    if (!Array.isArray(targets) || targets.length === 0) return [{ kind: 'global' }];
    const scopes: PreparationMutationScope[] = [];
    const keys: Set<string> = new Set();
    for (const target of targets) {
      const scope = bookScope(fenceObject(target));
      if (scope.kind !== 'book') return [{ kind: 'global' }];
      const key = fenceBookKey(scope.sourceId, scope.bookId);
      if (!keys.has(key)) { keys.add(key); scopes.push(scope); }
    }
    return scopes;
  }
  if (method === 'manga.sourceSwitch.commit') {
    const from = bookScope({ sourceId: params['fromSourceId'], bookId: params['fromBookId'] });
    const receipt = fenceObject(params['firstImage']);
    const target = bookScope(fenceObject(receipt['chapter']));
    if (from.kind !== 'book' || target.kind !== 'book') return [{ kind: 'global' }];
    return from.sourceId === target.sourceId && from.bookId === target.bookId ? [from] : [from, target];
  }
  if (method === 'source.switch.commit') {
    const from = bookScope(fenceObject(params['from']));
    const target = bookScope(fenceObject(params['target']));
    if (from.kind !== 'book' || target.kind !== 'book') return [{ kind: 'global' }];
    return from.sourceId === target.sourceId && from.bookId === target.bookId ? [from] : [from, target];
  }
  if (method === 'cache.clear') {
    return params['scope'] === 'book' || params['scope'] === 'chapter' ? [bookScope(params)] : [{ kind: 'global' }];
  }
  if (method === 'book.detail' || method === 'book.toc') {
    const book = fenceObject(params['book']);
    return [bookScope({ sourceId: params['sourceId'], bookId: params['bookId'] ?? book['bookId'] ?? book['bookUrl'] })];
  }
  if (method === 'reading.progress.update' || method === 'bookshelf.add' || method === 'bookshelf.remove' ||
    method === 'chapter.content') {
    return [bookScope(params)];
  }
  if (method.startsWith('import.') || method === 'local_book.import' || method === 'local_book.reimport') {
    return [bookScope({ sourceId: 'local', bookId: params['bookId'] })];
  }
  if (method.startsWith('local_book.')) return [bookScope({ sourceId: 'local', bookId: params['bookId'] })];
  // Rule edits can change their former scope, imports can replace several
  // identities, and rollback carries only an opaque transaction token. No
  // narrower impact set is proven by these request envelopes.
  return [{ kind: 'global' }];
}

export function stateForScope(registry: ReadingMutationFenceRegistry, scope: PreparationMutationScope): PreparationMutationState {
  if (scope.kind === 'global') return registry.globalState;
  const states = scope.kind === 'source' ? registry.sourceStates : registry.bookStates;
  const key = scope.kind === 'source' ? scope.sourceId : fenceBookKey(scope.sourceId, scope.bookId);
  let state = states.get(key);
  if (state === undefined) {
    state = new PreparationMutationState(scope.sourceId, scope.kind === 'book' ? scope.bookId : '');
    states.set(key, state);
  }
  return state;
}

function statesFor(registry: ReadingMutationFenceRegistry, sourceId: string, bookId: string): PreparationMutationState[] {
  return [
    registry.globalState,
    stateForScope(registry, { kind: 'source', sourceId }),
    stateForScope(registry, { kind: 'book', sourceId, bookId }),
  ];
}

export function captureFence(
  registry: ReadingMutationFenceRegistry,
  sourceId: string,
  bookId: string,
  fence: PreparationFence,
): () => boolean {
  const states = statesFor(registry, sourceId, bookId);
  const revision = (state: PreparationMutationState): number => fence === 'mangaImages' ? state.imageContentRevision :
    fence === 'content' ? state.contentRevision : state.revision;
  const idle = (state: PreparationMutationState): boolean => fence === 'mangaImages' ? state.imageContentMutations === 0 :
    state.catalogMutations === 0 && (fence === 'content' ? state.contentMutations : state.mutations) === 0;
  const revisions = states.map(revision);
  const admitted = !registry.closed && states.every(idle);
  return (): boolean => admitted && !registry.closed && states.every((state: PreparationMutationState, index: number): boolean =>
    revision(state) === revisions[index] && idle(state));
}

function contentIdle(registry: ReadingMutationFenceRegistry, sourceId: string, bookId: string): boolean {
  return registry.closed || statesFor(registry, sourceId, bookId).every((state: PreparationMutationState): boolean =>
    state.contentMutations === 0 && state.catalogMutations === 0);
}

export function settleContentIdleWaiters(registry: ReadingMutationFenceRegistry): void {
  for (const settled of registry.contentIdleWaiters) settled();
}

export function waitForContentIdle(registry: ReadingMutationFenceRegistry, sourceId: string, bookId: string): Promise<void> {
  if (contentIdle(registry, sourceId, bookId)) return Promise.resolve();
  return new Promise<void>((resolve): void => {
    const settled = (): void => {
      if (!registry.closed && !contentIdle(registry, sourceId, bookId)) return;
      registry.contentIdleWaiters.delete(settled);
      resolve();
    };
    registry.contentIdleWaiters.add(settled);
    settled();
  });
}

export function discardRetiredStates(
  registry: ReadingMutationFenceRegistry,
  method: string,
  scopes: PreparationMutationScope[],
  content: boolean,
): void {
  const idle = (state: PreparationMutationState): boolean => state.mutations === 0 && state.catalogMutations === 0;
  if (content && scopes.some((scope: PreparationMutationScope): boolean => scope.kind === 'global') && idle(registry.globalState) &&
    Array.from(registry.sourceStates.values()).every(idle) && Array.from(registry.bookStates.values()).every(idle)) {
    registry.sourceStates.clear();
    registry.bookStates.clear();
    return;
  }
  if (method === 'source.delete') {
    for (const scope of scopes) {
      if (scope.kind !== 'source') continue;
      const source = registry.sourceStates.get(scope.sourceId);
      if (source !== undefined && idle(source)) registry.sourceStates.delete(scope.sourceId);
      for (const [key, state] of registry.bookStates) {
        if (state.sourceId === scope.sourceId && idle(state)) registry.bookStates.delete(key);
      }
    }
  } else if (method === 'bookshelf.remove' || method === 'bookshelf.removeBatch' ||
    method === 'local_book.remove' || method === 'local_book.delete') {
    for (const scope of scopes) {
      if (scope.kind !== 'book') continue;
      const key = fenceBookKey(scope.sourceId, scope.bookId);
      const state = registry.bookStates.get(key);
      if (state !== undefined && idle(state)) registry.bookStates.delete(key);
    }
  }
}

export function invalidate(
  registry: ReadingMutationFenceRegistry,
  scope: PreparationMutationScope,
  content: boolean,
  method: string,
  imageContent: boolean,
  notifyContent: boolean = content,
): void {
  registry.onInvalidate?.(scope, notifyContent, method);
  const state = stateForScope(registry, scope);
  state.revision += 1;
  if (content) state.contentRevision += 1;
  if (imageContent) state.imageContentRevision += 1;
}

export function updateMutation(
  registry: ReadingMutationFenceRegistry,
  method: string,
  params: JsonObject,
  starting: boolean,
): void {
  const catalog = method === 'book.toc' || method === 'book.detail';
  const content = method !== 'reading.progress.update';
  const notifyContent = content || params['transactionId'] !== undefined;
  const imageContent = affectsMangaImages(method, content);
  const scopes = mutationScopes(method, params);
  const change = starting ? 1 : -1;
  for (const scope of scopes) {
    const state = stateForScope(registry, scope);
    if (!starting) invalidate(registry, scope, content, method, imageContent, notifyContent);
    if (catalog) state.catalogMutations = Math.max(0, state.catalogMutations + change);
    else state.mutations = Math.max(0, state.mutations + change);
    if (content) state.contentMutations = Math.max(0, state.contentMutations + change);
    if (imageContent) state.imageContentMutations = Math.max(0, state.imageContentMutations + change);
    if (starting) invalidate(registry, scope, content, method, imageContent, notifyContent);
  }
  if (starting) return;
  discardRetiredStates(registry, method, scopes, content);
  settleContentIdleWaiters(registry);
  registry.onIdle?.();
}

export function beginRequest(
  registry: ReadingMutationFenceRegistry,
  method: string,
  params: JsonObject = {},
): boolean {
  const effect = readerRuleMutationEffects(method, params);
  if (effect.method !== 'book.toc' && effect.method !== 'book.detail' &&
    !affectsSnapshot(effect.method, effect.params)) return false;
  updateMutation(registry, effect.method, effect.params, true);
  return true;
}

export function finishRequest(
  registry: ReadingMutationFenceRegistry,
  method: string,
  params: JsonObject = {},
): void {
  const effect = readerRuleMutationEffects(method, params);
  updateMutation(registry, effect.method, effect.params, false);
}

export function closeMutationFenceRegistry(registry: ReadingMutationFenceRegistry): void {
  registry.closed = true;
  settleContentIdleWaiters(registry);
  registry.globalState.revision += 1;
  registry.sourceStates.clear();
  registry.bookStates.clear();
}
