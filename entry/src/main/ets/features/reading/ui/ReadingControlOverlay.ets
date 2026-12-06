import type {
  ReadingControlIntent,
  ReadingControlSnapshot,
  ReadingTurnMode,
} from '../application/ReadingSessionContractsV2';

function defaultControlSnapshot(): ReadingControlSnapshot {
  return {
    visible: false,
    bookTitle: '',
    chapterTitle: '',
    chapterIndex: 0,
    totalChapters: 0,
    pageIndex: 0,
    totalPages: 0,
    displayProgress: 0,
    fontSize: 18,
    brightness: 0.5,
    turnMode: 'flat',
    autoPageRunning: false,
    ttsStatus: 'idle',
    themeId: 'paper',
  };
}

@Component
export struct ReadingControlOverlay {
  @Prop snapshot: ReadingControlSnapshot = defaultControlSnapshot();
  onIntent: (intent: ReadingControlIntent) => void = (): void => {};

  build() {
    if (!this.snapshot.visible) {
      Column()
    } else {
      Stack({ alignContent: Alignment.TopStart }) {
        Column()
          .width('100%')
          .height('100%')
          .onClick((): void => {
            this.onIntent({ kind: 'Dismiss' });
          })

        Column() {
          Row({ space: 8 }) {
            Button('返回')
              .minHeight(44)
              .onClick((): void => {
                this.onIntent({ kind: 'Dismiss' });
              })
            Column({ space: 2 }) {
              Text(this.snapshot.bookTitle)
                .fontSize(15)
                .fontWeight(FontWeight.Medium)
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
              Text(this.snapshot.chapterTitle)
                .fontSize(12)
                .maxLines(1)
                .textOverflow({ overflow: TextOverflow.Ellipsis })
            }
            .layoutWeight(1)
            .alignItems(HorizontalAlign.Start)

            Button('书签')
              .minHeight(44)
              .onClick((): void => {
                this.onIntent({ kind: 'ToggleBookmark' });
              })
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 12, bottom: 12 })

          Blank()

          Column({ space: 12 }) {
            Row({ space: 8 }) {
              Text(`第 ${this.snapshot.chapterIndex + 1} 章 · 第 ${this.snapshot.pageIndex + 1}/${Math.max(1, this.snapshot.totalPages)} 页`)
                .fontSize(12)
                .layoutWeight(1)
            }
            .width('100%')

            Slider({
              value: this.snapshot.chapterIndex,
              min: 0,
              max: Math.max(1, this.snapshot.totalChapters - 1),
              step: 1,
            })
              .width('100%')
              .onChange((value: number): void => {
                this.onIntent({ kind: 'SeekChapter', chapterIndex: Math.round(value) });
              })

            Row({ space: 12 }) {
              Text('亮度')
                .fontSize(13)
              Slider({
                value: Math.round(this.snapshot.brightness * 100),
                min: 5,
                max: 100,
                step: 1,
              })
                .layoutWeight(1)
                .onChange((value: number): void => {
                  this.onIntent({ kind: 'SetBrightness', brightness: Math.max(0.05, Math.min(1, value / 100)) });
                })
            }
            .width('100%')

            Row({ space: 8 }) {
              Button('A-')
                .minHeight(44)
                .onClick((): void => {
                  this.onIntent({ kind: 'SetFontSize', fontSize: Math.max(12, this.snapshot.fontSize - 1) });
                })
              Text(`${this.snapshot.fontSize}`)
                .fontSize(14)
              Button('A+')
                .minHeight(44)
                .onClick((): void => {
                  this.onIntent({ kind: 'SetFontSize', fontSize: Math.min(36, this.snapshot.fontSize + 1) });
                })

              Blank()

              ForEach(['bookTurn', 'flat', 'continuous'] as ReadingTurnMode[], (mode: ReadingTurnMode) => {
                Button(mode === 'bookTurn' ? '仿真' : mode === 'flat' ? '平移' : '滚动')
                  .minHeight(44)
                  .onClick((): void => {
                    this.onIntent({ kind: 'SetTurnMode', turnMode: mode });
                  })
              }, (mode: ReadingTurnMode): string => mode)
            }
            .width('100%')

            Row({ space: 8 }) {
              Button('目录')
                .minHeight(44)
                .onClick((): void => {
                  this.onIntent({ kind: 'OpenDirectory' });
                })
              Button(this.snapshot.autoPageRunning ? '停止自动翻页' : '自动翻页')
                .minHeight(44)
                .onClick((): void => {
                  this.onIntent({ kind: 'ToggleAutoPage' });
                })
              Button(this.snapshot.ttsStatus === 'playing' ? '停止朗读' : '朗读')
                .minHeight(44)
                .onClick((): void => {
                  this.onIntent({ kind: 'ToggleTts' });
                })
              Button('替换规则')
                .minHeight(44)
                .onClick((): void => {
                  this.onIntent({ kind: 'OpenReplaceRules' });
                })
            }
            .width('100%')
          }
          .width('100%')
          .padding(16)
        }
        .width('100%')
        .height('100%')
      }
      .width('100%')
      .height('100%')
    }
  }
}
