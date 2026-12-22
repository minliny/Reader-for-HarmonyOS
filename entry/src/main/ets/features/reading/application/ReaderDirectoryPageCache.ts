import { util } from '@kit.ArkTS';
import {
  readerDirectoryScopeKey,
  readerDirectoryPages,
  retainReaderDirectoryPagePrefix,
  releaseReaderDirectoryPagePrefix,
  type ReaderDirectoryNavigationNode,
  type ReaderDirectoryNavigationPage,
  type ReaderDirectoryNavigationReady,
} from './ReaderDirectoryNavigation';

export const DIRECTORY_PAGE_SIZE: number = 256;
const DIRECTORY_RETAINED_PAGES: number = 12;

// One platform LRU across Quick, Full, detail and their prepared windows.
function directoryPages(): util.LRUCache<string, ReaderDirectoryNavigationNode[]> {
  return readerDirectoryPages((): util.LRUCache<string, ReaderDirectoryNavigationNode[]> =>
    new util.LRUCache<string, ReaderDirectoryNavigationNode[]>(DIRECTORY_RETAINED_PAGES));
}

export function sameDirectoryView(previous: ReaderDirectoryNavigationReady | undefined,
  next: ReaderDirectoryNavigationReady): boolean {
  return previous !== undefined && directoryPagePrefix(previous) === directoryPagePrefix(next);
}

export function directoryPagePrefix(view: ReaderDirectoryNavigationReady): string {
  const identity = view.identity;
  const scope = identity !== undefined
    ? readerDirectoryScopeKey(identity.sourceId, identity.bookId)
    : (view.scopeKey ?? '');
  return `${JSON.stringify([
    view.runtimeScope, scope,
    identity?.catalogRevision ?? '',
    identity?.structureRevision ?? '',
    view.navigationRevision,
    view.viewId,
    view.querySignature ?? '',
  ])}:`;
}

/** Prepared and motion-deferred pages consume the same global 12-page budget. */
export function cacheReaderDirectoryNavigationPage(
  view: ReaderDirectoryNavigationReady,
  offset: number,
  page: ReaderDirectoryNavigationPage,
): ReaderDirectoryNavigationPage {
  if (page.nodes.length > 0) directoryPages().put(`${directoryPagePrefix(view)}${offset}`, page.nodes);
  return { viewId: page.viewId, visibleTotal: page.visibleTotal, nextOffset: page.nextOffset, nodes: [] };
}

export function cachedDirectoryPage(
  view: ReaderDirectoryNavigationReady,
  offset: number,
): ReaderDirectoryNavigationPage | undefined {
  const nodes = directoryPages().get(`${directoryPagePrefix(view)}${offset}`);
  if (nodes === undefined) return undefined;
  return {
    viewId: view.viewId,
    visibleTotal: view.visibleTotal,
    nodes,
    nextOffset: offset + nodes.length < view.visibleTotal ? offset + nodes.length : undefined,
  };
}

interface MigratedDirectoryPageEntry {
  readonly key: string;
  readonly offset: string;
  readonly nodes: ReaderDirectoryNavigationNode[];
}

export class ReaderDirectoryPageWindow {
  private prefix: string = '';

  bind(view: ReaderDirectoryNavigationReady): void {
    const nextPrefix = directoryPagePrefix(view);
    if (this.prefix === nextPrefix) return;
    releaseReaderDirectoryPagePrefix(this.prefix);
    this.prefix = nextPrefix;
    retainReaderDirectoryPagePrefix(nextPrefix);
  }

  rebind(view: ReaderDirectoryNavigationReady): void {
    const nextPrefix = directoryPagePrefix(view);
    const previousPrefix = this.prefix;
    if (previousPrefix.length === 0 || previousPrefix === nextPrefix) {
      if (previousPrefix !== nextPrefix) {
        this.prefix = nextPrefix;
        retainReaderDirectoryPagePrefix(nextPrefix);
      }
      return;
    }
    const cache = directoryPages();
    const migrated: MigratedDirectoryPageEntry[] = [];
    for (const key of Array.from(cache.keys())) {
      if (!key.startsWith(previousPrefix)) continue;
      const nodes = cache.get(key);
      if (nodes !== undefined) {
        migrated.push({ key, offset: key.substring(previousPrefix.length), nodes });
      }
    }
    const remaining = releaseReaderDirectoryPagePrefix(previousPrefix);
    if (remaining === 0) {
      for (const entry of migrated) cache.remove(entry.key);
    }
    for (const entry of migrated) cache.put(`${nextPrefix}${entry.offset}`, entry.nodes);
    this.prefix = nextPrefix;
    retainReaderDirectoryPagePrefix(nextPrefix);
  }

  clear(): void {
    if (this.prefix.length === 0) return;
    const prefix = this.prefix;
    this.prefix = '';
    if (releaseReaderDirectoryPagePrefix(prefix) > 0) return;
    for (const key of Array.from(directoryPages().keys())) {
      if (key.startsWith(prefix)) directoryPages().remove(key);
    }
  }

  get(offset: number): ReaderDirectoryNavigationNode[] | undefined {
    if (this.prefix.length === 0) return undefined;
    return directoryPages().get(`${this.prefix}${offset}`);
  }

  put(offset: number, nodes: ReaderDirectoryNavigationNode[]): void {
    if (this.prefix.length === 0) return;
    directoryPages().put(`${this.prefix}${offset}`, nodes);
  }

  keys(): number[] {
    if (this.prefix.length === 0) return [];
    return Array.from(directoryPages().keys()).filter((key: string): boolean => key.startsWith(this.prefix))
      .map((key: string): number => Number(key.substring(this.prefix.length)));
  }
}
