import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { isReaderCoreTransactionPendingError } from '@reader/core-harmony';
import { errorMessageOf } from '../../entry/src/main/ets/app/ErrorMessage.ts';
import { projectOperationFacts } from '../../entry/src/main/ets/app/ReaderOperationFacts.ts';
import { projectPersistedReceipt } from '../../entry/src/main/ets/app/ReaderPersistedReceiptProjection.ts';
import { ReaderWriteEvidence } from '../../entry/src/main/ets/app/ReaderWriteEvidence.ts';
import { httpUrlHostname, isPrivateNetworkTarget } from '../../entry/src/main/ets/platform/network/HttpTransportPolicy.ts';
import { classifyReaderSource } from '../../entry/src/main/ets/features/source/application/ReaderSourceCategory.ts';
import {
  decideSourceOpenRead,
  SOURCE_EXTERNAL_REFRESH_DEBOUNCE_MS,
} from '../../entry/src/main/ets/features/source/application/SourceReadPolicy.ts';
import {
  SourceListIndex,
  SourceListPublication,
  SourceToggleAdmission,
} from '../../entry/src/main/ets/features/source/presentation/SourceListPublication.ts';
import {
  projectSourceV9Check,
  retainSourceV9Check,
  sourceV9AuthenticationDenied,
  sourceV9Supports,
} from '../../entry/src/main/ets/features/source/presentation/SourceManagementV9.ts';
import { storedSourceTransferEvidence } from '../../entry/src/main/ets/features/source/application/SourceTransferPublication.ts';
import {
  MAX_BOOK_SOURCE_DOCUMENT_ENTRIES,
  parseBookSourceDocument,
  prepareGroupedSourceDocument,
  prepareImportCandidate,
  prepareSubscriptionDocument,
  requireBookSourceObject,
  requireBookSourceUrl,
} from '../../entry/src/main/ets/features/source/application/SourceGatewayDocumentParser.ts';
import {
  admitCheckOptions,
  buildGroupedImportOutcome,
  decodeSourceDebugOutcome,
  decodeSourceExportResult,
  decodeSourceGroupCatalog,
  decodeSourceList,
  decodeSourceLoginInspection,
  decodeSourceLoginSubmission,
  optionalString,
  readGroupMutation,
  readGroupedImport,
  readSourceCheckResults,
  readSourceIds,
} from '../../entry/src/main/ets/features/source/application/SourceGatewayWireDecoders.ts';
import { SourceLoginSession } from '../../entry/src/main/ets/features/source/application/SourceLoginSession.ts';

const sourceRoot = new URL('../../entry/src/main/ets/', import.meta.url);
const stripped = (relPath: string): string => {
  const raw = readFileSync(new URL(relPath, sourceRoot), 'utf8');
  return stripTypeScriptTypes(raw.replace(/^import[^;]*;\s*/gm, '')).replace(/^export /gm, '');
};

interface FakeRuntime {
  supportsCoreCapability(cap: string): boolean;
  request(method: string, params: Record<string, unknown>, options?: unknown): Promise<{ data: Record<string, unknown> }>;
  sourceManagementCatalogRevision(): number;
  observeSourceManagementChanges(cb: () => void): () => void;
  removeSourceCookies?(sourceId: string): Promise<void>;
}

function loadSourceGatewayModule(opts: { probeEnabled?: boolean } = {}) {
  const StubProbe = {
    enabled: () => opts.probeEnabled === true,
    emit: () => {},
  };
  const StubRulesMutationOwner = {
    forRuntime: () => undefined,
  };
  class StubRuntimeOwner {
    static isCurrent(owner: unknown) { return owner !== undefined; }
  }
  const StubUrl = {
    URL: {
      parseURL: (raw: string) => new URL(raw),
    },
  };
  const mod = new Function(
    'url',
    'isReaderCoreTransactionPendingError',
    'errorMessageOf',
    'httpUrlHostname',
    'isPrivateNetworkTarget',
    'ReaderRuntimeOwner',
    'classifyReaderSource',
    'RulesMutationOwner',
    'ReaderUIVerificationProbe',
    'matchesSourceOfflineDetectFixture',
    'storedSourceTransferEvidence',
    'MAX_BOOK_SOURCE_DOCUMENT_ENTRIES',
    'parseBookSourceDocument',
    'prepareGroupedSourceDocument',
    'prepareImportCandidate',
    'prepareSubscriptionDocument',
    'requireBookSourceObject',
    'requireBookSourceUrl',
    'admitCheckOptions',
    'buildGroupedImportOutcome',
    'decodeSourceDebugOutcome',
    'decodeSourceExportResult',
    'decodeSourceGroupCatalog',
    'decodeSourceList',
    'decodeSourceLoginInspection',
    'decodeSourceLoginSubmission',
    'optionalString',
    'readGroupMutation',
    'readGroupedImport',
    'readSourceCheckResults',
    'readSourceIds',
    stripped('features/source/application/SourceGateway.ts') +
      '; return { SourceGateway };',
  )(
    StubUrl,
    isReaderCoreTransactionPendingError,
    errorMessageOf,
    httpUrlHostname,
    isPrivateNetworkTarget,
    StubRuntimeOwner,
    classifyReaderSource,
    StubRulesMutationOwner,
    StubProbe,
    () => false,
    storedSourceTransferEvidence,
    MAX_BOOK_SOURCE_DOCUMENT_ENTRIES,
    parseBookSourceDocument,
    prepareGroupedSourceDocument,
    prepareImportCandidate,
    prepareSubscriptionDocument,
    requireBookSourceObject,
    requireBookSourceUrl,
    admitCheckOptions,
    buildGroupedImportOutcome,
    decodeSourceDebugOutcome,
    decodeSourceExportResult,
    decodeSourceGroupCatalog,
    decodeSourceList,
    decodeSourceLoginInspection,
    decodeSourceLoginSubmission,
    optionalString,
    readGroupMutation,
    readGroupedImport,
    readSourceCheckResults,
    readSourceIds,
  ) as { SourceGateway: new (owner: FakeRuntime) => { loadSources(sourceId?: string, includeReports?: boolean, current?: () => boolean): Promise<Array<Record<string, unknown>>> } };
  return mod.SourceGateway;
}

function loadSourceOrchestratorModule(opts: { probeEnabled?: boolean } = {}) {
  const SourceGateway = loadSourceGatewayModule(opts);
  const StubProbe = {
    enabled: () => opts.probeEnabled === true,
    emit: () => {},
  };
  class StubRuntimeOwner {
    static isCurrent(owner: unknown) { return owner !== undefined; }
  }
  class SourceInitialMembershipUnconfirmed extends Error {}
  const hilog = { warn() {}, info() {}, error() {}, debug() {} };
  const mod = new Function(
    'SourceGateway',
    'SourceInitialMembershipUnconfirmed',
    'decideSourceOpenRead',
    'SOURCE_EXTERNAL_REFRESH_DEBOUNCE_MS',
    'projectSourceV9Check',
    'retainSourceV9Check',
    'sourceV9AuthenticationDenied',
    'sourceV9Supports',
    'SourceListIndex',
    'SourceListPublication',
    'SourceToggleAdmission',
    'ReaderRuntimeOwner',
    'ReaderWriteEvidence',
    'projectOperationFacts',
    'projectPersistedReceipt',
    'errorMessageOf',
    'ReaderUIVerificationProbe',
    'OFFLINE_DETECT_CORE_REASON',
    'PUBLIC_OFFLINE_DETECT_SOURCE_URL',
    'sourceVerificationOfflineDetectIdentity',
    'sourceVerificationOpening',
    'sourceVerificationRecoveryControl',
    'sourceVerificationRowLoginControl',
    'sourceVerificationToggleAnchor',
    'hilog',
    'isReaderCoreTransactionPendingError',
    'SourceLoginSession',
    stripped('features/source/application/SourceOrchestratorVerification.ts') + '\n' +
      stripped('features/source/application/SourceCheckProjectionStore.ts') + '\n' +
      stripped('features/source/application/SourceOrchestratorLoginFlow.ts') + '\n' +
      stripped('features/source/application/SourceOrchestratorMutations.ts') + '\n' +
      stripped('features/source/application/SourceOrchestrator.ets') +
      '; return { SourceOrchestrator };',
  )(
    SourceGateway,
    SourceInitialMembershipUnconfirmed,
    decideSourceOpenRead,
    SOURCE_EXTERNAL_REFRESH_DEBOUNCE_MS,
    projectSourceV9Check,
    retainSourceV9Check,
    sourceV9AuthenticationDenied,
    sourceV9Supports,
    SourceListIndex,
    SourceListPublication,
    SourceToggleAdmission,
    StubRuntimeOwner,
    ReaderWriteEvidence,
    projectOperationFacts,
    projectPersistedReceipt,
    errorMessageOf,
    StubProbe,
    'offline',
    'https://offline-detect.reader-phase1.invalid/',
    () => undefined,
    () => undefined,
    () => undefined,
    () => undefined,
    () => undefined,
    hilog,
    isReaderCoreTransactionPendingError,
    SourceLoginSession,
  ) as {
    SourceOrchestrator: {
      forRuntime(owner: FakeRuntime): {
        prewarm(): Promise<void>;
        attachPresentation(
          id: string,
          emit: (sources: Array<Record<string, unknown>>) => void,
          current: () => boolean,
          status: (kind: string, message: string) => void,
          projection: (p: Record<string, unknown>) => void,
        ): boolean;
        open(forceReload?: boolean, explicitLoading?: boolean): void;
        loadGroups(force?: boolean): Promise<{ revision: number; groups: Array<{ groupId: string; name: string }> }>;
        toggleSources(ids: string[], enabled: boolean, onApplied?: () => void, suppressSuccessStatus?: boolean): void;
        deleteSources(ids: string[], onApplied?: () => void): void;
      } | undefined;
    };
  };
  return mod.SourceOrchestrator;
}

test('SourceGateway.loadSources requests includeBookSource:false when summary capability exists and reads summary metadata', async () => {
  const SourceGateway = loadSourceGatewayModule({ probeEnabled: false });
  const calls: Array<Record<string, unknown>> = [];
  const gateway = new SourceGateway({
    supportsCoreCapability: (cap: string) => cap === 'source.list.summary.v1',
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    request: async (_method: string, params: Record<string, unknown>) => {
      calls.push(params);
      return {
        data: {
          sources: [
            {
              sourceId: 'https://manga.example.test/',
              name: 'Manga Summary',
              baseUrl: 'https://manga.example.test/',
              enabled: true,
              enabledExplore: false,
              sourceVersion: 'v1',
              bookSourceGroup: ' 漫画 · 精选 ',
              bookSourceType: 2,
              loginUrl: 'https://manga.example.test/login',
            },
          ],
          total: 1,
        },
      };
    },
  });

  const rows = await gateway.loadSources(undefined, false, () => true);
  assert.deepEqual(calls, [{ includeBookSource: false }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].group, '漫画 · 精选');
  assert.equal(rows[0].category, 'comic');
  assert.equal(rows[0].loginUrl, 'https://manga.example.test/login');
});

test('SourceGateway.loadSources omits includeBookSource without capability and reads nested bookSource', async () => {
  const SourceGateway = loadSourceGatewayModule({ probeEnabled: false });
  const calls: Array<Record<string, unknown>> = [];
  const gateway = new SourceGateway({
    supportsCoreCapability: () => false,
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    request: async (_method: string, params: Record<string, unknown>) => {
      calls.push(params);
      return {
        data: {
          sources: [
            {
              sourceId: 'https://novel.example.test/',
              name: 'Novel Full',
              baseUrl: 'https://novel.example.test/',
              enabled: true,
              enabledExplore: true,
              bookSource: {
                bookSourceGroup: '小说',
                bookSourceType: 0,
                loginUrl: 'https://novel.example.test/auth',
              },
            },
          ],
          total: 1,
        },
      };
    },
  });

  const rows = await gateway.loadSources(undefined, false, () => true);
  assert.deepEqual(calls, [{}]);
  assert.equal(rows[0].group, '小说');
  assert.equal(rows[0].category, 'novel');
  assert.equal(rows[0].loginUrl, 'https://novel.example.test/auth');
});

test('SourceOrchestrator.prewarm deduplicates, caches groups by revision, and fires batch onApplied + status', async () => {
  const SourceOrchestrator = loadSourceOrchestratorModule({ probeEnabled: false });
  let listCalls = 0;
  let groupCalls = 0;
  let externalListener: (() => void) | undefined;
  let revision = 1;
  const statuses: Array<{ kind: string; message: string }> = [];
  let latestRows: Array<Record<string, unknown>> = [];

  const runtime: FakeRuntime = {
    supportsCoreCapability: (cap: string) =>
      cap === 'source.list.summary.v1' || cap === 'source.group.metadata.v1',
    sourceManagementCatalogRevision: () => revision,
    observeSourceManagementChanges: (cb: () => void) => {
      externalListener = cb;
      return () => { externalListener = undefined; };
    },
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'source.list') {
        listCalls += 1;
        return {
          data: {
            sources: [
              {
                sourceId: 'https://s1.test/',
                name: 'S1',
                baseUrl: 'https://s1.test/',
                enabled: false,
                enabledExplore: false,
              },
              {
                sourceId: 'https://s2.test/',
                name: 'S2',
                baseUrl: 'https://s2.test/',
                enabled: false,
                enabledExplore: false,
              },
            ],
            total: 2,
          },
        };
      }
      if (method === 'source.group.catalog') {
        groupCalls += 1;
        return {
          data: {
            version: 1,
            revision,
            groups: [{ groupId: 'g1', name: 'Group 1' }],
            memberships: [],
          },
        };
      }
      if (method === 'source.update') {
        return {
          data: {
            source: {
              sourceId: params['sourceId'],
              name: params['sourceId'] === 'https://s1.test/' ? 'S1' : 'S2',
              baseUrl: params['sourceId'],
              enabled: params['enabled'] === true,
              enabledExplore: false,
            },
          },
        };
      }
      if (method === 'source.delete') {
        return { data: { deleted: 1 } };
      }
      return { data: {} };
    },
  };

  const orchestrator = SourceOrchestrator.forRuntime(runtime)!;
  const firstPrewarm = orchestrator.prewarm();
  const secondPrewarm = orchestrator.prewarm();
  assert.equal(firstPrewarm, secondPrewarm);
  await firstPrewarm;
  assert.equal(listCalls, 1);
  assert.equal(groupCalls, 1);

  assert.equal(
    orchestrator.attachPresentation(
      'page-1',
      (rows) => { latestRows = rows; },
      () => true,
      (kind, message) => { statuses.push({ kind, message }); },
      () => {},
    ),
    true,
  );
  orchestrator.open();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(listCalls, 1, 'open() must reuse prewarmed snapshot on matching revision');
  assert.equal(latestRows.length, 2);

  await orchestrator.loadGroups();
  assert.equal(groupCalls, 1, 'loadGroups() caches by revision');
  revision = 2;
  externalListener?.();
  await orchestrator.loadGroups();
  assert.equal(groupCalls, 2, 'external change invalidates cached groups');

  let toggleApplied = 0;
  orchestrator.toggleSources(['https://s1.test/', 'https://s2.test/'], true, () => { toggleApplied += 1; });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(toggleApplied, 1);
  assert.ok(statuses.some((s) => s.kind === 'success' && s.message.includes('已启用 2 个书源')));

  let deleteApplied = 0;
  orchestrator.deleteSources(['https://s1.test/'], () => { deleteApplied += 1; });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(deleteApplied, 1);
});

test('disabling/re-enabling sources preserves login cookies & loginState while deletion still clears cookies', async () => {
  const SourceOrchestrator = loadSourceOrchestratorModule({ probeEnabled: false });
  const clearedCookieIds: string[] = [];
  const statuses: Array<{ kind: string; message: string }> = [];
  let sourceEnabled = true;

  const runtime: FakeRuntime = {
    supportsCoreCapability: (cap: string) => cap === 'source.list.summary.v1',
    sourceManagementCatalogRevision: () => 1,
    observeSourceManagementChanges: () => () => {},
    clearSourceCookieSession: async (id: string) => { clearedCookieIds.push(id); },
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'source.list') {
        return {
          data: {
            sources: [
              {
                sourceId: 'https://login-a.test/',
                name: 'Login A',
                baseUrl: 'https://login-a.test/',
                enabled: sourceEnabled,
                enabledExplore: false,
                loginUrl: 'https://login-a.test/login',
              },
              {
                sourceId: 'https://login-b.test/',
                name: 'Login B',
                baseUrl: 'https://login-b.test/',
                enabled: sourceEnabled,
                enabledExplore: false,
                loginUrl: 'https://login-b.test/login',
              },
            ],
            total: 2,
          },
        };
      }
      if (method === 'source.group.catalog') {
        return { data: { version: 1, revision: 1, groups: [], memberships: [] } };
      }
      if (method === 'source.update') {
        sourceEnabled = params['enabled'] === true;
        return {
          data: {
            source: {
              sourceId: params['sourceId'],
              name: 'Login Source',
              baseUrl: params['sourceId'],
              enabled: sourceEnabled,
              enabledExplore: false,
            },
          },
        };
      }
      if (method === 'source.delete') {
        return { data: { deleted: 1 } };
      }
      return { data: {} };
    },
  };

  const orchestrator = SourceOrchestrator.forRuntime(runtime)!;
  orchestrator.attachPresentation(
    'page-toggle-login',
    () => {},
    () => true,
    (kind, message) => { statuses.push({ kind, message }); },
    () => {},
  );
  orchestrator.open();
  await new Promise((r) => setTimeout(r, 15));

  let disableApplied = 0;
  orchestrator.toggleSources(['https://login-a.test/', 'https://login-b.test/'], false, () => { disableApplied += 1; }, true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(disableApplied, 1);
  assert.deepEqual(clearedCookieIds, [], 'Disabling sources must NOT clear login cookies');
  assert.equal(
    statuses.some((s) => s.kind === 'success' && s.message.includes('已停用')),
    false,
    'suppressSuccessStatus=true suppresses bulk toggle status toast',
  );

  // projectSourceV9Check preserves verified loginState when disabled.
  const disabledProjected = projectSourceV9Check(
    {
      sourceId: 'https://login-a.test/',
      name: 'Login A',
      baseUrl: 'https://login-a.test/',
      enabled: false,
      enabledExplore: false,
      category: 'novel',
      loginUrl: 'https://login-a.test/login',
    },
    [],
    undefined,
    0,
    false,
    true,
  );
  assert.equal(disabledProjected.loginState, 'verified');

  // Re-enabling preserves cookies as well.
  let undoApplied = 0;
  orchestrator.toggleSources(['https://login-a.test/', 'https://login-b.test/'], true, () => { undoApplied += 1; }, true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(undoApplied, 1);
  assert.deepEqual(clearedCookieIds, []);

  // Deletion must still clean up cookies.
  let deleteApplied = 0;
  orchestrator.deleteSources(['https://login-a.test/'], () => { deleteApplied += 1; });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(deleteApplied, 1);
  assert.deepEqual(clearedCookieIds, ['https://login-a.test/']);
});
