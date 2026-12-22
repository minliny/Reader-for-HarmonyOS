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

export function createStrictPerformanceKitStub(options: { warnSpyGlobal?: string } = {}): string {
  if (!options.warnSpyGlobal) return STRICT_PERFORMANCE_KIT_STUB;
  const globalKey = JSON.stringify(options.warnSpyGlobal);
  return `export const hilog = {
  info() {},
  warn(_d, _t, fmt, ...args) {
    const sink = globalThis[${globalKey}];
    if (Array.isArray(sink)) sink.push(String(fmt) + ':' + args.join('|'));
  },
  error() {},
  debug() {},
};`;
}

export const STRICT_ARKUI_FRAME_CALLBACK_STUB = 'export class FrameCallback {}';

export const STRICT_ARKUI_WINDOW_METRICS_STUB = `
export const KeyboardAvoidMode = { OFFSET: 0, RESIZE: 1, NONE: 4 };
export const display = {
  FoldStatus: {
    FOLD_STATUS_UNKNOWN: 0,
    FOLD_STATUS_EXPANDED: 1,
    FOLD_STATUS_FOLDED: 2,
    FOLD_STATUS_HALF_FOLDED: 3,
    FOLD_STATUS_EXPANDED_WITH_SECOND_EXPANDED: 4,
  },
  CornerType: { TOP_LEFT: 0, TOP_RIGHT: 1 },
  isFoldable() { return false; },
  getDefaultDisplaySync() {
    return { id: 0, width: 1080, height: 2400, rotation: 0, densityPixels: 3, scaledDensity: 3 };
  },
  getDisplayByIdSync() { return this.getDefaultDisplaySync(); },
  on() {},
  off() {},
};
export const window = {
  Orientation: { UNSPECIFIED: 0, PORTRAIT: 1, LANDSCAPE: 2, AUTO_ROTATION_UNSPECIFIED: 3 },
  AvoidAreaType: { TYPE_SYSTEM: 0, TYPE_CUTOUT: 1, TYPE_SYSTEM_GESTURE: 2, TYPE_KEYBOARD: 3, TYPE_NAVIGATION_INDICATOR: 4 },
  WindowStatusType: { UNDEFINED: 0, FULL_SCREEN: 1, MAXIMIZE: 2, MINIMIZE: 3, FLOATING: 4, SPLIT_SCREEN: 5 },
};
`;

export const STRICT_BASIC_SERVICES_DEVICE_STUB = `
export const deviceInfo = { deviceType: 'phone' };
export const batteryInfo = { batterySOC: 85 };
`;

export const STRICT_ARKDATA_STUB =
  'export const uniformTypeDescriptor = { getUniformDataTypeByFilenameExtension: () => "" };';

export const STRICT_IMAGEKIT_STUB = 'export const image = {};';

export const STRICT_ABILITY_KIT_STUB =
  'export const common = {}; export const bundleManager = {}; export const wantAgent = { OperationType: { START_ABILITY: 1 }, WantAgentFlags: { UPDATE_PRESENT_FLAG: 1 }, getWantAgent: async (info) => info ?? {} }; export default {};';

export const STRICT_SHA256_CRYPTO_STUB = `
import { createHash } from 'node:crypto';
export default {
  createMd(algorithm) {
    if (algorithm !== 'SHA256') throw new Error('Test crypto stub only supports SHA256');
    const hash = createHash('sha256');
    return {
      async update({ data }) { hash.update(data); },
      async digest() { return { data: new Uint8Array(hash.digest()) }; },
    };
  },
};
`;

export const STRICT_EMPTY_RCP_STUB = 'export const rcp = {};';

export const STRICT_OHOS_URL_STUB = `
class HarmonyURL extends globalThis.URL {
  static parseURL(raw, base) {
    return base !== undefined
      ? new HarmonyURL(raw, typeof base === 'string' ? base : base.href)
      : new HarmonyURL(raw);
  }
}
export default { URL: HarmonyURL };
`;

export interface StrictOhosUtilStubOptions {
  uuidMode?: 'fixed' | 'random' | 'sequence';
  fixedUuid?: string;
  uuidPrefix?: string;
  defaultFatalDecode?: boolean;
  emptyEncodeReturnsUndefined?: boolean;
}

function createUtilModule(mode: 'default' | 'named', options: StrictOhosUtilStubOptions = {}): string {
  const uuidMode = options.uuidMode ?? 'fixed';
  const fixedUuid = options.fixedUuid ?? '00000000-0000-4000-8000-000000000001';
  const uuidPrefix = options.uuidPrefix ?? '00000000-0000-4000-8000-';
  const defaultFatalDecode = options.defaultFatalDecode ?? false;
  const emptyEncodeReturnsUndefined = options.emptyEncodeReturnsUndefined ?? false;

  const encodeImpl = emptyEncodeReturnsUndefined
    ? `v === '' ? undefined : new globalThis.TextEncoder().encode(v)`
    : `new globalThis.TextEncoder().encode(v)`;
  const decodeOptsInit = defaultFatalDecode
    ? `e = 'utf-8', o = { fatal: true }`
    : `e = 'utf-8', o = {}`;
  const uuidSetup = uuidMode === 'sequence'
    ? `let __strictUtilUuidSeq = 0;\n`
    : '';
  const uuidImpl = uuidMode === 'random'
    ? `() => globalThis.crypto.randomUUID()`
    : uuidMode === 'sequence'
      ? `() => ${JSON.stringify(uuidPrefix)} + String(++__strictUtilUuidSeq).padStart(12, '0')`
      : `() => ${JSON.stringify(fixedUuid)}`;

  const body = `{
  TextEncoder: class { encodeInto(v) { return ${encodeImpl}; } },
  TextDecoder: { create(${decodeOptsInit}) { const d = new globalThis.TextDecoder(e, o); return { decodeToString(b) { return d.decode(b); } }; } },
  Base64Helper: class {
    encodeToStringSync(bytes) { return Buffer.from(bytes).toString('base64'); }
    decodeSync(text) { return new Uint8Array(Buffer.from(String(text), 'base64')); }
  },
  LRUCache: class extends Map {
    constructor(capacity = 64) {
      super();
      this.__capacity = capacity > 0 ? capacity : 64;
    }
    get(key) {
      if (!super.has(key)) return undefined;
      const val = super.get(key);
      super.delete(key);
      super.set(key, val);
      return val;
    }
    put(key, value) {
      if (super.has(key)) super.delete(key);
      else if (this.size >= this.__capacity) {
        const first = this.keys().next();
        if (!first.done) super.delete(first.value);
      }
      super.set(key, value);
      return value;
    }
    remove(key) {
      const val = super.get(key);
      super.delete(key);
      return val;
    }
    contains(key) { return super.has(key); }
    get length() { return this.size; }
  },
  generateRandomUUID: ${uuidImpl},
}`;

  return mode === 'named'
    ? `${uuidSetup}export const util = ${body};`
    : `${uuidSetup}export default ${body};`;
}

export function createStrictOhosUtilStub(options: StrictOhosUtilStubOptions = {}): string {
  return createUtilModule('default', options);
}

export const STRICT_ARKTS_UTIL_STUB = createUtilModule('named');
export const STRICT_OHOS_UTIL_STUB = createUtilModule('default');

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
  '/BookshelfFlowGateway':
    "export class BookshelfFlowGateway {} export function bookshelfLibraryClock(revision) { return revision.slice(revision.lastIndexOf('/') + 1); }",
  '/ReaderRuntimeOwner': `export class ReaderRuntimeOwner {
  static #instance = undefined;
  #retired = false;

  static install() {
    if (ReaderRuntimeOwner.#instance === undefined || !ReaderRuntimeOwner.#instance.acceptsNewWork()) {
      ReaderRuntimeOwner.#instance = new ReaderRuntimeOwner();
    }
    return ReaderRuntimeOwner.#instance;
  }

  static current() {
    if (ReaderRuntimeOwner.#instance === undefined) {
      throw new Error('ReaderRuntimeOwner must be installed by EntryAbility');
    }
    return ReaderRuntimeOwner.#instance;
  }

  static directoryStateOwner() {
    return ReaderRuntimeOwner.#instance;
  }

  static isCurrent(owner) {
    return owner !== undefined && ReaderRuntimeOwner.#instance === owner && owner.acceptsNewWork();
  }

  static retire(...args) {
    const owner = args.length === 0 ? ReaderRuntimeOwner.#instance : args[0];
    if (owner === undefined) return;
    if (typeof owner.retire === 'function') {
      owner.retire();
    } else if (ReaderRuntimeOwner.#instance === owner) {
      ReaderRuntimeOwner.#instance = undefined;
    }
  }

  acceptsNewWork() {
    return !this.#retired;
  }

  admitsDirectoryState() {
    return ReaderRuntimeOwner.isCurrent(this) && this.acceptsNewWork();
  }

  retire() {
    this.#retired = true;
    if (ReaderRuntimeOwner.#instance === this) {
      ReaderRuntimeOwner.#instance = undefined;
    }
  }

  async close() {
    this.retire();
  }
}`,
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

      if (
        specifier.endsWith('/build/default/generated/profile/default/BuildProfile') ||
        specifier.endsWith('/build/default/generated/profile/default/BuildProfile.ets') ||
        specifier.endsWith('/build/default/generated/profile/default/BuildProfile.ts')
      ) {
        return dataModule(
          "export const BUILD_MODE_NAME = 'release'; export const DEBUG = false; export default class BuildProfile { static BUILD_MODE_NAME = BUILD_MODE_NAME; static DEBUG = DEBUG; }",
        );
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
