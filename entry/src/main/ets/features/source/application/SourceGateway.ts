import url from '@ohos.url';
import { isReaderCoreTransactionPendingError, type JsonObject } from '@reader/core-harmony';
import { errorMessageOf } from '../../../common/ErrorMessage';
import type { BookRequestOptions } from '../../../app/BookRequestScheduler';
import { ReaderRuntimeOwner } from '../../../app/ReaderRuntimeOwner';
import type { ReaderWriteEvidence } from '../../../app/ReaderWriteEvidence';
import { RulesMutationOwner, type RulesMutationSnapshot, type RuleSubscriptionStep } from '../../settings/application/RulesManagementGateway';
import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import type {
  BookSource, SourceCheckOutcome, SourceDebugOutcome, SourceDefinitionSnapshot, SourceDeleteOutcome,
  SourceEditedTarget, SourceExportResult, SourceGroupCatalogData, SourceGroupMembership, SourceGroupMutateData,
  SourceGroupMutateParams, SourceGroupedImportOutcome, SourceGroupedImportPlan, SourceGroupedImportPreview,
  SourceImportCandidate, SourceImportFailure, SourceImportGroupStrategy, SourceImportGroupTarget,
  SourceImportSummary, SourceLoginInspection, SourceLoginSubmission, SourcePatch, SourceReportClearOutcome,
  SourceSubscriptionDocument,
} from '../../../common/SourceContracts';
import {
  MAX_BOOK_SOURCE_DOCUMENT_ENTRIES, parseBookSourceDocument,
  prepareGroupedSourceDocument as parseGroupedSourceDocument, prepareImportCandidate as buildImportCandidate,
  prepareSubscriptionDocument as parseSubscriptionDocument, requireBookSourceObject, requireBookSourceUrl,
  type SourceParsedUrl,
  admitCheckOptions, buildGroupedImportOutcome, decodeSourceDebugOutcome, decodeSourceExportResult,
  decodeSourceGroupCatalog, decodeSourceList, decodeSourceLoginInspection, decodeSourceLoginSubmission,
  encodeGroupMutation, optionalString, readGroupMutation, readGroupedImport, readSourceCheckResults, readSourceIds,
} from './SourceWire';

export type {
  BookSource,
  SourceCapabilityCheck,
  SourceCheckExecutionOptions,
  SourceCheckHistoryEntry,
  SourceCheckOutcome,
  SourceCheckReport,
  SourceCheckReportStatus,
  SourceCheckReportStep,
  SourceDebugLog,
  SourceDebugOutcome,
  SourceDefinitionSnapshot,
  SourceDeleteOutcome,
  SourceEditedTarget,
  SourceExportResult,
  SourceGroupAction,
  SourceGroupCatalogData,
  SourceGroupMembership,
  SourceGroupMutateData,
  SourceGroupMutateParams,
  SourceGroupRecord,
  SourceGroupedImportOutcome,
  SourceGroupedImportPlan,
  SourceGroupedImportPreview,
  SourceGroupedImportRow,
  SourceImportCandidate,
  SourceImportFailure,
  SourceImportGroupStrategy,
  SourceImportGroupTarget,
  SourceImportSummary,
  SourceLoginField,
  SourceLoginInspection,
  SourceLoginSubmission,
  SourcePatch,
  SourceReportClearOutcome,
  SourceSubscriptionDocument,
  SourceSubscriptionItem,
} from '../../../common/SourceContracts';

/**
 * Feature-local gateway for Source Management. Owns the `source.list` and
 * `source.update` boundary and validates every JSON envelope before the
 * page sees it.
 */
export class SourceGateway {
  private readonly runtimeOwner: ReaderRuntimeOwner;
  private writeEvidence: ReaderWriteEvidence | undefined;
  private editableSourceId: string = '';
  private editableDefinitionIdentity: string | undefined;
  private editableSourceVersion: string | undefined;
  private editableBookSourceUrl: string | undefined;

  observeWrites(evidence: ReaderWriteEvidence | undefined): void { this.writeEvidence = evidence; }

  constructor(runtimeOwner: ReaderRuntimeOwner = ReaderRuntimeOwner.current()) {
    this.runtimeOwner = runtimeOwner;
  }

  /** Compatibility labels for only the admitted shelf identities. Serial reads
   * avoid flooding the foreground lane; source management retains its full list. */
  async loadSourcesForIds(sourceIds: string[], isCurrent: () => boolean): Promise<BookSource[]> {
    const sources: BookSource[] = [];
    for (const sourceId of new Set(sourceIds)) {
      if (!isCurrent()) return [];
      if (sourceId.trim().length === 0 || sourceId === 'local') continue;
      try {
        const exact = await this.loadSources(sourceId, false, isCurrent);
        if (!isCurrent()) return [];
        for (const source of exact) if (source.sourceId === sourceId) sources.push(source);
      } catch (_) { /* A missing label never erases a valid shelf projection. */ }
    }
    return sources;
  }

  async inspectLogin(sourceId: string, current?: () => boolean): Promise<SourceLoginInspection> {
    const result = await this.runtimeOwner.request('source.login.inspect', { sourceId }, {
      canDispatch: current, canContinue: current,
    });
    return decodeSourceLoginInspection(result.data, sourceId);
  }

  async submitLogin(sourceId: string, fields: Record<string, string>, action?: string,
    responseBody?: string, current?: () => boolean): Promise<SourceLoginSubmission> {
    await this.recoverDeletedSourceCookies(current ?? ((): boolean => ReaderRuntimeOwner.isCurrent(this.runtimeOwner)));
    const params: JsonObject = { sourceId, fields };
    if (action !== undefined && action.trim().length > 0) params['action'] = action;
    if (responseBody !== undefined) params['responseBody'] = responseBody;
    const result = await this.runtimeOwner.request('source.login.submit', params, {
      canDispatch: current, canContinue: current,
    });
    return decodeSourceLoginSubmission(result.data, sourceId);
  }

  async loadSources(sourceId?: string, includeReports: boolean = false, current?: () => boolean): Promise<BookSource[]> {
    const params: JsonObject = sourceId === undefined ? {} : { sourceId };
    const probeEnabled = ReaderUIVerificationProbe.enabled();
    if (!probeEnabled && this.runtimeOwner.supportsCoreCapability('source.list.summary.v1')) {
      params['includeBookSource'] = false;
    }
    const supportedReportVersion = (includeReports || probeEnabled) ? this.supportedCheckReportVersion() : undefined;
    const wantsReports = includeReports && supportedReportVersion !== undefined;
    if (wantsReports) {
      params['includeCheckReports'] = true;
      if (supportedReportVersion === 2) params['checkReportVersion'] = 2;
    }
    const result = await this.runtimeOwner.request('source.list', params, { canDispatch: current, canContinue: current });
    return decodeSourceList(
      result.data['sources'],
      includeReports,
      supportedReportVersion,
      probeEnabled,
      probeEnabled ? this.runtimeOwner.supportsCoreCapability('source.check.mode.v1') : false,
    );
  }

  private supportedCheckReportVersion(): number | undefined {
    return this.runtimeOwner.supportsCoreCapability('source.check.report.v2') ? 2 :
      this.runtimeOwner.supportsCoreCapability('source.check.report.v1') ? 1 : undefined;
  }

  /**
   * Import a Legado JSON document one source at a time through Rust Core.
   * `bookSourceUrl` is Legado's primary key, so it is forwarded verbatim as
   * Core `sourceId`; the Host must never fall back to request-id identities.
   */
  async importBookSourceDocument(
    text: string,
    shouldContinue: () => boolean = (): boolean => true,
  ): Promise<SourceImportSummary> {
    if (this.supportsOriginalSourceImport()) return this.importOriginalSourceDocument(text, shouldContinue);
    const rawSources = parseBookSourceDocument(text);

    // Non-abort item admission: one invalid or failing source must never
    // prevent the remaining items from importing. Each item is validated and
    // persisted independently; failures are collected on the summary so the
    // caller can report exact counts instead of a single aborting error.
    const sourceIds: string[] = [];
    const failures: SourceImportFailure[] = [];
    for (let index = 0; index < rawSources.length; index++) {
      let bookSource: JsonObject;
      let sourceId: string;
      try {
        bookSource = requireBookSourceObject(rawSources[index], index);
        sourceId = requireBookSourceUrl(bookSource, index);
      } catch (error) {
        const message = errorMessageOf(error);
        failures.push({ index, sourceId: '', message });
        continue;
      }
      this.assertImportCurrent(shouldContinue, sourceIds.length);
      try {
        const result = await this.runtimeOwner.request('source.import', {
          sourceId,
          bookSource,
        }, { canDispatch: shouldContinue, onDispatch: (): void => this.writeEvidence?.dispatched() });
        const imported = result.data['imported'];
        const echoedSourceId = optionalString(result.data, 'sourceId');
        const echoedName = optionalString(result.data, 'name');
        if (imported !== true || echoedSourceId !== sourceId || echoedName === undefined ||
          echoedName.trim().length === 0) {
          throw new Error('source.import returned invalid or mismatched data');
        }
        sourceIds.push(echoedSourceId);
        this.writeEvidence?.confirmed();
      } catch (error) {
        // An indeterminate dispatched item is a write barrier for this
        // admitted document. Later rows must not hide or overtake that ACK.
        if (this.writeEvidence?.confirmation() === 'unknown') throw error;
        const message = errorMessageOf(error);
        failures.push({ index, sourceId, message });
      }
    }
    return {
      importedCount: sourceIds.length,
      sourceIds,
      failedCount: failures.length,
      failures,
    };
  }

  originalMutationSnapshot(): RulesMutationSnapshot | undefined {
    return this.supportsOriginalSourceImport() ? RulesMutationOwner.forRuntime(this.runtimeOwner).snapshot() : undefined;
  }

  async recoverDeletedSourceCookies(current: () => boolean): Promise<void> {
    if (!this.supportsOriginalSourceManagement()) return;
    const owner = RulesMutationOwner.forRuntime(this.runtimeOwner);
    if (!await owner.hasPendingCookieCleanup()) return;
    const status = await this.recoverOriginalSource(current);
    if (status?.blocked) throw new Error(status.message);
  }

  async recoverOriginalSource(current: () => boolean, retryOriginal: boolean = false,
    expectedOperationId?: string): Promise<RulesMutationSnapshot | undefined> {
    if (!this.supportsOriginalSourceImport()) return undefined;
    return RulesMutationOwner.forRuntime(this.runtimeOwner).recoverOriginal(current,
      (method: string, params: JsonObject, data: JsonObject): void => this.qualifyOriginalSource(method, params, data),
      retryOriginal, 'source-management',
      (method: string, params: JsonObject): Promise<boolean> => this.finishOriginalSourceCleanup(method, params),
      expectedOperationId);
  }

  handlesSourceCleanup(): boolean { return this.supportsOriginalSourceManagement(); }

  private async finishOriginalSourceCleanup(method: string, params: JsonObject): Promise<boolean> {
    let ids: string[];
    if (method === 'source.delete') {
      ids = params['sourceIds'] as string[];
    } else if (method === 'source.update' && params['enabled'] === false && typeof params['sourceId'] === 'string') {
      ids = [params['sourceId']];
    } else {
      return true;
    }
    let complete = true;
    for (const id of ids) {
      if (!ReaderRuntimeOwner.isCurrent(this.runtimeOwner)) return false;
      try { await this.runtimeOwner.sourceHost.clearSourceCookieSession(id); } catch (_) { complete = false; }
    }
    return complete;
  }

  private supportsOriginalSourceImport(): boolean {
    return this.runtimeOwner.supportsCoreCapability?.('rules.mutation.exact.v1') === true;
  }

  private supportsOriginalSourceManagement(): boolean {
    return this.supportsOriginalSourceImport() &&
      this.runtimeOwner.supportsCoreCapability?.('rules.mutation.source-management.v1') === true;
  }

  private async importOriginalSourceDocument(text: string, current: () => boolean,
    identifyOriginal?: (operationId: string) => void,
    editedSource?: SourceEditedTarget): Promise<SourceImportSummary> {
    const prepared = this.prepareSubscriptionDocument(text);
    const failures: SourceImportFailure[] = prepared.failures.slice();
    const sourceIds: string[] = [];
    if (prepared.items.length === 0) return { importedCount: 0, sourceIds, failedCount: failures.length, failures };
    const steps: RuleSubscriptionStep[] = prepared.items.map((item): RuleSubscriptionStep => ({
      method: 'source.import',
      sourceIndex: item.index,
      params: editedSource === undefined
        ? { sourceId: item.sourceId, bookSource: item.bookSource }
        : { sourceId: editedSource.sourceId, bookSource: item.bookSource, expectedVersion: editedSource.expectedVersion },
    }));
    const result = await RulesMutationOwner.forRuntime(this.runtimeOwner).runSubscription(
      3,
      steps,
      prepared.failures.map((failure): { index: number; message: string } => ({ index: failure.index, message: failure.message })),
      current,
      (method: string, params: JsonObject, data: JsonObject): void => {
        this.qualifyOriginalSource(method, params, data);
        sourceIds.push(data['sourceId'] as string);
      },
      this.writeEvidence,
      (step: RuleSubscriptionStep, data: JsonObject): void => {
        const error = data['error'] as JsonObject;
        failures.push({
          index: step.sourceIndex ?? -1,
          sourceId: step.params['sourceId'] as string,
          message: typeof error?.['message'] === 'string' ? error['message'] as string : '保存书源被拒绝',
        });
      },
      identifyOriginal,
    );
    return {
      importedCount: result.subscription?.confirmedParts ?? 0,
      sourceIds,
      failedCount: result.subscription?.failedParts ?? failures.length,
      failures,
    };
  }

  private qualifyOriginalSource(method: string, params: JsonObject, data: JsonObject): void {
    if (method === 'source.import') {
      if (data['imported'] !== true || data['sourceId'] !== params['sourceId'] ||
        typeof data['name'] !== 'string' || (data['name'] as string).trim().length === 0) {
        throw new Error('source.import original ACK does not match its fixed DTO');
      }
    } else if (method === 'source.update') {
      const source = data['source'] as JsonObject;
      if (source === null || typeof source !== 'object' || Array.isArray(source) ||
        source['sourceId'] !== params['sourceId'] || source['enabled'] !== params['enabled']) {
        throw new Error('source.update original ACK does not match its fixed DTO');
      }
    } else if (method === 'source.delete') {
      const ids = params['sourceIds'];
      const deleted = data['deleted'];
      if (!Array.isArray(ids) || typeof deleted !== 'number' || !Number.isSafeInteger(deleted) || deleted < 0 || deleted > ids.length) {
        throw new Error('source.delete original ACK does not match its fixed DTO');
      }
    } else if (method === 'source.group.mutate') {
      readGroupMutation(params, data);
    } else if (method === 'source.import.grouped') {
      readGroupedImport(params, data);
    } else {
      throw new Error('不能用书源核定器确认另一家族的原操作');
    }
  }

  async loadSourceGroupCatalog(current?: () => boolean): Promise<SourceGroupCatalogData> {
    if (!this.runtimeOwner.supportsCoreCapability('source.group.metadata.v1')) {
      throw new Error('当前版本不支持书源分组列表');
    }
    const event = await this.runtimeOwner.request('source.group.catalog', { reportVersion: 1 }, {
      canDispatch: current, canContinue: current,
    });
    return decodeSourceGroupCatalog(event.data);
  }

  async mutateSourceGroup(input: SourceGroupMutateParams, current?: () => boolean): Promise<SourceGroupMutateData> {
    if (!this.runtimeOwner.supportsCoreCapability('rules.mutation.source-groups.v1')) {
      throw new Error('当前版本不支持保存书源分组');
    }
    const params = encodeGroupMutation(input);
    const owner = RulesMutationOwner.forRuntime(this.runtimeOwner);
    const admitted = current ?? ((): boolean => ReaderRuntimeOwner.isCurrent(this.runtimeOwner));
    const method = 'source.group.mutate';
    let dispatchedId: string | undefined;
    try {
      return await owner.run('书源分组', admitted, async (request, confirmed): Promise<SourceGroupMutateData> => {
        const result = readGroupMutation(params, (await request(method, params)).data);
        confirmed();
        return result;
      }, this.writeEvidence, undefined, (): void => { dispatchedId = owner.snapshot().operationId; });
    } catch (error) {
      if (dispatchedId === undefined || !admitted() || !owner.snapshot().blocked) throw error;
      // Keep the exact input paired with the ID captured at SDK dispatch. A
      // recovered create provides the real group ID and revision for assign.
      const keys = Object.keys(params);
      let recovered: SourceGroupMutateData | undefined;
      await owner.recoverOriginal(admitted, (_method: string, _original: JsonObject, data: JsonObject): void => {
        recovered = readGroupMutation(params, data);
      }, false, 'source-management', undefined, dispatchedId, (originalMethod: string, original: JsonObject): boolean =>
        originalMethod === method && Object.keys(original).length === keys.length &&
        keys.every((key: string): boolean => JSON.stringify(original[key]) === JSON.stringify(params[key])));
      if (recovered === undefined) throw error;
      return recovered;
    }
  }

  prepareGroupedSourceDocument(text: string): SourceGroupedImportPreview {
    return parseGroupedSourceDocument(text, (rawUrl: string): SourceParsedUrl => url.URL.parseURL(rawUrl));
  }

  async importGroupedSources(items: SourceImportCandidate[], expectedRevision: number, strategy: SourceImportGroupStrategy,
    target?: SourceImportGroupTarget, current?: () => boolean, keepPlan?: (plan: SourceGroupedImportPlan) => void): Promise<SourceGroupedImportOutcome> {
    if (!this.runtimeOwner.supportsCoreCapability('rules.mutation.source-groups.v1')) {
      throw new Error('当前版本不支持分组导入');
    }
    const parseUrl = (rawUrl: string): SourceParsedUrl => url.URL.parseURL(rawUrl);
    // Re-admit the original DTO at the write boundary. UI selection or a prior
    // diagnostics result cannot give an unsupported media type write access.
    const selected = items.filter((item: SourceImportCandidate): boolean => item.supported)
      .map((item: SourceImportCandidate): SourceImportCandidate => {
        const candidate = buildImportCandidate(item.bookSource, item.index, parseUrl);
        if (item.sourceId !== candidate.sourceId || !candidate.supported) throw new Error('书源预检已经变化');
        return candidate;
      });
    if (selected.length === 0) throw new Error('请选择可导入的小说或漫画书源');
    if (selected.length > MAX_BOOK_SOURCE_DOCUMENT_ENTRIES) throw new Error('选中书源超出文档条数上限');
    const catalog = await this.loadSourceGroupCatalog(current);
    if (catalog.revision !== expectedRevision) throw new Error('分组目录已更新，请重新核对导入预览');
    const params: JsonObject = {
      expectedRevision,
      strategy,
      items: selected.map((item: SourceImportCandidate): JsonObject =>
        ({ sourceId: item.sourceId, bookSource: item.bookSource })),
    };
    if (target?.groupId !== undefined) params['targetGroupId'] = target.groupId;
    if (target?.groupName !== undefined) params['targetGroupName'] = target.groupName.trim();
    const plan: SourceGroupedImportPlan = {
      params,
      items: selected,
      existingSourceIds: catalog.memberships.map((item: SourceGroupMembership): string => item.sourceId),
    };
    keepPlan?.(plan);
    return RulesMutationOwner.forRuntime(this.runtimeOwner).run('分组导入书源',
      current ?? ((): boolean => ReaderRuntimeOwner.isCurrent(this.runtimeOwner)),
      async (request, confirmed): Promise<SourceGroupedImportOutcome> => {
        const data = (await request('source.import.grouped', params)).data;
        const outcome = buildGroupedImportOutcome(plan, data);
        confirmed();
        return outcome;
      }, this.writeEvidence);
  }

  async recoverOriginalGroupedImport(plan: SourceGroupedImportPlan, operationId: string,
    current: () => boolean, retryOriginal: boolean): Promise<SourceGroupedImportOutcome | undefined> {
    let outcome: SourceGroupedImportOutcome | undefined = undefined;
    const owner = RulesMutationOwner.forRuntime(this.runtimeOwner);
    await owner.recoverOriginal(current, (method: string, params: JsonObject, data: JsonObject): void => {
      this.qualifyOriginalSource(method, params, data);
      outcome = buildGroupedImportOutcome(plan, data);
    }, retryOriginal, 'source-management', undefined, operationId,
    (method: string): boolean => method === 'source.import.grouped');
    return owner.snapshot().confirmation === 'confirmed' ? outcome : undefined;
  }

  async overwriteSubscriptionSource(sourceId: string, candidate: JsonObject, expectedVersion: string,
    current: () => boolean): Promise<void> {
    const prepared = buildImportCandidate(candidate, 0, (rawUrl: string): SourceParsedUrl => url.URL.parseURL(rawUrl));
    if (!prepared.supported || prepared.sourceId !== sourceId || !/^[a-f0-9]{64}$/.test(expectedVersion)) {
      throw new Error('订阅冲突书源身份或版本不匹配');
    }
    if (!this.supportsOriginalSourceImport() ||
      !this.runtimeOwner.supportsCoreCapability('source.import.conditional.v1')) {
      throw new Error('当前版本不支持按版本覆盖书源');
    }
    const imported = await this.importOriginalSourceDocument(JSON.stringify(candidate), current, undefined,
      { sourceId, expectedVersion });
    if (imported.importedCount !== 1) throw new Error(imported.failures[0]?.message ?? '未能确认覆盖书源');
  }

  /** Same original admission, without side effects; subscription freezes these
   * exact DTOs before accepting its first durable operation. */
  sameSubscriptionProvider(left: string, right: string): boolean {
    try { return url.URL.parseURL(left.trim()).toString() === url.URL.parseURL(right.trim()).toString(); }
    catch (_) { return false; }
  }

  prepareSubscriptionDocument(text: string): SourceSubscriptionDocument {
    return parseSubscriptionDocument(text);
  }

  /** Core exports stored raw BookSource objects or legacy metadata projections. */
  async exportBookSources(sourceIds?: string[], current?: () => boolean): Promise<SourceExportResult> {
    const params: JsonObject = { format: 'json' };
    if (sourceIds !== undefined) {
      if (sourceIds.length === 0) {
        throw new Error('source.export selection must not be empty');
      }
      params['sourceIds'] = sourceIds;
    }
    const result = await this.runtimeOwner.request('source.export', params, {
      canDispatch: current,
      shouldCancel: current === undefined ? undefined : (): boolean => !current(),
    });
    return decodeSourceExportResult(result.data);
  }

  async loadEditableSource(sourceId: string, current?: () => boolean): Promise<string> {
    const definition = await this.readSourceDefinition(sourceId, current);
    if (definition === undefined) throw new Error('原始书源已删除，请重新选择');
    if (!definition.hasRawBookSource) {
      throw new Error('当前书源缺少可核对的完整原始 BookSource JSON，无法使用原始 JSON 编辑；现有规则与草稿已保留');
    }
    this.editableSourceId = sourceId;
    this.editableDefinitionIdentity = definition.identity;
    this.editableSourceVersion = definition.sourceVersion;
    this.editableBookSourceUrl = optionalString(JSON.parse(definition.text) as JsonObject, 'bookSourceUrl');
    return definition.text;
  }

  async readSourceDefinition(sourceId: string,
    admitted?: () => boolean): Promise<SourceDefinitionSnapshot | undefined> {
    const current = (): boolean => ReaderRuntimeOwner.isCurrent(this.runtimeOwner);
    const active = (): boolean => current() && (admitted?.() ?? true);
    const result = await this.runtimeOwner.request('source.list', { sourceId }, { canDispatch: active, canContinue: active });
    const rows = result.data['sources'];
    if (!Array.isArray(rows) || rows.length > 1 || (rows.length === 1 && (rows[0] === null || typeof rows[0] !== 'object' || Array.isArray(rows[0])))) {
      throw new Error('原始书源读取不完整，请重试');
    }
    if (!active()) throw new Error('原始书源身份已变化');
    if (rows.length === 0) return undefined;
    const source = rows[0] as JsonObject;
    if (source['sourceId'] !== sourceId) throw new Error('原始书源身份已变化');
    const raw = source['bookSource'];
    let text: string;
    if (raw !== undefined && raw !== null) {
      if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('原始书源 JSON 无效');
      text = JSON.stringify(raw, null, 2);
    } else {
      // Legacy diagnostics retain their export projection. V1-only sources
      // export minimal metadata, so this projection cannot admit raw editing.
      const exported = await this.exportBookSources([sourceId], active);
      const entries = JSON.parse(exported.data) as unknown[];
      if (!active() || entries.length !== 1) throw new Error('原始书源读取不完整，请重试');
      text = JSON.stringify(requireBookSourceObject(entries[0], 0), null, 2);
    }
    return {
      sourceId,
      sourceVersion: optionalString(source, 'sourceVersion'),
      hasRawBookSource: raw !== undefined && raw !== null,
      text,
      identity: JSON.stringify([
        sourceId,
        source['sourceVersion'] ?? null,
        source['name'] ?? null,
        source['baseUrl'] ?? null,
        source['enabled'] ?? null,
        source['enabledExplore'] ?? null,
        text,
      ]),
    };
  }

  /**
   * Persist an edited raw source through the existing Core import command.
   * Primary-key migration is intentionally fail-closed: deleting the old id
   * is a separate destructive action and must not be inferred from an edit.
   *
   * This compatibility API intentionally returns only after source.import has
   * returned a validated identity. It does not expose an ambiguous transport
   * receipt; observed dispatch/ACK evidence therefore retains unknown writes
   * while local parse/identity rejection remains undispatched. The
   * read-only source.list reconciliation belongs to SourceToolsOrchestrator.
   */
  async saveEditableSource(sourceId: string, text: string, identifyOriginal?: (operationId: string) => void, current: () => boolean = (): boolean => true): Promise<void> {
    let value: unknown;
    try {
      value = JSON.parse(text) as unknown;
    } catch (error) {
      throw new Error(`Edited book source is not valid JSON: ${(error as Error).message}`);
    }
    const bookSource = requireBookSourceObject(value, 0);
    const editedUrl = requireBookSourceUrl(bookSource, 0);
    const baseline = this.editableSourceId === sourceId ? this.editableDefinitionIdentity : undefined;
    if (baseline === undefined) throw new Error('请先重新读取书源，再保存编辑');
    if (editedUrl !== this.editableBookSourceUrl) {
      throw new Error('编辑器不允许更改原始书源的 bookSourceUrl；请保留原地址');
    }
    const expectedVersion = this.editableSourceVersion;
    if (!this.supportsOriginalSourceImport() ||
      this.runtimeOwner.supportsCoreCapability?.('source.import.conditional.v1') !== true ||
      expectedVersion === undefined || !/^[0-9a-f]{64}$/.test(expectedVersion)) {
      throw new Error('当前版本无法校验书源版本，草稿已保留，请更新应用后重试');
    }
    const currentDefinition = await this.readSourceDefinition(sourceId, current);
    if (currentDefinition === undefined || currentDefinition.identity !== baseline) {
      throw new Error('书源已被修改或删除；草稿保留，请重新读取后核对');
    }
    // This early read gives an undispatched conflict. The frozen editor-open
    // SHA is also checked by Core inside the actual original write transaction.
    const document = JSON.stringify(bookSource);
    const summary = await this.importOriginalSourceDocument(document, current,
      identifyOriginal, { sourceId, expectedVersion });
    if (summary.failedCount > 0) {
      throw new Error(`source.import failed: ${summary.failures[0].message}`);
    }
    if (summary.importedCount !== 1 || summary.sourceIds[0] !== sourceId) {
      throw new Error('source.import did not confirm the edited source identity');
    }
    this.editableSourceId = '';
    this.editableDefinitionIdentity = undefined;
    this.editableSourceVersion = undefined;
    this.editableBookSourceUrl = undefined;
  }

  /** Replay-only compatibility API. Product debug uses real `source.check.run` evidence. */
  async debugSource(sourceId: string, key: string): Promise<SourceDebugOutcome> {
    const result = await this.runtimeOwner.request('source.debug', {
      sourceId,
      key,
      responses: {},
    });
    return decodeSourceDebugOutcome(result.data);
  }

  /**
   * Persist a source toggle via the real `source.update` RPC. Only the raw
   * `bookSource.enabled` key is rewritten Core-side (rules and unknown Legado
   * fields are preserved). Rejects when `enabled` is absent, on RPC failure,
   * or when Core echoes a mismatched state — the page keeps a non-optimistic
   * toggle and reloads the list only after a confirmed success.
   */
  async updateSource(sourceId: string, patch: SourcePatch, current?: () => boolean): Promise<void> {
    if (patch.enabled === undefined) {
      throw new Error('source.update requires an enabled flag');
    }
    if (this.supportsOriginalSourceManagement()) {
      const params: JsonObject = { sourceId, enabled: patch.enabled };
      await RulesMutationOwner.forRuntime(this.runtimeOwner).run('书源开关',
        current ?? ((): boolean => ReaderRuntimeOwner.isCurrent(this.runtimeOwner)),
        async (request, confirmed): Promise<void> => {
          const event = await request('source.update', params);
          this.qualifyOriginalSource('source.update', params, event.data);
          confirmed();
        }, this.writeEvidence, patch.enabled === false ? async (): Promise<boolean> => {
          if (!ReaderRuntimeOwner.isCurrent(this.runtimeOwner)) return false;
          try { await this.runtimeOwner.sourceHost.clearSourceCookieSession(sourceId); return true; } catch (_) { return false; }
        } : undefined);
      return;
    }
    const result = await this.runtimeOwner.request('source.update', {
      sourceId,
      enabled: patch.enabled,
    }, { canDispatch: current, onDispatch: (): void => this.writeEvidence?.dispatched() }).catch((error: Error) => {
      // Typed Core admission refusal happens before executing this command.
      // Generic transport/echo errors retain the actual dispatched evidence.
      if (isReaderCoreTransactionPendingError(error)) this.writeEvidence?.rejectedBeforeExecution();
      throw error;
    });
    const updated = result.data['source'];
    if (typeof updated !== 'object' || updated === null || Array.isArray(updated)) {
      throw new Error('source.update returned invalid data');
    }
    const source = updated as JsonObject;
    if (source['enabled'] !== patch.enabled) {
      throw new Error(
        `source.update echoed a mismatched enabled state: requested=${patch.enabled} ` +
          `got=${source['enabled']}`,
      );
    }
    this.writeEvidence?.confirmed();
    if (patch.enabled === false) {
      try {
        await this.runtimeOwner.sourceHost.clearSourceCookieSession(sourceId);
      } catch (_) {
        // Core update is already durable; cookie cleanup failure must not roll back the source toggle.
      }
    }
  }

  /** Delete sources in Core, then idempotently remove their Host sessions. */
  async deleteSources(sourceIds: string[], current?: () => boolean): Promise<SourceDeleteOutcome> {
    if (sourceIds.length === 0) {
      throw new Error('source.delete requires at least one sourceId');
    }
    const params: JsonObject = { sourceIds: sourceIds.slice() };
    let data: JsonObject;
    let cookieCleanupFailures = 0;
    if (this.supportsOriginalSourceManagement()) {
      data = await RulesMutationOwner.forRuntime(this.runtimeOwner).run('删除书源',
        current ?? ((): boolean => ReaderRuntimeOwner.isCurrent(this.runtimeOwner)), async (request, confirmed): Promise<JsonObject> => {
          const event = await request('source.delete', params);
          this.qualifyOriginalSource('source.delete', params, event.data);
          confirmed();
          return event.data;
        }, this.writeEvidence, async (): Promise<boolean> => {
          for (const id of sourceIds) {
            if (!ReaderRuntimeOwner.isCurrent(this.runtimeOwner)) { cookieCleanupFailures += 1; continue; }
            try { await this.runtimeOwner.sourceHost.clearSourceCookieSession(id); } catch (_) { cookieCleanupFailures += 1; }
          }
          return cookieCleanupFailures === 0;
        });
      if (this.originalMutationSnapshot()?.blocked && cookieCleanupFailures === 0) cookieCleanupFailures = 1;
    } else {
      const result = await this.runtimeOwner.request('source.delete', params, { canDispatch: current, onDispatch: (): void => this.writeEvidence?.dispatched() });
      data = result.data;
    }
    const deleted = data['deleted'];
    if (typeof deleted !== 'number' || !Number.isInteger(deleted) || deleted < 0 ||
      deleted > sourceIds.length) {
      throw new Error('source.delete returned invalid deleted count');
    }
    if (!this.supportsOriginalSourceManagement()) this.writeEvidence?.confirmed();
    if (!this.supportsOriginalSourceManagement()) {
      for (const sourceId of sourceIds) {
        try {
          await this.runtimeOwner.sourceHost.clearSourceCookieSession(sourceId);
        } catch (_) {
          // Core deletion is already durable. Surface cleanup separately rather
          // than misreporting the whole destructive operation as rolled back.
          cookieCleanupFailures += 1;
        }
      }
    }
    return { deletedCount: deleted, cookieCleanupFailures };
  }

  /**
   * Run selected capabilities through Core's production pipeline. Core
   * resolves `ruleSearch.checkKeyWord` per source (falling back to Legado's
   * global "我的"); the page never owns rule semantics or sample keywords.
   */
  async checkSource(
    sourceId: string,
    shouldContinue: () => boolean = (): boolean => true,
    keyword?: string,
    mode: 'search' | 'explore' = 'search',
    levels: string[] = ['L1', 'L2'],
    timeoutMs: number = 180000,
    onStage?: (stage: string) => void,
  ): Promise<SourceCheckOutcome> {
    if (sourceId.trim().length === 0) {
      throw new Error('source.check.run requires a non-empty sourceId');
    }
    if (!this.runtimeOwner.supportsCoreCapability('source.check.mode.v1')) {
      throw new Error('当前版本不支持分项书源检测，请更新应用');
    }
    const selectedLevels = admitCheckOptions(levels, timeoutMs);
    const params: JsonObject = { sourceIds: [sourceId], timeoutMs, mode, levels: selectedLevels };
    const reportVersion = this.supportedCheckReportVersion();
    if (reportVersion !== undefined) params['reportVersion'] = reportVersion;
    this.applyCheckKeyword(params, keyword, mode);
    const result = await this.runtimeOwner.request('source.check.run', params,
      this.sourceCheckRequestOptions(shouldContinue, timeoutMs, onStage));
    const diagnostics = this.runtimeOwner.sourceHost.takeSourceHttpDiagnostics(result.requestId);
    return readSourceCheckResults(result.data, result.requestId, diagnostics, [sourceId], mode,
      selectedLevels, timeoutMs, reportVersion)[0];
  }

  supportsEphemeralSourceCheck(): boolean {
    return this.runtimeOwner.supportsCoreCapability('source.check.ephemeral.v1');
  }

  async checkEphemeralSources(
    sources: JsonObject[],
    shouldContinue: () => boolean = (): boolean => true,
    keyword?: string,
    mode: 'search' | 'explore' = 'search',
    levels: string[] = ['L1', 'L2'],
    timeoutMs: number = 180000,
    onStage?: (stage: string) => void,
  ): Promise<SourceCheckOutcome[]> {
    if (!this.supportsEphemeralSourceCheck()) {
      throw new Error('暂不支持未入库书源检测，可跳过检测后继续');
    }
    if (sources.length < 1 || sources.length > 100) throw new Error('未入库检测支持每批 1–100 条书源');
    const selected = admitCheckOptions(levels, timeoutMs);
    const expected = sources.map((source: JsonObject): string =>
      optionalString(source, 'bookSourceUrl')?.trim() ?? '');
    const params: JsonObject = { sources, reportVersion: 2, mode, levels: selected, timeoutMs };
    this.applyCheckKeyword(params, keyword, mode);
    const result = await this.runtimeOwner.request('source.check.ephemeral.run', params,
      this.sourceCheckRequestOptions(shouldContinue, timeoutMs, onStage));
    const diagnostics = this.runtimeOwner.sourceHost.takeSourceHttpDiagnostics(result.requestId);
    return readSourceCheckResults(result.data, result.requestId, diagnostics, expected, mode, selected, timeoutMs, 2, true);
  }

  async clearSourceCheckReports(sourceIds: string[], current?: () => boolean): Promise<SourceReportClearOutcome> {
    if (sourceIds.length === 0 || sourceIds.some((id: string): boolean => id.trim().length === 0)) {
      throw new Error('清除检测报告需要非空书源标识');
    }
    if (!this.runtimeOwner.supportsCoreCapability('source.check.report.clear.v1')) {
      return { supported: false, clearedCount: 0, sourceIds: [] };
    }
    const requested = Array.from(new Set(sourceIds));
    const result = await this.runtimeOwner.request('source.check.report.clear', { sourceIds: requested }, {
      canDispatch: current,
    });
    const clearedCount = result.data['clearedCount'];
    const ids = readSourceIds(result.data['sourceIds'], '检测报告清理回执');
    if (typeof clearedCount !== 'number' || !Number.isSafeInteger(clearedCount) || clearedCount < 0 ||
      ids.length > requested.length || ids.some((id: string): boolean =>
        !requested.some((input: string): boolean => id === input || id === input.trim())) ||
      requested.some((id: string): boolean => !ids.includes(id) && !ids.includes(id.trim()))) {
      throw new Error('书源检测报告清理回执不匹配');
    }
    return { supported: true, clearedCount, sourceIds: ids };
  }

  private sourceCheckRequestOptions(current: () => boolean, timeoutMs: number,
    onStage?: (stage: string) => void): BookRequestOptions {
    const options: BookRequestOptions = {
      timeoutMs: timeoutMs + 5000, canDispatch: current, canContinue: current,
      shouldCancel: (): boolean => !current(),
    };
    if (onStage !== undefined) {
      options.onDispatch = (): void => { if (current()) onStage('L1'); };
      options.onSourceCheckStage = (stage: string): void => { if (current()) onStage(stage); };
    }
    return options;
  }

  private applyCheckKeyword(params: JsonObject, keyword: string | undefined, mode: 'search' | 'explore'): void {
    const explicit = mode === 'search' ? keyword?.trim() ?? '' : '';
    if (explicit.length > 0) params['keyword'] = explicit;
    if (this.runtimeOwner.supportsCoreCapability('source.check.keyword_override.v1')) {
      params['keywordOverride'] = explicit.length > 0;
    }
  }

  private assertImportCurrent(shouldContinue: () => boolean, importedCount: number): void {
    if (!shouldContinue()) {
      throw new Error(
        `Book-source import cancelled after ${importedCount} successful import(s): page session changed`,
      );
    }
  }
}
