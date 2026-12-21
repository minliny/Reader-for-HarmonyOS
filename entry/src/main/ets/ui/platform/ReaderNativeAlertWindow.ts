/** Physical native Alert attachments for the installed main window only.
 * This adapter owns no rendering, routes, dialog decisions or business work. */
class ReaderNativeAlertScope {
  readonly windowId: number;
  readonly attachments: Set<ReaderNativeAlertAttachment> = new Set<ReaderNativeAlertAttachment>();
  readonly changed: () => void;
  active: boolean = true;

  constructor(windowId: number, changed: () => void) { this.windowId = windowId; this.changed = changed; }
}

export class ReaderNativeAlertAttachment {
  private readonly scope: ReaderNativeAlertScope;
  private readonly retired: () => void;
  private nativeSeen: boolean = false;
  private closing: boolean = false;
  private released: boolean = false;

  constructor(scope: ReaderNativeAlertScope, retired: () => void) { this.scope = scope; this.retired = retired; }

  isCurrent(): boolean { return !this.released && this.scope.active && this.scope.attachments.has(this); }
  willAppear(): void { if (this.isCurrent()) this.nativeSeen = true; }
  didAppear(): void { if (this.isCurrent()) this.nativeSeen = true; }
  willDisappear(): void {
    if (!this.isCurrent()) return;
    this.nativeSeen = true;
    this.closing = true;
  }
  didDisappear(): void { this.release(); }
  showFailed(): void {
    // A synchronous rejection can withdraw an unobserved reservation. Once
    // Native has appeared or started closing, only its real disappearance or
    // window destruction can release it.
    if (!this.nativeSeen && !this.closing) this.release();
  }
  windowRetired(): void { this.release(); }

  private release(): void {
    if (this.released) return;
    this.released = true;
    this.scope.attachments.delete(this);
    try { this.retired(); } finally { if (this.scope.active) this.scope.changed(); }
  }
}

class ReaderNativeAlertRuntime {
  readonly scopes: Map<number, ReaderNativeAlertScope> = new Map<number, ReaderNativeAlertScope>();
  activeWindowId: number | undefined = undefined;
  readonly listeners: Set<() => void> = new Set<() => void>();
  notificationPending: boolean = false;
}

export class ReaderNativeAlertWindow {
  private static readonly runtime: ReaderNativeAlertRuntime = new ReaderNativeAlertRuntime();

  private static activeScope(): ReaderNativeAlertScope | undefined {
    const id = ReaderNativeAlertWindow.runtime.activeWindowId;
    if (id === undefined) return undefined;
    return ReaderNativeAlertWindow.runtime.scopes.get(id);
  }

  static bind(windowId: number): void {
    if (!Number.isSafeInteger(windowId) || windowId < 0) throw new Error('Native Alert main-window identity is invalid');
    const existing = ReaderNativeAlertWindow.runtime.scopes.get(windowId);
    if (existing !== undefined && existing.active) {
      if (ReaderNativeAlertWindow.runtime.activeWindowId === windowId) return;
      ReaderNativeAlertWindow.runtime.activeWindowId = windowId;
      ReaderNativeAlertWindow.notify();
      return;
    }
    const scope = new ReaderNativeAlertScope(windowId, (): void => ReaderNativeAlertWindow.notify());
    ReaderNativeAlertWindow.runtime.scopes.set(windowId, scope);
    ReaderNativeAlertWindow.runtime.activeWindowId = windowId;
    ReaderNativeAlertWindow.notify();
  }

  /** Called for actual window destruction, never component/Root retirement. */
  static destroy(expectedWindowId?: number): void {
    const targetId = expectedWindowId ?? ReaderNativeAlertWindow.runtime.activeWindowId;
    if (targetId === undefined) return;
    const scope = ReaderNativeAlertWindow.runtime.scopes.get(targetId);
    if (scope === undefined) return;
    ReaderNativeAlertWindow.retireScope(scope);
    if (ReaderNativeAlertWindow.runtime.activeWindowId === targetId) {
      ReaderNativeAlertWindow.runtime.activeWindowId = undefined;
    }
    ReaderNativeAlertWindow.notify();
  }

  static hasWindow(): boolean { return ReaderNativeAlertWindow.activeScope()?.active === true; }
  static isPresented(): boolean { return (ReaderNativeAlertWindow.activeScope()?.attachments.size ?? 0) > 0; }

  static reserve(retired: () => void = (): void => {}): ReaderNativeAlertAttachment | undefined {
    const scope = ReaderNativeAlertWindow.activeScope();
    if (scope === undefined || !scope.active) return undefined;
    const attachment = new ReaderNativeAlertAttachment(scope, retired);
    scope.attachments.add(attachment);
    ReaderNativeAlertWindow.notify();
    return attachment;
  }

  static subscribe(listener: () => void): () => void {
    ReaderNativeAlertWindow.runtime.listeners.add(listener);
    ReaderNativeAlertWindow.notify();
    return (): void => { ReaderNativeAlertWindow.runtime.listeners.delete(listener); };
  }

  private static retireScope(scope: ReaderNativeAlertScope): void {
    ReaderNativeAlertWindow.runtime.scopes.delete(scope.windowId);
    scope.active = false;
    Array.from(scope.attachments).forEach((attachment: ReaderNativeAlertAttachment): void => attachment.windowRetired());
    scope.attachments.clear();
  }

  private static notify(): void {
    if (ReaderNativeAlertWindow.runtime.notificationPending) return;
    ReaderNativeAlertWindow.runtime.notificationPending = true;
    void Promise.resolve().then((): void => {
      ReaderNativeAlertWindow.runtime.notificationPending = false;
      Array.from(ReaderNativeAlertWindow.runtime.listeners).forEach((listener: () => void): void => {
        if (!ReaderNativeAlertWindow.runtime.listeners.has(listener)) return;
        try { listener(); } catch (_) { /* A subscriber cannot undo physical retirement. */ }
      });
    });
  }
}

/** Preserve every native button property without referencing the ArkUI-only
 * schema in TypeScript. The ETS owner supplies the guarded action. */
export function readerNativeAlertButtonCopy<T extends object>(button: T, action: () => void): T {
  return { ...button, action };
}
