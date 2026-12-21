import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../../common/ErrorMessage';
import { ReaderRuntimeOwner } from '../ReaderRuntimeOwner';
import { ReaderTransientFeedback, READER_FEEDBACK_EXTENDED_MS } from '../../ui/feedback/ReaderTransientFeedback';
import { readerAppColor } from '../../ui/foundation/ReaderAppColors';
import {
  ReaderNativeAlertOwner,
  type ReaderNativeAlertLease,
  type ReaderNativeAlertOptions,
  type ReaderNativeAlertSpecId,
} from '../../ui/platform/ReaderNativeAlertOwner';
import { ReaderCoreGateway } from '../ReaderCoreGateway';
import type { ReadingBookDetail } from '../../common/reading/ReadingBookDetail';
import type {
  BookRemovalDialogPresentation,
  BookshelfDetailPresentation,
  BookshelfGroupPresentation,
  BookshelfReadPresentation,
} from '../../features/bookshelf/presentation/BookshelfPresentations';
import type { ReadingEntryPresentation } from '../../features/reading/presentation/ReadingEntryPresentation';
import type { ReaderRoute } from '../navigation/ReaderNavigation';

const DOMAIN = 0x5244;

export interface AppRouteOverlayDialogHost {
  readonly ui: () => UIContext;
  readonly route: () => ReaderRoute;
  readonly navigationGeneration: () => number;
  readonly mounting: () => number;
  readonly mountedOwner: () => ReaderRuntimeOwner | undefined;
  readonly currentReadingRuntime: () => ReaderRuntimeOwner | undefined;
  readonly isCurrentRuntime: (owner: ReaderRuntimeOwner | undefined) => boolean;
  readonly retired: () => boolean;
  readonly foreground: () => boolean;
  readonly webCapturesInput: () => boolean;
  readonly scheme: () => string;
  readonly detailContentIsForeground: () => boolean;
  readonly readerContentInputCurrent: (readerIdentity: string) => boolean;
  readonly currentReaderPresentationIdentity: () => string;
  readonly transientFeedback: ReaderTransientFeedback;
  readonly nativeAlertOwner: ReaderNativeAlertOwner;
  readonly detailShelf: BookshelfDetailPresentation;
  readonly shelfRead: BookshelfReadPresentation;
  readonly shelfGroupPresentation: BookshelfGroupPresentation;
  readonly bookRemovalConfirmation: BookRemovalDialogPresentation;
  readonly readingEntry: ReadingEntryPresentation;
  readonly refreshBookshelf: () => void;
  readonly groupBlocked?: () => boolean;
  readonly isDetailDirectoryRoute: () => boolean;
}

export function showAppIndexAlert(
  host: AppRouteOverlayDialogHost,
  spec: ReaderNativeAlertSpecId,
  options: ReaderNativeAlertOptions,
  isCurrent: () => boolean = (): boolean => true,
): ReaderNativeAlertLease | undefined {
  if (host.retired() || !host.foreground() || host.webCapturesInput()) return undefined;
  try {
    const owner = ReaderRuntimeOwner.current();
    const generation = host.navigationGeneration();
    const route = host.route();
    const current = (): boolean => {
      if (host.retired() || !host.foreground() || host.webCapturesInput()) return false;
      try {
        return host.isCurrentRuntime(owner) && generation === host.navigationGeneration() &&
          host.route() === route && isCurrent();
      } catch (_) {
        return false;
      }
    };
    return host.nativeAlertOwner.present(
      (native: ReaderNativeAlertOptions): void => host.ui().showAlertDialog(native),
      spec,
      options,
      current,
    );
  } catch (error) {
    // The native notice is a separate platform outcome. A durable import,
    // deletion or read ACK must survive a synchronous presentation failure.
    try {
      hilog.warn(DOMAIN, 'Reader', 'Native Alert presentation failed: %{private}s', errorMessageOf(error));
    } catch (_) { /* Logging the alert failure is best-effort; the durable outcome is already kept. */ }
    return undefined;
  }
}

export function confirmAppDirectoryCacheClear(
  host: AppRouteOverlayDialogHost,
  title: string,
  message: string,
  accept: () => void,
  current: () => boolean,
): void {
  showAppIndexAlert(host, 'confirmation-cancelable', {
    title,
    message,
    primaryButton: {
      value: '取消',
      action: (): void => {},
    },
    secondaryButton: {
      value: '清除',
      fontColor: readerAppColor('app.action.nativeDestructive', host.scheme()),
      action: accept,
    },
  }, current);
}

export function openAppBookRemovalDialog(
  host: AppRouteOverlayDialogHost,
  message: string,
  action: () => void,
): void {
  const owner = host.mountedOwner();
  if (owner === undefined) return;
  const generation = host.navigationGeneration();
  const mounting = host.mounting();
  const route = host.route();
  const current = (): boolean => !host.retired() && generation === host.navigationGeneration() &&
    mounting === host.mounting() && route === host.route() &&
    host.mountedOwner() === owner && host.isCurrentRuntime(owner) &&
    host.foreground() && !host.webCapturesInput();
  host.bookRemovalConfirmation.open(message, current, action);
}

export async function openAppCurrentDetailGroup(host: AppRouteOverlayDialogHost, identity: string, focusId?: string): Promise<void> {
  const owner = host.mountedOwner(), book = host.readingEntry.book;
  if (owner === undefined || book === undefined) return;
  const active = (): boolean => host.mountedOwner() === owner && host.isCurrentRuntime(owner) && host.detailShelf.isCurrent(identity);
  await openAppShelfGroup(host, owner, book, identity, 'detail', active, host.detailContentIsForeground, focusId);
}

export async function openAppCurrentReaderGroup(host: AppRouteOverlayDialogHost, focusId?: string): Promise<void> {
  const owner = host.currentReadingRuntime(), book = host.readingEntry.book, identity = host.currentReaderPresentationIdentity();
  if (owner === undefined || book === undefined) return;
  const active = (): boolean => host.currentReadingRuntime() === owner && host.readingEntry.sessionActive &&
    host.currentReaderPresentationIdentity() === identity;
  await openAppShelfGroup(host, owner, book, identity, 'reading', active, () => host.readerContentInputCurrent(identity), focusId);
}

async function openAppShelfGroup(host: AppRouteOverlayDialogHost, owner: ReaderRuntimeOwner, book: ReadingBookDetail,
  identity: string, route: ReaderRoute, active: () => boolean, foreground: () => boolean, focusId?: string): Promise<void> {
  const mounting = host.mounting(), navigation = host.navigationGeneration();
  const current = (): boolean => host.route() === route && active() && host.mounting() === mounting &&
    host.navigationGeneration() === navigation && host.readingEntry.inBookshelf && host.groupBlocked?.() !== true &&
    host.readingEntry.book?.sourceId === book.sourceId && host.readingEntry.book?.bookId === book.bookId;
  if (!foreground() || !current()) return;
  try {
    const shelfBook = await new ReaderCoreGateway(owner).loadShelfBook(book.sourceId, book.bookId, current);
    if (!current() || !foreground() || shelfBook?.sourceId !== book.sourceId || shelfBook.bookId !== book.bookId) return;
    host.shelfGroupPresentation.openGroup(owner, shelfBook, identity, current, (group: string): void => {
      if (!current()) return;
      host.readingEntry.acceptConfirmedDetailGroup(book, group);
      host.shelfRead.invalidate();
      host.refreshBookshelf();
    }, (message: string, admitted: () => boolean): void => {
      host.transientFeedback.show(() => host.ui(), { message, duration: READER_FEEDBACK_EXTENDED_MS },
        (): boolean => host.foreground() && current() && admitted());
    }, focusId, foreground);
  } catch (error) {
    if (current()) hilog.warn(DOMAIN, 'Reader', 'Shelf group lookup: %{private}s', errorMessageOf(error));
  }
}

export function showAppOfflineDownloadFeedback(host: AppRouteOverlayDialogHost, message: string): void {
  try {
    host.transientFeedback.show(() => host.ui(), { message },
      (): boolean => host.foreground() && (!host.retired() && host.isCurrentRuntime(host.mountedOwner())));
  } catch (_) {
    // Presentation must not cancel the durable Core download operation.
  }
}

export function showAppBookshelfFeedback(
  host: AppRouteOverlayDialogHost,
  message: string,
  current: () => boolean,
): void {
  try {
    host.transientFeedback.show(() => host.ui(), { message, duration: READER_FEEDBACK_EXTENDED_MS },
      (): boolean => host.foreground() && (host.route() === 'bookshelfMultiSelect' || host.route() === 'bookshelf') &&
        !host.retired() && host.isCurrentRuntime(host.mountedOwner()) && current());
  } catch (_) {
    // Presentation must not cancel the durable Core bookshelf operation.
  }
}

export function showAppDetailSourceSwitchFeedback(
  host: AppRouteOverlayDialogHost,
  sourceName: string,
  current: () => boolean,
): void {
  host.transientFeedback.show(() => host.ui(), {
    message: `详情已切换至 ${sourceName}`,
    duration: READER_FEEDBACK_EXTENDED_MS,
  }, (): boolean => host.foreground() && (host.route() === 'detail' || host.isDetailDirectoryRoute()) &&
    !host.webCapturesInput() && !host.retired() && host.isCurrentRuntime(host.mountedOwner()) && current());
}

export function showAppReadingFailure(host: AppRouteOverlayDialogHost, title: string, message: string): void {
  const detail = host.readingEntry.projectAdmissionFailure(message, host.route() === 'detail' && !host.readingEntry.sessionActive);
  try {
    host.transientFeedback.show(() => host.ui(), { message: `${title}：${detail}`, duration: READER_FEEDBACK_EXTENDED_MS },
      (): boolean => host.foreground() && host.currentReadingRuntime() !== undefined);
  } catch (_) { /* Reading-failure toast is advisory; UI context may already be detached. */ }
}

export function showAppIndexRecoveryNotice(
  host: AppRouteOverlayDialogHost,
  message: string,
  actionLabel: string = '',
  action?: () => void,
  admitted: () => boolean = (): boolean => true,
): void {
  const generation = host.navigationGeneration();
  const route = host.route();
  const owner = host.mountedOwner();
  const mounting = host.mounting();
  const current = (): boolean => !host.retired() && generation === host.navigationGeneration() &&
    route === host.route() && owner === host.mountedOwner() && mounting === host.mounting() &&
    host.isCurrentRuntime(owner) && admitted();
  host.readingEntry.showRecoveryNotice(message, actionLabel, action, current);
}
