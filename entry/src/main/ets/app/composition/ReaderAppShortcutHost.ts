import type { Want } from '@kit.AbilityKit';

export type ReaderShortcutAction = 'continueReading' | 'search' | 'importLocal';

const SHORTCUT_PARAM_KEY = 'readerShortcutAction';

export function parseReaderShortcutAction(
  parameters?: Record<string, Object> | undefined,
): ReaderShortcutAction | undefined {
  const raw = parameters?.[SHORTCUT_PARAM_KEY];
  if (typeof raw !== 'string') return undefined;
  if (raw === 'continueReading') return 'continueReading';
  if (raw === 'search') return 'search';
  if (raw === 'importLocal') return 'importLocal';
  return undefined;
}

class ReaderAppShortcutState {
  pendingAction: ReaderShortcutAction | undefined = undefined;
  readonly listeners: Set<() => void> = new Set();
}

/** Transient launcher shortcut queue; UI/composition consumes and acknowledges the latest pending action. */
export class ReaderAppShortcutHost {
  private static readonly state: ReaderAppShortcutState = new ReaderAppShortcutState();

  static receive(want: Want | undefined): void {
    const action = parseReaderShortcutAction(want?.parameters);
    if (action === undefined) return;
    ReaderAppShortcutHost.state.pendingAction = action;
    for (const listener of Array.from(ReaderAppShortcutHost.state.listeners)) {
      if (!ReaderAppShortcutHost.state.listeners.has(listener)) continue;
      try {
        listener();
      } catch (_) { /* Shortcut observer failures stay isolated. */ }
    }
  }

  static peek(): ReaderShortcutAction | undefined {
    return ReaderAppShortcutHost.state.pendingAction;
  }

  static consume(): ReaderShortcutAction | undefined {
    const action = ReaderAppShortcutHost.state.pendingAction;
    ReaderAppShortcutHost.state.pendingAction = undefined;
    return action;
  }

  static subscribe(listener: () => void): () => void {
    ReaderAppShortcutHost.state.listeners.add(listener);
    return (): void => {
      ReaderAppShortcutHost.state.listeners.delete(listener);
    };
  }

  static clear(): void {
    ReaderAppShortcutHost.state.pendingAction = undefined;
  }
}
