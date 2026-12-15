import type webview from '@ohos.web.webview';

export interface ArkWebLoginClearOutcome {
  cookiesCleared: boolean;
  report: 'cleared' | 'unsupported' | 'failed';
}

export type ArkWebInteractiveNavigationErrorKind = 'network' | 'tls' | 'proxy';

export type ArkWebInteractiveNavigationError = {
  readonly generation: number;
  readonly kind: ArkWebInteractiveNavigationErrorKind;
  readonly code: number;
  readonly title: string;
  readonly message: string;
  readonly url?: string;
  readonly retryable: boolean;
};

export type ArkWebPresentation = {
  surfaceId: number;
  visible: boolean;
  title: string;
  currentUrl?: string;
  canClear?: boolean;
  clearOutcome?: ArkWebLoginClearOutcome;
  requireCodeInput?: boolean;
  navigationError?: ArkWebInteractiveNavigationError;
};

export type ArkWebInteractiveNavigation = 'back' | 'forward' | 'refresh' | 'stop';

export interface ArkWebInteractiveHistory {
  canGoBack: boolean;
  canGoForward: boolean;
}

export type ArkWebSurface = {
  readonly id: number;
  readonly requestId: number;
  readonly controller: webview.WebviewController;
};

export interface ArkWebExecutionHostPort {
  attachSurfaceHost(listener: (surface: ArkWebSurface | undefined) => void): void;
  detachSurfaceHost(listener: (surface: ArkWebSurface | undefined) => void): void;
  attachPresentation(listener: (presentation: ArkWebPresentation) => void): void;
  detachPresentation(listener: (presentation: ArkWebPresentation) => void): void;
  attachController(surface: ArkWebSurface): void;
  detachController(surface: ArkWebSurface): void;
  isSurfaceCurrent(surface: ArkWebSurface): boolean;
  blockNetworkUrl(value: string, surface: ArkWebSurface, mainFrame: boolean, method?: string): boolean;
  observeDiagnosticPageBegin(url: string, surface: ArkWebSurface): void;
  onSameDocumentNavigation(url: string, surface: ArkWebSurface): void;
  onResourceLoad(url: string, surface: ArkWebSurface): void;
  onNativeError(url: string, mainFrame: boolean, code: number, info: string, surface: ArkWebSurface): void;
  onNativeHttpError(url: string, mainFrame: boolean, status: number, surface: ArkWebSurface): void;
  onPageEnd(url: string, surface: ArkWebSurface): boolean;
  interactiveHistory(surface: ArkWebSurface): ArkWebInteractiveHistory;
  navigateInteractive(surface: ArkWebSurface, navigation: ArkWebInteractiveNavigation): boolean;
  retryInteractive(surface: ArkWebSurface, expectedGeneration?: number): boolean;
  requestInteractiveSessionClear(surface: ArkWebSurface): boolean;
  finishInteractive(surface: ArkWebSurface, code?: string): void;
  cancelInteractive(surface: ArkWebSurface): void;
}

let registeredHost: ArkWebExecutionHostPort | undefined = undefined;

export function registerArkWebExecutionHost(host: ArkWebExecutionHostPort): void {
  registeredHost = host;
}

export function requireArkWebExecutionHost(): ArkWebExecutionHostPort {
  if (registeredHost === undefined) {
    throw new Error('ArkWebExecutionHostPort has not been registered');
  }
  return registeredHost;
}
