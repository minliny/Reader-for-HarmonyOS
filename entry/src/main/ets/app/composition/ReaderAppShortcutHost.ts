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

export interface ReaderShortcutIntent {
  readonly id: number;
  readonly action: ReaderShortcutAction;
}

class ReaderAppShortcutState {
  nextIntentId: number = 0;
  pendingIntent: ReaderShortcutIntent | undefined = undefined;
  readonly listeners: Set<() => void> = new Set();
}

/** Transient launcher shortcut queue; UI/composition consumes and acknowledges the exact pending intent. */
export class ReaderAppShortcutHost {
  private static readonly state: ReaderAppShortcutState = new ReaderAppShortcutState();

  static receive(want: Want | undefined): void {
    const action = parseReaderShortcutAction(want?.parameters);
    if (action === undefined) return;
    const id = ++ReaderAppShortcutHost.state.nextIntentId;
    ReaderAppShortcutHost.state.pendingIntent = { id, action };
    for (const listener of Array.from(ReaderAppShortcutHost.state.listeners)) {
      if (!ReaderAppShortcutHost.state.listeners.has(listener)) continue;
      try {
        listener();
      } catch (_) { /* Shortcut observer failures stay isolated. */ }
    }
  }

  static peekIntent(): ReaderShortcutIntent | undefined {
    return ReaderAppShortcutHost.state.pendingIntent;
  }

  static peek(): ReaderShortcutAction | undefined {
    return ReaderAppShortcutHost.state.pendingIntent?.action;
  }

  static consumeIf(id: number): boolean {
    if (ReaderAppShortcutHost.state.pendingIntent?.id !== id) return false;
    ReaderAppShortcutHost.state.pendingIntent = undefined;
    return true;
  }

  static consume(): ReaderShortcutAction | undefined {
    const action = ReaderAppShortcutHost.state.pendingIntent?.action;
    ReaderAppShortcutHost.state.pendingIntent = undefined;
    return action;
  }

  static subscribe(listener: () => void): () => void {
    ReaderAppShortcutHost.state.listeners.add(listener);
    return (): void => {
      ReaderAppShortcutHost.state.listeners.delete(listener);
    };
  }

  static clear(): void {
    ReaderAppShortcutHost.state.pendingIntent = undefined;
  }
}
