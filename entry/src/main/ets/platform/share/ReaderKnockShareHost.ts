import { uniformTypeDescriptor } from '@kit.ArkData';
import { hilog } from '@kit.PerformanceAnalysisKit';
import lazy { harmonyShare, systemShare } from '@kit.ShareKit';

const LOG_DOMAIN = 0x5244;

export interface ReaderKnockSharePayload {
  readonly title: string;
  readonly subtitle?: string;
  readonly text: string;
}

/**
 * Device knock-to-share adapter (`@kit.ShareKit` `harmonyShare.on('knockShare')`).
 * Registers only while a shareable book/reading payload is active in the foreground.
 */
export class ReaderKnockShareHost {
  private static payload: ReaderKnockSharePayload | undefined = undefined;
  private static foreground: boolean = true;
  private static listener: ((target: harmonyShare.SharableTarget) => void) | undefined = undefined;

  static setForeground(foreground: boolean): void {
    ReaderKnockShareHost.foreground = foreground;
    ReaderKnockShareHost.syncRegistration();
  }

  static setPayload(payload: ReaderKnockSharePayload | undefined): void {
    ReaderKnockShareHost.payload = payload;
    ReaderKnockShareHost.syncRegistration();
  }

  static clear(): void {
    ReaderKnockShareHost.payload = undefined;
    ReaderKnockShareHost.unregister();
  }

  private static syncRegistration(): void {
    if (ReaderKnockShareHost.foreground && ReaderKnockShareHost.payload !== undefined) {
      ReaderKnockShareHost.register();
    } else {
      ReaderKnockShareHost.unregister();
    }
  }

  private static register(): void {
    if (ReaderKnockShareHost.listener !== undefined) return;
    if (typeof harmonyShare?.on !== 'function') return;
    const listener = (target: harmonyShare.SharableTarget): void => {
      const current = ReaderKnockShareHost.payload;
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
      ReaderKnockShareHost.listener = listener;
    } catch (error) {
      ReaderKnockShareHost.listener = undefined;
      hilog.warn(LOG_DOMAIN, 'Reader', 'KnockShare listener unavailable: %{private}s', String(error));
    }
  }

  private static unregister(): void {
    const listener = ReaderKnockShareHost.listener;
    if (listener === undefined) return;
    ReaderKnockShareHost.listener = undefined;
    try {
      harmonyShare.off('knockShare', listener);
    } catch (error) {
      hilog.warn(LOG_DOMAIN, 'Reader', 'KnockShare unregister failed: %{private}s', String(error));
    }
  }
}
