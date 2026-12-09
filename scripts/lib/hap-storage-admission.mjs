const MARKER = Buffer.from('READER_SQLITE_COMPAT_V1:');

function validStorageCompatibility(value) {
  return Number.isSafeInteger(value?.sqliteMaxUserVersion) && value.sqliteMaxUserVersion > 0 &&
    value.sqliteMaxUserVersion <= 0x7fffffff && typeof value.sqliteStorageSourceSha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(value.sqliteStorageSourceSha256);
}

// Read only the compiled marker from the verified HAP entry. A missing,
// ambiguous or malformed marker cannot establish candidate compatibility.
export function embeddedStorageCompatibility(bytes) {
  const start = bytes.indexOf(MARKER);
  if (start < 0 || bytes.indexOf(MARKER, start + MARKER.length) >= 0) return null;
  const value = bytes.subarray(start + MARKER.length, start + MARKER.length + 76).toString('latin1');
  const match = /^(\d{1,10}):([0-9a-f]{64})\0/.exec(value);
  if (!match) return null;
  const compatibility = { sqliteMaxUserVersion: Number(match[1]), sqliteStorageSourceSha256: match[2] };
  return validStorageCompatibility(compatibility) ? compatibility : null;
}
