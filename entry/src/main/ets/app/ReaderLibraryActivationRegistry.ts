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

export function registerLibraryActivationCacheReset(callback: () => void): () => void {
  cacheResetCallbacks.add(callback);
  return (): void => {
    cacheResetCallbacks.delete(callback);
  };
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
