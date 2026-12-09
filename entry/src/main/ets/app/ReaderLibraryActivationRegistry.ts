/** ArkTS-safe library activation epoch fence for cancelling in-flight async work across restores. */
export class ReaderLibraryActivationScope {
  private generationValue: number = 0;

  generation(): number {
    return this.generationValue;
  }

  isCurrent(capturedGeneration: number): boolean {
    return this.generationValue === capturedGeneration;
  }

  current(): () => boolean {
    const captured = this.generationValue;
    return (): boolean => this.generationValue === captured;
  }

  rotate(): number {
    this.generationValue += 1;
    return this.generationValue;
  }
}

const cacheResetCallbacks: Set<() => void> = new Set<() => void>();
const scopedResetDisposers: WeakMap<object, Set<() => void>> = new WeakMap<object, Set<() => void>>();

export function registerLibraryActivationCacheReset(callback: () => void, scope?: object): () => void {
  cacheResetCallbacks.add(callback);
  let scopeSet = scope !== undefined ? scopedResetDisposers.get(scope) : undefined;
  if (scope !== undefined && scopeSet === undefined) {
    scopeSet = new Set<() => void>();
    scopedResetDisposers.set(scope, scopeSet);
  }
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    cacheResetCallbacks.delete(callback);
    scopeSet?.delete(dispose);
  };
  scopeSet?.add(dispose);
  return dispose;
}

export function clearLibraryActivationCacheResets(scope: object): void {
  const scopeSet = scopedResetDisposers.get(scope);
  if (scopeSet === undefined) return;
  scopedResetDisposers.delete(scope);
  for (const dispose of Array.from(scopeSet)) {
    dispose();
  }
}

export function flushRegisteredLibraryCaches(onError?: (error: unknown) => void): void {
  for (const callback of Array.from(cacheResetCallbacks)) {
    try {
      callback();
    } catch (error) {
      onError?.(error);
    }
  }
}
