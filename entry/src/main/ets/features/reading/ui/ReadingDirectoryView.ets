import type {
  LocalReadingBookmark,
  LocalReadingTocEntry,
} from '../../../common/reading/LocalReadingFlowTypes';

@Component
export struct ReadingDirectoryView {
  @Prop entries: LocalReadingTocEntry[] = [];
  @Prop currentChapterIndex: number = 0;
  @Prop bookmarks: LocalReadingBookmark[] = [];
  @Prop activeTab: 'toc' | 'bookmarks' = 'toc';
  @State private query: string = '';

  onSelectChapter: (chapterIndex: number) => void = (): void => {};
  onSelectBookmark: (chapterIndex: number, chapterOffset: number) => void = (): void => {};
  onDeleteBookmark: (time: number) => void = (): void => {};
  onTabChange: (tab: 'toc' | 'bookmarks') => void = (): void => {};
  onDismiss: () => void = (): void => {};

  private filteredEntries(): LocalReadingTocEntry[] {
    const trimmed = this.query.trim().toLowerCase();
    if (trimmed.length === 0) {
      return this.entries;
    }
    return this.entries.filter((entry: LocalReadingTocEntry): boolean => {
      const label = (entry.displayTitle ?? entry.title).toLowerCase();
      return label.includes(trimmed);
    });
  }

  private filteredBookmarks(): LocalReadingBookmark[] {
    const trimmed = this.query.trim().toLowerCase();
    if (trimmed.length === 0) {
      return this.bookmarks;
    }
    return this.bookmarks.filter((item: LocalReadingBookmark): boolean => {
      return item.chapterTitle.toLowerCase().includes(trimmed) ||
        item.content.toLowerCase().includes(trimmed);
    });
  }

  build() {
    Column({ space: 12 }) {
      Row({ space: 8 }) {
        Button('目录')
          .minHeight(44)
          .onClick((): void => {
            this.onTabChange('toc');
          })
        Button('书签')
          .minHeight(44)
          .onClick((): void => {
            this.onTabChange('bookmarks');
          })
        Blank()
        Button('关闭')
          .minHeight(44)
          .onClick((): void => {
            this.onDismiss();
          })
      }
      .width('100%')

      TextInput({ text: this.query, placeholder: '搜索章节或书签' })
        .height(44)
        .width('100%')
        .onChange((value: string): void => {
          this.query = value;
        })

      if (this.activeTab === 'toc') {
        List({ space: 4 }) {
          ForEach(this.filteredEntries(), (entry: LocalReadingTocEntry) => {
            ListItem() {
              Row() {
                Text(entry.displayTitle ?? entry.title)
                  .fontSize(15)
                  .fontWeight(entry.index === this.currentChapterIndex ? FontWeight.Bold : FontWeight.Normal)
                  .maxLines(2)
                  .textOverflow({ overflow: TextOverflow.Ellipsis })
              }
              .width('100%')
              .constraintSize({ minHeight: 44 })
              .padding({ left: 12, right: 12, top: 8, bottom: 8 })
              .onClick((): void => {
                this.onSelectChapter(entry.index);
              })
            }
          }, (entry: LocalReadingTocEntry): string => `${entry.index}`)
        }
        .width('100%')
        .layoutWeight(1)
      } else {
        List({ space: 4 }) {
          ForEach(this.filteredBookmarks(), (bookmark: LocalReadingBookmark) => {
            ListItem() {
              Row({ space: 8 }) {
                Column({ space: 2 }) {
                  Text(bookmark.chapterTitle)
                    .fontSize(15)
                    .maxLines(1)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  if (bookmark.content.length > 0) {
                    Text(bookmark.content)
                      .fontSize(12)
                      .maxLines(2)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                  }
                }
                .layoutWeight(1)
                .alignItems(HorizontalAlign.Start)

                Button('删除')
                  .minHeight(44)
                  .onClick((): void => {
                    this.onDeleteBookmark(bookmark.time);
                  })
              }
              .width('100%')
              .constraintSize({ minHeight: 44 })
              .padding({ left: 12, right: 12, top: 8, bottom: 8 })
              .onClick((): void => {
                this.onSelectBookmark(bookmark.chapterIndex, bookmark.chapterOffset);
              })
            }
          }, (bookmark: LocalReadingBookmark): string => `${bookmark.time}`)
        }
        .width('100%')
        .layoutWeight(1)
      }
    }
    .width('100%')
    .height('100%')
    .padding(16)
  }
}
