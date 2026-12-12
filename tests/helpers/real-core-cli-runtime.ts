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
  type RequestOptions,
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
  freshStorageFormat?: 'library47' | 'library48' | 'library49' | 'library50';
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
// The CLI's 30-second response budget starts after opening the runtime.
const STARTUP_TIMEOUT_MS = 60_000;
const CLOSE_GRACE_MS = 500;

interface PendingCliRequest {
  requestId: number;
  method: string;
  resolve: (event: ReaderCoreResultEvent) => void;
  reject: (err: Error) => void;
  onUpdate?: RequestOptions['onUpdate'];
  startupTimer?: ReturnType<typeof setTimeout>;
}

class PersistentCliSession {
  readonly child: ChildProcess;
  private readonly rl: ReadlineInterface;
  private readonly stderrChunks: string[] = [];
  private readonly earlyRawLines: string[] = [];
  private readonly exitCleanup: () => void;
  private readonly startupRequestId: number;
  private pending?: PendingCliRequest;
  private terminalError?: Error;
  private legacyOptionRejection?: string;
  private stdinFailure?: Error;
  private exitError?: Error;
  private queue: Promise<void> = Promise.resolve();
  private sessionConfirmed = false;
  private exited = false;
  private terminationRequested = false;
  private closePromise?: Promise<void>;
  private readonly exitPromise: Promise<void>;
  private exitSummary = '';
  readonly ErrorCtor: new (event: ReaderCoreErrorEvent) => Error;

  constructor(
    cliPath: string,
    configJson: string,
    ErrorCtor: new (event: ReaderCoreErrorEvent) => Error,
    startupRequestId: number,
  ) {
    this.ErrorCtor = ErrorCtor;
    this.startupRequestId = startupRequestId;
    this.child = spawn(cliPath, ['--session-ndjson', '--config-json', configJson], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child.stdout?.setEncoding('utf8');
    this.child.stderr?.setEncoding('utf8');
    this.child.stdin?.on('error', (err) => {
      this.handleStdinError(err);
    });
    this.child.stdout?.on('error', (err) => {
      if (!this.stdinFailure) this.failPending(new Error(`reader-cli stdout error: ${err.message}`, { cause: err }));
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
    // Readline also forwards the stdout error handled directly above.
    this.rl.on('error', () => {});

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
      this.child.on('error', (err) => {
        if (this.child.pid === undefined) {
          this.exitError = new Error(`reader-cli session error: ${err.message}`, { cause: err });
        }
      });
      this.child.once('close', (code, signal) => {
        this.exited = true;
        const stderrText = this.stderrChunks.join('').trim();
        this.exitSummary = `code=${code ?? 'null'} signal=${signal ?? 'null'} stderr=${stderrText}`;
        if ((code !== null && code !== 0) || (signal && !this.terminationRequested)) {
          this.exitError ??= new Error(`reader-cli session exited unexpectedly (${this.exitSummary})`);
        }
        process.removeListener('exit', this.exitCleanup);
        this.rl.close();
        this.failOnClose(`reader-cli session exited unexpectedly (${this.exitSummary})`);
        resolveExit();
      });
    });

    this.setIdleUnref(true);
  }

  private startupVersionError(): Error | undefined {
    if (this.sessionConfirmed) return undefined;
    const diagnostics = [
      this.legacyOptionRejection,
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

  private takePending(): PendingCliRequest | undefined {
    const current = this.pending;
    if (!current) return;
    this.pending = undefined;
    clearTimeout(current.startupTimer);
    this.setIdleUnref(true);
    return current;
  }

  private failPending(err: Error): void {
    this.takePending()?.reject(err);
  }

  private failOnClose(message: string): void {
    if (!this.pending) return;
    this.failPending(this.terminalError ?? this.exitError ?? this.stdinFailure ?? new Error(message));
  }

  private handleStdinError(err: NodeJS.ErrnoException, request = this.pending): void {
    if (!request || request !== this.pending || this.stdinFailure) return;
    const error = new Error(`reader-cli stdin write failed (${request.method}): ${err.message}`, { cause: err });
    if (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED') {
      this.drainAfterStdinFailure(error, request);
    } else {
      this.failPending(error);
    }
  }

  private drainAfterStdinFailure(error: Error, request: PendingCliRequest): void {
    this.stdinFailure = error;
    clearTimeout(request.startupTimer);
    void this.close();
  }

  private handleLine(rawLine: string): void {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    if (!this.sessionConfirmed && this.earlyRawLines.length < 64) {
      this.earlyRawLines.push(trimmed);
    }
    let event: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(trimmed);
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('invalid event envelope');
      }
      event = value as Record<string, unknown>;
    } catch (err) {
      if (!this.stdinFailure) {
        const message = err instanceof Error ? err.message : String(err);
        this.failPending(new Error(`reader-cli session emitted invalid JSON (${message}): ${trimmed}`, { cause: err }));
      }
      return;
    }
    const current = this.pending;
    const expectedErrorId = this.sessionConfirmed ? current?.requestId : this.startupRequestId;
    if (!this.stdinFailure && current?.onUpdate && event.type === 'update' && event.requestId === current.requestId) {
      try {
        const update = parseReaderCoreEvent(trimmed);
        if (update.type === 'update') current.onUpdate(update);
      } catch (error) {
        this.failPending(error instanceof Error ? error : new Error(String(error)));
      }
      return;
    }
    if (event.type === 'error' && (event.requestId === 0 || (expectedErrorId !== undefined && event.requestId === expectedErrorId))) {
      if (!current && this.sessionConfirmed) return;
      if (!this.sessionConfirmed && event.requestId === 0) {
        // A CLI predating session support may use an older error envelope.
        const message = (event.error as { message?: unknown } | undefined)?.message;
        if (typeof message === 'string' && UNSUPPORTED_SESSION_OPTION.test(message)) {
          this.legacyOptionRejection = message;
        }
      }
      let coreEvent: ReaderCoreErrorEvent;
      try {
        coreEvent = parseReaderCoreEvent(trimmed) as ReaderCoreErrorEvent;
      } catch (err) {
        if (!this.stdinFailure) this.failPending(new Error(`reader-cli session emitted invalid error: ${trimmed}`, { cause: err }));
        return;
      }
      const error = new this.ErrorCtor(coreEvent);
      if (!this.sessionConfirmed || this.stdinFailure) this.terminalError ??= error;
      if (!this.stdinFailure) this.failPending(error);
      return;
    }
    if (!this.stdinFailure && current && event.type === 'result' && event.requestId === current.requestId) {
      this.sessionConfirmed = true;
      this.earlyRawLines.length = 0;
      this.terminalError = undefined;
      this.takePending()?.resolve(event as unknown as ReaderCoreResultEvent);
    }
  }

  request(method: string, requestId: number, params: JsonObject, onUpdate?: RequestOptions['onUpdate']): Promise<ReaderCoreResultEvent> {
    const run = async (): Promise<ReaderCoreResultEvent> => {
      try {
        return await this.send(method, requestId, params, onUpdate);
      } catch (err) {
        if (this.sessionConfirmed) throw err;
        await this.close();
        throw this.startupVersionError() ?? this.terminalError ?? this.exitError ?? err;
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.then(() => undefined, () => undefined);
    return next;
  }

  private send(method: string, requestId: number, params: JsonObject, onUpdate?: RequestOptions['onUpdate']): Promise<ReaderCoreResultEvent> {
    const stdin = this.child.stdin;
    if (this.closePromise || this.exited || !stdin) {
      throw this.exitError ?? new Error(`reader-cli session is closed (${method}): ${this.exitSummary}`);
    }
    if (this.terminalError) throw this.terminalError;
    const command = JSON.stringify({ protocolVersion: 1, requestId, method, params });
    this.setIdleUnref(false);
    return new Promise<ReaderCoreResultEvent>((resolveReq, rejectReq) => {
      const request: PendingCliRequest = { requestId, method, resolve: resolveReq, reject: rejectReq, onUpdate };
      this.pending = request;
      if (!this.sessionConfirmed) {
        request.startupTimer = setTimeout(() => {
          this.failPending(new Error(`reader-cli session startup timed out (${method})`));
        }, STARTUP_TIMEOUT_MS);
      }
      if (stdin.destroyed) {
        this.drainAfterStdinFailure(stdin.errored ?? new Error(`reader-cli stdin is closed (${method})`), request);
        return;
      }
      stdin.write(`${command}\n`, 'utf8', (err) => {
        if (err) this.handleStdinError(err, request);
      });
    });
  }

  close(): Promise<void> {
    this.closePromise ??= this.closeProcess();
    return this.closePromise;
  }

  private async waitForClose(): Promise<boolean> {
    if (this.exited) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<false>((resolveTimeout) => {
      timer = setTimeout(() => resolveTimeout(false), CLOSE_GRACE_MS);
    });
    try {
      return await Promise.race([this.exitPromise.then(() => true), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async closeProcess(): Promise<void> {
    if (this.exited) return;
    this.setIdleUnref(false);
    this.child.stdin?.end();
    // Drain stdout and stderr through the real close event. A CLI that ignores
    // EOF or termination still has a bounded shutdown.
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      if (await this.waitForClose()) return;
      this.terminationRequested = this.child.kill(signal) || this.terminationRequested;
    }
    if (await this.waitForClose()) return;
    process.removeListener('exit', this.exitCleanup);
    this.rl.close();
    this.child.stdin?.destroy();
    this.child.stdout?.destroy();
    this.child.stderr?.destroy();
    this.setIdleUnref(true);
    this.failOnClose('reader-cli session shutdown timed out');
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
  const configJson = JSON.stringify({
    dataDirectory: options.dataDirectory,
    freshStorageFormat: options.freshStorageFormat,
  });
  const maintenanceDirectory = isAbsolute(options.dataDirectory) ? options.dataDirectory : resolve(options.dataDirectory);
  const capabilities = new Set<string>(options.capabilities ?? []);
  let session: PersistentCliSession | undefined = new PersistentCliSession(cliPath, configJson, ErrorCtor, nextRequestId);

  async function invoke(method: string, params: JsonObject = {}, onUpdate?: RequestOptions['onUpdate']): Promise<ReaderCoreResultEvent> {
    await options.beforeDispatch?.(method, params);
    if (!session) throw new Error(`reader-cli session is closed (${method})`);
    const requestId = nextRequestId;
    nextRequestId += 1;
    const resultEvent = await session.request(method, requestId, params, onUpdate);
    await options.onResult?.(method, params, resultEvent);
    return resultEvent;
  }

  let info: ReaderCoreResultEvent;
  try {
    info = await invoke('core.info');
  } catch (err) {
    await session.close();
    throw err;
  }
  const infoCaps = (info.data['capabilities'] as unknown[]) ?? [];
  for (const cap of infoCaps) {
    if (typeof cap === 'string') capabilities.add(cap);
  }

  return {
    transportMode: 'session-ndjson' as const,
    cliPath,
    get sessionPid() {
      return session?.child.pid;
    },
    getUIAbilityContext: () => ({ filesDir: options.filesDir ?? options.dataDirectory }),
    supportsCoreCapability: (cap: string) => capabilities.has(cap),
    async request(
      method: string,
      params: JsonObject = {},
      opts?: Pick<RequestOptions, 'onUpdate'> & { onDispatch?: () => void },
    ): Promise<ReaderCoreResultEvent> {
      opts?.onDispatch?.();
      return invoke(method, params, opts?.onUpdate);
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
