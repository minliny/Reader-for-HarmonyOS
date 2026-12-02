import type { JsonObject } from '@reader/core-harmony';

/** Core-owned loginUi field projected into a Host form. Unknown auxiliary
 * properties are intentionally ignored here so a newer Core can add layout
 * metadata without making the Host login entry point fail closed. */
export type SourceLoginField = {
  name: string;
  type: string;
  label?: string;
  action?: string;
  default?: string;
  hint?: string;
  options?: string[];
  countdown?: number;
};

export type SourceLoginInspection = {
  sourceId: string;
  mode: 'form' | 'webview' | 'none';
  fields: SourceLoginField[];
  loginUrl?: string;
};

export type SourceLoginSubmission = {
  sourceId: string;
  mode: 'form' | 'webview' | 'none';
  request?: JsonObject;
  updatedLoginHeader?: JsonObject;
  updatedLoginInfo?: JsonObject;
};

export type SourceLoginValue = string;

export type SourceLoginFormState = {
  sourceId: string;
  mode: SourceLoginInspection['mode'];
  loginUrl?: string;
  fields: SourceLoginField[];
  values: Record<string, SourceLoginValue>;
  generation: number;
  submitting: boolean;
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
      header: header === undefined ? prior?.header : { ...prior?.header, ...header },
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
    const stored = this.header(sourceId);
    return stored === undefined ? { ...headers } : { ...stored, ...headers };
  }
}
