import fileIo from '@ohos.file.fs';
import util from '@ohos.util';
import { hilog } from '@kit.PerformanceAnalysisKit';
import type { JsonObject, ReaderCoreHostRequestEvent } from '@reader/core-harmony';
import { ensureReaderHostDirectory, writeReaderAtomicUtf8File } from './ReaderHostJsonDocuments';

type SnapshotEncoding = 'value' | 'valueBase64';

type StoredSnapshot = {
  formatVersion: number;
  revision: number;
  encoding: SnapshotEncoding;
  payload: string;
};

const LOG_DOMAIN = 0x5244;

/**
 * Legacy Core snapshot persistence and one-time SQLite migration marker store.
 * Core owns its live SQLite database; this adapter exists only for one-time
 * migration from older builds and explicit compatibility tooling.
 */
export class ReaderHostSnapshotStore {
  private static readonly SnapshotNamespace = 'reader-core.storage';
  private static readonly SnapshotKey = 'snapshot-v1';
  private static readonly SnapshotFormatVersion = 1;

  private readonly directory: string;
  private writeTail: Promise<void> = Promise.resolve();

  constructor(snapshotDirectory: string) {
    this.directory = snapshotDirectory;
  }

  async needsLegacySnapshotMigration(): Promise<boolean> {
    return await fileIo.access(this.snapshotPath()) && !(await fileIo.access(this.snapshotMigrationMarkerPath()));
  }

  async markLegacySnapshotMigrated(): Promise<void> {
    await ensureReaderHostDirectory(this.directory);
    const marker = new fileIo.AtomicFile(this.snapshotMigrationMarkerPath());
    let finishing = false;
    try {
      const stream = marker.startWrite();
      await new Promise<void>((resolve: () => void, reject: (reason?: Error) => void): void => {
        stream.on('error', (): void => reject(new Error('Reader Core migration marker write failed')));
        stream.end('sqlite-v1', 'utf-8', resolve);
      });
      finishing = true;
      marker.finishWrite();
    } catch (error) {
      if (!finishing) {
        try {
          marker.failWrite();
        } catch (_) {
          // There may be no temporary file when startWrite itself failed.
        }
      }
      throw error;
    }
  }

  async readSnapshot(event: ReaderCoreHostRequestEvent): Promise<JsonObject> {
    this.assertSnapshotAddress(event.params);
    const snapshot = await this.readStoredSnapshot();
    if (snapshot === null) {
      return { found: false };
    }
    if (snapshot.encoding === 'valueBase64') {
      return {
        found: true,
        valueBase64: snapshot.payload,
        revision: `${snapshot.revision}`,
      };
    }
    return {
      found: true,
      value: snapshot.payload,
      revision: `${snapshot.revision}`,
    };
  }

  async writeSnapshot(event: ReaderCoreHostRequestEvent): Promise<JsonObject> {
    this.assertSnapshotAddress(event.params);

    // A Core mutation waits for this host response. Serialize writes so a
    // compare-and-swap revision cannot be lost if two page intents overlap.
    const previousWrite = this.writeTail;
    let releaseWrite: (() => void) | undefined = undefined;
    this.writeTail = new Promise<void>((resolve: () => void): void => {
      releaseWrite = resolve;
    });
    await previousWrite;

    try {
      const existing = await this.readStoredSnapshot();
      const previousRevision = existing === null ? 0 : existing.revision;
      this.assertExpectedRevision(event.params['expectedRevision'], previousRevision);
      const incoming = this.readIncomingPayload(event.params);
      const nextRevision = previousRevision + 1;
      await this.writeStoredSnapshot({
        formatVersion: ReaderHostSnapshotStore.SnapshotFormatVersion,
        revision: nextRevision,
        encoding: incoming.encoding,
        payload: incoming.payload,
      });
      return { stored: true, revision: `${nextRevision}` };
    } finally {
      if (releaseWrite !== undefined) {
        releaseWrite();
      }
    }
  }

  private assertSnapshotAddress(params: JsonObject): void {
    if (params['namespace'] !== ReaderHostSnapshotStore.SnapshotNamespace ||
      params['key'] !== ReaderHostSnapshotStore.SnapshotKey) {
      throw new Error('Reader Host only stores the Core snapshot-v1 address');
    }
  }

  private assertExpectedRevision(value: unknown, revision: number): void {
    if (value === undefined || value === null) {
      return;
    }
    if (typeof value === 'number' && Number.isInteger(value) && value === revision) {
      return;
    }
    if (typeof value === 'string' && value === `${revision}`) {
      return;
    }
    hilog.error(LOG_DOMAIN, 'Reader',
      'Core snapshot revision conflict: expected=%{private}s actual=%{private}s',
      `${value}`, `${revision}`);
    throw new Error('Reader Core snapshot revision conflict');
  }

  private readIncomingPayload(params: JsonObject): { encoding: SnapshotEncoding; payload: string } {
    const value = params['value'];
    const valueBase64 = params['valueBase64'];
    if (typeof value === 'string' && valueBase64 === undefined) {
      return { encoding: 'value', payload: value };
    }
    if (typeof valueBase64 === 'string' && value === undefined) {
      return { encoding: 'valueBase64', payload: valueBase64 };
    }
    throw new Error('persistence.put requires exactly one snapshot payload');
  }

  private snapshotPath(): string {
    return `${this.directory}/snapshot-v1.json`;
  }

  private snapshotMigrationMarkerPath(): string {
    return `${this.directory}/snapshot-v1.migrated-to-sqlite-v1`;
  }

  private async readStoredSnapshot(): Promise<StoredSnapshot | null> {
    const path = this.snapshotPath();
    if (!(await fileIo.access(path))) {
      return null;
    }
    const raw = await fileIo.readText(path, { encoding: 'utf-8' });
    const value = JSON.parse(raw) as JsonObject;
    const formatVersion = value['formatVersion'];
    const revision = value['revision'];
    const encoding = value['encoding'];
    const payload = value['payload'];
    if (formatVersion !== ReaderHostSnapshotStore.SnapshotFormatVersion ||
      typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0 ||
      (encoding !== 'value' && encoding !== 'valueBase64') || typeof payload !== 'string') {
      throw new Error('Reader Core snapshot file is invalid');
    }
    return {
      formatVersion,
      revision,
      encoding,
      payload,
    };
  }

  private async writeStoredSnapshot(snapshot: StoredSnapshot): Promise<void> {
    await ensureReaderHostDirectory(this.directory);
    const payload = JSON.stringify(snapshot);
    const expectedBytes = new util.TextEncoder().encodeInto(payload).length;
    await writeReaderAtomicUtf8File(
      this.snapshotPath(),
      payload,
      expectedBytes,
      'Reader Core snapshot stream write failed',
      'Reader Core snapshot write was incomplete',
    );
  }
}
