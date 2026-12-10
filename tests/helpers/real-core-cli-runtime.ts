import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface, type Interface as ReadlineInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  parseReaderCoreEvent,
  ReaderCoreRequestError,
  type JsonObject,
  type ReaderCoreErrorEvent,
  type ReaderCoreResultEvent,
} from '../../entry/vendor/core-harmony/sdk/reader_core.ts';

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

function unrefHandle(handle: unknown): void {
  if (handle && typeof (handle as { unref?: () => void }).unref === 'function') {
    (handle as { unref: () => void }).unref();
  }
}

function refHandle(handle: unknown): void {
  if (handle && typeof (handle as { ref?: () => void }).ref === 'function') {
    (handle as { ref: () => void }).ref();
  }
}

const UNSUPPORTED_SESSION_OPTION =
  /^(?:error: )?(?:unknown|unrecognized|unexpected|invalid) (?:CLI )?(?:option|argument|flag)(?::\s*|\s+)['"]?--session-ndjson['"]?[.!]?$/i;

class PersistentCliSession {
  readonly child: ChildProcess;
  private readonly rl: ReadlineInterface;
  private readonly stderrChunks: string[] = [];
  private readonly earlyRawLines: string[] = [];
  private readonly earlyEvents: Array<Record<string, unknown>> = [];
  private readonly exitCleanup: () => void;
  private pending:
    | {
        requestId: number;
        resolve: (event: ReaderCoreResultEvent) => void;
        reject: (err: Error) => void;
      }
    | undefined;
  private queue: Promise<void> = Promise.resolve();
  private sessionConfirmed = false;
  private closed = false;
  private exited = false;
  private exitPromise: Promise<void>;
  private exitSummary = '';
  readonly ErrorCtor: new (event: ReaderCoreErrorEvent) => Error;

  constructor(
    cliPath: string,
    configJson: string,
    ErrorCtor: new (event: ReaderCoreErrorEvent) => Error,
  ) {
    this.ErrorCtor = ErrorCtor;
    this.child = spawn(cliPath, ['--session-ndjson', '--config-json', configJson], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout?.setEncoding('utf8');
    this.child.stderr?.setEncoding('utf8');
    this.child.stdin?.on('error', (err) => {
      if (!this.closed && !this.exited) {
        this.failPending(new Error(`reader-cli stdin error: ${err.message}`));
      }
    });
    this.child.stdout?.on('error', (err) => {
      this.failPending(new Error(`reader-cli stdout error: ${err.message}`));
    });
    this.child.stderr?.on('error', () => {
      // Ignore secondary stderr pipe errors during teardown.
    });
    this.child.stderr?.on('data', (chunk: string) => {
      if (this.stderrChunks.length < 32) {
        this.stderrChunks.push(chunk);
      }
    });
    this.rl = createInterface({ input: this.child.stdout!, crlfDelay: Infinity });
    this.rl.on('line', (line) => this.handleLine(line));

    this.exitCleanup = () => {
      if (!this.exited) {
        try {
          this.child.kill('SIGKILL');
        } catch {
          // Ignore kill errors during process shutdown.
        }
      }
    };
    process.once('exit', this.exitCleanup);

    this.exitPromise = new Promise<void>((resolveExit) => {
      this.child.once('error', (err) => {
        this.exited = true;
        this.exitSummary = err.message;
        process.removeListener('exit', this.exitCleanup);
        this.failPending(new Error(`reader-cli session error: ${err.message}`));
        this.rl.close();
        resolveExit();
      });
      this.child.once('close', (code, signal) => {
        this.exited = true;
        const stderrText = this.stderrChunks.join('').trim();
        this.exitSummary = `code=${code ?? 'null'} signal=${signal ?? 'null'} stderr=${stderrText}`;
        process.removeListener('exit', this.exitCleanup);
        if (this.pending) {
          const errEvent = this.earlyEvents.find((item) => item['type'] === 'error') as
            | ReaderCoreErrorEvent
            | undefined;
          if (errEvent !== undefined) {
            this.failPending(new this.ErrorCtor(errEvent));
          } else {
            this.failPending(new Error(`reader-cli session exited unexpectedly (${this.exitSummary})`));
          }
        }
        this.rl.close();
        resolveExit();
      });
    });

    this.setIdleUnref(true);
  }

  startupVersionError(): Error | undefined {
    if (this.sessionConfirmed) return undefined;
    const startupError = this.earlyEvents.find(event => event['type'] === 'error' && event['requestId'] === 0) as
      | ReaderCoreErrorEvent
      | undefined;
    const diagnostics = [
      startupError?.error?.message,
      ...this.earlyRawLines,
      ...this.stderrChunks.join('').trim().split(/\r?\n/),
    ];
    const rejection = diagnostics.find(line => typeof line === 'string' && UNSUPPORTED_SESSION_OPTION.test(line));
    if (rejection === undefined) return undefined;
    return new Error(
      `reader-cli version is incompatible. --session-ndjson is required (${this.exitSummary}).\n${rejection}`,
    );
  }

  private setIdleUnref(idle: boolean): void {
    const fn = idle ? unrefHandle : refHandle;
    fn(this.child);
    fn(this.child.stdin);
    fn(this.child.stdout);
    fn(this.child.stderr);
  }

  private failPending(err: Error): void {
    const current = this.pending;
    if (!current) return;
    this.pending = undefined;
    this.setIdleUnref(true);
    current.reject(err);
  }

  private handleLine(rawLine: string): void {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    if (!this.sessionConfirmed && this.earlyRawLines.length < 64) {
      this.earlyRawLines.push(trimmed);
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch (err) {
      this.failPending(
        new Error(
          `reader-cli session emitted invalid JSON (${err instanceof Error ? err.message : String(err)}): ${trimmed}`,
        ),
      );
      return;
    }
    if (!this.sessionConfirmed && this.earlyEvents.length < 64) {
      this.earlyEvents.push(parsed);
    }
    const current = this.pending;
    if (!current) return;
    const type = parsed['type'];
    const id = parsed['requestId'];
    if (type === 'error' && (id === current.requestId || id === 0)) {
      this.pending = undefined;
      this.setIdleUnref(true);
      current.reject(new this.ErrorCtor(parsed as unknown as ReaderCoreErrorEvent));
      return;
    }
    if (type === 'result' && id === current.requestId) {
      this.sessionConfirmed = true;
      this.earlyRawLines.length = 0;
      this.earlyEvents.length = 0;
      this.pending = undefined;
      this.setIdleUnref(true);
      current.resolve(parsed as unknown as ReaderCoreResultEvent);
    }
  }

  request(method: string, requestId: number, params: JsonObject): Promise<ReaderCoreResultEvent> {
    const run = (): Promise<ReaderCoreResultEvent> => {
      if (this.closed || this.exited || !this.child.stdin || this.child.stdin.destroyed) {
        throw new Error(`reader-cli session is closed (${method}): ${this.exitSummary}`);
      }
      this.setIdleUnref(false);
      const commandJson = JSON.stringify({
        protocolVersion: 1,
        requestId,
        method,
        params,
      });
      return new Promise<ReaderCoreResultEvent>((resolveReq, rejectReq) => {
        this.pending = { requestId, resolve: resolveReq, reject: rejectReq };
        this.child.stdin!.write(`${commandJson}\n`, 'utf8', (writeErr) => {
          if (writeErr) {
            this.failPending(new Error(`reader-cli stdin write failed (${method}): ${writeErr.message}`));
          }
        });
      });
    };
    const next = this.queue.then(run, run);
    this.queue = next.then(() => undefined, () => undefined);
    return next;
  }

  async close(): Promise<void> {
    if (this.closed) {
      this.setIdleUnref(false);
      await this.exitPromise;
      return;
    }
    this.closed = true;
    process.removeListener('exit', this.exitCleanup);
    if (this.exited) {
      this.rl.close();
      await this.exitPromise;
      return;
    }
    this.setIdleUnref(false);
    try {
      this.child.stdin?.end();
    } catch {
      // Ignore already-ended stdin.
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolveTimeout) => {
      timer = setTimeout(() => resolveTimeout('timeout'), 500);
    });
    const winner = await Promise.race([this.exitPromise.then(() => 'exited' as const), timeout]);
    if (timer) clearTimeout(timer);
    if (winner === 'timeout' && !this.exited) {
      try {
        this.child.kill('SIGTERM');
      } catch {
        // Ignore termination race.
      }
      await this.exitPromise;
    }
    this.rl.close();
  }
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
  const maintenanceDirectory = isAbsolute(options.dataDirectory) ? options.dataDirectory : resolve(options.dataDirectory);
  const capabilities = new Set<string>(options.capabilities ?? []);
  let session: PersistentCliSession | undefined = new PersistentCliSession(cliPath, configJson, ErrorCtor);

  async function invoke(method: string, params: JsonObject = {}): Promise<ReaderCoreResultEvent> {
    await options.beforeDispatch?.(method, params);
    if (!session) throw new Error(`reader-cli session is closed (${method})`);
    const requestId = nextRequestId;
    nextRequestId += 1;
    const resultEvent = await session.request(method, requestId, params);
    await options.onResult?.(method, params, resultEvent);
    return resultEvent;
  }

  let info: ReaderCoreResultEvent;
  try {
    info = await invoke('core.info');
  } catch (err) {
    await session.close();
    throw session.startupVersionError() ?? err;
  }
  const infoCaps = (info.data['capabilities'] as unknown[]) ?? [];
  for (const cap of infoCaps) {
    if (typeof cap === 'string') capabilities.add(cap);
  }

  return {
    transportMode: 'session-ndjson' as const,
    get sessionPid() {
      return session?.child.pid;
    },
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
    async close(): Promise<void> {
      if (session) {
        await session.close();
        session = undefined;
      }
    },
    async readLibraryBackupIdentity(): Promise<{ libraryId: string; writerInstanceId: string } | undefined> {
      const { stdout, stderr, status, signal, error } = spawnSync(cliPath, ['--library-backup-identity', maintenanceDirectory], {
        encoding: 'utf8',
        timeout: 30_000,
      });
      if (error) throw new Error(`reader-cli library backup identity process failed: ${error.message}`, { cause: error });
      if (status === 2) {
        let event: ReturnType<typeof parseReaderCoreEvent> | undefined;
        try {
          event = parseReaderCoreEvent(stdout);
        } catch {
          // The exit error below retains the raw diagnostic for an invalid envelope.
        }
        if (event?.type === 'error' && event.requestId === 0) {
          if (event.error.code === 'INVALID_PARAMS' && event.error.details?.['reason'] === 'libraryBackupIdentityUnavailable') {
            return undefined;
          }
          throw new ErrorCtor(event);
        }
      }
      if (status !== 0) {
        throw new Error(`reader-cli library backup identity failed (code=${status} signal=${signal}): ${stdout.trim()} ${stderr.trim()}`);
      }
      const identity = JSON.parse(stdout) as JsonObject | null;
      const libraryId = identity?.['libraryId'];
      const writerInstanceId = identity?.['writerInstanceId'];
      if (identity?.['schemaVersion'] !== 1 || typeof libraryId !== 'string' || typeof writerInstanceId !== 'string') {
        throw new Error('reader-cli returned an invalid library backup identity');
      }
      return { libraryId, writerInstanceId };
    },
  };
}
