import type { ReaderSettingsSnapshot } from '../../../common/reading/ReaderSettingsState';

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

export function mangaPreferencesFromSettings(snapshot: ReaderSettingsSnapshot | undefined): MangaReadingPreferencesView {
  const fitMode = snapshot?.mangaFit ?? 'source';
  return {
    horizontal: snapshot?.mangaDirection === 'horizontal',
    fitMode,
    fit: fitMode === 'contain',
    showPageNumbers: snapshot?.mangaPageNumbers ?? true,
  };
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

  currentView(): MangaReadingPreferencesView {
    return this.view;
  }

  reset(): void {
    this.writeGeneration += 1;
    this.pendingWrites = 0;
    this.view = mangaPreferencesFromSettings(undefined);
    this.confirmed = this.view;
  }

  syncFromGateway(snapshot: ReaderSettingsSnapshot | undefined): MangaReadingPreferencesView | undefined {
    if (snapshot === undefined) return undefined;
    const next = mangaPreferencesFromSettings(snapshot);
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

  succeedWrite(
    ticket: MangaPreferenceWriteTicket,
    savedSnapshot: ReaderSettingsSnapshot | undefined,
  ): MangaReadingPreferencesView | undefined {
    this.pendingWrites = Math.max(0, this.pendingWrites - 1);
    if (savedSnapshot !== undefined) {
      this.confirmed = mangaPreferencesFromSettings(savedSnapshot);
    } else if (ticket.generation === this.writeGeneration) {
      this.confirmed = this.view;
    }
    if (ticket.generation !== this.writeGeneration || this.pendingWrites > 0) {
      return undefined;
    }
    if (!sameMangaPreferencesView(this.view, this.confirmed)) {
      this.view = this.confirmed;
      return this.view;
    }
    return undefined;
  }

  failWrite(
    ticket: MangaPreferenceWriteTicket,
    savedSnapshot: ReaderSettingsSnapshot | undefined,
  ): MangaReadingPreferencesView | undefined {
    this.pendingWrites = Math.max(0, this.pendingWrites - 1);
    if (savedSnapshot !== undefined) {
      this.confirmed = mangaPreferencesFromSettings(savedSnapshot);
    }
    if (ticket.generation !== this.writeGeneration) {
      return undefined;
    }
    const target = savedSnapshot !== undefined ? this.confirmed : ticket.previous;
    this.view = target;
    return target;
  }
}
