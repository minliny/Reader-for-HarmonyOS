import type { SourceOrchestrator, SourceRecoveredImport } from '../application/SourceOrchestrator';

export interface SourceImportRecoveryTarget {
  current: (id: string) => boolean;
  present: (receipt: SourceRecoveredImport) => void;
}

export interface SourceRecoveryRef {
  identity: string;
  pane: string;
  operationId: string;
}

export interface SourceRecoveryAttempt {
  operationId: string;
  retry: boolean;
}

export interface SourceRecoveryPorts {
  readonly identity: () => string;
  readonly pane: () => string;
  readonly acceptsAction: () => boolean;
  readonly recoverySurfaceVisible: () => boolean;
  readonly mounted: () => boolean;
  readonly run: (action: (host: SourceOrchestrator) => Promise<void>) => Promise<void>;
}

/** Owns original-operation recovery identity, active notice and pending import receipt fences. */
@Observed
export class SourceRecoveryPresentation {
  recovering: SourceRecoveryAttempt | undefined = undefined;
  activeRecovery: SourceRecoveryRef | undefined = undefined;
  importRecovery: SourceImportRecoveryTarget | undefined = undefined;

  ref(identity: string, pane: string, operationId: string): SourceRecoveryRef {
    return { identity, pane, operationId };
  }

  setActiveRecovery(ref: SourceRecoveryRef): void {
    this.activeRecovery = ref;
  }

  clearActiveRecovery(ref: SourceRecoveryRef): void {
    if (this.activeRecovery === ref) this.activeRecovery = undefined;
  }

  registerImportRecovery(target: SourceImportRecoveryTarget): void {
    this.importRecovery = target;
  }

  clearImportRecovery(target: SourceImportRecoveryTarget): void {
    if (this.importRecovery === target) this.importRecovery = undefined;
  }

  retire(): void {
    this.activeRecovery = undefined;
    this.importRecovery = undefined;
    this.recovering = undefined;
  }

  async recoverOriginal(ref: SourceRecoveryRef, generation: number, retry: boolean,
    ports: SourceRecoveryPorts): Promise<void> {
    const visible = (): boolean => this.activeRecovery === ref && ports.identity() === ref.identity &&
      ports.pane() === ref.pane && ports.recoverySurfaceVisible();
    if (!ports.acceptsAction() || !visible()) return;
    const attempt: SourceRecoveryAttempt = { operationId: ref.operationId, retry };
    this.recovering = attempt;
    try {
      const target = this.importRecovery;
      const current = (): boolean => target === this.importRecovery && target?.current(ref.operationId) === true;
      await ports.run(async (host: SourceOrchestrator): Promise<void> => {
        const receipt = await host.loadOriginal(ref.identity, retry, ref.operationId, generation, visible, current);
        if (receipt !== undefined && current()) {
          if (target !== undefined) this.clearImportRecovery(target);
          target?.present(receipt);
        }
      });
    } finally {
      if (ports.mounted() && this.recovering === attempt) this.recovering = undefined;
    }
  }
}
