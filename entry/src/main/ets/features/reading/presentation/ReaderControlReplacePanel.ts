import type { BookSourceJsonSelection } from '../../../app/ReaderHostRegistry';
import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { RulesMutationSnapshot } from '../../settings/application/RulesManagementGateway';
import type { ReaderControlReplaceSaveResult } from '../application/ReaderControlReplaceGateway';
import type { ReadingSessionChapter } from '../application/ReadingChapterWindow';
import type { ReaderReplacePreview } from '../application/ReaderReplaceContracts';
import type { ReaderControlReplaceDraft, ReaderReplaceRule } from '../application/ReaderReplaceQuickState';
import {
  admitReaderControlReplaceDeletion, admitReaderControlReplaceImport, admitReaderControlReplaceLoad,
  admitReaderControlReplaceRule, beginReaderControlReplaceLoad, beginReaderControlReplaceMutation,
  copyReaderControlReplaceState, createReaderControlReplaceState, failReaderControlReplaceRequest,
  readerControlReplaceTicket, readerControlReplaceTicketCurrent, settleReaderControlReplaceOriginal,
  type ReaderControlReplaceState,
} from './ReaderControlReplaceState.ts';

export interface ReaderControlReplacePanelGateway {
  recoverMutation(current: () => boolean, retryOriginal: boolean): Promise<RulesMutationSnapshot>;
  loadRules(current: () => boolean): Promise<ReaderReplaceRule[]>;
  save(draft: ReaderControlReplaceDraft, current: () => boolean): Promise<ReaderControlReplaceSaveResult>;
  toggle(rule: ReaderReplaceRule, enabled: boolean, current: () => boolean): Promise<ReaderControlReplaceSaveResult>;
  deleteRule(ruleId: number, current: () => boolean): Promise<number>;
  preview(sourceId: string, bookId: string, chapterIndex: number): Promise<ReaderReplacePreview>;
  importJson(json: string, current: () => boolean): Promise<number>;
  exportJson(current: () => boolean): Promise<string>;
}

export interface ReaderControlReplaceSession {
  lifecycleToken: number;
  sourceId: string;
  bookId: string;
}

export interface ReaderControlReplacePanelView {
  readState(): ReaderControlReplaceState;
  publishState(state: ReaderControlReplaceState): void;
  recovery(): ReaderRecoveryView;
  publishRecovery(recovery: ReaderRecoveryView): void;
  panelOpen(): boolean;
  committedPresentationIdentity(): string;
  controlInputEnabled(): boolean;
}

export interface ReaderControlReplaceReadingOwner {
  session(): ReaderControlReplaceSession;
  runtimeCurrent(): boolean;
  sessionActive(lifecycleToken: number): boolean;
  chapter(): ReadingSessionChapter | undefined;
  selectionToken(): number;
  selectionActive(lifecycleToken: number, selectionToken: number): boolean;
  persistPosition(): Promise<() => boolean>;
  reloadContent(lifecycleToken: number, bookId: string): void;
}

interface ReaderControlReplaceSnapshotOwner { snapshot(): RulesMutationSnapshot; }

type ReaderControlReplaceCommit = ReaderControlReplaceSaveResult | { deletedId: number; changed: true } |
  { imported: number; changed: boolean };

/** Owns the reading panel's tickets and write/readback order. The shared rules
 * owner owns durable operation identity, and the reader owns position and page effects. */
export class ReaderControlReplacePanel {
  private panelGeneration: number = 0;
  private preparedIdentity: string = '';
  private recoveryOperationId: string | undefined = undefined;
  private mutation: ReaderControlReplaceSession | undefined;
  private readonly rules: ReaderControlReplaceSnapshotOwner;
  private readonly gateway: ReaderControlReplacePanelGateway;
  private readonly view: ReaderControlReplacePanelView;
  private readonly reading: ReaderControlReplaceReadingOwner;
  private readonly writeUncertain: (error: Error) => boolean;

  constructor(rules: ReaderControlReplaceSnapshotOwner, gateway: ReaderControlReplacePanelGateway,
    view: ReaderControlReplacePanelView, reading: ReaderControlReplaceReadingOwner,
    writeUncertain: (error: Error) => boolean) {
    this.rules = rules;
    this.gateway = gateway;
    this.view = view;
    this.reading = reading;
    this.writeUncertain = writeUncertain;
  }

  open(bookTitle: () => string): void {
    this.advancePanel();
    const session = this.reading.session();
    const sessionKey = `${session.sourceId}:${session.bookId}:${session.lifecycleToken}`;
    if (this.view.readState().sessionKey !== sessionKey) {
      this.view.publishState(createReaderControlReplaceState(sessionKey, bookTitle(), session.sourceId));
    }
    this.projectWriteFacts();
  }

  advancePanel(): void { this.panelGeneration += 1; }

  invalidateMutation(): void {
    this.mutation = undefined;
  }

  recoveryCurrent(generation: number): boolean {
    const recovery = this.view.recovery();
    return generation === recovery.generation && recovery.visible &&
      this.rules.snapshot().operationId === this.recoveryOperationId;
  }

  prepare(identity: string): void {
    if (JSON.stringify([identity, this.panelGeneration]) === this.preparedIdentity) return;
    // A pending write keeps its owner. The current loader claims this identity when admitted.
    void this.reload().catch((_error: Error): void => {});
  }

  async reload(explicitRecovery: boolean = false, expectedOperationId?: string): Promise<void> {
    const session = this.reading.session();
    const panelGeneration = this.panelGeneration;
    if (!this.panelCurrent(session, panelGeneration)) throw new Error('规则面板已关闭');
    const recoveryFact = this.rules.snapshot();
    if (expectedOperationId !== undefined && recoveryFact.operationId !== expectedOperationId) return;
    if (explicitRecovery && (recoveryFact.confirmation === 'unknown' || recoveryFact.blocked) &&
      recoveryFact.operationId !== expectedOperationId) return;
    this.preparedIdentity = JSON.stringify([this.view.committedPresentationIdentity(), panelGeneration]);
    this.projectWriteFacts();
    const wasUncertain = this.view.readState().writeUncertain;
    this.view.publishState(beginReaderControlReplaceLoad(this.view.readState()));
    const ticket = readerControlReplaceTicket(this.view.readState());
    const isCurrent = (): boolean => this.panelCurrent(session, panelGeneration) &&
      readerControlReplaceTicketCurrent(this.view.readState(), ticket);
    try {
      const prior = this.rules.snapshot();
      if (!prior.busy) {
        await this.gateway.recoverMutation(isCurrent, explicitRecovery && prior.canRetryOriginal);
        if (!isCurrent()) return;
        this.projectWriteFacts();
      }
      const rules = await this.gateway.loadRules(isCurrent);
      if (!isCurrent()) return;
      this.view.publishState(admitReaderControlReplaceLoad(this.view.readState(), ticket, rules));
      this.projectWriteFacts();
      if (wasUncertain) this.reading.reloadContent(session.lifecycleToken, session.bookId);
    } catch (error) {
      if (isCurrent()) {
        const before = this.view.readState();
        const detail = (error as Error).message;
        const message = before.canonicalReloadRequired && !before.writeUncertain && !detail.includes('列表刷新失败')
          ? this.formatRefreshFailure('规则已更新', detail) : detail;
        this.view.publishState(failReaderControlReplaceRequest(before, ticket, message));
      }
      if (error instanceof Error) throw error;
      throw new Error((error as Error).message);
    }
  }

  save(draft: ReaderControlReplaceDraft): Promise<void> {
    return this.mutate(isCurrent => this.gateway.save(draft, isCurrent));
  }

  toggle(rule: ReaderReplaceRule, enabled: boolean): Promise<void> {
    return this.mutate(isCurrent => this.gateway.toggle(rule, enabled, isCurrent));
  }

  delete(rule: ReaderReplaceRule): Promise<void> {
    return this.mutate(async isCurrent => ({ deletedId: await this.gateway.deleteRule(rule.id, isCurrent), changed: true }));
  }

  async preview(): Promise<ReaderReplacePreview> {
    const chapter = this.reading.chapter();
    const session = this.reading.session();
    const panelGeneration = this.panelGeneration;
    const selection = this.reading.selectionToken();
    if (chapter === undefined || !this.panelCurrent(session, panelGeneration)) throw new Error('当前阅读章节不可用');
    const preview = await this.gateway.preview(session.sourceId, session.bookId, chapter.chapterIndex);
    if (!this.panelCurrent(session, panelGeneration) || !this.reading.selectionActive(session.lifecycleToken, selection) ||
      this.reading.chapter() !== chapter) throw new Error('替换预览已过期');
    return preview;
  }

  async importBundle(pick: () => Promise<BookSourceJsonSelection | undefined>): Promise<void> {
    const session = this.reading.session();
    const panelGeneration = this.panelGeneration;
    if (!this.panelCurrent(session, panelGeneration)) throw new Error('规则面板已关闭');
    const preflight = this.view.readState();
    const shared = this.rules.snapshot();
    if (shared.busy || shared.blocked || shared.confirmation === 'unknown') {
      throw new Error(shared.message || '另一规则操作尚未确认');
    }
    if (preflight.mutationPending || preflight.writeBlocked || preflight.writeUncertain ||
      preflight.canonicalReloadRequired || preflight.status !== 'ready' ||
      (this.mutation?.lifecycleToken === session.lifecycleToken && this.mutation.bookId === session.bookId)) {
      throw new Error('请先完成或重新核对当前替换规则操作');
    }
    const document = await pick();
    if (document === undefined) return;
    if (!this.panelCurrent(session, panelGeneration)) throw new Error('导入选择已过期');
    await this.mutate(async (isCurrent: () => boolean): Promise<ReaderControlReplaceCommit> => {
      const count = await this.gateway.importJson(document.text, isCurrent);
      return { imported: count, changed: count > 0 };
    });
  }

  async exportBundle(save: (json: string) => Promise<string | undefined>): Promise<void> {
    const session = this.reading.session();
    const panelGeneration = this.panelGeneration;
    const isCurrent = (): boolean => this.panelCurrent(session, panelGeneration) && this.view.controlInputEnabled();
    if (!isCurrent()) throw new Error('规则面板已关闭');
    const json = await this.gateway.exportJson(isCurrent);
    if (!isCurrent()) return;
    await save(json);
  }

  private panelCurrent(session: ReaderControlReplaceSession, panelGeneration: number): boolean {
    if (!this.reading.runtimeCurrent() || !this.reading.sessionActive(session.lifecycleToken)) return false;
    const now = this.reading.session();
    return now.sourceId === session.sourceId && now.bookId === session.bookId &&
      panelGeneration === this.panelGeneration && this.view.panelOpen();
  }

  private async mutate(action: (isCurrent: () => boolean) => Promise<ReaderControlReplaceCommit>): Promise<void> {
    const session = this.reading.session();
    const panelGeneration = this.panelGeneration;
    if (!this.panelCurrent(session, panelGeneration)) throw new Error('规则面板已关闭');
    this.projectWriteFacts();
    const shared = this.rules.snapshot();
    if (shared.busy || shared.blocked || shared.confirmation === 'unknown') throw new Error(shared.message || '另一规则操作尚未确认');
    const next = beginReaderControlReplaceMutation(this.view.readState());
    if (this.mutation?.lifecycleToken === session.lifecycleToken && this.mutation.bookId === session.bookId)
      throw new Error('另一条规则正在保存，请等待完成');
    const mutation: ReaderControlReplaceSession = { ...session };
    this.mutation = mutation;
    this.view.publishState(next);
    const ticket = readerControlReplaceTicket(next);
    const ownsWrite = (): boolean => {
      const live = this.reading.session();
      return this.mutation === mutation && this.reading.sessionActive(mutation.lifecycleToken) &&
        live.sourceId === mutation.sourceId && live.bookId === mutation.bookId;
    };
    const canDispatch = (): boolean => ownsWrite() && this.panelCurrent(session, panelGeneration) &&
      readerControlReplaceTicketCurrent(this.view.readState(), ticket);
    let needsReload = false;
    let importedCount: number | undefined = undefined;
    try {
      const positionCurrent = await this.reading.persistPosition();
      const canMutate = (): boolean => canDispatch() && positionCurrent();
      if (!canMutate()) throw new Error('READING_CONTENT_MUTATION_SUPERSEDED');
      const commit = await action(canMutate);
      if (!ownsWrite()) return;
      if ('rule' in commit) {
        this.view.publishState(admitReaderControlReplaceRule(this.view.readState(), ticket, commit.rule));
      } else if ('deletedId' in commit) {
        this.view.publishState(admitReaderControlReplaceDeletion(this.view.readState(), ticket, commit.deletedId));
      } else {
        importedCount = commit.imported;
        this.view.publishState(admitReaderControlReplaceImport(this.view.readState(), ticket));
      }
      needsReload = 'imported' in commit;
      if (commit.changed) this.reading.reloadContent(session.lifecycleToken, session.bookId);
    } catch (error) {
      if (ownsWrite()) {
        const uncertain = this.writeUncertain(error as Error);
        this.view.publishState(failReaderControlReplaceRequest(this.view.readState(), ticket, (error as Error).message, uncertain));
        this.projectWriteFacts();
        // An unknown reply may still have applied. Re-materialize the original book without replaying the write.
        if (uncertain) this.reading.reloadContent(session.lifecycleToken, session.bookId);
      }
      if (error instanceof Error) throw error;
      throw new Error((error as Error).message);
    } finally {
      if (ownsWrite()) this.projectWriteFacts();
      if (this.mutation === mutation) this.mutation = undefined;
    }
    // An import read belongs to the current same-book panel, even if it reopened during the write.
    if (needsReload && this.panelCurrent(session, this.panelGeneration)) {
      const reloadPanelGeneration = this.panelGeneration;
      const expectedSessionKey = `${session.sourceId}:${session.bookId}:${session.lifecycleToken}`;
      try {
        await this.reload();
      } catch (error) {
        if (importedCount !== undefined) {
          const detail = (error as Error).message;
          const summary = importedCount > 0 ? `已导入 ${importedCount} 条规则` : '导入已确认';
          const message = this.formatRefreshFailure(summary, detail);
          if (this.panelCurrent(session, reloadPanelGeneration) &&
            this.view.readState().sessionKey === expectedSessionKey) {
            const latest = copyReaderControlReplaceState(this.view.readState());
            latest.errorMessage = message;
            this.view.publishState(latest);
          }
          throw new Error(message);
        }
        throw error as Error;
      }
    }
  }

  private formatRefreshFailure(summary: string, detail: string): string {
    return detail.includes('列表刷新失败') ? `${summary}，${detail}` : `${summary}，列表刷新失败：${detail}`;
  }

  private projectWriteFacts(): void {
    const fact = this.rules.snapshot();
    const pending = fact.confirmation === 'unknown' || fact.blocked;
    const message = pending ? '规则操作尚未确认，当前正文已保留，请在规则面板核对原操作。' : '';
    if (message !== this.view.recovery().message || fact.operationId !== this.recoveryOperationId) {
      this.recoveryOperationId = fact.operationId;
      this.view.publishRecovery({ message, visible: pending, canRetry: pending, generation: this.view.recovery().generation + 1 });
    }
    let projected = copyReaderControlReplaceState(this.view.readState());
    projected.writeBlocked = fact.blocked || fact.busy;
    projected.recoveryLabel = fact.canRetryOriginal ? '重试已保留的原规则操作' : '核对原规则操作';
    if (fact.confirmation === 'unknown') {
      projected = failReaderControlReplaceRequest(projected, readerControlReplaceTicket(projected),
        fact.message || '规则写入结果尚未确认；可以读取当前列表，但不能继续写入', true, fact.operationId);
    } else if (!fact.busy) {
      projected = settleReaderControlReplaceOriginal(projected, fact.operationId);
    }
    if (!projected.writeUncertain) {
      projected.writeOperationId = fact.blocked ? fact.operationId : undefined;
      if (fact.blocked) projected.errorMessage = fact.message;
    }
    this.view.publishState(projected);
  }
}
