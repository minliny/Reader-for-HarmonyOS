import type { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { BookSource } from '../../../common/SourceContracts';
import {
  EMPTY_SOURCE_MANAGEMENT, SourceOrchestrator, type SourceManagementSnapshot,
} from '../application/SourceOrchestrator';

export interface SourceJourneySnapshot {
  readonly sources: BookSource[];
  readonly tools: SourceManagementSnapshot;
  readonly management: SourceManagementSnapshot;
  readonly searchActionLabel: string;
  readonly searchActionRevision: number;
}

export const EMPTY_SOURCE_JOURNEY: SourceJourneySnapshot = {
  sources: [], tools: EMPTY_SOURCE_MANAGEMENT, management: EMPTY_SOURCE_MANAGEMENT,
  searchActionLabel: '', searchActionRevision: 0,
};

interface SourceOpening {
  identity: string;
  host: SourceOrchestrator;
  tools: boolean;
}

export class SourceJourneyPresentation {
  private view: SourceJourneySnapshot = EMPTY_SOURCE_JOURNEY;
  private observer: ((view: SourceJourneySnapshot) => void) | undefined;
  private opening: SourceOpening | undefined;
  private searchAction: (() => void) | undefined;
  private searchActionRevision: number = 0;

  snapshot(): SourceJourneySnapshot { return this.view; }

  observe(emit: (view: SourceJourneySnapshot) => void): () => void {
    this.observer = emit;
    emit(this.view);
    return (): void => { if (this.observer === emit) this.observer = undefined; };
  }

  isManagementCurrent(identity: string): boolean { return this.management(identity) !== undefined; }

  management(identity: string): SourceOrchestrator | undefined { return this.active(identity, false); }

  tools(identity: string): SourceOrchestrator | undefined { return this.active(identity, true); }

  openManagement(owner: ReaderRuntimeOwner, identity: string, current: () => boolean): void {
    this.open(owner, identity, current, false);
  }

  openTools(owner: ReaderRuntimeOwner, identity: string, current: () => boolean): void {
    this.open(owner, identity, current, true);
  }

  private open(owner: ReaderRuntimeOwner, identity: string, current: () => boolean, tools: boolean): void {
    if (this.opening?.identity === identity || !current()) return;
    const host = SourceOrchestrator.forRuntime(owner);
    if (host === undefined) return;
    this.retire();
    const opening: SourceOpening = { identity, host, tools };
    this.opening = opening;
    host.attach(identity, (): boolean => this.opening === opening && current(),
      (snapshot: SourceManagementSnapshot): void => { if (this.opening === opening) this.publish(snapshot); });
  }

  retire(): void {
    this.opening?.host.detach(this.opening.identity);
    this.opening = undefined;
    this.searchAction = undefined;
    ++this.searchActionRevision;
  }

  importSources(identity: string, url?: string, searchAction?: () => void): void {
    const host = this.management(identity);
    if (host === undefined) return;
    this.searchAction = undefined;
    void host.importSources(identity, url).then((summary): void => {
      if (summary !== undefined && summary.importedCount > 0 && host === this.management(identity)) {
        this.offerSearchAction(identity, searchAction);
      }
    }).catch((error: Error): void => { if (this.management(identity) === host) host.showError(errorMessageOf(error)); });
  }

  offerSearchAction(identity: string, action?: () => void): void {
    const host = this.management(identity);
    if (host === undefined || action === undefined) return;
    this.searchAction = action;
    ++this.searchActionRevision;
    this.publish(host.current());
  }

  runSearchAction(identity: string, revision: number): void {
    const host = this.management(identity);
    if (host === undefined || revision !== this.searchActionRevision) return;
    const action = this.searchAction;
    this.searchAction = undefined;
    ++this.searchActionRevision;
    this.publish(host.current());
    action?.();
  }

  private active(identity: string, tools: boolean): SourceOrchestrator | undefined {
    const opening = this.opening;
    return opening?.identity === identity && opening.tools === tools && opening.host.isCurrent(identity) ? opening.host : undefined;
  }

  private publish(snapshot: SourceManagementSnapshot): void {
    this.view = { sources: snapshot.sources, management: snapshot, tools: snapshot,
      searchActionRevision: this.searchActionRevision, searchActionLabel: this.searchAction === undefined ? '' : '重新搜索' };
    this.observer?.(this.view);
  }
}
