import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

type AssetRecordMap = Map<string, Uint8Array>;

function installCookieTestEnvironment(
  assetRecords: AssetRecordMap,
  options: { assetThrows?: boolean; queryThrows?: boolean; addThrows?: boolean } = {},
) {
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
      const shouldQueryThrow = () => globalThis.__testAssetThrows === true || globalThis.__testAssetQueryThrows === true;
      const shouldAddThrow = () => globalThis.__testAssetThrows === true || globalThis.__testAssetAddThrows === true;
      export default {
        Tag, ReturnType, Accessibility, ConflictResolution, ErrorCode,
        async query(q) {
          if (shouldQueryThrow()) throw Object.assign(new Error('asset unavailable'), { code: 24000001 });
          const alias = keyOf(q.get(Tag.ALIAS));
          const val = getRecords().get(alias);
          if (!val) throw Object.assign(new Error('not found'), { code: ErrorCode.NOT_FOUND });
          const item = new Map();
          item.set(Tag.SECRET, val);
          return [item];
        },
        async add(attrs) {
          if (shouldAddThrow()) throw Object.assign(new Error('asset unavailable'), { code: 24000001 });
          const alias = keyOf(attrs.get(Tag.ALIAS));
          const conflict = attrs.get(Tag.CONFLICT_RESOLUTION);
          if (conflict === ConflictResolution.THROW_ERROR && getRecords().has(alias)) {
            throw Object.assign(new Error('duplicated'), { code: ErrorCode.DUPLICATED });
          }
          getRecords().set(alias, new Uint8Array(attrs.get(Tag.SECRET)));
        },
        async remove(q) {
          if (shouldQueryThrow() || shouldAddThrow()) throw Object.assign(new Error('asset unavailable'), { code: 24000001 });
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
  (globalThis as Record<string, unknown>)['__testAssetQueryThrows'] = options.queryThrows === true;
  (globalThis as Record<string, unknown>)['__testAssetAddThrows'] = options.addThrows === true;

  return registerHooks({
    resolve(specifier, context, nextResolve) {
      const port = portModules.get(specifier);
      return port === undefined
        ? nextResolve(specifier, context)
        : { url: `data:text/javascript,${encodeURIComponent(port)}`, shortCircuit: true };
    },
  });
}

test('CookieMasterKeyStore generates once in AssetStore, fails closed without ephemeral fallback, and supports explicit test provider', async () => {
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

  const queryErrorHooks = installCookieTestEnvironment(new Map(), { queryThrows: true });
  try {
    const { loadOrCreateCookieMasterKeyHex } = await import(
      `../../entry/src/main/ets/platform/network/CookieMasterKeyStore.ts?queryfail=${Date.now()}`
    );
    await assert.rejects(
      () => loadOrCreateCookieMasterKeyHex(null),
      /asset unavailable/,
      'non-NOT_FOUND AssetStore query failure must fail closed rather than issuing a wrong ephemeral key',
    );
  } finally {
    queryErrorHooks.deregister();
  }

  const addErrorHooks = installCookieTestEnvironment(new Map(), { addThrows: true });
  try {
    const { loadOrCreateCookieMasterKeyHex, setTestCookieMasterKeyProvider } = await import(
      `../../entry/src/main/ets/platform/network/CookieMasterKeyStore.ts?addfail=${Date.now()}`
    );
    await assert.rejects(
      () => loadOrCreateCookieMasterKeyHex(null),
      /asset unavailable/,
      'AssetStore add failure must fail closed in production without silent ephemeral fallback',
    );
    const explicitKey = 'ab'.repeat(32);
    setTestCookieMasterKeyProvider(() => explicitKey);
    assert.equal(await loadOrCreateCookieMasterKeyHex(null), explicitKey);
    setTestCookieMasterKeyProvider(undefined);
    await assert.rejects(() => loadOrCreateCookieMasterKeyHex(null), /asset unavailable/);
  } finally {
    addErrorHooks.deregister();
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

test('Cookie aux store preserves data across AssetStore errors, aux failures, and same-response Set-Cookie overrides', async () => {
  const records: AssetRecordMap = new Map();
  const encoder = new TextEncoder();
  const futureExpiry = Date.now() + 86_400_000;
  const legacyPayload = encoder.encode(JSON.stringify({
    formatVersion: 1,
    cookies: [
      {
        sessionId: 'src-retry',
        name: 'auth',
        value: 'preserved-secret',
        domain: 'retry.example.com',
        path: '/',
        expiresAtMs: futureExpiry,
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
        hostOnly: true,
        createdAt: 1000,
      },
    ],
  }));
  const legacyGeneration = 'gen-retry-01';
  records.set(`reader.cookie.sessions.v1#${legacyGeneration}/0`, legacyPayload);
  records.set(
    'reader.cookie.sessions.v1',
    encoder.encode(JSON.stringify({
      formatVersion: 2,
      generation: legacyGeneration,
      chunkCount: 1,
    })),
  );

  const hooks = installCookieTestEnvironment(records, { queryThrows: true });
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-cookie-retry-test-'));
  const markerPath = join(tempDir, '.aux-cookies-migrated.v1');
  try {
    const { CookieSessionStore } = await import(
      `../../entry/src/main/ets/platform/network/CookieSessionStore.ts?retry=${Date.now()}`
    );
    const auxTable = new Map<string, Record<string, unknown>>();
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    let failUpsert = false;

    const cookieKey = (c: Record<string, unknown>): string =>
      `${String(c['scope'])}|${String(c['domain'])}|${String(c['path'])}|${String(c['name'])}`;

    const store = new CookieSessionStore();
    // Finding #3: Pre-attach persistent cookie survives failed initial migration and flushes on retry.
    await store.storeResponseCookies('src-pre', 'https://pre.example.com/', [
      `pre=val1; Path=/; Max-Age=3600`,
    ]);

    store.attachAuxBackend({
      hasMigrationMarker: async () => existsSync(markerPath),
      writeMigrationMarker: async () => { writeFileSync(markerPath, 'migrated-v1\n'); },
      async request(method: string, params: Record<string, unknown>) {
        calls.push({ method, params });
        if (method === 'aux.cookie.upsertBatch') {
          if (failUpsert) {
            throw new Error('aux db temporarily busy');
          }
          for (const item of (params['cookies'] as Array<Record<string, unknown>>)) {
            auxTable.set(cookieKey(item), item);
          }
          return { data: { upsertedCount: (params['cookies'] as unknown[]).length } };
        }
        if (method === 'aux.cookie.query') {
          const out = Array.from(auxTable.values()).filter((r) => r['scope'] === params['scope']);
          return { data: { cookies: out } };
        }
        if (method === 'aux.cookie.delete') {
          return { data: { deleted: auxTable.delete(cookieKey(params)) } };
        }
        if (method === 'aux.cookie.clear') {
          auxTable.clear();
          return { data: { removedCount: 0 } };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    });

    // Finding #1: Non-NOT_FOUND AssetStore read error aborts migration WITHOUT writing sentinel.
    await assert.rejects(() => store.ensureAuxReady(), /asset unavailable/);
    assert.equal(existsSync(markerPath), false, 'sentinel must NOT be written when AssetStore read fails');

    // Clear query error, but fail aux.cookie.upsertBatch once to test Finding #3 pre-attach retention.
    (globalThis as Record<string, unknown>)['__testAssetQueryThrows'] = false;
    failUpsert = true;
    await assert.rejects(() => store.ensureAuxReady(), /aux db temporarily busy/);
    assert.equal(existsSync(markerPath), false, 'sentinel must NOT be written when upsertBatch fails');
    const savedBackend = (store as unknown as { auxBackend: unknown }).auxBackend;
    store.detachAuxBackend();
    assert.equal(await store.cookieHeader('src-pre', 'https://pre.example.com/'), 'pre=val1');
    store.attachAuxBackend(savedBackend as never);

    // Recover aux.cookie.upsertBatch -> both legacy AssetStore cookies AND pre-attach cookie migrate.
    failUpsert = false;
    await store.ensureAuxReady();
    assert.equal(existsSync(markerPath), true);
    assert.equal(await store.cookieHeader('src-retry', 'https://retry.example.com/'), 'auth=preserved-secret');
    assert.equal(await store.cookieHeader('src-pre', 'https://pre.example.com/'), 'pre=val1');

    // Finding #4: Same-response overrides preserve final effective op (create then delete -> delete only; delete then create -> upsert).
    calls.length = 0;
    await store.storeResponseCookies('src-ord', 'https://ord.example.com/', [
      'sid=first; Path=/; Max-Age=3600',
      'sid=; Path=/; Max-Age=0',
      'reborn=; Path=/; Max-Age=0',
      'reborn=alive; Path=/; Max-Age=3600',
    ]);
    assert.equal(auxTable.has('src-ord|ord.example.com|/|sid'), false);
    assert.equal(auxTable.get('src-ord|ord.example.com|/|reborn')?.['value'], 'alive');
    assert.equal(calls.some((c) => c.method === 'aux.cookie.delete' && c.params['name'] === 'sid'), true);
    assert.equal(
      calls.some((c) =>
        c.method === 'aux.cookie.upsertBatch' &&
        (c.params['cookies'] as Array<Record<string, unknown>>).some((k) => k['name'] === 'sid'),
      ),
      false,
      'sid overridden by Max-Age=0 in the same response must not be upserted',
    );

    // Finding #5: Aux upsert failure keeps persistent cookie readable via fallback and flushes when Core recovers.
    failUpsert = true;
    const observed = await store.storeResponseCookies('src-fb', 'https://fb.example.com/', [
      'tok=fallback-value; Path=/; Max-Age=3600',
    ]);
    assert.equal(observed.length, 1);
    assert.equal(await store.cookieHeader('src-fb', 'https://fb.example.com/'), 'tok=fallback-value');
    assert.equal(auxTable.has('src-fb|fb.example.com|/|tok'), false);

    failUpsert = false;
    assert.equal(await store.cookieHeader('src-fb', 'https://fb.example.com/'), 'tok=fallback-value');
    assert.equal(auxTable.get('src-fb|fb.example.com|/|tok')?.['value'], 'fallback-value');
  } finally {
    hooks.deregister();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Cookie aux fallback enforces quotas, overrides script visibility on HttpOnly pending replacement, and isolates clearSession from in-flight flushes', async () => {
  const hooks = installCookieTestEnvironment(new Map());
  const tempDir = mkdtempSync(join(tmpdir(), 'reader-cookie-edge-test-'));
  const markerPath = join(tempDir, '.aux-cookies-migrated.v1');
  try {
    const { CookieSessionStore } = await import(
      `../../entry/src/main/ets/platform/network/CookieSessionStore.ts?edge=${Date.now()}`
    );
    const auxTable = new Map<string, Record<string, unknown>>();
    const cookieKey = (c: Record<string, unknown>): string =>
      `${String(c['scope'])}|${String(c['domain'])}|${String(c['path'])}|${String(c['name'])}`;

    let failUpsert = false;
    let releaseFirstDelete: (() => void) | undefined;
    let firstDeleteBlocked = false;

    const store = new CookieSessionStore();
    store.attachAuxBackend({
      hasMigrationMarker: async () => existsSync(markerPath),
      writeMigrationMarker: async () => { writeFileSync(markerPath, 'migrated-v1\n'); },
      async request(method: string, params: Record<string, unknown>) {
        if (method === 'aux.cookie.delete') {
          if (firstDeleteBlocked) {
            firstDeleteBlocked = false;
            await new Promise<void>((resolve) => { releaseFirstDelete = resolve; });
          }
          return { data: { deleted: auxTable.delete(cookieKey(params)) } };
        }
        if (method === 'aux.cookie.upsertBatch') {
          if (failUpsert) {
            throw new Error('aux busy');
          }
          for (const item of (params['cookies'] as Array<Record<string, unknown>>)) {
            auxTable.set(cookieKey(item), item);
          }
          return { data: { upsertedCount: (params['cookies'] as unknown[]).length } };
        }
        if (method === 'aux.cookie.query') {
          const out = Array.from(auxTable.values()).filter((r) => r['scope'] === params['scope']);
          return { data: { cookies: out } };
        }
        if (method === 'aux.cookie.clear') {
          for (const [k, v] of Array.from(auxTable.entries())) {
            if (v['scope'] === params['scope']) {
              auxTable.delete(k);
            }
          }
          return { data: { removedCount: 0 } };
        }
        throw new Error(`Unexpected ${method}`);
      },
    });
    await store.ensureAuxReady();

    // Finding #4: Pending HttpOnly replacement hides older script-visible DB cookie in getCapability.
    await store.storeResponseCookies('src-vis', 'https://vis.example.com/', [
      'vis=public-db; Path=/; Max-Age=3600',
    ]);
    const capBefore = await store.getCapability({ sessionId: 'src-vis', url: 'https://vis.example.com/' });
    assert.equal((capBefore['cookies'] as unknown[]).length, 1);

    failUpsert = true;
    await store.storeResponseCookies('src-vis', 'https://vis.example.com/', [
      'vis=secret-pending; Path=/; Max-Age=3600; HttpOnly',
    ]);
    const capDuringPending = await store.getCapability({ sessionId: 'src-vis', url: 'https://vis.example.com/' });
    assert.equal(
      (capDuringPending['cookies'] as unknown[]).length,
      0,
      'pending HttpOnly cookie must hide older script-visible DB cookie',
    );
    assert.equal(await store.cookieHeader('src-vis', 'https://vis.example.com/'), 'vis=secret-pending');
    failUpsert = false;

    // Finding #2: Quota enforcement on pendingAuxUpserts caps entries at 256 per session & excludes overflow from observed.
    failUpsert = true;
    const headers: string[] = [];
    for (let i = 0; i < 260; i += 1) {
      headers.push(`c${i}=v${i}; Path=/; Max-Age=3600`);
    }
    const observedQuota = await store.storeResponseCookies('src-quota', 'https://quota.example.com/', headers);
    assert.equal(observedQuota.length, 256, 'overflow cookies beyond per-session cap must NOT be accepted or observed');
    // Same-key replacement still succeeds when at 256 entries.
    const replacedQuota = await store.storeResponseCookies('src-quota', 'https://quota.example.com/', [
      'c0=updated; Path=/; Max-Age=3600',
    ]);
    assert.equal(replacedQuota.length, 1);
    failUpsert = false;
    await store.flush();

    // Finding #3: clearSession concurrent with in-flight flush must not wipe a post-clear login cookie.
    firstDeleteBlocked = true;
    const oldDeletePromise = store.storeResponseCookies('src-race', 'https://race.example.com/', [
      'stale=; Path=/; Max-Age=0',
    ]);
    // Yield once so aux.cookie.delete enters flight and blocks on releaseFirstDelete.
    await new Promise((r) => setTimeout(r, 10));
    const clearPromise = store.clearSession('src-race');
    const newLoginPromise = store.storeResponseCookies('src-race', 'https://race.example.com/', [
      'fresh=login-token; Path=/; Max-Age=3600',
    ]);
    releaseFirstDelete?.();
    await Promise.all([oldDeletePromise, clearPromise, newLoginPromise]);
    assert.equal(
      auxTable.get('src-race|race.example.com|/|fresh')?.['value'],
      'login-token',
      'post-clearSession login cookie must survive older in-flight flush and aux.cookie.clear',
    );
  } finally {
    hooks.deregister();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
