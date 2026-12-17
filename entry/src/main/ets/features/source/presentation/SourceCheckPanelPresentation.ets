/** Owns open/close and toggling coordination for the source-check panel. */
@Observed
export class SourceCheckPanelPresentation {
  ids: string[] = [];
  toggling: boolean = false;
  generation: number = 0;

  isOpen(): boolean {
    return this.ids.length > 0;
  }

  open(ids: string[], accepted: boolean, obscured: boolean): boolean {
    if (!accepted || obscured || ids.length === 0) return false;
    this.generation += 1;
    this.ids = ids.slice();
    this.toggling = false;
    return true;
  }

  close(): boolean {
    if (this.ids.length === 0 && !this.toggling) return false;
    this.generation += 1;
    this.ids = [];
    this.toggling = false;
    return true;
  }

  togglingHandler(): (toggling: boolean) => void {
    return (toggling: boolean): void => {
      this.setLiveToggling(toggling);
    };
  }

  setLiveToggling(toggling: boolean): void {
    if (!this.isOpen()) return;
    this.toggling = toggling;
  }

  setToggling(generation: number, toggling: boolean): void {
    if (generation !== this.generation || !this.isOpen()) return;
    this.toggling = toggling;
  }
}
