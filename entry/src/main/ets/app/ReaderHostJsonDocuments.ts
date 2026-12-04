import common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import picker from '@ohos.file.picker';
import fileUri from '@ohos.file.fileuri';
import util from '@ohos.util';
import { errorMessageOf } from '../common/ErrorMessage';
import { ReaderDocumentPickerActivity } from '../platform/ReaderDocumentPickerActivity';
import { HttpExecuteHost } from '../platform/network/HttpExecuteHost';
import type { ReaderPublicSearchHttpFixture } from './diagnostics/ReaderPublicSearchHttpFixture';
import { readerVmJourneyImportDocument } from '../common/diagnostics/ReaderVmJourneyData';

export const READER_JSON_DOCUMENT_LIMIT_BYTES = 16 * 1024 * 1024;
const JSON_DOCUMENT_READ_CHUNK_BYTES = 64 * 1024;

export async function ensureReaderHostDirectory(directory: string): Promise<void> {
  if (await fileIo.access(directory)) {
    return;
  }
  try {
    await fileIo.mkdir(directory, true);
  } catch (error) {
    // Another import continuation can create the same parent between the
    // access check and mkdir. Only accept that concrete, usable outcome.
    if (!(await fileIo.access(directory))) {
      throw error;
    }
  }
}

/** Write an exact UTF-8 payload through HarmonyOS AtomicFile with byte-count verification. */
export async function writeReaderAtomicUtf8File(
  path: string,
  payload: string,
  expectedBytes: number,
  streamErrorMessage: string,
  incompleteErrorMessage: string,
): Promise<void> {
  const file = new fileIo.AtomicFile(path);
  let finishing = false;
  try {
    const stream = file.startWrite();
    await new Promise<void>((resolve: () => void, reject: (reason?: Error) => void): void => {
      let settled = false;
      const rejectOnce = (error: Error): void => {
        if (settled) {
          return;
        }
        settled = true;
        reject(error);
      };
      stream.on('error', (): void => rejectOnce(new Error(streamErrorMessage)));
      try {
        stream.end(payload, 'utf-8', (): void => {
          if (settled) {
            return;
          }
          if (stream.bytesWritten !== expectedBytes) {
            rejectOnce(new Error(incompleteErrorMessage));
            return;
          }
          settled = true;
          resolve();
        });
      } catch (error) {
        rejectOnce(error as Error);
      }
    });
    finishing = true;
    file.finishWrite();
  } catch (error) {
    if (!finishing) {
      try {
        file.failWrite();
      } catch (_) {
        // There may be no temporary file when startWrite itself failed.
      }
    }
    throw error;
  }
}

export type BookSourceJsonSelection = {
  fileName: string;
  text: string;
};

/** Shared local/online transport envelope for portable JSON imports. */
export type JsonImportDocument = BookSourceJsonSelection;

export function requireSelectedDocumentFileName(uri: string): string {
  const fileName = new fileUri.FileUri(uri).name;
  if (fileName.length === 0) {
    throw new Error('Selected document has no file name');
  }
  return fileName;
}

export async function readBoundedUtf8Document(uri: string, limitBytes: number): Promise<string> {
  const stat = await fileIo.stat(uri);
  if (!Number.isSafeInteger(stat.size) || stat.size <= 0) {
    throw new Error('Selected book-source document has invalid file size');
  }
  if (stat.size > limitBytes) {
    throw new Error(`Selected book-source document exceeds ${limitBytes} byte limit`);
  }

  const bytes = new Uint8Array(stat.size);
  const chunkBuffer = new ArrayBuffer(
    Math.min(JSON_DOCUMENT_READ_CHUNK_BYTES, stat.size),
  );
  const file = await fileIo.open(uri, fileIo.OpenMode.READ_ONLY);
  let read = false;
  try {
    let totalBytes = 0;
    while (totalBytes < stat.size) {
      const bytesRead = await fileIo.read(file.fd, chunkBuffer, {
        length: Math.min(chunkBuffer.byteLength, stat.size - totalBytes),
      });
      if (bytesRead === 0) {
        break;
      }
      bytes.set(new Uint8Array(chunkBuffer, 0, bytesRead), totalBytes);
      totalBytes += bytesRead;
    }
    if (totalBytes !== stat.size) {
      throw new Error('Selected book-source document changed while being read');
    }
    // Do not silently truncate a document that grew after the bounded stat.
    if (await fileIo.read(file.fd, new ArrayBuffer(1)) !== 0) {
      throw new Error('Selected book-source document changed while being read');
    }
    read = true;
  } finally {
    try { await fileIo.close(file); }
    catch (error) { if (read) throw error; }
  }

  try {
    return util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes);
  } catch (error) {
    const message = errorMessageOf(error);
    throw new Error(`Selected book-source document is not valid UTF-8: ${message}`);
  }
}

/**
 * Host document picker and HTTP(S) transport for portable JSON imports/exports.
 * Schema validation and persistence remain owned by feature gateways and Core.
 */
export class ReaderHostJsonDocuments {
  private readonly context: common.UIAbilityContext;
  private readonly fixtureDirectory: string | undefined;
  private readonly publicSearchHttpFixture: ReaderPublicSearchHttpFixture | undefined;
  private readonly publicSearchHttpIsCurrent: (() => boolean) | undefined;

  constructor(
    context: common.UIAbilityContext,
    fixtureDirectory: string | undefined,
    publicSearchHttpFixture: ReaderPublicSearchHttpFixture | undefined,
    publicSearchHttpIsCurrent: (() => boolean) | undefined,
  ) {
    this.context = context;
    this.fixtureDirectory = fixtureDirectory;
    this.publicSearchHttpFixture = publicSearchHttpFixture;
    this.publicSearchHttpIsCurrent = publicSearchHttpIsCurrent;
  }

  async selectBookSourceJson(): Promise<BookSourceJsonSelection | undefined> {
    return this.selectBoundedJsonDocument('书源 JSON', '.json,.txt');
  }

  async selectRuleBundleJson(): Promise<BookSourceJsonSelection | undefined> {
    return this.selectBoundedJsonDocument('Reader 规则包 JSON');
  }

  async selectRssSourceJson(): Promise<BookSourceJsonSelection | undefined> {
    return this.selectBoundedJsonDocument('RSS 源 JSON');
  }

  async loadOnlineJsonDocument(onlineUrl: string): Promise<JsonImportDocument> {
    if (this.fixtureDirectory !== undefined && this.publicSearchHttpFixture === 'vm-journeys') {
      const text = this.publicSearchHttpIsCurrent?.() === true ? readerVmJourneyImportDocument(onlineUrl.trim()) : undefined;
      if (text === undefined) throw new Error('PUBLIC_FIXTURE_NETWORK_DISABLED');
      return { text, fileName: 'v9-source.json' };
    }
    const response = await HttpExecuteHost.instance.executeBounded({
      url: onlineUrl.trim(),
      method: 'GET',
      headers: {
        Accept: 'application/json, text/json, text/plain;q=0.9, */*;q=0.1',
      },
      followRedirects: true,
      maxRedirects: 10,
      retry: { maxAttempts: 2, backoffMillis: 250 },
    }, READER_JSON_DOCUMENT_LIMIT_BYTES);
    const status = response['status'];
    if (typeof status !== 'number' || !Number.isSafeInteger(status) || status < 200 || status >= 300) {
      throw new Error(`在线 JSON 请求失败：HTTP ${typeof status === 'number' ? status : '未知'}`);
    }
    const body = response['body'];
    const bodyBase64 = response['bodyBase64'];
    if ((typeof body !== 'string' || body.length === 0) &&
      (typeof bodyBase64 !== 'string' || bodyBase64.length === 0)) {
      throw new Error('在线 JSON 响应为空');
    }
    let text = typeof body === 'string' ? body : '';
    let bytes: Uint8Array = new util.TextEncoder('utf-8').encodeInto(text);
    if (text.length === 0 && typeof bodyBase64 === 'string') {
      try {
        bytes = new util.Base64Helper().decodeSync(bodyBase64, util.Type.MIME);
        text = util.TextDecoder.create('utf-8', { fatal: true }).decodeToString(bytes);
      } catch (error) {
        const message = errorMessageOf(error);
        throw new Error(`在线 JSON 响应无法解码：${message}`);
      }
    }
    if (bytes.byteLength === 0 || bytes.byteLength > READER_JSON_DOCUMENT_LIMIT_BYTES) {
      throw new Error(`在线 JSON 响应超过 ${READER_JSON_DOCUMENT_LIMIT_BYTES} 字节限制`);
    }
    if (text.trimStart().startsWith('<')) {
      throw new Error('在线地址返回网页而非 JSON');
    }
    return { fileName: 'online.json', text };
  }

  async saveBookSourceJson(text: string, suggestedFileName: string): Promise<string | undefined> {
    return this.saveBoundedJsonDocument(text, suggestedFileName, '书源 JSON', 'Book-source');
  }

  async saveRuleBundleJson(text: string, suggestedFileName: string): Promise<string | undefined> {
    return this.saveBoundedJsonDocument(text, suggestedFileName, 'Reader 规则包 JSON', 'Rule-bundle');
  }

  async saveRssSourceJson(text: string, suggestedFileName: string): Promise<string | undefined> {
    return this.saveBoundedJsonDocument(text, suggestedFileName, 'RSS 源 JSON', 'RSS-source');
  }

  private async selectBoundedJsonDocument(label: string, suffixes: string = '.json'): Promise<BookSourceJsonSelection | undefined> {
    const options = new picker.DocumentSelectOptions();
    options.fileSuffixFilters = [`${label}|${suffixes}`];
    options.maxSelectNumber = 1;

    const pickerActivity = ReaderDocumentPickerActivity.begin();
    let uris: string[];
    try { uris = await new picker.DocumentViewPicker(this.context).select(options); }
    finally { pickerActivity.finish(); }
    if (uris.length === 0) {
      return undefined;
    }
    const uri = uris[0];
    const fileName = requireSelectedDocumentFileName(uri);
    return {
      fileName,
      text: await readBoundedUtf8Document(
        uri,
        READER_JSON_DOCUMENT_LIMIT_BYTES,
      ),
    };
  }

  private async saveBoundedJsonDocument(
    text: string,
    suggestedFileName: string,
    label: string,
    subject: string,
  ): Promise<string | undefined> {
    const bytes = new util.TextEncoder('utf-8').encodeInto(text);
    if (bytes.byteLength === 0 || bytes.byteLength > READER_JSON_DOCUMENT_LIMIT_BYTES) {
      throw new Error(
        `${subject} export must contain 1-${READER_JSON_DOCUMENT_LIMIT_BYTES} UTF-8 bytes`,
      );
    }
    const safeFileName = this.requireExportFileName(suggestedFileName);
    const options = new picker.DocumentSaveOptions();
    options.newFileNames = [safeFileName];
    options.fileSuffixChoices = [`${label}|.json`];
    const pickerActivity = ReaderDocumentPickerActivity.begin();
    let uris: string[];
    try { uris = await new picker.DocumentViewPicker(this.context).save(options); }
    finally { pickerActivity.finish(); }
    if (uris.length === 0) {
      return undefined;
    }
    const uri = uris[0];
    const file = await fileIo.open(
      uri,
      fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC,
    );
    let written = false;
    try {
      let writtenBytes = 0;
      while (writtenBytes < bytes.byteLength) {
        const chunk = bytes.slice(writtenBytes);
        const writtenCount = await fileIo.write(file.fd, chunk.buffer);
        if (!Number.isSafeInteger(writtenCount) || writtenCount <= 0 || writtenCount > chunk.byteLength) {
          throw new Error(`${subject} export destination stopped accepting bytes`);
        }
        writtenBytes += writtenCount;
      }
      await fileIo.fsync(file.fd);
      written = true;
    } finally {
      try { await fileIo.close(file); }
      catch (error) { if (written) throw error; }
    }
    return requireSelectedDocumentFileName(uri);
  }

  private requireExportFileName(value: string): string {
    const trimmed = value.trim();
    if (!/^[^\\/:*?"<>|]{1,120}\.json$/i.test(trimmed)) {
      throw new Error('Book-source export file name is invalid');
    }
    return trimmed;
  }
}
