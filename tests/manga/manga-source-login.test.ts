import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_CORE_NAPI_HOST_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  createRealCoreHarmonyIndexResolver,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const loginMockState = {
  openCalls: 0,
  capturedCurrent: undefined as (() => boolean) | undefined,
  openPromise: undefined as Promise<void> | undefined,
  resolveOpen: undefined as (() => void) | undefined,
  rejectOpen: undefined as ((err: unknown) => void) | undefined,
};

(globalThis as Record<string, unknown>).__mangaLoginTestState = loginMockState;

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  resolve: createRealCoreHarmonyIndexResolver(import.meta.url),
  specifiers: {
    'libreader_core_napi.so': STRICT_CORE_NAPI_HOST_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
  },
  suffixes: {
    '/SourceGateway': `
      export class SourceGateway {
        async loadSourcesForIds(ids) {
          return ids.map(sourceId => ({ sourceId, name: 'TestMangaSource', enabled: true, loginUrl: 'https://manga.example/login' }));
        }
        async inspectLogin(sourceId) {
          return { sourceId, mode: 'webview', loginUrl: 'https://manga.example/login', fields: [] };
        }
        async clearSourceCheckReports() {
          return { supported: true, clearedCount: 1, sourceIds: [] };
        }
      }
    `,
    '/SourceSwitchGateway': 'export function sourceSwitchCandidateKey(c) { return c?.sourceId ?? ""; }',
    '/ReadingSessionGateway': 'export class ReadingSessionGateway {}',
    '/ReadingBookDetail': 'export function remoteReadingSeedForSession() { return {}; }',
    '/MangaSession': 'export class MangaSessionGateway {}',
    '/MangaSourceSwitchGateway': `
      export class MangaSourceSwitchGateway {}
      export class MangaSwitchChapterSelectionRequired extends Error {}
      export class MangaSwitchRecoveryError extends Error {}
    `,
  },
});

const { MangaSourceLogin } = await import('../../entry/src/main/ets/features/manga/presentation/MangaSourceSwitchPresentation.ets');
const { resolveMangaLoginRetryRecovery } = await import('../../entry/src/main/ets/features/manga/presentation/MangaControlPolicy.ts');
hooks.deregister();

test('P0-B2 Boundary 3.3: manga webview login survives temporary external-app backgrounding while still cancelling on real reading exit', async () => {
  const owner = {
    sourceHost: {
      openSourceLogin: (
        _sourceId: string,
        _url: string,
        _name: string,
        isCurrent: () => boolean,
      ) => {
        loginMockState.openCalls += 1;
        loginMockState.capturedCurrent = isCurrent;
        return new Promise<void>((resolve, reject) => {
          loginMockState.resolveOpen = resolve;
          loginMockState.rejectOpen = reject;
        });
      },
    },
  };

  const scene = {
    owner: owner as never,
    sourceId: 'manga-src-1',
    navigation: 3,
    mounting: 1,
    readerIdentity: 'manga-src-1::book-1',
    chapterRequest: 5,
    foreground: true,
    route: 'reading',
    sessionActive: true,
    contentKind: 'manga',
    sourceSwitchVisible: false,
    candidateVisible: false,
  };

  const login = new MangaSourceLogin();

  // Launching while already backgrounded still rejects.
  scene.foreground = false;
  await assert.rejects(login.openCurrent(() => ({ ...scene })), /MANGA_SESSION_CANCELLED/);
  assert.equal(loginMockState.openCalls, 0);

  // Launch in foreground -> switch to external App (foreground=false) -> isCurrent MUST stay true!
  scene.foreground = true;
  const pending = login.openCurrent(() => ({ ...scene }));
  for (let i = 0; i < 10 && loginMockState.capturedCurrent === undefined; i += 1) {
    await Promise.resolve();
  }
  assert.ok(loginMockState.capturedCurrent);
  assert.equal(loginMockState.capturedCurrent!(), true);

  // User switches to external app (WeChat/Browser/SMS) to complete verification.
  scene.foreground = false;
  assert.equal(loginMockState.capturedCurrent!(), true);

  // User returns to Reader and completes login.
  scene.foreground = true;
  assert.equal(loginMockState.capturedCurrent!(), true);
  loginMockState.resolveOpen?.();
  await pending;

  // Launch again and verify real reading session exit DOES invalidate isCurrent immediately.
  loginMockState.capturedCurrent = undefined;
  const pending2 = login.openCurrent(() => ({ ...scene }));
  for (let i = 0; i < 10 && loginMockState.capturedCurrent === undefined; i += 1) {
    await Promise.resolve();
  }
  assert.equal(loginMockState.capturedCurrent!(), true);
  scene.route = 'bookshelf';
  assert.equal(loginMockState.capturedCurrent!(), false);
  scene.route = 'reading';
  scene.sessionActive = false;
  assert.equal(loginMockState.capturedCurrent!(), false);
  scene.sessionActive = true;
  scene.chapterRequest = 6;
  assert.equal(loginMockState.capturedCurrent!(), false);
  loginMockState.rejectOpen?.({ code: 'CANCELLED', message: 'webview.evaluateJavaScript cancelled' });
  await assert.rejects(pending2, { code: 'CANCELLED' });
});

test('P0-B2 Boundary 3.2: manga login cancel preserves cancellation semantics and original login recovery entry instead of MANGA_IMAGE_FAILED', () => {
  const cancelledObj = { code: 'CANCELLED', message: 'webview.evaluateJavaScript cancelled', retryable: false };
  const cancelledErr = new Error('MANGA_SESSION_CANCELLED');

  assert.deepEqual(resolveMangaLoginRetryRecovery('READING_IMAGE_AUTH_REQUIRED', cancelledObj), {
    cancelled: true,
    preservedErrorCode: 'READING_IMAGE_AUTH_REQUIRED',
  });
  assert.deepEqual(resolveMangaLoginRetryRecovery('READING_IMAGE_ACCESS_DENIED', cancelledErr), {
    cancelled: true,
    preservedErrorCode: 'READING_IMAGE_ACCESS_DENIED',
  });

  const nonCancel = resolveMangaLoginRetryRecovery('READING_IMAGE_AUTH_REQUIRED', new Error('MANGA_SOURCE_LOGIN_UNAVAILABLE'));
  assert.equal(nonCancel.cancelled, false);
  assert.equal(nonCancel.preservedErrorCode, 'MANGA_SOURCE_LOGIN_UNAVAILABLE');
});
