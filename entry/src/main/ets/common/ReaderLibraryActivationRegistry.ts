/** ArkTS-safe library activation epoch fence for cancelling in-flight async work across restores. */
export class ReaderLibraryActivationScope {
  private generationValue: number = 0;
  private restoring: boolean = false;

  generation(): number {
    return this.generationValue;
  }

  isCurrent(capturedGeneration: number = this.generationValue): boolean {
    return !this.restoring && this.generationValue === capturedGeneration;
  }

  current(): () => boolean {
    if (this.restoring) return (): boolean => false;
    const captured = this.generationValue;
    return (): boolean => this.isCurrent(captured);
  }

  holdForRestore(): ((retire: boolean) => void) | undefined {
    if (this.restoring) return undefined;
    this.restoring = true;
    return (retire: boolean): void => { if (retire) this.rotate(); this.restoring = false; };
  }

  rotate(): number {
    this.generationValue += 1;
    return this.generationValue;
  }
}

type CacheReset = () => void;
const cacheResetCallbacks = new Set<CacheReset>();
const scopedResetDisposers = new WeakMap<object, Set<CacheReset>>();
const runtimeCloseResets = new WeakMap<object, Set<CacheReset>>();

export function registerLibraryActivationCacheReset(callback: CacheReset, scope?: object): CacheReset {
  const callbacks = scope === undefined ? cacheResetCallbacks :
    scopedResetDisposers.get(scope) ?? new Set<CacheReset>();
  if (scope !== undefined) scopedResetDisposers.set(scope, callbacks);
  callbacks.add(callback);
  return (): void => { callbacks.delete(callback); };
}

export function clearLibraryActivationCacheResets(scope: object): void {
  scopedResetDisposers.get(scope)?.clear();
  scopedResetDisposers.delete(scope);
}

export function registerRuntimeCloseReset(scope: object, callback: CacheReset): void {
  const callbacks = runtimeCloseResets.get(scope) ?? new Set<CacheReset>();
  runtimeCloseResets.set(scope, callbacks);
  callbacks.add(callback);
}

export function flushRuntimeCloseResets(scope: object, onError?: (error: unknown) => void): void {
  const callbacks = runtimeCloseResets.get(scope);
  if (callbacks === undefined) return;
  runtimeCloseResets.delete(scope);
  flushCacheResets(callbacks, onError);
  callbacks.clear();
}

export function flushRegisteredLibraryCaches(onError?: (error: unknown) => void, scope?: object): void {
  const scoped = scope === undefined ? undefined : scopedResetDisposers.get(scope);
  flushCacheResets(cacheResetCallbacks, onError);
  if (scoped !== undefined) flushCacheResets(scoped, onError);
}

function flushCacheResets(callbacks: Set<CacheReset>, onError?: (error: unknown) => void): void {
  for (const callback of Array.from(callbacks)) {
    if (!callbacks.has(callback)) continue;
    try {
      callback();
    } catch (error) {
      onError?.(error);
    }
  }
}
