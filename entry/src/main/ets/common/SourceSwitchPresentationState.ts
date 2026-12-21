import type { SourceSwitchCandidate, SourceSwitchSweepProgress } from './SourceSwitchContracts';
import type { DiscoverySkippedSource } from './DiscoverySkippedSources';

/**
 * SourceSwitch overlay window state (Window State 7态, SS-SOURCE-SWITCH-01).
 * The seven states follow the Source Switch state contract. Candidate-state
 * geometry for both content kinds follows the selected 2026-10-06 demo
 * drawer; content-specific discovery and switch operations remain unchanged. The owning Host still drives real gateway transitions;
 * native visual acceptance is recorded separately from the selected demo.
 */
export interface SourceSwitchDiscoveringState {
  kind: 'discovering';
  sweep?: SourceSwitchSweepProgress;
}

export interface SourceSwitchCandidatesState {
  kind: 'candidates';
  candidates: SourceSwitchCandidate[];
  refreshing?: boolean;
  /** A qualified cache-only opening can show retained version-bound search timings. */
  allowCachedLatency?: boolean;
  sweep?: SourceSwitchSweepProgress;
  refreshError?: string;
  stopped?: boolean;
  /** Present only when Core reported skipped sources; omitted keeps legacy rendering. */
  skippedSources?: DiscoverySkippedSource[];
}

export interface SourceSwitchEmptyState {
  kind: 'empty';
  stopped?: boolean;
  /** Present only when every source was skipped or returned no matching candidate. */
  skippedSources?: DiscoverySkippedSource[];
}

export interface SourceSwitchDiscoveryErrorState {
  kind: 'discoveryError';
  message: string;
}

export interface SourceSwitchSwitchingState {
  kind: 'switching';
  targetSourceId: string;
}

export interface SourceSwitchSuccessState {
  kind: 'success';
}

export interface SourceSwitchFailureState {
  kind: 'failure';
  message: string;
  transactionId?: string;
  confirmation?: 'undispatched' | 'confirmed' | 'unknown';
  reconcile?: boolean;
}

export type SourceSwitchPanelState =
  | SourceSwitchDiscoveringState
  | SourceSwitchCandidatesState
  | SourceSwitchEmptyState
  | SourceSwitchDiscoveryErrorState
  | SourceSwitchSwitchingState
  | SourceSwitchSuccessState
  | SourceSwitchFailureState;

export function sourceSwitchCanRefreshDiscovery(state: SourceSwitchPanelState): boolean {
  if (state.kind === 'candidates') return state.refreshing !== true;
  if (state.kind === 'failure') {
    return state.reconcile !== true && state.confirmation !== 'unknown' && state.transactionId === undefined;
  }
  return state.kind === 'empty' || state.kind === 'discoveryError';
}

export type SourceSwitchActionKind = 'stop' | 'refresh' | 'retry' | 'none';
export type SourceSwitchRecoveryAction = 'refresh' | 'retry' | 'none';

export interface SourceSwitchActionFacts {
  readonly state: SourceSwitchPanelState;
  readonly rollbackInFlight?: boolean;
  readonly readbackFailed?: boolean;
  readonly pendingCommand?: boolean;
  readonly confirmation?: 'undispatched' | 'confirmed' | 'unknown';
}

export interface SourceSwitchActionDecision {
  readonly header: SourceSwitchActionKind;
  readonly headerLabel: string;
  readonly headerEnabled: boolean;
  readonly error: SourceSwitchRecoveryAction;
  readonly errorLabel: string;
  readonly errorEnabled: boolean;
}

export interface SourceSwitchActionCallbacks {
  readonly onStop: (scopeId: number) => void;
  readonly onRefresh: (scopeId: number) => void;
  readonly onRetry: (scopeId: number) => void;
}

/**
 * Single authoritative action policy for header and body controls.
 * Transaction recovery (readback failure, pending command, or unknown write)
 * must stay distinct from ordinary source discovery refresh.
 */
export function resolveSourceSwitchActions(facts: SourceSwitchActionFacts): SourceSwitchActionDecision {
  const state = facts.state;
  const rollbackInFlight = facts.rollbackInFlight === true;
  const readbackFailed = facts.readbackFailed === true;
  const pendingCommand = facts.pendingCommand === true;
  const confirmation = facts.confirmation;
  const unknown = confirmation === 'unknown';
  const recovery = readbackFailed || pendingCommand || unknown;
  const sweeping = state.kind === 'discovering' || (state.kind === 'candidates' && state.refreshing === true);

  let header: SourceSwitchActionKind = 'none';
  let headerLabel = '重查';
  let headerEnabled = false;
  if (state.kind === 'switching' || state.kind === 'success') {
    header = 'none';
  } else if (sweeping && !rollbackInFlight && !recovery) {
    header = 'stop';
    headerLabel = '停止';
    headerEnabled = true;
  } else if (rollbackInFlight || unknown || (sweeping && recovery)) {
    headerLabel = recovery || state.kind === 'failure' ? '重试' : '重查';
  } else if (readbackFailed || pendingCommand) {
    header = 'retry';
    headerLabel = '重试';
    headerEnabled = true;
  } else if (sourceSwitchCanRefreshDiscovery(state)) {
    header = 'refresh';
    headerLabel = '重查';
    headerEnabled = true;
  }

  let error: SourceSwitchRecoveryAction = 'none';
  let errorLabel = '';
  let errorEnabled = false;
  // An older pending transaction without an exact recovery path can still be rolled back.
  if (state.kind === 'failure' && (state.transactionId === undefined || state.reconcile === true || recovery)) {
    errorLabel = state.reconcile || unknown ? '核对结果' : '重试';
    if (!rollbackInFlight) {
      error = 'retry';
      errorEnabled = true;
    }
  } else if (state.kind === 'discoveryError') {
    errorLabel = unknown ? '核对结果' : '重试';
    if (!rollbackInFlight) {
      error = recovery ? 'retry' : 'refresh';
      errorEnabled = true;
    }
  } else if (state.kind === 'empty') {
    errorLabel = recovery ? (unknown ? '核对结果' : '重试') : '重查';
    if (!rollbackInFlight) {
      error = recovery ? 'retry' : 'refresh';
      errorEnabled = true;
    }
  }

  return { header, headerLabel, headerEnabled, error, errorLabel, errorEnabled };
}

export function dispatchSourceSwitchAction(
  action: SourceSwitchActionKind,
  scopeId: number,
  callbacks: SourceSwitchActionCallbacks,
): boolean {
  if (action === 'stop') { callbacks.onStop(scopeId); return true; }
  if (action === 'refresh') { callbacks.onRefresh(scopeId); return true; }
  if (action === 'retry') { callbacks.onRetry(scopeId); return true; }
  return false;
}

export interface SourceSwitchDiscoveryStateInput {
  candidates: SourceSwitchCandidate[];
  skippedSources?: readonly DiscoverySkippedSource[];
  refreshing: boolean;
  sweep?: SourceSwitchSweepProgress;
  refreshError?: string;
  allowCachedLatency?: boolean;
}

/**
 * Maps a discovery publication to the picker state. When skippedSources is
 * absent or empty the produced state object has exactly the legacy shape.
 */
export function sourceSwitchDiscoveryState(input: SourceSwitchDiscoveryStateInput): SourceSwitchPanelState {
  const skipped = input.skippedSources !== undefined && input.skippedSources.length > 0
    ? input.skippedSources.slice() : undefined;
  if (input.candidates.length > 0) {
    const state: SourceSwitchCandidatesState = {
      kind: 'candidates', candidates: input.candidates, refreshing: input.refreshing,
      sweep: input.sweep, refreshError: input.refreshError, allowCachedLatency: input.allowCachedLatency,
    };
    if (skipped !== undefined) state.skippedSources = skipped;
    return state;
  }
  if (input.refreshing) return { kind: 'discovering', sweep: input.sweep };
  if (input.refreshError !== undefined) return { kind: 'discoveryError', message: input.refreshError };
  const state: SourceSwitchEmptyState = { kind: 'empty' };
  if (skipped !== undefined) state.skippedSources = skipped;
  return state;
}
