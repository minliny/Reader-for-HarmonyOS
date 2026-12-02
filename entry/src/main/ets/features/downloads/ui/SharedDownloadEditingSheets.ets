import { MESSAGE_BODY, MESSAGE_TITLE } from '../../../ui/foundation/ReaderMessageStyle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { readerScaledControlHeight, readerSurfaceMaxHeight } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { TOK_BORDER_W, TOK_SPACE_SM } from '../../../ui/foundation/ReaderTokens';
import { TYPE_APP_ROW_LABEL, TYPE_DOWNLOAD_BODY, readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderChoiceRow } from '../../../ui/controls/ReaderChoiceRow';
import { ReaderInlineSelect } from '../../../ui/controls/ReaderInlineSelect';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { ReaderEditableInputModifier } from '../../../ui/layout/ReaderEditableTarget';
import { ReaderActionMenuSurface } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { resolveSheetSpec } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import type { DownloadBookView } from '../presentation/SharedDownloadProjection';
import { formatDownloadStorageBytes } from '../presentation/SharedDownloadProjection';
import {
  TYPE_DOWNLOAD_CONTROL,
  TYPE_DOWNLOAD_META,
  TYPE_DOWNLOAD_META_LINE,
  TYPE_DOWNLOAD_RANGE_HINT,
  TYPE_DOWNLOAD_STORAGE_TOTAL,
  TYPE_DOWNLOAD_STORAGE_VALUE,
} from './DownloadTypography';
import {
  SharedDownloadActionButton,
  sharedDownloadFocusKey,
  sharedDownloadSelectWidth,
  type DownloadChoice,
} from './SharedDownloadBookList';
import type { SharedDownloadSheetHost, SharedDownloadSheetHostSlot } from './SharedDownloadSheetContracts';
import { DOWNLOAD_VISUAL, downloadVisualColor } from './SharedDownloadVisualSpec';

export interface DownloadFilterSheetInput {
  readonly opening: number;
}

@Builder
export function DownloadFilterSheet(owner: SharedDownloadSheetHost, input: DownloadFilterSheetInput) {
  Row({ space: DOWNLOAD_VISUAL.settingsGap }) {
    Text('下载状态').fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
      .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp)).halfLeading(true)
      .fontColor(downloadVisualColor('ink', owner.view.frame.scheme())).layoutWeight(1);
    ReaderInlineSelect({ reduceMotion: owner.view.input.reduceMotion(),
      value: owner.view.books.stateChoices().find((choice: DownloadChoice): boolean => choice.id === owner.view.filters().state)?.label ?? '全部状态',
      options: owner.view.books.stateChoices().map((choice: DownloadChoice): string => choice.label),
      selectedIndex: Math.max(0, owner.view.books.stateChoices().findIndex((choice: DownloadChoice): boolean => choice.id === owner.view.filters().state)),
      controlWidth: sharedDownloadSelectWidth(owner.view.frame, owner.view.books.stateChoices().find((choice: DownloadChoice): boolean => choice.id === owner.view.filters().state)?.label ?? '全部状态', DOWNLOAD_VISUAL.settingsSelectMaxWidth, '下载状态'),
      onSelect: (_index: number, value: string): void => {
        if (!owner.sheetOpeningIsCurrent(input.opening) || owner.view.modal.sheet() !== 'filter') return;
        const choice = owner.view.books.stateChoices().find((option: DownloadChoice): boolean => option.label === value);
        if (choice === undefined) return;
        owner.view.setFilter('state', choice.id);
      },
    });
  }.width('100%').constraintSize({ minHeight: DOWNLOAD_VISUAL.settingsHeight })
    .border({ width: { bottom: DOWNLOAD_VISUAL.borderWidth }, color: downloadVisualColor('line', owner.view.frame.scheme()) });
  Row({ space: DOWNLOAD_VISUAL.settingsGap }) {
    Text('书源').fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
      .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp)).halfLeading(true)
      .fontColor(downloadVisualColor('ink', owner.view.frame.scheme())).layoutWeight(1);
    ReaderInlineSelect({ reduceMotion: owner.view.input.reduceMotion(),
      value: owner.sourceFilterLabel(),
      menuKind: 'source',
      options: owner.paint().filterSourceOptions.map((choice: DownloadChoice): string => choice.label),
      selectedIndex: Math.max(0, owner.paint().filterSourceOptions.findIndex((choice: DownloadChoice): boolean => choice.id === owner.view.filters().sourceId)),
      controlWidth: sharedDownloadSelectWidth(owner.view.frame, owner.sourceFilterLabel(), DOWNLOAD_VISUAL.settingsSelectMaxWidth, '书源'),
      onSelect: (_index: number, value: string): void => {
        if (!owner.sheetOpeningIsCurrent(input.opening) || owner.view.modal.sheet() !== 'filter') return;
        const choice = owner.paint().filterSourceOptions.find((option: DownloadChoice): boolean => option.label === value);
        if (choice === undefined || (choice.id !== 'all' &&
          !owner.view.input.books().some((book: DownloadBookView): boolean => book.sourceId === choice.id))) return;
        owner.view.setFilter('sourceId', choice.id);
      },
    });
  }.width('100%').constraintSize({ minHeight: DOWNLOAD_VISUAL.settingsHeight })
    .border({ width: { bottom: DOWNLOAD_VISUAL.borderWidth }, color: downloadVisualColor('line', owner.view.frame.scheme()) });
}

@Builder
export function DownloadSortSheet($$: SharedDownloadSheetHostSlot) {
  ForEach($$.owner.view.books.sortChoices(), (choice: DownloadChoice) => {
    DownloadChoiceRow($$.owner, { optionId: choice.id, label: choice.label, selected: (): boolean => $$.owner.view.filters().sort === choice.id, action: (): void => { $$.owner.view.setFilter('sort', choice.id); }, ownerGeneration: $$.owner.view.frame.mount.presentationGeneration(), sheetId: $$.owner.view.modal.sheet(), sheetGeneration: $$.owner.paint().sheetOpeningGeneration });
  }, (choice: DownloadChoice): string => choice.id);
}

export interface DownloadChoiceRowInput {
  readonly optionId: string;
  readonly label: string;
  readonly selected: () => boolean;
  readonly action: () => void;
  readonly ownerGeneration: number;
  readonly sheetId: string;
  readonly sheetGeneration: number;
}

@Builder
export function DownloadChoiceRow(owner: SharedDownloadSheetHost, input: DownloadChoiceRowInput) {
  ReaderChoiceRow({ specId: 'download-radio', optionId: input.optionId, label: input.label, selected: input.selected(), scheme: owner.view.frame.scheme(),
    groupId: `shared-download-${input.sheetId}-${input.sheetGeneration}`,
    onChoose: (id: string): void => {
      if (id === input.optionId && owner.view.frame.presentationIsCurrent(input.ownerGeneration) &&
        input.sheetId === owner.view.modal.sheet() && owner.sheetOpeningIsCurrent(input.sheetGeneration)) input.action();
    } });
}

export interface DownloadOperationsSheetInput {
  readonly ownerGeneration: number;
  readonly opening: number;
}

@Builder
export function DownloadOperationsSheet(owner: SharedDownloadSheetHost, input: DownloadOperationsSheetInput) {
  ReaderActionMenuSurface({ variant: 'grouped', actions: owner.operationsActions(), scheme: owner.view.frame.scheme() === 'night' ? 'night' : 'day',
    actionIdPrefix: 'reader-download:sheet-action:',
    onAction: (id: string): void => owner.performOperationsAction(id, input.ownerGeneration, input.opening) });
}

export interface DownloadSettingsSheetInput {
  readonly opening: number;
}

@Builder
export function DownloadSettingsSheet(owner: SharedDownloadSheetHost, input: DownloadSettingsSheetInput) {
  DownloadStorageSummaryContent({ owner });
  Column({ space: 0 }) {
    Text('自动保存设置').width('100%').fontFamily(TYPE_DOWNLOAD_META_LINE.fontFamily).fontWeight(TYPE_DOWNLOAD_META_LINE.fontWeight)
      .fontSize(TYPE_DOWNLOAD_META_LINE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META_LINE.lineHeightFp, TYPE_DOWNLOAD_META_LINE.fontSizeFp)).halfLeading(true)
      .fontColor(downloadVisualColor('muted', owner.view.frame.scheme()))
      .margin({ top: DOWNLOAD_VISUAL.storageSettingsTitleTop });
    Row({ space: DOWNLOAD_VISUAL.storageSettingsGap }) {
      Text('空间上限').layoutWeight(1).fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
        .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp)).halfLeading(true)
        .fontColor(downloadVisualColor('ink', owner.view.frame.scheme()));
      ReaderInlineSelect({ reduceMotion: owner.view.input.reduceMotion(),
        value: owner.limitLabels()[owner.limitIndex()] ?? '暂不可用',
        options: owner.limitLabels(),
        selectedIndex: owner.limitIndex(),
        controlWidth: owner.storageSelectWidth(),
        actionEnabled: owner.view.input.storagePolicy() !== undefined && !owner.view.input.storagePolicyBusy(),
        onSelect: (_index: number, value: string): void => owner.changeStoragePolicy(input.opening, 'capacity', value),
      });
    }.width('100%').constraintSize({ minHeight: DOWNLOAD_VISUAL.storageSettingsHeight })
      .border({ width: { bottom: DOWNLOAD_VISUAL.borderWidth }, color: downloadVisualColor('line', owner.view.frame.scheme()) });
    Row({ space: DOWNLOAD_VISUAL.storageSettingsGap }) {
      Text('多久未阅读后清理').layoutWeight(1).fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
        .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp)).halfLeading(true)
        .fontColor(downloadVisualColor('ink', owner.view.frame.scheme()));
      ReaderInlineSelect({ reduceMotion: owner.view.input.reduceMotion(),
        value: owner.dayLabels()[owner.daysIndex()] ?? '暂不可用',
        options: owner.dayLabels(),
        selectedIndex: owner.daysIndex(),
        controlWidth: owner.storageSelectWidth(),
        actionEnabled: owner.view.input.storagePolicy() !== undefined && !owner.view.input.storagePolicyBusy(),
        onSelect: (_index: number, value: string): void => owner.changeStoragePolicy(input.opening, 'expiry', value),
      });
    }.width('100%').constraintSize({ minHeight: DOWNLOAD_VISUAL.storageSettingsHeight })
      .border({ width: { bottom: DOWNLOAD_VISUAL.borderWidth }, color: downloadVisualColor('line', owner.view.frame.scheme()) });
  }.width('100%').border({ width: { top: DOWNLOAD_VISUAL.borderWidth }, color: downloadVisualColor('line', owner.view.frame.scheme()) });
}

@Builder
export function DownloadStorageSummaryContent($$: SharedDownloadSheetHostSlot) {
  // Empty native Text has a different fallback baseline from Chromium.
  // Preserve the same numeric actor and the approved empty line box.
  Flex({ direction: FlexDirection.Row, alignItems: formatDownloadStorageBytes($$.owner.view.input.storageSummary().totalBytes).length === 0 ? ItemAlign.Start : ItemAlign.Baseline }) {
    Text('已下载内容').layoutWeight(1).fontFamily(TYPE_DOWNLOAD_BODY.fontFamily).fontWeight(TYPE_DOWNLOAD_BODY.fontWeight)
      .fontSize(TYPE_DOWNLOAD_BODY.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_BODY.lineHeightFp, TYPE_DOWNLOAD_BODY.fontSizeFp)).halfLeading(true)
      .fontColor(downloadVisualColor('ink', $$.owner.view.frame.scheme())).margin({ right: DOWNLOAD_VISUAL.storageSummaryGap,
        top: formatDownloadStorageBytes($$.owner.view.input.storageSummary().totalBytes).length === 0 ? DOWNLOAD_VISUAL.storageUnknownSummaryLabelTop * $$.owner.view.frame.fontScale() : 0 });
    Text(formatDownloadStorageBytes($$.owner.view.input.storageSummary().totalBytes))
      .fontFeature('"tnum" 1')
      .fontFamily(TYPE_DOWNLOAD_STORAGE_TOTAL.fontFamily).fontWeight(TYPE_DOWNLOAD_STORAGE_TOTAL.fontWeight)
      .fontSize(TYPE_DOWNLOAD_STORAGE_TOTAL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_STORAGE_TOTAL.lineHeightFp, TYPE_DOWNLOAD_STORAGE_TOTAL.fontSizeFp)).halfLeading(true)
      .constraintSize({ minHeight: (TYPE_DOWNLOAD_STORAGE_TOTAL.lineHeightFp as number) * $$.owner.view.frame.fontScale() })
      .fontColor(downloadVisualColor('ink', $$.owner.view.frame.scheme())).textAlign(TextAlign.End);
  }.width('100%').constraintSize({ minHeight: formatDownloadStorageBytes($$.owner.view.input.storageSummary().totalBytes).length === 0 ?
    DOWNLOAD_VISUAL.storageUnknownSummaryMinHeight * $$.owner.view.frame.fontScale() : 0 });
  Column({ space: DOWNLOAD_VISUAL.storageBreakdownGap }) {
    DownloadStorageRetentionRow($$.owner, { label: '保留下载', caption: '长期保留，仅手动删除', bytes: (): number | undefined => $$.owner.view.input.storageSummary().retainedBytes });
    DownloadStorageRetentionRow($$.owner, { label: '自动保存', caption: '阅读时保存，按设置自动清理', bytes: (): number | undefined => $$.owner.view.input.storageSummary().automaticBytes });
  }.width('100%').margin({ top: DOWNLOAD_VISUAL.storageBreakdownTop });
  Row({ space: DOWNLOAD_VISUAL.storageFreeGap }) {
    Text('设备可用空间').layoutWeight(1).fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(TYPE_DOWNLOAD_META.fontWeight)
      .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
      .fontColor(downloadVisualColor('muted', $$.owner.view.frame.scheme()));
    Text(formatDownloadStorageBytes($$.owner.view.input.storageSummary().availableBytes))
      .fontFeature('"tnum" 1')
      .fontFamily(TYPE_DOWNLOAD_META.fontFamily).fontWeight(TYPE_DOWNLOAD_META.fontWeight)
      .fontSize(TYPE_DOWNLOAD_META.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META.lineHeightFp, TYPE_DOWNLOAD_META.fontSizeFp)).halfLeading(true)
      .constraintSize({ minHeight: (TYPE_DOWNLOAD_META.lineHeightFp as number) * $$.owner.view.frame.fontScale() })
      .fontColor(downloadVisualColor('muted', $$.owner.view.frame.scheme())).textAlign(TextAlign.End);
  }.width('100%').margin({ top: DOWNLOAD_VISUAL.storageFreeTop, bottom: DOWNLOAD_VISUAL.storageFreeBottom });
}

export interface DownloadStorageRetentionRowInput {
  readonly label: string;
  readonly caption: string;
  readonly bytes: () => number | undefined;
}

@Builder
export function DownloadStorageRetentionRow(owner: SharedDownloadSheetHost, input: DownloadStorageRetentionRowInput) {
  Row({ space: DOWNLOAD_VISUAL.storageRowGap }) {
    Column({ space: DOWNLOAD_VISUAL.storageCaptionGap }) {
      Text(input.label).width('100%').fontFamily(TYPE_DOWNLOAD_BODY.fontFamily).fontWeight(TYPE_DOWNLOAD_BODY.fontWeight)
        .fontSize(TYPE_DOWNLOAD_BODY.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_BODY.lineHeightFp, TYPE_DOWNLOAD_BODY.fontSizeFp)).halfLeading(true)
        .fontColor(downloadVisualColor('ink', owner.view.frame.scheme()));
      Text(input.caption).width('100%').fontFamily(TYPE_DOWNLOAD_META_LINE.fontFamily).fontWeight(TYPE_DOWNLOAD_META_LINE.fontWeight)
        .fontSize(TYPE_DOWNLOAD_META_LINE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_META_LINE.lineHeightFp, TYPE_DOWNLOAD_META_LINE.fontSizeFp)).halfLeading(true)
        .fontColor(downloadVisualColor('muted', owner.view.frame.scheme()));
    }.layoutWeight(1);
    Text(formatDownloadStorageBytes(input.bytes()))
      .fontFeature('"tnum" 1')
      .fontFamily(TYPE_DOWNLOAD_STORAGE_VALUE.fontFamily).fontWeight(TYPE_DOWNLOAD_STORAGE_VALUE.fontWeight)
      .fontSize(TYPE_DOWNLOAD_STORAGE_VALUE.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_STORAGE_VALUE.lineHeightFp, TYPE_DOWNLOAD_STORAGE_VALUE.fontSizeFp)).halfLeading(true)
      .constraintSize({ minHeight: (TYPE_DOWNLOAD_STORAGE_VALUE.lineHeightFp as number) * owner.view.frame.fontScale() })
      .fontColor(downloadVisualColor('ink', owner.view.frame.scheme())).textAlign(TextAlign.End);
  }.width('100%').alignItems(VerticalAlign.Top);
}

export interface DownloadClearStorageButtonInput {
  readonly ownerGeneration: number;
  readonly opening: number;
}

@Builder
export function DownloadClearStorageButton(owner: SharedDownloadSheetHost, input: DownloadClearStorageButtonInput) {
  ReaderButton({ scheme: owner.view.frame.scheme(), variant: 'tonal', visualSize: 'large', layout: 'full',
    label: owner.storageCleanLabel(), focusId: sharedDownloadFocusKey('storage-clean'), actionEnabled: owner.storageCleanupAvailable(),
    leading: (): void => owner.view.sheetSlots.storageCleanupIcon(),
    onAction: (): void => owner.openStorageCleanup(input.ownerGeneration, input.opening) });
}

export interface DownloadRangeSheetInput {
  readonly opening: number;
}

@Builder
export function DownloadRangeSheet(owner: SharedDownloadSheetHost, input: DownloadRangeSheetInput) {
  if (owner.paint().actionBookKeys.length > 1) {
    ReaderInlineSelect({ reduceMotion: owner.view.input.reduceMotion(),
      value: owner.availableRangeBooks().find((choice: DownloadChoice): boolean => choice.id === owner.paint().rangeDraft.bookKey)?.label ?? '',
      options: owner.availableRangeBooks().map((choice: DownloadChoice): string => choice.label),
      selectedIndex: Math.max(0, owner.availableRangeBooks().findIndex((choice: DownloadChoice): boolean => choice.id === owner.paint().rangeDraft.bookKey)),
      controlWidth: 0,
      onSelect: (_index: number, value: string): void => {
        if (!owner.sheetOpeningIsCurrent(input.opening) || owner.view.modal.sheet() !== 'range') return;
        const choice = owner.availableRangeBooks().find((option: DownloadChoice): boolean => option.label === value);
        if (choice !== undefined && choice.id !== owner.paint().rangeDraft.bookKey) owner.resetRangeDraft(choice.id);
      },
    }).width('100%').margin({ bottom: DOWNLOAD_VISUAL.rangeBookBottom });
  }
  DownloadChoiceRow(owner, { optionId: 'all', label: '全部章节', selected: (): boolean => owner.paint().rangeDraft.choice === 'all', action: (): void => owner.selectRangeChoice('all'), ownerGeneration: owner.view.frame.mount.presentationGeneration(), sheetId: owner.view.modal.sheet(), sheetGeneration: owner.paint().sheetOpeningGeneration });
  DownloadChoiceRow(owner, { optionId: 'forward', label: '从当前章节往后', selected: (): boolean => owner.paint().rangeDraft.choice === 'forward', action: (): void => owner.selectRangeChoice('forward'), ownerGeneration: owner.view.frame.mount.presentationGeneration(), sheetId: owner.view.modal.sheet(), sheetGeneration: owner.paint().sheetOpeningGeneration });
  if (owner.paint().rangeDraft.choice === 'forward' && owner.rangeHintMessage().length > 0) {
    Text(owner.rangeHintMessage())
      .fontFamily(TYPE_DOWNLOAD_RANGE_HINT.fontFamily)
      .fontWeight(TYPE_DOWNLOAD_RANGE_HINT.fontWeight)
      .fontSize(TYPE_DOWNLOAD_RANGE_HINT.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_RANGE_HINT.lineHeightFp, TYPE_DOWNLOAD_RANGE_HINT.fontSizeFp))
      .halfLeading(true)
      .fontColor(downloadVisualColor('muted', owner.view.frame.scheme()))
      .width('100%')
      .margin({ top: 4, bottom: 4 });
  }
  DownloadChoiceRow(owner, { optionId: 'custom', label: '选择章节范围', selected: (): boolean => owner.paint().rangeDraft.choice === 'custom', action: (): void => owner.selectRangeChoice('custom'), ownerGeneration: owner.view.frame.mount.presentationGeneration(), sheetId: owner.view.modal.sheet(), sheetGeneration: owner.paint().sheetOpeningGeneration });
  if (owner.paint().rangeDraft.choice === 'custom') {
    ForEach([owner.paint().rangeDraft.revision], (revision: number): void => { DownloadRangeInputs(owner, { opening: input.opening, revision: revision }); },
      (revision: number): string => revision.toString());
    if (owner.rangeHintMessage().length > 0) {
      Text(owner.rangeHintMessage())
        .fontFamily(TYPE_DOWNLOAD_RANGE_HINT.fontFamily)
        .fontWeight(TYPE_DOWNLOAD_RANGE_HINT.fontWeight)
        .fontSize(TYPE_DOWNLOAD_RANGE_HINT.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_RANGE_HINT.lineHeightFp, TYPE_DOWNLOAD_RANGE_HINT.fontSizeFp))
        .halfLeading(true)
        .fontColor(downloadVisualColor('muted', owner.view.frame.scheme()))
        .width('100%')
        .margin({ top: 6 });
    }
    if (owner.rangeValidationError().length > 0) {
      Text(owner.rangeValidationError())
        .fontFamily(TYPE_DOWNLOAD_RANGE_HINT.fontFamily)
        .fontWeight(TYPE_DOWNLOAD_RANGE_HINT.fontWeight)
        .fontSize(TYPE_DOWNLOAD_RANGE_HINT.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_RANGE_HINT.lineHeightFp, TYPE_DOWNLOAD_RANGE_HINT.fontSizeFp))
        .halfLeading(true)
        .fontColor(downloadVisualColor('danger', owner.view.frame.scheme()))
        .width('100%')
        .margin({ top: 4 });
    }
    if (owner.paint().rangeDraft.catalogChanged) {
      ForEach([owner.paint().rangeDraft.revision], (revision: number): void => {
        ReaderPageState({ title: '目录已更新', message: '目录已变化，请按当前目录重新填写下载范围。',
          padded: false, actionLabel: '重新填写', actionEnabled: owner.rangeBook()?.projectionStatus === 'ready',
          onAction: (): void => {
            if (owner.sheetOpeningIsCurrent(input.opening) && owner.view.modal.sheet() === 'range' && owner.paint().rangeDraft.choice === 'custom' &&
              revision === owner.paint().rangeDraft.revision && owner.paint().rangeDraft.catalogChanged &&
              owner.rangeBook()?.projectionStatus === 'ready') owner.resetRangeDraft(owner.paint().rangeDraft.bookKey);
          } }).margin({ top: DOWNLOAD_VISUAL.rangeSelectionTop });
      }, (revision: number): string => `download-range-invalid:${revision}`);
    }
  }
}

export interface DownloadRangeInputsInput {
  readonly opening: number;
  readonly revision: number;
}

@Builder
export function DownloadRangeInputs(owner: SharedDownloadSheetHost, input: DownloadRangeInputsInput) {
  Row({ space: DOWNLOAD_VISUAL.actionGap }) {
    DownloadRangeBoundInput(owner, { start: true, opening: input.opening, revision: input.revision });
    Text('至').fontFamily(TYPE_DOWNLOAD_CONTROL.fontFamily).fontWeight(TYPE_DOWNLOAD_CONTROL.fontWeight).fontSize(TYPE_DOWNLOAD_CONTROL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_CONTROL.lineHeightFp, TYPE_DOWNLOAD_CONTROL.fontSizeFp)).halfLeading(true)
      .fontColor(downloadVisualColor('muted', owner.view.frame.scheme()));
    DownloadRangeBoundInput(owner, { start: false, opening: input.opening, revision: input.revision });
  }.width('100%').margin({ top: DOWNLOAD_VISUAL.rangeSelectionTop });
}

export interface DownloadRangeBoundInputInput {
  readonly start: boolean;
  readonly opening: number;
  readonly revision: number;
}

@Builder
export function DownloadRangeBoundInput(owner: SharedDownloadSheetHost, input: DownloadRangeBoundInputInput) {
  TextInput({ text: input.start ? owner.paint().rangeDraft.start : owner.paint().rangeDraft.end, placeholder: input.start ? '起始序号' : '结束序号',
    controller: input.start ? owner.rangeStartController : owner.rangeEndController })
    .attributeModifier(new ReaderEditableInputModifier(input.start ? owner.rangeStartTarget : owner.rangeEndTarget,
      owner.rangeInputId(input.start, input.opening, input.revision),
      (editing: boolean): void => (input.start ? owner.rangeStartTarget : owner.rangeEndTarget).edit(editing)))
    .onAppear((): void => owner.mountRangeEditing(input.start, input.opening, input.revision))
    .onDisAppear((): void => (input.start ? owner.rangeStartTarget : owner.rangeEndTarget).unmount(owner.rangeInputId(input.start, input.opening, input.revision)))
    .layoutWeight(1).type(InputType.Number)
    .enabled(owner.paint().rangeDraft.catalog !== undefined && !owner.paint().rangeDraft.catalogChanged)
    .constraintSize({ minHeight: readerScaledControlHeight(44, DOWNLOAD_VISUAL.controlLineHeight, owner.view.frame.fontScale()) })
    .borderRadius(10)
    .border({ width: DOWNLOAD_VISUAL.borderWidth, color: readerAppColor('TOK_LINE_STRONG', owner.view.frame.scheme()) })
    .padding({ left: 12, right: 12 })
    .placeholderColor(readerAppColor('TOK_MUTED', owner.view.frame.scheme()))
    .fontFamily(TYPE_DOWNLOAD_CONTROL.fontFamily).fontWeight(TYPE_DOWNLOAD_CONTROL.fontWeight)
    .fontSize(TYPE_DOWNLOAD_CONTROL.fontSizeFp).lineHeight(readerLineHeightFp(TYPE_DOWNLOAD_CONTROL.lineHeightFp, TYPE_DOWNLOAD_CONTROL.fontSizeFp))
    .fontColor(downloadVisualColor('ink', owner.view.frame.scheme())).backgroundColor(readerAppColor('TOK_SURFACE_FIELD', owner.view.frame.scheme()))
    .onChange((value: string): void => owner.updateRangeBound(value, input.start, input.opening, input.revision));
}

export interface DownloadConfirmationContentInput {
  readonly wholeDocument: boolean;
  readonly viewportHeight: number;
  readonly ownerGeneration: number;
  readonly opening: number;
}

@Builder
export function DownloadConfirmationContent(owner: SharedDownloadSheetHost, input: DownloadConfirmationContentInput) {
  Column({ space: 0 }) {
    if (input.wholeDocument) {
      DownloadConfirmationBody({ owner });
    } else {
      Scroll() { DownloadConfirmationBody({ owner }); }.width('100%')
        .constraintSize({ maxHeight: readerSurfaceMaxHeight(input.viewportHeight, owner.dialogChromeHeight()) })
        .scrollBar(BarState.Auto);
    }
    Row({ space: DOWNLOAD_VISUAL.actionGap }) {
      DownloadConfirmationButton(owner, { label: (): string => '取消', danger: false, action: (): void => {
        if (owner.confirmationIsCurrent(input.opening, input.ownerGeneration)) owner.view.setConfirmation('');
      }, enabled: (): boolean => true });
      DownloadConfirmationButton(owner, { label: (): string => owner.view.modal.confirmation() === 'cleanup' ? `清理 ${formatDownloadStorageBytes(owner.view.input.storageSummary().cleanableBytes)}` :
        owner.view.modal.confirmation() === 'cancel' ? '取消任务' : '删除内容', danger: true, action: (): void => {
        if (!owner.confirmationIsCurrent(input.opening, input.ownerGeneration) || !owner.confirmationActionAvailable()) return;
        if (owner.view.modal.confirmation() === 'cleanup') { owner.confirmStorageCleanup(input.ownerGeneration); return; }
        const action = owner.view.modal.confirmation() === 'cancel' ? 'cancel' : 'deleteLocal';
        owner.view.setConfirmation(''); owner.sendAction(action);
      }, enabled: (): boolean => owner.confirmationActionAvailable() });
    }.width('100%').onAreaChange(owner.confirmationAreaHandler(input.opening, input.ownerGeneration));
  }.width('100%');
}

@Builder
export function DownloadConfirmationBody($$: SharedDownloadSheetHostSlot) {
  Column({ space: 0 }) {
    Text($$.owner.confirmationTitle())
      .fontFamily(MESSAGE_TITLE.fontFamily).fontWeight(MESSAGE_TITLE.fontWeight)
      .fontSize(MESSAGE_TITLE.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_TITLE.lineHeightFp, MESSAGE_TITLE.fontSizeFp)).halfLeading(true)
      .fontColor(readerAppColor('TOK_MESSAGE_INK', $$.owner.view.frame.scheme())).width('100%').margin({ bottom: 16 });
    Text($$.owner.confirmationCopy())
      .fontFamily(MESSAGE_BODY.fontFamily).fontWeight(MESSAGE_BODY.fontWeight)
      .fontSize(MESSAGE_BODY.fontSizeFp).lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp)).halfLeading(true)
      .fontColor(readerAppColor('TOK_MESSAGE_MUTED', $$.owner.view.frame.scheme())).width('100%').margin({ bottom: 28 });
  }.width('100%');
}

export interface DownloadConfirmationButtonInput {
  readonly label: () => string;
  readonly danger: boolean;
  readonly action: () => void;
  readonly enabled: () => boolean;
}

@Builder
export function DownloadConfirmationButton(owner: SharedDownloadSheetHost, input: DownloadConfirmationButtonInput) {
  ReaderButton({ scheme: owner.view.frame.scheme(), variant: input.danger ? 'danger' : 'subtle', visualSize: 'medium',
    label: input.label(), layout: 'equal', focusId: sharedDownloadFocusKey(input.danger ? 'confirm' : 'confirm-cancel'), preferDefaultFocus: !input.danger,
    actionEnabled: input.enabled(), onAction: (): void => { if (input.enabled()) input.action(); } });
}

export interface DownloadEditingSheetFooterRowInput {
  readonly ownerGeneration: number;
  readonly opening: number;
  readonly hasFooter: boolean;
  readonly sheetKind: string;
  readonly rangeEligible: boolean;
  readonly bottomInset: number;
  readonly onConfirmRange: () => void;
  readonly onCloseSheet: () => void;
}

@Builder
export function DownloadEditingSheetFooter(owner: SharedDownloadSheetHost, input: DownloadEditingSheetFooterRowInput) {
  if (input.hasFooter) {
    if (input.sheetKind === 'settings') {
      Row() { DownloadClearStorageButton(owner, { ownerGeneration: input.ownerGeneration, opening: input.opening }); }
        .width('100%').padding({ left: resolveSheetSpec('download-sheet').horizontalInset, right: resolveSheetSpec('download-sheet').horizontalInset,
          top: TOK_SPACE_SM, bottom: input.bottomInset })
        .onAreaChange(owner.sheetAreaHandler('footer', input.opening));
    } else {
      Row() {
        SharedDownloadActionButton(owner.view.frame, { modalBlocking: (): boolean => owner.modalBlocking(), label: (): string => input.sheetKind === 'range' ? '开始下载' : '完成', primary: true, enabled: (): boolean => input.sheetKind !== 'range' || input.rangeEligible, action: (): void => {
          if (!owner.sheetOpeningIsCurrent(input.opening)) return;
          if (input.sheetKind === 'range') input.onConfirmRange(); else input.onCloseSheet();
        }, focusTarget: '', inSheet: true, ownerGeneration: input.ownerGeneration });
      }.width('100%').padding({ left: resolveSheetSpec('download-sheet').horizontalInset, right: resolveSheetSpec('download-sheet').horizontalInset,
        top: TOK_SPACE_SM, bottom: input.bottomInset })
        .border({ width: { top: TOK_BORDER_W }, color: downloadVisualColor('line', owner.view.frame.scheme()) })
        .onAreaChange(owner.sheetAreaHandler('footer', input.opening));
    }
  }
}
