import { LengthMetrics } from '@kit.ArkUI';
import type { KeyedListDiffOp } from '../../../ui/foundation/ReaderKeyedListDiff';
import { notifyKeyedListDiff } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';
import { isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope';
import { ReaderButton } from '../../../ui/controls/ReaderButton';
import type { ReaderButtonVariant } from '../../../ui/controls/ReaderControlSpecs';
import { ReaderToggle } from '../../../ui/controls/ReaderToggle';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TOK_BORDER_W, TOK_SPACE_SM, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_APP_ROW_DETAIL,
  TYPE_APP_ROW_LABEL,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { readerSurfaceElevation } from '../../../ui/surfaces/ReaderSurfaceSpecs';
import {
  buildToggleDictDraft,
  buildToggleReplaceDraft,
  buildToggleTxtTocDraft,
  formatSubscriptionUpdateTime,
  type DictRuleDraft,
  type ManagedDictRule,
  type ManagedReplaceRule,
  type ManagedRuleSubscription,
  type ManagedTxtTocRule,
  type ReplaceRuleDraft,
  type TxtTocRuleDraft,
} from '../presentation/RulesManagementViewModel';

const EMPTY_REPLACE_RULE: ManagedReplaceRule = {
  id: -1,
  name: '',
  pattern: '',
  replacement: '',
  scopeTitle: false,
  scopeSource: false,
  scopeContent: true,
  isEnabled: true,
  isRegex: true,
  timeoutMillisecond: 3000,
  order: 0,
};

const EMPTY_TXT_RULE: ManagedTxtTocRule = {
  id: -1,
  name: '',
  rule: '',
  example: '',
  enable: true,
  serialNumber: -1,
};

const EMPTY_DICT_RULE: ManagedDictRule = {
  name: '',
  urlRule: '',
  showRule: '',
  enabled: true,
  sortNumber: 0,
};

const EMPTY_SUBSCRIPTION_RULE: ManagedRuleSubscription = {
  id: -1,
  name: '',
  url: '',
  type: 0,
  autoUpdate: false,
  customOrder: 0,
  update: 0,
};

export class RulesListDataSource<T> implements IDataSource {
  private rows: T[] = [];
  private listeners: DataChangeListener[] = [];
  private revisions: Map<string, number> = new Map<string, number>();
  private readonly keyOf: (item: T) => string;

  constructor(keyOf: (item: T) => string) {
    this.keyOf = keyOf;
  }

  totalCount(): number { return this.rows.length; }

  getData(index: number): T { return this.rows[index]; }

  renderKeyFor(item: T): string {
    const key = this.keyOf(item);
    return `${key}#${this.revisions.get(key) ?? 0}`;
  }

  registerDataChangeListener(listener: DataChangeListener): void {
    if (!this.listeners.includes(listener)) this.listeners.push(listener);
  }

  unregisterDataChangeListener(listener: DataChangeListener): void {
    this.listeners = this.listeners.filter((item: DataChangeListener): boolean => item !== listener);
  }

  replace(next: T[]): void {
    const previous = this.rows;
    if (previous === next) return;
    this.rows = next;
    const structureChanged = next.length !== previous.length || next.some(
      (row: T, index: number): boolean => this.keyOf(row) !== this.keyOf(previous[index]));
    if (structureChanged) {
      const nextRevisions = new Map<string, number>();
      for (const row of next) {
        const key = this.keyOf(row);
        nextRevisions.set(key, this.revisions.get(key) ?? 0);
      }
      this.revisions = nextRevisions;
      notifyKeyedListDiff(this.listeners, [{ type: 'reload' }]);
      return;
    }
    const ops: KeyedListDiffOp[] = [];
    for (let index = 0; index < next.length; index += 1) {
      if (next[index] !== previous[index]) {
        const key = this.keyOf(next[index]);
        const nextRev = (this.revisions.get(key) ?? 0) + 1;
        this.revisions.set(key, nextRev);
        ops.push({ type: 'change', index, key: `${key}#${nextRev}` });
      }
    }
    notifyKeyedListDiff(this.listeners, ops);
  }
}

export function rulesReplaceMetaLine(rule: ManagedReplaceRule): string {
  const parts: string[] = [rule.isRegex ? '正则' : '文本', `排序 ${rule.order}`];
  if (rule.group !== undefined && rule.group.length > 0) parts.push(rule.group);
  if (rule.scopeTitle) parts.push('含标题');
  if (rule.scopeSource) parts.push('含书源');
  if (rule.scope !== undefined && rule.scope.length > 0) parts.push(`作用：${rule.scope}`);
  if (rule.excludeScope !== undefined && rule.excludeScope.length > 0) parts.push(`排除：${rule.excludeScope}`);
  return parts.join(' · ');
}

export function rulesSubscriptionTypeLabel(value: number): string {
  if (value === 0) return '书源';
  if (value === 1) return 'RSS 源';
  return '替换规则';
}

@Component
export struct RulesSmallActionButton {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop label: string = '';
  @Prop variant: ReaderButtonVariant = 'tonal';
  @Prop focusId: string = '';
  @Prop actionEnabled: boolean = true;
  onAction: () => void = (): void => {};

  build() {
    ReaderButton({
      scheme: this.appThemeScheme,
      variant: this.variant,
      visualSize: 'small',
      label: this.label,
      focusId: this.focusId,
      actionEnabled: this.actionEnabled,
      onAction: (): void => { this.onAction(); },
    });
  }
}

@Component
export struct RulesRowActionPair {
  @Prop actionEnabled: boolean = true;
  @Prop deleteEnabled: boolean = true;
  onEdit: () => void = (): void => {};
  onDelete: () => void = (): void => {};

  build() {
    Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) } }) {
      RulesSmallActionButton({
        label: '编辑',
        variant: 'tonal',
        actionEnabled: this.actionEnabled,
        onAction: (): void => { this.onEdit(); },
      });
      RulesSmallActionButton({
        label: '删除',
        variant: 'danger',
        actionEnabled: this.deleteEnabled,
        onAction: (): void => { this.onDelete(); },
      });
    }.width('100%');
  }
}

@Component
export struct RulesReplaceRow {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop rule: ManagedReplaceRule = EMPTY_REPLACE_RULE;
  @Prop existsInSnapshot: boolean = true;
  @Prop mutationAllowed: boolean = true;
  @Prop nonMutationAllowed: boolean = true;
  canDispatchMutation: () => boolean = (): boolean => false;
  canDispatchNonMutation: () => boolean = (): boolean => false;
  onToggleSave: (draft: ReplaceRuleDraft) => void = (_draft: ReplaceRuleDraft): void => {};
  onEdit: (id: number) => void = (_id: number): void => {};
  onDelete: (id: number) => void = (_id: number): void => {};

  build() {
    Column({ space: TOK_SPACE_XS }) {
      Row({ space: TOK_SPACE_XS }) {
        Column({ space: 3 }) {
          Text(this.rule.name || '未命名')
            .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
            .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          Text(rulesReplaceMetaLine(this.rule))
            .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        ReaderToggle({
          value: this.rule.isEnabled,
          specId: 'standard-toggle',
          accessibilityLabel: `启用替换规则 ${this.rule.name}`,
          actionEnabled: this.mutationAllowed,
          onToggle: (next: boolean): void => {
            if (this.existsInSnapshot && this.canDispatchMutation()) {
              this.onToggleSave(buildToggleReplaceDraft(this.rule, next));
            }
          },
        });
      }.width('100%').alignItems(VerticalAlign.Center);
      Text(`${this.rule.pattern} → ${this.rule.replacement.length > 0 ? this.rule.replacement : '（删除匹配）'}`)
        .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).wordBreak(WordBreak.BREAK_WORD);
      RulesRowActionPair({
        actionEnabled: this.existsInSnapshot && this.nonMutationAllowed,
        deleteEnabled: this.existsInSnapshot && this.mutationAllowed,
        onEdit: (): void => {
          if (this.existsInSnapshot && this.canDispatchNonMutation()) this.onEdit(this.rule.id);
        },
        onDelete: (): void => {
          if (this.existsInSnapshot && this.canDispatchMutation()) this.onDelete(this.rule.id);
        },
      });
    }
    .width('100%').padding(TOK_SPACE_SM).borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
    .shadow(readerSurfaceElevation('card', this.appThemeScheme));
  }
}

@Component
export struct RulesTxtRow {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop rule: ManagedTxtTocRule = EMPTY_TXT_RULE;
  @Prop existsInSnapshot: boolean = true;
  @Prop mutationAllowed: boolean = true;
  @Prop nonMutationAllowed: boolean = true;
  canDispatchMutation: () => boolean = (): boolean => false;
  canDispatchNonMutation: () => boolean = (): boolean => false;
  onToggleSave: (draft: TxtTocRuleDraft) => void = (_draft: TxtTocRuleDraft): void => {};
  onEdit: (id: number) => void = (_id: number): void => {};
  onDelete: (id: number) => void = (_id: number): void => {};

  build() {
    Column({ space: TOK_SPACE_XS }) {
      Row({ space: TOK_SPACE_XS }) {
        Column({ space: 3 }) {
          Text(this.rule.name || '未命名')
            .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
            .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          Text(`序号 ${this.rule.serialNumber}${this.rule.example.length > 0 ? ` · 示例：${this.rule.example}` : ''}`)
            .width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        ReaderToggle({
          value: this.rule.enable,
          specId: 'standard-toggle',
          accessibilityLabel: `启用 TXT 规则 ${this.rule.name}`,
          actionEnabled: this.mutationAllowed,
          onToggle: (next: boolean): void => {
            if (this.existsInSnapshot && this.canDispatchMutation()) {
              this.onToggleSave(buildToggleTxtTocDraft(this.rule, next));
            }
          },
        });
      }.width('100%').alignItems(VerticalAlign.Center);
      Text(this.rule.rule)
        .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).wordBreak(WordBreak.BREAK_WORD);
      RulesRowActionPair({
        actionEnabled: this.existsInSnapshot && this.nonMutationAllowed,
        deleteEnabled: this.existsInSnapshot && this.mutationAllowed,
        onEdit: (): void => {
          if (this.existsInSnapshot && this.canDispatchNonMutation()) this.onEdit(this.rule.id);
        },
        onDelete: (): void => {
          if (this.existsInSnapshot && this.canDispatchMutation()) this.onDelete(this.rule.id);
        },
      });
    }
    .width('100%').padding(TOK_SPACE_SM).borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
    .shadow(readerSurfaceElevation('card', this.appThemeScheme));
  }
}

@Component
export struct RulesDictRow {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop rule: ManagedDictRule = EMPTY_DICT_RULE;
  @Prop existsInSnapshot: boolean = true;
  @Prop mutationAllowed: boolean = true;
  @Prop nonMutationAllowed: boolean = true;
  canDispatchMutation: () => boolean = (): boolean => false;
  canDispatchNonMutation: () => boolean = (): boolean => false;
  onToggleSave: (draft: DictRuleDraft) => void = (_draft: DictRuleDraft): void => {};
  onEdit: (name: string) => void = (_name: string): void => {};
  onDelete: (name: string) => void = (_name: string): void => {};

  build() {
    Column({ space: TOK_SPACE_XS }) {
      Row({ space: TOK_SPACE_XS }) {
        Column({ space: 3 }) {
          Text(this.rule.name || '未命名')
            .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
            .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          Text(`排序 ${this.rule.sortNumber}`)
            .width('100%').maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
            .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
            .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
            .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        }.layoutWeight(1).alignItems(HorizontalAlign.Start);
        ReaderToggle({
          value: this.rule.enabled,
          specId: 'standard-toggle',
          accessibilityLabel: `启用字典规则 ${this.rule.name}`,
          actionEnabled: this.mutationAllowed,
          onToggle: (next: boolean): void => {
            if (this.existsInSnapshot && this.canDispatchMutation()) {
              this.onToggleSave(buildToggleDictDraft(this.rule, next));
            }
          },
        });
      }.width('100%').alignItems(VerticalAlign.Center);
      Text(this.rule.urlRule)
        .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
        .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
        .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
        .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).wordBreak(WordBreak.BREAK_WORD);
      RulesRowActionPair({
        actionEnabled: this.existsInSnapshot && this.nonMutationAllowed,
        deleteEnabled: this.existsInSnapshot && this.mutationAllowed,
        onEdit: (): void => {
          if (this.existsInSnapshot && this.canDispatchNonMutation()) this.onEdit(this.rule.name);
        },
        onDelete: (): void => {
          if (this.existsInSnapshot && this.canDispatchMutation()) this.onDelete(this.rule.name);
        },
      });
    }
    .width('100%').padding(TOK_SPACE_SM).borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
    .shadow(readerSurfaceElevation('card', this.appThemeScheme));
  }
}

@Component
export struct RulesSubscriptionRow {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @Prop rule: ManagedRuleSubscription = EMPTY_SUBSCRIPTION_RULE;
  @Prop existsInSnapshot: boolean = true;
  @Prop mutationAllowed: boolean = true;
  @Prop nonMutationAllowed: boolean = true;
  canDispatchMutation: () => boolean = (): boolean => false;
  canDispatchNonMutation: () => boolean = (): boolean => false;
  onEdit: (id: number) => void = (_id: number): void => {};
  onRefresh: (id: number) => void = (_id: number): void => {};
  onDelete: (id: number) => void = (_id: number): void => {};

  build() {
    Column({ space: TOK_SPACE_XS }) {
      Column({ space: 3 }) {
        Text(this.rule.name || '未命名')
          .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontFamily(TYPE_APP_ROW_LABEL.fontFamily).fontWeight(TYPE_APP_ROW_LABEL.fontWeight)
          .fontSize(TYPE_APP_ROW_LABEL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_ROW_LABEL.lineHeightFp, TYPE_APP_ROW_LABEL.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
        Text(`${rulesSubscriptionTypeLabel(this.rule.type)} · ${formatSubscriptionUpdateTime(this.rule.update)} · 排序 ${this.rule.customOrder}` +
          `${this.rule.type === 1 && !isReaderProductSurfaceEnabled('rss') ? ' · 当前版本暂未开放 RSS' : ''}`)
          .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
        Text(this.rule.url)
          .width('100%').maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontFamily(TYPE_APP_ROW_DETAIL.fontFamily).fontWeight(TYPE_APP_ROW_DETAIL.fontWeight)
          .fontSize(TYPE_APP_ROW_DETAIL.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_APP_ROW_DETAIL.lineHeightFp, TYPE_APP_ROW_DETAIL.fontSizeFp))
          .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme)).wordBreak(WordBreak.BREAK_WORD);
      }.width('100%').alignItems(HorizontalAlign.Start);
      Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(TOK_SPACE_XS), cross: LengthMetrics.vp(TOK_SPACE_XS) } }) {
        RulesSmallActionButton({
          label: '编辑',
          variant: 'tonal',
          actionEnabled: this.existsInSnapshot && this.nonMutationAllowed,
          onAction: (): void => {
            if (this.existsInSnapshot && this.canDispatchNonMutation()) this.onEdit(this.rule.id);
          },
        });
        RulesSmallActionButton({
          label: '拉取',
          variant: 'tonal',
          actionEnabled: this.existsInSnapshot && (this.rule.type !== 1 || isReaderProductSurfaceEnabled('rss')) &&
            this.mutationAllowed,
          onAction: (): void => {
            if (this.existsInSnapshot && (this.rule.type !== 1 || isReaderProductSurfaceEnabled('rss')) &&
              this.canDispatchMutation()) {
              this.onRefresh(this.rule.id);
            }
          },
        });
        RulesSmallActionButton({
          label: '删除',
          variant: 'danger',
          actionEnabled: this.existsInSnapshot && this.mutationAllowed,
          onAction: (): void => {
            if (this.existsInSnapshot && this.canDispatchMutation()) this.onDelete(this.rule.id);
          },
        });
      }.width('100%');
    }
    .width('100%').padding(TOK_SPACE_SM).borderRadius(14)
    .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
    .border({ width: TOK_BORDER_W, color: readerAppColor('app.border.contentCard', this.appThemeScheme) })
    .shadow(readerSurfaceElevation('card', this.appThemeScheme));
  }
}
