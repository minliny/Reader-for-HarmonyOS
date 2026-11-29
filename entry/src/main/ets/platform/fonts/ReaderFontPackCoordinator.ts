import type {
  FontPackEntry,
  FontPackManifest,
} from './ReaderFontPackManifest';
import {
  resolveFontPackFallbackFamily,
} from './ReaderFontPackManifest';

export type FontPackInstallStatus =
  | 'not_installed'
  | 'downloading'
  | 'verifying'
  | 'installed'
  | 'failed'
  | 'cancelled';

export interface FontPackInstallState {
  readonly family: string;
  readonly fallbackFamily: string;
  readonly status: FontPackInstallStatus;
  readonly receivedBytes: number;
  readonly totalBytes: number;
  readonly localUri?: string;
  readonly errorMessage?: string;
}

export interface FontPackCancellationSignal {
  isCancelled(): boolean;
  onCancel(listener: () => void): void;
}

export interface FontPackTransportPort {
  download(
    entry: FontPackEntry,
    stagingPath: string,
    signal: FontPackCancellationSignal,
    onProgress: (receivedBytes: number, totalBytes: number) => void,
  ): Promise<void>;
}

export interface FontPackStoragePort {
  stagingPathFor(packVersion: string, entry: FontPackEntry): string;
  finalPathFor(packVersion: string, entry: FontPackEntry): string;
  fileUriFor(finalPath: string): string;
  existsValid(finalPath: string, entry: FontPackEntry): Promise<boolean>;
  verifyStagedFile(stagingPath: string, entry: FontPackEntry): Promise<void>;
  promoteStagedFile(stagingPath: string, finalPath: string): Promise<void>;
  removeIfPresent(path: string): Promise<void>;
}

export interface FontPackRegistrarPort {
  registerVerifiedFont(family: string, uri: string): Promise<void>;
}

class CancellationSignalSource implements FontPackCancellationSignal {
  private cancelled = false;
  private readonly listeners: Array<() => void> = [];

  isCancelled(): boolean {
    return this.cancelled;
  }

  onCancel(listener: () => void): void {
    if (this.cancelled) {
      listener();
      return;
    }
    this.listeners.push(listener);
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    const pending = this.listeners.splice(0, this.listeners.length);
    for (const listener of pending) {
      listener();
    }
  }
}

interface ActiveInstallTask {
  readonly signal: CancellationSignalSource;
  readonly listeners: Array<(state: FontPackInstallState) => void>;
  readonly promise: Promise<FontPackInstallState>;
}

export class FontPackCancelledError extends Error {
  constructor(family: string) {
    super(`Font pack download cancelled for ${family}`);
    this.name = 'FontPackCancelledError';
  }
}

/** Coordinates on-demand download, SHA-256 verification, atomic promotion,
 * registration, cancellation, and fallback resolution for optional fonts. */
export class ReaderFontPackCoordinator {
  private readonly manifest: FontPackManifest;
  private readonly transport: FontPackTransportPort;
  private readonly storage: FontPackStoragePort;
  private readonly registrar: FontPackRegistrarPort;
  private readonly entriesByFamily: Map<string, FontPackEntry> = new Map();
  private readonly states: Map<string, FontPackInstallState> = new Map();
  private readonly activeTasks: Map<string, ActiveInstallTask> = new Map();

  constructor(
    manifest: FontPackManifest,
    transport: FontPackTransportPort,
    storage: FontPackStoragePort,
    registrar: FontPackRegistrarPort,
  ) {
    this.manifest = manifest;
    this.transport = transport;
    this.storage = storage;
    this.registrar = registrar;
    for (const entry of manifest.packs) {
      this.entriesByFamily.set(entry.family, entry);
      this.states.set(entry.family, {
        family: entry.family,
        fallbackFamily: entry.fallbackFamily,
        status: 'not_installed',
        receivedBytes: 0,
        totalBytes: entry.bytes,
      });
    }
  }

  /** Verifies existing local files on startup; never activates unverified faces. */
  async hydrateInstalled(): Promise<readonly FontPackInstallState[]> {
    const results: FontPackInstallState[] = [];
    for (const entry of this.manifest.packs) {
      const finalPath = this.storage.finalPathFor(this.manifest.packVersion, entry);
      if (await this.storage.existsValid(finalPath, entry)) {
        const uri = this.storage.fileUriFor(finalPath);
        try {
          await this.registrar.registerVerifiedFont(entry.family, uri);
          const installedState: FontPackInstallState = {
            family: entry.family,
            fallbackFamily: entry.fallbackFamily,
            status: 'installed',
            receivedBytes: entry.bytes,
            totalBytes: entry.bytes,
            localUri: uri,
          };
          this.states.set(entry.family, installedState);
          results.push(installedState);
          continue;
        } catch (error) {
          const message = error instanceof Error ? error.message : `${error}`;
          const failedState: FontPackInstallState = {
            family: entry.family,
            fallbackFamily: entry.fallbackFamily,
            status: 'failed',
            receivedBytes: 0,
            totalBytes: entry.bytes,
            errorMessage: message,
          };
          this.states.set(entry.family, failedState);
          results.push(failedState);
          continue;
        }
      }
      const pendingState: FontPackInstallState = {
        family: entry.family,
        fallbackFamily: entry.fallbackFamily,
        status: 'not_installed',
        receivedBytes: 0,
        totalBytes: entry.bytes,
      };
      this.states.set(entry.family, pendingState);
      results.push(pendingState);
    }
    return results;
  }

  stateOf(family: string): FontPackInstallState {
    const existing = this.states.get(family);
    if (existing !== undefined) return existing;
    return {
      family,
      fallbackFamily: resolveFontPackFallbackFamily(family),
      status: 'not_installed',
      receivedBytes: 0,
      totalBytes: 0,
    };
  }

  /** Returns the requested family only once verified and registered locally;
   * otherwise returns the explicit fallback face while preserving preference. */
  effectiveFamily(family: string): string {
    const entry = this.entriesByFamily.get(family);
    if (entry === undefined) return resolveFontPackFallbackFamily(family);
    const state = this.states.get(family);
    return state?.status === 'installed' ? family : entry.fallbackFamily;
  }

  cancel(family: string): boolean {
    const active = this.activeTasks.get(family);
    if (active === undefined) return false;
    active.signal.cancel();
    return true;
  }

  async remove(family: string): Promise<void> {
    this.cancel(family);
    const entry = this.entriesByFamily.get(family);
    if (entry === undefined) return;
    const finalPath = this.storage.finalPathFor(this.manifest.packVersion, entry);
    await this.storage.removeIfPresent(finalPath);
    this.states.set(family, {
      family,
      fallbackFamily: entry.fallbackFamily,
      status: 'not_installed',
      receivedBytes: 0,
      totalBytes: entry.bytes,
    });
  }

  ensureInstalled(
    family: string,
    onProgress?: (state: FontPackInstallState) => void,
  ): Promise<FontPackInstallState> {
    const entry = this.entriesByFamily.get(family);
    if (entry === undefined) {
      return Promise.resolve({
        family,
        fallbackFamily: resolveFontPackFallbackFamily(family),
        status: 'failed',
        receivedBytes: 0,
        totalBytes: 0,
        errorMessage: `No on-demand font pack manifest entry for "${family}"`,
      });
    }

    const active = this.activeTasks.get(family);
    if (active !== undefined) {
      if (onProgress !== undefined) active.listeners.push(onProgress);
      return active.promise;
    }

    const signal = new CancellationSignalSource();
    const listeners: Array<(state: FontPackInstallState) => void> = [];
    if (onProgress !== undefined) listeners.push(onProgress);

    const publish = (nextState: FontPackInstallState): FontPackInstallState => {
      this.states.set(family, nextState);
      for (const listener of listeners) {
        listener(nextState);
      }
      return nextState;
    };

    const run = async (): Promise<FontPackInstallState> => {
      const finalPath = this.storage.finalPathFor(this.manifest.packVersion, entry);
      const stagingPath = this.storage.stagingPathFor(this.manifest.packVersion, entry);
      try {
        if (await this.storage.existsValid(finalPath, entry)) {
          const uri = this.storage.fileUriFor(finalPath);
          await this.registrar.registerVerifiedFont(entry.family, uri);
          return publish({
            family,
            fallbackFamily: entry.fallbackFamily,
            status: 'installed',
            receivedBytes: entry.bytes,
            totalBytes: entry.bytes,
            localUri: uri,
          });
        }

        if (signal.isCancelled()) {
          throw new FontPackCancelledError(family);
        }

        publish({
          family,
          fallbackFamily: entry.fallbackFamily,
          status: 'downloading',
          receivedBytes: 0,
          totalBytes: entry.bytes,
        });

        await this.transport.download(entry, stagingPath, signal, (receivedBytes: number, totalBytes: number): void => {
          if (signal.isCancelled()) return;
          const clampedTotal = totalBytes > 0 ? totalBytes : entry.bytes;
          const clampedReceived = receivedBytes < 0 ? 0 : (receivedBytes > clampedTotal ? clampedTotal : receivedBytes);
          publish({
            family,
            fallbackFamily: entry.fallbackFamily,
            status: 'downloading',
            receivedBytes: clampedReceived,
            totalBytes: clampedTotal,
          });
        });

        if (signal.isCancelled()) {
          throw new FontPackCancelledError(family);
        }

        publish({
          family,
          fallbackFamily: entry.fallbackFamily,
          status: 'verifying',
          receivedBytes: entry.bytes,
          totalBytes: entry.bytes,
        });

        await this.storage.verifyStagedFile(stagingPath, entry);

        if (signal.isCancelled()) {
          throw new FontPackCancelledError(family);
        }

        await this.storage.promoteStagedFile(stagingPath, finalPath);
        const uri = this.storage.fileUriFor(finalPath);
        await this.registrar.registerVerifiedFont(entry.family, uri);

        return publish({
          family,
          fallbackFamily: entry.fallbackFamily,
          status: 'installed',
          receivedBytes: entry.bytes,
          totalBytes: entry.bytes,
          localUri: uri,
        });
      } catch (error) {
        await this.cleanupStagingQuietly(stagingPath);
        if (signal.isCancelled() || error instanceof FontPackCancelledError) {
          return publish({
            family,
            fallbackFamily: entry.fallbackFamily,
            status: 'cancelled',
            receivedBytes: 0,
            totalBytes: entry.bytes,
          });
        }
        const message = error instanceof Error ? error.message : `${error}`;
        return publish({
          family,
          fallbackFamily: entry.fallbackFamily,
          status: 'failed',
          receivedBytes: 0,
          totalBytes: entry.bytes,
          errorMessage: message,
        });
      } finally {
        this.activeTasks.delete(family);
      }
    };

    const promise = run();
    this.activeTasks.set(family, { signal, listeners, promise });
    return promise;
  }

  private async cleanupStagingQuietly(stagingPath: string): Promise<void> {
    try {
      await this.storage.removeIfPresent(stagingPath);
    } catch (_) {
      // Preserve the original verification/download failure reason.
    }
  }
}
