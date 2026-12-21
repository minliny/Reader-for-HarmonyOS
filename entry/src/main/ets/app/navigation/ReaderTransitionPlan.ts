import type { DirectoryReturnTarget, ReaderRoute, ReaderRouteMotionKind } from './ReaderNavigation.ts';

export type ReaderRouteSurfaceKey = ReaderRoute |
  'settings-home' | 'settings-general' | 'settings-backup' | 'settings-webdav-config' |
  'settings-about' | 'settings-licenses' | 'settings-license';

export type ReaderTransitionAnimator = 'native' | 'readerCover' | 'local' | 'none';
export type ReaderTransitionOperation = 'init' | 'push' | 'pop' | 'tab' | 'replace' | 'reveal' | 'none';
export type ReaderOverlayRoute = 'detail' | 'downloads';

export type ReaderStackCommand =
  | { readonly kind: 'noop' }
  | { readonly kind: 'push'; readonly route: ReaderRoute; readonly visitId: number; readonly animated: boolean }
  | { readonly kind: 'pop'; readonly targetRoute: ReaderRoute; readonly targetVisitId: number; readonly popCount: number; readonly animated: boolean }
  | { readonly kind: 'replace'; readonly route: ReaderRoute; readonly visitId: number; readonly animated: boolean }
  | { readonly kind: 'clearToRoot'; readonly rootRoute: ReaderRoute; readonly rootVisitId: number; readonly animated: boolean; readonly switchesTab: boolean }
  | { readonly kind: 'switchTab'; readonly rootRoute: ReaderRoute; readonly rootVisitId: number; readonly animated: boolean }
  | { readonly kind: 'overlayPush'; readonly route: ReaderOverlayRoute; readonly visitId: number; readonly animated: boolean }
  | { readonly kind: 'overlayPop'; readonly targetRoute: ReaderRoute; readonly targetVisitId: number; readonly animated: boolean };

export interface ReaderTransitionEndpoint {
  readonly route: ReaderRoute;
  readonly visitId: number;
  readonly lane: ReaderRoute;
}

export interface ReaderTransitionRecoveryCondition {
  readonly keepRetainedReaderAlive: boolean;
  readonly restoreVisitId: number;
  readonly restoreRoute: ReaderRoute;
}

export interface ReaderTransitionPlan {
  readonly transitionId: number;
  readonly generation: number;
  readonly from: ReaderTransitionEndpoint;
  readonly to: ReaderTransitionEndpoint;
  readonly operation: ReaderTransitionOperation;
  readonly motion: ReaderRouteMotionKind | 'none';
  readonly animator: ReaderTransitionAnimator;
  readonly nativeAnimated: boolean;
  readonly stackCommand: ReaderStackCommand;
  readonly recovery: ReaderTransitionRecoveryCondition;
  readonly fromReader: boolean;
  readonly toReader: boolean;
  readonly incomingDetail: boolean;
  readonly returningFromDetail: boolean;
  readonly incomingOverlay: boolean;
  readonly returningFromOverlay: boolean;
  readonly overlayRoute?: ReaderOverlayRoute;
  readonly previousLane: ReaderRoute;
}

export interface ActiveTransitionCallbackToken {
  readonly transitionId: number;
  readonly toVisitId: number;
}

export type OverlayPopStackAction =
  | { readonly kind: 'none' }
  | { readonly kind: 'popTop' }
  | { readonly kind: 'clear' }
  | { readonly kind: 'popToIndex'; readonly index: number };

/** Computes the exact native stack pop for a closing overlay visit without touching covered entries. */
export function resolveOverlayPopStackAction(
  destinationVisitIds: readonly number[],
  overlayVisitId: number,
  topMatchesActiveOverlay: boolean,
): OverlayPopStackAction {
  if (destinationVisitIds.length === 0) return { kind: 'none' };
  if (overlayVisitId > 0) {
    const overlayIndex = destinationVisitIds.lastIndexOf(overlayVisitId);
    if (overlayIndex < 0) return { kind: 'none' };
    if (overlayIndex === destinationVisitIds.length - 1) return { kind: 'popTop' };
    if (overlayIndex === 0) return { kind: 'clear' };
    return { kind: 'popToIndex', index: overlayIndex - 1 };
  }
  return topMatchesActiveOverlay ? { kind: 'popTop' } : { kind: 'none' };
}

export interface ReaderTransitionPlanInput {
  readonly transitionId: number;
  readonly generation: number;
  readonly fromRoute: ReaderRoute;
  readonly fromVisitId: number;
  readonly fromLane: ReaderRoute;
  readonly toRoute: ReaderRoute;
  readonly toVisitId: number;
  readonly toLane: ReaderRoute;
  readonly toDirectoryTarget: DirectoryReturnTarget;
  readonly fromReader: boolean;
  readonly toReader: boolean;
  readonly routeMotion: ReaderRouteMotionKind;
  readonly foreground: boolean;
  readonly readingSessionActive: boolean;
  readonly hasReadingBook: boolean;
  readonly previousLane: ReaderRoute;
  readonly stackVisitIds?: readonly number[];
  readonly rootRoute?: ReaderRoute;
}

export function isRetainedReaderOverlayRoute(route: ReaderRoute | ReaderRouteSurfaceKey | undefined): route is ReaderOverlayRoute {
  return route === 'detail' || route === 'downloads';
}

function freezeStackCommand(cmd: ReaderStackCommand): ReaderStackCommand {
  return cmd;
}

export function resolveSettingsSubrouteMotion(
  from: ReaderRouteSurfaceKey,
  to: ReaderRouteSurfaceKey,
): ReaderRouteMotionKind {
  const depthOf = (route: ReaderRouteSurfaceKey): number => {
    if (route === 'settings-home') return 0;
    if (route === 'settings-general' || route === 'settings-backup' || route === 'settings-about') return 1;
    if (route === 'settings-webdav-config' || route === 'settings-licenses') return 2;
    if (route === 'settings-license') return 3;
    return 1;
  };
  const fromDepth = depthOf(from);
  const toDepth = depthOf(to);
  if (toDepth > fromDepth) return 'push';
  if (toDepth < fromDepth) return 'pop';
  return 'tab';
}

export interface ReaderSurfaceTransitionPlanInput {
  readonly transitionId: number;
  readonly generation: number;
  readonly fromRoute: ReaderRouteSurfaceKey;
  readonly fromVisitId: number;
  readonly toRoute: ReaderRouteSurfaceKey;
  readonly toVisitId: number;
  readonly rootRoute: ReaderRouteSurfaceKey;
  readonly motion: ReaderRouteMotionKind;
  readonly animated: boolean;
}

/** Builds a native stack plan for nested stacks (Settings / wide Settings) without outer ReaderRoute coupling. */
export function buildSurfaceTransitionPlan(input: ReaderSurfaceTransitionPlanInput): ReaderTransitionPlan {
  const motion = input.motion;
  let stackCommand: ReaderStackCommand;
  if (input.fromRoute === input.toRoute && input.fromVisitId === input.toVisitId) {
    stackCommand = { kind: 'noop' };
  } else if (motion === 'tab') {
    stackCommand = {
      kind: 'switchTab',
      rootRoute: input.toRoute as ReaderRoute,
      rootVisitId: input.toVisitId,
      animated: input.animated,
    };
  } else if (motion === 'pop') {
    if (input.toRoute === input.rootRoute) {
      stackCommand = {
        kind: 'clearToRoot',
        rootRoute: input.toRoute as ReaderRoute,
        rootVisitId: input.toVisitId,
        animated: input.animated,
        switchesTab: false,
      };
    } else {
      stackCommand = {
        kind: 'pop',
        targetRoute: input.toRoute as ReaderRoute,
        targetVisitId: input.toVisitId,
        popCount: 1,
        animated: input.animated,
      };
    }
  } else {
    stackCommand = {
      kind: 'push',
      route: input.toRoute as ReaderRoute,
      visitId: input.toVisitId,
      animated: input.animated,
    };
  }
  return {
    transitionId: input.transitionId,
    generation: input.generation,
    from: {
      route: input.fromRoute as ReaderRoute,
      visitId: input.fromVisitId,
      lane: input.fromRoute as ReaderRoute,
    },
    to: {
      route: input.toRoute as ReaderRoute,
      visitId: input.toVisitId,
      lane: input.toRoute as ReaderRoute,
    },
    operation: input.fromRoute === input.toRoute && input.fromVisitId === input.toVisitId
      ? 'none' : motion === 'tab' ? 'tab' : motion,
    motion,
    animator: 'native',
    nativeAnimated: input.animated,
    stackCommand,
    recovery: {
      keepRetainedReaderAlive: false,
      restoreVisitId: input.fromVisitId,
      restoreRoute: input.fromRoute as ReaderRoute,
    },
    fromReader: false,
    toReader: false,
    incomingDetail: false,
    returningFromDetail: false,
    incomingOverlay: false,
    returningFromOverlay: false,
    overlayRoute: undefined,
    previousLane: input.fromRoute as ReaderRoute,
  };
}

/** Resolves the native animation motion strictly from the transition plan.
 * Platform operation flags (e.g. nativePop) may never override explicit plan direction. */
export function resolveNativeTransitionMotion(
  plan: ReaderTransitionPlan | undefined,
  fallbackMotion: ReaderRouteMotionKind | 'none',
  switchesTab: boolean = false,
): ReaderRouteMotionKind | 'none' {
  if (switchesTab) return 'tab';
  if (plan !== undefined) {
    if (plan.animator !== 'native' || !plan.nativeAnimated) return 'none';
    return plan.motion;
  }
  return fallbackMotion;
}

/** Rejects late transition callbacks whose transitionId or target visitId no longer matches active state. */
export function admitTransitionCallback(
  active: ActiveTransitionCallbackToken | undefined,
  callbackTransitionId: number,
  callbackVisitId: number,
): boolean {
  if (active === undefined) return false;
  if (callbackTransitionId <= 0 || callbackVisitId <= 0) return false;
  return active.transitionId === callbackTransitionId && active.toVisitId === callbackVisitId;
}

function resolveNativeStackCommand(input: ReaderTransitionPlanInput, animated: boolean): ReaderStackCommand {
  const motion = input.routeMotion;
  if (motion === 'tab') {
    return freezeStackCommand({
      kind: 'switchTab',
      rootRoute: input.toLane,
      rootVisitId: input.toVisitId,
      animated,
    });
  }
  const stack = input.stackVisitIds ?? [];
  if (motion === 'pop') {
    const targetIdx = stack.indexOf(input.toVisitId);
    if (input.rootRoute !== undefined && input.toLane === input.rootRoute) {
      return freezeStackCommand({
        kind: 'clearToRoot',
        rootRoute: input.toLane,
        rootVisitId: input.toVisitId,
        animated,
        switchesTab: false,
      });
    }
    if (targetIdx >= 0 && stack.length - 1 > targetIdx) {
      return freezeStackCommand({
        kind: 'pop',
        targetRoute: input.toLane,
        targetVisitId: input.toVisitId,
        popCount: stack.length - 1 - targetIdx,
        animated,
      });
    }
    return freezeStackCommand({
      kind: 'replace',
      route: input.toLane,
      visitId: input.toVisitId,
      animated,
    });
  }
  return freezeStackCommand({
    kind: 'push',
    route: input.toLane,
    visitId: input.toVisitId,
    animated,
  });
}

export function buildReaderTransitionPlan(input: ReaderTransitionPlanInput): ReaderTransitionPlan {
  const changed = input.fromRoute !== input.toRoute || input.fromVisitId !== input.toVisitId;
  const fromEndpoint: ReaderTransitionEndpoint = {
    route: input.fromRoute,
    visitId: input.fromVisitId,
    lane: input.fromLane,
  };
  const toEndpoint: ReaderTransitionEndpoint = {
    route: input.toRoute,
    visitId: input.toVisitId,
    lane: input.toLane,
  };
  if (!changed) {
    return {
      transitionId: input.transitionId,
      generation: input.generation,
      from: fromEndpoint,
      to: toEndpoint,
      operation: 'none',
      motion: 'none',
      animator: 'none',
      nativeAnimated: false,
      stackCommand: freezeStackCommand({ kind: 'noop' }),
      recovery: {
        keepRetainedReaderAlive: input.readingSessionActive,
        restoreVisitId: input.fromVisitId,
        restoreRoute: input.fromRoute,
      },
      fromReader: input.fromReader,
      toReader: input.toReader,
      incomingDetail: false,
      returningFromDetail: false,
      incomingOverlay: false,
      returningFromOverlay: false,
      overlayRoute: undefined,
      previousLane: input.previousLane,
    };
  }

  const incomingDetail = input.fromReader && input.toRoute === 'detail' &&
    input.routeMotion === 'push' && input.foreground && input.hasReadingBook;
  const incomingDownloads = input.fromReader && input.toRoute === 'downloads' &&
    input.routeMotion === 'push' && input.foreground && input.readingSessionActive;
  const returningFromDetail = input.fromRoute === 'detail' && input.toReader &&
    input.readingSessionActive && input.routeMotion === 'pop' && input.foreground;
  const returningFromDownloads = input.fromRoute === 'downloads' && input.toReader &&
    input.readingSessionActive && input.routeMotion === 'pop' && input.foreground;

  if (incomingDetail || incomingDownloads) {
    const overlayRoute: ReaderOverlayRoute = incomingDownloads ? 'downloads' : 'detail';
    return {
      transitionId: input.transitionId,
      generation: input.generation,
      from: fromEndpoint,
      to: toEndpoint,
      operation: 'push',
      motion: 'push',
      animator: 'readerCover',
      nativeAnimated: false,
      stackCommand: freezeStackCommand({
        kind: 'overlayPush',
        route: overlayRoute,
        visitId: input.toVisitId,
        animated: false,
      }),
      recovery: {
        keepRetainedReaderAlive: true,
        restoreVisitId: input.fromVisitId,
        restoreRoute: input.fromRoute,
      },
      fromReader: input.fromReader,
      toReader: input.toReader,
      incomingDetail,
      returningFromDetail: false,
      incomingOverlay: true,
      returningFromOverlay: false,
      overlayRoute,
      previousLane: input.previousLane,
    };
  }

  if (returningFromDetail || returningFromDownloads) {
    const overlayRoute: ReaderOverlayRoute = returningFromDownloads ? 'downloads' : 'detail';
    return {
      transitionId: input.transitionId,
      generation: input.generation,
      from: fromEndpoint,
      to: toEndpoint,
      operation: 'pop',
      motion: 'pop',
      animator: 'readerCover',
      nativeAnimated: false,
      stackCommand: freezeStackCommand({
        kind: 'overlayPop',
        targetRoute: input.toRoute,
        targetVisitId: input.toVisitId,
        animated: false,
      }),
      recovery: {
        keepRetainedReaderAlive: true,
        restoreVisitId: input.toVisitId,
        restoreRoute: input.toRoute,
      },
      fromReader: input.fromReader,
      toReader: input.toReader,
      incomingDetail: false,
      returningFromDetail,
      incomingOverlay: false,
      returningFromOverlay: true,
      overlayRoute,
      previousLane: input.previousLane,
    };
  }

  const shelfSearch = (input.fromRoute === 'bookshelf' && input.toRoute === 'search') ||
    (input.fromRoute === 'search' && input.toRoute === 'bookshelf');
  const readerChangesHost = !input.fromReader && input.toReader && input.previousLane !== input.toLane;
  const keepLane = shelfSearch || (input.fromReader && input.toReader) || readerChangesHost;
  if (keepLane) {
    return {
      transitionId: input.transitionId,
      generation: input.generation,
      from: fromEndpoint,
      to: toEndpoint,
      operation: 'reveal',
      motion: 'none',
      animator: 'local',
      nativeAnimated: false,
      stackCommand: freezeStackCommand({ kind: 'noop' }),
      recovery: {
        keepRetainedReaderAlive: input.readingSessionActive && input.toReader,
        restoreVisitId: input.fromVisitId,
        restoreRoute: input.fromRoute,
      },
      fromReader: input.fromReader,
      toReader: input.toReader,
      incomingDetail: false,
      returningFromDetail: false,
      incomingOverlay: false,
      returningFromOverlay: false,
      overlayRoute: undefined,
      previousLane: input.previousLane,
    };
  }

  const animated = input.foreground;
  const operation: ReaderTransitionOperation = input.routeMotion === 'tab' ? 'tab' : input.routeMotion;
  return {
    transitionId: input.transitionId,
    generation: input.generation,
    from: fromEndpoint,
    to: toEndpoint,
    operation,
    motion: input.routeMotion,
    animator: 'native',
    nativeAnimated: animated,
    stackCommand: resolveNativeStackCommand(input, animated),
    recovery: {
      keepRetainedReaderAlive: input.readingSessionActive && input.toReader,
      restoreVisitId: input.fromVisitId,
      restoreRoute: input.fromRoute,
    },
    fromReader: input.fromReader,
    toReader: input.toReader,
    incomingDetail: false,
    returningFromDetail: false,
    incomingOverlay: false,
    returningFromOverlay: false,
    overlayRoute: undefined,
    previousLane: input.previousLane,
  };
}
