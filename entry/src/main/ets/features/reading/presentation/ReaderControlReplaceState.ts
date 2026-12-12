import { copyReaderReplaceRule, orderedReaderControlReplaceRules, type ReaderReplaceRule,
  type ReaderControlReplaceDraft } from '../application/ReaderReplaceQuickState';

export interface ReaderControlReplaceState {
  sessionKey: string;
  defaultScope: string;
  revision: number;
  status: 'idle' | 'loading' | 'ready' | 'error';
  rules: ReaderReplaceRule[];
  mutationPending: boolean;
  errorMessage: string;
  writeUncertain: boolean;
  canonicalReloadRequired: boolean;
  writeOperationId?: string;
  writeBlocked?: boolean;
  recoveryLabel?: string;
}

export interface ReaderControlReplaceTicket { sessionKey: string; revision: number; }

export function createReaderControlReplaceState(sessionKey: string = '', bookTitle: string = '',
  sourceId: string = ''): ReaderControlReplaceState {
  // Existing Core scope is an OR of book/source tokens, not a composite ID.
  // Never parse sessionKey or widen one local book to the shared local origin.
  const scopes: string[] = [];
  if (bookTitle.trim().length > 0) scopes.push(bookTitle.trim());
  if (sourceId.trim().length > 0 && sourceId !== 'local' && sourceId !== bookTitle.trim()) scopes.push(sourceId);
  return { sessionKey, defaultScope: scopes.join(';'), revision: 0, status: 'idle', rules: [], mutationPending: false,
    errorMessage: '', writeUncertain: false, canonicalReloadRequired: false };
}

export function copyReaderControlReplaceState(state: ReaderControlReplaceState): ReaderControlReplaceState {
  return { sessionKey: state.sessionKey, defaultScope: state.defaultScope, revision: state.revision, status: state.status,
    rules: state.rules, mutationPending: state.mutationPending,
    errorMessage: state.errorMessage, writeUncertain: state.writeUncertain,
    canonicalReloadRequired: state.canonicalReloadRequired, writeOperationId: state.writeOperationId,
    writeBlocked: state.writeBlocked, recoveryLabel: state.recoveryLabel };
}

export function readerControlReplaceTicket(state: ReaderControlReplaceState): ReaderControlReplaceTicket {
  return { sessionKey: state.sessionKey, revision: state.revision };
}

export function readerControlReplaceTicketCurrent(state: ReaderControlReplaceState,
  ticket: ReaderControlReplaceTicket): boolean {
  return state.sessionKey === ticket.sessionKey && state.revision === ticket.revision;
}

export function beginReaderControlReplaceLoad(state: ReaderControlReplaceState): ReaderControlReplaceState {
  if (state.mutationPending) throw new Error('替换规则正在保存，请等待完成');
  const next = copyReaderControlReplaceState(state);
  next.revision += 1;
  next.status = 'loading';
  next.errorMessage = state.writeUncertain ? state.errorMessage : '';
  return next;
}

export function admitReaderControlReplaceLoad(state: ReaderControlReplaceState,
  ticket: ReaderControlReplaceTicket, rules: ReaderReplaceRule[]): ReaderControlReplaceState {
  if (!readerControlReplaceTicketCurrent(state, ticket) || state.mutationPending) return state;
  const next = copyReaderControlReplaceState(state);
  next.rules = orderedReaderControlReplaceRules(rules);
  next.status = 'ready';
  next.errorMessage = state.writeUncertain ? state.errorMessage : '';
  // A fresh read supplies current facts, not proof that an uncertain write failed.
  // Preserve the original unknown across every successful pure list read.
  next.writeUncertain = state.writeUncertain;
  next.canonicalReloadRequired = state.writeUncertain;
  return next;
}

export function beginReaderControlReplaceMutation(state: ReaderControlReplaceState): ReaderControlReplaceState {
  if (state.mutationPending || state.writeBlocked || state.writeUncertain || state.canonicalReloadRequired || state.status !== 'ready') {
    throw new Error('请先完成或重新核对当前替换规则操作');
  }
  const next = copyReaderControlReplaceState(state);
  next.revision += 1; // Invalidates every older list read too.
  next.mutationPending = true;
  next.errorMessage = '';
  return next;
}

export function admitReaderControlReplaceRule(state: ReaderControlReplaceState,
  ticket: ReaderControlReplaceTicket, rule: ReaderReplaceRule): ReaderControlReplaceState {
  if (!readerControlReplaceTicketCurrent(state, ticket)) return state;
  const rules = state.rules.filter((item: ReaderReplaceRule): boolean => item.id !== rule.id);
  rules.push(rule);
  return admitMutation(state, rules);
}

export function admitReaderControlReplaceDeletion(state: ReaderControlReplaceState,
  ticket: ReaderControlReplaceTicket, id: number): ReaderControlReplaceState {
  if (!readerControlReplaceTicketCurrent(state, ticket)) return state;
  return admitMutation(state, state.rules.filter((item: ReaderReplaceRule): boolean => item.id !== id));
}

/** Confirmed import changes the canonical collection; caller must now load it. */
export function admitReaderControlReplaceImport(state: ReaderControlReplaceState,
  ticket: ReaderControlReplaceTicket): ReaderControlReplaceState {
  if (!readerControlReplaceTicketCurrent(state, ticket)) return state;
  const next = copyReaderControlReplaceState(state);
  next.mutationPending = false;
  next.status = 'idle';
  next.errorMessage = '';
  next.writeUncertain = false;
  next.canonicalReloadRequired = true;
  return next;
}

function admitMutation(state: ReaderControlReplaceState, rules: ReaderReplaceRule[]): ReaderControlReplaceState {
  const next = copyReaderControlReplaceState(state);
  next.rules = orderedReaderControlReplaceRules(rules);
  next.mutationPending = false;
  next.status = 'ready';
  next.errorMessage = '';
  next.writeUncertain = false;
  return next;
}

export function failReaderControlReplaceRequest(state: ReaderControlReplaceState,
  ticket: ReaderControlReplaceTicket, message: string, writeUncertain: boolean = false,
  operationId?: string): ReaderControlReplaceState {
  if (!readerControlReplaceTicketCurrent(state, ticket)) return state;
  const next = copyReaderControlReplaceState(state);
  next.mutationPending = false;
  next.status = state.status === 'ready' && !writeUncertain && !state.writeUncertain &&
    !state.canonicalReloadRequired ? 'ready' : 'error';
  next.errorMessage = message;
  next.writeUncertain = writeUncertain || state.writeUncertain;
  if (writeUncertain && next.writeOperationId === undefined) next.writeOperationId = operationId;
  return next;
}

/** Only this original qualified terminal receipt releases uncertainty. A list
 * read, another operation's ACK or retirement cannot establish that proof. */
export function settleReaderControlReplaceOriginal(state: ReaderControlReplaceState,
  operationId: string | undefined): ReaderControlReplaceState {
  if (!state.writeUncertain || operationId === undefined || state.writeOperationId !== operationId) return state;
  const next = copyReaderControlReplaceState(state);
  next.writeUncertain = false; next.writeOperationId = undefined;
  next.canonicalReloadRequired = true; next.errorMessage = ''; return next;
}

export function createReaderControlReplaceDraft(rule?: ReaderReplaceRule, order: number = 0,
  defaultScope: string = ''): ReaderControlReplaceDraft {
  return { original: rule === undefined ? undefined : copyReaderReplaceRule(rule),
    name: rule?.name ?? '', pattern: rule?.pattern ?? '', replacement: rule?.replacement ?? '',
    group: rule?.group ?? '', scope: rule === undefined ? defaultScope : (rule.scope ?? ''), excludeScope: rule?.excludeScope ?? '',
    scopeTitle: rule?.scopeTitle ?? false, scopeSource: rule?.scopeSource ?? false,
    scopeContent: rule?.scopeContent ?? true, isEnabled: rule?.isEnabled ?? true,
    isRegex: rule?.isRegex ?? true, timeoutMillisecond: rule?.timeoutMillisecond ?? 3000,
    order: rule?.order ?? order };
}

export type ReaderControlReplaceLayer = '' | 'editor' | 'delete' | 'import-confirm' | 'preview';

export interface ReaderControlReplaceRuleError {
  readonly ruleId: number;
  readonly message: string;
}

export interface ReaderControlReplaceScopedErrors {
  readonly listError: string;
  readonly ruleError: ReaderControlReplaceRuleError | undefined;
  readonly editorError: string;
  readonly deleteError: string;
  readonly importError: string;
  readonly previewError: string;
  readonly suppressedStateErrorRevision: number;
}

export interface ReaderControlReplaceLayerStatusView {
  readonly visible: boolean;
  readonly loading: boolean;
  readonly message: string;
  readonly actionKind: 'none' | 'reload' | 'preview-retry';
}

export function createReaderControlReplaceScopedErrors(): ReaderControlReplaceScopedErrors {
  return {
    listError: '',
    ruleError: undefined,
    editorError: '',
    deleteError: '',
    importError: '',
    previewError: '',
    suppressedStateErrorRevision: -1,
  };
}

export function assignReaderControlReplaceScopedError(
  errors: ReaderControlReplaceScopedErrors,
  layer: ReaderControlReplaceLayer,
  message: string,
  ruleId?: number,
  suppressedStateRevision: number = -1,
): ReaderControlReplaceScopedErrors {
  if (layer === 'editor') {
    return { ...errors, editorError: message, ruleError: undefined };
  }
  if (layer === 'delete') {
    return { ...errors, deleteError: message, ruleError: undefined };
  }
  if (layer === 'import-confirm') {
    return { ...errors, importError: message, ruleError: undefined };
  }
  if (layer === 'preview') {
    return { ...errors, previewError: message };
  }
  if (ruleId !== undefined) {
    return {
      ...errors,
      listError: '',
      ruleError: { ruleId, message },
      suppressedStateErrorRevision: suppressedStateRevision >= 0 ? suppressedStateRevision : errors.suppressedStateErrorRevision,
    };
  }
  return {
    ...errors,
    listError: message,
    ruleError: undefined,
  };
}

export function clearReaderControlReplaceScopedErrors(
  errors: ReaderControlReplaceScopedErrors,
  scope: ReaderControlReplaceLayer | 'all' | 'rule',
  suppressedStateRevision: number = -1,
): ReaderControlReplaceScopedErrors {
  if (scope === 'all') {
    return createReaderControlReplaceScopedErrors();
  }
  if (scope === 'rule') {
    return { ...errors, ruleError: undefined };
  }
  if (scope === '') {
    return { ...errors, listError: '', ruleError: undefined };
  }
  return {
    ...errors,
    editorError: scope === 'editor' ? '' : errors.editorError,
    deleteError: scope === 'delete' ? '' : errors.deleteError,
    importError: scope === 'import-confirm' ? '' : errors.importError,
    previewError: scope === 'preview' ? '' : errors.previewError,
    suppressedStateErrorRevision: suppressedStateRevision >= 0 ? suppressedStateRevision : errors.suppressedStateErrorRevision,
  };
}

export function ruleRowErrorMessage(errors: ReaderControlReplaceScopedErrors, ruleId: number): string {
  return errors.ruleError?.ruleId === ruleId ? errors.ruleError.message : '';
}

export function resolveReaderControlReplaceLayerStatus(
  layer: ReaderControlReplaceLayer,
  state: ReaderControlReplaceState,
  errors: ReaderControlReplaceScopedErrors,
  localPending: boolean,
  previewLoading: boolean,
  previewHasResult: boolean,
): ReaderControlReplaceLayerStatusView {
  const recoveryRequired = state.writeBlocked === true || state.writeUncertain || state.canonicalReloadRequired;
  if (layer === 'preview') {
    if (recoveryRequired) {
      return {
        visible: true,
        loading: localPending || previewLoading,
        message: state.errorMessage,
        actionKind: 'reload',
      };
    }
    if (previewLoading || (localPending && !previewHasResult)) {
      return { visible: true, loading: true, message: '正在生成当前章节预览…', actionKind: 'none' };
    }
    if (previewHasResult) {
      return { visible: false, loading: false, message: '', actionKind: 'none' };
    }
    return {
      visible: true,
      loading: false,
      message: errors.previewError || '当前章节预览失败，请重试',
      actionKind: 'preview-retry',
    };
  }
  if (layer !== '') {
    const layerError = layer === 'editor'
      ? errors.editorError
      : layer === 'delete' ? errors.deleteError : errors.importError;
    if (layerError.length > 0) {
      return {
        visible: true,
        loading: localPending,
        message: layerError,
        actionKind: state.writeBlocked === true || state.writeUncertain ? 'reload' : 'none',
      };
    }
    if (recoveryRequired) {
      return {
        visible: true,
        loading: localPending,
        message: state.errorMessage,
        actionKind: 'reload',
      };
    }
    return { visible: false, loading: false, message: '', actionKind: 'none' };
  }
  const canonicalError = recoveryRequired || errors.suppressedStateErrorRevision !== state.revision
    ? state.errorMessage
    : '';
  const listMessage = errors.listError || canonicalError || (state.status === 'loading' || state.status === 'idle'
    ? '规则载入中…'
    : state.rules.length === 0 ? '暂无替换规则' : '');
  const visible = listMessage.length > 0 || recoveryRequired;
  const actionKind = state.writeBlocked === true || state.writeUncertain ||
    state.status === 'error' || state.canonicalReloadRequired ? 'reload' : 'none';
  return {
    visible,
    loading: state.status === 'loading' || localPending,
    message: listMessage,
    actionKind,
  };
}
