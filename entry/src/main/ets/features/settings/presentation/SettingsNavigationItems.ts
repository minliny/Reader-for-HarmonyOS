import { isReaderProductSurfaceEnabled } from '../../../app/ReaderProductScope.ts';
import type { ReaderUiSymbolKind } from '../../../ui/foundation/ReaderUiSymbolCatalog';

export type SettingsPane = 'general' | 'bookshelfSettings' | 'source' | 'rulesManagement' |
  'downloads' | 'backup' | 'sync' | 'about';

export const RULES_MANAGEMENT_SETTINGS_ACTION_ID = 'reader-settings-rules-management';

export interface SettingsNavigationItem {
  id: SettingsPane;
  label: string;
  symbol: ReaderUiSymbolKind;
  actionId?: string;
}

export interface SettingsNavigationGroup {
  id: string;
  label: string;
  items: SettingsNavigationItem[];
}

export function settingsNavigationGroups(syncEnabled: boolean = isReaderProductSurfaceEnabled('sync')): SettingsNavigationGroup[] {
  const backup: SettingsNavigationItem = syncEnabled ?
    { id: 'sync', label: '备份与同步', symbol: 'sync' } :
    { id: 'backup', label: '备份与恢复', symbol: 'sync' };
  return [
    { id: 'interface', label: '通用与界面', items: [
      { id: 'general', label: '通用设置', symbol: 'settings', actionId: 'reader-settings-general' },
      { id: 'bookshelfSettings', label: '书架设置', symbol: 'bookshelf' },
    ] },
    { id: 'reading', label: '内容与阅读', items: [
      { id: 'source', label: '书源管理', symbol: 'source', actionId: 'reader-settings-source-management' },
      { id: 'rulesManagement', label: '规则与订阅', symbol: 'edit', actionId: RULES_MANAGEMENT_SETTINGS_ACTION_ID },
    ] },
    { id: 'storage', label: '数据与存储', items: [
      { id: 'downloads', label: '下载管理', symbol: 'download' },
      backup,
    ] },
    { id: 'other', label: '其他', items: [
      { id: 'about', label: '关于 Reader', symbol: 'info' },
    ] },
  ];
}

export function settingsNavigationItems(): SettingsNavigationItem[] {
  return settingsNavigationGroups().flatMap(group => group.items);
}
/** Closed original rule methods (RSS capability retired in Core; RSS entries kept solely for draining legacy journals). Pure metadata: no Runtime, state or platform IO. */
export const RULES_MUTATION_METHODS: string[] = ['replace.persist', 'txt-toc-rule.create', 'txt-toc-rule.update',
  'txt-toc-rule.delete', 'dict-rule.put', 'dict-rule.delete', 'rule-sub.put', 'rule-sub.delete', 'rule-sub.update.apply.v1',
  'rule-bundle.import', 'source.import', 'source.import.grouped', 'source.group.mutate', 'rss-source.import', 'reader.chinese-conversion.put', 'source.update', 'source.delete',
  'rss-source.put', 'rss.subscription.persist', 'rss.subscription.remove', 'rss.entry.read', 'rss.favorite.persist', 'rss.favorite.remove',
  'reading.directory.rules.apply.v2'];
