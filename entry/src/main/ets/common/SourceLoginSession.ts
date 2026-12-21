import { ReaderCoreRequestError, type JsonObject } from '@reader/core-harmony';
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

  begin(inspection: SourceLoginInspection, sourceBaseUrl?: string): SourceLoginFormState {
    const values: Record<string, string> = {};
    for (const field of inspection.fields) {
      if (field.default !== undefined) values[field.name] = field.default;
    }
    const state: SourceLoginFormState = {
      sourceId: inspection.sourceId, sourceBaseUrl, mode: inspection.mode, loginUrl: inspection.loginUrl,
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
    state.errorMessage = undefined;
    return { ...state.values };
  }

  finishSubmit(sourceId: string, generation: number, errorMessage?: string): SourceLoginFormState {
    if (!this.isCurrent(sourceId, generation)) throw new Error('SOURCE_LOGIN_SESSION_RETIRED');
    const state = this.state as SourceLoginFormState;
    state.submitting = false;
    state.errorMessage = errorMessage;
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
    if (submission.updatedLoginHeader === undefined && submission.updatedLoginInfo === undefined &&
      submission.removedLoginHeader !== true) return;
    const prior = this.bySource.get(sourceId);
    const header = this.bounded(submission.updatedLoginHeader);
    const info = this.bounded(submission.updatedLoginInfo);
    // Each present map is the complete result of the request-scoped script.
    const previousHeader = submission.removedLoginHeader === true ? undefined : prior?.header;
    this.bySource.set(sourceId, {
      header: header === undefined ? previousHeader : mergeHeadersCaseInsensitively(undefined, header),
      info: info ?? prior?.info,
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

/** Diagnose missing, relative, or non-HTTP(S) interactive login URLs before
 * opening the WebView so callers can surface clear feedback without leaking paths or credentials. */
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
      const baseHost = baseUrl !== undefined && httpUrlHostname(baseUrl) !== undefined
        ? redactedHttpUrl(baseUrl)
        : undefined;
      const message = baseHost !== undefined
        ? `书源登录地址为相对路径，当前入口仅支持完整的 http(s):// 登录网址（暂未基于 ${baseHost} 自动拼接），请检查书源规则的 loginUrl`
        : '书源登录地址为相对路径，缺少协议和域名，请补充完整的 http(s):// 登录网址后重试';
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
  if (error instanceof InteractiveLoginUrlError) return error.message;
  if (error instanceof ReaderCoreRequestError) {
    const details = error.event.error.details;
    const stage = details?.['stage'];
    const category = details?.['category'];
    if ((stage === 'loginUi' || stage === 'loginUrl' || stage === 'loginAction' || stage === 'loginCheckJs') &&
      typeof category === 'string' && Object.prototype.hasOwnProperty.call(SOURCE_LOGIN_JS_MESSAGES, category)) {
      const knownMessage = SOURCE_LOGIN_JS_MESSAGES[category];
      if (typeof knownMessage?.english === 'string' && details?.['message'] === knownMessage.english) {
        return `${knownMessage.chinese}（${stage} / ${category}）`;
      }
    }
    const reasonMessage = ownMessageLookup(SOURCE_LOGIN_REASON_MESSAGES, error.reason);
    if (reasonMessage !== undefined) return reasonMessage;
    const coreMessage = ownMessageLookup(SOURCE_LOGIN_CORE_MESSAGES, error.event.error.message);
    if (coreMessage !== undefined) return coreMessage;
  }
  const message = errorMessageOf(error);
  if (message === '书源登录地址无效' || message === '当前书源未配置登录入口' ||
    message === '书源修改已确认，请继续清理登录会话') return message;
  return '书源登录失败，请检查登录规则后重试';
}

function ownMessageLookup(table: Record<string, string>, key: string | undefined): string | undefined {
  return key !== undefined && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

const SOURCE_LOGIN_REASON_MESSAGES: Record<string, string> = {
  SOURCE_LOGIN_URL_INVALID: '书源登录地址无效，请检查登录规则',
  SOURCE_LOGIN_REQUIRED: '当前书源需要先完成登录后再继续操作',
  SOURCE_LOGIN_WEBVIEW_REQUIRED: '当前书源需要打开网页完成登录',
  SOURCE_LOGIN_CHECK_FAILED: '书源登录状态校验未通过，请重新登录',
};

const SOURCE_LOGIN_CORE_MESSAGES: Record<string, string> = {
  'source loginUi must be valid JSON': '书源登录表单规则（loginUi）格式无效',
  'source loginUi is too large': '书源登录表单规则（loginUi）内容过大',
  'source loginUi must be an array': '书源登录表单规则（loginUi）必须是数组',
  'source loginUi field must be an object': '书源登录表单字段须为对象',
  'source loginUi field name is required': '书源登录表单字段缺少名称',
  'source login form values are invalid': '书源登录表单内容无效',
  'source loginUrl is not configured': '当前书源未配置登录地址或脚本（loginUrl）',
  'source login source not found': '未找到该书源，请刷新列表后重试',
  'source login JavaScript returned an invalid value': '书源登录脚本返回了无效结果',
  'source login session state is invalid': '当前登录状态无效，请重新打开登录弹窗后重试',
  'source login submission is invalid': '登录提交内容无效，请检查表单后重试',
};

const SOURCE_LOGIN_JS_MESSAGES: Record<string, { english: string; chinese: string }> = {
  EXCEPTION: { english: 'source login JavaScript exception', chinese: '书源登录脚本运行异常' },
  HOST_CALLBACK: { english: 'source login JavaScript host callback failed', chinese: '书源登录脚本调用系统能力失败' },
  INTERNAL: { english: 'source login JavaScript internal failure', chinese: '书源登录脚本处理失败' },
  MEMORY_LIMIT: { english: 'source login JavaScript memory limit exceeded', chinese: '书源登录脚本占用内存过多' },
  NON_JSON_VALUE: { english: 'source login JavaScript returned a non-JSON value', chinese: '书源登录脚本返回了无效数据' },
  SYNTAX: { english: 'source login JavaScript syntax error', chinese: '书源登录脚本语法错误' },
  TIMEOUT: { english: 'source login JavaScript timed out', chinese: '书源登录脚本执行超时' },
  UNSUPPORTED: { english: 'source login JavaScript unsupported', chinese: '书源登录脚本使用了不支持的能力' },
};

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
