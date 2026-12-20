/** Bundled supply publishes its readback once at the end of the run. */
export function refreshesSourceManagementAfterRequest(effectMethod: string): boolean {
  return effectMethod === 'source.import' || effectMethod === 'source.import.grouped' ||
    effectMethod === 'rule-sub.update.apply.v1' ||
    effectMethod === 'source.update' ||
    effectMethod === 'source.update.batch' ||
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
