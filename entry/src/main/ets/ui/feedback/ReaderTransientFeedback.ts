export const READER_TRANSIENT_TOAST_STORAGE_KEY: string = 'readerTransientToast';
export const READER_TRANSIENT_HOST_STORAGE_KEY: string = 'readerTransientHost';
export const READER_TRANSIENT_TOAST_REVISION_KEY: string = 'readerTransientToastRevision';

/** Shared display windows for short feedback. Routine receipts use brief;
 * route/recovery facts with more text keep the extended reading beat. */
export const READER_FEEDBACK_BRIEF_MS: 2000 = 2000;
export const READER_FEEDBACK_EXTENDED_MS: 2200 = 2200;
export const READER_FEEDBACK_ACTION_MS: 5000 = 5000;
export const READER_FEEDBACK_ACTION_LONG_MS: 6000 = 6000;
/** Repeated facts from the same owner inside this window are deduplicated. */
export const READER_FEEDBACK_DEDUPE_MS: 2000 = 2000;

export interface ReaderTransientAction {
  readonly label: string;
  readonly onAction: () => void;
}

interface ReaderTransientActionRegistration {
  readonly generation: number;
  readonly label: string;
  readonly onAction: () => void;
  readonly expiresAt: number;
  readonly windowId?: number;
}

interface ReaderTransientHostRegistration { id: number; priority: number; windowId: number | undefined; }
interface ReaderTransientFeedbackRegistryState {
  nextHostId: number;
  hosts: ReaderTransientHostRegistration[];
  announcedGenerations: Map<string, number>;
  nextToastGeneration: number;
  toastRevision: number;
  windowToastStates: Map<string, ReaderTransientToastState>;
  windowTextRegistrations: Map<string, ReaderTransientTextRegistration>;
  windowActionRegistrations: Map<string, ReaderTransientActionRegistration>;
  hostPublishedKeys: Map<string, string>;
  hostPublishedAts: Map<string, number>;
  sourceActionHandlers: Set<ReaderSourceActionHandler>;
}
type ReaderSourceActionHandler = (action: string, sourceId: string | undefined) => boolean;
const feedbackRegistry: ReaderTransientFeedbackRegistryState = {
  nextHostId: 0,
  hosts: [],
  announcedGenerations: new Map<string, number>(),
  nextToastGeneration: 0,
  toastRevision: 0,
  windowToastStates: new Map<string, ReaderTransientToastState>(),
  windowTextRegistrations: new Map<string, ReaderTransientTextRegistration>(),
  windowActionRegistrations: new Map<string, ReaderTransientActionRegistration>(),
  hostPublishedKeys: new Map<string, string>(),
  hostPublishedAts: new Map<string, number>(),
  sourceActionHandlers: new Set<ReaderSourceActionHandler>(),
};

export interface ReaderTransientTextObserver {
  // Native Text options pass through to the ETS toast without interpretation.
  readonly textOptions: (message: string) => Object | undefined;
  readonly onPublished: (generation: number, durationMs: number) => void;
  readonly onLayout: (generation: number, hostId: number, durationMs: number) => boolean;
  readonly onRetired: (generation: number, durationMs: number) => void;
}

interface ReaderTransientTextRegistration {
  readonly generation: number;
  readonly durationMs: number;
  readonly observer: ReaderTransientTextObserver;
  readonly windowId?: number;
}

function toastBucketKey(windowId?: number): string {
  return windowId === undefined ? 'default' : String(windowId);
}

function allocateToastGeneration(): number {
  const storageCurrent = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
  const seeded = storageCurrent !== undefined && Number.isSafeInteger(storageCurrent.generation)
    ? storageCurrent.generation
    : 0;
  feedbackRegistry.nextToastGeneration = Math.max(feedbackRegistry.nextToastGeneration, seeded) + 1;
  return feedbackRegistry.nextToastGeneration;
}

function bumpToastRevision(): void {
  feedbackRegistry.toastRevision += 1;
  AppStorage.setOrCreate<number>(READER_TRANSIENT_TOAST_REVISION_KEY, feedbackRegistry.toastRevision);
}

export function readReaderTransientToastForWindow(windowId?: number): ReaderTransientToastState {
  const state = feedbackRegistry.windowToastStates.get(toastBucketKey(windowId));
  return state !== undefined ? state : createReaderTransientToastState();
}

export function registerReaderSourceActionHandler(handler: ReaderSourceActionHandler): () => void {
  feedbackRegistry.sourceActionHandlers.add(handler);
  return (): void => { feedbackRegistry.sourceActionHandlers.delete(handler); };
}

export function publishReaderSourceActionFromHost(action: string, sourceId: string | undefined): boolean {
  for (const handler of feedbackRegistry.sourceActionHandlers) {
    try { if (handler(action, sourceId)) return true; } catch (_) { /* A failing handler falls through to the next registered handler (module is also loaded by Node host tests, so no hilog). */ }
  }
  return false;
}

function resolveHostById(hostId: number): ReaderTransientHostRegistration | undefined {
  return feedbackRegistry.hosts.find((host: ReaderTransientHostRegistration): boolean => host.id === hostId);
}

/** Returns the highest-priority host registered strictly for the given windowId (undefined matches only undefined). */
export function resolveActiveHostIdForWindow(windowId?: number): number {
  let active: ReaderTransientHostRegistration | undefined = undefined;
  feedbackRegistry.hosts.forEach((host: ReaderTransientHostRegistration): void => {
    if (host.windowId !== windowId) return;
    if (active === undefined || host.priority >= active.priority) active = host;
  });
  return active?.id ?? 0;
}

/** Authorizes rendering, announcing, text observation, and action execution strictly inside the owning window. */
export function isReaderTransientHostAuthorized(
  hostId: number,
  toast: ReaderTransientToastState | undefined,
): boolean {
  if (hostId <= 0 || toast?.visible !== true) return false;
  const host = resolveHostById(hostId);
  if (host === undefined) return false;
  if (host.windowId !== toast.windowId) return false;
  return resolveActiveHostIdForWindow(toast.windowId) === hostId;
}

function readWindowIdFromContext(contextValue: Object): number | undefined {
  try {
    const candidate = contextValue as { getWindowId?: () => number };
    if (typeof candidate.getWindowId === 'function') {
      const id = candidate.getWindowId();
      return typeof id === 'number' && Number.isFinite(id) ? id : undefined;
    }
  } catch (_) {
    /* Detached/mock UIContext without getWindowId falls back to undefined. */
  }
  return undefined;
}

export function readerTransientTextObserver(generation: number, hostId: number): ReaderTransientTextObserver | undefined {
  if (hostId <= 0) return undefined;
  const host = resolveHostById(hostId);
  if (host === undefined) return undefined;
  const registration = feedbackRegistry.windowTextRegistrations.get(toastBucketKey(host.windowId));
  if (registration === undefined || registration.generation !== generation) return undefined;
  const toast = readReaderTransientToastForWindow(host.windowId);
  if (toast.visible !== true || toast.generation !== generation ||
    !isReaderTransientHostAuthorized(hostId, toast) ||
    host.windowId !== registration.windowId ||
    AppStorage.get<boolean>('readerAppForeground') === false) return undefined;
  return registration.observer;
}

function notifyTransientTextRetired(registration: ReaderTransientTextRegistration | undefined): void {
  if (registration === undefined) return;
  try { registration.observer.onRetired(registration.generation, registration.durationMs); } catch (_) { /* Retirement observer is diagnostic; its failure must not affect the toast. */ }
}

/** Claims one announcement attempt across every foreground presentation host. */
export function claimReaderTransientAnnouncement(hostId: number, generation: number): string | undefined {
  if (hostId <= 0) return undefined;
  const host = resolveHostById(hostId);
  if (host === undefined) return undefined;
  const current = readReaderTransientToastForWindow(host.windowId);
  const bucketKey = toastBucketKey(host.windowId);
  const announcedGeneration = feedbackRegistry.announcedGenerations.get(bucketKey) ?? -1;
  if (!isReaderTransientHostAuthorized(hostId, current) ||
    AppStorage.get<boolean>('readerAppForeground') === false || current.visible !== true ||
    !Number.isSafeInteger(generation) || generation <= announcedGeneration || current.generation !== generation ||
    current.message.trim().length === 0) return undefined;
  feedbackRegistry.announcedGenerations.set(bucketKey, generation);
  const title = current.title.trim();
  return title.length > 0 ? `${title}。${current.message.trim()}` : current.message.trim();
}

function syncPublishedActiveHost(preferredWindowId?: number): void {
  const id = preferredWindowId !== undefined
    ? resolveActiveHostIdForWindow(preferredWindowId)
    : resolveActiveHostIdForWindow(undefined);
  if ((AppStorage.get<number>(READER_TRANSIENT_HOST_STORAGE_KEY) ?? 0) !== id) {
    AppStorage.setOrCreate<number>(READER_TRANSIENT_HOST_STORAGE_KEY, id);
  }
}

function clearWindowScopedRegistrations(windowId?: number): void {
  const key = toastBucketKey(windowId);
  feedbackRegistry.windowActionRegistrations.delete(key);
  const retired = feedbackRegistry.windowTextRegistrations.get(key);
  if (retired !== undefined) {
    feedbackRegistry.windowTextRegistrations.delete(key);
    notifyTransientTextRetired(retired);
  }
}

function handleWindowHostTransition(affectedWindowId: number | undefined, prevWindowActive: number, nextWindowActive: number): void {
  const toast = readReaderTransientToastForWindow(affectedWindowId);
  if (nextWindowActive === 0) {
    if (toast.visible === true) {
      retireReaderTransientToast(toast.generation);
    }
    clearWindowScopedRegistrations(affectedWindowId);
  } else if (toast.visible === true && prevWindowActive > 0 && prevWindowActive !== nextWindowActive) {
    retireReaderTransientToast(toast.generation);
  }
  syncPublishedActiveHost(affectedWindowId);
}

export function registerReaderTransientHost(priority: number, windowId?: number): number {
  const prevWindowActive = resolveActiveHostIdForWindow(windowId);
  const id = ++feedbackRegistry.nextHostId;
  feedbackRegistry.hosts.push({ id, priority, windowId });
  const nextWindowActive = resolveActiveHostIdForWindow(windowId);
  handleWindowHostTransition(windowId, prevWindowActive, nextWindowActive);
  return id;
}

export function unregisterReaderTransientHost(id: number): void {
  const index = feedbackRegistry.hosts.findIndex((host: ReaderTransientHostRegistration): boolean => host.id === id);
  if (index < 0) return;
  const removed = feedbackRegistry.hosts[index];
  const prevWindowActive = resolveActiveHostIdForWindow(removed.windowId);
  feedbackRegistry.hosts.splice(index, 1);
  const nextWindowActive = resolveActiveHostIdForWindow(removed.windowId);
  handleWindowHostTransition(removed.windowId, prevWindowActive, nextWindowActive);
}

export function retireReaderTransientToast(generation: number): void {
  let matchedKey: string | undefined;
  let current: ReaderTransientToastState | undefined;
  feedbackRegistry.windowToastStates.forEach((state: ReaderTransientToastState, key: string): void => {
    if (state.generation === generation) {
      matchedKey = key;
      current = state;
    }
  });
  if (matchedKey === undefined || current === undefined) return;
  const retiredState: ReaderTransientToastState = {
    visible: false, generation: current.generation, title: current.title, message: current.message,
    duration: current.duration, key: current.key, tone: current.tone,
    mark: current.mark ?? '', actionLabel: '', windowId: current.windowId,
  };
  feedbackRegistry.windowToastStates.set(matchedKey, retiredState);
  const storageCurrent = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
  if (storageCurrent?.generation === generation) {
    AppStorage.setOrCreate<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY, retiredState);
  }
  const actionReg = feedbackRegistry.windowActionRegistrations.get(matchedKey);
  if (actionReg?.generation === generation) {
    feedbackRegistry.windowActionRegistrations.delete(matchedKey);
  }
  const textReg = feedbackRegistry.windowTextRegistrations.get(matchedKey);
  if (textReg?.generation === generation) {
    feedbackRegistry.windowTextRegistrations.delete(matchedKey);
    notifyTransientTextRetired(textReg);
  }
  bumpToastRevision();
}

export function invokeReaderTransientAction(generation: number, hostId: number): boolean {
  if (hostId <= 0) return false;
  const host = resolveHostById(hostId);
  if (host === undefined) return false;
  const key = toastBucketKey(host.windowId);
  const registration = feedbackRegistry.windowActionRegistrations.get(key);
  if (registration === undefined || registration.generation !== generation) return false;
  const current = readReaderTransientToastForWindow(host.windowId);
  if (current.visible !== true || current.generation !== generation ||
    !isReaderTransientHostAuthorized(hostId, current) ||
    host.windowId !== registration.windowId ||
    AppStorage.get<boolean>('readerAppForeground') === false) return false;
  feedbackRegistry.windowActionRegistrations.delete(key);
  retireReaderTransientToast(generation);
  try {
    registration.onAction();
  } catch (_) {
    // Owner callback errors are handled by the owner and must not crash the toast host.
  }
  return true;
}


/** State published by the domain-neutral short-feedback adapter. The visual
 * host owns rendering and dismissal; owners only publish a fact and retain
 * their existing operation authority. */
export interface ReaderTransientToastState {
  visible: boolean;
  generation: number;
  title: string;
  message: string;
  duration: number;
  key: string;
  tone: 'info' | 'success' | 'error';
  mark?: string;
  actionLabel?: string;
  windowId?: number;
}

export function createReaderTransientToastState(): ReaderTransientToastState {
  return {
    visible: false,
    generation: 0,
    title: '',
    message: '',
    duration: READER_FEEDBACK_BRIEF_MS,
    key: '',
    tone: 'info',
    mark: '',
    actionLabel: '',
  };
}

/** Publish a bounded Core/Host feedback intent without requiring a mounted
 * UIContext. The normal page owners still use ReaderTransientFeedback.show.
 * This adapter is intentionally message-only and does not own navigation or
 * refresh work. */
function isProtectedActionToastActive(now: number, windowId?: number): boolean {
  const key = toastBucketKey(windowId);
  const registration = feedbackRegistry.windowActionRegistrations.get(key);
  if (registration === undefined || now >= registration.expiresAt) return false;
  const current = readReaderTransientToastForWindow(windowId);
  return current.visible === true &&
    current.generation === registration.generation &&
    (current.actionLabel?.trim().length ?? 0) > 0;
}

export function publishReaderTransientFeedbackFromHost(message: string, duration: 2000 | 2200,
  key: string = message, windowId?: number): boolean {
  try {
    if (AppStorage.get<boolean>('readerAppForeground') === false) return false;
    const normalized = message.trim();
    if (normalized.length === 0 || normalized.length > 4096) return false;
    const now = Date.now();
    if (isProtectedActionToastActive(now, windowId)) return false;
    const bucketKey = toastBucketKey(windowId);
    const lastHostKey = feedbackRegistry.hostPublishedKeys.get(bucketKey) ?? '';
    const lastHostAt = feedbackRegistry.hostPublishedAts.get(bucketKey) ?? -1;
    if (lastHostKey === key && now >= lastHostAt && now - lastHostAt < READER_FEEDBACK_DEDUPE_MS) return false;
    const generation = allocateToastGeneration();
    const previousText = feedbackRegistry.windowTextRegistrations.get(bucketKey);
    const previousAction = feedbackRegistry.windowActionRegistrations.get(bucketKey);
    const previousState = feedbackRegistry.windowToastStates.get(bucketKey);
    feedbackRegistry.windowTextRegistrations.delete(bucketKey);
    feedbackRegistry.windowActionRegistrations.delete(bucketKey);
    const nextState: ReaderTransientToastState = {
      visible: true, generation, title: '', message: normalized, duration, key, tone: 'info',
      mark: '', actionLabel: '', windowId,
    };
    feedbackRegistry.windowToastStates.set(bucketKey, nextState);
    try {
      AppStorage.setOrCreate<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY, nextState);
    } catch (error) {
      if (previousText !== undefined) feedbackRegistry.windowTextRegistrations.set(bucketKey, previousText);
      if (previousAction !== undefined) feedbackRegistry.windowActionRegistrations.set(bucketKey, previousAction);
      if (previousState !== undefined) feedbackRegistry.windowToastStates.set(bucketKey, previousState);
      else feedbackRegistry.windowToastStates.delete(bucketKey);
      throw error;
    }
    feedbackRegistry.hostPublishedKeys.set(bucketKey, key);
    feedbackRegistry.hostPublishedAts.set(bucketKey, now);
    syncPublishedActiveHost(windowId);
    bumpToastRevision();
    if (previousText !== undefined) {
      const published = readReaderTransientToastForWindow(windowId);
      if (published.visible === true && published.generation === generation) {
        notifyTransientTextRetired(previousText);
      }
    }
    return true;
  } catch (_) { return false; }
}

export interface ReaderTransientFeedbackOptions {
  message: string;
  duration?: 2000 | 2200 | 5000 | 6000;
  key?: string;
  dedupeMs?: number;
  /** Optional title for a fact with a useful secondary detail. */
  title?: string;
  tone?: 'info' | 'success' | 'error';
  mark?: string;
  action?: ReaderTransientAction;
  textObserver?: ReaderTransientTextObserver;
  windowId?: number;
}

/** One mounted host's short feedback. Domain owners retain completion, retry
 * and navigation authority. This adapter neither queues nor persists work. */
export class ReaderTransientFeedback {
  private lastKey: string = '';
  private lastShownAt: number = -1;
  private lastPublishedGeneration: number = -1;

  show(context: () => Object, options: ReaderTransientFeedbackOptions, isCurrent: () => boolean): boolean {
    try {
      if (AppStorage.get<boolean>('readerAppForeground') === false ||
        !isCurrent() || options.message.trim().length === 0) return false;
      const now = Date.now();
      const key = options.key ?? options.message;
      const dedupeMs = options.dedupeMs ?? READER_FEEDBACK_DEDUPE_MS;
      if (this.lastKey === key && now >= this.lastShownAt && now - this.lastShownAt < dedupeMs) return false;
      // Validate the mounted owner context before publishing to the root host.
      // No platform prompt API is used by this adapter.
      const contextValue = context();
      const windowId = options.windowId ?? readWindowIdFromContext(contextValue);
      if (AppStorage.get<boolean>('readerAppForeground') === false || !isCurrent()) return false;
      const bucketKey = toastBucketKey(windowId);
      const generation = allocateToastGeneration();
      const actionLabel = options.action?.label.trim() ?? '';
      const tone = options.tone ?? 'info';
      if (actionLabel.length === 0 && tone !== 'error' && isProtectedActionToastActive(now, windowId)) return false;
      const duration = options.duration ?? (actionLabel.length > 0 ? READER_FEEDBACK_ACTION_MS : READER_FEEDBACK_BRIEF_MS);
      const previousText = feedbackRegistry.windowTextRegistrations.get(bucketKey);
      const previousAction = feedbackRegistry.windowActionRegistrations.get(bucketKey);
      const previousState = feedbackRegistry.windowToastStates.get(bucketKey);
      const registration: ReaderTransientTextRegistration | undefined = options.textObserver === undefined ? undefined :
        { generation, durationMs: duration, observer: options.textObserver, windowId };
      const actionRegistration: ReaderTransientActionRegistration | undefined =
        actionLabel.length > 0 && options.action !== undefined
          ? { generation, label: actionLabel, onAction: options.action.onAction, expiresAt: now + duration, windowId }
          : undefined;
      if (registration !== undefined) feedbackRegistry.windowTextRegistrations.set(bucketKey, registration);
      else feedbackRegistry.windowTextRegistrations.delete(bucketKey);
      if (actionRegistration !== undefined) feedbackRegistry.windowActionRegistrations.set(bucketKey, actionRegistration);
      else feedbackRegistry.windowActionRegistrations.delete(bucketKey);
      const nextState: ReaderTransientToastState = {
        visible: true,
        generation,
        title: options.title?.trim() ?? '',
        message: options.message.trim(),
        duration,
        key,
        tone: options.tone ?? 'info',
        mark: options.mark?.trim() ?? '',
        actionLabel,
        windowId,
      };
      feedbackRegistry.windowToastStates.set(bucketKey, nextState);
      try {
        AppStorage.setOrCreate<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY, nextState);
      } catch (error) {
        if (feedbackRegistry.windowTextRegistrations.get(bucketKey) === registration) {
          if (previousText !== undefined) feedbackRegistry.windowTextRegistrations.set(bucketKey, previousText);
          else feedbackRegistry.windowTextRegistrations.delete(bucketKey);
        }
        if (feedbackRegistry.windowActionRegistrations.get(bucketKey) === actionRegistration) {
          if (previousAction !== undefined) feedbackRegistry.windowActionRegistrations.set(bucketKey, previousAction);
          else feedbackRegistry.windowActionRegistrations.delete(bucketKey);
        }
        if (previousState !== undefined) feedbackRegistry.windowToastStates.set(bucketKey, previousState);
        else feedbackRegistry.windowToastStates.delete(bucketKey);
        throw error;
      }
      this.lastKey = key;
      this.lastShownAt = now;
      this.lastPublishedGeneration = generation;
      syncPublishedActiveHost(windowId);
      bumpToastRevision();
      if (registration !== undefined || previousText !== undefined) {
        try {
          const published = readReaderTransientToastForWindow(windowId);
          if (published.visible === true && published.generation === generation) {
            notifyTransientTextRetired(previousText);
            if (registration !== undefined && feedbackRegistry.windowTextRegistrations.get(bucketKey) === registration) {
              registration.observer.onPublished(generation, duration);
            }
          }
        } catch (_) { /* Publication observers are diagnostic; the toast is already published. */ }
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  reset(): void {
    // Retire only this adapter's currently published fact. Several mounted
    // owners can share the root host during route transitions; one owner's
    // teardown must not dismiss a newer generation from another owner.
    try { retireReaderTransientToast(this.lastPublishedGeneration); }
    catch (_) { /* Cleanup cannot interfere with the domain teardown. */ }
    this.lastKey = '';
    this.lastShownAt = -1;
    this.lastPublishedGeneration = -1;
  }
}
