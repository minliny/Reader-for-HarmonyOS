import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  READING_COMMON_SPECIFIERS,
  READING_COMMON_SUFFIXES,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: READING_COMMON_SPECIFIERS,
  suffixes: READING_COMMON_SUFFIXES,
});

const { mangaErrorCodeOf, mangaSourceUnavailable, mangaTileNonRetryable, mangaUserError } =
  await import('../../entry/src/main/ets/features/manga/application/MangaSession.ts');
const { MangaAdmissionGateway } =
  await import('../../entry/src/main/ets/features/manga/application/MangaAdmissionGateway.ts');
const { RemoteReadingGatewayError } =
  await import('../../entry/src/main/ets/common/reading/RemoteReadingContract.ts');
const { remoteReadingFailureKindOf } =
  await import('../../entry/src/main/ets/common/reading/RemoteContentAdmission.ts');
hooks.deregister();

const surface = readFileSync(fileURLToPath(new URL(
  '../../entry/src/main/ets/features/manga/ui/MangaReadingSurface.ets', import.meta.url)), 'utf8');

test('mangaErrorCodeOf preserves ReaderCoreRequestError.details across the string boundary', () => {
  const coreError = Object.assign(new Error('chapter failed'), {
    event: { error: { code: 'INTERNAL', message: 'chapter failed', details: {
      reason: 'SOURCE_LOGIN_REQUIRED',
      category: 'SOURCE_AUTH_REQUIRED',
      storageReason: 'SOURCE_SWITCH_PENDING',
    } } },
  });
  const code = mangaErrorCodeOf(coreError);
  assert.ok(code.includes('SOURCE_LOGIN_REQUIRED'));
  assert.ok(code.includes('SOURCE_AUTH_REQUIRED'));
  assert.ok(code.includes('SOURCE_SWITCH_PENDING'));
  assert.match(mangaUserError(code), /书源需要登录或验证/);

  const checkFailed = mangaErrorCodeOf({ message: 'wrapped', details: { reason: 'SOURCE_LOGIN_CHECK_FAILED' } });
  assert.equal(checkFailed, 'wrapped SOURCE_LOGIN_CHECK_FAILED');
  assert.equal(mangaUserError(checkFailed), '书源需要登录或验证，请完成验证后重试。');

  // Negative: duplicate tokens are not appended twice, and empty failures stay stable.
  assert.equal(mangaErrorCodeOf({ message: 'SOURCE_LOGIN_REQUIRED', details: { reason: 'SOURCE_LOGIN_REQUIRED' } }),
    'SOURCE_LOGIN_REQUIRED');
  assert.equal(mangaErrorCodeOf(''), 'MANGA_IMAGE_FAILED');
});

test('mangaUserError and mangaSourceUnavailable distinguish login, disabled sources, and storage reasons', () => {
  for (const code of ['SOURCE_LOGIN_REQUIRED', 'SOURCE_LOGIN_CHECK_FAILED', 'SOURCE_AUTH_REQUIRED']) {
    assert.equal(mangaUserError(code), '书源需要登录或验证，请完成验证后重试。', code);
    assert.equal(mangaSourceUnavailable(code), false, code);
  }
  for (const code of ['SOURCE_DISABLED', 'SOURCE_UNAVAILABLE', 'source_not_found', 'INVALID_PARAMS:SOURCE_DISABLED',
    'unknown sourceId: comic-src', 'disabled source']) {
    assert.match(mangaUserError(code), /书源已停用或删除/, code);
    assert.equal(mangaSourceUnavailable(code), true, code);
  }
  assert.equal(mangaSourceUnavailable('MANGA_IMAGE_FAILED'), false);

  assert.equal(mangaUserError('SOURCE_SWITCH_PENDING'), '正在处理换源，请在换源完成后重试。');
  assert.equal(mangaUserError('SOURCE_SWITCH_CONFLICT'), '换源状态发生冲突，请返回换源页面确认后重试。');
  assert.equal(mangaUserError('CATALOG_PUBLICATION_CHANGED'), '目录已更新，请重新打开书籍后重试。');
  assert.equal(mangaUserError('READING_PREPARATION_FENCE_REJECTED'), '阅读准备状态已更新，请重新打开本章后重试。');
  assert.equal(mangaUserError('LIBRARY_WRITE_SCOPE_STALE'), '书库写入范围已变化，请重新打开书籍后重试。');
  assert.equal(mangaUserError('RESOURCE_EXHAUSTED'), '当前资源占用过高，请稍后重试。');
  assert.equal(mangaUserError('request timed out'), '请求超时，请检查网络后重试。');
  assert.equal(mangaUserError('reader core busy'), '阅读服务正忙，请稍后重试。');
  // Structured details appended after the base message must not degrade the copy.
  assert.equal(mangaUserError('MANGA_SESSION_CONTENT_CHANGED SOURCE_RESPONSE_FORMAT'),
    '章节内容或书源已更新，请重新打开本章。');
  assert.equal(mangaUserError('chapter failed READING_IMAGE_AUTH_REQUIRED SOURCE_AUTH_REQUIRED'),
    '书源需要登录或验证。请完成登录后重试图片。');
  assert.equal(mangaUserError('MANGA_SOURCE_LOGIN_FORM_REQUIRED SOURCE_RESPONSE_FORMAT'),
    '请先在书源管理提交这个书源的登录表单，再重试图片。');
  assert.equal(mangaUserError('READING_IMAGE_RATE_LIMITED SOURCE_HTTP_FAILED'),
    '书源请求过于频繁，请稍后重试。');
  assert.equal(mangaUserError('MANGA_CACHE_STORAGE_FULL STORAGE_FAILURE'),
    '存储空间不足，请释放空间后重试。');
  // Negative: unknown failures keep the generic copy.
  assert.equal(mangaUserError('MANGA_IMAGE_FAILED'), '漫画暂时无法加载，请重试；仍失败时可尝试切换书源。');

  // R5-FB11: deterministic decode, dimension, format, and memory-budget failures are non-retryable.
  for (const code of [
    'MANGA_REGION_MEMORY_BUDGET',
    'MANGA_REGION_OUT_OF_RANGE',
    'MANGA_REGION_FORMAT_UNSUPPORTED',
    'MANGA_REGION_ANIMATION_UNSUPPORTED',
    'READING_IMAGE_FORMAT_UNSUPPORTED',
    'READING_IMAGE_DIMENSIONS',
    'READING_IMAGE_PIXEL_BUDGET',
    'READING_IMAGE_DECODE_WORKING_BUDGET',
    'READING_IMAGE_DECODE_BUDGET',
    'READING_IMAGE_FRAME_COUNT_INVALID',
  ]) {
    assert.equal(mangaTileNonRetryable(code), true, code);
    assert.equal(mangaSourceUnavailable(code), false, `${code} must not pretend source is unavailable`);
  }
  assert.match(mangaUserError('READING_IMAGE_DIMENSIONS'), /大小或内存限制/);
  assert.match(mangaUserError('READING_IMAGE_FORMAT_UNSUPPORTED'), /静态 JPEG、PNG 和 WebP/);
  assert.match(mangaUserError('READING_IMAGE_FRAME_COUNT_INVALID'), /静态 JPEG、PNG 和 WebP/);
  assert.equal(mangaTileNonRetryable('MANGA_TILE_FAILED'), false);
  assert.equal(mangaTileNonRetryable('MANGA_IMAGE_FAILED'), false);
  assert.equal(mangaTileNonRetryable('SOURCE_UNAVAILABLE'), true);
});

test('MangaAdmissionGateway wraps chapter failures as RemoteReadingGatewayError for candidate fallback', async () => {
  const session = {
    identity: { sourceId: 's1', bookId: 'b1' },
    contentKind: 'manga',
    entries: [{ index: 0, url: 'https://example.test/ch/0', title: 'Chapter 0' }],
  } as never;

  const rawFailure = { message: 'source login required', details: { reason: 'SOURCE_LOGIN_REQUIRED', category: 'SOURCE_AUTH_REQUIRED' } };
  const loginGateway = new MangaAdmissionGateway({
    supportsCoreCapability: (capability: string): boolean => capability === 'manga.chapter.v1',
    async request() { throw rawFailure; },
  } as never);
  await assert.rejects(
    () => loginGateway.admit(session, {}, 1, () => true),
    (error: unknown) => error instanceof RemoteReadingGatewayError &&
      remoteReadingFailureKindOf(error) === 'SOURCE_AUTH_REQUIRED',
  );

  const classified = new RemoteReadingGatewayError('sourceVersionChanged', 'changed', 'chapter.content');
  const passthroughGateway = new MangaAdmissionGateway({
    supportsCoreCapability: (capability: string): boolean => capability === 'manga.chapter.v1',
    async request() { throw classified; },
  } as never);
  await assert.rejects(
    () => passthroughGateway.admit(session, {}, 1, () => true),
    (error: unknown) => error === classified,
  );

  // Negative: an empty/unsupported catalog is a typed invalidResponse, not a raw Error.
  const emptyGateway = new MangaAdmissionGateway({
    supportsCoreCapability: (): boolean => true,
    async request() { throw new Error('should not be called'); },
  } as never);
  await assert.rejects(
    () => emptyGateway.admit({ identity: { sourceId: 's1', bookId: 'b1' }, contentKind: 'manga', entries: [] } as never,
      {}, 1, () => true),
    (error: unknown) => error instanceof RemoteReadingGatewayError && error.code === 'invalidResponse',
  );
  await assert.rejects(
    () => emptyGateway.admit(session, {}, 1, () => false),
    (error: unknown) => error instanceof RemoteReadingGatewayError && error.code === 'cancelled',
  );
});

test('MangaReadingSurface threads structured error details into login and unavailable actions', () => {
  assert.match(surface, /import \{[^}]*mangaErrorCodeOf[^}]*mangaTileNonRetryable[^}]*\} from '\.\.\/application\/MangaSession';/);
  assert.match(surface, /upper\.includes\('SOURCE_LOGIN_REQUIRED'\) \|\| upper\.includes\('SOURCE_LOGIN_CHECK_FAILED'\)/);
  assert.match(surface, /private retryActionLabel\(code: string\): string \{/);
  assert.match(surface, /if \(this\.requiresLogin\(code\)\) return '登录书源';/);
  assert.match(surface, /return mangaTileNonRetryable\(code\) \? '' : '重试';/);
  assert.match(surface, /private tileActionDisabled\(code: string\): boolean \{/);
  assert.match(surface, /if \(this\.tileActionDisabled\(code\)\) return;/);
  assert.match(surface, /this\.fail\(mangaErrorCodeOf\(error\)\)/);
  assert.match(surface, /this\.onSaveFailure\(mangaUserError\(mangaErrorCodeOf\(error\)\)\)/);
  assert.match(surface, /this\.retireAdjacent\(pending, true, mangaErrorCodeOf\(error\) \|\| 'MANGA_TILE_FAILED'\)/);
  assert.match(surface, /this\.notifyAdjacentSwitchFailure\(mangaErrorCodeOf\(error\)\)/);
  assert.match(surface, /actionLabel: this\.requiresLogin\(this\.readTileError\(this\.page, this\.region, this\.revision\)\) \? '登录书源' :/);
  assert.match(surface, /if \(this\.retryActionLabel\(this\.actionError\)\.length > 0\) \{/);
  assert.match(surface, /\.enabled\(!this\.busy && !this\.tileActionDisabled\(this\.actionError\)\)/);
  assert.match(surface, /actionLabel: this\.retryActionLabel\(this\.error \|\| this\.tileError\(this\.ordinal\(this\.revision\), 0, this\.revision\)\)/);
});
