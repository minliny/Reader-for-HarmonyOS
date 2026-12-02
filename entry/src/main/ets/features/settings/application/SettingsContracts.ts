export type SettingsSnapshot = {
  autoCheckUpdate: boolean;
  tapBottomScrollTop: boolean;
  reduceMotion: boolean;
  crashLog: boolean;
  /** Development-only layout guide. Kept in app preferences so it survives page recreation. */
  developerMode: boolean;
  /** Wide windows keep the left main-navigation rail instead of the bottom bar. */
  wideNavigationRail: boolean;
};

export type GeneralSettingsKey =
  | 'autoCheckUpdate'
  | 'tapBottomScrollTop'
  | 'reduceMotion'
  | 'crashLog'
  | 'developerMode'
  | 'wideNavigationRail';

export interface GeneralSettingsWriteFacts {
  acceptedRevision: number;
  savedRevision: number;
  pendingReconciliation: boolean;
  busy: boolean;
  action: string;
  accepted?: SettingsSnapshot;
  saved?: SettingsSnapshot;
}

export const DEFAULT_SNAPSHOT: SettingsSnapshot = {
  autoCheckUpdate: true,
  tapBottomScrollTop: true,
  reduceMotion: false,
  crashLog: true,
  developerMode: false,
  wideNavigationRail: false,
};

export function createDefaultSettingsSnapshot(): SettingsSnapshot {
  return { ...DEFAULT_SNAPSHOT };
}
