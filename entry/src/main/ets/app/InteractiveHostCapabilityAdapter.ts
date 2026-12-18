import type { JsonObject } from '@reader/core-harmony';
import { approvedInteractiveSubresourceUrls } from '../platform/network/InteractiveNetworkPolicy';

export type InteractiveBrowserExecutor = (
  url: string,
  profileId: string,
  title: string,
  requestId?: number,
  subresourceUrls?: string[],
  timeoutMs?: number,
) => Promise<JsonObject>;

function resolveInteractiveTimeoutMs(params: JsonObject): number | undefined {
  const value = params['timeoutMs'];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

export type InteractiveUrlHostnameParser = (targetUrl: string) => string;

function extractHostnameFallback(targetUrl: string): string | undefined {
  const match = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/(?:[^@/?#]+@)?(\[[^\]]+\]|[^:/?#]+)/.exec(targetUrl.trim());
  const rawHost = match?.[1]?.trim().replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
  return rawHost !== undefined && rawHost.length > 0 ? rawHost : undefined;
}

export function resolveInteractiveProfileId(
  params: JsonObject,
  targetUrl: string,
  parseHostname?: InteractiveUrlHostnameParser,
): string {
  const profileIdValue = params['profileId'];
  if (typeof profileIdValue === 'string' && profileIdValue.trim().length > 0) {
    return profileIdValue.trim();
  }
  const sourceIdValue = params['sourceId'];
  if (typeof sourceIdValue === 'string' && sourceIdValue.trim().length > 0) {
    return sourceIdValue.trim();
  }
  if (parseHostname !== undefined) {
    try {
      const host = parseHostname(targetUrl).trim().replace(/^\[/, '').replace(/\]$/, '').toLowerCase();
      if (host.length > 0) {
        return `interactive:${host}`;
      }
    } catch (_error) {
      // Fall back to regex host extraction when @ohos.url rejects a non-standard URL.
    }
  }
  const fallbackHost = extractHostnameFallback(targetUrl);
  return fallbackHost !== undefined ? `interactive:${fallbackHost}` : 'interactive-default';
}

export async function executeBrowserInteractiveCapability(
  params: JsonObject,
  requestId: number | undefined,
  openInteractive: InteractiveBrowserExecutor,
  parseHostname?: InteractiveUrlHostnameParser,
): Promise<JsonObject> {
  const targetUrl = params['url'];
  if (typeof targetUrl !== 'string' || targetUrl.trim().length === 0) {
    throw new Error('browser.interactive requires url');
  }
  const normalizedUrl = targetUrl.trim();
  const titleValue = params['title'];
  const title = typeof titleValue === 'string' && titleValue.trim().length > 0
    ? titleValue
    : '书源登录 / 验证';
  const profileId = resolveInteractiveProfileId(params, normalizedUrl, parseHostname);
  const subresourceUrls = approvedInteractiveSubresourceUrls(params['subresourceUrls']);
  const timeoutMs = resolveInteractiveTimeoutMs(params);
  if (params['awaitCompletion'] === false) {
    // java.startBrowser must not hold the Core JS thread until the user closes
    // the interactive browser. Surface only synchronous admission failures and
    // absorb later rejection so a fire-and-forget launch cannot go unhandled.
    let pending: Promise<JsonObject>;
    try {
      pending = openInteractive(normalizedUrl, profileId, title, requestId, subresourceUrls, timeoutMs);
    } catch (error) {
      throw error as Error;
    }
    void pending.catch((): void => {});
    return { accepted: true, completed: false };
  }
  const result = await openInteractive(normalizedUrl, profileId, title, requestId, subresourceUrls, timeoutMs);
  const response: JsonObject = {
    accepted: true,
    completed: true,
  };
  const finalUrl = result['finalUrl'];
  if (typeof finalUrl === 'string' && finalUrl.trim().length > 0) {
    response['finalUrl'] = finalUrl.trim();
  }
  return response;
}

export async function executeCaptchaVerifyCapability(
  params: JsonObject,
  requestId: number | undefined,
  openInteractive: InteractiveBrowserExecutor,
  parseHostname?: InteractiveUrlHostnameParser,
): Promise<JsonObject> {
  const imageUrl = params['imageUrl'] ?? params['url'];
  if (typeof imageUrl !== 'string' || imageUrl.trim().length === 0) {
    throw new Error('captcha.verify requires imageUrl');
  }
  const normalizedUrl = imageUrl.trim();
  const profileId = resolveInteractiveProfileId(params, normalizedUrl, parseHostname);
  const result = await openInteractive(normalizedUrl, profileId, '验证码', requestId,
    approvedInteractiveSubresourceUrls(params['subresourceUrls']), resolveInteractiveTimeoutMs(params));
  const rawCode = typeof result['code'] === 'string' ? result['code'] : '';
  const code = rawCode.trim();
  if (code.length === 0) {
    throw new Error('captcha.verify requires explicit user code input');
  }
  return { code };
}
