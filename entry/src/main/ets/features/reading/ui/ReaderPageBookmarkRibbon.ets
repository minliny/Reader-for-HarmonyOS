import { PathShape, RectShape } from '@ohos.arkui.shape';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import {
  READER_BOOKMARK_GLYPH_HEIGHT_VP,
  READER_BOOKMARK_RIBBON_HEIGHT,
  READER_BOOKMARK_RIBBON_LATCH_ADD_SCALE,
  READER_BOOKMARK_RIBBON_LATCH_REMOVE_SCALE,
  READER_BOOKMARK_RIBBON_WIDTH,
} from '../presentation/ReaderBookmarkProjection';

@Component
export struct ReaderPageBookmarkGlyph {
  @StorageProp('readerWindowMetricsRevision') private metricsRevision: number = 0;
  @Prop color: ResourceColor = Color.Black;
  @Prop filled: boolean = false;
  @Prop heightVp: number = READER_BOOKMARK_GLYPH_HEIGHT_VP;

  private widthVp(): number {
    return this.heightVp * READER_BOOKMARK_RIBBON_WIDTH / READER_BOOKMARK_RIBBON_HEIGHT;
  }

  private vpToPx(): number {
    try {
      const px = this.getUIContext().vp2px(1);
      return Number.isFinite(px) && px > 0 ? px : 1;
    } catch (_error) {
      return 1;
    }
  }

  private pathCommands(): string {
    this.metricsRevision;
    // Path commands take pixels. Keep the original silhouette and scale both
    // axes equally for the bookmark button and the paper-top ribbon.
    const unit = this.vpToPx() * this.heightVp / READER_BOOKMARK_RIBBON_HEIGHT;
    return `M${1.4 * unit},${0.7 * unit} H${16.6 * unit} V${26.8 * unit} ` +
      `L${9 * unit},${21.5 * unit} L${1.4 * unit},${26.8 * unit} Z`;
  }

  build() {
    Path({ width: this.widthVp(), height: this.heightVp, commands: this.pathCommands() })
      .fill(this.filled ? this.color : Color.Transparent).stroke(this.color)
      .strokeWidth(1.4).strokeLineJoin(LineJoinStyle.Round)
      .accessibilityLevel('no').hitTestBehavior(HitTestMode.None);
  }
}

/** One clipped paper-top actor. Its same vector silhouette receives the moving fill mask. */
@Component
export struct ReaderPageBookmarkRibbon {
  @Prop x: number = 0;
  @Prop paperTop: number = 0;
  @Prop stretchY: number = 1;
  @Prop latchScaleY: number = 1;
  @Prop offsetY: number = 0;
  @Prop fillHeight: number = 0;
  @Prop alpha: number = 0;
  @Prop night: boolean = false;
  @Prop bookmarked: boolean = false;

  private ink(): string {
    return readerAppColor('TOK_READ_PRIMARY', this.night ? 'night' : 'day');
  }

  private effectiveScaleY(): number {
    if (this.latchScaleY < 1) {
      return Math.max(READER_BOOKMARK_RIBBON_LATCH_REMOVE_SCALE, this.latchScaleY);
    }
    return Math.min(READER_BOOKMARK_RIBBON_LATCH_ADD_SCALE, Math.max(this.stretchY, this.latchScaleY));
  }

  private vpToPx(): number {
    try {
      const px = this.getUIContext().vp2px(1);
      return Number.isFinite(px) && px > 0 ? px : 1;
    } catch (_error) {
      return 1;
    }
  }

  private fillClipShape(): RectShape {
    const height = Math.max(0, Math.min(READER_BOOKMARK_RIBBON_HEIGHT, this.fillHeight));
    return new RectShape().width(`${READER_BOOKMARK_RIBBON_WIDTH}vp`).height(`${height}vp`);
  }

  private topClipShape(): PathShape | undefined {
    if (this.offsetY >= 0) return undefined;
    const unit = this.vpToPx();
    const top = Math.max(0, -this.offsetY) * unit;
    const bottom = Math.max(top, Math.min(READER_BOOKMARK_RIBBON_HEIGHT, READER_BOOKMARK_RIBBON_HEIGHT - this.offsetY) * unit);
    const width = READER_BOOKMARK_RIBBON_WIDTH * unit;
    return new PathShape().commands(`M 0 ${top} H ${width} V ${bottom} H 0 Z`);
  }

  build() {
    Stack({ alignContent: Alignment.TopStart }) {
      Stack({ alignContent: Alignment.TopStart }) {
        ReaderPageBookmarkGlyph({ color: this.ink(), heightVp: READER_BOOKMARK_RIBBON_HEIGHT })
          .position({ x: 0, y: 0 });
        Stack({ alignContent: Alignment.TopStart }) {
          ReaderPageBookmarkGlyph({ color: this.ink(), heightVp: READER_BOOKMARK_RIBBON_HEIGHT, filled: true })
            .position({ x: 0, y: 0 });
        }
        .width(READER_BOOKMARK_RIBBON_WIDTH).height(READER_BOOKMARK_RIBBON_HEIGHT)
        .clipShape(this.fillClipShape())
        .opacity(this.fillHeight > 0.01 ? 1 : 0)
        .position({ x: 0, y: 0 });
      }
      .width(READER_BOOKMARK_RIBBON_WIDTH).height(READER_BOOKMARK_RIBBON_HEIGHT)
      .clipShape(this.topClipShape())
      .translate({ y: this.offsetY }).opacity(this.alpha);
    }
    .width(READER_BOOKMARK_RIBBON_WIDTH).height(READER_BOOKMARK_RIBBON_HEIGHT)
    .position({ x: this.x, y: this.paperTop })
    .scale({ x: 1, y: this.effectiveScaleY(), centerX: '50%', centerY: 0 })
    .accessibilityText('本页已添加书签').accessibilityLevel(this.bookmarked ? 'yes' : 'no')
    .hitTestBehavior(HitTestMode.None);
  }
}
