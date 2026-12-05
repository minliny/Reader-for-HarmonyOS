// Shared logic for the bundled-source supply chain: canonical rule payloads,
// rule fingerprints, static admission checks, and reader-cli live runners.
// Consumed by tools/refresh-source-supply-manifest.mjs,
// tools/verify-source-supply-admission.mjs and tools/test-source-supply-chain.mjs.
// The ArkTS mirror of canonicalRulePayloadJson lives in
// entry/src/main/ets/app/BundledBookSourceSupply.ts and must stay byte-identical.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { classifyReaderSource } from '../entry/src/main/ets/common/ReaderSourceCategory.ts';

export function isExternalBundledSource(source) {
  return classifyReaderSource({
    bookSourceType: source.bookSourceType,
    name: source.bookSourceName,
    group: source.bookSourceGroup,
    sourceId: source.bookSourceUrl,
  }) === 'external';
}

export const SUITE_VERSION = 'reader-tested-corpus/1';
export const BUILTIN_VERSION = 6;

// Fields whose content defines what the verification suite certified. Metadata
// (builtin*, verifiedAt, suite version, provenance, defaultEnabled) and user
// state (enabled) are deliberately excluded: they must never change a rule
// fingerprint.
export const RULE_PAYLOAD_FIELDS = [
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

export const REQUIRED_CAPABILITIES = ['search', 'detail', 'toc', 'content'];

// Metadata fields embedded per bundled source (distribution identity only,
// never part of the rule fingerprint). The readerTest* fields are legacy
// upgrade markers from collection versions 1-3 and are not emitted anymore.
export const BUNDLED_METADATA_FIELDS = [
  'builtinId',
  'builtinVersion',
  'readerTestBuiltinVersion',
  'readerBuiltinWithdrawn',
  'readerTestBuiltinWithdrawn',
  'ruleFingerprint',
  'verifiedAt',
  'verificationSuiteVersion',
  'capabilities',
  'provenance',
  'defaultEnabled',
  'readerHistoricalTest',
];

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalize(value[key]);
    }
    return sorted;
  }
  return value;
}

export function rulePayloadJson(source) {
  const picked = {};
  for (const field of RULE_PAYLOAD_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(source, field)) {
      picked[field] = source[field];
    }
  }
  return JSON.stringify(canonicalize(picked));
}

export function ruleFingerprint(source) {
  return sha256Hex(rulePayloadJson(source));
}

// -- static admission checks -------------------------------------------------

export function redactSensitiveText(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return value;
  }
  return value
    .replace(new RegExp(JWT_PATTERN.source.replace(/^\(\?:\^\|\[\^A-Za-z0-9_-\]\)/, '').replace(/\(\?:\$\|\[\^A-Za-z0-9_-\]\)$/, ''), 'g'), '<redacted-jwt>')
    .replace(new RegExp(UUID_PATTERN.source, 'gi'), '<redacted-uuid>')
    .replace(new RegExp(SECRET_PARAM_PATTERN.source, 'gi'), (m) => `${m.slice(0, m.indexOf('=') + 1)}<redacted>`)
    .replace(/(["']?(?:cookie|authorization|proxy-authorization|set-cookie|token|access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|auth[_-]?code|secret|password|passwd|session|sid|signature|sign)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}]+)/gi,
      '$1<redacted>');
}

// Walks every string in the source outside distribution metadata and reports
// paths where an insecure HTTP URL literal appears.  The URI scheme is
// case-insensitive (RFC 3986), so the admission gate must not only match the
// lowercase spelling used by most bundled rules.
export function collectInsecureUrlFindings(source) {
  const findings = [];
  const skip = new Set(BUNDLED_METADATA_FIELDS);
  const walk = (value, path) => {
    if (typeof value === 'string') {
      if (/http:\/\//i.test(value)) {
        findings.push({ path, excerpt: redactSensitiveText(value.slice(0, 160)) });
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`));
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        if (skip.has(key) && path === '') {
          continue;
        }
        walk(value[key], path === '' ? key : `${path}.${key}`);
      }
    }
  };
  walk(source, '');
  return findings;
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const JWT_PATTERN = /(?:^|[^A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:$|[^A-Za-z0-9_-])/;
// Header fields are frequently serialized as a JSON string by Legado. Treat
// authentication material and stable device/user identifiers as credentials;
// a fixed value in a portable bundle is either a secret or a privacy leak.
const SERIALIZED_CREDENTIAL_KEY_PATTERN = /^(?:cookie|authorization|proxy-authorization|token|access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|auth[_-]?code|secret|password|passwd|session|sid|uid|user[-_]?id|device[-_]?uuid|device[-_]?id|imei|imsi|q[-_]?guid|guid|uuid|signature|sign)$/i;
// Query parameters that carry credentials when their value is a fixed literal
// (templates like {{key}} or $.bookId are runtime-substituted, not secrets).
const SECRET_PARAM_PATTERN =
  /[?&](_?token|nid|access_?token|refresh_?token|api_?key|apikey|auth_?code|secret|password|passwd|session|sid|uid|user_?id|device_?(?:uuid|id)|imei|imsi|q[-_]?guid|guid|uuid|signature|sign)=([^&"'{}\s]+)/gi;

function isRuntimeTemplate(value) {
  return /\{\{[^{}]+\}\}/.test(value) ||
    /(?:^|\s)@(?:get|js|css|put|xpath)\s*:/i.test(value) ||
    /(?:^|\s)\$\.?[A-Za-z_]/.test(value);
}

function collectSerializedHeaderSecrets(value, path, findings) {
  if (typeof value !== 'string' || !/(^|\.)header$/i.test(path) || value.trim().length === 0) {
    return;
  }
  try {
    const parsed = JSON.parse(value);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, headerValue] of Object.entries(parsed)) {
        const text = String(headerValue ?? '').trim();
        // Header strings are frequently used as a mini JSON document by
        // Legado sources. Treat fixed token-like fields as credentials too;
        // only runtime templates are safe to retain in a bundled rule.
        if (SERIALIZED_CREDENTIAL_KEY_PATTERN.test(key) && text.length > 0 &&
          !isRuntimeTemplate(text)) {
          findings.push({ path: `${path}.${key}`, kind: 'static-header', excerpt: key });
        }
      }
      return;
    }
  } catch (_) {
    // Some Legado sources use a line-oriented header string instead of JSON.
  }
  const pattern = /(?:^|[\r\n,;{])\s*["']?(cookie|authorization|proxy-authorization|token|access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|auth[_-]?code|secret|password|passwd|session|sid|uid|user[-_]?id|device[-_]?uuid|device[-_]?id|imei|imsi|q[-_]?guid|guid|uuid|signature|sign)["']?\s*[:=]/gi;
  let match;
  while ((match = pattern.exec(value)) !== null) {
    findings.push({ path, kind: 'static-header', excerpt: match[1] });
  }
}

export function collectSecretFindings(source) {
  const findings = [];
  const skip = new Set(BUNDLED_METADATA_FIELDS);
  const walk = (value, path) => {
    if (typeof value === 'string') {
      collectSerializedHeaderSecrets(value, path, findings);
      if (UUID_PATTERN.test(value)) {
        findings.push({ path, kind: 'fixed-uuid', excerpt: '<redacted-uuid>' });
      }
      if (JWT_PATTERN.test(value)) {
        findings.push({ path, kind: 'fixed-jwt', excerpt: '<redacted-jwt>' });
      }
      SECRET_PARAM_PATTERN.reset?.();
      let match;
      const pattern = new RegExp(SECRET_PARAM_PATTERN.source, 'gi');
      while ((match = pattern.exec(value)) !== null) {
        const candidate = match[2];
        if (candidate.length >= 6 && !isRuntimeTemplate(candidate)) {
          findings.push({ path, kind: `fixed-param:${match[1]}`, excerpt: `${match[1]}=<redacted>` });
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`));
      return;
    }
    if (value !== null && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        if (skip.has(key) && path === '') {
          continue;
        }
        // Credential-bearing request headers are a static-secret vector.
        if (SERIALIZED_CREDENTIAL_KEY_PATTERN.test(key) && typeof value[key] === 'string' &&
          value[key].trim().length > 0 && !isRuntimeTemplate(value[key])) {
          findings.push({ path: path === '' ? key : `${path}.${key}`, kind: 'static-header', excerpt: key });
        }
        walk(value[key], path === '' ? key : `${path}.${key}`);
      }
    }
  };
  walk(source, '');
  return findings;
}

// Rules must never synthesize paywall placeholder text in place of content.
export function collectPaywallFindings(source) {
  const findings = [];
  const contentRules = [
    ['ruleContent', source.ruleContent],
    ['ruleBookInfo', source.ruleBookInfo],
  ];
  for (const [section, rules] of contentRules) {
    if (rules === undefined || rules === null || typeof rules !== 'object') {
      continue;
    }
    for (const [key, value] of Object.entries(rules)) {
      if (typeof value !== 'string') {
        continue;
      }
      if (/(这是[^'"]*付费|付费章节|请购买|订阅本章|VIP章节)/.test(value) ||
        /\|\|\s*['"][^'"]*[一-鿿]/.test(value) && /@js|<js>/.test(value)) {
        findings.push({ path: `${section}.${key}`, excerpt: redactSensitiveText(value.slice(0, 160)) });
      }
    }
  }
  return findings;
}

export function validateBundledMetadata(source, expectedSuiteVersion) {
  const errors = [];
  const label = String(source.bookSourceName ?? source.bookSourceUrl ?? '?');
  if (typeof source.builtinId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(source.builtinId)) {
    errors.push(`${label}: builtinId must be a slug`);
  }
  if (!Number.isSafeInteger(source.builtinVersion) || source.builtinVersion < BUILTIN_VERSION) {
    errors.push(`${label}: builtinVersion must be an integer >= ${BUILTIN_VERSION}`);
  }
  if (typeof source.ruleFingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(source.ruleFingerprint)) {
    errors.push(`${label}: ruleFingerprint must be 64 lowercase hex chars`);
  } else if (source.ruleFingerprint !== ruleFingerprint(source)) {
    errors.push(`${label}: ruleFingerprint does not match the canonical rule payload`);
  }
  if (typeof source.verifiedAt !== 'string' || Number.isNaN(Date.parse(source.verifiedAt))) {
    errors.push(`${label}: verifiedAt must be an ISO timestamp`);
  }
  if (typeof source.verificationSuiteVersion !== 'string' ||
    source.verificationSuiteVersion.trim().length === 0) {
    errors.push(`${label}: verificationSuiteVersion must be non-empty`);
  } else if (expectedSuiteVersion !== undefined &&
    source.verificationSuiteVersion !== expectedSuiteVersion) {
    errors.push(`${label}: verificationSuiteVersion must be ${expectedSuiteVersion}`);
  }
  if (!Array.isArray(source.capabilities) || source.capabilities.length === 0) {
    errors.push(`${label}: capabilities must be a non-empty array`);
  } else if (source.defaultEnabled !== false &&
    !REQUIRED_CAPABILITIES.every(capability => source.capabilities.includes(capability))) {
    errors.push(`${label}: default-enabled sources must carry all of ${REQUIRED_CAPABILITIES.join('/')}`);
  }
  if (typeof source.provenance !== 'object' || source.provenance === null ||
    typeof source.provenance.origin !== 'string' || source.provenance.origin.length === 0) {
    errors.push(`${label}: provenance.origin is required`);
  }
  if (typeof source.defaultEnabled !== 'boolean') {
    errors.push(`${label}: defaultEnabled must be a boolean`);
  }
  if (typeof source.enabled !== 'boolean' || source.enabled !== source.defaultEnabled) {
    errors.push(`${label}: enabled must equal defaultEnabled in the bundled document`);
  }
  if (collectInsecureUrlFindings(source).length > 0) {
    errors.push(`${label}: bundled rules must not contain http:// URLs`);
  }
  if (collectSecretFindings(source).length > 0) {
    errors.push(`${label}: bundled rules must not contain fixed credentials`);
  }
  if (collectPaywallFindings(source).length > 0) {
    errors.push(`${label}: bundled rules must not synthesize paywall placeholder content`);
  }
  return errors;
}

// -- reader-cli live runner ---------------------------------------------------

export function runCliTestSource({ cliPath, cwd, sourceFile, keyword, timeoutSec, recordDir, wallLimitMs }) {
  const args = [
    '--test-source', sourceFile,
    '--keyword', keyword,
    '--timeout', String(timeoutSec),
  ];
  if (recordDir !== undefined) {
    args.push('--record', recordDir);
  }
  const startedAt = Date.now();
  const run = spawnSync(cliPath, args, {
    cwd,
    encoding: 'utf8',
    timeout: wallLimitMs,
    maxBuffer: 8 * 1024 * 1024,
  });
  const durationMs = Date.now() - startedAt;
  if (run.error !== undefined) {
    return { ok: false, hang: false, durationMs, error: redactSensitiveText(String(run.error)) };
  }
  if (run.signal !== null) {
    return { ok: false, hang: true, durationMs, error: `terminated by ${run.signal}` };
  }
  let report = null;
  try {
    report = JSON.parse(run.stdout);
  } catch (_) {
    return { ok: false, hang: false, durationMs, error: `invalid JSON stdout: ${redactSensitiveText(run.stdout.slice(-400))} ${redactSensitiveText(run.stderr.slice(-400))}` };
  }
  const levels = report?.levels ?? {};
  const failed = ['L1-import', 'L2-search', 'L3-detail', 'L4-toc', 'L5-content']
    .filter(level => levels[level]?.status !== 'pass');
  return { ok: failed.length === 0, hang: false, durationMs, report, failedLevels: failed };
}

// Extracts multi-book / multi-chapter / transport evidence from one recording.
export function analyzeRecording(recording) {
  const steps = Array.isArray(recording?.steps) ? recording.steps : [];
  const byLevel = {};
  for (const step of steps) {
    (byLevel[step.level] ??= []).push(step);
  }
  const rawBookUrl = recording?.chain?.book_url ??
    byLevel['L3-detail']?.[0]?.url ?? null;
  const bookUrl = rawBookUrl === null ? null : redactSensitiveText(rawBookUrl);
  const insecureRedirectHops = steps
    .filter(step => typeof step.final_url === 'string' && step.final_url.startsWith('http://'))
    .map(step => redactSensitiveText(step.final_url));
  const tocBody = byLevel['L4-toc']?.[0]?.response_body ?? '';
  const chapterCount = countChapterCandidates(tocBody);
  const contentBody = byLevel['L5-content']?.[0]?.response_body ?? '';
  const contentChars = visibleTextLength(contentBody);
  const replacementChars = (contentBody.match(/�/g) ?? []).length;
  return {
    bookUrl,
    chapterCount,
    contentChars,
    replacementRatio: contentBody.length > 0 ? replacementChars / contentBody.length : 0,
    insecureRedirectHops,
    stepUrls: steps.map(step => redactSensitiveText(step.url)),
  };
}

function countChapterCandidates(body) {
  if (body.length === 0) {
    return 0;
  }
  const candidates = [];
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(body);
      let maxArray = 0;
      const isChapterEntry = item =>
        item !== null && typeof item === 'object' &&
        Object.entries(item).some(([key, field]) => {
          if (typeof field === 'string' && /^https?:\/\/|^\//.test(field) && field.length > 4) {
            return true;
          }
          if (/^(seq|chapter_index|chapter_id|cid|idx)$/i.test(key)) {
            return typeof field === 'number' || /^\d+$/.test(String(field));
          }
          return typeof field === 'string' && /第.+[章回节]|Chapter\s*\d+/i.test(field);
        });
      const visit = value => {
        if (Array.isArray(value)) {
          const chapterLike = value.filter(isChapterEntry).length;
          if (chapterLike >= Math.max(1, value.length / 2)) {
            maxArray = Math.max(maxArray, value.length);
          }
          value.forEach(visit);
          return;
        }
        if (value !== null && typeof value === 'object') {
          Object.values(value).forEach(visit);
        }
      };
      visit(parsed);
      if (maxArray > 0) {
        candidates.push(maxArray);
      }
    } catch (_) {
      // fall through to markup heuristics
    }
  }
  candidates.push((body.match(/<a\s[^>]*href=/g) ?? []).length);
  candidates.push((body.match(/<(cp|item|chapter)[\s>/]/g) ?? []).length);
  return Math.max(0, ...candidates);
}

function visibleTextLength(body) {
  return body
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, '')
    .length;
}
