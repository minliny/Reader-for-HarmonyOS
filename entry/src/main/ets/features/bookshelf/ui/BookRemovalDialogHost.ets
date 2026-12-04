import { BookRemovalDialog } from './BookRemovalDialog';
import { BookRemovalDialogPresentation, type BookRemovalDialogHandle } from '../presentation/BookRemovalDialogPresentation';
import { readerMotionStandardCurve } from '../../../ui/foundation/MotionSpec';
import { readerMotionReducedFadeParam, readerReduceMotionFromStorage } from '../../../ui/foundation/ReaderMotionPolicy';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { defaultNavigationPreferences } from '../../../ui/surfaces/ReaderSurfaceMaterial';
import { resolveReaderModalScrimSpec, type ReaderNavigationPreferences } from '../../../common/HarmonyCapabilityPolicy';

/** Mounted ArkUI owner for the native dialog. The scene supplies admission
 * and the existing bookshelf action through BookRemovalDialogPresentation. */
@Component
export struct BookRemovalDialogHost {
  @StorageLink('readerAppScheme') private appThemeScheme: string = 'day';
  @StorageProp('readerNavigationAppearancePreferences') private appearancePreferences: ReaderNavigationPreferences =
    defaultNavigationPreferences();
  presentation: BookRemovalDialogPresentation | undefined;
  private detach: (() => void) | undefined;

  aboutToAppear(): void {
    const presentation = this.presentation;
    if (presentation === undefined) return;
    this.detach = presentation.attach((message: string, id: number): BookRemovalDialogHandle =>
      this.createDialog(message, id, presentation));
  }

  aboutToDisappear(): void {
    this.detach?.();
    this.detach = undefined;
  }

  private createDialog(message: string, id: number, presentation: BookRemovalDialogPresentation): BookRemovalDialogHandle {
    const reducedMotion = readerReduceMotionFromStorage();
    const curve = readerMotionStandardCurve();
    const scheme = this.appThemeScheme;
    const openDuration = 220;
    const closeDuration = 180;
    const controller: CustomDialogController = new CustomDialogController({
      builder: (): void => this.dialogContent(message, id, controller, presentation, reducedMotion),
      alignment: DialogAlignment.Center,
      customStyle: true,
      autoCancel: true,
      maskColor: resolveReaderModalScrimSpec(this.appearancePreferences, scheme, readerAppColor('app.scrim.modal', scheme)).scrimColor,
      // The content owns the reduced entrance fade after its first layout.
      openAnimation: { duration: reducedMotion ? 0 : openDuration, curve },
      closeAnimation: reducedMotion ? readerMotionReducedFadeParam() : { duration: closeDuration, curve },
      cancel: (): void => presentation.nativeDismissed(id),
      onDidDisappear: (): void => {
        presentation.nativeDismissed(id);
      },
    });
    return {
      open: (): void => {
        controller.open();
      },
      close: (): boolean => {
        controller.close();
        return true;
      },
    };
  }

  @Builder
  private dialogContent(message: string, id: number, controller: CustomDialogController,
    presentation: BookRemovalDialogPresentation, reducedMotion: boolean) {
    BookRemovalDialog({
      controller, message, reducedMotion,
      onCancel: (): void => { presentation.dismiss(id); },
      onConfirm: (): void => presentation.confirm(id),
    });
  }

  build() {
    Blank()
      .width(0)
      .height(0)
      .accessibilityLevel('no-hide-descendants')
      .focusable(false);
  }
}
