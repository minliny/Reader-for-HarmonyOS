/** Closed original rule methods (RSS capability retired in Core; RSS entries kept solely for draining legacy journals). Pure metadata: no Runtime, state or platform IO. */
export const RULES_MUTATION_METHODS: readonly string[] = ['replace.persist', 'txt-toc-rule.create', 'txt-toc-rule.update',
  'txt-toc-rule.delete', 'dict-rule.put', 'dict-rule.delete', 'rule-sub.put', 'rule-sub.delete', 'rule-sub.update.apply.v1',
  'rule-bundle.import', 'source.import', 'source.import.grouped', 'source.group.mutate', 'rss-source.import', 'reader.chinese-conversion.put', 'source.update', 'source.update.batch', 'source.delete',
  'rss-source.put', 'rss.subscription.persist', 'rss.subscription.remove', 'rss.entry.read', 'rss.favorite.persist', 'rss.favorite.remove',
  'reading.directory.rules.apply.v2'];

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
