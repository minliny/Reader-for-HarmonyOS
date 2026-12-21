import { createHash } from 'node:crypto';

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function fail(message, code = 1) {
  const error = new Error(message);
  error.exitCode = code;
  throw error;
}

export const bundledSourceEntry = 'resources/rawfile/bundled-sources/index.json';
export const legacyDuplicateBundledSourceEntry = 'resources/rawfile/reader-tested-book-source-collection.json';

export function verifyBundledSourceArchive(zip, expectedBundledSources, hapPath = '<hap>') {
  if (zip.names.includes(legacyDuplicateBundledSourceEntry)) {
    fail(`${hapPath} must not bundle duplicate full collection ${legacyDuplicateBundledSourceEntry}`);
  }
  const indexBytes = zip.read(bundledSourceEntry);
  const bundled = { path: bundledSourceEntry, bytes: indexBytes.length, sha256: sha256Bytes(indexBytes) };
  if (bundled.bytes !== expectedBundledSources.bytes || bundled.sha256 !== expectedBundledSources.sha256) {
    fail(`${hapPath} bundled source bytes differ from the current build input`);
  }
  let parsed;
  try { parsed = JSON.parse(indexBytes.toString('utf8')); }
  catch { fail(`${hapPath} bundled source index is invalid JSON`); }
  if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.items) || parsed.items.length === 0) {
    fail(`${hapPath} bundled source index schema is invalid`);
  }
  const seen = new Set();
  for (const item of parsed.items) {
    if (!item || typeof item.file !== 'string' || !/^bundled-sources\/[0-9a-f]{64}\.json$/.test(item.file) ||
        typeof item.itemDigest !== 'string' || !/^[0-9a-f]{64}$/.test(item.itemDigest) || seen.has(item.file)) {
      fail(`${hapPath} bundled source index contains an invalid item`);
    }
    seen.add(item.file);
    const entry = `resources/rawfile/${item.file}`;
    const matches = zip.names.filter(name => name === entry).length;
    if (matches !== 1) fail(`${hapPath} bundled source entry missing or duplicated: ${entry}`);
    const itemBytes = zip.read(entry);
    if (sha256Bytes(itemBytes) !== item.itemDigest) {
      fail(`${hapPath} bundled source entry digest mismatch: ${entry}`);
    }
  }
  return { indexBytes: bundled.bytes, itemCount: seen.size };
}
