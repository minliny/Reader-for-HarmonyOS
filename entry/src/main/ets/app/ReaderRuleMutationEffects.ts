import type { JsonObject } from '@reader/core-harmony';
import { RULES_MUTATION_METHODS } from '../features/settings/presentation/SettingsNavigationItems';

export interface ReaderRuleMutationEffectRequest { method: string; params: JsonObject; }

/** Classification only. The SDK must still receive the original typed envelope.
 * Reuse the existing effects for versioned Core mutations.
 * Malformed or future envelopes cannot borrow another command's effects. */
export function readerRuleMutationEffects(method: string, params: JsonObject): ReaderRuleMutationEffectRequest {
  if (method === 'manga.sourceSwitch.commit.v2') return { method: 'manga.sourceSwitch.commit', params };
  if (method === 'runtime.storage.backup.restore' || method === 'library.package.restore.apply') {
    return { method: 'runtime.storage.apply', params };
  }
  if (method !== 'rules.mutation.apply' && method !== 'bookshelf.management.mutation.apply') return { method, params };
  const mutation = params['mutation'];
  if (typeof params['operationId'] !== 'string' || (params['operationId'] as string).trim().length === 0 ||
    typeof params['sequence'] !== 'number' || !Number.isSafeInteger(params['sequence']) || (params['sequence'] as number) < 1 ||
    mutation === null || typeof mutation !== 'object' || Array.isArray(mutation)) return { method, params };
  const command = mutation as JsonObject;
  const originalMethod = command['method'];
  const originalParams = command['params'];
  if (typeof originalMethod !== 'string' || !(method==='rules.mutation.apply' ? RULES_MUTATION_METHODS : ['bookshelf.remove','bookshelf.removeBatch']).includes(originalMethod) ||
    originalParams === null || typeof originalParams !== 'object' || Array.isArray(originalParams)) return { method, params };
  const original = originalParams as JsonObject;
  const sourceIds = original['sourceIds'];
  if (originalMethod === 'source.import.grouped' ||
    (originalMethod === 'rule-sub.update.apply.v1' && Array.isArray(sourceIds) && sourceIds.length > 0)) {
    return { method: original['targetKind'] === 'replaceRule' ? 'replace.persist' : 'source.import', params: original };
  }
  return { method: originalMethod, params: original };
}
