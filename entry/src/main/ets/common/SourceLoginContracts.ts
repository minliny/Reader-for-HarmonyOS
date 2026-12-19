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
  removedLoginHeader?: boolean;
};

export type SourceLoginValue = string;

export type SourceLoginFormState = {
  sourceId: string;
  sourceBaseUrl?: string;
  mode: SourceLoginInspection['mode'];
  loginUrl?: string;
  fields: SourceLoginField[];
  values: Record<string, SourceLoginValue>;
  generation: number;
  submitting: boolean;
  errorMessage?: string;
};
