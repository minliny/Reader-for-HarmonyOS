export interface SettingsBackBusyState {
  readonly saving: boolean;
  readonly localBusy: boolean;
  readonly remoteBusy: boolean;
  readonly webdavBusy?: boolean;
  readonly remoteAbortable?: boolean;
}

/** System Back must stay inside Settings while any admitted write or child
 * page operation still owns a result. Returning false would let the route
 * owner exit and interrupt the operation. */
export function settingsBackMustConsume(
  state: SettingsBackBusyState,
  remoteBack?: () => boolean,
  readRemoteBusy?: () => boolean,
): boolean {
  if (state.saving || state.localBusy || state.webdavBusy === true) return true;
  if (remoteBack?.() === true) return true;
  return readRemoteBusy !== undefined ? readRemoteBusy() : state.remoteBusy;
}

export function settingsBackGestureBlocked(state: SettingsBackBusyState, remoteRequestPending: boolean): boolean {
  const effectiveRemoteBusy = state.remoteAbortable === true ? false : remoteRequestPending;
  return settingsBackMustConsume({ ...state, remoteBusy: effectiveRemoteBusy });
}
