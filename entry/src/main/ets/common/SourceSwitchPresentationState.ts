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
