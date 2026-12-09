import util from '@ohos.util';
import fileIo from '@ohos.file.fs';
import { readerHostFilesDirectory } from '../../../common/diagnostics/ReaderPublicFixtureScope';
import {
  isReaderSnapshotDurabilityError,
  quarantineCorruptSnapshotFile,
  replaceReaderAtomicSnapshot,
} from '../../../app/ReaderAtomicSnapshotFile';
import { matchesLibraryActivation, readLibraryActivationState } from '../../../common/ReaderRuntimeOwnerPort';
import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { isCurrentRuntimeRequestPort, currentRuntimeRequestPort } from '../../../app/ReaderRuntimePort';
import { registerLibraryActivationCacheReset } from '../../../app/ReaderLibraryActivationRegistry';
import { BookRequestNotDispatchedError } from '../../../app/BookRequestScheduler';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import type { ReadingGatewayRuntime } from '../../reading/application/ReadingGatewayRuntime';
import type {
  DictRuleDraft, ManagedDictRule, ManagedReplaceRule, ManagedRuleSubscription, ManagedTxtTocRule, ReplaceRuleDraft,
  RuleBundleExport, RuleSourceChange, RuleSourceChangeKind, RuleSourceSubscriptionPreview, RuleSubscriptionDraft,
  RuleSubscriptionType, TxtTocRuleDraft,
} from '../../../common/RulesManagementContracts';
import { RULES_MUTATION_METHODS } from '../presentation/SettingsNavigationItems';

export * from '../../../common/RulesManagementContracts';
export interface RuleSubscriptionStep { method: string; params: JsonObject; sourceIndex?: number; }
interface RuleDelta { method: string; params: JsonObject; }
interface RulesJourney {
  journeyId: string;
  kind: 0 | 1 | 2 | 3;
  steps: RuleSubscriptionStep[];
  cursor: number;
  confirmed: number;
  failed: number;
  metadataConfirmed: boolean;
}
interface OriginalRuleWrite {
  operationId: string;
  sequence: number;
  delta: RuleDelta;
  journey?: RulesJourney;
  persisted?: boolean;
  persistedCookieOnly?: boolean;
  libraryId?: string;
  writerInstanceId?: string;
}
interface PersistedRulesJourneySummary {
  kind: 0 | 1 | 2 | 3;
  total: number;
  cursor: number;
  confirmed: number;
  failed: number;
  metadataConfirmed: boolean;
}
interface PersistedRulesJourneyStepsFile {
  version: 1;
  journeyId: string;
  steps: RuleSubscriptionStep[];
  libraryId?: string;
  writerInstanceId?: string;
}
interface PersistedRuleJourney {
  version: 1;
  operationId: string;
  sequence: number;
  delta: RuleDelta;
  journeyId?: string;
  journey?: PersistedRulesJourneySummary;
  libraryId?: string;
  writerInstanceId?: string;
}
interface DeletedSourceCookies {
  operationId: string;
  sequence: number;
  method?: 'source.delete' | 'source.update';
  sourceIds: string[];
  libraryId?: string;
  writerInstanceId?: string;
}
interface RuleReceipt { applied: boolean; data: JsonObject; }
export interface RulesMutationSnapshot {
  generation: number;
  busy: boolean;
  confirmation: 'undispatched' | 'confirmed' | 'unknown';
  label: string;
  method: string;
  message: string;
  blocked: boolean;
  canRetryOriginal: boolean;
  operationId?: string;
  sequence?: number;
  writeStage: 'intent' | 'core' | 'cleanup';
  original?: RuleDelta;
  subscription?: { kind: 0 | 1 | 2 | 3; cursor: number; total: number; confirmedParts: number; failedParts: number; metadataConfirmed: boolean };
  historical?: { operationId: string; method: string; applied: boolean };
}

export class RulesMutationError extends Error {
  readonly writeUncertain: boolean;
  constructor(message: string, writeUncertain: boolean) { super(message); this.writeUncertain = writeUncertain; }
}

function record(value: unknown, label: string): JsonObject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`规则数据无效：${label}`);
  return value as JsonObject;
}
function list(value: unknown, label: string): JsonObject[] {
  if (!Array.isArray(value)) throw new Error(`规则列表无效：${label}`);
  return value.map((item: unknown): JsonObject => record(item, label));
}
function field<T extends string | number | boolean>(data: JsonObject, key: string, kind: string): T {
  const value = data[key];
  if (typeof value !== kind || (kind === 'number' && !Number.isSafeInteger(value))) throw new Error(`规则字段无效：${key}`);
  return value as T;
}
function fingerprint(value: unknown): boolean { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function rejectionMessage(data: JsonObject): string {
  if (data['status'] === 'unavailable') return `目录规则未应用：${String(data['reason'] ?? '')}`;
  return typeof (data['error'] as JsonObject | undefined)?.['message'] === 'string' ?
    (data['error'] as JsonObject)['message'] as string : '规则修改未执行';
}

type RuleQualifier = (method: string, params: JsonObject, data: JsonObject) => void;
type RuleFamily = 'source-management' | 'rss-management' | 'directory-rules';
interface RuleQuery { sequence: number; receipt?: RuleReceipt; head?: JsonObject; }

/** Core owns the committed sequence and exact receipt. Retain only the in-flight request in memory. */
export class RulesMutationOwner {
  private static readonly owners: WeakMap<ReadingGatewayRuntime, RulesMutationOwner> = new WeakMap();
  static forRuntime(runtime: ReadingGatewayRuntime): RulesMutationOwner {
    const existing = RulesMutationOwner.owners.get(runtime);
    if (existing !== undefined) return existing;
    const owner = new RulesMutationOwner(runtime);
    RulesMutationOwner.owners.set(runtime, owner);
    return owner;
  }
  private readonly runtime: ReadingGatewayRuntime;
  private pending: OriginalRuleWrite | undefined;
  private persistedRecoveryLoad?: Promise<void>;
  private persistedJourneyActive: boolean = false;
  private persistedJourneyStepsId: string | undefined = undefined;
  private state: RulesMutationSnapshot = { generation: 0, busy: false, confirmation: 'undispatched',
    label: '', method: '', message: '', blocked: false, canRetryOriginal: false, writeStage: 'intent' };
  private constructor(runtime: ReadingGatewayRuntime) {
    this.runtime = runtime;
    registerLibraryActivationCacheReset((): void => {
      this.pending = undefined;
      this.persistedRecoveryLoad = undefined;
      this.persistedJourneyActive = false;
      this.persistedJourneyStepsId = undefined;
      this.state = {
        generation: this.state.generation + 1,
        busy: false,
        confirmation: 'undispatched',
        label: '',
        method: '',
        message: '',
        blocked: false,
        canRetryOriginal: false,
        writeStage: 'intent',
      };
    });
  }
  snapshot(): RulesMutationSnapshot { return JSON.parse(JSON.stringify(this.state)) as RulesMutationSnapshot; }

  /** Only the original delete identity, pending subscription recovery proof, or multi-step
   * journey crosses a process restart. All rules share one Core sequence. */
  async hasPendingPersistedRecovery(): Promise<boolean> {
    if (this.persistedRecoveryLoad === undefined) {
      this.persistedRecoveryLoad = this.loadPersistedRecovery().catch((error: Error): void => {
        this.persistedRecoveryLoad = undefined;
        throw error;
      });
    }
    await this.persistedRecoveryLoad;
    return this.pending !== undefined;
  }

  async hasPendingCookieCleanup(): Promise<boolean> {
    await this.hasPendingPersistedRecovery();
    if (this.pending !== undefined && this.needsCleanup(this.pending.delta)) return true;
    const dir = this.cookieDirectory();
    if (dir === undefined) return false;
    return (await this.readDeletedSources(dir)) !== undefined;
  }

  private cookieDirectory(): string | undefined {
    const dir = this.runtime.getUIAbilityContext?.().filesDir;
    return dir === undefined ? undefined : readerHostFilesDirectory(dir);
  }

  private async loadPersistedRecovery(): Promise<void> {
    const dir = this.cookieDirectory();
    if (dir === undefined) return;
    const cookieEntry = await this.readDeletedSources(dir);
    const journeyEntry = await this.readPersistedJourney(dir);
    const chosen = cookieEntry !== undefined && journeyEntry !== undefined
      ? (cookieEntry.original.sequence <= journeyEntry.original.sequence ? cookieEntry : journeyEntry)
      : (cookieEntry ?? journeyEntry);
    if (chosen === undefined) return;
    if (chosen === journeyEntry) {
      this.persistedJourneyActive = true;
    }
    this.pending = chosen.original;
    this.state = chosen.state;
    if (chosen.original.journey !== undefined) {
      this.projectJourney(chosen.original.journey);
    }
  }

  private async readDeletedSources(dir: string): Promise<{ original: OriginalRuleWrite; state: RulesMutationSnapshot } | undefined> {
    let raw: string;
    try { raw = await fileIo.readText(dir + '/reader-source-cookie-cleanup-v1.json'); }
    catch (error) { if ((error as {code?: number}).code === 13900002) return undefined; throw error; }
    if (!raw) return undefined;
    const proof = JSON.parse(raw) as DeletedSourceCookies;
    const method = proof.method ?? 'source.delete';
    if (!proof || !Number.isSafeInteger(proof.sequence) || proof.sequence < 1 || typeof proof.operationId !== 'string' ||
      !proof.operationId.endsWith('/' + proof.sequence) || !Array.isArray(proof.sourceIds) || proof.sourceIds.length === 0 ||
      !proof.sourceIds.every((id: string): boolean => typeof id === 'string' && id.trim().length > 0) ||
      (method !== 'source.delete' && method !== 'source.update') ||
      (method === 'source.update' && proof.sourceIds.length !== 1))
      throw new Error('待清理登录会话的原凭据无效，已保留');
    if (this.runtime.readLibraryBackupIdentity !== undefined &&
      (proof.libraryId !== undefined || proof.writerInstanceId !== undefined)) {
      const activation = await readLibraryActivationState(this.runtime);
      if (matchesLibraryActivation(proof, activation) === 'mismatch') {
        await quarantineCorruptSnapshotFile(dir + '/reader-source-cookie-cleanup-v1.json', dir, '');
        return undefined;
      }
    }
    const original: OriginalRuleWrite = {
      operationId: proof.operationId,
      sequence: proof.sequence,
      persistedCookieOnly: true,
      libraryId: proof.libraryId,
      writerInstanceId: proof.writerInstanceId,
      delta: method === 'source.update'
        ? { method: 'source.update', params: { sourceId: proof.sourceIds[0], enabled: false } }
        : { method: 'source.delete', params: { sourceIds: proof.sourceIds } },
    };
    return {
      original,
      state: { generation: this.state.generation + 1, busy: false, confirmation: 'unknown',
        label: method === 'source.update' ? '禁用书源' : '删除书源',
        method: original.delta.method, operationId: original.operationId, sequence: original.sequence, original: original.delta,
        blocked: true, canRetryOriginal: false, writeStage: 'cleanup', message: '正在核对原书源登录会话' },
    };
  }

  private async readPersistedJourney(dir: string): Promise<{ original: OriginalRuleWrite; state: RulesMutationSnapshot } | undefined> {
    let raw: string;
    try { raw = await fileIo.readText(dir + '/reader-rules-journey-v1.json'); }
    catch (error) { if ((error as {code?: number}).code === 13900002) return undefined; throw error; }
    if (!raw) return undefined;
    const saved = JSON.parse(raw) as PersistedRuleJourney;
    const journey = saved?.journey;
    const delta = saved?.delta;
    if (!saved || saved.version !== 1 || !Number.isSafeInteger(saved.sequence) || saved.sequence < 1 ||
      typeof saved.operationId !== 'string' || !saved.operationId.endsWith('/' + saved.sequence) ||
      !delta || typeof delta.method !== 'string' || typeof delta.params !== 'object' || delta.params === null ||
      !RULES_MUTATION_METHODS.includes(delta.method)) {
      throw new Error('待恢复的订阅操作记录无效，已保留');
    }
    if (this.runtime.readLibraryBackupIdentity !== undefined) {
      const activation = await readLibraryActivationState(this.runtime);
      if (matchesLibraryActivation(saved, activation) === 'mismatch') {
        await quarantineCorruptSnapshotFile(dir + '/reader-rules-journey-v1.json', dir, '');
        await quarantineCorruptSnapshotFile(dir + '/reader-rules-journey-steps-v1.json', dir, '');
        this.persistedJourneyActive = false;
        this.persistedJourneyStepsId = undefined;
        return undefined;
      }
    }
    if (journey === undefined) {
      return {
        original: {
          operationId: saved.operationId, sequence: saved.sequence, delta, persisted: true,
          libraryId: saved.libraryId, writerInstanceId: saved.writerInstanceId,
        },
        state: { generation: this.state.generation + 1, busy: false, confirmation: 'unknown',
          label: '订阅更新',
          method: delta.method, operationId: saved.operationId, sequence: saved.sequence, original: delta,
          blocked: true, canRetryOriginal: false, writeStage: 'core', message: '正在核对原订阅更新结果' },
      };
    }
    if ((journey.kind !== 0 && journey.kind !== 1 && journey.kind !== 2 && journey.kind !== 3) ||
      typeof saved.journeyId !== 'string' || saved.journeyId.length === 0 ||
      !Number.isSafeInteger(journey.total) || journey.total <= 0 ||
      !Number.isSafeInteger(journey.cursor) || journey.cursor < 0 || journey.cursor >= journey.total ||
      !Number.isSafeInteger(journey.confirmed) || journey.confirmed < 0 ||
      !Number.isSafeInteger(journey.failed) || journey.failed < 0 || typeof journey.metadataConfirmed !== 'boolean') {
      throw new Error('待恢复的订阅操作记录无效，已保留');
    }
    let rawSteps: string;
    try { rawSteps = await fileIo.readText(dir + '/reader-rules-journey-steps-v1.json'); }
    catch (error) {
      if ((error as { code?: number }).code === 13900002) throw new Error('待恢复的订阅步骤记录缺失，已保留');
      throw error;
    }
    if (!rawSteps) throw new Error('待恢复的订阅步骤记录无效，已保留');
    const savedSteps = JSON.parse(rawSteps) as PersistedRulesJourneyStepsFile;
    if (this.runtime.readLibraryBackupIdentity !== undefined) {
      const activation = await readLibraryActivationState(this.runtime);
      if (matchesLibraryActivation(savedSteps, activation) === 'mismatch') {
        await quarantineCorruptSnapshotFile(dir + '/reader-rules-journey-v1.json', dir, '');
        await quarantineCorruptSnapshotFile(dir + '/reader-rules-journey-steps-v1.json', dir, '');
        this.persistedJourneyActive = false;
        this.persistedJourneyStepsId = undefined;
        return undefined;
      }
    }
    if (!savedSteps || savedSteps.version !== 1 || savedSteps.journeyId !== saved.journeyId ||
      !Array.isArray(savedSteps.steps) || savedSteps.steps.length !== journey.total) {
      throw new Error('待恢复的订阅步骤记录无效，已保留');
    }
    this.persistedJourneyStepsId = savedSteps.journeyId;
    const restoredJourney: RulesJourney = {
      journeyId: saved.journeyId,
      kind: journey.kind,
      steps: savedSteps.steps,
      cursor: journey.cursor,
      confirmed: journey.confirmed,
      failed: journey.failed,
      metadataConfirmed: journey.metadataConfirmed,
    };
    return {
      original: {
        operationId: saved.operationId, sequence: saved.sequence, delta, journey: restoredJourney, persisted: true,
        libraryId: saved.libraryId, writerInstanceId: saved.writerInstanceId,
      },
      state: { generation: this.state.generation + 1, busy: false, confirmation: 'unknown',
        label: restoredJourney.kind === 3 ? '书源文档导入' : '订阅更新',
        method: delta.method, operationId: saved.operationId, sequence: saved.sequence, original: delta,
        blocked: true, canRetryOriginal: true, writeStage: 'core', message: '可继续未完成的订阅更新' },
    };
  }

  private async writePersistedJourney(original?: OriginalRuleWrite): Promise<void> {
    const dir = this.cookieDirectory();
    if (dir === undefined) return;
    if (original === undefined) {
      if (!this.persistedJourneyActive && this.persistedJourneyStepsId === undefined) return;
      if (this.persistedJourneyActive) {
        try {
          await replaceReaderAtomicSnapshot(dir + '/reader-rules-journey-v1.json', dir, '');
          this.persistedJourneyActive = false;
        } catch (error) {
          if (isReaderSnapshotDurabilityError(error)) this.persistedJourneyActive = true;
          throw error;
        }
      }
      if (this.persistedJourneyStepsId !== undefined) {
        const previousStepsId = this.persistedJourneyStepsId;
        try {
          await replaceReaderAtomicSnapshot(dir + '/reader-rules-journey-steps-v1.json', dir, '');
          this.persistedJourneyStepsId = undefined;
        } catch (error) {
          if (isReaderSnapshotDurabilityError(error)) this.persistedJourneyStepsId = previousStepsId;
          throw error;
        }
      }
      return;
    }
    const activation = await readLibraryActivationState(this.runtime);
    const activationFields = activation.status === 'ok' && activation.identity !== undefined
      ? { libraryId: activation.identity.libraryId, writerInstanceId: activation.identity.writerInstanceId }
      : original.libraryId !== undefined && original.writerInstanceId !== undefined
        ? { libraryId: original.libraryId, writerInstanceId: original.writerInstanceId }
        : {};
    if (original.journey !== undefined && this.persistedJourneyStepsId !== original.journey.journeyId) {
      const stepsPayload: PersistedRulesJourneyStepsFile = {
        version: 1,
        journeyId: original.journey.journeyId,
        steps: original.journey.steps,
        ...activationFields,
      };
      try {
        await replaceReaderAtomicSnapshot(dir + '/reader-rules-journey-steps-v1.json', dir, JSON.stringify(stepsPayload));
        this.persistedJourneyStepsId = original.journey.journeyId;
      } catch (error) {
        if (isReaderSnapshotDurabilityError(error)) {
          this.persistedJourneyStepsId = original.journey.journeyId;
        }
        throw error;
      }
    }
    const journeySummary: PersistedRulesJourneySummary | undefined = original.journey === undefined ? undefined : {
      kind: original.journey.kind,
      total: original.journey.steps.length,
      cursor: original.journey.cursor,
      confirmed: original.journey.confirmed,
      failed: original.journey.failed,
      metadataConfirmed: original.journey.metadataConfirmed,
    };
    const payload: PersistedRuleJourney = {
      version: 1,
      operationId: original.operationId,
      sequence: original.sequence,
      delta: original.delta,
      ...(original.journey !== undefined ? { journeyId: original.journey.journeyId, journey: journeySummary } : {}),
      ...activationFields,
    };
    try {
      await replaceReaderAtomicSnapshot(dir + '/reader-rules-journey-v1.json', dir, JSON.stringify(payload));
      this.persistedJourneyActive = true;
      original.persisted = true;
    } catch (error) {
      if (isReaderSnapshotDurabilityError(error)) {
        this.persistedJourneyActive = true;
      }
      throw error;
    }
  }

  private async writeDeletedSources(original: OriginalRuleWrite, clear: boolean): Promise<void> {
    if (!this.needsCleanup(original.delta)) return;
    const dir = this.cookieDirectory();
    if (dir === undefined) throw new Error('书源登录会话清理存储不可用');
    const sourceIds = original.delta.method === 'source.delete'
      ? original.delta.params['sourceIds'] as string[]
      : [original.delta.params['sourceId'] as string];
    const activation = clear ? undefined : await readLibraryActivationState(this.runtime);
    const proof: DeletedSourceCookies = {
      operationId: original.operationId,
      sequence: original.sequence,
      method: original.delta.method as 'source.delete' | 'source.update',
      sourceIds,
      ...(activation?.status === 'ok' && activation.identity !== undefined
        ? { libraryId: activation.identity.libraryId, writerInstanceId: activation.identity.writerInstanceId }
        : original.libraryId !== undefined && original.writerInstanceId !== undefined
          ? { libraryId: original.libraryId, writerInstanceId: original.writerInstanceId }
          : {}),
    };
    await replaceReaderAtomicSnapshot(dir + '/reader-source-cookie-cleanup-v1.json', dir, clear ? '' : JSON.stringify(proof));
  }

  async run<T>(label: string, admitted: () => boolean,
    work: (request: (method: string, params: JsonObject) => Promise<ReaderCoreResultEvent>, confirmed: () => void) => Promise<T>,
    evidence?: ReaderWriteEvidence, cleanup?: () => Promise<boolean>, onDispatch?: () => void,
    persistRecovery: boolean = false): Promise<T> {
    await this.hasPendingPersistedRecovery();
    const current = this.begin(label, admitted);
    let received = false;
    try {
      const value = await work(async (method: string, params: JsonObject): Promise<ReaderCoreResultEvent> => {
        if (this.pending !== undefined) throw new Error('一项规则操作只能提交一次');
        const original = await this.prepare(method, params, current);
        await this.writeDeletedSources(original, false);
        if (persistRecovery) await this.writePersistedJourney(original);
        const event = await this.apply(original, current, evidence, onDispatch);
        const receipt = this.receipt(event.data, original);
        if (!receipt.applied) {
          await this.writeDeletedSources(original, true);
          if (persistRecovery) {
            try { await this.writePersistedJourney(undefined); }
            catch (_) { /* Rejection confirmation remains authoritative in memory. */ }
          }
          this.finish('undispatched', rejectionMessage(receipt.data));
          evidence?.rejectedBeforeExecution();
          throw new RulesMutationError(this.state.message, false);
        }
        received = true;
        return { type: event.type, protocolVersion: event.protocolVersion, requestId: event.requestId,
          deliveryId: event.deliveryId, data: receipt.data };
      }, (): void => {
        if (!received || this.state.confirmation === 'confirmed') throw new Error('规则回执尚未核实');
        this.state.confirmation = 'confirmed';
        evidence?.confirmed();
      });
      if (!received || this.state.confirmation !== 'confirmed') throw new Error('规则回执尚未核实');
      if (cleanup !== undefined && !await this.cleanup(cleanup)) return value;
      if (this.pending !== undefined) {
        await this.writeDeletedSources(this.pending, true);
        if (persistRecovery) await this.writePersistedJourney(undefined);
      }
      this.finish('confirmed');
      return value;
    } catch (error) {
      const undispatched = this.state.confirmation === 'undispatched' ||
        (error instanceof BookRequestNotDispatchedError && !this.state.blocked);
      if (this.pending !== undefined && this.needsCleanup(this.pending.delta) && undispatched) {
        try {
          await this.writeDeletedSources(this.pending, true);
        } catch (_) {
          this.state.confirmation = 'unknown';
          this.state.blocked = true;
          this.state.canRetryOriginal = true;
        }
      }
      if (persistRecovery && undispatched) {
        try { await this.writePersistedJourney(undefined); }
        catch (_) { this.persistedRecoveryLoad = undefined; }
      }
      throw this.fail(error);
    } finally { this.state.busy = false; }
  }

  async runSubscription(kind: 0 | 1 | 2 | 3, steps: RuleSubscriptionStep[], failures: { index: number; message: string }[],
    admitted: () => boolean, qualify: RuleQualifier, evidence?: ReaderWriteEvidence,
    rejected?: (step: RuleSubscriptionStep, data: JsonObject) => void, identify?: (id: string) => void,
    prepare?: () => Promise<void>): Promise<RulesMutationSnapshot> {
    await this.hasPendingPersistedRecovery();
    const current = this.begin(kind === 3 ? '书源文档导入' : '订阅更新', admitted);
    try {
      if (kind === 1) throw new Error('当前版本暂未开放 RSS 订阅');
      const expected = kind === 0 || kind === 3 ? 'source.import' : 'rule-bundle.import';
      const importSteps = kind === 3 ? steps : steps.slice(0, -1);
      if (importSteps.length === 0 || importSteps.length > 5000 || importSteps.some((step: RuleSubscriptionStep): boolean => step.method !== expected) ||
        (kind !== 3 && (steps[steps.length - 1].method !== 'rule-sub.put' ||
          this.runtime.supportsCoreCapability?.('rules.mutation.subscription.v1') !== true))) throw new Error('订阅更新方案无效');
      await prepare?.();
      const journey: RulesJourney = { journeyId: util.generateRandomUUID(), kind, steps: JSON.parse(JSON.stringify(steps)) as RuleSubscriptionStep[],
        cursor: 0, confirmed: 0, failed: failures.length, metadataConfirmed: false };
      const first = journey.steps[0];
      const initial = await this.prepare(first.method, first.params, current, journey);
      await this.writePersistedJourney(initial);
      await this.advanceJourney(current, qualify, true, evidence, rejected);
    } catch (error) {
      if (this.pending?.journey !== undefined &&
        (this.state.confirmation === 'undispatched' || (error instanceof BookRequestNotDispatchedError && !this.state.blocked))) {
        try { await this.writePersistedJourney(undefined); }
        catch (_) { this.persistedRecoveryLoad = undefined; }
      }
      throw this.fail(error);
    } finally {
      this.state.busy = false;
      if (this.state.operationId !== undefined) identify?.(this.state.operationId);
    }
    return this.snapshot();
  }

  async recoverOriginal(admitted: () => boolean, qualify: RuleQualifier, retryOriginal: boolean = false,
    family?: RuleFamily, cleanup?: (method: string, params: JsonObject) => Promise<boolean>,
    expectedOperationId?: string, originalAdmission?: (method: string, params: JsonObject) => boolean,
    inspectOnly: boolean = false): Promise<RulesMutationSnapshot> {
    await this.hasPendingPersistedRecovery();
    const current = this.admission(admitted);
    if (this.state.busy || !current()) throw new RulesMutationError('规则核对当前不可用', this.state.blocked);
    const original = this.pending;
    if (original === undefined) {
      if (this.runtime.supportsCoreCapability?.('rules.mutation.exact.v1') === true) await this.inspectHead(current, expectedOperationId);
      return this.snapshot();
    }
    const delta = original.delta;
    if ((expectedOperationId !== undefined && expectedOperationId !== original.operationId) ||
      originalAdmission?.(delta.method, delta.params) === false) throw new RulesMutationError('当前操作与待核对请求不符', true);
    const owns = family === this.family(original);
    const mayRetry = owns && !inspectOnly && retryOriginal;
    this.state.busy = true;
    this.state.generation += 1;
    try {
      if (original.journey !== undefined && owns && !inspectOnly) {
        await this.advanceJourney(current, qualify, mayRetry);
      } else {
        const query = await this.query(current, original);
        let receipt = query.receipt;
        this.state.canRetryOriginal = owns && (receipt !== undefined || query.sequence === original.sequence - 1);
        if (receipt === undefined && !this.state.canRetryOriginal && owns && !inspectOnly) {
          if (!original.persistedCookieOnly) {
            await this.writeDeletedSources(original, true);
            await this.writePersistedJourney(undefined);
            this.finish('undispatched', '后续规则已写入，原待核对操作未执行并已释放');
          } else if (mayRetry && cleanup !== undefined &&
            await this.cleanup((): Promise<boolean> => cleanup(delta.method, delta.params))) {
            await this.writeDeletedSources(original, true);
            this.finish('confirmed', '');
          } else {
            this.state.writeStage = 'cleanup';
            this.state.blocked = true;
            this.state.canRetryOriginal = true;
            this.state.message = '后续规则已写入，原书源登录会话清理尚未确认，请继续清理';
          }
          return this.snapshot();
        }
        if (receipt === undefined && this.state.canRetryOriginal && mayRetry) {
          receipt = this.receipt((await this.apply(original, current)).data, original);
        }
        if (receipt === undefined) {
          this.state.message = this.state.canRetryOriginal ? '上次规则写入尚未确认，可继续原操作' : '上次规则写入暂无可核对结果';
          this.state.busy = false;
          return this.snapshot();
        }
        if (receipt.applied && owns) qualify(delta.method, delta.params, receipt.data);
        this.state.confirmation = receipt.applied ? 'confirmed' : 'undispatched';
        if (!owns) {
          this.state.message = '请返回原页面处理规则结果';
          this.state.busy = false;
          return this.snapshot();
        }
        if (receipt.applied && cleanup !== undefined && this.needsCleanup(delta) &&
          ((!mayRetry && inspectOnly) || !await this.cleanup((): Promise<boolean> => cleanup(delta.method, delta.params)))) {
          this.state.writeStage = 'cleanup';
          this.state.blocked = true;
          this.state.canRetryOriginal = true;
          this.state.message = '书源修改已确认，请继续清理登录会话';
          this.state.busy = false;
          return this.snapshot();
        }
        if (!inspectOnly) {
          if (this.needsCleanup(delta) && receipt.applied && cleanup === undefined) {
            this.state.writeStage = 'cleanup';
            this.state.blocked = true;
            this.state.canRetryOriginal = true;
            this.state.message = '书源修改已确认，请继续清理登录会话';
            return this.snapshot();
          }
          await this.writeDeletedSources(original, true);
          if (!original.persistedCookieOnly) await this.writePersistedJourney(undefined);
          this.finish(this.state.confirmation, receipt.applied ? '' : rejectionMessage(receipt.data));
        }
      }
    } catch (error) {
      if (this.pending !== undefined && this.needsCleanup(this.pending.delta) &&
        (this.state.confirmation === 'undispatched' || (error instanceof BookRequestNotDispatchedError && !this.state.blocked))) {
        try {
          await this.writeDeletedSources(this.pending, true);
        } catch (_) {
          this.state.confirmation = 'unknown';
          this.state.blocked = true;
          this.state.canRetryOriginal = true;
        }
      }
      throw this.fail(error);
    } finally { this.state.busy = false; }
    return this.snapshot();
  }

  private async advanceJourney(current: () => boolean, qualify: RuleQualifier, retry: boolean, evidence?: ReaderWriteEvidence,
    rejected?: (step: RuleSubscriptionStep, data: JsonObject) => void): Promise<void> {
    const journey = this.pending?.journey;
    if (journey === undefined) throw new Error('订阅请求已失效');
    while (this.pending !== undefined) {
      const original = this.pending;
      const delta = original.delta;
      const query = await this.query(current, original);
      let receipt = query.receipt;
      if (receipt === undefined) {
        this.state.canRetryOriginal = query.sequence === original.sequence - 1;
        if (!this.state.canRetryOriginal) {
          await this.writePersistedJourney(undefined);
          this.finish(journey.confirmed > 0 ? 'confirmed' : 'undispatched', '后续规则已写入，原订阅剩余步骤已释放');
          return;
        }
        if (!retry) { this.state.message = '可继续未完成的订阅更新'; return; }
        if (original.journey !== undefined && original.persisted !== true) {
          await this.writePersistedJourney(original);
        }
        receipt = this.receipt((await this.apply(original, current, evidence)).data, original);
      }
      if (receipt.applied) {
        qualify(delta.method, delta.params, receipt.data);
        if (evidence !== undefined && evidence.dispatchedCount > evidence.confirmedCount) evidence.confirmed();
        journey.confirmed += 1;
        if (delta.method === 'rule-sub.put') journey.metadataConfirmed = true;
      } else {
        evidence?.rejectedBeforeExecution();
        journey.failed += 1;
        rejected?.(journey.steps[journey.cursor], receipt.data);
      }
      this.projectJourney(journey);
      const next = journey.steps[journey.cursor + 1];
      if (next === undefined || (!receipt.applied && journey.kind !== 0 && journey.kind !== 3) ||
        (next.method === 'rule-sub.put' && journey.confirmed === 0)) {
        await this.writePersistedJourney(undefined);
        this.finish(receipt.applied || (journey.kind === 3 && journey.confirmed > 0) ? 'confirmed' : 'undispatched',
          receipt.applied ? '' : rejectionMessage(receipt.data));
        return;
      }
      journey.cursor += 1;
      const updated = this.assign(next.method, next.params, original.sequence + 1, journey);
      try {
        await this.writePersistedJourney(updated);
      } catch (error) {
        this.state.blocked = true;
        this.state.confirmation = 'unknown';
        this.state.canRetryOriginal = true;
        throw error;
      }
      this.state.blocked = true;
      this.state.confirmation = 'unknown';
      if (!retry || !current()) { this.state.canRetryOriginal = true; return; }
    }
  }

  private begin(label: string, admitted: () => boolean): () => boolean {
    const current = this.admission(admitted);
    if (!current() || this.state.busy || this.state.blocked) throw new RulesMutationError('请先核对当前规则操作', this.state.blocked);
    this.state = { generation: this.state.generation + 1, busy: true, confirmation: 'undispatched',
      label, method: '', message: '', blocked: false, canRetryOriginal: false, writeStage: 'intent' };
    return current;
  }
  private admission(admitted: () => boolean): () => boolean {
    return (): boolean => {
      try { return isCurrentRuntimeRequestPort(this.runtime) && admitted(); }
      catch (_) { return false; }
    };
  }
  private async prepare(method: string, params: JsonObject, current: () => boolean, journey?: RulesJourney): Promise<OriginalRuleWrite> {
    if (!RULES_MUTATION_METHODS.includes(method) || this.runtime.supportsCoreCapability?.('rules.mutation.exact.v1') !== true)
      throw new Error('当前版本不支持此规则操作');
    const query = await this.query(current);
    if (!current()) throw new Error('规则操作已关闭');
    return this.assign(method, params, query.sequence + 1, journey);
  }
  private assign(method: string, params: JsonObject, sequence: number, journey?: RulesJourney): OriginalRuleWrite {
    if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('规则流水已耗尽');
    const operationId = `${util.generateRandomUUID()}/${sequence}`;
    const delta: RuleDelta = { method, params: JSON.parse(JSON.stringify(params)) as JsonObject };
    const original: OriginalRuleWrite = { operationId, sequence, delta, journey };
    this.pending = original;
    this.state.operationId = operationId;
    this.state.sequence = sequence;
    this.state.method = method;
    this.state.original = delta;
    this.state.canRetryOriginal = false;
    if (journey !== undefined) this.projectJourney(journey);
    return original;
  }
  private projectJourney(journey: RulesJourney): void {
    this.state.subscription = { kind: journey.kind, cursor: journey.cursor, total: journey.steps.length,
      confirmedParts: journey.confirmed, failedParts: journey.failed, metadataConfirmed: journey.metadataConfirmed };
  }
  private envelope(original: OriginalRuleWrite): JsonObject {
    return { operationId: original.operationId, sequence: original.sequence,
      mutation: { method: original.delta.method, params: original.delta.params } };
  }
  private async query(current: () => boolean, original?: OriginalRuleWrite): Promise<RuleQuery> {
    const params: JsonObject = original === undefined ? {} : { operationId: original.operationId, expected: this.envelope(original) };
    const result = await this.runtime.request('rules.mutation.query', params, { canDispatch: current });
    const head = result.data['head'] === null ? undefined : record(result.data['head'], 'head');
    const sequence = head === undefined ? 0 : field<number>(head, 'sequence', 'number');
    if (head !== undefined && (sequence < 1 || typeof head['operationId'] !== 'string' || !fingerprint(head['payloadFingerprint'])))
      throw new Error('规则流水无效');
    if (original === undefined || result.data['receipt'] === null) return { sequence, head };
    const raw = record(result.data['receipt'], 'receipt');
    const binding = record(raw['binding'], 'binding');
    if (head?.['operationId'] !== binding['operationId'] || sequence !== binding['sequence'] ||
      head?.['payloadFingerprint'] !== binding['payloadFingerprint']) throw new Error('规则回执与当前流水不符');
    return { sequence, receipt: this.receipt(raw, original) };
  }
  private async inspectHead(current: () => boolean, expectedId?: string): Promise<void> {
    const query = await this.query(current);
    const head = query.head;
    if (head === undefined || !current()) return;
    const operationId = field<string>(head, 'operationId', 'string');
    if (expectedId !== undefined && operationId !== expectedId) return;
    const result = await this.runtime.request('rules.mutation.query', { operationId }, { canDispatch: current });
    if (result.data['receipt'] === null || !current() || this.pending !== undefined || this.state.busy) return;
    const raw = record(result.data['receipt'], 'historical receipt');
    const binding = record(raw['binding'], 'historical binding');
    const method = field<string>(raw, 'method', 'string');
    const outcome = raw['outcome'];
    if (binding['operationId'] !== operationId || binding['sequence'] !== query.sequence ||
      binding['payloadFingerprint'] !== head['payloadFingerprint'] || !fingerprint(raw['ackFingerprint']) ||
      !RULES_MUTATION_METHODS.includes(method) || (outcome !== 'applied' && outcome !== 'rejected'))
      throw new Error('历史规则回执与查询流水不符');
    this.state.historical = { operationId, method, applied: outcome === 'applied' };
  }
  private receipt(raw: JsonObject, original: OriginalRuleWrite): RuleReceipt {
    const binding = record(raw['binding'], 'binding');
    const outcome = raw['outcome'];
    if (binding['operationId'] !== original.operationId || binding['sequence'] !== original.sequence ||
      raw['method'] !== original.delta.method || !fingerprint(binding['payloadFingerprint']) || !fingerprint(raw['ackFingerprint']) ||
      (outcome !== 'applied' && outcome !== 'rejected')) throw new Error('规则回执与原请求不符');
    return { applied: outcome === 'applied', data: record(raw['data'], 'data') };
  }
  private async apply(original: OriginalRuleWrite, current: () => boolean, evidence?: ReaderWriteEvidence,
    onDispatch?: () => void): Promise<ReaderCoreResultEvent> {
    this.state.writeStage = 'core';
    return this.runtime.request('rules.mutation.apply', this.envelope(original), { canDispatch: current, onDispatch: (): void => {
      this.state.confirmation = 'unknown';
      this.state.blocked = true;
      evidence?.dispatched();
      try { onDispatch?.(); } catch (_) { /* Observers do not control the Core command. */ }
    } });
  }
  private family(original: OriginalRuleWrite): RuleFamily | undefined {
    const method = original.delta.method;
    if (original.journey?.kind === 3 || ['source.update', 'source.delete', 'source.group.mutate', 'source.import.grouped'].includes(method))
      return 'source-management';
    if (method === 'reading.directory.rules.apply.v2') return 'directory-rules';
    if (original.journey === undefined && (method.startsWith('rss.') || method.startsWith('rss-source.'))) return 'rss-management';
    return undefined;
  }
  private needsCleanup(delta: RuleDelta): boolean {
    return delta.method === 'source.delete' || (delta.method === 'source.update' && delta.params['enabled'] === false);
  }
  private async cleanup(cleanup: () => Promise<boolean>): Promise<boolean> {
    this.state.writeStage = 'cleanup';
    this.state.blocked = true;
    try { if (await cleanup()) return true; } catch (_) { /* Exact Core ACK remains confirmed. */ }
    this.state.canRetryOriginal = true;
    this.state.message = '书源修改已确认，请继续清理登录会话';
    return false;
  }
  private finish(confirmation: RulesMutationSnapshot['confirmation'], message: string = ''): void {
    this.pending = undefined;
    this.persistedRecoveryLoad = undefined;
    this.state.confirmation = confirmation;
    this.state.message = message;
    this.state.blocked = false;
    this.state.canRetryOriginal = false;
  }
  private fail(error: unknown): RulesMutationError {
    if (this.state.confirmation === 'undispatched' || error instanceof BookRequestNotDispatchedError && !this.state.blocked) {
      if (this.pending !== undefined && this.needsCleanup(this.pending.delta)) this.persistedRecoveryLoad = undefined;
      this.pending = undefined;
    }
    this.state.message = errorMessage(error);
    return new RulesMutationError(this.state.message, this.state.confirmation === 'unknown');
  }
}

export class RulesManagementGateway {
  private readonly runtime: ReadingGatewayRuntime;
  private evidence: ReaderWriteEvidence | undefined;
  private admitted: (() => boolean) | undefined;
  constructor(runtime: ReadingGatewayRuntime = currentRuntimeRequestPort() as ReadingGatewayRuntime) { this.runtime = runtime; }
  observeWrites(evidence: ReaderWriteEvidence | undefined, admitted?: () => boolean): void {
    this.evidence = evidence;
    this.admitted = admitted;
  }
  mutationSnapshot(): RulesMutationSnapshot { return RulesMutationOwner.forRuntime(this.runtime).snapshot(); }
  hasPendingPersistedRecovery(): Promise<boolean> { return RulesMutationOwner.forRuntime(this.runtime).hasPendingPersistedRecovery(); }
  recoverMutation(current: () => boolean, retry: boolean = false, id?: string): Promise<RulesMutationSnapshot> {
    return RulesMutationOwner.forRuntime(this.runtime).recoverOriginal(current,
      (method: string, params: JsonObject, data: JsonObject): void => this.qualify(method, params, data), retry, undefined, undefined, id);
  }

  private async rows(method: string, key: string = 'rules', admitted?: () => boolean): Promise<JsonObject[]> {
    const event = await this.runtime.request(method, {}, { canDispatch: admitted, canContinue: admitted });
    return list(event.data[key], method);
  }
  async listReplaceRules(current?: () => boolean): Promise<ManagedReplaceRule[]> {
    return (await this.rows('replace-rule.list', 'rules', current)).map((row: JsonObject): ManagedReplaceRule => ({
      id: field<number>(row, 'id', 'number'), name: field<string>(row, 'name', 'string'), group: optionalText(row, 'group'),
      pattern: field<string>(row, 'pattern', 'string'), replacement: field<string>(row, 'replacement', 'string'),
      scope: optionalText(row, 'scope'), excludeScope: optionalText(row, 'excludeScope'), scopeTitle: row['scopeTitle'] === true,
      scopeSource: row['scopeSource'] === true, scopeContent: row['scopeContent'] !== false,
      timeoutMillisecond: typeof row['timeoutMillisecond'] === 'number' ? field<number>(row, 'timeoutMillisecond', 'number') : 3000,
      isEnabled: field<boolean>(row, 'isEnabled', 'boolean'), isRegex: field<boolean>(row, 'isRegex', 'boolean'), order: field<number>(row, 'order', 'number'),
    }));
  }
  async saveReplaceRule(draft: ReplaceRuleDraft): Promise<void> {
    const scope: string[] = [];
    if (draft.scopeTitle) scope.push('title');
    if (draft.scopeSource) scope.push('source');
    if (draft.scopeContent !== false || scope.length === 0) scope.push('chapter');
    const validation = await this.runtime.request('replace.validate', { pattern: draft.pattern, isRegex: draft.isRegex, scope },
      { canDispatch: this.admitted, canContinue: this.admitted });
    if (validation.data['valid'] !== true) throw new Error('替换规则格式有误');
    const params: JsonObject = { name: draft.name.trim(), pattern: draft.pattern, replacement: draft.replacement,
      scopeTitle: draft.scopeTitle ?? false, scopeSource: draft.scopeSource ?? false, scopeContent: draft.scopeContent ?? true,
      isEnabled: draft.isEnabled, isRegex: draft.isRegex, timeoutMillisecond: draft.timeoutMillisecond ?? 3000, order: draft.order };
    if (draft.id !== undefined) params['id'] = draft.id;
    if (draft.group !== undefined) params['group'] = draft.group;
    if (draft.scope !== undefined) params['scope'] = draft.scope;
    if (draft.excludeScope !== undefined) params['excludeScope'] = draft.excludeScope;
    await this.mutate('replace.persist', { operation: draft.id === undefined ? 'create' : 'update', params });
  }
  async deleteReplaceRule(id: number): Promise<void> {
    await this.mutate('replace.persist', { operation: 'delete', params: { id } });
  }
  async listTxtTocRules(current?: () => boolean): Promise<ManagedTxtTocRule[]> {
    return (await this.rows('txt-toc-rule.list', 'rules', current)).map((row: JsonObject): ManagedTxtTocRule => ({
      id: field<number>(row, 'id', 'number'), name: field<string>(row, 'name', 'string'), rule: field<string>(row, 'rule', 'string'),
      example: optionalText(row, 'example') ?? '', enable: field<boolean>(row, 'enable', 'boolean'),
      serialNumber: field<number>(row, 'serialNumber', 'number'),
    }));
  }
  async saveTxtTocRule(draft: TxtTocRuleDraft): Promise<void> {
    const params: JsonObject = { name: draft.name.trim(), rule: draft.rule, example: draft.example,
      serialNumber: draft.serialNumber, enable: draft.enable };
    if (draft.id !== undefined) params['id'] = draft.id;
    await this.mutate(draft.id === undefined ? 'txt-toc-rule.create' : 'txt-toc-rule.update', params);
  }
  async deleteTxtTocRule(id: number): Promise<void> { await this.mutate('txt-toc-rule.delete', { id }); }
  async listDictRules(current?: () => boolean): Promise<ManagedDictRule[]> {
    return (await this.rows('dict-rule.list', 'rules', current)).map((row: JsonObject): ManagedDictRule => ({
      name: field<string>(row, 'name', 'string'), urlRule: field<string>(row, 'urlRule', 'string'),
      showRule: field<string>(row, 'showRule', 'string'), enabled: field<boolean>(row, 'enabled', 'boolean'), sortNumber: field<number>(row, 'sortNumber', 'number'),
    }));
  }
  async saveDictRule(draft: DictRuleDraft): Promise<void> {
    const name = draft.name.trim();
    if (name.length === 0 || draft.urlRule.trim().length === 0) {
      throw new Error('请填写词典名称和查询地址规则');
    }
    await this.mutate('dict-rule.put', { name, urlRule: draft.urlRule, showRule: draft.showRule,
      enabled: draft.enabled, sortNumber: draft.sortNumber });
  }
  async deleteDictRule(name: string): Promise<void> { await this.mutate('dict-rule.delete', { name }); }
  async listRuleSubscriptions(current?: () => boolean): Promise<ManagedRuleSubscription[]> {
    return (await this.rows('rule-sub.list', 'subs', current)).map((row: JsonObject): ManagedRuleSubscription => this.subscription(row));
  }
  async saveRuleSubscription(draft: RuleSubscriptionDraft, admit?: (id: number) => Promise<void>): Promise<ManagedRuleSubscription> {
    const params = this.subscriptionParams(draft);
    const prepare = admit === undefined ? undefined : (): Promise<void> => admit(params['id'] as number);
    return this.subscription(record((await this.mutate('rule-sub.put', params, prepare))['sub'], 'subscription'));
  }
  async deleteRuleSubscription(id: number): Promise<void> { await this.mutate('rule-sub.delete', { id }); }

  async captureSourceSubscription(sub: ManagedRuleSubscription, current: () => boolean): Promise<JsonObject> {
    if (sub.type !== 0 && sub.type !== 2) throw new Error('当前版本不支持此订阅类型');
    if (this.runtime.supportsCoreCapability?.('rules.mutation.subscription.v1') !== true)
      throw new Error('当前版本不支持订阅差异更新');
    const state = await this.runtime.request('rules.mutation.query', {}, { canDispatch: current, canContinue: current });
    return { subscription: this.subscriptionParams(sub), rulesHead: state.data['head'] };
  }
  async previewSourceSubscription(id: number, text: string, expected: JsonObject, current: () => boolean): Promise<RuleSourceSubscriptionPreview> {
    return this.previewSubscription(id, text, expected, current);
  }
  async previewReplaceRuleSubscription(id: number, text: string, expected: JsonObject,
    current: () => boolean): Promise<RuleSourceSubscriptionPreview> {
    return this.previewSubscription(id, text, expected, current, 'replaceRule');
  }
  private async previewSubscription(id: number, text: string, expected: JsonObject, current: () => boolean,
    targetKind?: 'bookSource' | 'replaceRule'): Promise<RuleSourceSubscriptionPreview> {
    const params: JsonObject = { subscriptionId: id, remoteJson: text, expected };
    if (targetKind !== undefined) params['targetKind'] = targetKind;
    const event = await this.runtime.request('rule-sub.update.preview.v1', params,
      { canDispatch: current, canContinue: current, shouldCancel: (): boolean => !current() });
    const data = event.data;
    const planId = field<string>(data, 'planId', 'string');
    const remoteDigest = field<string>(data, 'remoteDigest', 'string');
    const expiresAt = field<number>(data, 'expiresAt', 'number');
    if (data['subscriptionId'] !== id || !planId.startsWith(`${id}:`) || !fingerprint(remoteDigest) || expiresAt <= Date.now())
      throw new Error('订阅预览已失效');
    if (targetKind !== undefined && data['targetKind'] !== targetKind)
      throw new Error('订阅预览目标类型不符');
    const ids = new Set<string>();
    const changes = list(data['changes'], 'changes').map((row: JsonObject): RuleSourceChange => {
      const sourceId = field<string>(row, 'sourceId', 'string');
      const kind = field<string>(row, 'kind', 'string');
      if (sourceId.length === 0 || ids.has(sourceId) || !['added', 'update', 'conflict', 'removedRemote', 'unchanged', 'localOnly'].includes(kind))
        throw new Error('订阅差异无效');
      ids.add(sourceId);
      return { sourceId, name: field<string>(row, 'name', 'string'), kind: kind as RuleSourceChangeKind };
    });
    return {
      subscriptionId: id,
      planId,
      remoteDigest,
      expiresAt,
      ...(targetKind !== undefined ? { targetKind } : {}),
      changes,
    };
  }
  async applySourceSubscription(preview: RuleSourceSubscriptionPreview, sourceIds: string[], current: () => boolean): Promise<string[]> {
    return this.applySubscriptionPlan(preview, sourceIds, current);
  }
  async applyReplaceRuleSubscription(preview: RuleSourceSubscriptionPreview, sourceIds: string[], current: () => boolean): Promise<string[]> {
    return this.applySubscriptionPlan(preview, sourceIds, current, 'replaceRule');
  }
  private async applySubscriptionPlan(preview: RuleSourceSubscriptionPreview, sourceIds: string[], current: () => boolean,
    targetKind?: 'bookSource' | 'replaceRule', prepare?: () => Promise<void>): Promise<string[]> {
    if (Date.now() >= preview.expiresAt || new Set(sourceIds).size !== sourceIds.length || !sourceIds.every((id: string): boolean =>
      preview.changes.some((row: RuleSourceChange): boolean => id === row.sourceId && (row.kind === 'added' || row.kind === 'update'))))
      throw new Error('请重新核对订阅更新预览');
    if (preview.targetKind !== undefined && targetKind !== undefined && preview.targetKind !== targetKind)
      throw new Error('订阅应用目标类型不符');
    const params: JsonObject = { planId: preview.planId, sourceIds };
    if (targetKind !== undefined) params['targetKind'] = targetKind;
    const data = await this.mutate('rule-sub.update.apply.v1', params, prepare, current,
      (applied: JsonObject): void => {
        if (applied['subscriptionId'] !== preview.subscriptionId || applied['remoteDigest'] !== preview.remoteDigest)
          throw new Error('订阅结果与预览不符');
      });
    return data['appliedSourceIds'] as string[];
  }
  async exportBundle(current?: () => boolean): Promise<RuleBundleExport> {
    const event = await this.runtime.request('rule-bundle.export', {}, { canDispatch: current, canContinue: current });
    if (event.data['schemaVersion'] !== 1) throw new Error('规则包版本不受支持');
    return { json: field<string>(event.data, 'json', 'string'), summary: `${this.bundleCount(event.data)} 条规则` };
  }
  async importBundle(json: string, replaceExisting: boolean): Promise<string> {
    return `已导入 ${this.bundleCount(await this.mutate('rule-bundle.import', { json, replaceExisting }))} 条规则`;
  }
  async importReplaceRuleDocument(json: string): Promise<string> { return this.importBundle(this.replaceBundle(json), false); }
  async refreshSubscription(sub: ManagedRuleSubscription, document: string, sourcePlan: undefined,
    current: () => boolean, onReplaceCount?: (count: number) => void, prepare?: () => Promise<void>): Promise<string> {
    if (sub.type !== 2 || sourcePlan !== undefined) throw new Error('请使用书源订阅差异入口');
    const expected = await this.captureSourceSubscription(sub, current);
    const preview = await this.previewReplaceRuleSubscription(sub.id, document, expected, current);
    const selected = preview.changes
      .filter((row: RuleSourceChange): boolean => row.kind === 'added' || row.kind === 'update')
      .map((row: RuleSourceChange): string => row.sourceId);
    const applied = await this.applySubscriptionPlan(preview, selected, current, 'replaceRule', prepare);
    onReplaceCount?.(applied.length);
    return '已导入替换规则并更新订阅';
  }
  private replaceBundle(raw: string): string {
    const text = raw.trim();
    if (!text.startsWith('[') && !text.startsWith('{')) throw new Error('替换规则订阅必须包含 JSON 对象或数组');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (_error) {
      throw new Error('替换规则订阅包含无效 JSON');
    }
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('替换规则订阅必须包含 JSON 对象或数组');
    }
    const replaceRules: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    return JSON.stringify({
      schemaVersion: 1,
      replaceRules,
      dictRules: [],
      txtTocRules: [],
      ruleSubscriptions: [],
    });
  }
  private subscription(row: JsonObject): ManagedRuleSubscription {
    return { id: field<number>(row, 'id', 'number'), name: field<string>(row, 'name', 'string'),
      url: field<string>(row, 'url', 'string'), type: subscriptionType(field<number>(row, 'type', 'number')),
      autoUpdate: field<boolean>(row, 'autoUpdate', 'boolean'), customOrder: field<number>(row, 'customOrder', 'number'),
      update: field<number>(row, 'update', 'number') };
  }
  private subscriptionParams(draft: RuleSubscriptionDraft, timestamp?: number): JsonObject {
    const name = draft.name.trim();
    const url = draft.url.trim();
    if (name.length === 0 || !/^https?:\/\//i.test(url)) throw new Error('请填写订阅名称和 HTTP/HTTPS 地址');
    return { id: draft.id ?? Date.now(), name, url, type: subscriptionType(draft.type), autoUpdate: draft.autoUpdate,
      customOrder: draft.customOrder, update: timestamp ?? draft.update ?? 0 };
  }
  private bundleCount(data: JsonObject): number {
    const counts = record(data['counts'], 'counts');
    return ['replaceRules', 'dictRules', 'txtTocRules', 'ruleSubscriptions'].reduce((total: number, key: string): number => {
      const count = field<number>(counts, key, 'number');
      if (count < 0) throw new Error('规则包数量无效');
      return total + count;
    }, 0);
  }
  private async mutate(method: string, params: JsonObject, prepare?: () => Promise<void>, current?: () => boolean,
    extra?: (data: JsonObject) => void): Promise<JsonObject> {
    const admitted = current ?? this.admitted ?? ((): boolean => true);
    return RulesMutationOwner.forRuntime(this.runtime).run('规则写入', admitted, async (request, confirmed): Promise<JsonObject> => {
      await prepare?.();
      const data = (await request(method, params)).data;
      this.qualify(method, params, data);
      extra?.(data);
      confirmed();
      return data;
    }, this.evidence, undefined, undefined, method === 'rule-sub.update.apply.v1');
  }
  private qualify(method: string, params: JsonObject, data: JsonObject): void {
    if (method === 'rule-bundle.import') {
      if (data['schemaVersion'] !== 1 || data['replaceExisting'] !== params['replaceExisting']) throw new Error('规则包回执不符');
      this.bundleCount(data);
      return;
    }
    if (method === 'reader.chinese-conversion.put') {
      const config = record(data['config'], 'config');
      if (config['mode'] !== params['mode'] || config['configId'] !== 1) throw new Error('简繁转换回执不符');
      return;
    }
    if (method === 'rule-sub.update.apply.v1') {
      if (params['targetKind'] !== undefined && data['targetKind'] !== params['targetKind']) throw new Error('订阅回执目标类型不符');
      const requested = params['sourceIds'] as string[];
      const applied = data['appliedSourceIds'];
      const skipped = data['skippedSourceIds'];
      if (!(params['planId'] as string).startsWith(`${field<number>(data, 'subscriptionId', 'number')}:`) ||
        !fingerprint(data['remoteDigest']) || field<number>(data, 'updatedAt', 'number') <= 0 ||
        !Array.isArray(applied) || applied.length !== requested.length || new Set(applied).size !== applied.length ||
        !applied.every((id: unknown): boolean => typeof id === 'string' && requested.includes(id)) ||
        !Array.isArray(skipped) || new Set(skipped).size !== skipped.length ||
        !skipped.every((id: unknown): boolean => typeof id === 'string' && !applied.includes(id))) throw new Error('订阅回执不符');
      return;
    }
    let expected = params;
    let body = data;
    if (method === 'replace.persist') {
      if (data['operation'] !== params['operation']) throw new Error('替换规则回执不符');
      expected = record(params['params'], 'params');
      body = record(data['data'], 'data');
    }
    const deleting = method.endsWith('.delete') || params['operation'] === 'delete';
    const returned = deleting ? body : record(body[method === 'rule-sub.put' ? 'sub' : 'rule'], 'rule');
    if (deleting && typeof returned['deleted'] !== 'boolean') throw new Error('规则删除回执不符');
    for (const key of Object.keys(expected)) {
      if (returned[key] !== expected[key]) throw new Error(`规则回执字段不符：${key}`);
    }
    if (!deleting && method !== 'dict-rule.put' && !Number.isSafeInteger(returned['id'])) throw new Error('规则回执缺少标识');
  }
}
function optionalText(data: JsonObject, key: string): string | undefined {
  return data[key] === undefined || data[key] === null ? undefined : field<string>(data, key, 'string');
}
function subscriptionType(value: number): RuleSubscriptionType {
  if (value !== 0 && value !== 1 && value !== 2) throw new Error('规则订阅类型无效');
  return value;
}
