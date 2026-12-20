import { ReaderFormField } from '../../../ui/controls/ReaderFormField';
import { ReaderPasteButton } from '../../../ui/controls/ReaderPasteButton';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { ReaderSymbolIcon } from '../../../ui/foundation/ReaderSymbolIcon';
import { MESSAGE_BODY, MESSAGE_META } from '../../../ui/foundation/ReaderMessageStyle';
import { TOK_BORDER_W, TOK_SPACE_XS } from '../../../ui/foundation/ReaderTokens';
import { TYPE_FORM_ACTION, readerLineHeightFp } from '../../../ui/foundation/ReaderTypography';
import { ReaderEditingScrollBinding } from '../../../ui/layout/ReaderEditingScrollBinding';
import { ReaderEditingVisibility } from '../../../ui/layout/ReaderEditingVisibility';
import { ReaderDialogHost } from '../../../ui/surfaces/ReaderDialogHost';
import { DialogActionView, ReaderDialogSurface } from '../../../ui/surfaces/ReaderDialogSurface';
import { readerImportCardTransition, readerImportOverlayTransition } from '../../../ui/surfaces/ReaderImportDialogStyle';
import { ReaderTransientToast } from '../../../ui/feedback/ReaderTransientToast';
import {
  COVER_CHANGE_ASPECT_HEIGHT,
  COVER_CHANGE_ASPECT_WIDTH,
  COVER_CHANGE_RADIUS_VP,
  COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP,
  COVER_CHANGE_URL_PREVIEW_DEBOUNCE_MS,
  validateCoverImageUrl,
} from '../../../common/reading/CoverChangePolicy';
import { CoverFailedHatch } from './CoverChangeSheet';

type UrlPreviewState = 'idle' | 'invalid' | 'loading' | 'ready' | 'error';

/**
 * Manual cover URL input dialog reusing ReaderDialogSurface('json-import'),
 * ReaderFormField('form-url'), and ReaderPasteButton.
 *
 * Rules from cover-change.visual.json:
 * - http(s):// only
 * - auto-preview 500ms after typing stops
 * - red error text below field (no red border)
 * - full-width primary '应用' enabled only after preview succeeds
 * - no Cancel button (top-right close X only)
 */
@Component
export struct CoverUrlInputDialog {
  private readonly editingHost: ReaderEditingVisibility = new ReaderEditingVisibility();
  private readonly editingScroll: ReaderEditingScrollBinding = new ReaderEditingScrollBinding();
  private readonly editingScroller: Scroller = new Scroller();
  @StorageProp('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerAppForeground') @Watch('onForegroundChanged') private foreground: boolean = true;
  @StorageProp('readerReduceMotion') private reduceMotion: boolean = false;
  @Prop @Watch('onVisibleChanged') visible: boolean = false;
  @Prop applying: boolean = false;
  @Prop openingId: number = 0;
  pasteClipboard?: (
    authorized: boolean,
    isCurrent: () => boolean,
    onText: (text: string) => void,
    onProblem: (message: string) => void,
  ) => Promise<void> = undefined;
  retireClipboardPaste?: () => void = undefined;
  onDismiss: () => void = (): void => {};
  onApply: (url: string) => void = (_url: string): void => {};

  @State private urlDraft: string = '';
  @State private urlInputRevision: number = 0;
  @State private previewState: UrlPreviewState = 'idle';
  @State private previewUrl: string = '';
  @State private previewWidth: number = 0;
  @State private previewHeight: number = 0;
  @State private errorMessage: string = '';
  private debounceTimer: number | undefined = undefined;
  private previewGeneration: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.clearDebounce();
    this.previewGeneration += 1;
    this.retireClipboardPaste?.();
  }

  private onForegroundChanged(): void {
    if (!this.foreground) this.retireClipboardPaste?.();
  }

  private onVisibleChanged(): void {
    if (!this.visible) {
      this.clearDebounce();
      this.previewGeneration += 1;
      this.retireClipboardPaste?.();
      this.urlDraft = '';
      this.urlInputRevision += 1;
      this.previewState = 'idle';
      this.previewUrl = '';
      this.previewWidth = 0;
      this.previewHeight = 0;
      this.errorMessage = '';
    }
  }

  private clearDebounce(): void {
    if (this.debounceTimer === undefined) return;
    clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
  }

  private updateDraft(revision: number, value: string): void {
    if (!this.mounted || revision !== this.urlInputRevision || this.applying) return;
    this.urlDraft = value;
    this.schedulePreview(value);
  }

  private pasteUrl(result: PasteButtonOnClickResult): void {
    if (this.applying || this.pasteClipboard === undefined) return;
    void this.pasteClipboard(
      result === PasteButtonOnClickResult.SUCCESS,
      (): boolean => this.mounted && this.foreground && !this.applying,
      (text: string): void => {
        const trimmed = text.trim();
        this.urlDraft = trimmed;
        this.urlInputRevision += 1;
        this.schedulePreview(trimmed);
      },
      (message: string): void => {
        this.errorMessage = message;
        this.previewState = 'invalid';
        this.previewUrl = '';
        this.previewWidth = 0;
        this.previewHeight = 0;
      },
    );
  }

  private schedulePreview(raw: string): void {
    this.clearDebounce();
    const generation = ++this.previewGeneration;
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      this.previewState = 'idle';
      this.previewUrl = '';
      this.previewWidth = 0;
      this.previewHeight = 0;
      this.errorMessage = '';
      return;
    }
    const validated = validateCoverImageUrl(trimmed);
    if (validated === undefined) {
      this.previewState = 'invalid';
      this.previewUrl = '';
      this.previewWidth = 0;
      this.previewHeight = 0;
      this.errorMessage = '仅支持 http(s) 图片链接';
      return;
    }
    this.errorMessage = '';
    this.previewUrl = '';
    this.previewWidth = 0;
    this.previewHeight = 0;
    this.previewState = 'loading';
    this.debounceTimer = setTimeout((): void => {
      this.debounceTimer = undefined;
      if (!this.mounted || generation !== this.previewGeneration) return;
      this.previewUrl = validated;
    }, COVER_CHANGE_URL_PREVIEW_DEBOUNCE_MS);
  }

  private handlePreviewComplete(url: string, width: number, height: number): void {
    if (!this.mounted || url !== this.previewUrl) return;
    this.previewWidth = Number.isFinite(width) && width > 0 ? Math.round(width) : 0;
    this.previewHeight = Number.isFinite(height) && height > 0 ? Math.round(height) : 0;
    this.previewState = 'ready';
    this.errorMessage = '';
  }

  private handlePreviewError(url: string): void {
    if (!this.mounted || url !== this.previewUrl) return;
    this.previewWidth = 0;
    this.previewHeight = 0;
    this.previewState = 'error';
    this.errorMessage = '图片无法加载，请检查链接是否可以直接访问';
  }

  private previewMetaText(): string {
    if (this.previewWidth > 0 && this.previewHeight > 0) {
      return `${this.previewWidth} × ${this.previewHeight} · 应用后替换当前封面`;
    }
    return '应用后替换当前封面';
  }

  private submitApply(): void {
    if (!this.mounted || this.applying || this.previewState !== 'ready') return;
    const validated = validateCoverImageUrl(this.previewUrl);
    if (validated === undefined) return;
    this.onApply(validated);
  }

  build() {
    Column()
      .width(0)
      .height(0)
      .hitTestBehavior(HitTestMode.None)
      .accessibilityLevel('no')
      .bindContentCover(this.visible, this.dialogCoverContent, {
        modalTransition: ModalTransition.NONE,
        backgroundColor: Color.Transparent,
        onWillDismiss: (_action: DismissContentCoverAction): void => {
          if (this.mounted && this.visible && !this.applying) this.onDismiss();
        },
      });
  }

  @Builder
  private dialogCoverContent() {
    Stack({ alignContent: Alignment.Bottom }) {
      ReaderDialogHost({
        scrimRole: 'modal',
        scroller: this.editingScroller,
        viewportNativeId: this.editingScroll.id,
        overlayChromeToken: `cover-url-dialog:${this.openingId}`,
        overlayChromeOwner: 'cover-url-dialog',
        overlayChromeMountId: `reader-cover-url-dialog:${this.openingId}`,
        overlayChromeAccepts: (): boolean => this.mounted && this.visible,
        onDismiss: (): void => { if (!this.applying) this.onDismiss(); },
        onScrollAppeared: (): void => this.editingScroll.mount(this.getUIContext(), this.editingHost, this.editingScroller),
        onScrollDisappeared: (): void => this.editingScroll.unmount(),
        onScrollChanged: (): void => this.editingHost.refresh(),
        content: (widthVp: number, _heightVp: number): void => { this.dialogCard(widthVp); },
      })
        .id(`reader-cover-url-dialog:${this.openingId}`)
        .focusable(true)
        .focusScopeId(`reader-cover-url-dialog:${this.openingId}`, true, false)
        .transition(readerImportOverlayTransition(this.reduceMotion));
      ReaderTransientToast({
        priority: 30,
        bounded: true,
        bottomOffset: COVER_CHANGE_TOAST_BOTTOM_OFFSET_VP,
      });
    }.width('100%').height('100%');
  }

  @Builder
  private dialogCard(widthVp: number) {
    ReaderDialogSurface({
      specId: 'json-import',
      containerWidthVp: widthVp,
      title: '自定义图片链接',
      showCloseButton: true,
      closeEnabled: !this.applying,
      nativeId: 'reader-cover-url-dialog-surface',
      actions: [new DialogActionView('apply', '应用', 'primary', this.previewState === 'ready' && !this.applying, false, 'reader-cover-url-apply')],
      onAction: (id: string): void => { if (id === 'apply') this.submitApply(); },
      onClose: (): void => { if (!this.applying) this.onDismiss(); },
      body: (): void => { this.dialogBody(); },
    })
      .transition(readerImportCardTransition(this.reduceMotion))
      .hitTestBehavior(HitTestMode.Default);
  }

  @Builder
  private dialogBody() {
    Column({ space: 8 }) {
      Column({ space: TOK_SPACE_XS }) {
        Row({ space: TOK_SPACE_XS }) {
          Text('图片链接')
            .layoutWeight(1)
            .fontFamily(TYPE_FORM_ACTION.fontFamily)
            .fontWeight(TYPE_FORM_ACTION.fontWeight)
            .fontSize(TYPE_FORM_ACTION.fontSizeFp)
            .fontColor(readerAppColor('TOK_INK', this.appThemeScheme));
          ReaderPasteButton({
            scheme: this.appThemeScheme,
            actionEnabled: !this.applying,
            compact: true,
            controlId: 'reader-cover-url-paste',
            onPaste: (result: PasteButtonOnClickResult): void => this.pasteUrl(result),
          });
        }.width('100%').alignItems(VerticalAlign.Center);

        ForEach([this.urlInputRevision], (revision: number): void => {
          ReaderFormField({
            editingHost: this.editingHost,
            isEditable: !this.applying,
            clearable: true,
            scheme: this.appThemeScheme,
            specId: 'form-url',
            text: this.urlDraft,
            placeholder: 'https://example.com/cover.jpg',
            fieldAccessibilityLabel: '图片链接',
            onTextChange: (value: string): void => this.updateDraft(revision, value),
            onSubmit: (): void => { if (revision === this.urlInputRevision) this.submitApply(); },
          });
        }, (revision: number): string => `cover-url-field:${revision}`);

        Text(this.errorMessage.length > 0 ? this.errorMessage : '中')
          .id('reader-cover-url-error')
          .width('100%')
          .constraintSize({ minHeight: readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp) })
          .fontFamily(MESSAGE_BODY.fontFamily as string)
          .fontSize(MESSAGE_BODY.fontSizeFp)
          .lineHeight(readerLineHeightFp(MESSAGE_BODY.lineHeightFp, MESSAGE_BODY.fontSizeFp))
          .fontColor(readerAppColor('TOK_DANGER', this.appThemeScheme))
          .opacity(this.errorMessage.length > 0 ? 1 : 0)
          .accessibilityLevel(this.errorMessage.length > 0 ? 'auto' : 'no');
      }.width('100%').alignItems(HorizontalAlign.Start);

      // Compact horizontal preview row matching cover-change-ui-draft.html (7a/7b).
      Row({ space: 12 }) {
        Stack({ alignContent: Alignment.Center }) {
          if (this.previewUrl.length > 0) {
            Image(this.previewUrl)
              .width('100%').height('100%')
              .objectFit(ImageFit.Cover)
              .borderRadius(COVER_CHANGE_RADIUS_VP)
              .opacity(this.previewState === 'ready' ? 1 : 0)
              .onComplete((event): void => {
                if (event !== undefined && event.loadingStatus === 1) {
                  this.handlePreviewComplete(this.previewUrl, event.width, event.height);
                }
              })
              .onError((): void => this.handlePreviewError(this.previewUrl));
          }
          if (this.previewState === 'error') {
            CoverFailedHatch({ scheme: this.appThemeScheme });
            ReaderSymbolIcon({
              symbol: readerUiSymbol('pictureDamage'),
              iconSize: 18,
              iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme),
            });
          } else if (this.previewState !== 'ready') {
            ReaderSymbolIcon({
              symbol: readerUiSymbol('picture'),
              iconSize: 18,
              iconColor: readerAppColor('TOK_MUTED', this.appThemeScheme),
            });
          }
        }
        .width(56)
        .aspectRatio(COVER_CHANGE_ASPECT_WIDTH / COVER_CHANGE_ASPECT_HEIGHT)
        .backgroundColor(readerAppColor('TOK_SURFACE_FIELD', this.appThemeScheme))
        .border({ width: TOK_BORDER_W, color: readerAppColor('TOK_LINE', this.appThemeScheme) })
        .borderRadius(COVER_CHANGE_RADIUS_VP)
        .clip(true);

        Column({ space: 2 }) {
          if (this.previewState === 'loading') {
            Row({ space: 6 }) {
              LoadingProgress()
                .width(12).height(12)
                .color(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme));
              Text('正在加载预览…')
                .fontFamily(MESSAGE_META.fontFamily as string)
                .fontSize(12)
                .lineHeight('18fp')
                .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
            }.alignItems(VerticalAlign.Center);
          } else if (this.previewState === 'ready') {
            Text('预览成功')
              .fontFamily(TYPE_FORM_ACTION.fontFamily)
              .fontWeight(FontWeight.Medium)
              .fontSize(13)
              .lineHeight('18fp')
              .fontColor(readerAppColor('TOK_PRIMARY_DARK', this.appThemeScheme));
            Text(this.previewMetaText())
              .fontFamily(MESSAGE_META.fontFamily as string)
              .fontSize(12)
              .lineHeight('18fp')
              .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
          } else {
            Text(this.previewState === 'idle' ? '输入后自动预览' : '无法预览')
              .fontFamily(MESSAGE_META.fontFamily as string)
              .fontSize(12)
              .lineHeight('18fp')
              .fontColor(readerAppColor('TOK_MUTED', this.appThemeScheme));
          }
        }
        .layoutWeight(1)
        .alignItems(HorizontalAlign.Start);
      }
      .width('100%')
      .alignItems(VerticalAlign.Center);
    }.width('100%');
  }
}
