export interface SettingsBackBusyState {
  readonly saving: boolean;
  readonly localBusy: boolean;
  readonly remoteBusy: boolean;
  readonly webdavBusy?: boolean;
}

/** System Back must stay inside Settings while any admitted write or child
 * page operation still owns a result. Returning false would let the route
 * owner exit and interrupt the operation. */
export function settingsBackMustConsume(state: SettingsBackBusyState, remoteBack?: () => boolean): boolean {
  return state.saving || state.localBusy || state.webdavBusy === true || remoteBack?.() === true || state.remoteBusy;
}

export function settingsBackGestureBlocked(state: SettingsBackBusyState, remoteRequestPending: boolean): boolean {
  return settingsBackMustConsume({ ...state, remoteBusy: remoteRequestPending });
}
