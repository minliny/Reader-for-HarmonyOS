import type { ReadingContentSearchResult } from '../application/ReadingSessionContracts';
import type { KeyedListDiffOp } from '../../../ui/foundation/ReaderKeyedListDiff';
import { ReaderArrayDataSource } from '../../../ui/foundation/ReaderKeyedListDiffArkUI';

export type ReaderContentSearchDataChange = 'same' | 'append' | 'replace';

export function readerContentSearchResultKey(row: ReadingContentSearchResult): string {
  return JSON.stringify([row.sourceId, row.bookId, row.chapterIndex, row.chapterOffset]);
}

/** Native LazyForEach owns virtualization. This adapter only publishes the
 * admitted query and canonical row identities; it never slices a viewport. */
export class ReaderContentSearchDataSource extends ReaderArrayDataSource<ReadingContentSearchResult> {
  private keys: string[] = [];
  private publishedCount: number = 0;
  private query: string = '';

  publish(query: string, rows: ReadingContentSearchResult[]): ReaderContentSearchDataChange {
    if (query === this.query && rows === this.rows && rows.length >= this.publishedCount) {
      const start = this.publishedCount;
      this.publishedCount = rows.length;
      const addedKeys: string[] = [];
      for (let index = start; index < rows.length; index += 1) {
        const key = readerContentSearchResultKey(rows[index]);
        this.keys.push(key);
        addedKeys.push(key);
      }
      if (addedKeys.length > 0) {
        this.notifyDiff([{
          type: 'add',
          index: start,
          count: addedKeys.length,
          keys: addedKeys,
        }]);
      }
      return rows.length > start ? 'append' : 'same';
    }
    const keys = rows.map(readerContentSearchResultKey);
    const prefix = query === this.query && this.keys.length > 0 && this.keys.length <= keys.length &&
      this.keys.every((key: string, index: number): boolean => key === keys[index]);
    const previous = this.rows;
    this.query = query;
    this.rows = rows;
    this.keys = keys;
    this.publishedCount = rows.length;
    if (!prefix) {
      this.notifyReload();
      return 'replace';
    }
    // Stable-prefix pagination preserves the native anchor. Reloading the
    // entire LazyForEach would defeat maintainVisibleContentPosition.
    const ops: KeyedListDiffOp[] = [];
    for (let index = 0; index < previous.length; index += 1) {
      if (previous[index] !== rows[index]) ops.push({ type: 'change', index });
    }
    if (rows.length > previous.length) {
      ops.push({
        type: 'add',
        index: previous.length,
        count: rows.length - previous.length,
        keys: keys.slice(previous.length),
      });
    }
    this.notifyDiff(ops);
    return rows.length > previous.length ? 'append' : 'same';
  }
}
