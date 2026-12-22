import { appOverlayZIndex } from '../app/navigation/AppOverlayLayerOrder';
import type { ReaderRoute } from '../app/navigation/ReaderNavigation';
import { JsonImportDialog } from '../app/composition/JsonImportDialog';
import { JsonImportPresentation, type JsonImportOpening } from '../app/composition/JsonImportPresentation';
import { ReaderJourneyRecoveryNotices } from '../app/composition/ReaderJourneyRecoveryNotices';
import type { ReaderSourceSwitchActions } from '../app/composition/ReaderSourceSwitchActions';
import { ReaderSourceSwitchSurfaces } from '../app/composition/ReaderSourceSwitchSurfaces';
import { ReaderVmLayoutObserver } from '../app/diagnostics/ReaderVmLayoutObserver';
import {
  BookRemovalDialogHost,
  BookshelfGroupDialog,
  BookshelfImportScene,
} from '../features/bookshelf/ui/BookshelfDialogs';
import type {
  BookRemovalDialogPresentation,
  BookshelfDetailPresentation,
  BookshelfGroupPresentation,
  BookshelfMutationPresentation,
} from '../features/bookshelf/presentation/BookshelfPresentations';
import type { MangaSourceSwitchPresentation } from '../features/manga/presentation/MangaSourceSwitchPresentation';
import type { ReadingEntryPresentation } from '../features/reading/presentation/ReadingEntryPresentation';
import type { SourceSwitchPresentation } from '../features/source/presentation/SourceSwitchPresentation';
import type { ReaderRecoveryView } from '../ui/feedback/ReaderRecoveryView';
import { ReaderTransientToast } from '../ui/feedback/ReaderTransientToast';
import { READER_LAYOUT_DEBUG_BUILD } from '../ui/foundation/ReaderLayoutInvariantSignals';
import { ArkWebExecutionHost, type ArkWebInteractiveBounds } from '../ui/platform/ArkWebExecutionHost';

export interface AppWindowOverlayInput {
  readonly bookRemoval: BookRemovalDialogPresentation;
  readonly webBounds: ArkWebInteractiveBounds | undefined;
  readonly topInset: number;
  readonly route?: ReaderRoute;
  readonly allocateWebToken: () => string;
  readonly onWebBack: (handler: (() => boolean) | undefined, token: string) => void;
  readonly onWebInputCaptured: (captured: boolean, token: string) => void;
}

/** Window peers stay above the complete route input and accessibility boundary. */
@Builder
export function AppWindowOverlays($$: AppWindowOverlayInput) {
  Stack({ alignContent: Alignment.TopStart }) {
    BookRemovalDialogHost({ presentation: $$.bookRemoval });
    if ($$.bookRemoval.opening !== undefined) {
      ReaderTransientToast({ priority: 30, route: $$.route ?? '' });
    }
  }.width('100%').height('100%')
    .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.ALL])
    .hitTestBehavior(HitTestMode.Transparent);
  Stack({ alignContent: Alignment.TopStart }) {
    ArkWebExecutionHost({
      interactiveBounds: $$.webBounds,
      allocateMountToken: $$.allocateWebToken,
      onBackBridge: $$.onWebBack,
      onInputCaptureChange: $$.onWebInputCaptured,
    });
  }.width('100%').height('100%')
    .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.ALL])
    .hitTestBehavior(HitTestMode.Transparent);
}

export interface AppSourceOverlayInput {
  readonly entry: ReadingEntryPresentation;
  readonly source: SourceSwitchPresentation;
  readonly manga: MangaSourceSwitchPresentation;
  readonly actions: ReaderSourceSwitchActions;
  readonly entryPickerAllowed: boolean;
  readonly interactive: boolean;
  readonly consumeTopInset: boolean;
}

export interface AppModalOverlayInput {
  readonly groups: BookshelfGroupPresentation;
  readonly imports: BookshelfMutationPresentation;
  readonly json: JsonImportPresentation;
  readonly expandedLayout: boolean;
  readonly groupInput: () => boolean;
  readonly canRestoreImportFocus: () => boolean;
  readonly canUseJson: () => boolean;
  readonly canRestoreJsonFocus: (opening: JsonImportOpening) => boolean;
}

export interface AppFeedbackOverlayInput {
  readonly detail: BookshelfDetailPresentation;
  readonly messageTopInset: number;
  readonly startupVisible: boolean;
  readonly startup: ReaderRecoveryView;
  readonly interactive: boolean;
  readonly canInteract: () => boolean;
  readonly mangaVisible: boolean;
  readonly canRetryManga: () => boolean;
  readonly firstContentRequired: () => boolean;
  readonly pageInputEnabled: boolean;
}

export interface AppOverlayHostInput {
  readonly route: ReaderRoute;
  readonly requiresHeader: boolean;
  readonly requiredFloatingActions: string[];
  readonly generation: number;
  readonly reduceMotion: boolean;
  readonly topInset: number;
  readonly sourceSwitch: AppSourceOverlayInput;
  readonly modals: AppModalOverlayInput;
  readonly feedback: AppFeedbackOverlayInput;
}

/** Keeps source switching, modal focus, and short feedback in the existing root stacking order. */
@Builder
export function AppOverlayHost($$: AppOverlayHostInput) {
  Stack({ alignContent: Alignment.TopStart }) {
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderSourceSwitchSurfaces({
        reading: $$.sourceSwitch.entry, source: $$.sourceSwitch.source, manga: $$.sourceSwitch.manga,
        entryPickerAllowed: $$.sourceSwitch.entryPickerAllowed,
        interactive: $$.sourceSwitch.interactive, reduceMotion: $$.reduceMotion,
        consumeTopInset: $$.sourceSwitch.consumeTopInset, actions: $$.sourceSwitch.actions,
      });
    }.width('100%').height('100%')
      .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.ALL])
      .zIndex(appOverlayZIndex('sourceSwitch'))
      .hitTestBehavior(HitTestMode.Transparent);
    Stack({ alignContent: Alignment.TopStart }) {
      if ($$.route === 'bookshelf' || $$.route === 'bookshelfMultiSelect' || $$.route === 'detail' || $$.route === 'reading') {
        BookshelfGroupDialog({ presentation: $$.modals.groups, isInputAllowed: $$.modals.groupInput });
      }
    }.width('100%').height('100%')
      .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.ALL])
      .zIndex(appOverlayZIndex('bookshelfGroup'))
      .hitTestBehavior(HitTestMode.Transparent);
    Stack({ alignContent: Alignment.TopStart }) {
      if ($$.route === 'bookshelf') {
        BookshelfImportScene({ presentation: $$.modals.imports, navigation: $$.generation,
          reduceMotion: $$.reduceMotion, canRestoreFocus: $$.modals.canRestoreImportFocus });
      }
    }.width('100%').height('100%')
      .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.ALL])
      .zIndex(appOverlayZIndex('bookshelfImport'))
      .hitTestBehavior(HitTestMode.Transparent);
    Stack({ alignContent: Alignment.TopStart }) {
      if ($$.modals.json.opening !== undefined) {
        ForEach([$$.modals.json.opening], (opening: JsonImportOpening): void => {
          JsonImportDialog({
            title: opening.title, description: opening.description, expandedLayout: $$.modals.expandedLayout,
            openingId: opening.id,
            captureFocusReturn: () => $$.modals.json.captureFocusReturn(opening.id, (): boolean =>
              $$.modals.canRestoreJsonFocus(opening)),
            isInputAllowed: (): boolean => $$.modals.canUseJson() && $$.modals.json.isOpeningCurrent(opening.id),
            onDismiss: (): void => $$.modals.json.dismiss(opening.id),
            onSelectLocal: (): void => {
              if ($$.modals.canUseJson() && $$.modals.json.opening?.id === opening.id) $$.modals.json.submit(opening.id);
            },
            onImportOnline: (url: string): void => {
              if ($$.modals.canUseJson() && $$.modals.json.opening?.id === opening.id) $$.modals.json.submit(opening.id, url);
            },
          });
        }, (opening: JsonImportOpening): string => opening.id.toString());
      }
    }.width('100%').height('100%')
      .ignoreLayoutSafeArea([LayoutSafeAreaType.SYSTEM], [LayoutSafeAreaEdge.ALL])
      .zIndex(appOverlayZIndex('jsonImport'))
      .hitTestBehavior(HitTestMode.Transparent);
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderJourneyRecoveryNotices({
        reading: $$.sourceSwitch.entry, detail: $$.feedback.detail, topInset: $$.feedback.messageTopInset,
        startupRecoveryVisible: $$.feedback.startupVisible, startupRecovery: $$.feedback.startup,
        interactive: $$.feedback.interactive, canInteract: $$.feedback.canInteract,
        mangaRecoveryVisible: $$.feedback.mangaVisible,
        mangaRecovery: $$.sourceSwitch.source.mangaRecovery,
        mangaRecoveryActionLabel: $$.sourceSwitch.source.mangaRecoveryActionLabel,
        mangaRecoverySecondaryActionLabel: $$.sourceSwitch.source.mangaRecoverySecondaryActionLabel,
        mangaRecoveryBusy: $$.sourceSwitch.source.mangaRecoveryBusy,
        mangaRecoverySecondaryBusy: $$.sourceSwitch.source.mangaRecoverySecondaryBusy,
        onMangaRecovery: (generation: number): void => {
          if ($$.feedback.canRetryManga()) $$.sourceSwitch.source.retryMangaRecovery(generation);
        },
        onMangaRecoverySecondary: (generation: number): void => {
          if ($$.feedback.canRetryManga()) $$.sourceSwitch.source.replayMangaRecovery(generation);
        },
      });
      if (typeof READER_LAYOUT_DEBUG_BUILD === 'boolean' && READER_LAYOUT_DEBUG_BUILD) {
        ReaderVmLayoutObserver({ route: $$.route, requiresHeader: $$.requiresHeader,
          requiredFloatingActions: $$.requiredFloatingActions,
          requiresControl: $$.route === 'bookshelf' || $$.route === 'detail',
          requiresFirstContent: $$.feedback.firstContentRequired(),
          mainInputEnabled: $$.feedback.pageInputEnabled });
      }
    }
    .width('100%').height('100%').padding({ top: $$.topInset })
    .zIndex(appOverlayZIndex('feedback')).hitTestBehavior(HitTestMode.Transparent);
    Stack({ alignContent: Alignment.TopStart }) {
      ReaderTransientToast({ route: $$.route })
    }
    .width('100%').height('100%').padding({ top: $$.topInset })
    .zIndex(appOverlayZIndex('toast')).hitTestBehavior(HitTestMode.None);
  }.width('100%').height('100%').zIndex(2).hitTestBehavior(HitTestMode.Transparent);
}
