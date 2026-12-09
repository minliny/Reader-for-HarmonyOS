export interface ManagedReplaceRule {
  id: number;
  name: string;
  group?: string;
  pattern: string;
  replacement: string;
  scope?: string;
  scopeTitle: boolean;
  scopeSource: boolean;
  scopeContent: boolean;
  excludeScope?: string;
  isEnabled: boolean;
  isRegex: boolean;
  timeoutMillisecond: number;
  order: number;
}

export interface ManagedTxtTocRule {
  id: number;
  name: string;
  rule: string;
  example: string;
  enable: boolean;
  serialNumber: number;
}

export interface ManagedDictRule {
  name: string;
  urlRule: string;
  showRule: string;
  enabled: boolean;
  sortNumber: number;
}

export interface ManagedRuleSubscription {
  id: number;
  name: string;
  url: string;
  type: RuleSubscriptionType;
  autoUpdate: boolean;
  customOrder: number;
  update: number;
}

export type RuleSubscriptionType = 0 | 1 | 2;

export interface ReplaceRuleDraft {
  id?: number;
  name: string;
  group?: string;
  pattern: string;
  replacement: string;
  scope?: string;
  scopeTitle?: boolean;
  scopeSource?: boolean;
  scopeContent?: boolean;
  excludeScope?: string;
  isEnabled: boolean;
  isRegex: boolean;
  timeoutMillisecond?: number;
  order: number;
}

export function parseRulesIntegerDraft(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

export function isReplaceRuleDraftChanged(existing: ManagedReplaceRule, draft: ReplaceRuleDraft): boolean {
  const scopeTitle = draft.scopeTitle ?? existing.scopeTitle;
  const scopeSource = draft.scopeSource ?? existing.scopeSource;
  const scopeContent = draft.scopeContent ?? existing.scopeContent;
  const timeoutMillisecond = draft.timeoutMillisecond ?? existing.timeoutMillisecond;
  return existing.name.trim() !== draft.name.trim() ||
    existing.pattern !== draft.pattern ||
    existing.replacement !== draft.replacement ||
    existing.isEnabled !== draft.isEnabled ||
    existing.isRegex !== draft.isRegex ||
    existing.order !== draft.order ||
    existing.scopeTitle !== scopeTitle ||
    existing.scopeSource !== scopeSource ||
    existing.scopeContent !== scopeContent ||
    existing.timeoutMillisecond !== timeoutMillisecond ||
    existing.group !== draft.group ||
    existing.scope !== draft.scope ||
    existing.excludeScope !== draft.excludeScope;
}

export interface TxtTocRuleDraft {
  id?: number;
  name: string;
  rule: string;
  example: string;
  enable: boolean;
  serialNumber: number;
}

export interface DictRuleDraft {
  name: string;
  urlRule: string;
  showRule: string;
  enabled: boolean;
  sortNumber: number;
}

export interface RuleSubscriptionDraft {
  id?: number;
  name: string;
  url: string;
  type: RuleSubscriptionType;
  autoUpdate: boolean;
  customOrder: number;
  update?: number;
}

export interface RuleBundleExport {
  json: string;
  summary: string;
}

export type RuleSourceChangeKind = 'added' | 'update' | 'conflict' | 'removedRemote' | 'unchanged' | 'localOnly';
export interface RuleSourceChange {
  sourceId: string;
  name: string;
  kind: RuleSourceChangeKind;
}
export interface RuleSourceSubscriptionPreview {
  subscriptionId: number;
  planId: string;
  remoteDigest: string;
  expiresAt: number;
  targetKind?: 'bookSource' | 'replaceRule';
  changes: RuleSourceChange[];
}
