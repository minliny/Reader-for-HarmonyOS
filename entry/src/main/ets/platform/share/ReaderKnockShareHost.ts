import { uniformTypeDescriptor } from '@kit.ArkData';
import { hilog } from '@kit.PerformanceAnalysisKit';
import lazy { harmonyShare, systemShare } from '@kit.ShareKit';

const LOG_DOMAIN = 0x5244;

export interface ReaderKnockSharePayload {
  readonly title: string;
  readonly subtitle?: string;
  readonly text: string;
}

class ReaderKnockShareRuntime {
  payload: ReaderKnockSharePayload | undefined = undefined;
  owner: object | undefined = undefined;
  foreground: boolean = true;
  listener: ((target: harmonyShare.SharableTarget) => void) | undefined = undefined;
}

/**
 * Device knock-to-share adapter (`@kit.ShareKit` `harmonyShare.on('knockShare')`).
 * Registers only while a shareable book/reading payload is active in the foreground.
 */
export class ReaderKnockShareHost {
  private static readonly runtime: ReaderKnockShareRuntime = new ReaderKnockShareRuntime();

  static setForeground(foreground: boolean): void {
    ReaderKnockShareHost.runtime.foreground = foreground;
    ReaderKnockShareHost.syncRegistration();
  }

  static setPayload(payload: ReaderKnockSharePayload | undefined, owner?: object): void {
    if (payload === undefined && owner !== undefined &&
      ReaderKnockShareHost.runtime.owner !== undefined && ReaderKnockShareHost.runtime.owner !== owner) {
      return;
    }
    ReaderKnockShareHost.runtime.payload = payload;
    ReaderKnockShareHost.runtime.owner = payload === undefined ? undefined : owner;
    ReaderKnockShareHost.syncRegistration();
  }

  static clear(owner?: object): void {
    if (owner !== undefined &&
      ReaderKnockShareHost.runtime.owner !== undefined && ReaderKnockShareHost.runtime.owner !== owner) {
      return;
    }
    ReaderKnockShareHost.runtime.payload = undefined;
    ReaderKnockShareHost.runtime.owner = undefined;
    ReaderKnockShareHost.unregister();
  }

  private static syncRegistration(): void {
    if (ReaderKnockShareHost.runtime.foreground && ReaderKnockShareHost.runtime.payload !== undefined) {
      ReaderKnockShareHost.register();
    } else {
      ReaderKnockShareHost.unregister();
    }
  }

  private static register(): void {
    if (ReaderKnockShareHost.runtime.listener !== undefined) return;
    if (typeof harmonyShare?.on !== 'function') return;
    const listener = (target: harmonyShare.SharableTarget): void => {
      const current = ReaderKnockShareHost.runtime.payload;
      if (current === undefined) return;
      try {
        const record: systemShare.SharedRecord = {
          utd: uniformTypeDescriptor.UniformDataType.PLAIN_TEXT,
          content: current.text,
          title: current.title,
          description: current.subtitle,
        };
        const data = new systemShare.SharedData(record);
        void target.share(data).catch((error: Error): void => {
          hilog.warn(LOG_DOMAIN, 'Reader', 'KnockShare delivery failed: %{private}s', error.message);
        });
      } catch (error) {
        hilog.warn(LOG_DOMAIN, 'Reader', 'KnockShare record build failed: %{private}s', String(error));
      }
    };
    try {
      harmonyShare.on('knockShare', listener);
      ReaderKnockShareHost.runtime.listener = listener;
    } catch (error) {
      ReaderKnockShareHost.runtime.listener = undefined;
      hilog.warn(LOG_DOMAIN, 'Reader', 'KnockShare listener unavailable: %{private}s', String(error));
    }
  }

  private static unregister(): void {
    const listener = ReaderKnockShareHost.runtime.listener;
    if (listener === undefined) return;
    ReaderKnockShareHost.runtime.listener = undefined;
    try {
      harmonyShare.off('knockShare', listener);
    } catch (error) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'KnockShare unregister failed: %{private}s', String(error));
    }
  }
}
