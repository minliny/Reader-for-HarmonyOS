import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

type AssetRecordMap = Map<string, Uint8Array>;

function installCookieTestEnvironment(assetRecords: AssetRecordMap, options: { assetThrows?: boolean } = {}) {
  const portModules = new Map<string, string>([
    ['@kit.PerformanceAnalysisKit', 'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };'],
    ['@ohos.url', `export default { URL: { parseURL(raw) { return new URL(raw); } } };`],
    ['@ohos.util', `
      export default {
        TextEncoder: class {
          encodeInto(value) { return new globalThis.TextEncoder().encode(value); }
        },
        TextDecoder: {
          create(encoding = 'utf-8', opts = {}) {
            const dec = new globalThis.TextDecoder(encoding, opts);
            return { decodeToString(bytes) { return dec.decode(bytes); } };
          },
        },
      };
    `],
    ['@ohos.security.cryptoFramework', `
      import { randomBytes } from 'node:crypto';
      export default {
        createRandom() {
          return {
            async generateRandom(len) {
              return { data: new Uint8Array(randomBytes(len)) };
            },
          };
        },
      };
    `],
    ['@ohos.security.asset', `
      const Tag = { ALIAS: 'ALIAS', SECRET: 'SECRET', RETURN_TYPE: 'RETURN_TYPE', ACCESSIBILITY: 'ACCESSIBILITY', CONFLICT_RESOLUTION: 'CONFLICT_RESOLUTION' };
      const ReturnType = { ALL: 'ALL' };
      const Accessibility = { DEVICE_POWERED_ON: 'DEVICE_POWERED_ON' };
      const ConflictResolution = { OVERWRITE: 'OVERWRITE', THROW_ERROR: 'THROW_ERROR' };
      const ErrorCode = { NOT_FOUND: 24000002, DUPLICATED: 24000003 };
      const keyOf = (bytes) => new globalThis.TextDecoder().decode(bytes);
      const getRecords = () => globalThis.__testAssetRecords;
      const shouldThrow = () => globalThis.__testAssetThrows === true;
      export default {
        Tag, ReturnType, Accessibility, ConflictResolution, ErrorCode,
        async query(q) {
          if (shouldThrow()) throw Object.assign(new Error('asset unavailable'), { code: 24000001 });
          const alias = keyOf(q.get(Tag.ALIAS));
          const val = getRecords().get(alias);
          if (!val) throw Object.assign(new Error('not found'), { code: ErrorCode.NOT_FOUND });
          const item = new Map();
          item.set(Tag.SECRET, val);
          return [item];
        },
        async add(attrs) {
          if (shouldThrow()) throw Object.assign(new Error('asset unavailable'), { code: 24000001 });
          const alias = keyOf(attrs.get(Tag.ALIAS));
          const conflict = attrs.get(Tag.CONFLICT_RESOLUTION);
          if (conflict === ConflictResolution.THROW_ERROR && getRecords().has(alias)) {
            throw Object.assign(new Error('duplicated'), { code: ErrorCode.DUPLICATED });
          }
          getRecords().set(alias, new Uint8Array(attrs.get(Tag.SECRET)));
        },
        async remove(q) {
          if (shouldThrow()) throw Object.assign(new Error('asset unavailable'), { code: 24000001 });
          const alias = keyOf(q.get(Tag.ALIAS));
          if (!getRecords().delete(alias)) {
            throw Object.assign(new Error('not found'), { code: ErrorCode.NOT_FOUND });
          }
        },
      };
    `],
  ]);

  (globalThis as Record<string, unknown>)['__testAssetRecords'] = assetRecords;
  (globalThis as Record<string, unknown>)['__testAssetThrows'] = options.assetThrows === true;

  return registerHooks({
    resolve(specifier, context, nextResolve) {
      const port = portModules.get(specifier);
      return port === undefined
        ? nextResolve(specifier, context)
        : { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
    },
  });
}

test('CookieMasterKeyStore generates once in AssetStore, reuses existing key, and falls back gracefully when AssetStore fails', async () => {
  const records: AssetRecordMap = new Map();
  const hooks = installCookieTestEnvironment(records);
  try {
    const { loadOrCreateCookieMasterKeyHex } = await import(
      `../../entry/src/main/ets/platform/network/CookieMasterKeyStore.ts?t=${Date.now()}`
    );
    const key1 = await loadOrCreateCookieMasterKeyHex(null);
    assert.match(key1, /^[0-9a-f]{64}$/);
    assert.equal(records.size, 1);
    const key2 = await loadOrCreateCookieMasterKeyHex(null);
    assert.equal(key2, key1);
  } finally {
    hooks.deregister();
  }

  const throwingHooks = installCookieTestEnvironment(new Map(), { assetThrows: true });
  try {
    const { loadOrCreateCookieMasterKeyHex } = await import(
      `../../entry/src/main/ets/platform/network/CookieMasterKeyStore.ts?fallback=${Date.now()}`
    );
    const fallback1 = await loadOrCreateCookieMasterKeyHex(null);
    const fallback2 = await loadOrCreateCookieMasterKeyHex(null);
    assert.match(fallback1, /^[0-9a-f]{64}$/);
    assert.equal(fallback2, fallback1);
  } finally {
    throwingHooks.deregister();
  }
});

test('CookieSessionStore losslessly migrates legacy 512-chunk AssetStore jar to aux.cookie.upsertBatch with idempotent sentinel and routes aux.cookie.*', async () => {
  const records: AssetRecordMap = new Map();
  const encoder = new TextEncoder();
  const futureExpiry = Date.now() + 86_400_000;
  const legacyCookies = [
    {
      sessionId: 'src-alpha',
      name: 'token',
      value: 'secret-value-' + 'x'.repeat(1500),
      domain: 'reader.example.com',
      path: '/api',
      expiresAtMs: futureExpiry,
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
      hostOnly: true,
      createdAt: 1001,
    },
    {
      sessionId: 'src-alpha',
      name: 'expired',
      value: 'old',
      domain: 'reader.example.com',
      path: '/',
      expiresAtMs: Date.now() - 5000,
      secure: false,
      httpOnly: false,
      sameSite: null,
      hostOnly: true,
      createdAt: 1002,
    },
    {
      sessionId: 'src-beta',
      name: 'prefs',
      value: 'dark',
      domain: 'beta.example.org',
      path: '/',
      expiresAtMs: futureExpiry,
      secure: false,
      httpOnly: false,
      sameSite: null,
      hostOnly: false,
      createdAt: 1003,
    },
  ];
  const payload = encoder.encode(JSON.stringify({ formatVersion: 1, cookies: legacyCookies }));
  const generation = 'gen-legacy-01';
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < payload.length; offset += 1024) {
    chunks.push(payload.subarray(offset, Math.min(payload.length, offset + 1024)));
  }
  assert.ok(chunks.length >= 2, 'fixture payload must span multiple 1024-byte AssetStore chunks');
  chunks.forEach((chunk, index) => {
    records.set(`reader.cookie.sessions.v1#${generation}/${index}`, chunk);
  });
  records.set(
    'reader.cookie.sessions.v1',
    encoder.encode(JSON.stringify({ formatVersion: 2, generation, chunkCount: chunks.length })),
  );

  const hooks = installCookieTestEnvironment(records);
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-cookie-aux-test-'));
  const markerPath = join(tempDir, '.aux-cookie-migrated.v1');
  try {
    const { CookieSessionStore } = await import(
      `../../entry/src/main/ets/platform/network/CookieSessionStore.ts?aux=${Date.now()}`
    );
    const store = new CookieSessionStore();
    const auxCalls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const auxTable = new Map<string, Record<string, unknown>>();
    const cookieKey = (c: Record<string, unknown>) =>
      `${String(c['scope'])}|${String(c['domain'])}|${String(c['path'])}|${String(c['name'])}`;

    store.attachAuxBackend({
      hasMigrationMarker: async () => existsSync(markerPath),
      writeMigrationMarker: async () => { writeFileSync(markerPath, 'migrated-v1\n'); },
      async request(method: string, params: Record<string, unknown>) {
        auxCalls.push({ method, params });
        if (method === 'aux.cookie.upsertBatch') {
          const list = params['cookies'] as Array<Record<string, unknown>>;
          for (const item of list) {
            auxTable.set(cookieKey(item), {
              ...item,
              createdAtMs: item['createdAtMs'] ?? Date.now(),
              updatedAtMs: item['updatedAtMs'] ?? Date.now(),
            });
          }
          return { data: { upsertedCount: list.length } };
        }
        if (method === 'aux.cookie.query') {
          const scope = params['scope'] as string | undefined;
          const domain = params['domain'] as string | undefined;
          const includeParent = params['includeParentDomains'] === true;
          const reqPath = params['path'] as string | undefined;
          const nowMs = params['nowMs'] as number | undefined;
          const out: Array<Record<string, unknown>> = [];
          for (const row of auxTable.values()) {
            if (scope !== undefined && row['scope'] !== scope) continue;
            if (nowMs !== undefined && typeof row['expiresAtMs'] === 'number' && row['expiresAtMs'] <= nowMs) continue;
            if (domain !== undefined) {
              const rowDomain = String(row['domain']);
              if (!includeParent) {
                if (rowDomain !== domain) continue;
              } else if (rowDomain !== domain && !(row['hostOnly'] === false && domain.endsWith(`.${rowDomain}`))) {
                continue;
              }
            }
            if (reqPath !== undefined) {
              const rowPath = String(row['path']);
              if (reqPath !== rowPath && !(reqPath.startsWith(rowPath) && (rowPath.endsWith('/') || reqPath[rowPath.length] === '/'))) {
                continue;
              }
            }
            out.push(row);
          }
          return { data: { cookies: out } };
        }
        if (method === 'aux.cookie.delete') {
          const deleted = auxTable.delete(cookieKey(params));
          return { data: { deleted } };
        }
        if (method === 'aux.cookie.clear') {
          let removedCount = 0;
          for (const [k, row] of Array.from(auxTable.entries())) {
            if (params['scope'] === undefined || row['scope'] === params['scope']) {
              auxTable.delete(k);
              removedCount += 1;
            }
          }
          return { data: { removedCount } };
        }
        if (method === 'aux.cookie.purgeExpired') {
          return { data: { removedCount: 0 } };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    });

    // 1. Triggers lossless migration and reads migrated cookie through aux.cookie.query.
    const alphaHeader = await store.cookieHeader('src-alpha', 'https://reader.example.com/api/books');
    assert.equal(alphaHeader, `token=secret-value-${'x'.repeat(1500)}`);
    assert.ok(auxCalls.some((c) => c.method === 'aux.cookie.upsertBatch'), 'must migrate via aux.cookie.upsertBatch');
    assert.ok(auxCalls.some((c) => c.method === 'aux.cookie.query'), 'must query via aux.cookie.query');
    assert.equal(auxTable.size, 2, 'only the 2 non-expired cookies should migrate');
    assert.ok(readFileSync(markerPath, 'utf8').length > 0, 'migration sentinel must be written');
    assert.equal(records.has('reader.cookie.sessions.v1'), false, 'legacy AssetStore header should be cleaned up');

    // 2. Subsequent store instance with sentinel present skips AssetStore migration completely.
    const store2 = new CookieSessionStore();
    const calls2: string[] = [];
    store2.attachAuxBackend({
      hasMigrationMarker: async () => existsSync(markerPath),
      writeMigrationMarker: async () => { writeFileSync(markerPath, 'migrated-v1\n'); },
      async request(method: string, params: Record<string, unknown>) {
        calls2.push(method);
        if (method === 'aux.cookie.query') {
          return { data: { cookies: Array.from(auxTable.values()).filter((r) => r['scope'] === params['scope']) } };
        }
        if (method === 'aux.cookie.clear') {
          auxTable.clear();
          return { data: { removedCount: 2 } };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    });
    const betaHeader = await store2.cookieHeader('src-beta', 'https://sub.beta.example.org/home');
    assert.equal(betaHeader, 'prefs=dark');
    assert.deepEqual(calls2, ['aux.cookie.query'], 'sentinel must prevent duplicate upsertBatch migration');

    // 3. Session cookie stays in memory only and never hits aux.cookie.upsertBatch; persistent cookie goes to aux.cookie.upsertBatch.
    await store.storeResponseCookies('src-gamma', 'https://gamma.example/login', [
      'ephemeral=memonly; Path=/',
      'persist=dbval; Path=/; Max-Age=3600',
    ]);
    assert.equal(auxTable.has('src-gamma|gamma.example|/|ephemeral'), false);
    assert.equal(auxTable.get('src-gamma|gamma.example|/|persist')?.['value'], 'dbval');
    const gammaHeader = await store.cookieHeader('src-gamma', 'https://gamma.example/home');
    assert.match(gammaHeader, /\bephemeral=memonly\b/);
    assert.match(gammaHeader, /\bpersist=dbval\b/);

    // 4. clearSession removes both in-memory session cookies and aux.cookie.clear rows.
    await store.clearSession('src-gamma');
    const afterClear = await store.cookieHeader('src-gamma', 'https://gamma.example/home');
    assert.equal(afterClear, '');
    assert.ok(auxCalls.some((c) => c.method === 'aux.cookie.clear' && c.params['scope'] === 'src-gamma'));
  } finally {
    hooks.deregister();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
