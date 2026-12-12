import type { SettingsSection } from '../navigation/ReaderNavigation';
import { ReaderThemeHost } from '../ReaderThemeHost';
import type { CommitReadbackSummary } from '../ReaderOperationFacts';
import { BookshelfSettingsPage } from '../../features/bookshelf/ui/BookshelfSecondary';
import { SettingsPage } from '../../features/settings/ui/SettingsPage';
import type { GeneralSettingsKey, SettingsSnapshot, SettingsOperationProjection, SettingsCacheCleanupSnapshot } from '../../features/settings/application/SettingsGateway';
import { SettingsPresentation, type SettingsRoute } from '../../features/settings/presentation/SettingsPresentation';
import { ReaderSecondaryChrome } from '../../ui/chrome/ReaderSecondaryChrome';
import type { ReaderHomeScrollSnapshot } from '../../ui/layout/ReaderScrollLayout';
import type { ReaderAppThemeMode } from '../../ui/foundation/ReaderAppColors';

export type SettingsDestination = 'source' | 'rulesManagement' | 'sync' | 'bookshelfSettings' | 'downloads' | 'discover';

export function settingsDestinationAllowedInSection(section: SettingsSection, destination: SettingsDestination): boolean {
  return section === 'home' || (section === 'general' && destination === 'downloads');
}

interface SettingsScenePaint {
  identity: string;
  generation: number;
  section: SettingsSection;
  homeScroll: ReaderHomeScrollSnapshot | undefined;
  snapshot: SettingsSnapshot;
  operation: SettingsOperationProjection;
  cacheCleanup?: SettingsCacheCleanupSnapshot;
}

@Component
struct SettingsBookshelfScene {
  @Prop identity: string = '';
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  @Prop navigationGeneration: number = 0;
  @Prop autoCheckUpdate: boolean = false;
  @Prop operation: SettingsOperationProjection = { action: 'load' };
  isInputAllowed: (identity: string) => boolean = (_identity: string): boolean => false;
  onBack: () => void = (): void => {};
  onAutoCheckUpdate: (value: boolean) => void = (_value: boolean): void => {};
  onReconcile: (expected: number, navigation?: number) => void = (_expected: number, _navigation?: number): void => {};
  onRetryAccepted: (expected: number, navigation?: number) => void = (_expected: number, _navigation?: number): void => {};

  build() {
    BookshelfSettingsPage({
      embeddedWide: this.embeddedWide,
      headerTopSafeInset: this.headerTopSafeInset,
      secondaryChrome: this.secondaryChrome,
      navigationGeneration: this.navigationGeneration,
      autoCheckUpdate: this.autoCheckUpdate,
      operation: this.operation,
      isInputAllowed: (): boolean => this.isInputAllowed(this.identity),
      onBack: this.onBack,
      onAutoCheckUpdate: this.onAutoCheckUpdate,
      onReconcile: this.onReconcile,
      onRetryAccepted: this.onRetryAccepted,
    });
  }
}

@Component
export struct SettingsScenes {
  @ObjectLink @Watch('capturePaint') presentation: SettingsPresentation;
  @Prop @Watch('capturePaint') route: SettingsRoute = 'settings';
  @Prop @Watch('capturePaint') section: SettingsSection = 'home';
  @Prop expandedLayout: boolean = false;
  @Prop embeddedWide: boolean = false;
  @Prop headerTopSafeInset: number = 0;
  secondaryChrome: ReaderSecondaryChrome | undefined = undefined;
  @Prop sharedBottomNavigationHeight: number = -1;
  @Prop homeScrollTopRequest: number = 0;
  @Prop @Watch('capturePaint') generation: number = 0;
  @Prop @Watch('capturePaint') active: boolean = true;
  onDestinationPresenceChange: (identity: string, present: boolean) => void = (_identity: string, _present: boolean): void => {};
  isPaintCurrent: (() => boolean) | undefined = undefined;
  isInputAllowed: (() => boolean) | undefined = undefined;
  onBack: () => void = (): void => {};
  onOpen: (destination: SettingsDestination) => void = (_destination: SettingsDestination): void => {};
  onSectionChange: (section: SettingsSection) => void = (_section: SettingsSection): void => {};
  onTemporaryBackBridge: (handler: (() => boolean) | undefined, identity: string, blocksSettingsSwitch?: () => boolean) => void =
    (_handler: (() => boolean) | undefined, _identity: string): void => {};

  @State private painted: SettingsScenePaint | undefined = undefined;
  private mounted: boolean = false;

  aboutToAppear(): void {
    this.mounted = true;
    this.capturePaint();
  }

  aboutToDisappear(): void {
    this.mounted = false;
    this.painted = undefined;
  }

  private capturePaint(): void {
    if (!this.mounted || this.active === false || this.isPaintCurrent?.() === false) return;
    const identity = this.presentation.paintIdentity(this.route);
    // Keep the last live subtree while Navigation finishes painting this lane.
    if (identity.length === 0) return;
    this.painted = { identity, generation: this.generation, section: this.section, homeScroll: this.presentation.homeScroll,
      snapshot: this.presentation.snapshot, operation: this.presentation.operation, cacheCleanup: this.presentation.cacheCleanup };
  }

  private open(identity: string, destination: SettingsDestination): void {
    if (this.route === 'settings' && settingsDestinationAllowedInSection(this.section, destination) &&
      this.inputIsCurrent(identity)) {
      this.onOpen(destination);
    }
  }

  private inputIsCurrent(identity: string): boolean {
    return this.active !== false && this.isPaintCurrent?.() !== false &&
      (this.isInputAllowed?.() ?? true) && this.presentation.isCurrent(identity);
  }

  @Builder
  private settings(identity: string) {
    SettingsPage({
      navigationGeneration: this.painted?.generation ?? this.generation,
      homeScroll: this.painted === undefined ? this.presentation.homeScroll : this.painted.homeScroll,
      sharedBottomNavigationHeight: this.sharedBottomNavigationHeight,
      homeScrollTopRequest: this.homeScrollTopRequest,
      activeSection: this.painted?.section ?? this.section,
      snapshot: this.painted?.snapshot ?? this.presentation.snapshot, operation: this.painted?.operation ?? this.presentation.operation,
      cacheCleanup: this.painted === undefined ? this.presentation.cacheCleanup : this.painted.cacheCleanup,
      expandedLayout: this.expandedLayout, embeddedWide: this.embeddedWide,
      headerTopSafeInset: this.headerTopSafeInset,
      wideWindow: this.expandedLayout,
      onDestinationPresenceChange: (present: boolean): void => {
        if (!this.embeddedWide) this.onDestinationPresenceChange(identity, present);
      },
      isOpeningCurrent: (): boolean => this.route === 'settings' && this.active !== false &&
        this.isPaintCurrent?.() !== false && this.presentation.isCurrent(identity),
      isInputAllowed: (): boolean => this.route === 'settings' && this.inputIsCurrent(identity),
      onSelectAppTheme: (mode: ReaderAppThemeMode): Promise<void> =>
        this.route === 'settings' && this.section === 'general' && this.inputIsCurrent(identity) ?
          ReaderThemeHost.selectApp(mode, (): boolean => this.route === 'settings' &&
            this.section === 'general' && this.inputIsCurrent(identity)) : Promise.resolve(),
      onTemporaryBackBridge: (handler: (() => boolean) | undefined, bridgeIdentity: string, blocksSettingsSwitch?: () => boolean): void => {
        if (this.active !== false && this.isPaintCurrent?.() !== false && this.presentation.isCurrent(identity))
          this.onTemporaryBackBridge(handler, bridgeIdentity, blocksSettingsSwitch);
      },
      onSectionChange: (section: SettingsSection): void => {
        if (this.inputIsCurrent(identity)) this.onSectionChange(section);
      },
      onBack: (): void => { if (this.inputIsCurrent(identity)) this.onBack(); },
      onHomeScrollDeparture: (snapshot: ReaderHomeScrollSnapshot): void => {
        if (this.route === 'settings' && this.section === 'home' && this.inputIsCurrent(identity)) {
          this.presentation.rememberHomeScroll(identity, snapshot);
        }
      },
      onOpenSourceManagement: (): void => this.open(identity, 'source'),
      onOpenRulesManagement: (): void => this.open(identity, 'rulesManagement'),
      onOpenSync: (): void => this.open(identity, 'sync'),
      onOpenBookshelfSettings: (): void => this.open(identity, 'bookshelfSettings'),
      onOpenDownloads: (): void => this.open(identity, 'downloads'),
      onDiscoverRequested: (): void => this.open(identity, 'discover'),
      onToggle: (key: GeneralSettingsKey, value: boolean): void => {
        if (this.inputIsCurrent(identity)) this.presentation.toggle(identity, key, value);
      },
      onRestoreDefaults: (): Promise<CommitReadbackSummary | undefined> =>
        this.route === 'settings' && this.section === 'general' && this.inputIsCurrent(identity) ?
        this.presentation.restoreDefaults(identity) : Promise.resolve(undefined),
      onReconcile: (expected: number): void => {
        if (this.inputIsCurrent(identity)) this.presentation.reconcile(identity, expected);
      },
      onRetryAccepted: (expected: number): void => {
        if (this.inputIsCurrent(identity)) this.presentation.reconcile(identity, expected, true);
      },
      onReconcileCache: (expected: number): void => {
        if (this.inputIsCurrent(identity)) void this.presentation.reconcileCache(identity, expected);
      },
      onContinueCache: (expected: number): void => {
        if (this.inputIsCurrent(identity)) void this.presentation.reconcileCache(identity, expected, true);
      },
      onClearCache: (): Promise<void> => this.section === 'general' && this.inputIsCurrent(identity) ?
        this.presentation.clearCache(identity) : Promise.resolve(),
    });
  }

  build() {
    ForEach(this.painted === undefined ? [] : [this.painted.identity], (identity: string): void => {
      if (this.route === 'settings') {
        this.settings(identity);
      } else {
        SettingsBookshelfScene({
          identity,
          embeddedWide: this.embeddedWide,
          headerTopSafeInset: this.headerTopSafeInset,
          secondaryChrome: this.secondaryChrome,
          navigationGeneration: this.painted?.generation ?? this.generation,
          autoCheckUpdate: (this.painted?.snapshot ?? this.presentation.snapshot).autoCheckUpdate,
          operation: this.painted?.operation ?? this.presentation.operation,
          isInputAllowed: (currentIdentity: string): boolean => this.route === 'bookshelfSettings' && this.inputIsCurrent(currentIdentity),
          onBack: (): void => { if (this.inputIsCurrent(identity)) this.onBack(); },
          onAutoCheckUpdate: (value: boolean): void => {
            if (this.inputIsCurrent(identity)) this.presentation.toggle(identity, 'autoCheckUpdate', value);
          },
          onReconcile: (expected: number, navigation?: number): void => {
            const currentGeneration = this.painted?.generation ?? this.generation;
            if (this.inputIsCurrent(identity) && (navigation === undefined || navigation === currentGeneration))
              this.presentation.reconcile(identity, expected);
          },
          onRetryAccepted: (expected: number, navigation?: number): void => {
            const currentGeneration = this.painted?.generation ?? this.generation;
            if (this.inputIsCurrent(identity) && (navigation === undefined || navigation === currentGeneration))
              this.presentation.reconcile(identity, expected, true);
          },
        });
      }
    }, (identity: string): string => identity);
  }
}
