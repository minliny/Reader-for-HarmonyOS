import { isReaderProductSurfaceEnabled } from './ReaderProductScope';
import type { ReaderRuntimeOwner } from './ReaderRuntimeOwner';
import {
  retainedReaderRoute,
  type DirectoryReturnTarget,
  type ReaderNavigationSnapshot,
  type ReaderRoute,
  type ReaderRouteMotionKind,
  type ReadingOriginRoute,
} from './navigation/ReaderNavigation';
import {
  buildReaderTransitionPlan,
  type ReaderTransitionPlan,
} from './navigation/ReaderTransitionPlan';
import type { SettingsPane } from '../features/settings/presentation/SettingsNavigationItems';

type ExtensionRoute = 'discover' | 'sync';
export type AppSettingsLane = Exclude<SettingsPane, 'general' | 'backup' | 'about'> |
  'settings-general' | 'settings-backup' | 'settings-about' | 'sourceTools';

export interface RouteTransitionContext {
  readonly routeMotion: ReaderRouteMotionKind;
  readonly foreground: boolean;
  readonly readingSessionActive: boolean;
  readonly hasReadingBook: boolean;
  readonly readingOrigin: ReadingOriginRoute;
  readonly currentLane: () => ReaderRoute;
  readonly stackVisitIds?: readonly number[];
  readonly rootRoute?: ReaderRoute;
}

export interface RouteTransitionPlanContext extends RouteTransitionContext {
  readonly targetVisitId?: number;
}

export interface RoutePublication {
  readonly fromReader: boolean;
  readonly toReader: boolean;
  readonly incomingDetail: boolean;
  readonly returningFromDetail: boolean;
  readonly incomingOverlay: boolean;
  readonly returningFromOverlay: boolean;
  readonly previousLane: ReaderRoute;
  readonly paintMotion: ReaderRouteMotionKind | 'none' | undefined;
}

export interface AppExtensionOpeningScope {
  readonly owner: ReaderRuntimeOwner | undefined;
  readonly mounting: number;
  readonly generation: number;
  readonly route: ReaderRoute;
  readonly retired: boolean;
}

export interface AppExtensionOpeningPorts {
  readonly advance: () => void;
  readonly endReading: () => void;
  readonly show: (route: ExtensionRoute, motion: ReaderRouteMotionKind | undefined) => void;
  readonly scope: () => AppExtensionOpeningScope;
  readonly isCurrentOwner: (owner: ReaderRuntimeOwner) => boolean;
  readonly open: (owner: ReaderRuntimeOwner, identity: string, isCurrent: () => boolean) => void;
}

/** Coordinates paint lanes and extension openings while feature journeys own navigation and business state. */
export class AppRouteCoordinator {
  private readerOriginLane: ReaderRoute = 'bookshelf';
  private nextTransitionId: number = 0;

  planTransition(
    from: ReaderRoute,
    directoryTarget: DirectoryReturnTarget,
    fromVisitId: number,
    next: ReaderNavigationSnapshot,
    context: RouteTransitionPlanContext,
  ): ReaderTransitionPlan {
    const changed = next.route !== from || (context.targetVisitId ?? next.visitId ?? fromVisitId) !== fromVisitId;
    const fromReader = retainedReaderRoute(from, directoryTarget) !== undefined;
    const toReader = retainedReaderRoute(next.route, next.directoryReturnTarget) !== undefined;
    const previousLane = changed && !fromReader && toReader ? context.currentLane() : this.readerOriginLane;
    const fromLane = fromReader ? context.readingOrigin : from;
    const toLane = toReader ? context.readingOrigin : next.route;
    const toVisitId = context.targetVisitId ?? next.visitId ?? (fromVisitId + (changed ? 1 : 0));
    const plan = buildReaderTransitionPlan({
      transitionId: ++this.nextTransitionId,
      generation: next.generation,
      fromRoute: from,
      fromVisitId,
      fromLane,
      toRoute: next.route,
      toVisitId,
      toLane,
      toDirectoryTarget: next.directoryReturnTarget,
      fromReader,
      toReader,
      routeMotion: context.routeMotion,
      foreground: context.foreground,
      readingSessionActive: context.readingSessionActive,
      hasReadingBook: context.hasReadingBook,
      previousLane,
      stackVisitIds: context.stackVisitIds,
      rootRoute: context.rootRoute,
    });
    return plan;
  }

  transition(from: ReaderRoute, directoryTarget: DirectoryReturnTarget,
    next: ReaderNavigationSnapshot, context: RouteTransitionContext): RoutePublication {
    const changed = next.route !== from;
    const plan = this.planTransition(from, directoryTarget, 1, next, {
      ...context,
      targetVisitId: changed ? 2 : 1,
    });
    return {
      fromReader: plan.fromReader,
      toReader: plan.toReader,
      incomingDetail: plan.incomingDetail,
      returningFromDetail: plan.returningFromDetail,
      incomingOverlay: plan.incomingOverlay,
      returningFromOverlay: plan.returningFromOverlay,
      previousLane: plan.previousLane,
      paintMotion: changed ? (plan.animator === 'readerCover' ? 'none' : plan.motion) : undefined,
    };
  }

  recordReaderParentLane(transition: RoutePublication, lane: ReaderRoute): boolean {
    if (transition.toReader) this.readerOriginLane = lane;
    return transition.previousLane === lane && !transition.incomingDetail && !transition.returningFromDetail &&
      !transition.incomingOverlay && !transition.returningFromOverlay;
  }

  appLane(route: ReaderRoute, directoryTarget: DirectoryReturnTarget, detailPopping: boolean,
    readingOrigin: ReadingOriginRoute, presentationLane: () => ReaderRoute,
    overlayPoppingRoute?: 'detail' | 'downloads'): ReaderRoute {
    if (detailPopping) return overlayPoppingRoute ?? 'detail';
    if (route === 'search') return 'bookshelf';
    if (retainedReaderRoute(route, directoryTarget) !== undefined) return readingOrigin;
    return presentationLane();
  }

  settingsLane(route: ReaderRoute, pane: SettingsPane | undefined): AppSettingsLane | undefined {
    if (pane === undefined) return undefined;
    if (pane === 'general') return 'settings-general';
    if (pane === 'backup') return 'settings-backup';
    if (pane === 'about') return 'settings-about';
    return route === 'sourceTools' ? 'sourceTools' : pane;
  }

  extensionIdentity(instance: number, mounting: number, generation: number, route: ExtensionRoute): string {
    return JSON.stringify([instance, mounting, generation, route]);
  }

  openExtension(instance: number, route: ExtensionRoute, motion: ReaderRouteMotionKind | undefined,
    ports: AppExtensionOpeningPorts): void {
    if (!isReaderProductSurfaceEnabled(route)) return;
    ports.advance();
    ports.endReading();
    ports.show(route, motion);
    const opening = ports.scope();
    const owner = opening.owner;
    if (owner === undefined) return;
    ports.open(owner, this.extensionIdentity(instance, opening.mounting, opening.generation, route), (): boolean => {
      const current = ports.scope();
      return !current.retired && current.route === route && current.generation === opening.generation &&
        isReaderProductSurfaceEnabled(route) && current.owner === owner && current.mounting === opening.mounting &&
        ports.isCurrentOwner(owner);
    });
  }
}
