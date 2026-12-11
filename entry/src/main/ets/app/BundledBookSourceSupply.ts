import common from '@ohos.app.ability.common';
import fileIo from '@ohos.file.fs';
import cryptoFramework from '@ohos.security.cryptoFramework';
import util from '@ohos.util';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { errorMessageOf } from '../common/ErrorMessage';
import type { JsonObject } from '@reader/core-harmony';

const LOG_DOMAIN = 0x5244;
const LEDGER_FILE_NAME = 'reader-builtin-source-ledger.json';
const LEDGER_SCHEMA_VERSION = 1;

// Source identities shipped in legacy collection version 1. They seed the
// withdrawal ledger on devices upgrading from the pre-productized bundle,
// where no ledger exists yet, so later removals are still detected and retired.
const KNOWN_V1_SOURCE_IDS: string[] = [
  'https://m.idejian.com',
  'https://dushu.baidu.com/',
  'https://ubook.reader.qq.com/',
  'https://www.jjwxc.net/',
  'https://m.qidian.com#ReaderTestBuiltin',
  'https://novel.cooks.tw',
  'https://fiction.fengduxiaoshuo.com',
  'https://m.sfacg.com',
];

// Must stay byte-identical with tools/source-supply-lib.mjs RULE_PAYLOAD_FIELDS.
const RULE_PAYLOAD_FIELDS: string[] = [
  'bookSourceType',
  'bookSourceUrl',
  'enabledCookieJar',
  'header',
  'loginUrl',
  'loginUi',
  'jsLib',
  'searchUrl',
  'ruleSearch',
  'ruleBookInfo',
  'ruleToc',
  'ruleContent',
  'charset',
  'coverDecoderJs',
  'bookUrlPattern',
  'concurrentRate',
  'rateLimitUri',
];

export type BundledSourceLedgerEntry = {
  builtinId: string;
  sourceId: string;
};

export async function sha256Hex(text: string): Promise<string> {
  const digest = cryptoFramework.createMd('SHA256');
  await digest.update({ data: new util.TextEncoder().encodeInto(text) });
  const output = await digest.digest();
  const alphabet = '0123456789abcdef';
  let result = '';
  for (const byte of output.data) {
    result += alphabet.charAt((byte >>> 4) & 0x0f);
    result += alphabet.charAt(byte & 0x0f);
  }
  return result;
}

function canonicalJson(value: object | string | number | boolean | null | undefined | object[]): string {
  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const item = (value as Record<string, object | string | number | boolean | null>)[key];
      parts.push(`${JSON.stringify(key)}:${canonicalJson(item)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Canonical serialization of the fields that define what the verification
 * suite certified. Must stay byte-identical with the node implementation in
 * tools/source-supply-lib.mjs; both sides feed the same SHA-256.
 */
export function canonicalRulePayloadJson(source: JsonObject): string {
  const picked: JsonObject = {};
  for (const field of RULE_PAYLOAD_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(source, field)) {
      picked[field] = source[field];
    }
  }
  return canonicalJson(picked);
}

/**
 * Persistent record of every builtin source identity this installation has
 * ever seeded. Read-only for upgrades from pre-`source.supply.v1` releases.
 */
export class BundledSourceLedger {
  private readonly entries: BundledSourceLedgerEntry[];
  private readonly persisted: boolean;

  private constructor(entries: BundledSourceLedgerEntry[], persisted: boolean = false) {
    this.entries = entries;
    this.persisted = persisted;
  }

  static async load(context: common.UIAbilityContext): Promise<BundledSourceLedger> {
    const path = `${context.filesDir}/${LEDGER_FILE_NAME}`;
    let text: string;
    try {
      text = await fileIo.readText(path);
    } catch (error) {
      const code = (error as { code?: number | string } | undefined)?.code;
      if (code === 13900002 || code === 'ENOENT') return BundledSourceLedger.seedV1();
      // A failed read cannot establish that a newer ownership ledger is
      // absent. Leave it intact and retry supply from a fresh read.
      throw error;
    }
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const installed = parsed['installed'];
      if (parsed['schemaVersion'] !== LEDGER_SCHEMA_VERSION || !Array.isArray(installed)) {
        return BundledSourceLedger.seedV1();
      }
      const entries: BundledSourceLedgerEntry[] = [];
      for (const raw of installed) {
        if (typeof raw !== 'object' || raw === null) {
          continue;
        }
        const record = raw as Record<string, unknown>;
        if (typeof record['sourceId'] !== 'string' || record['sourceId'].length === 0) {
          continue;
        }
        entries.push({
          builtinId: typeof record['builtinId'] === 'string' ? record['builtinId'] : '',
          sourceId: record['sourceId'],
        });
      }
      if (entries.length === 0) {
        return BundledSourceLedger.seedV1();
      }
      return new BundledSourceLedger(entries, true);
    } catch (error) {
      hilog.error(LOG_DOMAIN, 'Reader',
        'Bundled source ledger unreadable, resetting to v1 seed: %{private}s', errorMessageOf(error));
      return BundledSourceLedger.seedV1();
    }
  }

  private static seedV1(): BundledSourceLedger {
    return new BundledSourceLedger(KNOWN_V1_SOURCE_IDS.map(sourceId => ({
      builtinId: '',
      sourceId,
    })));
  }

  persistedSourceIds(): string[] { return this.persisted ? this.entries.map(entry => entry.sourceId) : []; }
}
