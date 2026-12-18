interface CoreRequestTimeoutTier {
  readonly timeoutMs: number;
  readonly commands: string[];
  readonly prefixes: string[];
}

const CORE_REQUEST_TIMEOUTS: CoreRequestTimeoutTier[] = [
  // Shutdown sends these bounded release receipts while retiring image work.
  { timeoutMs: 10_000, commands: ['manga.cache.materialization.abort', 'manga.session.release'], prefixes: [] },
  // A remote RPC may issue more than one HTTP request (e.g. a paginated TOC).
  { timeoutMs: 60_000, commands: ['book.toc', 'book.detail', 'chapter.content', 'source.explore', 'source.debug'], prefixes: ['manga.'] },
  // Flush also runs on the runtime's close path.
  { timeoutMs: 60_000, commands: ['runtime.storage.flush'], prefixes: [] },
  // Large local imports decode, stage and persist the original book.
  { timeoutMs: 180_000, commands: [], prefixes: ['import.'] },
  // Storage, scanning, and rule processing can walk the entire local corpus.
  { timeoutMs: 120_000, commands: ['search.content', 'source.import', 'rules.mutation.apply', 'cache.clear', 'cache.storage.cleanup'],
    prefixes: ['local_book.', 'source.import.', 'rule-sub.', 'cache.storage.cleanup.', 'sync.webdav.', 'runtime.storage.'] },
];

/** SDK-result budget. Host HTTP transport still owns each transfer deadline. */
export function readerCoreRequestTimeoutMs(method: string): number {
  for (const tier of CORE_REQUEST_TIMEOUTS) {
    if (tier.commands.includes(method) || tier.prefixes.some((prefix: string): boolean => method.startsWith(prefix))) {
      return tier.timeoutMs;
    }
  }
  return 30_000;
}
