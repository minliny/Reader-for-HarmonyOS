import { commonEventManager } from '@kit.BasicServicesKit';
import screenLock from '@ohos.screenLock';
import { inputConsumer, KeyCode, type KeyEvent } from '@kit.InputKit';
import type { ReaderPageTurnDirection } from '../features/reading/ui/ReaderPageGestureState';

const KEY_PRESSED_ACTION = 1;

/**
 * Reader-scoped Host bridge for physical keys and system lifecycle events.
 * UI state decides whether a handler exists; this class alone owns HarmonyOS
 * subscriptions and always releases them with the mounted reading session.
 */
export class ReaderReadingSystemEventHost {
  private volumeHandler: ((direction: ReaderPageTurnDirection) => void) | undefined = undefined;
  private screenOffHandler: (() => void) | undefined = undefined;
  private screenLockHandler: ((locked: boolean) => void) | undefined = undefined;
  private screenStateRevision: number = 0;
  private volumeRegistered: boolean = false;
  private screenOffSubscriber: commonEventManager.CommonEventSubscriber | undefined = undefined;
  private screenOffSubscriptionGeneration: number = 0;
  private disposed: boolean = false;

  private readonly volumeUpListener = (_event: KeyEvent): void => {
    this.volumeHandler?.('previous');
  };

  private readonly volumeDownListener = (_event: KeyEvent): void => {
    this.volumeHandler?.('next');
  };

  setVolumeKeyHandler(handler: ((direction: ReaderPageTurnDirection) => void) | undefined): void {
    if (this.disposed) {
      return;
    }
    this.volumeHandler = handler;
    if (handler !== undefined && this.volumeRegistered) return;
    if (handler === undefined) {
      this.unregisterVolumeKeys();
      return;
    }
    try {
      inputConsumer.on('keyPressed', {
        key: KeyCode.KEYCODE_VOLUME_UP,
        action: KEY_PRESSED_ACTION,
        isRepeat: false,
      }, this.volumeUpListener);
      // A failure registering DOWN must still release the already-owned UP.
      this.volumeRegistered = true;
      inputConsumer.on('keyPressed', {
        key: KeyCode.KEYCODE_VOLUME_DOWN,
        action: KEY_PRESSED_ACTION,
        isRepeat: false,
      }, this.volumeDownListener);
      this.volumeRegistered = true;
    } catch (_error) {
      this.unregisterVolumeKeys();
    }
  }

  setScreenOffHandler(handler: (() => void) | undefined): void {
    if (this.disposed) {
      return;
    }
    this.screenOffHandler = handler;
    if (handler !== undefined) {
      void this.ensureScreenOffSubscription();
    }
  }

  setScreenLockHandler(handler: (locked: boolean) => void): void {
    if (this.disposed) return;
    this.screenLockHandler = handler;
    void this.ensureScreenOffSubscription().then((): void => { void this.readScreenLock(); });
  }

  private async readScreenLock(): Promise<void> {
    if (this.disposed || this.screenLockHandler === undefined) return;
    const revision = ++this.screenStateRevision;
    try {
      const locked = await screenLock.isScreenLocked();
      if (!this.disposed && revision === this.screenStateRevision) this.screenLockHandler?.(locked);
    } catch (_) { /* Screen events continue to provide lock state if the query is unavailable. */ }
  }

  private handleScreenEvent(event: string): void {
    const support = commonEventManager.Support;
    this.screenStateRevision += 1;
    if (event === support.COMMON_EVENT_SCREEN_OFF) this.screenOffHandler?.();
    if (event === support.COMMON_EVENT_SCREEN_OFF || event === support.COMMON_EVENT_SCREEN_LOCKED) {
      this.screenLockHandler?.(true);
    } else if (event === support.COMMON_EVENT_SCREEN_UNLOCKED) {
      this.screenLockHandler?.(false);
    } else if (event === support.COMMON_EVENT_SCREEN_ON) {
      void this.readScreenLock();
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.volumeHandler = undefined;
    this.screenOffHandler = undefined;
    this.screenLockHandler = undefined;
    this.unregisterVolumeKeys();
    this.screenOffSubscriptionGeneration += 1;
    const subscriber = this.screenOffSubscriber;
    this.screenOffSubscriber = undefined;
    if (subscriber !== undefined) this.releaseScreenSubscription(subscriber);
  }

  private releaseScreenSubscription(subscriber: commonEventManager.CommonEventSubscriber): void {
    try { commonEventManager.unsubscribe(subscriber); }
    catch (_) { /* An already-released subscriber has no remaining event owner. */ }
  }

  private unregisterVolumeKeys(): void {
    if (!this.volumeRegistered) {
      return;
    }
    try {
      inputConsumer.off('keyPressed', this.volumeUpListener);
    } catch (_error) { /* Volume-up subscriber may already be released by the input service. */ }
    try {
      inputConsumer.off('keyPressed', this.volumeDownListener);
    } catch (_error) { /* Volume-down subscriber may already be released by the input service. */ }
    this.volumeRegistered = false;
  }

  private async ensureScreenOffSubscription(): Promise<void> {
    if (this.disposed || this.screenOffSubscriber !== undefined) {
      return;
    }
    const generation = this.screenOffSubscriptionGeneration + 1;
    this.screenOffSubscriptionGeneration = generation;
    let subscriber: commonEventManager.CommonEventSubscriber | undefined = undefined;
    try {
      subscriber = await commonEventManager.createSubscriber({
        events: [commonEventManager.Support.COMMON_EVENT_SCREEN_OFF, commonEventManager.Support.COMMON_EVENT_SCREEN_ON,
          commonEventManager.Support.COMMON_EVENT_SCREEN_LOCKED, commonEventManager.Support.COMMON_EVENT_SCREEN_UNLOCKED],
      });
      if (this.disposed || generation !== this.screenOffSubscriptionGeneration) return;
      await commonEventManager.subscribeToEvent(
        subscriber,
        (data: commonEventManager.CommonEventData): void => {
          if (!this.disposed && this.screenOffSubscriber === subscriber) this.handleScreenEvent(data.event);
        },
      );
      if (this.disposed || generation !== this.screenOffSubscriptionGeneration) return;
      this.screenOffSubscriber = subscriber;
    } catch (_error) {
      // Unsupported devices keep the ordinary system behavior. A later
      // mounted reader will attempt a fresh subscription.
    } finally {
      if (subscriber !== undefined && this.screenOffSubscriber !== subscriber) this.releaseScreenSubscription(subscriber);
    }
  }
}
