/** Pending DocumentViewPicker invocations for the installed main window.
 * A settled invocation is not a Native window disappearance acknowledgement.
 * This adapter owns no rendering, navigation, I/O or business operations. */
class ReaderDocumentPickerScope {
  readonly windowId: number;
  readonly pending: Set<ReaderDocumentPickerTicket> = new Set<ReaderDocumentPickerTicket>();
  readonly changed: () => void;
  active: boolean = true;

  constructor(windowId: number, changed: () => void) { this.windowId = windowId; this.changed = changed; }
}

export class ReaderDocumentPickerTicket {
  private readonly scope: ReaderDocumentPickerScope;
  private finished: boolean = false;

  constructor(scope: ReaderDocumentPickerScope) { this.scope = scope; }

  /** Called only from the original invocation's finally block. */
  finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.scope.pending.delete(this);
    if (this.scope.active) this.scope.changed();
  }
}

class ReaderDocumentPickerRuntime {
  readonly scopes: Map<number, ReaderDocumentPickerScope> = new Map<number, ReaderDocumentPickerScope>();
  activeWindowId: number | undefined = undefined;
  epoch: number = 0;
  foreground: boolean = false;
  readonly listeners: Set<() => void> = new Set<() => void>();
  notificationPending: boolean = false;
}

export class ReaderDocumentPickerActivity {
  private static readonly runtime: ReaderDocumentPickerRuntime = new ReaderDocumentPickerRuntime();

  private static activeScope(): ReaderDocumentPickerScope | undefined {
    const id = ReaderDocumentPickerActivity.runtime.activeWindowId;
    if (id === undefined) return undefined;
    return ReaderDocumentPickerActivity.runtime.scopes.get(id);
  }

  static bind(windowId: number): void {
    if (!Number.isSafeInteger(windowId) || windowId < 0) throw new Error('Document picker main-window identity is invalid');
    const existing = ReaderDocumentPickerActivity.runtime.scopes.get(windowId);
    if (existing !== undefined && existing.active) {
      if (ReaderDocumentPickerActivity.runtime.activeWindowId === windowId) return;
      ReaderDocumentPickerActivity.runtime.activeWindowId = windowId;
      ReaderDocumentPickerActivity.runtime.epoch += 1;
      ReaderDocumentPickerActivity.notify();
      return;
    }
    const scope = new ReaderDocumentPickerScope(windowId, (): void => ReaderDocumentPickerActivity.notify());
    ReaderDocumentPickerActivity.runtime.scopes.set(windowId, scope);
    ReaderDocumentPickerActivity.runtime.activeWindowId = windowId;
    ReaderDocumentPickerActivity.runtime.epoch += 1;
    ReaderDocumentPickerActivity.notify();
  }

  /** Actual window destruction only; ordinary Root/detach keeps invocations. */
  static destroy(expectedWindowId?: number): void {
    const targetId = expectedWindowId ?? ReaderDocumentPickerActivity.runtime.activeWindowId;
    if (targetId === undefined) return;
    const scope = ReaderDocumentPickerActivity.runtime.scopes.get(targetId);
    if (scope === undefined) return;
    ReaderDocumentPickerActivity.retireScope(scope);
    if (ReaderDocumentPickerActivity.runtime.activeWindowId === targetId) {
      ReaderDocumentPickerActivity.runtime.activeWindowId = undefined;
      ReaderDocumentPickerActivity.runtime.epoch += 1;
      ReaderDocumentPickerActivity.runtime.foreground = false;
    }
    ReaderDocumentPickerActivity.notify();
  }

  static hasWindow(): boolean { return ReaderDocumentPickerActivity.activeScope()?.active === true; }
  static isPending(): boolean { return (ReaderDocumentPickerActivity.activeScope()?.pending.size ?? 0) > 0; }
  static windowEpoch(): number { return ReaderDocumentPickerActivity.runtime.epoch; }

  static setForeground(foreground: boolean): void {
    if (ReaderDocumentPickerActivity.runtime.foreground === foreground) return;
    ReaderDocumentPickerActivity.runtime.foreground = foreground;
    ReaderDocumentPickerActivity.notify();
  }

  /** Reserve synchronously before constructing/calling the system picker. */
  static begin(expectedEpoch: number = ReaderDocumentPickerActivity.windowEpoch()): ReaderDocumentPickerTicket {
    const scope = ReaderDocumentPickerActivity.activeScope();
    if (scope === undefined || !scope.active) throw new Error('Document picker requires a current main window');
    if (expectedEpoch !== ReaderDocumentPickerActivity.runtime.epoch) throw new Error('Document picker original main window is no longer current');
    if (!ReaderDocumentPickerActivity.runtime.foreground) throw new Error('Document picker requires the foreground main window');
    const ticket = new ReaderDocumentPickerTicket(scope);
    scope.pending.add(ticket);
    ReaderDocumentPickerActivity.notify();
    return ticket;
  }

  static subscribe(listener: () => void): () => void {
    ReaderDocumentPickerActivity.runtime.listeners.add(listener);
    ReaderDocumentPickerActivity.notify();
    return (): void => { ReaderDocumentPickerActivity.runtime.listeners.delete(listener); };
  }

  private static retireScope(scope: ReaderDocumentPickerScope): void {
    ReaderDocumentPickerActivity.runtime.scopes.delete(scope.windowId);
    scope.active = false;
    // Retiring observation never cancels or settles the original invocation.
    scope.pending.clear();
  }

  private static notify(): void {
    if (ReaderDocumentPickerActivity.runtime.notificationPending) return;
    ReaderDocumentPickerActivity.runtime.notificationPending = true;
    void Promise.resolve().then((): void => {
      ReaderDocumentPickerActivity.runtime.notificationPending = false;
      Array.from(ReaderDocumentPickerActivity.runtime.listeners).forEach((listener: () => void): void => {
        if (!ReaderDocumentPickerActivity.runtime.listeners.has(listener)) return;
        try { listener(); } catch (_) { /* A subscriber cannot undo invocation settlement. */ }
      });
    });
  }
}
