import type common from '@ohos.app.ability.common';
import preferences from '@ohos.data.preferences';
import { readerHostPreferencesName } from '../diagnostics/ReaderPublicFixtureScope';

const RESET_PREFERENCES = 'reader_configuration_reset_v1';
const RESET_INTENT_KEY = 'pending';
const RESET_INTENT = 'interface-and-reading-settings-v1';

const storeQueues: Map<string, Promise<void>> = new Map();

interface ContextWithFilesDir {
  filesDir?: string;
}

export interface HostPreferenceOwnerContext {
  getUIAbilityContext(): common.UIAbilityContext;
}

export interface HostResetWriteEvidence {
  readonly dispatchedCount: number;
  dispatched(): void;
  confirmed(): void;
  confirmation(): 'undispatched' | 'unknown' | 'confirmed';
}

export type HostConfigurationResetHandler = (
  owner: HostPreferenceOwnerContext,
  assertCurrent: () => void,
) => Promise<void>;

export type HostConfigurationResetPrepare = () => Promise<void>;

export interface HostConfigurationResetRequestOptions<TOwner extends HostPreferenceOwnerContext = HostPreferenceOwnerContext> {
  isCurrent(owner: TOwner): boolean;
  prepare?: HostConfigurationResetPrepare;
  createEvidence(): HostResetWriteEvidence;
}

export interface HostConfigurationResetRecoverOptions<TOwner extends HostPreferenceOwnerContext = HostPreferenceOwnerContext> {
  isCurrent(owner: TOwner): boolean;
  createEvidence(): HostResetWriteEvidence;
}

export function scopedHostPreferencesName(filesDir: string | undefined, baseName: string): string {
  return typeof filesDir === 'string' && filesDir.length > 0 ?
    readerHostPreferencesName(filesDir, baseName) : baseName;
}

export async function openHostPreferences(context: common.Context, baseName: string): Promise<preferences.Preferences> {
  const filesDir = (context as ContextWithFilesDir).filesDir;
  return preferences.getPreferences(context, scopedHostPreferencesName(filesDir, baseName));
}

export async function reloadHostPreferences(
  context: common.Context,
  baseName: string,
): Promise<preferences.Preferences> {
  const filesDir = (context as ContextWithFilesDir).filesDir;
  const scopedName = scopedHostPreferencesName(filesDir, baseName);
  await preferences.removePreferencesFromCache(context, scopedName);
  return preferences.getPreferences(context, scopedName);
}

/** Serialize read/put/flush per scoped preference store so concurrent Runtime
 * replacements on the same directory cannot interleave uncommitted puts. */
export function enqueueHostPreferencesOperation<T>(
  filesDir: string | undefined,
  baseName: string,
  operation: () => Promise<T>,
): Promise<T> {
  const scopeKey = `${filesDir ?? ''}::${scopedHostPreferencesName(filesDir, baseName)}`;
  const previous = storeQueues.get(scopeKey) ?? Promise.resolve();
  const result = previous.then(operation);
  const nextTail = result.then((): void => {
    if (storeQueues.get(scopeKey) === nextTail) {
      storeQueues.delete(scopeKey);
    }
  }, (): void => {
    if (storeQueues.get(scopeKey) === nextTail) {
      storeQueues.delete(scopeKey);
    }
  });
  storeQueues.set(scopeKey, nextTail);
  return result;
}

interface ResetRuntimeEntry {
  owner: HostPreferenceOwnerContext;
  evidence?: HostResetWriteEvidence;
  operation?: Promise<boolean>;
  request?: Promise<boolean>;
}

/** Crash-safe durable configuration reset coordinator backed by HostPreferencesStore.
 * Records the pending intent before touching any setting and clears it only
 * after every registered reset step confirms. */
export class HostConfigurationReset {
  private static entries: WeakMap<object, ResetRuntimeEntry> = new WeakMap();
  private static unconfirmedIntents: Set<string> = new Set();
  private static handler: HostConfigurationResetHandler | undefined;
  private static configuredPrepare: HostConfigurationResetPrepare | undefined;

  static configure(
    handler: HostConfigurationResetHandler,
    prepare?: HostConfigurationResetPrepare,
  ): void {
    HostConfigurationReset.handler = handler;
    HostConfigurationReset.configuredPrepare = prepare;
  }

  static writeEvidence(owner: HostPreferenceOwnerContext): HostResetWriteEvidence | undefined {
    return HostConfigurationReset.entries.get(owner)?.evidence;
  }

  static request<TOwner extends HostPreferenceOwnerContext>(
    owner: TOwner,
    options: HostConfigurationResetRequestOptions<TOwner>,
  ): Promise<boolean> {
    const entry = HostConfigurationReset.entryFor(owner);
    if (entry.request !== undefined) return entry.request;
    entry.evidence = options.createEvidence();
    const requested = HostConfigurationReset.prepareAndRequest(owner, options);
    entry.request = requested;
    void requested.finally((): void => {
      if (entry.request === requested) entry.request = undefined;
    }).catch((): void => {});
    return requested;
  }

  static recover<TOwner extends HostPreferenceOwnerContext>(
    owner: TOwner,
    options: HostConfigurationResetRecoverOptions<TOwner>,
  ): Promise<boolean> {
    return HostConfigurationReset.runShared(owner, false, options);
  }

  private static entryFor(owner: HostPreferenceOwnerContext): ResetRuntimeEntry {
    let entry = HostConfigurationReset.entries.get(owner);
    if (entry === undefined) {
      entry = { owner };
      HostConfigurationReset.entries.set(owner, entry);
    }
    return entry;
  }

  private static async prepareAndRequest<TOwner extends HostPreferenceOwnerContext>(
    owner: TOwner,
    options: HostConfigurationResetRequestOptions<TOwner>,
  ): Promise<boolean> {
    if (options.prepare !== undefined) {
      await options.prepare();
    } else if (HostConfigurationReset.configuredPrepare !== undefined) {
      await HostConfigurationReset.configuredPrepare();
    }
    if (HostConfigurationReset.entries.get(owner)?.evidence?.confirmation() === 'confirmed') return true;
    return HostConfigurationReset.runShared(owner, true, options);
  }

  private static runShared<TOwner extends HostPreferenceOwnerContext>(
    owner: TOwner,
    requested: boolean,
    options: HostConfigurationResetRecoverOptions<TOwner>,
  ): Promise<boolean> {
    const entry = HostConfigurationReset.entryFor(owner);
    const active = entry.operation;
    if (active !== undefined) {
      if (!requested) return active;
      return active.then((applied: boolean): boolean | Promise<boolean> =>
        applied ? true : HostConfigurationReset.runShared(owner, true, options));
    }
    const filesDir = owner.getUIAbilityContext().filesDir;
    const operation = enqueueHostPreferencesOperation(filesDir, RESET_PREFERENCES, (): Promise<boolean> =>
      HostConfigurationReset.apply(owner, requested, options));
    entry.operation = operation;
    void operation.finally((): void => {
      if (entry.operation === operation) entry.operation = undefined;
    }).catch((): void => {});
    return operation;
  }

  private static assertOwner<TOwner extends HostPreferenceOwnerContext>(
    owner: TOwner,
    options: HostConfigurationResetRecoverOptions<TOwner>,
  ): void {
    if (!options.isCurrent(owner)) throw new Error('CONFIGURATION_OWNER_CHANGED');
  }

  private static async apply<TOwner extends HostPreferenceOwnerContext>(
    owner: TOwner,
    requested: boolean,
    options: HostConfigurationResetRecoverOptions<TOwner>,
  ): Promise<boolean> {
    HostConfigurationReset.assertOwner(owner, options);
    const context = owner.getUIAbilityContext();
    const filesDir = context.filesDir;
    const store = await openHostPreferences(context, RESET_PREFERENCES);
    let pending = await store.get(RESET_INTENT_KEY, '');
    const unconfirmed = HostConfigurationReset.unconfirmedIntents.has(filesDir);
    if (pending !== '' && pending !== RESET_INTENT) {
      if (!requested && !unconfirmed) {
        await store.put(RESET_INTENT_KEY, '');
        await store.flush();
        return false;
      }
      pending = '';
    }
    if (pending === '' && !requested && !unconfirmed) return false;
    const entry = HostConfigurationReset.entryFor(owner);
    const evidence = entry.evidence ?? options.createEvidence();
    entry.evidence = evidence;
    HostConfigurationReset.assertOwner(owner, options);
    if (evidence.dispatchedCount === 0) evidence.dispatched();
    if (pending === '' || unconfirmed) {
      HostConfigurationReset.unconfirmedIntents.add(filesDir);
      await store.put(RESET_INTENT_KEY, RESET_INTENT);
      await store.flush();
      HostConfigurationReset.unconfirmedIntents.delete(filesDir);
    }
    const assertCurrent = (): void => HostConfigurationReset.assertOwner(owner, options);
    assertCurrent();
    const handler = HostConfigurationReset.handler;
    if (handler === undefined) {
      throw new Error('HOST_CONFIGURATION_RESET_UNCONFIGURED');
    }
    await handler(owner, assertCurrent);
    assertCurrent();
    HostConfigurationReset.unconfirmedIntents.add(filesDir);
    await store.delete(RESET_INTENT_KEY);
    await store.flush();
    HostConfigurationReset.unconfirmedIntents.delete(filesDir);
    evidence.confirmed();
    return true;
  }
}
