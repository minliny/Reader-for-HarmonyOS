import { readerAppColor, type ReaderAppColorRole } from '../../../ui/foundation/ReaderAppColors';
import type { KeyedListDiffOp } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { READER_FONT_NOTO_SANS_SC_UI_MEDIUM, READER_FONT_NOTO_SANS_SC_UI_REGULAR } from '../../../ui/foundation/ReaderFontFamilies';
import { ReaderPressFeedback } from '../../../ui/foundation/ReaderPressFeedback';
import { readerReadableFontScale, readerScaledControlHeight, readerScaledWidth } from '../../../ui/foundation/ReaderSurfaceResolvers';
import { TOK_CONTENT_MAX_W_TABLET, TOK_SCREEN_INSET } from '../../../ui/foundation/ReaderTokens';
import { readerIsExpandedWidth } from '../../../ui/foundation/ReaderWidthClass';
import { readerWindowMetrics } from '../../../ui/foundation/ReaderWindowEnvironment';
import type { ReaderWindowMetricsSnapshot } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerKeyboardHostBottom } from '../../../ui/layout/ReaderKeyboardGeometry';
import { readerUnionTouchRegion } from '../../../ui/controls/ReaderActionAccessibility';
import { OPTION_STACK_FONT_SCALE, optionGroupMinRowWidth } from '../../../ui/controls/ReaderOptionGroupGeometry';
import type { SourceV9SegmentChoice } from './SourceV9Chrome';
import type { SourceV9ImportRow, SourceV9Change } from '../application/SourceV9TransferState';

export type TransferButtonTone = 'primary' | 'secondary' | 'neutral' | 'danger' | 'text';
export type TransferDialog = 'none' | 'form' | 'delete';
export type TransferPasteField = 'url' | 'paste' | 'subscriptionUrl';

export interface TransferFlatReviewEntry {
  readonly key: string;
  readonly emptyLabel?: string;
  readonly change?: SourceV9Change;
  readonly subscriptionName: string;
  readonly divider: boolean;
}

export interface TransferGroupOption {
  readonly groupId: string;
  readonly name: string;
}

export interface TransferSubscriptionEntry {
  readonly id: number;
  readonly name: string;
  readonly isSourceType: boolean;
  readonly subtitle: string;
  readonly autoUpdate: boolean;
  readonly key: string;
}

export class ImportReviewRows implements IDataSource {
  private rows: SourceV9ImportRow[] = [];
  private listeners: DataChangeListener[] = [];

  totalCount(): number { return this.rows.length; }

  getData(index: number): SourceV9ImportRow { return this.rows[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
  }

  replace(rows: SourceV9ImportRow[], oldKnown: Set<string>, known: Set<string>): void {
    const before = this.rows;
    if (before === rows && oldKnown === known) return;
    this.rows = rows;
    const reordered = rows.length !== before.length || rows.some(
      (row: SourceV9ImportRow, index: number): boolean => row.index !== before[index].index);
    if (reordered) {
      notifyKeyedListDiff(this.listeners, [{ type: 'reload' }]);
      return;
    }
    const ops: KeyedListDiffOp[] = [];
    for (let index = 0; index < rows.length; index += 1) {
      const id = rows[index].candidate?.sourceId;
      if (rows[index] !== before[index] || id !== undefined && oldKnown.has(id) !== known.has(id)) {
        ops.push({ type: 'change', index });
      }
    }
    notifyKeyedListDiff(this.listeners, ops);
  }
}

export class TransferLazyDataSource<T> implements IDataSource {
  private items: T[] = [];
  private listeners: DataChangeListener[] = [];
  private readonly keyOf: (item: T) => string;

  constructor(keyOf: (item: T) => string) { this.keyOf = keyOf; }

  totalCount(): number { return this.items.length; }
  getData(index: number): T { return this.items[index]; }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    const idx = this.listeners.indexOf(listener);
    if (idx >= 0) this.listeners.splice(idx, 1);
  }

  replace(next: T[]): void {
    if (this.items.length === next.length &&
      this.items.every((item: T, i: number): boolean => item === next[i] && this.keyOf(item) === this.keyOf(next[i]))) {
      return;
    }
    this.items = next;
    notifyKeyedListDiff(this.listeners.slice(), [{ type: 'reload' }]);
  }
}

export function transferToneInk(tone: TransferButtonTone, scheme: string): ResourceColor {
  if (tone === 'primary') return readerAppColor('app.sourceUi.onPrimary', scheme);
  if (tone === 'danger') return readerAppColor('app.sourceUi.danger', scheme);
  if (tone === 'secondary') return readerAppColor('app.sourceUi.primary', scheme);
  return readerAppColor('TOK_INK', scheme);
}

export function transferToneSurface(tone: TransferButtonTone, scheme: string): ResourceColor {
  if (tone === 'primary') return readerAppColor('app.sourceUi.primary', scheme);
  if (tone === 'danger') return readerAppColor('app.sourceUi.dangerSurface', scheme);
  if (tone === 'secondary') return readerAppColor('app.sourceUi.selected', scheme);
  if (tone === 'text') return Color.Transparent;
  return readerAppColor('app.sourceUi.field', scheme);
}

export function formatTransferSubscriptionUpdate(timestamp: number): string {
  const date = new Date(timestamp);
  if (timestamp <= 0 || !Number.isFinite(date.getTime())) return '尚未更新';
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hours}:${minutes}`;
}

export function transferFooterButtonHeight(): number {
  return readerScaledControlHeight(44, 18, readerReadableFontScale(readerWindowMetrics().systemFontScale));
}

export function transferVisiblePaneHeight(
  metrics: ReaderWindowMetricsSnapshot,
  paneWidth: number,
  paneHeight: number,
  paneX: number,
  paneY: number,
): number {
  const height = paneHeight > 0 ? paneHeight : metrics.windowRect.height;
  const keyboardVisible = metrics.keyboardArea.available ? metrics.keyboardArea.visible : metrics.keyboardInsets.bottom > 0;
  if (!keyboardVisible) return height;
  const width = paneWidth > 0 ? paneWidth : metrics.windowRect.width;
  return Math.min(height, readerKeyboardHostBottom(metrics, paneY, height, paneX, width));
}

export function transferModalBodyHeight(height: number): number {
  const fontScale = readerReadableFontScale(readerWindowMetrics().systemFontScale);
  return Math.max(72, Math.min(480, height - 156 - 52 * (fontScale - 1)));
}

export function transferCheckContentWidth(frameWidth: number, paneWidth: number): number {
  const viewportW = paneWidth > 0 ? paneWidth : readerWindowMetrics().windowRect.width;
  return frameWidth > 0
    ? frameWidth
    : Math.min(TOK_CONTENT_MAX_W_TABLET, Math.max(0, viewportW - TOK_SCREEN_INSET * 2));
}

export function shouldUseTwoColTransferCheckSettings(
  frameWidth: number,
  paneWidth: number,
  scale: number,
  checkModes: SourceV9SegmentChoice[],
  importDepths: SourceV9SegmentChoice[],
): boolean {
  const viewportW = paneWidth > 0 ? paneWidth : readerWindowMetrics().windowRect.width;
  if (!readerIsExpandedWidth(viewportW) || scale > 1.25 || scale >= OPTION_STACK_FONT_SCALE) {
    return false;
  }
  const usableW = Math.max(0, transferCheckContentWidth(frameWidth, paneWidth) - 14);
  return usableW * 0.4 >= optionGroupMinRowWidth(checkModes, scale, false) &&
    usableW * 0.6 >= optionGroupMinRowWidth(importDepths, scale, false);
}

@Component
export struct SourceV9TransferBadge {
  @Prop scheme: string = 'day';
  @Prop label: string = '';
  @Prop inkRole: ReaderAppColorRole = 'TOK_INK';
  @Prop surfaceRole: ReaderAppColorRole = 'app.sourceUi.field';

  build() {
    Text(this.label)
      .fontSize(10)
      .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
      .flexShrink(0)
      .maxLines(1)
      .textOverflow({ overflow: TextOverflow.Ellipsis })
      .padding({ left: 6, right: 6, top: 2, bottom: 2 })
      .borderRadius(5)
      .fontColor(readerAppColor(this.inkRole, this.scheme))
      .backgroundColor(readerAppColor(this.surfaceRole, this.scheme));
  }
}

@Component
export struct SourceV9TransferReportButton {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop available: boolean = false;
  @Prop origin: '' | '历史' | '预检' = '';
  @Prop pressActive: boolean = true;
  onTap: () => void = (): void => {};

  private controlHeight(): number {
    return readerScaledControlHeight(28, 15, this.fontScale);
  }

  build() {
    Button({ type: ButtonType.Capsule, stateEffect: false }) {
      Text(this.origin + (this.origin === '历史' ? '报告' : this.available ? '通过' : '未通过'))
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
        .fontSize(11)
        .maxLines(1)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontColor(readerAppColor(this.origin === '历史' ? 'TOK_MUTED' :
          this.available ? 'app.status.good' : 'app.sourceUi.danger', this.scheme));
    }
    .constraintSize({
      minWidth: 44,
      maxWidth: readerScaledWidth(100, this.fontScale, 150),
      minHeight: this.controlHeight(),
    })
    .padding({ left: 8, right: 8, top: 2, bottom: 2 })
    .flexShrink(0)
    .attributeModifier(new ReaderPressFeedback(
      readerAppColor(this.origin === '历史' ? 'app.sourceUi.field' :
        this.available ? 'app.status.goodSoft' : 'app.sourceUi.dangerSurface', this.scheme),
      this.scheme,
      this.controlHeight() / 2,
      this.controlHeight() / 2,
      this.pressActive,
    ))
    .responseRegion(readerUnionTouchRegion('100%', this.controlHeight()))
    .onClick((): void => { this.onTap(); });
  }
}

@Component
export struct SourceV9TransferActionButton {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop label: string = '';
  @Prop tone: TransferButtonTone = 'neutral';
  @Prop actionEnabled: boolean = true;
  @Prop interactive: boolean = true;
  @Prop controlHeight: number = 32;
  @Prop controlWidth: number | undefined = undefined;
  @Prop controlWeight: number | undefined = undefined;
  @Prop controlId: string = '';
  onTap: () => void = (): void => {};

  private scaledHeight(): number {
    return readerScaledControlHeight(this.controlHeight, 16, this.fontScale);
  }

  build() {
    Button(this.label, { type: ButtonType.Capsule, stateEffect: false })
      .id(this.controlId)
      .constraintSize({ minHeight: this.scaledHeight() })
      .width(this.controlWidth)
      .layoutWeight(this.controlWeight)
      .padding({ left: 12, right: 12, top: 2, bottom: 2 })
      .fontSize(12)
      .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM)
      .fontColor(transferToneInk(this.tone, this.scheme))
      .attributeModifier(new ReaderPressFeedback(
        transferToneSurface(this.tone, this.scheme),
        this.scheme,
        this.scaledHeight() / 2,
        this.scaledHeight() / 2,
        this.actionEnabled && this.interactive,
      ))
      .enabled(this.actionEnabled)
      .opacity(this.actionEnabled ? 1 : 0.45)
      .responseRegion(readerUnionTouchRegion('100%', this.scaledHeight()))
      .onClick((): void => {
        if (this.actionEnabled && this.interactive) this.onTap();
      });
  }
}

@Component
export struct SourceV9TransferField {
  @Prop scheme: string = 'day';
  @Prop fontScale: number = 1;
  @Prop title: string = '';
  @Prop value: string = '';
  @Prop placeholder: string = '';
  @Prop editable: boolean = true;
  onValueChange: (value: string) => void = (_value: string): void => {};

  build() {
    Column({ space: 5 }) {
      Text(this.title)
        .fontSize(12)
        .fontColor(readerAppColor('TOK_MUTED', this.scheme))
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_MEDIUM);
      TextInput({ text: this.value, placeholder: this.placeholder })
        .constraintSize({ minHeight: readerScaledControlHeight(44, 18, this.fontScale) })
        .width('100%')
        .borderRadius(10)
        .border({ width: 1, color: readerAppColor('TOK_LINE_STRONG', this.scheme) })
        .fontFamily(READER_FONT_NOTO_SANS_SC_UI_REGULAR)
        .fontSize(13)
        .fontColor(readerAppColor('TOK_INK', this.scheme))
        .placeholderColor(readerAppColor('TOK_MUTED', this.scheme))
        .backgroundColor(readerAppColor('app.sourceUi.field', this.scheme))
        .accessibilityText(this.title)
        .enabled(this.editable)
        .onChange((next: string): void => { this.onValueChange(next); });
    }.width('100%').alignItems(HorizontalAlign.Start);
  }
}
