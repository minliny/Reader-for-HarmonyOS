import assert from 'node:assert/strict';
import { createCipheriv, createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { verifyBundledSourceArchive, legacyDuplicateBundledSourceEntry } from '../../scripts/hap-pipeline/signing-and-verify.mjs';

const RAW_ROOT = fileURLToPath(new URL('../../entry/src/main/resources/rawfile/', import.meta.url));
const APP_ROOT = fileURLToPath(new URL('../../entry/src/main/ets/app/', import.meta.url));
const COLLECTION_PATH = fileURLToPath(new URL('../../tools/fixtures/reader-tested-book-source-collection.json', import.meta.url));

const RULE_PAYLOAD_FIELDS = [
  'bookSourceType', 'bookSourceUrl', 'enabledCookieJar', 'header',
  'loginUrl', 'loginUi', 'jsLib', 'searchUrl',
  'ruleSearch', 'ruleBookInfo', 'ruleToc', 'ruleContent',
  'charset', 'coverDecoderJs', 'bookUrlPattern', 'concurrentRate', 'rateLimitUri',
];

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function createJavaShim(baseUrl: string, initialVars: Record<string, string>, onAjax?: (req: string) => string) {
  const vars = { ...initialVars };
  return {
    vars,
    java: {
      get: (key: string): string => vars[key] ?? '',
      put: (key: string, value: string): string => { vars[key] = String(value); return vars[key]; },
      md5Encode: (input: string): string => createHash('md5').update(String(input)).digest('hex'),
      ajax: (req: string): string => onAjax ? onAjax(req) : '',
    },
    baseUrl,
  };
}

test('bundled book sources collection, index, fingerprints, and identity constants are lockstep-verified', () => {
  assert.equal(existsSync(`${RAW_ROOT}reader-tested-book-source-collection.json`), false,
    'duplicate 1.7 MB collection must not be packaged in rawfile/');
  const collectionText = readFileSync(COLLECTION_PATH, 'utf8');
  const indexText = readFileSync(`${RAW_ROOT}bundled-sources/index.json`, 'utf8');
  const idText = readFileSync(`${APP_ROOT}BundledSourceIndexIdentity.ts`, 'utf8');
  const ownerText = readFileSync(`${APP_ROOT}ReaderRuntimeOwner.ts`, 'utf8');

  const sources = JSON.parse(collectionText) as Array<Record<string, unknown>>;
  const index = JSON.parse(indexText) as {
    schemaVersion: number;
    bundleId: string;
    digest: string;
    collectionRecords: number;
    items: Array<{ sourceId: string; itemDigest: string; file: string }>;
  };

  assert.equal(index.schemaVersion, 1);
  assert.equal(index.collectionRecords, sources.length);
  assert.equal(index.digest, sha256Hex(collectionText));
  assert.ok(idText.includes(`'${sha256Hex(indexText)}'`), 'BundledSourceIndexIdentity.ts SHA256 must match index.json');
  assert.ok(ownerText.includes(`'${sha256Hex(collectionText)}'`), 'ReaderRuntimeOwner.ts SHA256 must match collection');

  const byId = new Map(sources.map((source) => [source['bookSourceUrl'] as string, source]));
  assert.equal(index.items.length, byId.size);

  for (const item of index.items) {
    const source = byId.get(item.sourceId);
    assert.ok(source, `Missing source ${item.sourceId}`);
    const picked: Record<string, unknown> = {};
    for (const field of RULE_PAYLOAD_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(source, field)) picked[field] = source[field];
    }
    assert.equal(source['ruleFingerprint'], sha256Hex(canonicalJson(picked)), `Stale ruleFingerprint for ${item.sourceId}`);
    const doc = readFileSync(`${RAW_ROOT}${item.file}`, 'utf8');
    assert.equal(item.itemDigest, sha256Hex(doc), `Stale itemDigest for ${item.sourceId}`);
    assert.deepEqual(JSON.parse(doc), source, `Document mismatch for ${item.sourceId}`);
  }
});

test('all 5 wtzw built-in sources self-heal missing headers and bid without throwing', () => {
  const sources = JSON.parse(
    readFileSync(COLLECTION_PATH, 'utf8'),
  ) as Array<Record<string, unknown>>;
  const wtzwIds = [
    'https://api-bc.wtzw.com',
    'https://api-bc.wtzw.com/',
    'https://api-bc.wtzw.com#♤ycb',
    'https://api-bc.wtzw.com#md',
    'https://api-bc.wtzw.com#yc1101b',
  ];
  const aesKey = Buffer.from('242ccb8230d709e1', 'utf8');
  const iv = Buffer.from('0123456789abcdef', 'utf8');
  const cipher = createCipheriv('aes-128-cbc', aesKey, iv);
  const encrypted = Buffer.concat([iv, cipher.update('Recovered body line', 'utf8'), cipher.final()]).toString('base64');

  for (const id of wtzwIds) {
    const source = sources.find((entry) => entry['bookSourceUrl'] === id)!;
    assert.ok(source, `Missing wtzw source ${id}`);
    assert.ok((source['builtinVersion'] as number) >= 8);

    // 1. ruleBookInfo.tocUrl with cold empty java.get("headers")
    const tocRule = ((source['ruleBookInfo'] as Record<string, string>)['tocUrl'])
      .replace(/^@js:/, '')
      .replace('{{$.id}}', '1805231');
    const tocCtx = createJavaShim('https://api-bc.wtzw.com/api/v4/book/detail?&id=1805231', {});
    const tocResult = String(vm.runInNewContext(tocRule, tocCtx));
    assert.match(tocResult, /^https:\/\/api-ks\.wtzw\.com\/api\/v1\/chapter\/chapter-list\?.*app-version/);
    const parsedHeaders = JSON.parse(tocCtx.vars['headers']);
    assert.equal(parsedHeaders['headers']['app-version'], '51110');
    assert.equal(parsedHeaders['headers']['AUTHORIZATION'], undefined);
    assert.equal(parsedHeaders['headers']['qm-params'], undefined);
    assert.equal(parsedHeaders['headers']['sign'], '9a6db5ba38d52d8015020e9e5c3fac31');

    // 2. ruleContent.content with cold empty java.get("headers") and empty java.get("bid") (recovered from book.bookUrl)
    const contentRule = ((source['ruleContent'] as Record<string, string>)['content']).replace(/^@js:/, '');
    const strippedForQuickJsNodeTest = contentRule.replace(/var javaImport[\s\S]*?with\(javaImport\)[\s\S]*?\n\}\n/,
      'function decode(c){return "__DECODED__:" + c;}\n');
    let capturedAjax = '';
    const contentCtx = {
      ...createJavaShim(
        'https://api-ks.wtzw.com/api/v1/chapter/17089253460004',
        {},
        (req: string) => {
          capturedAjax = req;
          return JSON.stringify({ data: { content: encrypted } });
        },
      ),
      book: { bookUrl: 'https://api-bc.wtzw.com/api/v4/book/detail?&id=1805231' },
    };
    const body = String(vm.runInNewContext(strippedForQuickJsNodeTest, contentCtx));
    assert.equal(body, `__DECODED__:${encrypted}`);
    assert.match(capturedAjax, /^https:\/\/api-ks\.wtzw\.com\/api\/v1\/chapter\/content\?&id=1805231&chapterId=17089253460004&sign=[0-9a-f]+,/);
    assert.ok(capturedAjax.includes('"app-version":"51110"'));

    // 3. Error payload throws explicit message instead of TypeError
    const errCtx = {
      ...createJavaShim(
        'https://api-ks.wtzw.com/api/v1/chapter/17089253460004',
        {},
        () => JSON.stringify({ code: 403, message: 'sign error' }),
      ),
      book: { bookUrl: 'https://api-bc.wtzw.com/api/v4/book/detail?&id=1805231' },
    };
    assert.throws(() => vm.runInNewContext(strippedForQuickJsNodeTest, errCtx), /sign error/);
  }
});

test('idejian sources with js ruleToc.chapterUrl fall back to toc baseUrl bid when java.get(bid) is empty', () => {
  const sources = JSON.parse(
    readFileSync(COLLECTION_PATH, 'utf8'),
  ) as Array<Record<string, unknown>>;
  for (const id of ['https://m.idejian.com/', 'https://www.idejian.com/nansheng']) {
    const source = sources.find((entry) => entry['bookSourceUrl'] === id)!;
    assert.ok(source, `Missing idejian source ${id}`);
    const js = (source['ruleToc'] as Record<string, string>)['chapterUrl'].split('@js:\n')[1];
    const ctx = {
      ...createJavaShim('https://dj.palmestore.com/zybook/u/p/api.php?Act=getChapterListVersion&bid=987654&p4=501656', {}),
      result: '42',
    };
    assert.equal(vm.runInNewContext(js, ctx), 'https://m.idejian.com/book/987654/42.html');
  }
});

test('verifyBundledSourceArchive accepts clean split archive and rejects legacy duplicate, missing, or tampered entries', () => {
  const indexBuf = readFileSync(`${RAW_ROOT}bundled-sources/index.json`);
  const index = JSON.parse(indexBuf.toString('utf8')) as {
    items: Array<{ file: string; itemDigest: string }>;
  };
  const entries = new Map<string, Buffer>([['resources/rawfile/bundled-sources/index.json', indexBuf]]);
  for (const item of index.items) {
    entries.set(`resources/rawfile/${item.file}`, readFileSync(`${RAW_ROOT}${item.file}`));
  }
  const makeZip = (names: string[], map: Map<string, Buffer>) => ({
    names,
    read: (name: string) => {
      const value = map.get(name);
      if (!value) throw new Error(`missing entry: ${name}`);
      return value;
    },
  });
  const expected = { bytes: indexBuf.length, sha256: sha256Hex(indexBuf.toString('utf8')) };
  assert.deepEqual(verifyBundledSourceArchive(makeZip([...entries.keys()], entries), expected, 'ok.hap'), {
    indexBytes: indexBuf.length,
    itemCount: index.items.length,
  });

  // Legacy duplicate 1.7 MB collection must fail verification.
  assert.throws(
    () => verifyBundledSourceArchive(makeZip([...entries.keys(), legacyDuplicateBundledSourceEntry], entries), expected, 'dup.hap'),
    /must not bundle duplicate full collection/,
  );

  // Missing split item must fail verification.
  const firstItemEntry = `resources/rawfile/${index.items[0].file}`;
  assert.throws(
    () => verifyBundledSourceArchive(makeZip([...entries.keys()].filter((name) => name !== firstItemEntry), entries), expected, 'miss.hap'),
    /missing or duplicated/,
  );

  // Tampered split item must fail digest check.
  const tampered = new Map(entries);
  tampered.set(firstItemEntry, Buffer.from('{}', 'utf8'));
  assert.throws(
    () => verifyBundledSourceArchive(makeZip([...tampered.keys()], tampered), expected, 'tamper.hap'),
    /digest mismatch/,
  );
});
