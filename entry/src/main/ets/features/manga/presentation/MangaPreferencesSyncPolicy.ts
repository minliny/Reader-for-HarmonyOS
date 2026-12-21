import { errorMessageOf } from '../../../common/ErrorMessage';
import type { ReaderSettingsSnapshot } from '../../../common/reading/ReaderSettingsState';
import { resolveEffectiveMangaFit } from './MangaControlPolicy';

export interface MangaReadingPreferencesView {
  readonly horizontal: boolean;
  readonly fitMode: 'source' | 'width' | 'contain';
  readonly fit: boolean;
  readonly showPageNumbers: boolean;
}

export interface MangaPreferenceWriteTicket {
  readonly generation: number;
  readonly previous: MangaReadingPreferencesView;
}

export interface MangaSettingsWriteFactsSnapshot {
  readonly pendingReconciliation: boolean;
  readonly accepted?: ReaderSettingsSnapshot;
  readonly saved?: ReaderSettingsSnapshot;
}

interface MangaSettingsReadbackGateway {
  waitForMangaSettings(current: () => boolean): Promise<boolean>;
  writeFacts(): MangaSettingsWriteFactsSnapshot;
  current(): ReaderSettingsSnapshot | undefined;
}

export interface MangaBackgroundSelectionCoordination<TRollback = void> {
  readonly previousScheme?: 'day' | 'night';
  readonly targetScheme: 'day' | 'night';
  readonly background: 'paper' | 'ink';
  readonly isCurrent: () => boolean;
  readonly selectTheme: (scheme: 'day' | 'night') => Promise<TRollback>;
  readonly confirmTheme?: (rollback: TRollback) => void;
  readonly revertTheme?: (rollback: TRollback) => Promise<boolean | void>;
  readonly persistBackground: (background: 'paper' | 'ink') => Promise<void>;
  readonly onRevertFailure?: (reason: string) => void;
  readonly onFailure: (message: string, reason: string) => void;
}

export function mangaPreferencesFromSettings(
  snapshot: ReaderSettingsSnapshot | undefined,
  displayHintsFit?: 'width' | 'contain',
): MangaReadingPreferencesView {
  const fitMode = snapshot?.mangaFit ?? 'source';
  return {
    horizontal: snapshot?.mangaDirection === 'horizontal',
    fitMode,
    fit: resolveEffectiveMangaFit(fitMode, displayHintsFit === undefined ? undefined : { sourceImageStyle: '', fit: displayHintsFit }) === 'contain',
    showPageNumbers: snapshot?.mangaPageNumbers ?? true,
  };
}

/** Prefers the durable `saved` snapshot so failed optimistic `accepted` state never overwrites rolled-back UI. */
export function readConfirmedGatewaySettings(
  facts: MangaSettingsWriteFactsSnapshot | undefined,
  acceptedFallback: ReaderSettingsSnapshot | undefined,
): ReaderSettingsSnapshot | undefined {
  if (facts === undefined) return acceptedFallback;
  if (facts.saved !== undefined) return facts.saved;
  return facts.pendingReconciliation ? undefined : (facts.accepted ?? acceptedFallback);
}

/** Coordinates theme selection and mangaBackground persistence, reverting theme if background persistence fails. */
export async function coordinateMangaBackgroundSelection<TRollback = void>(
  options: MangaBackgroundSelectionCoordination<TRollback>,
): Promise<'saved' | 'failed'> {
  let rollback: TRollback;
  try {
    rollback = await options.selectTheme(options.targetScheme);
  } catch (error) {
    if (options.isCurrent()) {
      options.onFailure('漫画底色设置保存失败', errorMessageOf(error));
    }
    return 'failed';
  }
  let failure: string | undefined;
  if (options.isCurrent()) {
    try {
      await options.persistBackground(options.background);
      options.confirmTheme?.(rollback);
      return 'saved';
    } catch (error) {
      failure = errorMessageOf(error);
    }
  }
  // Page retirement cancels presentation, not the already committed theme change.
  // Only the theme owner can decide if this particular selection may still roll back.
  try {
    if (options.revertTheme !== undefined) {
      await options.revertTheme(rollback);
    } else if (options.previousScheme !== undefined && options.isCurrent()) {
      await options.selectTheme(options.previousScheme);
    }
  } catch (revertError) {
    options.onRevertFailure?.(errorMessageOf(revertError));
  }
  if (failure !== undefined && options.isCurrent()) options.onFailure('漫画底色设置保存失败', failure);
  return 'failed';
}

function sameMangaPreferencesView(a: MangaReadingPreferencesView, b: MangaReadingPreferencesView): boolean {
  return a.horizontal === b.horizontal &&
    a.fitMode === b.fitMode &&
    a.fit === b.fit &&
    a.showPageNumbers === b.showPageNumbers;
}

/** Coordinates gateway sync with optimistic manga preference writes so failed writes roll back unless superseded. */
export class MangaReadingPreferencesCoordinator {
  private view: MangaReadingPreferencesView = mangaPreferencesFromSettings(undefined);
  private confirmed: MangaReadingPreferencesView = mangaPreferencesFromSettings(undefined);
  private writeGeneration: number = 0;
  private pendingWrites: number = 0;
  private viewGeneration: number = 0;

  currentView(): MangaReadingPreferencesView {
    return this.view;
  }

  captureOwner(isCurrent: () => boolean): () => boolean {
    const viewGeneration = this.viewGeneration;
    return (): boolean => viewGeneration === this.viewGeneration && isCurrent();
  }

  async syncWhenReady(
    gateway: MangaSettingsReadbackGateway,
    isCurrent: () => boolean,
    displayHintsFit: () => 'width' | 'contain' | undefined,
    present: (view: MangaReadingPreferencesView) => void,
  ): Promise<void> {
    const current = this.captureOwner(isCurrent);
    if (!await gateway.waitForMangaSettings(current) || !current()) return;
    const snapshot = readConfirmedGatewaySettings(gateway.writeFacts(), gateway.current());
    const synced = this.syncFromGateway(snapshot, displayHintsFit());
    if (synced !== undefined) present(synced);
  }

  reset(): void {
    this.viewGeneration += 1;
    this.writeGeneration += 1;
    this.pendingWrites = 0;
    this.view = mangaPreferencesFromSettings(undefined);
    this.confirmed = this.view;
  }

  syncFromGateway(
    snapshot: ReaderSettingsSnapshot | undefined,
    displayHintsFit?: 'width' | 'contain',
  ): MangaReadingPreferencesView | undefined {
    if (snapshot === undefined) return undefined;
    const next = mangaPreferencesFromSettings(snapshot, displayHintsFit);
    this.confirmed = next;
    if (this.pendingWrites > 0 || sameMangaPreferencesView(this.view, next)) {
      return undefined;
    }
    this.view = next;
    return next;
  }

  beginWrite(next: MangaReadingPreferencesView): MangaPreferenceWriteTicket {
    const previous = this.view;
    this.writeGeneration += 1;
    this.pendingWrites += 1;
    this.view = next;
    return { generation: this.writeGeneration, previous };
  }

  private reconcileSettledView(): MangaReadingPreferencesView | undefined {
    if (!sameMangaPreferencesView(this.view, this.confirmed)) {
      this.view = this.confirmed;
      return this.view;
    }
    return undefined;
  }

  succeedWrite(
    ticket: MangaPreferenceWriteTicket,
    savedSnapshot: ReaderSettingsSnapshot | undefined,
    displayHintsFit?: 'width' | 'contain',
  ): MangaReadingPreferencesView | undefined {
    this.pendingWrites = Math.max(0, this.pendingWrites - 1);
    if (savedSnapshot !== undefined) {
      this.confirmed = mangaPreferencesFromSettings(savedSnapshot, displayHintsFit);
    } else if (ticket.generation === this.writeGeneration) {
      this.confirmed = this.view;
    }
    if (this.pendingWrites > 0) {
      return undefined;
    }
    return this.reconcileSettledView();
  }

  failWrite(
    ticket: MangaPreferenceWriteTicket,
    savedSnapshot: ReaderSettingsSnapshot | undefined,
    displayHintsFit?: 'width' | 'contain',
  ): MangaReadingPreferencesView | undefined {
    this.pendingWrites = Math.max(0, this.pendingWrites - 1);
    if (savedSnapshot !== undefined) {
      this.confirmed = mangaPreferencesFromSettings(savedSnapshot, displayHintsFit);
    }
    if (this.pendingWrites > 0) {
      return undefined;
    }
    if (ticket.generation !== this.writeGeneration) {
      return this.reconcileSettledView();
    }
    const target = savedSnapshot !== undefined ? this.confirmed : ticket.previous;
    this.view = target;
    return target;
  }
}
