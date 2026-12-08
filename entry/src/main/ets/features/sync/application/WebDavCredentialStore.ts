import asset from '@ohos.security.asset';
import util from '@ohos.util';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';

const MAX_PAYLOAD = 64 * 1024;
const ASSET_SECRET_LIMIT = 1024;
const RAW_BYTES_PER_CHUNK = 400;
const MAX_CHUNKS = Math.ceil(MAX_PAYLOAD / RAW_BYTES_PER_CHUNK) + 2;

export type StoredWebDavConfig = {
  url: string;
  user: string;
  password: string;
  backupPassword: string;
  directory: string;
  allowInsecureTls?: boolean;
  /** Legacy migration input only. New Asset records never contain this field. */
  bookshelfViewMode?: 'cover' | 'list';
};

export interface WebDavAssetEnvelope {
  formatVersion: number;
  config: StoredWebDavConfig;
  saveOperationId?: string;
  savePayloadHash?: string;
}

interface ChunkManifest {
  chunkedPayload?: boolean;
  chunkCount: number;
}

export class WebDavRecordFormatError extends Error {}

export function webDavUtf8(value: string): Uint8Array {
  return new util.TextEncoder('utf-8').encodeInto(value);
}

export class WebDavCredentialStore {
  private readonly scopeAlias: (alias: string) => string;

  constructor(scopeAlias: (alias: string) => string) { this.scopeAlias = scopeAlias; }

  async read(alias: string): Promise<WebDavAssetEnvelope | undefined> {
    const payload = await this.query(alias);
    if (payload === undefined) return undefined;
    const document = this.decode(payload);
    const chunks = this.chunkCount(document);
    if (chunks === 0) return document as WebDavAssetEnvelope;
    let hex = '';
    for (let index = 0; index < chunks; index += 1) {
      const block = await this.query(this.chunkAlias(alias, index));
      if (block === undefined) throw new WebDavRecordFormatError('WebDAV secure configuration has no secret payload');
      hex += this.text(block);
    }
    if (hex.length > MAX_PAYLOAD * 2 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
      throw new WebDavRecordFormatError('WebDAV secure configuration chunk encoding is invalid');
    }
    const bytes = new Uint8Array(hex.length / 2);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    }
    return this.decode(bytes) as WebDavAssetEnvelope;
  }

  async write(alias: string, document: WebDavAssetEnvelope, evidence?: ReaderWriteEvidence, resume: boolean = false): Promise<void> {
    const payload = webDavUtf8(JSON.stringify(document));
    if (payload.length > MAX_PAYLOAD) throw new Error(`WebDAV secure configuration exceeds ${MAX_PAYLOAD} bytes`);
    evidence?.dispatched();
    try {
      if (payload.length <= ASSET_SECRET_LIMIT) {
        await this.add(alias, payload, resume);
      } else {
        let count = 0;
        for (let offset = 0; offset < payload.length; offset += RAW_BYTES_PER_CHUNK) {
          const end = Math.min(payload.length, offset + RAW_BYTES_PER_CHUNK);
          let hex = '';
          for (let index = offset; index < end; index += 1) hex += payload[index].toString(16).padStart(2, '0');
          await this.add(this.chunkAlias(alias, count++), webDavUtf8(hex), resume);
        }
        const manifest: ChunkManifest = { chunkedPayload: true, chunkCount: count };
        await this.add(alias, webDavUtf8(JSON.stringify(manifest)), resume);
      }
      evidence?.confirmed();
    } catch (error) {
      throw new Error(`WebDAV secure configuration cannot be written: ${errorMessageOf(error)}`);
    }
  }

  async remove(alias: string, evidence?: ReaderWriteEvidence): Promise<void> {
    let chunks = 0;
    let sweepOrphans = false;
    try {
      const payload = await this.query(alias);
      if (payload === undefined) {
        sweepOrphans = true;
      } else {
        chunks = this.chunkCount(this.decode(payload));
      }
    } catch (error) {
      // Missing or damaged manifests cannot prove chunk bounds; sweep up to MAX_CHUNKS.
      if (!(error instanceof WebDavRecordFormatError)) throw error;
      sweepOrphans = true;
    }
    evidence?.dispatched();
    try {
      // Keep the manifest until each owned chunk is gone. Retrying can then
      // prove which remaining aliases still belong to the prior configuration.
      if (sweepOrphans) {
        let consecutiveAbsent = 0;
        for (let index = 0; index < MAX_CHUNKS; index += 1) {
          const chunkName = this.chunkAlias(alias, index);
          const present = await this.query(chunkName).catch((): Uint8Array => new Uint8Array(0));
          if (present !== undefined) {
            consecutiveAbsent = 0;
            await this.removeAlias(chunkName);
          } else {
            consecutiveAbsent += 1;
            if (consecutiveAbsent >= 2) break;
          }
        }
      } else {
        for (let index = 0; index < chunks; index += 1) await this.removeAlias(this.chunkAlias(alias, index));
      }
      await this.removeAlias(alias);
      evidence?.confirmed();
    } catch (error) {
      throw new Error(`WebDAV secure configuration cannot be cleared: ${errorMessageOf(error)}`);
    }
  }

  private decode(payload: Uint8Array): object {
    try {
      const value: unknown = JSON.parse(this.text(payload)) as unknown;
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch (_) {
      // Asset contents may be corrupt. Never include the payload in diagnostics.
    }
    throw new WebDavRecordFormatError('WebDAV secure configuration is invalid');
  }

  private text(payload: Uint8Array): string {
    try { return util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(payload); } catch (_) {
      throw new WebDavRecordFormatError('WebDAV secure configuration is invalid');
    }
  }

  private chunkCount(value: object): number {
    const manifest = value as ChunkManifest;
    if (manifest.chunkedPayload !== true) return 0;
    if (!Number.isSafeInteger(manifest.chunkCount) || manifest.chunkCount <= 0 || manifest.chunkCount > MAX_CHUNKS) {
      throw new WebDavRecordFormatError('WebDAV secure configuration has an unsupported format');
    }
    return manifest.chunkCount;
  }

  private chunkAlias(alias: string, index: number): string { return `${alias}.chunk.${index}`; }

  private tags(alias: string): Map<asset.Tag, asset.Value> {
    const tags = new Map<asset.Tag, asset.Value>();
    tags.set(asset.Tag.ALIAS, webDavUtf8(this.scopeAlias(alias)));
    return tags;
  }

  private async query(alias: string): Promise<Uint8Array | undefined> {
    const tags = this.tags(alias);
    tags.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
    let records: asset.AssetMap[];
    try { records = await asset.query(tags); } catch (error) {
      if (this.code(error) === asset.ErrorCode.NOT_FOUND) return undefined;
      throw new Error(`WebDAV secure configuration cannot be read: ${errorMessageOf(error)}`);
    }
    if (records.length === 0) return undefined;
    const payload = records[0].get(asset.Tag.SECRET);
    if (payload instanceof Uint8Array) return payload;
    throw new WebDavRecordFormatError('WebDAV secure configuration has no secret payload');
  }

  private async add(alias: string, payload: Uint8Array, resume: boolean): Promise<void> {
    const tags = this.tags(alias);
    tags.set(asset.Tag.SECRET, payload);
    tags.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_POWERED_ON);
    tags.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.THROW_ERROR);
    try { await asset.add(tags); } catch (error) {
      if (!resume || this.code(error) !== asset.ErrorCode.DUPLICATED) throw error;
      // Resuming the same immutable alias is safe after an interrupted write.
      // A duplicate can qualify only if every secret byte matches.
      const existing = await this.query(alias);
      if (existing === undefined || existing.length !== payload.length) throw error;
      for (let index = 0; index < payload.length; index += 1) {
        if (existing[index] !== payload[index]) throw error;
      }
    }
  }

  private async removeAlias(alias: string): Promise<void> {
    try { await asset.remove(this.tags(alias)); } catch (error) {
      if (this.code(error) !== asset.ErrorCode.NOT_FOUND) throw error;
    }
  }

  private code(error: unknown): number | undefined {
    return (error as { code?: number } | undefined)?.code;
  }
}
