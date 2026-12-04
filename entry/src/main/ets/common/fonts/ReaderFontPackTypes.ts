export interface FontPackEntry {
  readonly id: string;
  readonly family: string;
  readonly fallbackFamily: string;
  readonly fileName: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly url: string;
  readonly licenseFile: string;
  readonly licenseName: string;
  readonly licenseVersion: string;
}

export interface FontPackManifest {
  readonly schema: string;
  readonly packVersion: string;
  readonly packs: readonly FontPackEntry[];
}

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

export function isValidSha256Hex(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

export function isSingleSegmentFileName(value: string): boolean {
  if (value.length === 0 || value.includes('/') || value.includes('\\') || value.includes('..')) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.(ttf|otf)$/.test(value);
}

export function isSingleSegmentIdentifier(value: string): boolean {
  if (value.length === 0 || value.includes('/') || value.includes('\\') || value.includes('..')) {
    return false;
  }
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}
