import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

export type HookResolveFn = (
  specifier: string,
  context: unknown,
  nextResolve: (specifier: string, context?: unknown) => unknown,
) => { url: string; shortCircuit: true } | undefined;

export type HookLoadFn = (
  url: string,
  context: unknown,
  nextLoad: (url: string, context?: unknown) => unknown,
) => { format: string; source: string; shortCircuit: true } | undefined;

export interface StrictHarmonyHooksOptions {
  specifiers?: Record<string, string> | Map<string, string>;
  suffixes?: Record<string, string>;
  resolve?: HookResolveFn;
  load?: HookLoadFn;
  loadEts?: boolean;
  stripEtsDecorators?: boolean;
  strictPrefixFallbacks?: boolean;
}

export const STRICT_HILOG_STUB =
  'export default { info() {}, warn() {}, error() {}, debug() {} };';

export const STRICT_PERFORMANCE_KIT_STUB =
  'export const hilog = { info() {}, warn() {}, error() {}, debug() {} };';

export const STRICT_ARKDATA_STUB =
  'export const uniformTypeDescriptor = { getUniformDataTypeByFilenameExtension: () => "" };';

export const STRICT_IMAGEKIT_STUB = 'export const image = {};';

const UTIL_BODY = `{
  TextEncoder: class { encodeInto(v) { return new globalThis.TextEncoder().encode(v); } },
  TextDecoder: { create(e = 'utf-8', o = {}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
  generateRandomUUID: () => '00000000-0000-4000-8000-000000000001',
}`;

export const STRICT_ARKTS_UTIL_STUB = `export const util = ${UTIL_BODY};`;
export const STRICT_OHOS_UTIL_STUB = `export default ${UTIL_BODY};`;

export const READING_COMMON_SPECIFIERS: Readonly<Record<string, string>> = {
  '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  '@ohos.hilog': STRICT_HILOG_STUB,
  '@kit.ArkData': STRICT_ARKDATA_STUB,
  '@kit.ImageKit': STRICT_IMAGEKIT_STUB,
  '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
  '@ohos.util': STRICT_OHOS_UTIL_STUB,
};

export const STRICT_CORE_NAPI_HOST_STUB = `
export default {
  encodeText(text, charset = 'utf-8', maxBytes = 1048576) {
    const enc = String(charset).trim().toLowerCase();
    if (enc !== 'utf-8' && enc !== 'utf8') {
      throw new Error('encodeText in host stub only supports utf-8, got ' + charset);
    }
    const bytes = new globalThis.TextEncoder().encode(String(text));
    if (bytes.byteLength > maxBytes) {
      throw new Error('encodeText exceeds maxBytes ' + maxBytes);
    }
    return bytes;
  },
};
`;

export function createRealCoreHarmonyIndexResolver(importMetaUrl: string): HookResolveFn {
  return (specifier: string, context: unknown, nextResolve: (specifier: string, context?: unknown) => unknown) => {
    if (specifier === '@reader/core-harmony') {
      return nextResolve(
        new URL('../../entry/vendor/core-harmony/Index.ts', importMetaUrl).href,
        context,
      ) as { url: string; shortCircuit: true };
    }
    return undefined;
  };
}

export const READING_COMMON_SUFFIXES: Readonly<Record<string, string>> = {
  '/SourceGateway': 'export class SourceGateway {}',
  '/BookshelfFlowGateway': 'export class BookshelfFlowGateway {}',
  '/ReaderRuntimeOwner':
    'export class ReaderRuntimeOwner { static current() { return new ReaderRuntimeOwner(); } static isCurrent() { return true; } }',
};

export function dataModule(source: string): { url: string; shortCircuit: true } {
  return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true };
}

function strictKitFallbackSource(specifier: string): string {
  return `
function fail(op, prop) {
  const suffix = prop === undefined ? '' : '.' + String(prop);
  throw new Error('[StrictHarmonyHooks] Unstubbed HarmonyOS module access: ' + ${JSON.stringify(specifier)} + suffix + ' (' + op + ')');
}
const strictKit = new Proxy(function () {}, {
  get(_target, prop) {
    if (prop === 'then' || prop === '__esModule') return undefined;
    if (prop === Symbol.toStringTag) return 'StrictUnstubbedHarmonyModule';
    fail('get', prop);
  },
  apply() {
    fail('call');
  },
  construct() {
    fail('construct');
  },
});
export default strictKit;
`;
}

export function registerStrictHarmonyHooks(options: StrictHarmonyHooksOptions = {}) {
  const specifierMap = options.specifiers instanceof Map
    ? options.specifiers
    : new Map(Object.entries(options.specifiers ?? {}));
  const suffixEntries = Object.entries(options.suffixes ?? {});
  const strictPrefixFallbacks = options.strictPrefixFallbacks ?? true;

  const hooksConfig: Parameters<typeof registerHooks>[0] = {
    resolve(specifier, context, nextResolve) {
      if (options.resolve) {
        const custom = options.resolve(specifier, context, nextResolve);
        if (custom !== undefined) return custom;
      }

      const exact = specifierMap.get(specifier);
      if (exact !== undefined) return dataModule(exact);

      for (const [suffix, source] of suffixEntries) {
        if (specifier === suffix || specifier.endsWith(suffix) || specifier.endsWith(`${suffix}.ts`)) {
          return dataModule(source);
        }
      }

      if (strictPrefixFallbacks && (specifier.startsWith('@ohos.') || specifier.startsWith('@kit.') || specifier.startsWith('@hms.'))) {
        return dataModule(strictKitFallbackSource(specifier));
      }

      return nextResolve(specifier, context);
    },
  };

  if (options.load || options.loadEts) {
    hooksConfig.load = (url, context, nextLoad) => {
      if (options.load) {
        const custom = options.load(url, context, nextLoad);
        if (custom !== undefined) return custom;
      }
      if (options.loadEts) {
        const parsedUrl = new URL(url);
        if (parsedUrl.protocol === 'file:' && parsedUrl.pathname.endsWith('.ets')) {
          parsedUrl.search = '';
          parsedUrl.hash = '';
          let source = readFileSync(fileURLToPath(parsedUrl), 'utf8');
          if (options.stripEtsDecorators) {
            source = source.replace(/@(?:Observed|Track|State|Prop|Link|Provide|Consume|Watch|StorageLink|StorageProp|Local|Param|Once|Event)\b(?:\([^)\n]*\))?[ \t]*(?:\r?\n)?/g, '');
          }
          return {
            format: 'module',
            source: stripTypeScriptTypes(source, { mode: 'strip', sourceUrl: parsedUrl.href }),
            shortCircuit: true,
          };
        }
      }
      return nextLoad(url, context);
    };
  }

  return registerHooks(hooksConfig);
}
