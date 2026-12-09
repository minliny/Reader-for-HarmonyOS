import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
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

const CLI_EXECUTABLE = process.platform === 'win32' ? 'reader-cli.exe' : 'reader-cli';
export const DEFAULT_READER_CLI_PATH = fileURLToPath(
  new URL(`../../../Reader-Core/target/debug/${CLI_EXECUTABLE}`, import.meta.url),
);
const DEFAULT_CORE_ROOT = fileURLToPath(new URL('../../../Reader-Core', import.meta.url));
let verifiedCliFreshnessForPath: string | undefined;

function newestSourceMtimeMs(dirPath: string, extRe: RegExp, { skipInlineTestRs = false } = {}): number {
  if (!existsSync(dirPath)) return 0;
  let maxMs = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'target' || entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'tests' || entry.name === 'benches' || entry.name === 'examples' || entry.name === 'reader-ffi') continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if ((entry.isFile() || entry.isSymbolicLink()) && extRe.test(entry.name)) {
        if (skipInlineTestRs && /(?:_tests?\.rs|^unit_tests\.rs)$/.test(entry.name)) continue;
        if (!existsSync(full)) continue; // Ignore dangling symlinks cleanly.
        const mtime = statSync(full).mtimeMs;
        if (mtime > maxMs) maxMs = mtime;
      }
    }
  }
  return maxMs;
}

function readPinnedRustToolchainChannel(): string {
  const toolchainPath = join(DEFAULT_CORE_ROOT, 'rust-toolchain.toml');
  if (!existsSync(toolchainPath)) return '1.97.1';
  const match = /^\s*channel\s*=\s*"([^"]+)"/m.exec(readFileSync(toolchainPath, 'utf8'));
  return match ? match[1] : '1.97.1';
}

function isPathInsideDir(parentDir: string, childPath: string): boolean {
  const rel = relative(parentDir, childPath);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

export function assertReaderCliFresh(cliPath: string): void {
  if (process.env['READER_CLI_SKIP_FRESHNESS'] === '1') return;
  let resolvedCli: string;
  try {
    resolvedCli = realpathSync(resolve(cliPath));
  } catch (error) {
    throw new Error(
      `Failed to resolve reader-cli at ${cliPath}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const coreRootResolved = existsSync(DEFAULT_CORE_ROOT) ? realpathSync(DEFAULT_CORE_ROOT) : DEFAULT_CORE_ROOT;
  const targetDir = join(coreRootResolved, 'target');
  const insideCoreTarget = isPathInsideDir(targetDir, resolvedCli);
  if (!insideCoreTarget || verifiedCliFreshnessForPath === resolvedCli) return;
  const cratesDir = join(DEFAULT_CORE_ROOT, 'crates');
  if (!existsSync(cratesDir)) return;
  const cliMtimeMs = statSync(resolvedCli).mtimeMs;
  const rootFiles = ['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml', 'storage/storage-contract.v1.json'];
  const rootMtime = Math.max(
    0,
    ...rootFiles.map(rel => {
      const full = join(DEFAULT_CORE_ROOT, rel);
      return existsSync(full) ? statSync(full).mtimeMs : 0;
    }),
  );
  const latestSourceMs = Math.max(
    rootMtime,
    newestSourceMtimeMs(cratesDir, /\.(?:rs|sql|toml|json|js|c|h)$/, { skipInlineTestRs: true }),
    newestSourceMtimeMs(join(DEFAULT_CORE_ROOT, 'tools/reader-cli'), /\.(?:rs|toml|json|js|c|h)$/, { skipInlineTestRs: true }),
    newestSourceMtimeMs(join(DEFAULT_CORE_ROOT, 'protocol/fixtures/conformance'), /\.json$/),
    newestSourceMtimeMs(join(DEFAULT_CORE_ROOT, 'third_party'), /\.(?:rs|toml|js|c|h)$/),
  );
  if (latestSourceMs > cliMtimeMs + 1) {
    const channel = readPinnedRustToolchainChannel();
    throw new Error(
      `reader-cli at ${cliPath} is older than Reader-Core sources (${new Date(cliMtimeMs).toISOString()} < ${new Date(latestSourceMs).toISOString()}); rebuild with: cargo +${channel} build --manifest-path Reader-Core/Cargo.toml --locked --offline -p reader-cli`,
    );
  }
  verifiedCliFreshnessForPath = resolvedCli;
}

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
  const cliPath = options.cliPath ?? process.env['READER_CORE_CLI'] ?? process.env['READER_CLI_BIN'] ?? DEFAULT_READER_CLI_PATH;
  if (!existsSync(cliPath)) {
    throw new Error(
      `reader-cli binary not found at ${cliPath}; run cargo +${readPinnedRustToolchainChannel()} build --manifest-path Reader-Core/Cargo.toml --locked --offline -p reader-cli`,
    );
  }
  assertReaderCliFresh(cliPath);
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
