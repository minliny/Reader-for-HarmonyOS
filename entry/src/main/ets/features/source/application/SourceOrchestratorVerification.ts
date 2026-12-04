import { ReaderUIVerificationProbe } from '../../../app/diagnostics/ReaderUIVerificationProbe';
import type { CommitConfirmationKind } from '../../../app/ReaderOperationFacts';
import {
  OFFLINE_DETECT_CORE_REASON,
  PUBLIC_OFFLINE_DETECT_SOURCE_URL,
  sourceVerificationOfflineDetectIdentity,
  sourceVerificationOpening,
  sourceVerificationRecoveryControl,
  sourceVerificationRowLoginControl,
  sourceVerificationToggleAnchor,
  type SourceOfflineDetectAdmission,
  type SourceToggleObservationIdentity,
  type SourceToggleSettledObservation,
  type SourceVerificationControl,
  type SourceVerificationOpening,
} from './SourceVerificationContracts';
import type { BookSource, SourceCheckOutcome } from '../../../common/SourceContracts';
import type {
  SourceCheckCapture,
  SourceManagementProjection,
  SourceReadRetryObservation,
} from './SourceOrchestratorTypes';

let offlineDetectVerificationSequence: number = 0;
let sourceControlVerificationSequence: number = 0;

export function observeSourceReadRetry(
  projection: SourceManagementProjection,
  sourceCount: number,
  phase: 'started' | 'settled',
  failedReadGeneration: number,
  startedReadGeneration: number,
): void {
  if (!ReaderUIVerificationProbe.enabled()) return;
  const read = projection.readFacts;
  if (read === undefined || (phase === 'settled' && read.generation <= startedReadGeneration)) return;
  const observation: SourceReadRetryObservation = {
    phase,
    failedReadGeneration,
    startedReadGeneration,
    readGeneration: read.generation,
    readFact: read.fact,
    count: sourceCount,
  };
  ReaderUIVerificationProbe.emit('source.read-retry', 'business', observation);
}

export function emitSourceControlAdmission(owner: SourceVerificationOpening, admitted: SourceVerificationControl): void {
  ReaderUIVerificationProbe.emit('source.control-action', 'business', {
    phase: 'admitted',
    owner,
    branch: admitted.branch,
    control: admitted.control,
    generation: admitted.generation,
    blocked: admitted.blocked,
    canContinue: admitted.canContinue,
    sourceAnchor: admitted.sourceAnchor,
    loginEligible: admitted.loginEligible,
    sequence: ++sourceControlVerificationSequence,
  });
}

export function observeSourceRecoveryControl(
  presentationIdentity: string | undefined,
  projection: SourceManagementProjection,
  control: 'reconcile' | 'continue',
  generation: number,
): void {
  try {
    if (!ReaderUIVerificationProbe.enabled()) return;
    const owner = sourceVerificationOpening(presentationIdentity ?? '');
    const original = projection.original;
    const receipt = projection.receipt;
    const admitted = sourceVerificationRecoveryControl(
      control,
      generation,
      original === undefined ? undefined : {
        blocked: original.blocked,
        generation: original.generation,
        operationId: original.operationId,
        canRetryOriginal: original.canRetryOriginal,
        busy: original.busy,
      },
      receipt === undefined ? undefined : {
        confirmation: receipt.receipt.confirmation,
        generation: receipt.facts.generation,
        canRetry: receipt.facts.canRetry,
      },
    );
    if (owner === undefined || admitted === undefined) return;
    emitSourceControlAdmission(owner, admitted);
  } catch (_) {
    // Verification never participates in the normal recovery command.
  }
}

export function observeSourceToggleAdmission(
  presentationIdentity: string | undefined,
  sources: BookSource[],
  id: string,
  requestedEnabled: boolean,
  toggleSeq: number,
): SourceToggleObservationIdentity | undefined {
  try {
    if (!ReaderUIVerificationProbe.enabled()) return undefined;
    const owner = sourceVerificationOpening(presentationIdentity ?? '');
    if (owner === undefined) return undefined;
    const source = sources.find((candidate: BookSource): boolean => candidate.sourceId === id);
    const anchor = sourceVerificationToggleAnchor(source);
    if (anchor === 0) return undefined;
    const observation: SourceToggleObservationIdentity = { owner, anchor, toggleSeq, requestedEnabled };
    ReaderUIVerificationProbe.emit('source.toggle', 'business', {
      phase: 'admitted',
      owner: observation.owner,
      anchor: observation.anchor,
      toggleSeq: observation.toggleSeq,
      requestedEnabled: observation.requestedEnabled,
    });
    return observation;
  } catch (_) {
    // Verification must never affect whether the normal input is admitted.
    return undefined;
  }
}

export function observeSourceToggleSettled(
  observation: SourceToggleObservationIdentity,
  id: string,
  confirmation: CommitConfirmationKind,
  readback: 'failed' | 'succeeded',
  freshSources?: BookSource[],
): void {
  try {
    const rows = freshSources?.filter((source: BookSource): boolean => source.sourceId === id) ?? [];
    const observed = rows.length === 1 && sourceVerificationToggleAnchor(rows[0]) === observation.anchor ? rows[0] : undefined;
    const settled: SourceToggleSettledObservation = {
      phase: 'settled',
      owner: observation.owner,
      anchor: observation.anchor,
      toggleSeq: observation.toggleSeq,
      requestedEnabled: observation.requestedEnabled,
      confirmation,
      readback,
      observedEnabled: observed?.enabled,
    };
    ReaderUIVerificationProbe.emit('source.toggle', 'business', settled);
  } catch (_) {
    // An incomplete probe is independent of the original write and read-back.
  }
}

export function observeOfflineDetectAdmission(
  capture: SourceCheckCapture,
  presentationIdentity: string | undefined,
  projection: SourceManagementProjection,
  sources: BookSource[],
): void {
  try {
    if (capture.sourceId !== PUBLIC_OFFLINE_DETECT_SOURCE_URL || !ReaderUIVerificationProbe.enabled()) return;
    const read = projection.readFacts;
    if (read?.fact !== 'current') return;
    const source = sources.find((candidate: BookSource): boolean => candidate.sourceId === capture.sourceId);
    const identity = sourceVerificationOfflineDetectIdentity(
      source,
      sourceVerificationOpening(presentationIdentity ?? ''),
      read.generation,
    );
    if (identity === undefined) return;
    const admitted: SourceOfflineDetectAdmission = {
      owner: identity.owner,
      anchor: identity.anchor,
      readGeneration: identity.readGeneration,
      definition: identity.definition,
      reportVersion: identity.reportVersion,
      sequence: ++offlineDetectVerificationSequence,
    };
    capture.offlineDetect = admitted;
    ReaderUIVerificationProbe.emit('source.row-detect', 'business', {
      phase: 'admitted',
      owner: admitted.owner,
      anchor: admitted.anchor,
      readGeneration: admitted.readGeneration,
      definition: admitted.definition,
      reportVersion: admitted.reportVersion,
      sequence: admitted.sequence,
    });
  } catch (_) {
    // Verification is observational for the normal admitted command.
  }
}

export function observeOfflineDetectResult(
  capture: SourceCheckCapture,
  outcome: SourceCheckOutcome,
  isCurrentCheck: boolean,
): void {
  try {
    const admission = capture.offlineDetect;
    const report = outcome.report;
    if (admission === undefined || report === undefined || !isCurrentCheck) return;
    const l1 = report.steps[0];
    const l2 = report.steps[1];
    ReaderUIVerificationProbe.emit('source.row-detect', 'business', {
      phase: 'settled',
      owner: admission.owner,
      anchor: admission.anchor,
      readGeneration: admission.readGeneration,
      definition: admission.definition,
      sequence: admission.sequence,
      reportVersion: report.version,
      mode: report.mode,
      available: outcome.available,
      requestedLevels: outcome.requestedLevels ?? [],
      levelsPassed: outcome.levelsPassed,
      l1: l1.status,
      l2: l2.status,
      l1Executed: l1.executed,
      l2Executed: l2.executed,
      reason: outcome.failureReason === OFFLINE_DETECT_CORE_REASON ? 'missing-search-url' : 'other',
      hostEvidenceCount: outcome.hostEvidenceCount,
    });
  } catch (_) {
    // The validated production report and row projection are already committed.
  }
}

export function observeSourceRowLoginControl(
  presentationIdentity: string | undefined,
  source: BookSource,
  loginUrl: string,
  originalBlocked: boolean,
  confirmation?: CommitConfirmationKind,
): void {
  try {
    if (!ReaderUIVerificationProbe.enabled()) return;
    const owner = sourceVerificationOpening(presentationIdentity ?? '');
    const admitted = sourceVerificationRowLoginControl(source, loginUrl, originalBlocked, confirmation);
    if (owner === undefined || admitted === undefined) return;
    emitSourceControlAdmission(owner, admitted);
  } catch (_) {
    // The source owner opens the same normal page regardless of observation.
  }
}
