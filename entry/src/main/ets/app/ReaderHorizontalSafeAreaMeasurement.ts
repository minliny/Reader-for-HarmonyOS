export type ReaderHorizontalSafeAreaPhase = 'stable' | 'hidden' | 'revealing';

/** Undefined denotes a failed or unsupported read, distinct from a valid empty area. */
export interface ReaderHorizontalAvoidAreas {
  system?: number;
  cutout?: number;
  gesture?: number;
  navigation?: number;
}

export interface ReaderHorizontalSafeArea {
  readonly visualLeft: number;
  readonly interactiveLeft: number;
  readonly visualRight: number;
  readonly interactiveRight: number;
  readonly restored: boolean;
}

interface ReaderHorizontalSafeAreaRecord {
  key: string;
  left: ReaderHorizontalAvoidAreas;
  right: ReaderHorizontalAvoidAreas;
  ordinaryObserved: boolean;
}

function known(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function heldArea(previous: number | undefined, observed: number | undefined, independent: number | undefined,
  ordinaryObserved: boolean): number {
  const baseline = known(previous);
  const physical = ordinaryObserved && baseline !== undefined ? 0 : known(independent) ?? 0;
  return Math.max(baseline ?? 0, known(observed) ?? 0, physical);
}

function sideSafe(areas: ReaderHorizontalAvoidAreas): { visual: number; interactive: number } {
  const visual = Math.max(known(areas.system) ?? 0, known(areas.cutout) ?? 0);
  return { visual, interactive: Math.max(visual, known(areas.gesture) ?? 0, known(areas.navigation) ?? 0) };
}

function combineHorizontal(left: ReaderHorizontalAvoidAreas, right: ReaderHorizontalAvoidAreas,
  restored: boolean): ReaderHorizontalSafeArea {
  const safeLeft = sideSafe(left);
  const safeRight = sideSafe(right);
  return {
    visualLeft: safeLeft.visual,
    interactiveLeft: safeLeft.interactive,
    visualRight: safeRight.visual,
    interactiveRight: safeRight.interactive,
    restored,
  };
}

/** Exactly one measured horizontal geometry per orientation, scoped to the attached window.
 * Keeps landscape side navigation bar hide/reveal transitions from reflowing reading body width. */
export class ReaderHorizontalSafeAreaMeasurement {
  private portrait: ReaderHorizontalSafeAreaRecord | undefined = undefined;
  private landscape: ReaderHorizontalSafeAreaRecord | undefined = undefined;

  reset(): void { this.portrait = undefined; this.landscape = undefined; }

  observe(
    key: string,
    landscape: boolean,
    observedLeft: ReaderHorizontalAvoidAreas,
    observedRight: ReaderHorizontalAvoidAreas,
    phase: ReaderHorizontalSafeAreaPhase,
    independentLeft: ReaderHorizontalAvoidAreas = {},
    independentRight: ReaderHorizontalAvoidAreas = {},
  ): ReaderHorizontalSafeArea {
    const last = landscape ? this.landscape : this.portrait;
    const matching = last?.key === key ? last : undefined;
    const prevLeft: ReaderHorizontalAvoidAreas = matching?.left ?? {};
    const prevRight: ReaderHorizontalAvoidAreas = matching?.right ?? {};
    const ordinaryObserved = matching?.ordinaryObserved === true;
    const ordinaryLeft: ReaderHorizontalAvoidAreas = {
      system: known(observedLeft.system) ?? prevLeft.system,
      cutout: known(observedLeft.cutout) ?? prevLeft.cutout,
      gesture: known(observedLeft.gesture) ?? prevLeft.gesture,
      navigation: known(observedLeft.navigation) ?? prevLeft.navigation,
    };
    const ordinaryRight: ReaderHorizontalAvoidAreas = {
      system: known(observedRight.system) ?? prevRight.system,
      cutout: known(observedRight.cutout) ?? prevRight.cutout,
      gesture: known(observedRight.gesture) ?? prevRight.gesture,
      navigation: known(observedRight.navigation) ?? prevRight.navigation,
    };
    let adoptedLeft = ordinaryLeft;
    let adoptedRight = ordinaryRight;
    let restored = phase === 'stable';
    if (!restored) {
      const heldLeft: ReaderHorizontalAvoidAreas = {
        system: heldArea(prevLeft.system, observedLeft.system, independentLeft.system, ordinaryObserved),
        cutout: heldArea(prevLeft.cutout, observedLeft.cutout, independentLeft.cutout, ordinaryObserved),
        gesture: heldArea(prevLeft.gesture, observedLeft.gesture, independentLeft.gesture, ordinaryObserved),
        navigation: heldArea(prevLeft.navigation, observedLeft.navigation, independentLeft.navigation, ordinaryObserved),
      };
      const heldRight: ReaderHorizontalAvoidAreas = {
        system: heldArea(prevRight.system, observedRight.system, independentRight.system, ordinaryObserved),
        cutout: heldArea(prevRight.cutout, observedRight.cutout, independentRight.cutout, ordinaryObserved),
        gesture: heldArea(prevRight.gesture, observedRight.gesture, independentRight.gesture, ordinaryObserved),
        navigation: heldArea(prevRight.navigation, observedRight.navigation, independentRight.navigation, ordinaryObserved),
      };
      const expected = combineHorizontal(heldLeft, heldRight, false);
      const live = combineHorizontal(observedLeft, observedRight, false);
      restored = phase === 'revealing' &&
        live.visualLeft >= expected.visualLeft && live.interactiveLeft >= expected.interactiveLeft &&
        live.visualRight >= expected.visualRight && live.interactiveRight >= expected.interactiveRight;
      if (!restored) {
        adoptedLeft = heldLeft;
        adoptedRight = heldRight;
      }
    }
    const record: ReaderHorizontalSafeAreaRecord = {
      key,
      left: adoptedLeft,
      right: adoptedRight,
      ordinaryObserved: restored || ordinaryObserved,
    };
    if (landscape) this.landscape = record;
    else this.portrait = record;
    return combineHorizontal(adoptedLeft, adoptedRight, restored);
  }
}
