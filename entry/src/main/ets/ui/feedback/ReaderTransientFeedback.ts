export const READER_TRANSIENT_TOAST_STORAGE_KEY: string = 'readerTransientToast';
export const READER_TRANSIENT_HOST_STORAGE_KEY: string = 'readerTransientHost';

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
}

interface ReaderTransientHostRegistration { id: number; priority: number; windowId: number | undefined; }
let nextHostId: number = 0;
const transientHosts: ReaderTransientHostRegistration[] = [];
let announcedGeneration: number = -1;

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
}

// The optional observer belongs to one published generation and stays outside AppStorage.
let transientTextRegistration: ReaderTransientTextRegistration | undefined;
let transientActionRegistration: ReaderTransientActionRegistration | undefined;
let hostPublishedKey: string = '';
let hostPublishedAt: number = -1;
type ReaderSourceActionHandler = (action: string, sourceId: string | undefined) => boolean;
const sourceActionHandlers: Set<ReaderSourceActionHandler> = new Set<ReaderSourceActionHandler>();

export function registerReaderSourceActionHandler(handler: ReaderSourceActionHandler): () => void {
  sourceActionHandlers.add(handler);
  return (): void => { sourceActionHandlers.delete(handler); };
}

export function publishReaderSourceActionFromHost(action: string, sourceId: string | undefined): boolean {
  for (const handler of sourceActionHandlers) {
    try { if (handler(action, sourceId)) return true; } catch (_) { /* A failing handler falls through to the next registered handler (module is also loaded by Node host tests, so no hilog). */ }
  }
  return false;
}

export function readerTransientTextObserver(generation: number, hostId: number): ReaderTransientTextObserver | undefined {
  const registration = transientTextRegistration;
  if (registration === undefined || registration.generation !== generation || hostId <= 0) return undefined;
  const toast = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
  if (toast?.visible !== true || toast.generation !== generation ||
    AppStorage.get<number>(READER_TRANSIENT_HOST_STORAGE_KEY) !== hostId ||
    AppStorage.get<boolean>('readerAppForeground') === false) return undefined;
  return registration.observer;
}

function notifyTransientTextRetired(registration: ReaderTransientTextRegistration | undefined): void {
  if (registration === undefined) return;
  try { registration.observer.onRetired(registration.generation, registration.durationMs); } catch (_) { /* Retirement observer is diagnostic; its failure must not affect the toast. */ }
}

/** Claims one announcement attempt across every foreground presentation host. */
export function claimReaderTransientAnnouncement(hostId: number, generation: number): string | undefined {
  const current = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
  if (hostId <= 0 || !transientHosts.some((host: ReaderTransientHostRegistration): boolean => host.id === hostId) ||
    AppStorage.get<number>(READER_TRANSIENT_HOST_STORAGE_KEY) !== hostId ||
    AppStorage.get<boolean>('readerAppForeground') === false || current?.visible !== true ||
    !Number.isSafeInteger(generation) || generation <= announcedGeneration || current.generation !== generation ||
    current.message.trim().length === 0) return undefined;
  announcedGeneration = generation;
  const title = current.title.trim();
  return title.length > 0 ? `${title}。${current.message.trim()}` : current.message.trim();
}

/** Native covers/sheets have their own compositor layer. Exactly one shared
 * host presents a fact; changing layers retires the prior presentation. */
function publishTransientHost(changedWindowId?: number, removedHost?: ReaderTransientHostRegistration): void {
  let active: ReaderTransientHostRegistration | undefined = undefined;
  transientHosts.forEach((host: ReaderTransientHostRegistration): void => {
    if (active === undefined || host.priority >= active.priority) active = host;
  });
  const id = active?.id ?? 0;
  const previous = AppStorage.get<number>(READER_TRANSIENT_HOST_STORAGE_KEY) ?? 0;
  if (previous === id) return;
  const toast = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
  const previousHost = transientHosts.find((host: ReaderTransientHostRegistration): boolean => host.id === previous) ??
    (removedHost !== undefined && removedHost.id === previous ? removedHost : undefined);
  const hasOtherWindowHost = changedWindowId !== undefined &&
    transientHosts.some((host: ReaderTransientHostRegistration): boolean =>
      host.windowId !== undefined && host.windowId !== changedWindowId);
  const sameWindowTransition = changedWindowId === undefined || previousHost === undefined ||
    previousHost.windowId === undefined || (previousHost.windowId === changedWindowId && !hasOtherWindowHost);
  if (previous > 0 && toast?.visible && sameWindowTransition) retireReaderTransientToast(toast.generation);
  AppStorage.setOrCreate<number>(READER_TRANSIENT_HOST_STORAGE_KEY, id);
}

export function registerReaderTransientHost(priority: number, windowId?: number): number {
  const id = ++nextHostId;
  transientHosts.push({ id, priority, windowId });
  publishTransientHost(windowId);
  return id;
}

export function unregisterReaderTransientHost(id: number): void {
  const index = transientHosts.findIndex((host: ReaderTransientHostRegistration): boolean => host.id === id);
  if (index < 0) return;
  const removed = transientHosts[index];
  transientHosts.splice(index, 1);
  publishTransientHost(removed.windowId, removed);
}

export function retireReaderTransientToast(generation: number): void {
  const current = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
  if (current === undefined || current.generation !== generation) return;
  AppStorage.setOrCreate<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY, {
    visible: false, generation: current.generation, title: current.title, message: current.message,
    duration: current.duration, key: current.key, tone: current.tone,
    mark: current.mark ?? '', actionLabel: '',
  });
  if (transientActionRegistration?.generation === generation) {
    transientActionRegistration = undefined;
  }
  if (transientTextRegistration?.generation === generation) {
    const retired = transientTextRegistration;
    transientTextRegistration = undefined;
    notifyTransientTextRetired(retired);
  }
}

export function invokeReaderTransientAction(generation: number, hostId: number): boolean {
  const registration = transientActionRegistration;
  if (registration === undefined || registration.generation !== generation || hostId <= 0) return false;
  const current = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
  if (current?.visible !== true || current.generation !== generation ||
    AppStorage.get<number>(READER_TRANSIENT_HOST_STORAGE_KEY) !== hostId ||
    AppStorage.get<boolean>('readerAppForeground') === false) return false;
  transientActionRegistration = undefined;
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
function isProtectedActionToastActive(now: number): boolean {
  const registration = transientActionRegistration;
  if (registration === undefined || now >= registration.expiresAt) return false;
  const current = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
  return current?.visible === true &&
    current.generation === registration.generation &&
    (current.actionLabel?.trim().length ?? 0) > 0;
}

export function publishReaderTransientFeedbackFromHost(message: string, duration: 2000 | 2200,
  key: string = message): boolean {
  try {
    if (AppStorage.get<boolean>('readerAppForeground') === false) return false;
    const normalized = message.trim();
    if (normalized.length === 0 || normalized.length > 4096) return false;
    const now = Date.now();
    if (isProtectedActionToastActive(now)) return false;
    if (hostPublishedKey === key && now >= hostPublishedAt && now - hostPublishedAt < READER_FEEDBACK_DEDUPE_MS) return false;
    const previous = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY) ??
      createReaderTransientToastState();
    const generation = Number.isSafeInteger(previous.generation) ? previous.generation + 1 : 1;
    const previousText = transientTextRegistration;
    const previousAction = transientActionRegistration;
    transientTextRegistration = undefined;
    transientActionRegistration = undefined;
    try {
      AppStorage.setOrCreate<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY, {
        visible: true, generation, title: '', message: normalized, duration, key, tone: 'info',
        mark: '', actionLabel: '',
      });
    } catch (error) {
      if (transientTextRegistration === undefined) transientTextRegistration = previousText;
      if (transientActionRegistration === undefined) transientActionRegistration = previousAction;
      throw error;
    }
    hostPublishedKey = key;
    hostPublishedAt = now;
    if (previousText !== undefined) {
      const published = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
      if (published?.visible === true && published.generation === generation) {
        notifyTransientTextRetired(previousText);
      } else if (transientTextRegistration === undefined && published?.generation === generation) {
        transientTextRegistration = previousText;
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
      context();
      if (AppStorage.get<boolean>('readerAppForeground') === false || !isCurrent()) return false;
      const previous = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY) ??
        createReaderTransientToastState();
      const generation = Number.isSafeInteger(previous.generation) ? previous.generation + 1 : 1;
      const actionLabel = options.action?.label.trim() ?? '';
      const tone = options.tone ?? 'info';
      if (actionLabel.length === 0 && tone !== 'error' && isProtectedActionToastActive(now)) return false;
      const duration = options.duration ?? (actionLabel.length > 0 ? READER_FEEDBACK_ACTION_MS : READER_FEEDBACK_BRIEF_MS);
      const previousText = transientTextRegistration;
      const previousAction = transientActionRegistration;
      const registration: ReaderTransientTextRegistration | undefined = options.textObserver === undefined ? undefined :
        { generation, durationMs: duration, observer: options.textObserver };
      const actionRegistration: ReaderTransientActionRegistration | undefined =
        actionLabel.length > 0 && options.action !== undefined
          ? { generation, label: actionLabel, onAction: options.action.onAction, expiresAt: now + duration }
          : undefined;
      transientTextRegistration = registration;
      transientActionRegistration = actionRegistration;
      try {
        AppStorage.setOrCreate<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY, {
          visible: true,
          generation,
          title: options.title?.trim() ?? '',
          message: options.message.trim(),
          duration,
          key,
          tone: options.tone ?? 'info',
          mark: options.mark?.trim() ?? '',
          actionLabel,
        });
      } catch (error) {
        if (transientTextRegistration === registration) transientTextRegistration = previousText;
        if (transientActionRegistration === actionRegistration) transientActionRegistration = previousAction;
        throw error;
      }
      this.lastKey = key;
      this.lastShownAt = now;
      this.lastPublishedGeneration = generation;
      if (registration !== undefined || previousText !== undefined) {
        try {
          const published = AppStorage.get<ReaderTransientToastState>(READER_TRANSIENT_TOAST_STORAGE_KEY);
          if (published?.visible === true && published.generation === generation) {
            notifyTransientTextRetired(previousText);
            if (registration !== undefined && transientTextRegistration === registration) {
              registration.observer.onPublished(generation, duration);
            }
          } else if (transientTextRegistration === registration && published?.generation === generation) {
            transientTextRegistration = previousText;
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
