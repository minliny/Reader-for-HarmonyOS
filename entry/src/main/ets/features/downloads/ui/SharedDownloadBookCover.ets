import { NoCoverCover } from '../../../ui/patterns/NoCoverCover';

/** Download-row image lifetime only. Book metadata and row actions stay with
 * the download presentation; empty/failed images use the shared placeholder. */
interface DownloadCoverImageCompletion {
  loadingStatus?: number;
}

@Component
export struct SharedDownloadBookCover {
  @Prop @Watch('resetImage') bookKey: string = '';
  @Prop @Watch('resetImage') coverUrl: string = '';
  @Prop @Watch('resetImage') presentationGeneration: number = 0;
  @Prop coverWidth: number = 0;
  @Prop coverHeight: number = 0;
  @Prop cornerRadius: number = 5;
  @Prop bookTitle: string = '';
  @Prop kindLabel: string = '';
  @State private imageFailed: boolean = false;
  @State private imageLoaded: boolean = false;
  @State private requestGeneration: number = 0;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.resetImage();
  }

  aboutToDisappear(): void {
    this.mounted = false;
  }

  private resetImage(): void {
    this.requestGeneration += 1;
    this.imageFailed = false;
    this.imageLoaded = false;
  }

  private requestIdentity(): string {
    return JSON.stringify([this.bookKey, this.coverUrl.trim(), this.presentationGeneration, this.requestGeneration]);
  }

  private markImageLoaded(identity: string): void {
    if (!this.mounted || identity !== this.requestIdentity()) return;
    this.imageLoaded = true;
  }

  private rejectImage(identity: string): void {
    if (!this.mounted || identity !== this.requestIdentity()) return;
    this.imageFailed = true;
  }

  build() {
    Stack() {
      if (this.coverUrl.trim().length === 0 || this.imageFailed || !this.imageLoaded) {
        NoCoverCover({
          coverWidth: this.coverWidth,
          coverHeight: this.coverHeight,
          cornerRadius: this.cornerRadius,
          glyph: this.bookTitle,
          kindLabel: this.kindLabel,
        });
      }
      if (this.coverUrl.trim().length > 0 && !this.imageFailed) {
        ForEach([this.requestIdentity()], (identity: string): void => {
          Image(this.coverUrl.trim()).width(this.coverWidth).height(this.coverHeight).objectFit(ImageFit.Cover)
            .autoResize(true).sourceSize({
              width: Math.max(1, Math.round(this.getUIContext().vp2px(this.coverWidth))),
              height: Math.max(1, Math.round(this.getUIContext().vp2px(this.coverHeight))),
            })
            .opacity(this.imageLoaded ? 1 : 0)
            .onComplete((event?: DownloadCoverImageCompletion): void => {
              if (event === undefined || event.loadingStatus === undefined || event.loadingStatus === 1) {
                this.markImageLoaded(identity);
              }
            })
            .onError((): void => this.rejectImage(identity));
        }, (identity: string): string => identity);
      }
    }.width(this.coverWidth).height(this.coverHeight);
  }
}
