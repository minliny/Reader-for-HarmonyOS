import { ReaderButton } from '../../../ui/controls/ReaderButton';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  TOK_BORDER_W,
  TOK_SPACE_CONTROL_INLINE,
  TOK_SPACE_XS,
} from '../../../ui/foundation/ReaderTokens';
import {
  TYPE_SEARCH_PROGRESS_META,
  TYPE_SEARCH_RESULT_COUNT,
  TYPE_SEARCH_SUGGESTION_BODY,
  TYPE_SEARCH_SUGGESTION_HEADING,
  readerLineHeightFp,
} from '../../../ui/foundation/ReaderTypography';
import { ReaderBottomSheet } from '../../../ui/surfaces/ReaderBottomSheet';
import type { SearchContentType } from '../presentation/SearchViewState';
import { ReaderSearchFilterPanel } from './ReaderSearchFilterPanel';
import { ReaderSearchFilterTrigger } from './ReaderSearchFilterTrigger';
import { ReaderSearchTaskPanel } from './ReaderSearchTaskPanel';
import { ReaderSearchTaskTrigger } from './ReaderSearchTaskTrigger';
import { SEARCH_RESULT_GEOMETRY } from './SearchResultGeometry';

@Builder
export function searchStateIllustrationView(appThemeScheme: string, failed: boolean) {
  if (failed) {
    Image((appThemeScheme === 'night' ? $r('app.media.search_error_theme_night') : $r('app.media.search_error')))
      .width(80).height(80).margin({ bottom: 8 });
  } else {
    Image((appThemeScheme === 'night' ? $r('app.media.search_empty_theme_night') : $r('app.media.search_empty')))
      .width(128).height(120).margin({ bottom: 16 });
  }
}

@Builder
function searchSuggestionRow(text: string, appThemeScheme: string) {
  Row({ space: 6 }) {
    Text('·')
      .fontFamily(TYPE_SEARCH_PROGRESS_META.fontFamily)
      .fontWeight(TYPE_SEARCH_PROGRESS_META.fontWeight)
      .fontSize(TYPE_SEARCH_PROGRESS_META.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_SEARCH_PROGRESS_META.lineHeightFp, TYPE_SEARCH_PROGRESS_META.fontSizeFp))
      .fontColor(readerAppColor('TOK_GREEN', appThemeScheme));
    Text(text)
      .fontFamily(TYPE_SEARCH_SUGGESTION_BODY.fontFamily)
      .fontWeight(TYPE_SEARCH_SUGGESTION_BODY.fontWeight)
      .fontSize(TYPE_SEARCH_SUGGESTION_BODY.fontSizeFp)
      .lineHeight(readerLineHeightFp(TYPE_SEARCH_SUGGESTION_BODY.lineHeightFp, TYPE_SEARCH_SUGGESTION_BODY.fontSizeFp))
      .fontColor(readerAppColor('TOK_MUTED', appThemeScheme))
      .maxLines(2)
      .textOverflow({ overflow: TextOverflow.Ellipsis });
  }
  .width('100%')
  .margin({ top: TOK_SPACE_XS })
  .alignItems(VerticalAlign.Top);
}

@Component
export struct SearchEmptyStateView {
  @Prop appThemeScheme: string = 'day';
  @Prop keyword: string = '';
  @Prop searchedSourceCount: number = 0;
  @Prop stoppedEmpty: boolean = false;
  @Prop incomplete: boolean = false;
  @Prop incompleteMessage: string = '';
  @Prop bottomInset: number = 40;
  @Prop verificationEnabled: boolean = false;
  @Prop showRetry: boolean = true;
  onManageSources: () => void = (): void => {};
  onRetry: () => void = (): void => {};

  @Builder
  private leadingIllustration() {
    searchStateIllustrationView(this.appThemeScheme, false);
  }

  @Builder
  private emptyActions() {
    Column({ space: 0 }) {
      Column({ space: 0 }) {
        Text('搜索建议')
          .width('100%')
          .fontFamily(TYPE_SEARCH_SUGGESTION_HEADING.fontFamily)
          .fontWeight(TYPE_SEARCH_SUGGESTION_HEADING.fontWeight)
          .fontSize(TYPE_SEARCH_SUGGESTION_HEADING.fontSizeFp)
          .lineHeight(readerLineHeightFp(TYPE_SEARCH_SUGGESTION_HEADING.lineHeightFp, TYPE_SEARCH_SUGGESTION_HEADING.fontSizeFp))
          .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis });
        searchSuggestionRow('检查书名拼写是否正确', this.appThemeScheme);
        searchSuggestionRow('尝试更短的关键词或作者名', this.appThemeScheme);
        searchSuggestionRow('前往书源管理添加或启用更多书源', this.appThemeScheme);
      }
      .width('100%').constraintSize({ maxWidth: 320 })
      .padding({ left: 18.5, right: 18.5, top: 14.5, bottom: 14.5 })
      .margin({ top: 10 })
      .backgroundColor(readerAppColor('TOK_CARD_BG', this.appThemeScheme))
      .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_BORDER', this.appThemeScheme) })
      .borderRadius(12)
      .alignItems(HorizontalAlign.Start)
      .alignSelf(ItemAlign.Center);

      Row({ space: TOK_SPACE_CONTROL_INLINE }) {
        ReaderButton({
          scheme: this.appThemeScheme, specId: 'search-primary', label: '添加更多书源', primary: true,
          onAction: (): void => this.onManageSources(), focusId: '',
        });
        if (this.showRetry) {
          ReaderButton({
            scheme: this.appThemeScheme, specId: 'search-secondary', label: '重新搜索', primary: false,
            onAction: (): void => this.onRetry(),
            focusId: this.verificationEnabled ? 'reader-search-retry' : '',
          });
        }
      }
      .margin({ top: 20 })
      .alignSelf(ItemAlign.Center);
    }.width('100%');
  }

  private resolvedMessage(): string {
    if (this.incomplete) return this.incompleteMessage;
    if (this.stoppedEmpty) {
      return this.searchedSourceCount > 0 ?
        `已搜索 ${this.searchedSourceCount} 个书源后停止，未找到「${this.keyword}」的相关结果` :
        '停止前尚未返回结果，可继续搜索';
    }
    return `已搜索 ${this.searchedSourceCount} 个书源，未找到「${this.keyword}」的相关结果`;
  }

  build() {
    Column() {
      ReaderPageState({
        title: this.stoppedEmpty ? '搜索已停止' : '没有找到相关书籍',
        padded: false,
        message: this.resolvedMessage(),
        leading: (): void => { this.leadingIllustration(); },
        customActions: true,
        actionContent: (): void => { this.emptyActions(); },
      });
    }.width('100%').padding({ top: 50, bottom: this.bottomInset });
  }
}

@Component
export struct SearchSourceRequiredView {
  @Prop appThemeScheme: string = 'day';
  @Prop reason: string = 'noSources';
  @Prop verificationEnabled: boolean = false;
  onManageSources: () => void = (): void => {};
  onBack: () => void = (): void => {};

  @Builder
  private leadingIllustration() {
    searchStateIllustrationView(this.appThemeScheme, false);
  }

  @Builder
  private recoveryActions() {
    Row({ space: TOK_SPACE_CONTROL_INLINE }) {
      ReaderButton({
        scheme: this.appThemeScheme, specId: 'search-primary',
        label: this.reason === 'noSources' ? '添加书源' : '管理书源',
        primary: true, onAction: (): void => this.onManageSources(),
        focusId: this.verificationEnabled ? 'reader-search-source-recovery-primary' : '',
      });
      ReaderButton({
        scheme: this.appThemeScheme, specId: 'search-secondary', label: '返回书架', primary: false,
        onAction: (): void => this.onBack(), focusId: '',
      });
    }.margin({ top: 8 }).alignSelf(ItemAlign.Center);
  }

  build() {
    ReaderPageState({
      title: this.reason === 'noSources' ? '还没有可用书源' : '没有可搜索书籍的书源',
      message: this.reason === 'noSources' ?
        '添加书源后可搜索在线书籍；本地导入的书仍可在上方搜索' :
        '启用可搜索书籍的书源；本地导入的书仍可在上方搜索',
      padded: false,
      leading: (): void => { this.leadingIllustration(); },
      customActions: true,
      actionContent: (): void => { this.recoveryActions(); },
    });
  }
}

@Component
export struct SearchSourceLoadErrorView {
  @Prop appThemeScheme: string = 'day';
  @Prop verificationEnabled: boolean = false;
  onRetry: () => void = (): void => {};
  onBack: () => void = (): void => {};

  @Builder
  private leadingIllustration() {
    searchStateIllustrationView(this.appThemeScheme, true);
  }

  @Builder
  private recoveryActions() {
    Row({ space: TOK_SPACE_CONTROL_INLINE }) {
      ReaderButton({
        scheme: this.appThemeScheme, specId: 'search-primary', label: '重试加载', primary: true,
        onAction: (): void => this.onRetry(),
        focusId: this.verificationEnabled ? 'reader-search-source-recovery-primary' : '',
      });
      ReaderButton({
        scheme: this.appThemeScheme, specId: 'search-secondary', label: '返回书架', primary: false,
        onAction: (): void => this.onBack(), focusId: '',
      });
    }.margin({ top: 8 }).alignSelf(ItemAlign.Center);
  }

  build() {
    ReaderPageState({
      title: '书源列表加载失败',
      message: '在线书源暂不可用；本地导入的书仍可在上方搜索',
      padded: false,
      leading: (): void => { this.leadingIllustration(); },
      customActions: true,
      actionContent: (): void => { this.recoveryActions(); },
    });
  }
}

@Component
export struct SearchErrorStateView {
  @Prop appThemeScheme: string = 'day';
  @Prop title: string = '搜索失败';
  @Prop message: string = '';
  @Prop bottomInset: number = 40;
  @Prop verificationEnabled: boolean = false;
  @Prop showRetry: boolean = true;
  @Prop canRetry: boolean = true;
  onRetry: () => void = (): void => {};
  onManageSources: () => void = (): void => {};

  @Builder
  private leadingIllustration() {
    searchStateIllustrationView(this.appThemeScheme, true);
  }

  @Builder
  private errorActions() {
    Column() {
      if (this.showRetry) {
        ReaderButton({
          scheme: this.appThemeScheme, specId: 'search-error-retry', label: '重新搜索',
          actionEnabled: this.canRetry, onAction: (): void => this.onRetry(),
          focusId: this.verificationEnabled ? 'reader-search-retry' : '',
        });
      }
      ReaderButton({
        scheme: this.appThemeScheme, specId: 'search-error-source', label: '检查书源',
        onAction: (): void => this.onManageSources(),
      });
    }.width('100%');
  }

  build() {
    Column() {
      ReaderPageState({
        title: this.title,
        message: this.message,
        padded: false,
        leading: (): void => { this.leadingIllustration(); },
        customActions: true,
        actionContent: (): void => { this.errorActions(); },
      });
    }.width('100%').padding({ top: 96, bottom: this.bottomInset });
  }
}

@Component
export struct SearchMainNoticesView {
  @Prop appThemeScheme: string = 'day';
  @Prop resultCount: number = 0;
  @Prop summaryHeight: number = 0;
  @Prop summaryStacked: boolean = false;
  @Prop fontScale: number = 1;
  @Prop progressFraction: number = 0;
  @Prop filtersExpanded: boolean = false;
  @Prop filterIdentity: string = '';
  @Prop filterFocusId: string = '';
  @Prop selectedGroupName: string = '全部';
  @Prop selectedContentType: SearchContentType = '全部类型';
  @Prop taskStatusExpanded: boolean = false;
  @Prop taskIdentity: string = '';
  @Prop taskFocusId: string = '';
  @Prop triggerWidth: number = 0;
  @Prop progressText: string = '';
  @Prop statusLabel: string = '';
  @Prop partialText: string = '';
  @Prop failed: number = 0;
  @Prop skipped: number = 0;
  onToggleFilter: (identity: string, expanded: boolean) => void = (): void => {};
  onToggleTask: (identity: string, expanded: boolean) => void = (): void => {};

  build() {
    Column() {
      Row({ space: 8 }) {
        Flex({
          direction: this.summaryStacked ? FlexDirection.Column : FlexDirection.Row,
          alignItems: this.summaryStacked ? ItemAlign.Start : ItemAlign.Center,
        }) {
          Text() {
            Span('搜索结果 · ');
            Span(`${this.resultCount}`).fontWeight(FontWeight.Medium);
          }
            .fontFamily(TYPE_SEARCH_RESULT_COUNT.fontFamily)
            .fontWeight(TYPE_SEARCH_RESULT_COUNT.fontWeight)
            .fontSize(TYPE_SEARCH_RESULT_COUNT.fontSizeFp)
            .lineHeight(readerLineHeightFp(TYPE_SEARCH_RESULT_COUNT.lineHeightFp, TYPE_SEARCH_RESULT_COUNT.fontSizeFp))
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme))
            .minFontScale(Math.min(1, this.fontScale))
            .maxFontScale(Math.max(1, this.fontScale))
            .layoutWeight(this.summaryStacked ? 0 : 1);
        }.layoutWeight(1);
        ReaderSearchFilterTrigger({
          expanded: this.filtersExpanded,
          presentationIdentity: this.filterIdentity,
          triggerFocusId: this.filterFocusId,
          selectedGroup: this.selectedGroupName,
          selectedType: this.selectedContentType,
          onToggle: this.onToggleFilter,
        });
      }.width('100%').constraintSize({ minHeight: this.summaryHeight });

      ReaderSearchTaskTrigger({
        expanded: this.taskStatusExpanded,
        presentationIdentity: this.taskIdentity,
        triggerFocusId: this.taskFocusId,
        triggerWidth: Math.max(0, this.triggerWidth - SEARCH_RESULT_GEOMETRY.filterActionSize - 8),
        progressText: this.progressText,
        statusLabel: this.statusLabel,
        partialText: this.partialText,
        failed: this.failed,
        skipped: this.skipped,
        onToggle: this.onToggleTask,
      });

      Row() {
        Blank().width(`${this.progressFraction * 100}%`).height(2)
          .backgroundColor(readerAppColor('TOK_GREEN', this.appThemeScheme));
      }.width('100%').height(2).backgroundColor(readerAppColor('TOK_BORDER', this.appThemeScheme))
        .borderRadius(1);
    }
    .width('100%')
    .padding({ bottom: 8 })
    .backgroundColor(readerAppColor('TOK_PAPER', this.appThemeScheme));
  }
}

@Component
export struct SearchResultSheetsView {
  @Prop appThemeScheme: string = 'day';
  @Prop reduceMotion: boolean = false;
  @Prop filterSheetIdentity: string = '';
  @Prop filtersExpanded: boolean = false;
  @Prop filterSheetWidth: number = 0;
  @Prop filterIdentity: string = '';
  @Prop selectedGroupName: string = '全部';
  @Prop selectedContentType: SearchContentType = '全部类型';
  @Prop taskSheetIdentity: string = '';
  @Prop taskStatusExpanded: boolean = false;
  @Prop taskSheetWidth: number = 0;
  @Prop taskIdentity: string = '';
  @Prop progressText: string = '';
  @Prop searching: boolean = false;
  @Prop partialText: string = '';
  @Prop failed: number = 0;
  @Prop skipped: number = 0;
  @Prop failedText: string = '';
  @Prop skippedText: string = '';
  @Prop canRetry: boolean = false;
  @Prop retryIdentity: string = '';
  onOpenFilter: (identity: string) => void = (): void => {};
  onDismissFilter: (identity: string) => void = (): void => {};
  onClosedFilter: (identity: string) => void = (): void => {};
  onResetFilters: (identity: string) => void = (): void => {};
  onSelectGroup: (value: string, identity: string) => void = (): void => {};
  onSelectType: (value: SearchContentType, identity: string) => void = (): void => {};
  onOpenTask: (identity: string) => void = (): void => {};
  onDismissTask: (identity: string) => void = (): void => {};
  onClosedTask: (identity: string) => void = (): void => {};
  onRetryTask: (identity: string, retryIdentity: string) => void = (): void => {};

  @Builder
  private filterContent() {
    ReaderSearchFilterPanel({
      expanded: this.filtersExpanded,
      presentationIdentity: this.filterIdentity,
      surfaceWidth: this.filterSheetWidth,
      selectedGroup: this.selectedGroupName,
      selectedType: this.selectedContentType,
      onReset: this.onResetFilters,
      onDismiss: this.onDismissFilter,
      onGroup: this.onSelectGroup,
      onType: this.onSelectType,
    });
  }

  @Builder
  private taskContent() {
    ReaderSearchTaskPanel({
      expanded: this.taskStatusExpanded,
      presentationIdentity: this.taskIdentity,
      progressText: this.progressText,
      searching: this.searching,
      partialText: this.partialText,
      failed: this.failed,
      skipped: this.skipped,
      failedText: this.failedText,
      skippedText: this.skippedText,
      canRetry: this.canRetry,
      retryIdentity: this.retryIdentity,
      onDismiss: this.onDismissTask,
      onRetry: this.onRetryTask,
    });
  }

  build() {
    Stack() {
      if (this.filterSheetIdentity.length > 0) {
        ForEach([this.filterSheetIdentity], (identity: string): void => {
          ReaderBottomSheet({
            visible: this.filtersExpanded,
            specId: 'search-result-filter',
            surfaceWidth: this.filterSheetWidth,
            scheme: this.appThemeScheme,
            reduceMotion: this.reduceMotion,
            nativeId: 'reader-search-sheet:filter',
            drainPendingClose: true,
            scrollable: false,
            onOpening: (): void => this.onOpenFilter(identity),
            onRequestClose: (): void => this.onDismissFilter(identity),
            onClosed: (): void => this.onClosedFilter(identity),
            content: (): void => { this.filterContent(); },
          });
        }, (identity: string): string => identity);
      }
      if (this.taskSheetIdentity.length > 0) {
        ForEach([this.taskSheetIdentity], (identity: string): void => {
          ReaderBottomSheet({
            visible: this.taskStatusExpanded,
            specId: 'search-task-status',
            surfaceWidth: this.taskSheetWidth,
            scheme: this.appThemeScheme,
            reduceMotion: this.reduceMotion,
            nativeId: 'reader-search-sheet:task',
            drainPendingClose: true,
            scrollable: false,
            onOpening: (): void => this.onOpenTask(identity),
            onRequestClose: (): void => this.onDismissTask(identity),
            onClosed: (): void => this.onClosedTask(identity),
            content: (): void => { this.taskContent(); },
          });
        }, (identity: string): string => identity);
      }
    }.width('100%').height('100%').hitTestBehavior(HitTestMode.Transparent);
  }
}
