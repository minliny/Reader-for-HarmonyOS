import { AsyncSerialLane } from '../../../common/AsyncSerialLane';
import { projectOperationFacts, type OperationFacts } from '../../../app/ReaderOperationFacts';
import { projectPersistedReceipt, type PersistedReceiptProjection } from '../../../app/ReaderPersistedReceiptProjection';
import { readerOnlineTtsProfile, type ReaderTtsAudioFormat } from '@reader/foundation-contracts';
import type { ReaderHttpTtsConfig, ReaderHttpTtsDeleteResult } from '../../../platform/tts/ReaderHttpTtsGateway';
import type { ReaderTtsConfig, ReaderTtsConfigUpdate } from './ReaderTtsGateway';

/** UI-only draft fields never enter the Core gateway payload. */
export interface ReaderTtsConfigurationDraft {
  id: number;
  name: string;
  url: string;
  lastUpdateTime: number;
  apiKey?: string;
  voice?: string;
  format?: ReaderTtsAudioFormat;
  clearApiKey?: boolean;
}

export interface ReaderTtsConfigurationReceipt {
  kind: 'http-put' | 'http-delete' | 'engine' | 'rate';
  id?: number;
  engine?: string;
  rate?: number;
  ratePercent?: number;
  expectedEngine?: ReaderHttpTtsConfig;
}

export interface ReaderTtsConfigurationSnapshot {
  config: ReaderTtsConfig | undefined;
  engines: ReaderHttpTtsConfig[];
  durable: PersistedReceiptProjection<ReaderTtsConfigurationReceipt>;
  selection: PersistedReceiptProjection<ReaderTtsConfigurationReceipt>;
  metadata: OperationFacts<ReaderHttpTtsConfig[]>;
  notice: string | undefined;
}

export interface ReaderTtsConfigurationDependencies {
  http: {
    put(config: ReaderHttpTtsConfig, onDispatch?: () => void): Promise<ReaderHttpTtsConfig>;
    get(id: number): Promise<ReaderHttpTtsConfig | undefined>;
    list(): Promise<ReaderHttpTtsConfig[]>;
    delete(id: number, onDispatch?: () => void): Promise<ReaderHttpTtsDeleteResult>;
  };
  config: {
    putConfig(config: ReaderTtsConfigUpdate, onDispatch?: () => void): Promise<ReaderTtsConfig>;
    getConfig(): Promise<ReaderTtsConfig | undefined>;
  };
  coordinator: {
    stop(reason: 'user'): Promise<void>;
    probeAvailability(isAdmitted: () => boolean): Promise<boolean>;
  };
  credentials: {
    create(id: number, secret: string): Promise<string>;
    remove(alias: string): Promise<void>;
  };
  /** Lifecycle, book, and coordinator identity stay at the mounted owner. */
  isCurrent(): boolean;
  fallbackConfig(): ReaderTtsConfigUpdate;
  publish(snapshot: ReaderTtsConfigurationSnapshot): void;
  log(message: string): void;
}

/**
 * Configuration owner, separate from speech/queue state. Mutations share one
 * durable lane; newer intents/retired owners cannot dispatch later stages or
 * activate an engine. Already-dispatched writes still settle/reconcile and
 * retain their credentials: retirement is not a Core cancellation receipt.
 */
export class ReaderTtsConfigurationHost {
  private readonly deps: ReaderTtsConfigurationDependencies;
  private config: ReaderTtsConfig | undefined;
  private engines: ReaderHttpTtsConfig[];
  private metadataKnown: boolean = false;
  private generation: number = 0;
  private metadataGeneration: number = 0;
  private retired: boolean = false;
  private mutationsStarted: boolean = false;
  private readonly lane = new AsyncSerialLane();
  private pendingHttp: ReaderTtsConfigurationReceipt | undefined;
  private durable: PersistedReceiptProjection<ReaderTtsConfigurationReceipt> =
    projectPersistedReceipt({ confirmation: 'undispatched', readback: 'idle' });
  private selection: PersistedReceiptProjection<ReaderTtsConfigurationReceipt> =
    projectPersistedReceipt({ confirmation: 'undispatched', readback: 'idle' });
  private metadata: OperationFacts<ReaderHttpTtsConfig[]> = projectOperationFacts({ phase: 'idle' });
  private notice: string | undefined;

  constructor(deps: ReaderTtsConfigurationDependencies, config?: ReaderTtsConfig, engines: ReaderHttpTtsConfig[] = []) {
    this.deps = deps;
    this.config = config;
    this.engines = engines.slice();
    this.metadataKnown = engines.length > 0;
  }

  snapshot(): ReaderTtsConfigurationSnapshot {
    return { config: this.config, engines: this.engines.slice(), durable: this.durable, selection: this.selection,
      metadata: this.metadata, notice: this.notice };
  }

  retire(): void {
    this.retired = true;
    this.generation += 1;
    this.metadataGeneration += 1;
  }

  /** Optional initialization cannot replace a config admitted by user intent. */
  admitInitialConfig(config: ReaderTtsConfig | undefined): void {
    if (this.mutationsStarted || !this.current(this.generation)) return;
    this.config = config;
    this.publish(this.generation);
  }

  refreshMetadata(): Promise<void> {
    const generation = this.generation;
    return this.lane.enqueue(async (): Promise<void> => {
      if (!this.current(generation)) return;
      await this.readList(generation);
      if (this.current(generation)) await this.reconcileSelection(generation, false);
    });
  }

  /** Re-read Core state and clear pending reconciliation locks once readback succeeds. */
  reconcilePending(): Promise<void> {
    return this.enqueue(async (generation: number): Promise<void> => {
      let failure: unknown;
      if (this.pendingHttp !== undefined) {
        try {
          await this.reconcileHttp(this.pendingHttp, generation, true);
        } catch (error) {
          failure = error;
        }
      }
      try { await this.reconcileSelection(generation, true); }
      catch (error) { if (failure === undefined) failure = error; }
      if (failure !== undefined) throw failure as Error;
    });
  }

  private async reconcileSelection(generation: number, settleMismatch: boolean = false): Promise<void> {
    if (this.selection.receipt.fact !== 'pendingReconciliation') return;
    const value = this.selection.value;
    if (value === undefined) return;
    try {
      const observed = await this.deps.config.getConfig();
      if (!this.current(generation)) return;
      this.config = observed;
      const matches = observed !== undefined && (value.kind === 'rate' ?
        observed.rate === value.rate && observed.ratePercent === value.ratePercent : observed.engine === value.engine);
      if (matches) {
        this.selection = projectPersistedReceipt({ confirmation: 'confirmed',
          readback: 'succeeded', value, generation, canRetry: false });
      } else if (settleMismatch) {
        this.selection = projectPersistedReceipt({ confirmation: 'undispatched',
          readback: 'succeeded', value, generation, canRetry: true,
          message: '已核对当前配置，原引擎或语速写入未生效，可重试' });
      } else {
        this.selection = projectPersistedReceipt({ confirmation: 'unknown',
          readback: 'succeeded', value, generation, canRetry: true });
      }
      if (this.pendingHttp === undefined && this.durable.receipt.fact === 'pendingReconciliation') this.durable = this.selection;
    } catch (error) {
      this.selection = projectPersistedReceipt({ confirmation: 'unknown', readback: 'failed', value, generation,
        refreshError: this.message(error), canRetry: true, canCancel: false });
      throw error;
    } finally { this.publish(generation); }
  }

  private httpMatches(receipt: ReaderTtsConfigurationReceipt, observed?: ReaderHttpTtsConfig): boolean {
    if (receipt.kind === 'http-delete') return observed === undefined;
    const expected = receipt.expectedEngine;
    return expected !== undefined && observed !== undefined && expected.id === observed.id && expected.name === observed.name &&
      expected.url === observed.url && expected.lastUpdateTime === observed.lastUpdateTime && expected.readerProfile === observed.readerProfile;
  }

  private async readList(generation: number, receipt?: ReaderTtsConfigurationReceipt, retiredAlias?: string): Promise<void> {
    const revision = ++this.metadataGeneration;
    const current = (): boolean => this.current(generation) && revision === this.metadataGeneration;
    if (!current()) return;
    if (receipt === undefined) {
      this.metadata = projectOperationFacts({ phase: 'loading', value: this.metadataKnown ? this.engines : undefined,
        generation, canRetry: true });
      this.publish(generation);
    }
    try {
      const engines = await this.deps.http.list();
      if (!current()) return;
      this.engines = engines;
      this.metadataKnown = true;
      this.metadata = projectOperationFacts({ phase: 'succeeded', value: engines, generation });
      if (receipt !== undefined) {
        this.durable = projectPersistedReceipt({
          confirmation: 'confirmed', readback: 'succeeded', value: receipt, generation,
        });
      } else if (this.pendingHttp !== undefined) {
        const pending = this.pendingHttp;
        const observed = engines.find((item: ReaderHttpTtsConfig): boolean => item.id === pending.id);
        const persisted = this.httpMatches(pending, observed);
        if (persisted) this.pendingHttp = undefined;
        this.durable = projectPersistedReceipt({
          confirmation: persisted ? 'confirmed' : 'unknown', readback: 'succeeded', value: pending, generation,
        });
      }
      this.publish(generation);
      if (this.current(generation) && retiredAlias !== undefined && !this.usesCredential(retiredAlias)) await this.removeCredential(retiredAlias);
    } catch (error) {
      if (!current()) return;
      const message = this.message(error);
      if (receipt !== undefined) {
        this.notice = receipt.kind === 'http-delete' ? '配置已删除，列表刷新失败，可关闭后重新打开重试' :
          '配置已保存，列表刷新失败，可关闭后重新打开重试';
        this.durable = projectPersistedReceipt({ confirmation: 'confirmed', readback: 'failed', value: receipt,
          generation, refreshError: message, canRetry: true });
      } else this.deps.log('TTS configuration metadata refresh deferred: ' + message);
      this.metadata = projectOperationFacts({ phase: 'failed', value: this.metadataKnown ? this.engines : undefined,
        generation, canRetry: true, message: this.notice ?? message });
      this.publish(generation);
    }
  }

  changeEngine(engine: string): Promise<void> {
    return this.enqueue(async (generation: number): Promise<void> => {
      if (engine !== 'system' && !this.engines.some((item: ReaderHttpTtsConfig): boolean =>
        engine === `http-tts:${item.id}`)) throw new Error('该在线 TTS 配置不存在，请重新选择');
      if ((this.config?.engine ?? 'system') === engine) return;
      await this.selectEngine(engine, generation);
    });
  }

  persistRate(rate: number, ratePercent: number): Promise<void> {
    return this.enqueue(async (generation: number): Promise<void> => {
      await this.assertConfigSettled(generation);
      this.requireCurrent(generation);
      const prior = this.config ?? this.deps.fallbackConfig();
      await this.writeConfig({ engine: prior.engine ?? 'system', rate, ratePercent,
        pitch: prior.pitch, followSys: prior.followSys }, { kind: 'rate', rate, ratePercent }, generation);
    });
  }

  save(draft: ReaderTtsConfigurationDraft): Promise<void> {
    return this.enqueue(async (generation: number): Promise<void> => {
      if (this.pendingHttp?.id === draft.id) {
        await this.reconcileHttp(this.pendingHttp, generation);
        throw new Error('上次保存回执未确认，已核对配置；请勿重复保存，可关闭后查看配置列表');
      }
      const receipt: ReaderTtsConfigurationReceipt = { kind: 'http-put', id: draft.id };
      this.durable = projectPersistedReceipt({ confirmation: 'undispatched', readback: 'idle', value: receipt, generation });
      const existing = this.engines.find((item: ReaderHttpTtsConfig): boolean => item.id === draft.id);
      const profile = readerOnlineTtsProfile(existing?.readerProfile);
      profile.voice = (draft.voice ?? profile.voice).trim();
      profile.format = draft.format ?? profile.format;
      // Reuse the complete boundary validator before allocating any secret.
      readerOnlineTtsProfile(JSON.stringify(profile));
      const oldRef = profile.credentialRef;
      const secret = (draft.apiKey ?? '').trim();
      let createdRef: string | undefined;
      if (secret.length > 0) {
        createdRef = await this.deps.credentials.create(draft.id, secret);
        profile.credentialRef = createdRef;
      } else if (draft.clearApiKey === true) profile.credentialRef = undefined;
      if (!this.current(generation)) {
        // No Core request was dispatched, so the new alias is safe to remove.
        if (createdRef !== undefined) await this.removeCredential(createdRef);
        this.requireCurrent(generation);
      }
      const merged: ReaderHttpTtsConfig = { ...existing,
        id: draft.id, name: draft.name, url: draft.url, lastUpdateTime: draft.lastUpdateTime,
        readerProfile: JSON.stringify(profile),
      };
      receipt.expectedEngine = merged;
      const saved = await this.writeHttp(receipt, generation,
        (dispatch: () => void): Promise<ReaderHttpTtsConfig> => this.deps.http.put(merged, dispatch),
        async (): Promise<void> => {
          this.pendingHttp = receipt;
          await this.reconcileHttp(receipt, generation);
        }, createdRef);
      this.replaceEngine(saved.id, saved);
      await this.refreshHttpReceipt(receipt, generation, oldRef !== profile.credentialRef ? oldRef : undefined);
      if (!this.current(generation)) return;
      if ((this.config?.engine ?? 'system') !== `http-tts:${saved.id}`) {
        // HTTP write receipt survives the independent engine-config/probe path.
        const savedReceipt = this.durable;
        try {
          await this.selectEngine(`http-tts:${saved.id}`, generation);
        } catch (error) {
          if (this.current(generation)) {
            this.notice = `配置已保存，但启用未完成：${this.message(error)}`;
          }
        }
        this.durable = savedReceipt;
      }
      this.publish(generation);
    });
  }

  delete(id: number): Promise<void> {
    return this.enqueue(async (generation: number): Promise<void> => {
      if (this.pendingHttp?.id === id) {
        await this.reconcileHttp(this.pendingHttp, generation);
        throw new Error('该配置有未确认的保存，请先核对，不能继续删除');
      }
      const existing = this.engines.find((item: ReaderHttpTtsConfig): boolean => item.id === id);
      if ((this.config?.engine ?? 'system') === `http-tts:${id}`) {
        // Core selection must settle before deleting its referenced engine.
        await this.selectEngine('system', generation, false);
      }
      this.requireCurrent(generation);
      const receipt: ReaderTtsConfigurationReceipt = { kind: 'http-delete', id };
      await this.writeHttp(receipt, generation,
        (dispatch: () => void): Promise<ReaderHttpTtsDeleteResult> => this.deps.http.delete(id, dispatch),
        async (): Promise<void> => { this.pendingHttp = receipt; await this.reconcileHttp(receipt, generation); });
      this.replaceEngine(id);
      let alias: string | undefined;
      if (existing !== undefined) {
        try { alias = readerOnlineTtsProfile(existing.readerProfile).credentialRef; }
        catch (error) { this.deps.log('TTS deleted credential cleanup deferred: ' + this.message(error)); }
      }
      await this.refreshHttpReceipt(receipt, generation, alias);
      await this.probe(generation);
      this.publish(generation);
    });
  }

  /** Native preferences aliases cannot be rolled back after an unknown Core write. */
  private async writeHttp<T>(receipt: ReaderTtsConfigurationReceipt, generation: number,
    run: (dispatch: () => void) => Promise<T>, reconcile: () => Promise<void>, createdAlias?: string): Promise<T> {
    this.requireCurrent(generation);
    let dispatched = false;
    try { return await run((): void => { dispatched = true; }); }
    catch (error) {
      const message = this.message(error);
      if (!dispatched) {
        if (createdAlias !== undefined) await this.removeCredential(createdAlias);
        this.durable = projectPersistedReceipt({ confirmation: 'undispatched', readback: 'failed',
          value: receipt, generation, canRetry: true, message });
      } else {
        this.durable = projectPersistedReceipt({ confirmation: 'unknown', readback: 'reading',
          value: receipt, generation, canRetry: true, canCancel: false, message });
        await reconcile();
      }
      this.publish(generation);
      if (!dispatched) throw error;
      throw new Error((receipt.kind === 'http-delete' ? '删除回执未确认，请核对配置：' :
        '保存回执未确认，需核对配置，密钥已保留：') + message);
    }
  }

  private async refreshHttpReceipt(receipt: ReaderTtsConfigurationReceipt, generation: number,
    retiredAlias?: string): Promise<void> {
    this.metadataKnown = true;
    this.durable = projectPersistedReceipt({ confirmation: 'confirmed', readback: 'reading', value: receipt, generation });
    if (this.current(generation)) await this.readList(generation, receipt, retiredAlias);
  }

  private enqueue(action: (generation: number) => Promise<void>): Promise<void> {
    const generation = ++this.generation;
    this.metadataGeneration += 1;
    this.mutationsStarted = true;
    return this.lane.enqueue(async (): Promise<void> => {
      this.requireCurrent(generation);
      this.notice = undefined;
      await action(generation);
    });
  }

  private async selectEngine(engine: string, generation: number, probe: boolean = true): Promise<void> {
    await this.assertConfigSettled(generation);
    this.requireCurrent(generation);
    const receipt: ReaderTtsConfigurationReceipt = { kind: 'engine', engine };
    this.selection = projectPersistedReceipt({ confirmation: 'undispatched', readback: 'idle', value: receipt, generation });
    await this.deps.coordinator.stop('user');
    this.requireCurrent(generation);
    const prior = this.config ?? this.deps.fallbackConfig();
    await this.writeConfig({ engine, rate: prior.rate, ratePercent: prior.ratePercent,
      pitch: prior.pitch, followSys: prior.followSys }, receipt, generation);
    if (probe) await this.probe(generation);
    this.publish(generation);
  }

  private async writeConfig(update: ReaderTtsConfigUpdate, receipt: ReaderTtsConfigurationReceipt,
    generation: number): Promise<void> {
    this.requireCurrent(generation);
    let dispatched = false;
    try {
      this.config = await this.deps.config.putConfig(update, (): void => { dispatched = true; });
      this.selection = projectPersistedReceipt({ confirmation: 'confirmed', readback: 'succeeded', value: receipt, generation });
    } catch (error) {
      if (!dispatched) {
        this.selection = projectPersistedReceipt({ confirmation: 'undispatched', readback: 'failed',
          value: receipt, generation, canRetry: true, message: this.message(error) });
        this.durable = this.selection;
        this.publish(generation);
        throw error;
      }
      this.selection = projectPersistedReceipt({ confirmation: 'unknown', readback: 'reading', value: receipt,
        generation, canRetry: true, canCancel: false });
      // Read-back is safe after retirement, unlike an activation or rewrite.
      try {
        await this.readConfig();
        this.selection = projectPersistedReceipt({ confirmation: 'unknown', readback: 'succeeded', value: receipt,
          generation, canRetry: true, canCancel: false });
      } catch (readError) {
        this.selection = projectPersistedReceipt({ confirmation: 'unknown', readback: 'failed', value: receipt,
          generation, refreshError: this.message(readError), canRetry: true, canCancel: false });
      }
      this.publish(generation);
      throw new Error(`引擎或语速保存回执未确认，请核对后重试：${this.message(error)}`);
    }
    this.durable = this.selection;
    this.publish(generation);
  }

  private async assertConfigSettled(generation: number): Promise<void> {
    if (this.selection.receipt.fact !== 'pendingReconciliation') return;
    try {
      await this.readConfig();
    } finally {
      this.publish(generation);
    }
    throw new Error('上次引擎或语速保存回执未确认，请关闭配置后核对；不能重复写入');
  }

  private async readConfig(): Promise<void> {
    this.config = await this.deps.config.getConfig() ?? this.config;
  }

  private async probe(generation: number): Promise<void> {
    if (!this.current(generation)) return;
    try {
      const available = await this.deps.coordinator.probeAvailability((): boolean => this.current(generation));
      if (!this.current(generation)) return;
      if (!available) this.notice = '配置已保存，当前引擎不可用，可重新选择或重试';
    } catch (error) {
      if (!this.current(generation)) return;
      this.notice = `配置已保存，但可用性检查失败：${this.message(error)}`;
    }
    this.publish(generation);
  }

  private async reconcileHttp(receipt: ReaderTtsConfigurationReceipt, generation: number,
    settle: boolean = false): Promise<void> {
    const id = receipt.id;
    if (id === undefined) return;
    try {
      const observed = await this.deps.http.get(id);
      if (observed !== undefined) {
        this.replaceEngine(observed.id, observed);
        this.metadataKnown = true;
      } else if (settle) {
        this.replaceEngine(id);
      }
      if (settle) {
        const matches = this.httpMatches(receipt, observed);
        if (this.pendingHttp === receipt) this.pendingHttp = undefined;
        if (matches) {
          this.durable = projectPersistedReceipt({
            confirmation: 'confirmed',
            readback: 'succeeded', value: receipt, generation,
          });
        } else {
          this.durable = projectPersistedReceipt({
            confirmation: 'undispatched',
            readback: 'succeeded', value: receipt, generation, canRetry: true,
            message: '已核对当前配置，原写入未生效，可重试',
          });
        }
      } else {
        this.durable = projectPersistedReceipt({ confirmation: 'unknown', readback: 'succeeded',
          value: receipt, generation, canRetry: true, canCancel: false, message: '已核对当前配置，原写入回执仍未确认' });
      }
      this.publish(generation);
    } catch (error) {
      this.durable = projectPersistedReceipt({ confirmation: 'unknown', readback: 'failed', value: receipt,
        generation, refreshError: this.message(error), canRetry: true, canCancel: false });
      this.publish(generation);
      if (settle) throw error as Error;
    }
  }

  private replaceEngine(id: number, replacement?: ReaderHttpTtsConfig): void {
    this.engines = this.engines.filter((item: ReaderHttpTtsConfig): boolean => item.id !== id);
    if (replacement !== undefined) this.engines.push(replacement);
  }

  private usesCredential(alias: string): boolean {
    // An invalid profile cannot prove an alias is unused: retain conservatively.
    return this.engines.some((item: ReaderHttpTtsConfig): boolean => {
      try { return readerOnlineTtsProfile(item.readerProfile).credentialRef === alias; }
      catch (_) { return true; }
    });
  }

  private async removeCredential(alias: string): Promise<void> {
    try { await this.deps.credentials.remove(alias); }
    catch (error) { this.deps.log(`TTS credential cleanup deferred: ${this.message(error)}`); }
  }

  private current(generation: number): boolean {
    return !this.retired && generation === this.generation && this.deps.isCurrent();
  }

  private requireCurrent(generation: number): void {
    if (!this.current(generation)) throw new Error('朗读配置操作已过期，请重新打开配置');
  }

  private publish(generation: number): void {
    if (this.current(generation)) this.deps.publish(this.snapshot());
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : `${error}`;
  }
}
