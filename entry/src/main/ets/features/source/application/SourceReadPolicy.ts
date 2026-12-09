export function isSourceManagementMutation(effectMethod: string, effectParams: Record<string, unknown>): boolean {
  if (effectMethod === 'source.supply') {
    const op = effectParams['operation'];
    return op === 'apply' || op === 'withdraw';
  }
  return effectMethod === 'source.import' || effectMethod === 'source.import.grouped' ||
    effectMethod === 'rule-sub.update.apply.v1' ||
    effectMethod === 'source.update' ||
    effectMethod === 'source.delete' ||
    effectMethod === 'source.group.mutate' ||
    effectMethod === 'source.check' ||
    effectMethod === 'source.check.run' ||
    effectMethod === 'source.check.report.clear' ||
    effectMethod === 'source.check.reports.clear' ||
    effectMethod === 'runtime.storage.apply' ||
    effectMethod === 'runtime.storage.restore' ||
    effectMethod === 'runtime.storage.backup.restore' ||
    effectMethod === 'library.package.restore.apply';
}
