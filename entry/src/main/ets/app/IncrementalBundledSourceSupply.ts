import type { JsonObject, ReaderCoreResultEvent } from '@reader/core-harmony';
import { BUNDLED_SOURCE_BUNDLE_ID, BUNDLED_SOURCE_INDEX_SHA256 } from './BundledSourceIndexIdentity';
import { sha256Hex } from './BundledBookSourceSupply';

type IndexItem = { sourceId: string; itemDigest: string; file: string };
type SupplyIndex = { schemaVersion: number; bundleId: string; digest: string; collectionRecords: number; items: IndexItem[] };
type Receipt = { sourceId: string; itemDigest: string; dirty: boolean };
const LEGACY_BUNDLE_ID = 'reader-tested-book-sources';
export type IncrementalSupplySummary = {
  collectionRecords: number; uniqueSourceIds: number; processed: number;
  installedOrUpgraded: number; failed: number; interrupted: boolean;
};
export type SupplyResources = {
  digest: string;
  read: (file: string) => Promise<string>;
  request: (params: JsonObject) => Promise<ReaderCoreResultEvent>;
  legacyIds: () => Promise<string[]>;
  current: () => boolean;
  onSourcesChanged: (reconciledSourceIds: string[]) => void;
  failure?: (sourceId: string, error: Error) => void;
};

function sourceReceipts(status: ReaderCoreResultEvent): Map<string, Receipt> {
  const receipts = new Map<string, Receipt>();
  const rawReceipts = status.data['items'];
  if (!Array.isArray(rawReceipts)) throw new Error('Core bundled source status missing receipts');
  for (const raw of rawReceipts) {
    const receipt = raw as Receipt;
    if (typeof receipt.sourceId !== 'string' || typeof receipt.itemDigest !== 'string' || typeof receipt.dirty !== 'boolean') {
      throw new Error('Invalid Core supply receipt');
    }
    receipts.set(receipt.sourceId, receipt);
  }
  return receipts;
}

/** Host owns resource I/O only. Core owns rule edits, suppression and receipts. */
export async function supplyBundledSources(resources: SupplyResources): Promise<IncrementalSupplySummary> {
  const bundleId = BUNDLED_SOURCE_BUNDLE_ID;
  // A policy/schema change must invalidate an older completed receipt.
  const supplyDigest = `${resources.digest}:supply-v1:storage24`;
  const summary: IncrementalSupplySummary = {
    collectionRecords: 0, uniqueSourceIds: 0, processed: 0, installedOrUpgraded: 0, failed: 0, interrupted: false,
  };
  const status = await resources.request({ operation: 'status', bundleId, digest: supplyDigest });
  if (status.data['complete'] === true) return summary;
  if (!resources.current()) { summary.interrupted = true; return summary; }
  const indexText = await resources.read('bundled-sources/index.json');
  if (await sha256Hex(indexText) !== BUNDLED_SOURCE_INDEX_SHA256) throw new Error('Bundled source index integrity mismatch');
  const index = JSON.parse(indexText) as SupplyIndex;
  if (index.schemaVersion !== 1 || index.bundleId !== bundleId || index.digest !== resources.digest ||
    !Array.isArray(index.items) || index.items.length === 0 || index.items.length > 4096) throw new Error('Invalid bundled source index');
  const seen = new Set<string>();
  for (const item of index.items) {
    if (typeof item.sourceId !== 'string' || item.sourceId.length === 0 || seen.has(item.sourceId) ||
      !/^[0-9a-f]{64}$/.test(item.itemDigest) || !/^bundled-sources\/[0-9a-f]{64}\.json$/.test(item.file)) throw new Error('Invalid bundled source identity');
    seen.add(item.sourceId);
  }
  summary.collectionRecords = index.collectionRecords; summary.uniqueSourceIds = index.items.length;
  const receipts = sourceReceipts(status);
  // The predecessor remains read-only. The status digest intentionally differs
  // from published bundle digests so status supplies its individual receipts.
  const predecessor = sourceReceipts(await resources.request({ operation: 'status', bundleId: LEGACY_BUNDLE_ID,
    digest: `${supplyDigest}:predecessor-history` }));
  const legacy = new Set<string>(await resources.legacyIds());
  const expected: JsonObject[] = [];
  const uncertain = new Map<string, string>();
  const supplyItem = async (sourceId: string, itemDigest: string, params: JsonObject): Promise<void> => {
    uncertain.set(sourceId, itemDigest);
    const result = await resources.request({ ...params, bundleId, sourceId });
    uncertain.delete(sourceId);
    if (result.data['accepted'] !== true) throw new Error('Core rejected bundled source operation');
    if (result.data['changed'] === true) summary.installedOrUpgraded += 1;
  };
  try {
    for (const item of index.items) {
      if (!resources.current()) { summary.interrupted = true; return summary; }
      const receipt = receipts.get(item.sourceId);
      if (receipt === undefined && predecessor.get(item.sourceId)?.itemDigest === 'withdrawn') {
        summary.processed += 1;
        continue;
      }
      expected.push({ sourceId: item.sourceId, itemDigest: item.itemDigest });
      if (receipt?.itemDigest === item.itemDigest && !receipt.dirty) { summary.processed += 1; continue; }
      try {
        const document = await resources.read(item.file);
        if (!resources.current()) { summary.interrupted = true; return summary; }
        await supplyItem(item.sourceId, item.itemDigest, { operation: 'apply',
          itemDigest: item.itemDigest, document, legacyManaged: legacy.has(item.sourceId) || predecessor.has(item.sourceId) });
      } catch (error) { summary.failed += 1; resources.failure?.(item.sourceId, error as Error); }
      summary.processed += 1;
      // Each item has its own durable boundary; yield before the next resource.
      await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 0); });
    }
    // The current curated collection owns only its own receipts. Legacy IDs
    // still protect previously deleted entries during apply, and do not grant
    // this collection ownership of items from the larger historical bundle.
    for (const [sourceId, receipt] of receipts) {
      if (seen.has(sourceId)) continue;
      if (!resources.current()) { summary.interrupted = true; return summary; }
      expected.push({ sourceId, itemDigest: 'withdrawn' });
      if (receipt.itemDigest === 'withdrawn' && !receipt.dirty) continue;
      try {
        await supplyItem(sourceId, 'withdrawn', { operation: 'withdraw', legacyManaged: legacy.has(sourceId) });
      } catch (error) { summary.failed += 1; resources.failure?.(sourceId, error as Error); }
    }
    if (!resources.current()) { summary.interrupted = true; return summary; }
    if (summary.failed === 0 && expected.length > 0) {
      const finished = await resources.request({ operation: 'finish', bundleId, digest: supplyDigest, expected });
      if (finished.data['complete'] !== true) summary.failed += 1;
    }
    return summary;
  } finally {
    let affectedSourceIds: string[] = [];
    if (uncertain.size > 0) {
      try {
        // Read item receipts even if the collection has since been sealed.
        const readback = sourceReceipts(await resources.request({ operation: 'status', bundleId, digest: `${supplyDigest}:readback` }));
        for (const [sourceId, itemDigest] of uncertain) {
          const after = readback.get(sourceId);
          const before = receipts.get(sourceId);
          if (after?.itemDigest === itemDigest && (before?.itemDigest !== itemDigest || (before.dirty && !after.dirty))) {
            affectedSourceIds.push(sourceId);
          }
        }
      } catch (error) {
        affectedSourceIds = [...uncertain.keys()];
        resources.failure?.(bundleId, error as Error);
      }
    }
    // Core commits the source and receipt together. The receipt confirms the
    // publication decision, while only the write response proves replacement.
    if (affectedSourceIds.length > 0 || summary.installedOrUpgraded > 0) resources.onSourcesChanged(affectedSourceIds);
  }
}
