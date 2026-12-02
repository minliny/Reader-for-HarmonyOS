import type { ReaderRecoveryView } from '../../../ui/feedback/ReaderRecoveryView';
import type { SettingsCacheCleanupSnapshot } from '../application/SettingsCacheCleanupOwner';
import type { SettingsOperationProjection } from '../application/SettingsOrchestrator';
import type { SettingsSelectField } from './SettingsSelectOverlay';

export interface SettingsPendingFeedbackProps {
  hasPendingSettings: boolean;
  settingsMessage: string;
  settingsGeneration: number;
  settingsRefreshing: boolean;
  settingsReadIdentity: string;
  settingsAcceptedIdentity: string;
  hasPendingAppearanceSave: boolean;
  appearanceView: ReaderRecoveryView;
  appearanceIdentity: string;
  appearanceGeneration: number;
  appearanceBusy: boolean;
  hasPendingNavigationAppearance: boolean;
  navigationGeneration: number;
  navigationSaving: boolean;
  hasPendingCleanup: boolean;
  cleanupMessage: string;
  cleanupGeneration: number;
  cleanupBusy: boolean;
  cleanupReadIdentity: string;
  cleanupContinueIdentity: string;
  hasPendingControlPlacement: boolean;
  controlPlacementTicket: string;
  controlPlacementPending: number;
  controlPlacementSaving: boolean;
}

export const EMPTY_SETTINGS_PENDING_FEEDBACK_PROPS: SettingsPendingFeedbackProps = {
  hasPendingSettings: false,
  settingsMessage: '',
  settingsGeneration: 0,
  settingsRefreshing: false,
  settingsReadIdentity: '',
  settingsAcceptedIdentity: '',
  hasPendingAppearanceSave: false,
  appearanceView: { message: '', visible: false, canRetry: false, generation: 0 },
  appearanceIdentity: '',
  appearanceGeneration: 0,
  appearanceBusy: false,
  hasPendingNavigationAppearance: false,
  navigationGeneration: 0,
  navigationSaving: false,
  hasPendingCleanup: false,
  cleanupMessage: '',
  cleanupGeneration: 0,
  cleanupBusy: false,
  cleanupReadIdentity: '',
  cleanupContinueIdentity: '',
  hasPendingControlPlacement: false,
  controlPlacementTicket: '',
  controlPlacementPending: 0,
  controlPlacementSaving: false,
};

export interface SettingsPendingFeedbackInput {
  temporaryBackIdentity: string;
  navigationGeneration: number;
  operation: SettingsOperationProjection;
  cacheCleanup: SettingsCacheCleanupSnapshot | undefined;
  recoveryView: ReaderRecoveryView;
  appearanceView: ReaderRecoveryView;
  appearanceIdentity: string;
  appearanceBusy: boolean;
  hasPendingNavigationAppearance: boolean;
  navigationSaving: boolean;
  hasPendingControlPlacement: boolean;
  controlPlacementHostIdentity: string;
  controlPlacementPending: number;
  controlPlacementSaving: boolean;
}

export function settingsBuildPendingFeedbackProps(input: SettingsPendingFeedbackInput): SettingsPendingFeedbackProps {
  const identities = settingsRecoveryActionIdentities(
    input.temporaryBackIdentity,
    input.recoveryView,
    input.operation,
    input.cacheCleanup,
  );
  return {
    hasPendingSettings: settingsHasPendingSettings(input.operation),
    settingsMessage: input.recoveryView.message,
    settingsGeneration: input.operation.receipt?.facts.generation ?? 0,
    settingsRefreshing: input.operation.receipt?.facts.fact === 'refreshing',
    settingsReadIdentity: settingsRecoveryIdentityFor(identities, 'read'),
    settingsAcceptedIdentity: settingsRecoveryIdentityFor(identities, 'accepted'),
    hasPendingAppearanceSave: input.appearanceView.visible,
    appearanceView: input.appearanceView,
    appearanceIdentity: input.appearanceIdentity,
    appearanceGeneration: input.appearanceView.generation,
    appearanceBusy: input.appearanceBusy,
    hasPendingNavigationAppearance: input.hasPendingNavigationAppearance,
    navigationGeneration: input.navigationGeneration,
    navigationSaving: input.navigationSaving,
    hasPendingCleanup: settingsHasPendingCleanup(input.cacheCleanup),
    cleanupMessage: input.cacheCleanup?.operation.message ?? '',
    cleanupGeneration: input.cacheCleanup?.operation.generation ?? 0,
    cleanupBusy: input.cacheCleanup?.busy === true,
    cleanupReadIdentity: settingsRecoveryIdentityFor(identities, 'cache-read'),
    cleanupContinueIdentity: settingsRecoveryIdentityFor(identities, 'cache-continue'),
    hasPendingControlPlacement: input.hasPendingControlPlacement,
    controlPlacementTicket: JSON.stringify([input.controlPlacementHostIdentity, `${input.controlPlacementPending}`]),
    controlPlacementPending: input.controlPlacementPending,
    controlPlacementSaving: input.controlPlacementSaving,
  };
}

export function settingsOperationFeedbackIdentity(operation: SettingsOperationProjection): string {
  return `${operation.receipt?.facts.generation ?? 0}:${operation.readFacts?.generation ?? 0}`;
}

export function settingsCacheFeedbackIdentity(cacheCleanup: SettingsCacheCleanupSnapshot | undefined): string {
  return `${cacheCleanup?.operation.generation ?? 0}:${cacheCleanup?.operation.fact ?? ''}:` +
    `${cacheCleanup?.busy === true ? 1 : 0}:${cacheCleanup?.operation.message ?? ''}`;
}

export function settingsHasPendingSettings(operation: SettingsOperationProjection): boolean {
  return operation.receipt?.receipt.confirmation === 'unknown' || operation.canRetryAccepted === true;
}

export function settingsHasPendingCleanup(cacheCleanup: SettingsCacheCleanupSnapshot | undefined): boolean {
  return cacheCleanup?.confirmation === 'unknown' || cacheCleanup?.canContinueOriginal === true ||
    cacheCleanup?.confirmation === 'confirmed' && cacheCleanup.operation.canRetry;
}

export function settingsRecoveryActionIdentities(
  temporaryBackIdentity: string,
  recovery: ReaderRecoveryView,
  operation: SettingsOperationProjection,
  cacheCleanup: SettingsCacheCleanupSnapshot | undefined,
): string[] {
  const identities: string[] = [];
  if (recovery.canRetry) identities.push(`${temporaryBackIdentity}\u0000read\u0000${recovery.generation}`);
  if (operation.canRetryAccepted === true && operation.receipt !== undefined) {
    identities.push(`${temporaryBackIdentity}\u0000accepted\u0000${operation.receipt.facts.generation}`);
  }
  if (cacheCleanup !== undefined && !cacheCleanup.busy && cacheCleanup.operation.canRetry) {
    identities.push(`${temporaryBackIdentity}\u0000cache-read\u0000${cacheCleanup.operation.generation}`);
  }
  if (cacheCleanup?.canContinueOriginal === true && !cacheCleanup.busy) {
    identities.push(`${temporaryBackIdentity}\u0000cache-continue\u0000${cacheCleanup.operation.generation}`);
  }
  return identities;
}

export function settingsRecoveryActionGeneration(identity: string): number {
  return Number(identity.slice(identity.lastIndexOf('\u0000') + 1));
}

export function settingsRecoveryActionKind(identity: string): string {
  return identity.split('\u0000')[1];
}

export function settingsRecoveryIdentityFor(
  identities: string[],
  kind: string,
): string {
  return identities.find((identity: string): boolean => settingsRecoveryActionKind(identity) === kind) ?? '';
}

export function settingsCapturedPendingAction(identity: string, index: number): string {
  return (JSON.parse(identity) as string[])[index];
}

export function settingsCacheActionLabel(cacheCleanup: SettingsCacheCleanupSnapshot | undefined): string {
  const report = cacheCleanup?.operation.value;
  return cacheCleanup?.confirmation === 'undispatched' ||
    (report?.scope === 'text' && report.cleanupError !== undefined) ? '重试' : '清理';
}

export function settingsCacheActionSummary(cacheCleanup: SettingsCacheCleanupSnapshot | undefined): string {
  return cacheCleanup?.busy === true ? '' : cacheCleanup?.operation.message ?? '';
}

export function settingsControlAlignmentLabel(value: string): string {
  return value === 'left' ? '左' : value === 'right' ? '右' : '居中';
}

export function settingsSelectOptions(key: SettingsSelectField): string[] {
  if (key === 'language') {
    return ['简体中文', '繁體中文', 'English', '日本語', '한국어'];
  }
  if (key === 'renderMode') {
    return ['效果优先', '性能优先'];
  }
  if (key === 'controlAlignment') {
    return ['左', '居中', '右'];
  }
  return ['书架', '发现', 'RSS', '设置'];
}
