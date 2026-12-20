import { FrameCallback } from '@kit.ArkUI';
import { readerUiSymbol } from '../../../ui/foundation/ReaderActionIconResources';
import { ReaderMenuActionView } from '../../../ui/surfaces/ReaderActionMenuSurface';
import { readerCanShareOriginal, type RetainedShareFile } from '../application/ReaderShareActions';
import type { ReadingBookDetail } from '../../../common/reading/ReadingBookDetail';

export type DetailDirectoryFocusContext = 'detail' | 'directory' | 'inactive';

export class DetailDirectoryFocusFrame extends FrameCallback {
  private readonly action: () => void;
  constructor(action: () => void) { super(); this.action = action; }
  onFrame(_time: number): void { this.action(); }
  onIdle(_remaining: number): void {}
}

export interface DetailMenuActionsInput {
  readonly scheme: string;
  readonly book: ReadingBookDetail;
  readonly sourceSwitchEnabled: boolean;
  readonly downloadsEnabled: boolean;
  readonly groupEnabled: boolean;
  readonly inBookshelf: boolean;
  readonly removing: boolean;
  readonly bookAvailable: boolean;
  readonly shareAvailable: boolean;
  readonly retainedShareFile: RetainedShareFile | undefined;
}

export function buildDetailMenuActions(input: DetailMenuActionsInput): ReaderMenuActionView[] {
  const actions: ReaderMenuActionView[] = [
    new ReaderMenuActionView('source', '更换书源', input.sourceSwitchEnabled && !input.removing,
      readerUiSymbol('source'), '更换书源', '',
      input.book.sourceId === 'local' ? '本地书籍不支持换源' : '', '', 'default', true),
    new ReaderMenuActionView('cover', '更换封面', input.inBookshelf && !input.removing,
      readerUiSymbol('palette'), '更换封面', '',
      input.inBookshelf ? '也可长按封面' : '加入书架后可更换封面', '', 'default', true),
    new ReaderMenuActionView('downloads', '缓存与下载', input.downloadsEnabled && !input.removing,
      readerUiSymbol('download'), '缓存与下载', '', '', '', 'default', true),
    new ReaderMenuActionView('group', '编辑书籍分组', input.groupEnabled && !input.removing,
      readerUiSymbol('folder'), '编辑书籍分组', '',
      !input.inBookshelf ? '加入书架后可分组' : '', '', 'default', true),
  ];
  if (input.book.contentKind !== 'manga' && input.bookAvailable) {
    const shareEnabled = input.shareAvailable;
    actions.push(
      new ReaderMenuActionView('share-book', '分享书籍信息', shareEnabled,
        readerUiSymbol('share'), '分享书籍信息'),
      new ReaderMenuActionView('share-copy', '复制书籍信息', shareEnabled,
        readerUiSymbol('copy'), '复制书籍信息'),
    );
    if (input.retainedShareFile !== undefined && readerCanShareOriginal(input.book)) {
      actions.push(
        new ReaderMenuActionView('share-file', '分享原文件', shareEnabled,
          readerUiSymbol('import'), '分享原文件'),
        new ReaderMenuActionView('share-save', '保存原书', shareEnabled,
          readerUiSymbol('storage'), '保存原书'),
      );
    }
  }
  return actions;
}

export function detailBookIsAvailable(sourceId: string, inBookshelf: boolean): boolean {
  return sourceId !== 'local' || inBookshelf;
}

export function detailReadingActionText(book: ReadingBookDetail, inBookshelf: boolean, currentChapterIndex: number): string {
  if (!detailBookIsAvailable(book.sourceId, inBookshelf)) return '请重新导入';
  if (book.contentKind === 'manga') return book.mangaPosition === undefined ? '开始阅读' : '继续阅读';
  return currentChapterIndex >= 0 ? '继续阅读' : '开始阅读';
}
