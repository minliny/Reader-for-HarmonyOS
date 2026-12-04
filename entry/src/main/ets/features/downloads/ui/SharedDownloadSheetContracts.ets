import type { ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { ReaderEditableTarget } from '../../../ui/layout/ReaderEditableTarget';
import type { ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import type { SharedDownloadExpectedChapter } from '../application/SharedDownloadCoordinator';
import type { SharedDownloadRangeDraft } from '../application/SharedDownloadRangeDraft';
import type {
  DownloadBookView,
  DownloadStoragePolicyView,
  DownloadStorageSummary,
  SharedDownloadFilters,
} from '../presentation/SharedDownloadProjection';
import type { SharedDownloadUiIntent } from '../presentation/SharedDownloadUiContract';
import type { DownloadChoice, SharedDownloadFilterField, SharedDownloadFrameView } from './SharedDownloadBookList';
import { openSharedDownloadRangeDraft } from '../application/SharedDownloadRangeDraft';
import { DOWNLOAD_VISUAL } from './SharedDownloadVisualSpec';

export interface SharedDownloadSheetFacts {
  readonly appForeground: () => boolean;
  readonly appearancePreferences: () => ReaderNavigationPreferences;
  readonly batchRecovery: () => ReaderRecoveryView;
  readonly books: () => DownloadBookView[];
  readonly covered: () => boolean;
  readonly loading: () => boolean;
  readonly reduceMotion: () => boolean;
  readonly systemScheme: () => string;
  readonly storagePolicy: () => DownloadStoragePolicyView | undefined;
  readonly storagePolicyBusy: () => boolean;
  readonly storageSummary: () => DownloadStorageSummary;
  readonly storageCleanupBusy: () => boolean;
}

export interface SharedDownloadModal {
  readonly sheet: () => string;
  readonly confirmation: () => string;
}

/** Native BuilderParam callbacks close over the mounted lexical page. */
export interface SharedDownloadSheetSlots {
  readonly operationsHeader: (opening: number) => void;
  readonly operationsBody: (opening: number) => void;
  readonly editingSheetContent: (opening: number) => void;
  readonly storageCleanupIcon: () => void;
  readonly confirmationSurface: (opening: number, width: number, height: number) => void;
  readonly confirmationBody: (opening: number, viewportHeight: number) => void;
}

export interface SharedDownloadSheetBooks {
  readonly detail: () => DownloadBookView | undefined;
  readonly visibleSelectedBooks: () => DownloadBookView[];
  readonly retireSearchInput: () => void;
  readonly retireEmptyBookSelection: () => void;
  readonly deferSelectionCloseAfterRemoval: () => void;
  readonly sourceChoices: () => DownloadChoice[];
  readonly sortChoices: () => DownloadChoice[];
  readonly stateChoices: () => DownloadChoice[];
}

export interface SharedDownloadSheetChapters {
  readonly selectedCount: () => number;
  readonly invalidateReadingHandoff: () => void;
  readonly selectionProofs: () => SharedDownloadExpectedChapter[];
}

export interface SharedDownloadSheetsView {
  readonly frame: SharedDownloadFrameView;
  readonly input: SharedDownloadSheetFacts;
  readonly books: SharedDownloadSheetBooks;
  readonly chapters: SharedDownloadSheetChapters;
  readonly modal: SharedDownloadModal;
  readonly sheetSlots: SharedDownloadSheetSlots;
  readonly setSheet: (kind: string) => void;
  readonly setConfirmation: (kind: string) => void;
  readonly filters: () => SharedDownloadFilters;
  readonly setFilter: (field: SharedDownloadFilterField, value: string) => void;
  readonly measurementGeneration: () => number;
  readonly onRefreshBatchRecovery: (generation: number) => void;
  readonly onIntent: (intent: SharedDownloadUiIntent) => void;
}

@Observed
export class SharedDownloadSheetsPaint {
  @Track filterSourceOptions: DownloadChoice[] = [];
  @Track actionBookKeys: string[] = [];
  @Track actionChapters: SharedDownloadExpectedChapter[] = [];
  @Track rangeDraft: SharedDownloadRangeDraft = openSharedDownloadRangeDraft();
  @Track rangeBookOptions: DownloadChoice[] = [];
  @Track sheetTitleMeasuredHeight: number = DOWNLOAD_VISUAL.sheetTitleHeight;
  @Track operationsHeaderMeasuredHeight: number = 0;
  @Track dialogActionsMeasuredHeight: number = DOWNLOAD_VISUAL.buttonHeight;
  @Track sheetFooterMeasuredHeight: number = DOWNLOAD_VISUAL.buttonHeight + DOWNLOAD_VISUAL.sheetFooterTop + DOWNLOAD_VISUAL.sheetFooterBottom + DOWNLOAD_VISUAL.borderWidth;
  @Track sheetExitPending: boolean = false;
  @Track sheetOpeningGeneration: number = 0;
  @Track confirmationGeneration: number = 0;
}

/** Narrow host contract implemented by SharedDownloadSheetsOwner for extracted sheet views. */
export interface SharedDownloadSheetHost {
  readonly view: SharedDownloadSheetsView;
  readonly paint: () => SharedDownloadSheetsPaint;
  readonly rangeStartController: TextInputController;
  readonly rangeEndController: TextInputController;
  readonly rangeStartTarget: ReaderEditableTarget;
  readonly rangeEndTarget: ReaderEditableTarget;
  modalBlocking(): boolean;
  sheetOpeningIsCurrent(opening: number): boolean;
  confirmationIsCurrent(opening: number, generation: number): boolean;
  operationsActions(): ReaderMenuActionView[];
  performOperationsAction(id: string, ownerGeneration: number, opening: number): void;
  sourceFilterLabel(): string;
  limitLabels(): string[];
  dayLabels(): string[];
  limitIndex(): number;
  daysIndex(): number;
  changeStoragePolicy(opening: number, kind: 'capacity' | 'expiry', value: string): void;
  storageSelectWidth(): number;
  storageCleanupAvailable(): boolean;
  storageCleanLabel(): string;
  openStorageCleanup(generation?: number, opening?: number): void;
  confirmStorageCleanup(generation?: number): void;
  availableRangeBooks(): DownloadChoice[];
  resetRangeDraft(bookKey: string): void;
  selectRangeChoice(choice: string): void;
  updateRangeBound(value: string, start: boolean, opening: number, revision: number): void;
  rangeBook(): DownloadBookView | undefined;
  rangeHintMessage(): string;
  rangeValidationError(): string;
  mountRangeEditing(start: boolean, opening: number, revision: number): void;
  rangeInputId(start: boolean, opening: number, revision: number): string;
  dialogChromeHeight(): number;
  confirmationTitle(): string;
  confirmationCopy(): string;
  confirmationActionAvailable(): boolean;
  confirmationAreaHandler(opening: number, presentation: number): (_old: Area, area: Area) => void;
  sheetAreaHandler(slot: 'title' | 'footer' | 'operations-header', opening: number): (_old: Area, area: Area) => void;
  sendAction(action: 'download' | 'pause' | 'cancel' | 'deleteLocal' | 'cleanup'): void;
}

export interface SharedDownloadSheetHostSlot {
  readonly owner: SharedDownloadSheetHost;
}
