/**
 * Coordinates external @Prop text updates with local native TextInput/TextArea
 * editing so delayed echo frames from ArkUI @Prop propagation never overwrite
 * live typing or trigger two-value AceTextField oscillation.
 */
export class ReaderFormFieldTextSync {
  private lastNativeText: string = '';
  private pendingEchoes: string[] = [];
  private static readonly MAX_PENDING = 64;

  reset(text: string): string {
    this.lastNativeText = text;
    this.pendingEchoes.length = 0;
    return text;
  }

  hasPendingEchoes(): boolean {
    return this.pendingEchoes.length > 0;
  }

  acceptNativeChange(value: string): boolean {
    if (value === this.lastNativeText) return false;
    this.lastNativeText = value;
    this.pendingEchoes.push(value);
    if (this.pendingEchoes.length > ReaderFormFieldTextSync.MAX_PENDING) {
      this.pendingEchoes.shift();
    }
    return true;
  }

  reconcileExternalText(nextText: string): boolean {
    const idx = this.pendingEchoes.indexOf(nextText);
    if (idx >= 0) {
      this.pendingEchoes.splice(0, idx + 1);
      return false;
    }
    if (nextText === this.lastNativeText) {
      this.pendingEchoes.length = 0;
      return false;
    }
    this.pendingEchoes.length = 0;
    this.lastNativeText = nextText;
    return true;
  }

  /**
   * Reconciles settled parent @Prop state after frame propagation finishes.
   * Recovers from same-frame parent rejection or X -> Y -> X reset where ArkUI
   * @Watch did not fire because the net @Prop value stayed unchanged.
   */
  reconcileSettledExternalText(settledText: string): boolean {
    this.pendingEchoes.length = 0;
    if (settledText === this.lastNativeText) {
      return false;
    }
    this.lastNativeText = settledText;
    return true;
  }
}
