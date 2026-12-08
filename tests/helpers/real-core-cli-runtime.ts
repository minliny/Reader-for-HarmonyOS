import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  ReaderCoreRequestError,
  type JsonObject,
  type ReaderCoreErrorEvent,
  type ReaderCoreResultEvent,
} from '../../entry/vendor/core-harmony/sdk/reader_core.ts';

const execFileAsync = promisify(execFile);

export const DEFAULT_READER_CLI_PATH = fileURLToPath(
  new URL('../../../Reader-Core/target/debug/reader-cli', import.meta.url),
);

export interface RealCoreCliRuntimeOptions {
  dataDirectory: string;
  filesDir?: string;
  cliPath?: string;
  capabilities?: Iterable<string>;
  ErrorClass?: new (event: ReaderCoreErrorEvent) => Error;
  beforeDispatch?: (method: string, params: JsonObject) => void | Promise<void>;
  onResult?: (method: string, params: JsonObject, event: ReaderCoreResultEvent) => void | Promise<void>;
}

function parseOutputEvents(stdout: string): Array<Record<string, unknown>> {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

export async function createRealCoreCliRuntime(options: RealCoreCliRuntimeOptions) {
  const cliPath = options.cliPath ?? process.env.READER_CLI_BIN ?? DEFAULT_READER_CLI_PATH;
  if (!existsSync(cliPath)) {
    throw new Error(
      `reader-cli debug binary not found at ${cliPath}; run cargo +1.97.1 build --manifest-path Reader-Core/Cargo.toml --locked --offline -p reader-cli`,
    );
  }
  const ErrorCtor = options.ErrorClass ?? ReaderCoreRequestError;
  let nextRequestId = 1;
  const configJson = JSON.stringify({ dataDirectory: options.dataDirectory });
  const capabilities = new Set<string>(options.capabilities ?? []);

  async function invoke(method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> {
    await options.beforeDispatch?.(method, params);
    const requestId = nextRequestId;
    nextRequestId += 1;
    const commandJson = JSON.stringify({
      protocolVersion: 1,
      requestId,
      method,
      params,
    });
    let stdout = '';
    try {
      const res = await execFileAsync(cliPath, ['--json', commandJson, '--config-json', configJson], {
        maxBuffer: 16 * 1024 * 1024,
      });
      stdout = res.stdout;
    } catch (error) {
      const execErr = error as { stdout?: string; stderr?: string; message?: string };
      stdout = execErr.stdout ?? '';
      const events = stdout.trim().length > 0 ? parseOutputEvents(stdout) : [];
      const errEvent = events.find((item) => item['type'] === 'error') as ReaderCoreErrorEvent | undefined;
      if (errEvent !== undefined) {
        throw new ErrorCtor(errEvent);
      }
      throw new Error(`reader-cli failed (${method}): ${execErr.stderr ?? execErr.message ?? 'unknown error'}`);
    }
    const events = parseOutputEvents(stdout);
    const errEvent = events.find((item) => item['type'] === 'error') as ReaderCoreErrorEvent | undefined;
    if (errEvent !== undefined) {
      throw new ErrorCtor(errEvent);
    }
    const resultEvent = events.find((item) => item['type'] === 'result') as ReaderCoreResultEvent | undefined;
    if (resultEvent === undefined) {
      throw new Error(`reader-cli returned no result event for ${method}: ${stdout}`);
    }
    await options.onResult?.(method, params, resultEvent);
    return resultEvent;
  }

  const info = await invoke('core.info', {});
  const infoCaps = (info.data['capabilities'] as unknown[]) ?? [];
  for (const cap of infoCaps) {
    if (typeof cap === 'string') capabilities.add(cap);
  }

  return {
    getUIAbilityContext: () => ({ filesDir: options.filesDir ?? options.dataDirectory }),
    supportsCoreCapability: (cap: string) => capabilities.has(cap),
    async request(
      method: string,
      params: JsonObject = {},
      opts?: { onDispatch?: () => void },
    ): Promise<ReaderCoreResultEvent> {
      opts?.onDispatch?.();
      return invoke(method, params);
    },
    async readLibraryBackupIdentity(): Promise<{ libraryId: string; writerInstanceId: string } | undefined> {
      const dbPath = join(options.dataDirectory, 'reader-core.sqlite3');
      if (!existsSync(dbPath)) return undefined;
      try {
        const db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          const row = db
            .prepare(
              'SELECT m.library_id AS libraryId, a.restore_nonce AS restoreNonce ' +
              'FROM library_identity_meta m JOIN library_identity_authority a ON a.id = m.id WHERE m.id = 1',
            )
            .get() as { libraryId?: unknown; restoreNonce?: unknown } | undefined;
          if (typeof row?.libraryId !== 'string' || typeof row?.restoreNonce !== 'string') {
            return undefined;
          }
          const writerInstanceId = createHash('sha256')
            .update('reader.webdav.backup.writer.v1\0')
            .update(row.restoreNonce, 'utf8')
            .digest('hex');
          return { libraryId: row.libraryId, writerInstanceId };
        } finally {
          db.close();
        }
      } catch (_) {
        return undefined;
      }
    },
  };
}
