export const SOURCE_INITIAL_LOADING_DELAY_MS: number = 180;
export const SOURCE_EXTERNAL_REFRESH_DEBOUNCE_MS: number = 300;

export function isSourceManagementMutation(effectMethod: string, effectParams: Record<string, unknown>): boolean {
  if (effectMethod === 'source.supply') {
    const op = effectParams['operation'];
    return op === 'apply' || op === 'withdraw';
  }
  return effectMethod === 'source.import' ||
    effectMethod === 'source.update' ||
    effectMethod === 'source.delete' ||
    effectMethod === 'source.group.mutate' ||
    effectMethod === 'source.check' ||
    effectMethod === 'source.check.run' ||
    effectMethod === 'source.check.reports.clear' ||
    effectMethod === 'runtime.storage.apply' ||
    effectMethod === 'runtime.storage.restore';
}

export interface SourceOpenReadInput {
  hasRead: boolean;
  lastReadRevision: number;
  currentRevision: number;
  hasPendingImportReadback: boolean;
  hasUnresolvedReceipt: boolean;
  originalBlocked: boolean;
  lastReadFailed: boolean;
  hasQueuedOperations: boolean;
}

export type SourceOpenReadDecision = 'reuse-snapshot' | 'initial-read' | 'silent-refresh';

export function decideSourceOpenRead(input: SourceOpenReadInput): SourceOpenReadDecision {
  if (!input.hasRead) return 'initial-read';
  if (input.currentRevision !== input.lastReadRevision ||
    input.hasPendingImportReadback ||
    input.hasUnresolvedReceipt ||
    input.originalBlocked ||
    input.lastReadFailed ||
    input.hasQueuedOperations) {
    return 'silent-refresh';
  }
  return 'reuse-snapshot';
}

export class SourceLoadingDelayGate {
  private readonly delayMs: number;
  private readonly onChange: (visible: boolean) => void;
  private visible: boolean = false;
  private timer: number | undefined = undefined;

  constructor(onChange: (visible: boolean) => void, delayMs: number = SOURCE_INITIAL_LOADING_DELAY_MS) {
    this.onChange = onChange;
    this.delayMs = delayMs;
  }

  isVisible(): boolean {
    return this.visible;
  }

  begin(immediate: boolean = false): void {
    if (immediate) {
      if (this.timer !== undefined) {
        clearTimeout(this.timer);
        this.timer = undefined;
      }
      if (!this.visible) {
        this.visible = true;
        this.onChange(true);
      }
      return;
    }
    if (this.visible || this.timer !== undefined) return;
    this.timer = setTimeout((): void => {
      this.timer = undefined;
      if (!this.visible) {
        this.visible = true;
        this.onChange(true);
      }
    }, this.delayMs);
  }

  end(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.visible) {
      this.visible = false;
      this.onChange(false);
    }
  }

  dispose(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.visible = false;
  }
}
