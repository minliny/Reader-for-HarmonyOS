import type { JsonObject } from '@reader/core-harmony';
import { errorMessageOf, isLoginCancelledError } from './ErrorMessage';
import { httpUrlHostname, redactedHttpUrl } from './network/HttpUrlSanitizer';
import type {
  SourceLoginField,
  SourceLoginFormState,
  SourceLoginInspection,
  SourceLoginSubmission,
  SourceLoginValue,
} from './SourceLoginContracts';

export type {
  SourceLoginField,
  SourceLoginFormState,
  SourceLoginInspection,
  SourceLoginSubmission,
  SourceLoginValue,
};

/** Pure Host-side state for the dynamic loginUi surface. It deliberately
 * contains no ArkUI imports, making cancellation and stale-session behavior
 * testable without simulating native UI. */
export class SourceLoginSession {
  private state: SourceLoginFormState | undefined;
  private nextGeneration: number = 0;

  begin(inspection: SourceLoginInspection): SourceLoginFormState {
    const values: Record<string, string> = {};
    for (const field of inspection.fields) {
      if (field.default !== undefined) values[field.name] = field.default;
    }
    const state: SourceLoginFormState = {
      sourceId: inspection.sourceId, mode: inspection.mode, loginUrl: inspection.loginUrl,
      fields: inspection.fields.slice(), values,
      generation: ++this.nextGeneration, submitting: false,
    };
    this.state = state;
    return this.snapshot();
  }

  snapshot(): SourceLoginFormState {
    if (this.state === undefined) throw new Error('SOURCE_LOGIN_SESSION_MISSING');
    return { ...this.state, fields: this.state.fields.slice(), values: { ...this.state.values } };
  }

  isCurrent(sourceId: string, generation: number): boolean {
    return this.state?.sourceId === sourceId && this.state.generation === generation;
  }

  setValue(sourceId: string, generation: number, name: string, value: string): SourceLoginFormState {
    if (!this.isCurrent(sourceId, generation)) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    const state = this.state as SourceLoginFormState;
    state.values[name] = value;
    return this.snapshot();
  }

  beginSubmit(sourceId: string, generation: number): Record<string, string> {
    if (!this.isCurrent(sourceId, generation)) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    const state = this.state as SourceLoginFormState;
    state.submitting = true;
    return { ...state.values };
  }

  finishSubmit(sourceId: string, generation: number): SourceLoginFormState {
    if (!this.isCurrent(sourceId, generation)) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    (this.state as SourceLoginFormState).submitting = false;
    return this.snapshot();
  }

  retire(): void {
    this.state = undefined;
    this.nextGeneration += 1;
  }
}

type SourceLoginStoredState = {
  header?: JsonObject;
  info?: JsonObject;
};

/** Case-insensitive header merge preserving last-writer-wins casing across both inputs. */
function mergeHeadersCaseInsensitively(base: JsonObject | undefined, override: JsonObject): JsonObject {
  const byLower = new Map<string, string>();
  const merged: JsonObject = {};
  const apply = (source: JsonObject): void => {
    for (const [name, value] of Object.entries(source)) {
      const lower = name.toLowerCase();
      const previous = byLower.get(lower);
      if (previous !== undefined && previous !== name) delete merged[previous];
      byLower.set(lower, name);
      merged[name] = value;
    }
  };
  if (base !== undefined) apply(base);
  apply(override);
  return merged;
}

/** Process/session-scoped Host storage for Core's updated login callbacks.
 * Values are bounded and never serialized into Core snapshots or source JSON. */
export class SourceLoginScopedState {
  private readonly bySource = new Map<string, SourceLoginStoredState>();

  private boundedValue(value: unknown, depth: number): unknown {
    if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      return value.length <= 8192 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) ? value : undefined;
    }
    if (depth <= 0 || value === undefined || typeof value !== 'object') return undefined;
    if (Array.isArray(value)) return value.slice(0, 16).map((item: unknown): unknown => this.boundedValue(item, depth - 1)).filter((item: unknown): boolean => item !== undefined);
    const object: JsonObject = {};
    for (const key of Object.keys(value as JsonObject).slice(0, 64)) {
      if (key.length === 0 || key.length > 128) continue;
      const item = this.boundedValue((value as JsonObject)[key], depth - 1);
      if (item !== undefined) object[key] = item;
    }
    return object;
  }

  private bounded(value: JsonObject | undefined): JsonObject | undefined {
    if (value === undefined) return undefined;
    return this.boundedValue(value, 3) as JsonObject;
  }

  remember(sourceId: string, submission: SourceLoginSubmission): void {
    if (submission.updatedLoginHeader === undefined && submission.updatedLoginInfo === undefined) return;
    const prior = this.bySource.get(sourceId);
    const header = this.bounded(submission.updatedLoginHeader);
    const info = this.bounded(submission.updatedLoginInfo);
    this.bySource.set(sourceId, {
      header: header === undefined ? prior?.header : mergeHeadersCaseInsensitively(prior?.header, header),
      info: info === undefined ? prior?.info : { ...prior?.info, ...info },
    });
  }

  clear(sourceId: string): void { this.bySource.delete(sourceId); }

  header(sourceId: string): JsonObject | undefined {
    const value = this.bySource.get(sourceId)?.header;
    return value === undefined ? undefined : { ...value };
  }

  info(sourceId: string): JsonObject | undefined {
    const value = this.bySource.get(sourceId)?.info;
    return value === undefined ? undefined : { ...value };
  }

  /** Merge login headers without allowing a stale source entry to leak into
   * another source's request. Explicit request headers keep their precedence. */
  injectHeaders(sourceId: string, headers: JsonObject): JsonObject {
    return mergeHeadersCaseInsensitively(this.bySource.get(sourceId)?.header, headers);
  }
}

export type InteractiveLoginUrlErrorCode =
  | 'EMPTY_LOGIN_URL'
  | 'RELATIVE_LOGIN_URL'
  | 'UNSUPPORTED_LOGIN_URL'
  | 'INVALID_LOGIN_URL';

export interface InteractiveLoginUrlDiagnostic {
  readonly ok: boolean;
  readonly url?: string;
  readonly code?: InteractiveLoginUrlErrorCode;
  readonly message?: string;
}

export class InteractiveLoginUrlError extends Error {
  readonly code: InteractiveLoginUrlErrorCode;

  constructor(code: InteractiveLoginUrlErrorCode, message: string) {
    super(message);
    this.name = 'InteractiveLoginUrlError';
    this.code = code;
  }
}

function redactedRelativeLoginPreview(rawUrl: string): string | undefined {
  const withoutQueryOrFragment = rawUrl.split(/[?#]/)[0];
  if (withoutQueryOrFragment.length === 0) return undefined;
  let safePreview = withoutQueryOrFragment;
  if (withoutQueryOrFragment.startsWith('//')) {
    const afterSlashes = withoutQueryOrFragment.slice(2);
    const pathStart = afterSlashes.search(/[\/\\]/);
    const authority = pathStart >= 0 ? afterSlashes.slice(0, pathStart) : afterSlashes;
    const path = pathStart >= 0 ? afterSlashes.slice(pathStart) : '';
    const atIndex = authority.lastIndexOf('@');
    const safeAuthority = atIndex >= 0 ? authority.slice(atIndex + 1) : authority;
    if (safeAuthority.length === 0 && path.length === 0) return undefined;
    safePreview = `//${safeAuthority}${path}`;
  }
  const bounded = safePreview.slice(0, 48);
  return bounded.length > 0 ? bounded : undefined;
}

/** Diagnose missing, relative, or non-HTTP(S) interactive login URLs before
 * opening the WebView so callers can surface clear feedback without leaking query tokens. */
export function diagnoseInteractiveLoginUrl(rawUrl: string, baseUrl?: string): InteractiveLoginUrlDiagnostic {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_LOGIN_URL',
      message: '书源未配置有效的登录地址（loginUrl 为空），请检查书源规则',
    };
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    if (trimmed.startsWith('//') || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
      const preview = redactedRelativeLoginPreview(trimmed);
      const baseHost = baseUrl !== undefined && httpUrlHostname(baseUrl) !== undefined
        ? redactedHttpUrl(baseUrl)
        : undefined;
      const subject = preview !== undefined ? `“${preview}”` : '';
      const message = baseHost !== undefined
        ? `书源登录地址${subject}为相对路径，当前入口仅支持完整的 http(s):// 登录网址（暂未基于 ${baseHost} 自动拼接），请检查书源规则的 loginUrl`
        : `书源登录地址${subject}为相对路径，缺少协议和域名，请补充完整的 http(s):// 登录网址后重试`;
      return { ok: false, code: 'RELATIVE_LOGIN_URL', message };
    }
    return {
      ok: false,
      code: 'UNSUPPORTED_LOGIN_URL',
      message: '书源登录地址仅支持 http:// 或 https:// 协议，当前登录地址不受支持',
    };
  }
  if (httpUrlHostname(trimmed) === undefined) {
    return {
      ok: false,
      code: 'INVALID_LOGIN_URL',
      message: '书源登录地址格式无效，请检查书源规则中的 loginUrl',
    };
  }
  return { ok: true, url: trimmed };
}

export function assertInteractiveLoginUrl(rawUrl: string, baseUrl?: string): string {
  const diagnosis = diagnoseInteractiveLoginUrl(rawUrl, baseUrl);
  if (diagnosis.ok && diagnosis.url !== undefined) {
    return diagnosis.url;
  }
  throw new InteractiveLoginUrlError(
    diagnosis.code ?? 'INVALID_LOGIN_URL',
    diagnosis.message ?? '书源登录地址格式无效，请检查书源规则中的 loginUrl',
  );
}

export { isLoginCancelledError };

export function resolveSourceLoginFailureMessage(error: unknown): string | undefined {
  if (isLoginCancelledError(error)) return undefined;
  return errorMessageOf(error);
}

// The recorded source identity plus complete loginUrl of src-669-d510a10eb1ba.json
// is the compatibility key. This projects only its primary login() browser page;
// xflogin()/dp() are not interpreted or executed, and Core's source stays intact.
// Any changed or unknown script retains the executor's ordinary URL validation.
const SHUBA66_PRIMARY_LOGIN_SCRIPT = `function login() {
     java.startBrowserAwait("https://66shuba.com/login", '66书吧');
}

function xflogin() {
java.startBrowserAwait(ho, '起点');
}

function dp() {
	let dpkg = String(source.getVariable())
	if (dpkg == '0') {
		source.setVariable('1');
		java.longToast("\\n\\n段评已开启");
		} else {
			source.setVariable('0');
		java.longToast("\\n\\n段评已关闭");
			}
	}`;

/** Select a known primary browser page without changing the source rule. */
export function sourceLoginPageUrl(sourceId: string, loginUrl: string): string {
  const knownSource = sourceId === 'corpus-d510a10eb1ba' || sourceId === 'https://66shuba.com';
  return knownSource && loginUrl === SHUBA66_PRIMARY_LOGIN_SCRIPT ? 'https://66shuba.com/login' : loginUrl;
}
