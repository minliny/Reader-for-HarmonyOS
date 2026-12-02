import type {
  DictRuleDraft,
  ManagedDictRule,
  ManagedReplaceRule,
  ManagedRuleSubscription,
  ManagedTxtTocRule,
  ReplaceRuleDraft,
  RuleSourceChange,
  RuleSourceSubscriptionPreview,
  RuleSubscriptionDraft,
  TxtTocRuleDraft,
} from '../application/RulesManagementGateway';

export type {
  DictRuleDraft,
  ManagedDictRule,
  ManagedReplaceRule,
  ManagedRuleSubscription,
  ManagedTxtTocRule,
  ReplaceRuleDraft,
  RuleSourceChange,
  RuleSourceSubscriptionPreview,
  RuleSubscriptionDraft,
  TxtTocRuleDraft,
} from '../application/RulesManagementGateway';

export type RulesTabKind = 'replace' | 'txt' | 'dict' | 'subscription';

export interface SubscriptionPreviewSummary {
  added: number;
  update: number;
  conflict: number;
  removedRemote: number;
  unchanged: number;
  localOnly: number;
  applicableIds: string[];
}

export function filterReplaceRules(rules: ManagedReplaceRule[], query: string): ManagedReplaceRule[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return rules;
  return rules.filter((rule: ManagedReplaceRule): boolean =>
    rule.name.toLowerCase().includes(needle) ||
    rule.pattern.toLowerCase().includes(needle) ||
    rule.replacement.toLowerCase().includes(needle) ||
    (rule.group ?? '').toLowerCase().includes(needle));
}

export function filterTxtTocRules(rules: ManagedTxtTocRule[], query: string): ManagedTxtTocRule[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return rules;
  return rules.filter((rule: ManagedTxtTocRule): boolean =>
    rule.name.toLowerCase().includes(needle) ||
    rule.rule.toLowerCase().includes(needle) ||
    rule.example.toLowerCase().includes(needle));
}

export function filterDictRules(rules: ManagedDictRule[], query: string): ManagedDictRule[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return rules;
  return rules.filter((rule: ManagedDictRule): boolean =>
    rule.name.toLowerCase().includes(needle) ||
    rule.urlRule.toLowerCase().includes(needle) ||
    rule.showRule.toLowerCase().includes(needle));
}

export function filterRuleSubscriptions(rules: ManagedRuleSubscription[], query: string): ManagedRuleSubscription[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return rules;
  return rules.filter((rule: ManagedRuleSubscription): boolean =>
    rule.name.toLowerCase().includes(needle) ||
    rule.url.toLowerCase().includes(needle));
}

function padTwo(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

export function formatSubscriptionUpdateTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '未拉取';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '未拉取';
  return `${date.getFullYear()}-${padTwo(date.getMonth() + 1)}-${padTwo(date.getDate())} ${padTwo(date.getHours())}:${padTwo(date.getMinutes())}`;
}

export function summarizeSubscriptionPreview(preview: RuleSourceSubscriptionPreview): SubscriptionPreviewSummary {
  let added = 0;
  let update = 0;
  let conflict = 0;
  let removedRemote = 0;
  let unchanged = 0;
  let localOnly = 0;
  const applicableIds: string[] = [];
  for (const change of preview.changes) {
    if (change.kind === 'added') {
      added += 1;
      applicableIds.push(change.sourceId);
    } else if (change.kind === 'update') {
      update += 1;
      applicableIds.push(change.sourceId);
    } else if (change.kind === 'conflict') {
      conflict += 1;
    } else if (change.kind === 'removedRemote') {
      removedRemote += 1;
    } else if (change.kind === 'unchanged') {
      unchanged += 1;
    } else if (change.kind === 'localOnly') {
      localOnly += 1;
    }
  }
  return { added, update, conflict, removedRemote, unchanged, localOnly, applicableIds };
}

export function describeSubscriptionChangeKind(kind: RuleSourceChange['kind']): string {
  switch (kind) {
    case 'added': return '新增';
    case 'update': return '更新';
    case 'conflict': return '冲突';
    case 'removedRemote': return '远端移除';
    case 'unchanged': return '未变化';
    case 'localOnly': return '仅本地';
  }
}

export function buildToggleReplaceDraft(rule: ManagedReplaceRule, enabled: boolean): ReplaceRuleDraft {
  const draft: ReplaceRuleDraft = {
    id: rule.id,
    name: rule.name,
    pattern: rule.pattern,
    replacement: rule.replacement,
    scopeTitle: rule.scopeTitle,
    scopeSource: rule.scopeSource,
    scopeContent: rule.scopeContent,
    isEnabled: enabled,
    isRegex: rule.isRegex,
    timeoutMillisecond: rule.timeoutMillisecond,
    order: rule.order,
  };
  if (rule.group !== undefined) draft.group = rule.group;
  if (rule.scope !== undefined) draft.scope = rule.scope;
  if (rule.excludeScope !== undefined) draft.excludeScope = rule.excludeScope;
  return draft;
}

export function buildToggleTxtTocDraft(rule: ManagedTxtTocRule, enable: boolean): TxtTocRuleDraft {
  return {
    id: rule.id,
    name: rule.name,
    rule: rule.rule,
    example: rule.example,
    enable,
    serialNumber: rule.serialNumber,
  };
}

export function buildToggleDictDraft(rule: ManagedDictRule, enabled: boolean): DictRuleDraft {
  return {
    name: rule.name,
    urlRule: rule.urlRule,
    showRule: rule.showRule,
    enabled,
    sortNumber: rule.sortNumber,
  };
}

export function isTxtTocRuleDraftChanged(existing: ManagedTxtTocRule, draft: TxtTocRuleDraft): boolean {
  return existing.name.trim() !== draft.name.trim() ||
    existing.rule !== draft.rule ||
    existing.example !== draft.example ||
    existing.enable !== draft.enable ||
    existing.serialNumber !== draft.serialNumber;
}

export function isDictRuleDraftChanged(existing: ManagedDictRule, draft: DictRuleDraft): boolean {
  return existing.name.trim() !== draft.name.trim() ||
    existing.urlRule !== draft.urlRule ||
    existing.showRule !== draft.showRule ||
    existing.enabled !== draft.enabled ||
    existing.sortNumber !== draft.sortNumber;
}

export function isRuleSubscriptionDraftChanged(existing: ManagedRuleSubscription, draft: RuleSubscriptionDraft): boolean {
  return existing.name.trim() !== draft.name.trim() ||
    existing.url.trim() !== draft.url.trim() ||
    existing.type !== draft.type ||
    existing.autoUpdate !== draft.autoUpdate ||
    existing.customOrder !== draft.customOrder;
}
