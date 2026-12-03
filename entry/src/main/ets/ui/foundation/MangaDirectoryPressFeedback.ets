import { ColorMetrics, LengthMetrics } from '@kit.ArkUI';
import { DIRECTORY_CHROME_VISUAL as MANGA_DIRECTORY_VISUAL, mangaDirectoryColor } from './ReaderDirectoryChromeVisual';

/** Demo button opacity and keyboard focus box. ArkUI owns press, release,
 * cancel, disabled and focus states; this adapter preserves selected surfaces.
 * Shared controls pass applies=false outside their manga presentation. */
export class MangaDirectoryPressFeedback implements AttributeModifier<CommonAttribute> {
  private readonly enabled: boolean;
  private readonly applies: boolean;
  private readonly scheme: string;
  private readonly sharedPressPaint: boolean;
  private readonly target: 'custom' | 'nativeButton';

  constructor(enabled: boolean = true, applies: boolean = true, scheme: string = 'day',
    target: 'custom' | 'nativeButton' = 'custom', sharedPressPaint: boolean = false) {
    this.enabled = enabled;
    this.applies = applies;
    this.scheme = scheme;
    this.target = target;
    this.sharedPressPaint = sharedPressPaint;
  }

  private applyFocusBox(instance: CommonAttribute, enabled: boolean = this.enabled): void {
    if (this.target === 'custom') instance.focusable(enabled);
    try {
      instance.focusBox({ strokeWidth: LengthMetrics.vp(MANGA_DIRECTORY_VISUAL.focusWidth),
        strokeColor: ColorMetrics.resourceColor(mangaDirectoryColor('accent', this.scheme)),
        margin: LengthMetrics.vp(MANGA_DIRECTORY_VISUAL.focusMargin) });
    } catch (_) { /* Fallback focus visuals omit border if color resolution fails. */ }
  }

  applyNormalAttribute(instance: CommonAttribute): void {
    if (!this.applies) return;
    if (!this.sharedPressPaint) instance.opacity(this.enabled ? 1 : MANGA_DIRECTORY_VISUAL.disabledOpacity);
    this.applyFocusBox(instance);
  }

  applyPressedAttribute(instance: CommonAttribute): void {
    if (!this.applies) return;
    if (!this.sharedPressPaint) instance.opacity(this.enabled ? MANGA_DIRECTORY_VISUAL.pressOpacity : MANGA_DIRECTORY_VISUAL.disabledOpacity);
    this.applyFocusBox(instance);
  }

  applyDisabledAttribute(instance: CommonAttribute): void {
    if (!this.applies) return;
    if (!this.sharedPressPaint) instance.opacity(MANGA_DIRECTORY_VISUAL.disabledOpacity);
    this.applyFocusBox(instance, false);
  }
}
