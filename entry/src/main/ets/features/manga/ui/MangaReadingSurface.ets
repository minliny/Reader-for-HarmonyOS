import { LengthMetrics } from '@kit.ArkUI';
import type { ReaderDirectoryTargetProof } from '../../../common/reading/ReaderDirectoryTargetProof';
import type { ReaderExitRequest } from '../../reading/presentation/ReadingEntryPresentation';
import { ReaderDirectoryNavigationSurface } from '../../reading/ui/ReaderDirectoryNavigationSurface';
import { EMPTY_READING_DIRECTORY_RECOVERY, type ReadingDirectoryRecovery } from '../../reading/presentation/ReadingDirectoryRecovery';
import { ReaderWindowCoordinator, ReaderWindowChromeStyle, ReaderWindowPolicy } from '../../../app/ReaderWindowCoordinator';
import type { ReaderSettingsGateway } from '../../reading/application/ReaderSettingsGateway';
import { RemoteReadingFlowGateway as RemoteReadingSessionClient } from '../../reading/application/ReadingSessionGateway';
import type { RemoteReadingBookSeed, RemoteReadingSession } from '../../../common/reading/ReadingFlowTypes';
import type { ReadingGatewayRuntime } from '../../reading/application/ReadingGatewayRuntime';
import { MangaBookPresentation } from '../../../common/MangaBookPresentation';
import type { MangaDownloadAction, MangaDownloadActionId } from '../../../common/MangaDownloadContracts';
import type { LocalReadingTocEntry } from '../../../common/reading/LocalReadingFlowTypes';
import { sourceSwitchTriggerFocusId } from '../../../common/SourceSwitchSurfaceLifecycle';
import { ReaderReadingTopBar } from '../../../ui/chrome/ReaderReadingTopBar';
import { ReaderPageState } from '../../../ui/feedback/ReaderPageState';
import { readerAppColor } from '../../../ui/foundation/ReaderAppColors';
import { TYPE_READER_CONTROL_SOURCE_ACTION } from '../../../ui/foundation/ReaderTypography';
import { readerInteractiveSafeInsets, type ReaderInsetsVp } from '../../../ui/foundation/ReaderWindowMetrics';
import { readerPageAreaLength } from '../../../ui/layout/ReaderPageShell';
import { MangaSessionController, MangaSessionGateway, mangaUserError, type MangaMaterializationToken, type MangaPageGeometry, type MangaTileRequest } from '../application/MangaSession';
import type { RemoteReadingPositionScope } from '../../../common/reading/RemoteReadingPositionMigration';
import { ReaderMangaDownloadPopup } from './ReaderMangaDownloadPopup';

interface MangaPaint { manifest: string; page: number; region: number; uri: string; }
interface MangaViewportOffset { page: number; x: number; y: number; }
interface MangaAdjacentPaint { previous: MangaSessionController; position: MangaViewportOffset;
  candidate: MangaSessionController; gateway: MangaSessionGateway; token: MangaMaterializationToken; timer: number; closing: boolean;
  tokenSettled?: boolean; candidateClosed?: boolean; }

@Component
struct MangaTileItem {
  @Prop page: number = 0;
  @Prop region: number = 0;
  @Prop epoch: number = 0;
  @Prop geometryWidth: number = 1;
  @Prop geometryHeight: number = 1;
  @Prop geometryTileHeight: number = 1;
  @Link revision: number;
  @Link zoom: number;
  @Link fit: boolean;
  @Link viewportWidth: number;
  @Link viewportHeight: number;
  @Link failedRegion: number;
  readTileUri: (page: number, region: number, revision: number) => string = (): string => '';
  readTileError: (page: number, region: number, revision: number) => string = (): string => '';
  requiresLogin: (code: string) => boolean = (): boolean => false;
  onTilePaint: (page: number, region: number, uri: string, epoch: number) => void = (): void => {};
  onTileImageError: (page: number, region: number, uri: string, epoch: number) => void = (): void => {};
  onRetryTile: (page: number, region: number, code: string) => void = (): void => {};

  private computedHeight(): number {
    const widthScale = this.viewportWidth / Math.max(1, this.geometryWidth);
    const scale = this.fit ? Math.min(widthScale, this.viewportHeight / Math.max(1, this.geometryHeight)) : widthScale;
    return Math.max(1, Math.min(this.geometryTileHeight, this.geometryHeight - this.region * this.geometryTileHeight) * scale * this.zoom);
  }

  build() {
    Stack() {
      if (this.readTileUri(this.page, this.region, this.revision).length > 0 && this.failedRegion !== this.region) {
        Image(this.readTileUri(this.page, this.region, this.revision)).width('100%').height(this.computedHeight()).objectFit(ImageFit.Contain)
          .onComplete((): void => this.onTilePaint(this.page, this.region, this.readTileUri(this.page, this.region, this.revision), this.epoch))
          .onError((): void => this.onTileImageError(this.page, this.region, this.readTileUri(this.page, this.region, this.revision), this.epoch));
      } else {
        ReaderPageState({
          loading: this.readTileError(this.page, this.region, this.revision).length === 0,
          message: this.readTileError(this.page, this.region, this.revision).length === 0 ? '正在加载图片' :
            mangaUserError(this.readTileError(this.page, this.region, this.revision)),
          actionLabel: this.requiresLogin(this.readTileError(this.page, this.region, this.revision)) ? '登录书源' : '重试',
          actionEnabled: this.readTileError(this.page, this.region, this.revision).length > 0,
          onAction: (): void => this.onRetryTile(this.page, this.region, this.readTileError(this.page, this.region, this.revision)),
        });
      }
    }.width('100%').height(this.computedHeight());
  }
}

@Component
export struct MangaReadingSurface {
  settingsGateway: ReaderSettingsGateway | undefined = undefined;
  runtime: ReadingGatewayRuntime | undefined = undefined;
  sourceId: string = '';
  bookId: string = '';
  chapterIndex: number | undefined = undefined;
  expectedOfflineChapterId: string | undefined = undefined;
  startAtChapterFirst: boolean = false;
  directoryTargetProof: ReaderDirectoryTargetProof | undefined = undefined;
  @Prop remoteSession: RemoteReadingSession | undefined = undefined;
  remoteBookSeed: RemoteReadingBookSeed | undefined = undefined;
  onRemoteSessionReady: (session: RemoteReadingSession, refreshDirectoryDisplay?: boolean) => void = (): void => {};
  onChapterCommitted: (index: number, title: string) => void = (): void => {};
  onAdjacentChapterCommitted: (index: number, title: string) => void = (): void => {};
  offline: boolean = false;
  onSaveFailure: (message: string) => void = (_message: string): void => {};
  onBack: () => void = (): void => {};
  @Prop bookTitle: string = '';
  @Prop sourceName: string = '';
  @Prop inBookshelf: boolean = true;
  @Prop reduceMotion: boolean = false;
  @Prop directoryRecovery: ReadingDirectoryRecovery = EMPTY_READING_DIRECTORY_RECOVERY;
  onReconcileOffline: (generation: number, presentationId: string) => void = (): void => {};
  onContinueOffline: (generation: number, presentationId: string) => void = (): void => {};
  @Prop @Watch('syncWindow') windowChromeActive: boolean = false;
  @Prop @Watch('syncWindow') windowChromeOverlayActive: boolean = false;
  @Prop @Watch('syncWindow') interactionBlocked: boolean = false;
  isReaderIdentityCurrent: () => boolean = (): boolean => true;
  inputCurrent: (() => boolean) | undefined = undefined;
  retainPreparationOnDisappear: () => boolean = (): boolean => false;
  onDetail: () => void = (): void => {};
  onToggleShelf: () => void = (): void => {};
  @Prop downloadEnabled: boolean = false;
  @Prop directoryProjection: LocalReadingTocEntry[] = [];
  @Prop directoryCurrentChapterIndex: number = -1;
  onLoadDownloadActions: (chapterIndex?: number) => Promise<MangaDownloadAction[]> = async (): Promise<MangaDownloadAction[]> => [];
  onDownloadAction: (action: MangaDownloadActionId, chapterIndex?: number) => Promise<void> = async (): Promise<void> => {};
  onSelectDirectoryTarget: (chapterIndex: number, proof?: ReaderDirectoryTargetProof) => void = (_index: number, _proof?: ReaderDirectoryTargetProof): void => {};
  onSwitchSource: (focusId?: string) => void = (): void => {};
  onLoginSource: () => Promise<void> = async (): Promise<void> => {};
  onExitRequestHandler: (requestExit: ReaderExitRequest) => (() => void) | undefined = () => undefined;
  onExitCancelled: () => void = (): void => {};
  onChapter: (direction: number) => void = (_direction: number): void => {};
  @StorageProp('readerAppScheme') @Watch('syncWindow') private scheme: string = 'day';
  @StorageProp('readerWindowMetricsRevision') @Watch('syncWindow') private metrics: number = 0;
  @StorageProp('readerAppForeground') @Watch('syncWindow') private foreground: boolean = true;
  @State private revision: number = 0;
  @State private opening: boolean = true;
  @State private busy: boolean = false;
  @State private error: string = '';
  @State private controls: boolean = false;
  @State private more: boolean = false;
  @State private chapterTitle: string = '';
  @State private horizontal: boolean = false;
  @State private fit: boolean = false;
  @State private viewportWidth: number = 1;
  @State private viewportHeight: number = 1;
  @State private directory: boolean = false;
  @State private query: string = '';
  @State private ascending: boolean = true;
  @State private locate: number = 0;
  @State private downloads: boolean = false;
  @State private downloadGeneration: number = 0;
  @State private downloadChapter: number | undefined = undefined;
  @State private downloadActions: MangaDownloadAction[] = [];
  @State private downloadLoading: boolean = false;
  @State private downloadError: string = '';
  @State private failedRegion: number = -1;
  @State private zoom: number = 1;
  @State private viewportEpoch: number = 0;
  @State private recoveryRequired: boolean = false;
  private pinchStartZoom: number = 1;
  private readonly scroller: Scroller = new Scroller();
  private controller: MangaSessionController | undefined;
  private generation: number = 0;
  private mounted: boolean = false;
  private ownsChrome: boolean = false;
  private withdraw: (() => void) | undefined;
  private painted: MangaPaint | undefined;
  private readonly paintedRegions: Map<number, string> = new Map<number, string>();
  private anchor: MangaViewportOffset = { page: 0, x: 0, y: 0 };
  private restore: MangaViewportOffset | undefined;
  private boundaryDirection: number = 0;
  private boundaryDistance: number = 0;
  private adjacent: MangaAdjacentPaint | undefined;
  private committedChapter: string = '';
  private readonly activeTiles: Set<number> = new Set<number>();

  aboutToAppear(): void {
    this.mounted = true;
    this.horizontal = this.settingsGateway?.current()?.mangaDirection === 'horizontal';
    this.fit = this.settingsGateway?.current()?.mangaFit === 'contain';
    this.withdraw = this.onExitRequestHandler((intent?: 'navigation'): void => { void this.exit(intent); });
    this.syncWindow();
    void this.open();
  }

  aboutToDisappear(): void {
    this.mounted = false; this.generation++;
    this.withdraw?.();
    const adjacent = this.adjacent;
    if (adjacent !== undefined) {
      clearTimeout(adjacent.timer);
      void this.retireAdjacent(adjacent, false);
      this.controller = adjacent.previous;
    }
    if (this.ownsChrome && this.isReaderIdentityCurrent()) {
      ReaderWindowCoordinator.requestAppChrome();
      void ReaderWindowCoordinator.requestAppWindowPolicy().catch((): void => {});
    }
    if (this.controller !== undefined) this.controller.onChange = undefined;
    const retain = this.retainPreparationOnDisappear();
    void this.controller?.close(retain ? 'chapter' : 'exit').catch((): void => {});
    if (!retain) this.runtime?.finishMangaOfflineProbe?.(this.sourceId, this.bookId);
  }

  private current(generation: number = this.generation): boolean {
    return this.mounted && generation === this.generation && this.isReaderIdentityCurrent();
  }

  private canAct(): boolean { return this.current() && this.foreground && !this.interactionBlocked && (this.inputCurrent?.() ?? true); }

  private paper(): string { return readerAppColor('TOK_PAPER', this.scheme); }
  private ink(): string { return readerAppColor('TOK_MESSAGE_INK', this.scheme); }
  private insets(_revision: number): ReaderInsetsVp { return readerInteractiveSafeInsets(ReaderWindowCoordinator.metrics()); }

  private syncWindow(): void {
    if (!this.current()) return;
    if (!this.windowChromeActive) {
      if (!this.ownsChrome) return;
      this.ownsChrome = false;
      ReaderWindowCoordinator.requestAppChrome();
      void ReaderWindowCoordinator.requestAppWindowPolicy().catch((): void => {});
      return;
    }
    this.ownsChrome = true;
    const chrome = this.controls || this.directory || this.opening || this.error.length > 0 || this.windowChromeOverlayActive;
    const style = new ReaderWindowChromeStyle(this.paper(), this.scheme === 'night' ? 'light' : 'dark', this.ink(), '', !chrome);
    if (this.windowChromeOverlayActive) ReaderWindowCoordinator.requestOverlayChrome(style);
    else ReaderWindowCoordinator.requestReaderChrome(style);
    void ReaderWindowCoordinator.requestReaderWindowPolicy(new ReaderWindowPolicy('system', false, !chrome, !chrome, true))
      .catch((): void => {});
  }

  private async open(): Promise<void> {
    if (this.runtime === undefined || !this.current()) { this.fail('MANGA_RESOURCE_HOST_UNAVAILABLE'); return; }
    this.opening = true;
    this.error = '';
    this.recoveryRequired = false;
    const generation = ++this.generation;
    await this.controller?.close('chapter').catch((): void => {});
    const current = (): boolean => this.current(generation);
    if (!current()) return;
    const controller = new MangaSessionController(this.runtime);
    this.controller = controller;
    controller.onChange = (): void => {
      if (current()) {
        this.recoveryRequired = controller.recoveryRequired;
        this.revision++;
      }
    };
    const gateway = new MangaSessionGateway(this.runtime);
    try {
      await controller.awaitPendingProgress(this.sourceId, this.bookId);
      const prepared = await gateway.entry(this.sourceId, this.bookId, this.chapterIndex, current, this.directoryTargetProof);
      let catalog = this.remoteSession;
      if (prepared === null) {
        if (catalog === undefined && this.remoteBookSeed !== undefined) {
          if (this.offline) catalog = await new RemoteReadingSessionClient(this.runtime).openCachedCatalogSession(this.remoteBookSeed, current, false, true);
          else catalog = await this.runtime.bookAcquisitions?.().acquireBook(this.remoteBookSeed, { isCurrent: current });
        }
        if (!current()) return;
        if (catalog !== undefined && (catalog.identity.sourceId !== this.sourceId || catalog.identity.bookId !== this.bookId ||
          (catalog.contentKind !== 'manga' && !this.offline))) throw new Error('MANGA_SESSION_IDENTITY_MISMATCH');
        const progress = await gateway.progress(this.sourceId, this.bookId, current);
        const index = this.chapterIndex ?? catalog?.entries.find(item => item.url === progress.location?.chapter.chapterId &&
          (item.navigable !== false || item.resumeOnly === true))?.index ??
          catalog?.entries.find(item => item.navigable !== false && item.url.length > 0)?.index;
        if (index === undefined) throw new Error('MANGA_CATALOG_REQUIRED');
        await controller.open(this.sourceId, this.bookId, index, this.offline, this.chapterIndex === undefined,
          this.directoryTargetProof, this.startAtChapterFirst, this.expectedOfflineChapterId);
      } else {
        if (this.expectedOfflineChapterId !== undefined && prepared.chapter.manifest.chapter.chapterId !== this.expectedOfflineChapterId)
          throw new Error('MANGA_SESSION_IDENTITY_MISMATCH');
        await controller.openPrepared(prepared, this.offline, this.startAtChapterFirst);
        if (current()) {
          MangaBookPresentation.useOwner(this.runtime);
          MangaBookPresentation.admitEntry(this.sourceId, this.bookId, prepared);
          AppStorage.setOrCreate('readerMangaPresentationRevision', MangaBookPresentation.revision);
        }
      }
      if (!current()) return;
      if (catalog !== undefined && catalog.identity.sourceId === this.sourceId && catalog.identity.bookId === this.bookId)
        this.onRemoteSessionReady(catalog);
      const saved = controller.savedLocation;
      this.resetViewport(controller.displayedOrdinal, controller.recoveryRequired ? 0 : saved?.x ?? 0,
        controller.recoveryRequired ? 0 : saved?.y ?? 0);
    } catch (error) {
      if (current()) this.fail(error instanceof Error ? error.message : 'MANGA_IMAGE_FAILED');
    } finally {
      if (current()) { this.opening = false; this.revision++; this.syncWindow(); }
    }
  }

  private resetViewport(page: number, x: number = 0, y: number = 0): void {
    this.anchor = { page, x, y };
    this.restore = this.anchor;
    this.painted = undefined;
    this.paintedRegions.clear(); this.activeTiles.clear();
    this.failedRegion = -1;
    this.recoveryRequired = this.controller?.recoveryRequired === true;
    this.viewportEpoch++; this.revision++;
  }

  private ordinal(revision: number): number { return this.controller?.displayedOrdinal ?? 0; }
  private count(revision: number): number { return this.controller?.totalPages ?? 0; }
  private geometry(revision: number): MangaPageGeometry | undefined {
    return this.controller?.pageGeometry(this.ordinal(revision));
  }
  private tileHeight(region: number, geometry: MangaPageGeometry): number {
    const widthScale = this.viewportWidth / geometry.width;
    const scale = this.fit ? Math.min(widthScale, this.viewportHeight / geometry.height) : widthScale;
    return Math.max(1, Math.min(geometry.tileHeight, geometry.height - region * geometry.tileHeight) * scale * this.zoom);
  }
  private regions(revision: number): number[] {
    const geometry = this.geometry(revision);
    const regions: number[] = [];
    if (geometry === undefined) return regions;
    const count = Math.ceil(geometry.height / geometry.tileHeight);
    for (let index = 0; index < count; index += 1) regions.push(index);
    return regions;
  }

  private firstActiveTile(): number {
    let first = Number.POSITIVE_INFINITY;
    this.activeTiles.forEach((index: number): void => { first = Math.min(index, first); });
    return first;
  }

  private observeRegion(first: number, last: number): void {
    const controller = this.controller;
    const geometry = this.geometry(this.revision);
    if (controller === undefined || geometry === undefined || first < 0) return;
    const page = controller.displayedOrdinal;
    const regions = Math.ceil(geometry.height / geometry.tileHeight);
    const wanted: MangaTileRequest[] = [];
    this.activeTiles.clear();
    if (this.restore?.page === page) {
      const restore = this.restore;
      this.restore = undefined;
      const region = Math.min(regions - 1, Math.floor(restore.y * geometry.height / geometry.tileHeight));
      this.scroller.scrollTo({ xOffset: 0, yOffset: restore.y * this.tileHeight(0, geometry) * geometry.height / geometry.tileHeight, animation: false });
      first = region; last = Math.max(last, region);
    }
    for (let region = Math.max(0, first); region < Math.min(regions, last + 1, first + 8); region++) {
      wanted.push({ ordinal: page, tileIndex: region }); this.activeTiles.add(region);
    }
    controller.setNativeViewportTiles(wanted);
    void controller.setTileWindow(wanted).catch((error: Error): void => {
      if (this.current() && this.controller === controller && page === controller.displayedOrdinal) this.fail(error.message);
    });
    this.updateAnchor(first);
  }

  private updateAnchor(region: number): void {
    const controller = this.controller;
    const geometry = this.geometry(this.revision);
    const manifest = controller?.chapter?.manifest.manifestVersion;
    const uri = this.paintedRegions.get(region);
    const page = this.ordinal(this.revision);
    if (manifest === undefined || geometry === undefined || uri === undefined || !this.activeTiles.has(region)) return;
    const displayHeight = this.tileHeight(0, geometry) * geometry.height / geometry.tileHeight;
    const scroll = Number(this.scroller.currentOffset().yOffset);
    const y = Math.min(1, Math.max(0, Number.isFinite(scroll) && displayHeight > 0 ? scroll / displayHeight : region * geometry.tileHeight / geometry.height));
    this.painted = { manifest, page, region, uri }; this.anchor = { page, x: this.anchor.x, y };
  }

  private onPaint(page: number, region: number, uri: string, epoch: number): void {
    const controller = this.controller;
    const chapter = controller?.chapter;
    if (!this.current() || epoch !== this.viewportEpoch || chapter === undefined || controller?.displayedOrdinal !== page ||
      controller.tile(page, region)?.image?.fileUri !== uri) return;
    this.paintedRegions.set(region, uri);
    if (this.painted === undefined || region === this.firstActiveTile()) this.updateAnchor(region);
    const candidate = this.adjacent;
    if (candidate !== undefined && candidate.candidate === controller) {
      if (region === this.landingRegion(controller) && !candidate.closing) void this.confirmAdjacent(candidate);
      return;
    }
    controller.confirmPaint();
    this.chapterTitle = chapter.chapterTitle;
    if (this.committedChapter !== chapter.manifest.chapter.chapterId) {
      this.committedChapter = chapter.manifest.chapter.chapterId;
      this.onChapterCommitted(chapter.chapterIndex, chapter.chapterTitle);
    }
  }

  private async saveVisible(required: boolean): Promise<boolean> {
    const controller = this.controller;
    const paint = this.painted;
    if (controller === undefined || paint === undefined || controller.recoveryRequired ||
      controller.chapter?.manifest.manifestVersion !== paint.manifest || controller.displayedOrdinal !== paint.page ||
      controller.tile(paint.page, paint.region)?.image?.fileUri !== paint.uri) return !required;
    try { await controller.savePosition(paint.page, this.anchor.x, this.anchor.y); return this.current(); }
    catch (error) { if (this.current()) this.onSaveFailure(mangaUserError(error instanceof Error ? error.message : 'MANGA_IMAGE_FAILED')); return false; }
  }

  private async act(action: () => void | Promise<void>, save: boolean = true): Promise<void> {
    if (!this.canAct() || this.busy || this.adjacent !== undefined) return;
    this.busy = true;
    try { if ((!save || await this.saveVisible(false)) && this.canAct()) await action(); }
    catch (error) { if (this.current()) this.fail(error instanceof Error ? error.message : 'MANGA_IMAGE_FAILED'); }
    finally { if (this.current()) this.busy = false; }
  }

  private async turn(direction: number): Promise<void> {
    await this.act(async (): Promise<void> => {
      const controller = this.controller;
      if (controller === undefined) return;
      const next = controller.displayedOrdinal + direction;
      if (next < 0 || next >= controller.totalPages) { await this.openAdjacent(controller, direction); return; }
      await controller.selectPage(next);
      if (this.current()) {
        this.recoveryRequired = controller.recoveryRequired;
        this.resetViewport(next);
      }
    });
  }

  private landingRegion(controller: MangaSessionController): number {
    const geometry = controller.pageGeometry(controller.displayedOrdinal), location = controller.savedLocation;
    return geometry === undefined ? 0 : Math.min(Math.ceil(geometry.height / geometry.tileHeight) - 1,
      Math.floor((location?.y ?? 0) * geometry.height / geometry.tileHeight));
  }

  private async openAdjacent(previous: MangaSessionController, direction: number): Promise<void> {
    if (this.runtime === undefined || this.adjacent !== undefined) return;
    const session = this.remoteSession, origin = previous.chapter;
    if (session === undefined || origin === undefined || session.identity.sourceId !== this.sourceId ||
      session.identity.bookId !== this.bookId || session.sourceVersion !== origin.manifest.sourceRuleVersion) { this.onChapter(direction); return; }
    const index = session.entries.findIndex(item => item.index === origin.chapterIndex && item.url === origin.manifest.chapter.chapterId);
    const matches = session.entries.filter((item, position) => index >= 0 && (direction > 0 ? position > index : position < index) &&
      item.navigable !== false && item.url.trim().length > 0);
    const selected = direction > 0 ? matches[0] : matches[matches.length - 1];
    if (selected === undefined) return;
    const generation = this.generation;
    const current = (): boolean => this.current(generation) && this.canAct() && previous.chapter === origin;
    const gateway = new MangaSessionGateway(this.runtime);
    let entry = await gateway.entry(this.sourceId, this.bookId, selected.index, current);
    if (entry === null) {
      const chapter = await gateway.chapter(this.sourceId, this.bookId, selected.index, this.offline ? 'cacheOnly' : 'cacheFirst', current);
      entry = await gateway.entry(chapter.manifest.chapter.sourceId, chapter.manifest.chapter.bookId, chapter.chapterIndex, current);
    }
    if (!current() || entry === null || entry.chapter.manifest.chapter.chapterId !== selected.url ||
      entry.chapter.manifest.sourceRuleVersion !== origin.manifest.sourceRuleVersion || entry.chapter.manifest.decodeRevision !== origin.manifest.decodeRevision)
      throw new Error('MANGA_SESSION_IDENTITY_MISMATCH');
    const token = await gateway.prepareMaterialization(entry.chapter, 'cache', current);
    const candidate = new MangaSessionController(this.runtime);
    try {
      await candidate.openCandidate(entry, direction > 0 ? 'first' : 'last', this.offline, current);
      if (!current()) throw new Error('MANGA_SESSION_CANCELLED');
      const pending: MangaAdjacentPaint = { previous, position: this.anchor, candidate, gateway, token, timer: -1, closing: false };
      pending.timer = setTimeout((): void => { if (this.adjacent === pending && !pending.closing) void this.retireAdjacent(pending, true); }, 8000);
      this.adjacent = pending;
      this.controller = candidate;
      candidate.onChange = (): void => {
        if (this.current(generation) && this.controller === candidate) {
          this.recoveryRequired = candidate.recoveryRequired;
          this.revision++;
        }
      };
      const location = candidate.savedLocation;
      this.resetViewport(candidate.displayedOrdinal, location?.x ?? 0, location?.y ?? 0);
    } catch (error) {
      await candidate.close('candidate');
      await gateway.abortMaterialization(token);
      throw error as Error;
    }
  }

  private async closeAdjacentCandidate(pending: MangaAdjacentPaint): Promise<void> {
    if (pending.candidateClosed) return;
    pending.candidateClosed = true;
    await pending.candidate.close('candidate').catch((): void => { /* Candidate close is best-effort. */ });
  }

  private async settleAdjacentToken(pending: MangaAdjacentPaint): Promise<void> {
    if (pending.tokenSettled) return;
    pending.tokenSettled = true;
    await pending.gateway.abortMaterialization(pending.token).catch((): void => { /* Preparation lease abort is best-effort. */ });
  }

  private async confirmAdjacent(pending: MangaAdjacentPaint): Promise<void> {
    pending.closing = true; clearTimeout(pending.timer);
    const chapter = pending.candidate.chapter;
    if (chapter === undefined) { await this.retireAdjacent(pending, true); return; }
    let committed = false;
    try {
      await pending.candidate.confirmCandidate();
      if (this.adjacent !== pending || !this.current()) return;
      this.adjacent = undefined;
      committed = true;
      this.committedChapter = chapter.manifest.chapter.chapterId;
      this.chapterTitle = chapter.chapterTitle;
      await pending.previous.close('chapter');
      this.onAdjacentChapterCommitted(chapter.chapterIndex, chapter.chapterTitle);
    } catch (_) {
      await this.retireAdjacent(pending, true);
    } finally {
      if (!committed) {
        if (this.adjacent === pending) this.adjacent = undefined;
        await this.closeAdjacentCandidate(pending);
      }
      await this.settleAdjacentToken(pending);
    }
  }

  private async retireAdjacent(pending: MangaAdjacentPaint, restore: boolean): Promise<void> {
    if (this.adjacent !== pending) return;
    clearTimeout(pending.timer); this.adjacent = undefined;
    if (restore && this.current()) {
      this.controller = pending.previous;
      this.resetViewport(pending.position.page, pending.position.x, pending.position.y);
      this.fail('MANGA_TILE_FAILED');
    }
    await this.closeAdjacentCandidate(pending);
    await this.settleAdjacentToken(pending);
  }

  private async exit(intent?: 'navigation'): Promise<void> {
    if (!this.current() || (intent === undefined && !this.canAct()) || this.busy) return;
    if (this.adjacent !== undefined) await this.retireAdjacent(this.adjacent, true);
    if (intent === undefined && this.directory) { this.toggleDirectory(); return; }
    if (intent === undefined && this.zoom > 1) { this.zoom = 1; return; }
    this.busy = true;
    try {
      if (await this.saveVisible(false)) {
        await this.controller?.close();
        if (this.current()) this.onBack();
      } else if (intent === 'navigation') this.onExitCancelled();
    } finally { if (this.current()) this.busy = false; }
  }

  private fail(code: string): void { this.error = code; this.controls = true; this.syncWindow(); }
  private toggleDirectory(): void {
    this.directory = !this.directory; this.query = ''; this.syncWindow();
  }
  private tileError(page: number, region: number, revision: number): string {
    return (this.failedRegion === region ? 'MANGA_TILE_FAILED' : '') || this.controller?.tile(page, region)?.error ||
      this.controller?.visiblePages().find(row => row.ordinal === page)?.error || '';
  }
  private requiresLogin(code: string): boolean {
    return !this.offline && (code === 'READING_IMAGE_AUTH_REQUIRED' || code === 'READING_IMAGE_ACCESS_DENIED');
  }
  private retry(page: number, region: number, code: string): void {
    void this.act(async (): Promise<void> => {
      if (this.requiresLogin(code)) await this.onLoginSource();
      if (!this.canAct()) return;
      if (this.geometry(this.revision) === undefined) await this.controller?.retry(page);
      else await this.controller?.retryTile(page, region, this.failedRegion === region);
      if (this.current()) { this.failedRegion = -1; this.error = ''; this.revision++; }
    }, false);
  }

  private async loadDownloads(chapter?: number): Promise<void> {
    if (!this.canAct()) return;
    const generation = ++this.downloadGeneration;
    this.downloadChapter = chapter; this.downloads = true; this.downloadLoading = true; this.downloadError = '';
    try {
      const actions = await this.onLoadDownloadActions(chapter);
      if (this.current() && this.downloadGeneration === generation) this.downloadActions = actions;
    } catch (error) {
      if (this.current() && this.downloadGeneration === generation) this.downloadError = '读取下载状态失败';
    } finally {
      if (this.current() && this.downloadGeneration === generation) this.downloadLoading = false;
    }
  }

  private tileUri(page: number, region: number, _revision: number): string {
    return this.controller?.tile(page, region)?.image?.fileUri ?? '';
  }

  private handleTileError(page: number, region: number, uri: string, epoch: number): void {
    if (this.current() && epoch === this.viewportEpoch && this.controller?.tile(page, region)?.image?.fileUri === uri) {
      const pending = this.adjacent;
      if (pending !== undefined && pending.candidate === this.controller) { void this.retireAdjacent(pending, true); return; }
      this.paintedRegions.delete(region); this.painted = undefined; this.failedRegion = region;
    }
  }

  @Builder private viewport(epoch: number) {
    List({ scroller: this.scroller }) {
      ForEach(this.regions(this.revision), (region: number): void => {
        ListItem() {
          MangaTileItem({
            page: this.ordinal(this.revision),
            region,
            epoch: this.viewportEpoch,
            geometryWidth: this.geometry(this.revision)?.width ?? 1,
            geometryHeight: this.geometry(this.revision)?.height ?? 1,
            geometryTileHeight: this.geometry(this.revision)?.tileHeight ?? 1,
            revision: $revision,
            zoom: $zoom,
            fit: $fit,
            viewportWidth: $viewportWidth,
            viewportHeight: $viewportHeight,
            failedRegion: $failedRegion,
            readTileUri: (page: number, tileRegion: number, revision: number): string => this.tileUri(page, tileRegion, revision),
            readTileError: (page: number, tileRegion: number, revision: number): string => this.tileError(page, tileRegion, revision),
            requiresLogin: (code: string): boolean => this.requiresLogin(code),
            onTilePaint: (page: number, tileRegion: number, uri: string, tileEpoch: number): void => this.onPaint(page, tileRegion, uri, tileEpoch),
            onTileImageError: (page: number, tileRegion: number, uri: string, tileEpoch: number): void => this.handleTileError(page, tileRegion, uri, tileEpoch),
            onRetryTile: (page: number, tileRegion: number, code: string): void => this.retry(page, tileRegion, code),
          });
        }
      }, (region: number): string => `${this.viewportEpoch}:${this.ordinal(this.revision)}:${region}`);
    }.width('100%').height('100%').cachedCount(1).scrollBar(BarState.Off)
      .onScrollIndex((first: number, last: number): void => { if (epoch === this.viewportEpoch) this.observeRegion(first, last); })
      .onScrollStop((): void => {
        if (epoch === this.viewportEpoch) {
          this.updateAnchor(this.firstActiveTile());
          if (this.canAct() && !this.busy && this.adjacent === undefined) void this.saveVisible(false);
        }
      })
      .onClick((): void => { if (this.canAct()) { this.controls = !this.controls; this.more = false; this.syncWindow(); } })
      .parallelGesture(GestureGroup(GestureMode.Parallel,
        PinchGesture({ fingers: 2 })
          .onActionStart((): void => { this.pinchStartZoom = this.zoom; })
          .onActionUpdate((event: GestureEvent): void => {
            if (this.canAct() && event.scale > 0) this.zoom = Math.min(3, Math.max(1, this.pinchStartZoom * event.scale));
          }),
        PanGesture({ direction: this.horizontal ? PanDirection.Horizontal : PanDirection.Vertical })
          .onActionStart((): void => {
            this.boundaryDistance = 0;
            this.boundaryDirection = this.horizontal || this.scroller.isAtEnd() ? 1 :
              Number(this.scroller.currentOffset().yOffset) <= 1 ? -1 : 0;
          })
          .onActionUpdate((event: GestureEvent): void => {
            this.boundaryDistance = this.horizontal ? event.offsetX : event.offsetY;
          })
          .onActionEnd((): void => {
            if (this.zoom > 1 || !this.canAct() || Math.abs(this.boundaryDistance) < 64) return;
            const direction = this.boundaryDistance < 0 ? 1 : -1;
            if (this.horizontal || direction === this.boundaryDirection) void this.turn(direction);
          })
      ));
  }

  @Builder private tools() {
    Column({ space: 6 }) {
      ReaderReadingTopBar({ variant: 'manga', bookTitle: this.bookTitle || this.remoteSession?.book.title || '漫画阅读',
        subtitle: this.chapterTitle, subtitleSource: this.sourceName, scheme: this.scheme,
        inputEnabled: this.canAct(), leading: (): void => { this.topBarBack(); }, trailing: (): void => { this.topBarActions(); },
      });
      if (this.more) {
        Row({ space: 6 }) {
          Button('详情').onClick((): void => { void this.act(this.onDetail); });
          Button(this.inBookshelf ? '移出书架' : '加入书架').onClick((): void => { void this.act(this.onToggleShelf); });
        }.width('100%').justifyContent(FlexAlign.End);
      }
      Row() {
        Button('上一页').enabled(this.ordinal(this.revision) > 0).onClick((): void => { void this.turn(-1); });
        Slider({ value: this.ordinal(this.revision) + 1, min: 1, max: Math.max(2, this.count(this.revision)), step: 1 })
          .accessibilityText('漫画页码').id('reader-manga-page-slider').enabled(this.count(this.revision) > 1)
          .layoutWeight(1).onChange((value: number, mode: SliderChangeMode): void => {
            if (mode === SliderChangeMode.End || mode === SliderChangeMode.Click) {
              void this.act(async (): Promise<void> => {
                const next = Math.min(this.count(this.revision) - 1, Math.floor(value) - 1);
                if (next < 0 || next === this.ordinal(this.revision)) return;
                await this.controller?.selectPage(next);
                if (this.current()) {
                  this.recoveryRequired = this.controller?.recoveryRequired === true;
                  this.resetViewport(next);
                }
              });
            }
          });
        Text((this.ordinal(this.revision) + 1) + ' / ' + this.count(this.revision)).fontColor(this.ink());
        Button('下一页').enabled(this.ordinal(this.revision) + 1 < this.count(this.revision))
          .onClick((): void => { void this.turn(1); });
      }.width('100%');
      Flex({
        wrap: FlexWrap.Wrap,
        alignItems: ItemAlign.Center,
        space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) },
      }) {
        Button('目录').onClick((): void => { void this.act((): void => this.toggleDirectory()); });
        Button(this.horizontal ? '横向翻页' : '纵向翻页').onClick((): void => {
          void this.act(async (): Promise<void> => {
            this.horizontal = !this.horizontal;
            await this.settingsGateway?.updateMangaDirection(this.horizontal);
          }, false);
        });
        Button(this.fit ? '适应屏幕' : '适应宽度').onClick((): void => {
          void this.act(async (): Promise<void> => {
            this.fit = !this.fit;
            await this.settingsGateway?.updateMangaFit(this.fit ? 'contain' : 'width');
          }, false);
        });
        Button('刷新').enabled(!this.offline).onClick((): void => {
          void this.act(async (): Promise<void> => {
            await this.controller?.refreshChapter(this.ordinal(this.revision));
            if (this.controller?.replacementRecoveryRequired !== true) {
              const saved = this.controller?.savedLocation;
              this.resetViewport(this.ordinal(this.revision), saved?.x ?? 0, saved?.y ?? 0);
            }
          });
        });
        if (this.downloadEnabled && !this.directory) this.downloadPopup();
      }.width('100%');
    }.padding({ left: 8, right: 8, top: this.insets(this.metrics).top, bottom: 8 })
      .backgroundColor(this.paper()).width('100%');
  }

  @Builder private topBarBack() {
    Button({ type: ButtonType.Normal }) {
      Image(this.scheme === 'night' ? $r('app.media.book_detail_back_theme_night') : $r('app.media.book_detail_back'))
        .width(24).height(24).accessibilityLevel('no');
    }.width(36).height(44).padding(0).backgroundColor(Color.Transparent)
      .responseRegion({ x: -8, y: 0, width: 44, height: 44 })
      .accessibilityText('退出阅读，返回上一页').onClick((): void => { void this.exit(); });
  }

  @Builder private topBarActions() {
    Row({ space: 2 }) {
      Button({ type: ButtonType.Normal }) {
        Row({ space: 3 }) {
          Image(this.scheme === 'night' ? $r('app.media.rc_switch_horizontal_theme_night') : $r('app.media.rc_switch_horizontal'))
            .width(14).height(14).accessibilityLevel('no');
          Text('换源').fontFamily(TYPE_READER_CONTROL_SOURCE_ACTION.fontFamily)
            .fontWeight(TYPE_READER_CONTROL_SOURCE_ACTION.fontWeight).fontSize(TYPE_READER_CONTROL_SOURCE_ACTION.fontSizeFp)
            .lineHeight(`${TYPE_READER_CONTROL_SOURCE_ACTION.lineHeightFp}fp`).fontColor(this.ink());
        }
      }.constraintSize({ minWidth: 48 }).height(44).padding(0).backgroundColor(Color.Transparent)
        .id(sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'manga-source')).accessibilityText('换源')
        .onClick((): void => { void this.act((): void => this.onSwitchSource(sourceSwitchTriggerFocusId(this.sourceId, this.bookId, 'manga-source'))); });
      Button({ type: ButtonType.Normal }) {
        Image(this.scheme === 'night' ? $r('app.media.rc_dots_theme_night') : $r('app.media.rc_dots'))
          .width(20).height(20).accessibilityLevel('no');
      }.width(36).height(44).padding(0).backgroundColor(Color.Transparent)
        .responseRegion({ x: 0, y: 0, width: 44, height: 44 })
        .accessibilityText('更多').onClick((): void => { if (this.canAct()) this.more = !this.more; });
    }
  }

  @Builder private downloadPopup() {
    ReaderMangaDownloadPopup({ visible: this.downloads, reduceMotion: this.reduceMotion, generation: this.downloadGeneration,
      availableWidth: this.viewportWidth, actions: this.downloadActions, loading: this.downloadLoading,
      directoryRecovery: this.directoryRecovery, recoveryActive: this.canAct(), failureMessage: this.downloadError,
      onOpen: (): void => { void this.loadDownloads(); },
      onClosed: (generation: number): void => { if (generation === this.downloadGeneration) this.downloads = false; },
      onRetry: (generation: number): void => { if (generation === this.downloadGeneration) void this.loadDownloads(this.downloadChapter); },
      onAction: (action: MangaDownloadActionId, generation: number): void => {
        if (!this.canAct() || generation !== this.downloadGeneration) return;
        const chapter = this.downloadChapter;
        this.downloads = false; this.downloadGeneration++;
        void this.act((): Promise<void> => this.onDownloadAction(action, chapter), false);
      },
      onReconcileOffline: (generation: number, presentation: string, popup: number): void => {
        if (this.canAct() && popup === this.downloadGeneration) this.onReconcileOffline(generation, presentation);
      },
      onContinueOffline: (generation: number, presentation: string, popup: number): void => {
        if (this.canAct() && popup === this.downloadGeneration) this.onContinueOffline(generation, presentation);
      },
    });
  }

  @Builder private catalog() {
    Column({ space: 8 }) {
      Row({ space: 6 }) {
        Button('关闭').onClick((): void => this.toggleDirectory());
        Search({ value: this.query, placeholder: '搜索章节' }).layoutWeight(1).onChange((value: string): void => { this.query = value; });
      }.width('100%');
      Flex({
        wrap: FlexWrap.Wrap,
        alignItems: ItemAlign.Center,
        space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) },
      }) {
        Button(this.ascending ? '正序' : '倒序').onClick((): void => { this.ascending = !this.ascending; });
        Button('当前章').onClick((): void => { this.query = ''; this.locate++; });
        if (this.downloadEnabled) this.downloadPopup();
      }.width('100%');
      ReaderDirectoryNavigationSurface({ sourceId: this.sourceId, bookId: this.bookId, mangaDisplay: true,
        compactSheet: true, mangaQuickDisplay: true, inputCurrent: (): boolean => this.canAct() && this.directory,
        chapterEntries: this.directoryProjection, query: this.query, ascending: this.ascending,
        currentChapterIndex: this.revision >= 0 ? (this.controller?.chapter?.chapterIndex ?? this.directoryCurrentChapterIndex) : this.directoryCurrentChapterIndex,
        locateCurrentRevision: this.locate, openRevision: this.revision >= 0 ? this.committedChapter : this.committedChapter,
        chapterDownloadEnabled: this.downloadEnabled, chapterDownloadActionsEnabled: this.downloadEnabled,
        onDownloadChapter: (index: number): void => { void this.loadDownloads(index); },
        onSelectTarget: (index: number, _offset: number, _scope?: RemoteReadingPositionScope, proof?: ReaderDirectoryTargetProof): void => {
          void this.act((): void => { this.toggleDirectory(); this.onSelectDirectoryTarget(index, proof); });
        },
      }).layoutWeight(1);
    }.padding({ top: this.insets(this.metrics).top, bottom: this.insets(this.metrics).bottom, left: 8, right: 8 })
      .width('100%').height('100%').backgroundColor(this.paper());
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      if (this.geometry(this.revision) !== undefined) {
        ForEach([this.viewportEpoch], (epoch: number): void => {
          this.viewport(epoch);
        }, (epoch: number): string => String(epoch));
      } else {
        ReaderPageState({ loading: this.opening || this.error.length === 0 && this.tileError(this.ordinal(this.revision), 0, this.revision).length === 0,
          message: this.opening ? '正在打开漫画' :
            mangaUserError(this.error || this.tileError(this.ordinal(this.revision), 0, this.revision)),
          actionLabel: '重试', actionEnabled: !this.opening,
          onAction: (): void => {
            if (this.error.length > 0) void this.open();
            else this.retry(this.ordinal(this.revision), 0, this.tileError(this.ordinal(this.revision), 0, this.revision));
          },
        });
      }
      if (this.controls || this.error.length > 0) this.tools();
      if (this.recoveryRequired) {
        ReaderPageState({ message: '章节内容已更新，请确认当前位置后继续', actionLabel: '确认位置', actionEnabled: !this.busy,
          onAction: (): void => { void this.act(async (): Promise<void> => {
            if (this.controller?.replacementRecoveryRequired === true) {
              await this.controller.confirmReplacement();
              this.recoveryRequired = this.controller.recoveryRequired;
              this.resetViewport(this.ordinal(this.revision));
            } else {
              await this.controller?.selectPage(this.ordinal(this.revision));
              this.recoveryRequired = this.controller?.recoveryRequired === true;
            }
          }, false); } });
      }
      if (this.directory) this.catalog();
    }.width('100%').height('100%').backgroundColor(this.paper())
      .onAreaChange((_old: Area, area: Area): void => {
        this.viewportWidth = Math.max(1, readerPageAreaLength(area.width));
        this.viewportHeight = Math.max(1, readerPageAreaLength(area.height));
      });
  }
}
