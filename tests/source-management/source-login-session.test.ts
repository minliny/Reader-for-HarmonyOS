import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  SourceLoginScopedState,
  SourceLoginSession,
  assertInteractiveLoginUrl,
  diagnoseInteractiveLoginUrl,
  isLoginCancelledError,
  resolveSourceLoginFailureMessage,
} from '../../entry/src/main/ets/common/SourceLoginSession.ts';
import {
  validateInteractiveCompletion,
} from '../../entry/src/main/ets/common/network/ArkWebExecutionPort.ts';
import { decodeSourceLoginSubmission } from '../../entry/src/main/ets/features/source/application/SourceWire.ts';

test('dynamic login form keeps text/password values and routes button action', () => {
  const session = new SourceLoginSession();
  const state = session.begin({
    sourceId: 'source-a', mode: 'form', loginUrl: 'https://source-a.invalid/login',
    fields: [
      { name: 'username', type: 'text', label: '用户名', hint: '请输入用户名' },
      { name: 'password', type: 'password', default: 'placeholder' },
      { name: 'method', type: 'select', options: ['password', 'code'], default: 'password' },
      { name: 'remember', type: 'toggle', default: 'true' },
      { name: 'submit', type: 'button', action: 'login()' },
    ],
  });
  session.setValue('source-a', state.generation, 'username', 'alice');
  session.setValue('source-a', state.generation, 'password', 'redacted');
  const values = session.beginSubmit('source-a', state.generation);
  assert.deepEqual(values, { password: 'redacted', method: 'password', remember: 'true', username: 'alice' });
  assert.equal(state.fields[4].action, 'login()');
  session.finishSubmit('source-a', state.generation);
});

test('updated login header/info stay source-scoped and explicit headers win', () => {
  const state = new SourceLoginScopedState();
  state.remember('source-a', {
    sourceId: 'source-a', mode: 'form',
    updatedLoginHeader: { Authorization: 'Bearer redacted' },
    updatedLoginInfo: { account: 'alice' },
  });
  assert.deepEqual(state.injectHeaders('source-a', { Accept: 'text/plain' }), {
    Authorization: 'Bearer redacted', Accept: 'text/plain',
  });
  assert.deepEqual(state.injectHeaders('source-b', { Accept: 'text/plain' }), { Accept: 'text/plain' });
  assert.deepEqual(state.info('source-a'), { account: 'alice' });
});

test('decoded login maps replace keys and preserve omitted state for the same source', () => {
  const sourceId = 'source-a';
  const state = new SourceLoginScopedState();
  const apply = (fields: Record<string, unknown>) => state.remember(sourceId,
    decodeSourceLoginSubmission(JSON.parse(JSON.stringify({ sourceId, mode: 'form', ...fields })), sourceId));
  apply({ updatedLoginHeader: { 'X-Legacy': 'fixture', 'X-Keep': 'fixture' },
    updatedLoginInfo: { old: 'fixture', account: 'fixture' } });
  apply({ updatedLoginHeader: { 'X-Keep': 'new' }, updatedLoginInfo: { account: 'new' } });
  assert.deepEqual(state.header(sourceId), { 'X-Keep': 'new' });
  assert.deepEqual(state.info(sourceId), { account: 'new' });
  apply({ updatedLoginHeader: {} });
  assert.deepEqual(state.header(sourceId), {});
  assert.deepEqual(state.info(sourceId), { account: 'new' });
  apply({ updatedLoginInfo: {} });
  assert.deepEqual(state.info(sourceId), {});
  state.clear(sourceId);
  assert.equal(state.header(sourceId), undefined);
});

test('removing a login header replaces the source header without discarding other login state', () => {
  const state = new SourceLoginScopedState();
  state.remember('source-a', { updatedLoginHeader: { Authorization: 'stale' }, updatedLoginInfo: { user: 'a' } });
  state.remember('source-b', { updatedLoginHeader: { Cookie: 'keep' } });
  state.remember('source-a', { removedLoginHeader: true, updatedLoginHeader: { 'X-Session': 'replacement' } });
  assert.deepEqual(state.header('source-a'), { 'X-Session': 'replacement' });
  assert.deepEqual(state.info('source-a'), { user: 'a' });
  assert.deepEqual(state.header('source-b'), { Cookie: 'keep' });
});

test('login submission decodes only an explicit boolean header removal', () => {
  const response = { sourceId: 'source-a', mode: 'form' };
  assert.equal(Object.hasOwn(decodeSourceLoginSubmission(response, 'source-a'), 'removedLoginHeader'), false);
  assert.equal(decodeSourceLoginSubmission({ ...response, removedLoginHeader: false }, 'source-a').removedLoginHeader, false);
  assert.equal(decodeSourceLoginSubmission({ ...response, removedLoginHeader: true }, 'source-a').removedLoginHeader, true);
  assert.throws(() => decodeSourceLoginSubmission({ ...response, removedLoginHeader: 'true' }, 'source-a'), /invalid removedLoginHeader/);
});

test('retired login generation cannot write another source', () => {
  const session = new SourceLoginSession();
  const first = session.begin({ sourceId: 'source-a', mode: 'form', fields: [] });
  session.retire();
  const second = session.begin({ sourceId: 'source-b', mode: 'form', fields: [] });
  assert.throws(() => session.setValue('source-a', first.generation, 'user', 'stale'), /RETIRED/);
  assert.equal(session.isCurrent('source-b', second.generation), true);
});

test('interactive ArkWeb toast overlay passes hit tests through to browser controls', () => {
  const host = readFileSync(new URL('../../entry/src/main/ets/ui/platform/ArkWebExecutionHost.ets', import.meta.url), 'utf8');
  assert.match(
    host,
    /ReaderTransientToast\(\{\s*priority:\s*10,\s*bounded:\s*true\s*\}\)\s*\.width\(this\.safeWidth\(\)\)\.height\(this\.safeHeight\(\)\)\s*\.position\(\{ x: this\.safeLeft\(\), y: this\.safeTop\(\) \}\)\s*\.hitTestBehavior\(HitTestMode\.None\)/,
  );
});

test('diagnoseInteractiveLoginUrl distinguishes valid, empty, relative, and unsupported login URLs without leaking secrets', () => {
  assert.deepEqual(diagnoseInteractiveLoginUrl('https://login.example/auth?token=1'), {
    ok: true,
    url: 'https://login.example/auth?token=1',
  });
  const empty = diagnoseInteractiveLoginUrl('   ');
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, 'EMPTY_LOGIN_URL');

  const relative = diagnoseInteractiveLoginUrl('/user/login?next=/home&token=abc', 'https://novel.example/index?k=secret');
  assert.equal(relative.ok, false);
  if (!relative.ok) {
    assert.equal(relative.code, 'RELATIVE_LOGIN_URL');
    assert.match(relative.message, /相对路径/);
    assert.ok(relative.message.includes('https://novel.example/'));
    assert.ok(!relative.message.includes('secret'));
    assert.ok(!relative.message.includes('token=abc'));
  }

  const relativeBare = diagnoseInteractiveLoginUrl('login.php');
  assert.equal(relativeBare.ok, false);
  if (!relativeBare.ok) assert.equal(relativeBare.code, 'RELATIVE_LOGIN_URL');

  const unsupported = diagnoseInteractiveLoginUrl('javascript:alert(1)');
  assert.equal(unsupported.ok, false);
  if (!unsupported.ok) assert.equal(unsupported.code, 'UNSUPPORTED_LOGIN_URL');
});

test('P0-B2 Boundary 3.1: login cancellation envelopes are recognized and never formatted as English technical errors', () => {
  assert.equal(isLoginCancelledError({ code: 'CANCELLED', message: 'webview.evaluateJavaScript cancelled' }), true);
  assert.equal(isLoginCancelledError({ error: { code: 'CANCELLED', message: 'webview.evaluateJavaScript cancelled' } }), true);
  assert.equal(isLoginCancelledError({ event: { error: { code: 'CANCELLED' } } }), true);
  assert.equal(isLoginCancelledError(new Error('CANCELLED')), true);
  assert.equal(isLoginCancelledError(new Error('SOURCE_LOGIN_SESSION_RETIRED')), true);
  assert.equal(isLoginCancelledError(new Error('network timeout')), false);

  assert.equal(resolveSourceLoginFailureMessage({ code: 'CANCELLED', message: 'webview.evaluateJavaScript cancelled' }), undefined);
  assert.equal(resolveSourceLoginFailureMessage({ error: { code: 'CANCELLED' } }), undefined);
  assert.equal(resolveSourceLoginFailureMessage(new Error('书源登录地址无效')), '书源登录地址无效');
});

test('P0-B2 Boundary 3.4: interactive captcha completion validates blank code before closing popup', () => {
  assert.deepEqual(validateInteractiveCompletion(true, ''), {
    ok: false,
    message: '请输入验证码后再点击完成',
  });
  assert.deepEqual(validateInteractiveCompletion(true, '   \t  '), {
    ok: false,
    message: '请输入验证码后再点击完成',
  });
  assert.deepEqual(validateInteractiveCompletion(true, ' AB12 '), {
    ok: true,
    code: 'AB12',
  });
  assert.deepEqual(validateInteractiveCompletion(false, undefined), {
    ok: true,
    code: undefined,
  });
});

test('R1-A Defect 4: assertInteractiveLoginUrl and resolveSourceLoginFailureMessage never leak query, fragment, or userinfo', () => {
  const cases = [
    {
      rawUrl: '?token=EXAMPLE_QUERY_SECRET',
      baseUrl: 'https://user:pass@novel.example/index?k=BASE_SECRET#frag=1',
      forbidden: ['EXAMPLE_QUERY_SECRET', 'token=', 'BASE_SECRET', 'user', 'pass', '?', '#', '@'],
    },
    {
      rawUrl: '#token=EXAMPLE_HASH_SECRET',
      baseUrl: undefined,
      forbidden: ['EXAMPLE_HASH_SECRET', 'token=', '#', '?', '@'],
    },
    {
      rawUrl: '//user:secret_pass@login.example/auth?token=QS_SECRET#HASH_SECRET',
      baseUrl: undefined,
      forbidden: ['user', 'secret_pass', 'QS_SECRET', 'HASH_SECRET', 'token=', '?', '#', '@'],
    },
    {
      rawUrl: '//user:secret_pass@',
      baseUrl: 'https://novel.example/index',
      forbidden: ['user', 'secret_pass', '@'],
    },
  ];

  for (const testCase of cases) {
    let caught: unknown;
    assert.throws(
      () => assertInteractiveLoginUrl(testCase.rawUrl, testCase.baseUrl),
      (err: Error & { code?: string }) => {
        caught = err;
        return err.code === 'RELATIVE_LOGIN_URL';
      },
    );
    const formatted = resolveSourceLoginFailureMessage(caught);
    assert.ok(formatted !== undefined && formatted.length > 0);
    for (const secret of testCase.forbidden) {
      assert.equal((caught as Error).message.includes(secret), false, `Error message leaked "${secret}" for ${testCase.rawUrl}: ${(caught as Error).message}`);
      assert.equal(formatted.includes(secret), false, `Formatted message leaked "${secret}" for ${testCase.rawUrl}: ${formatted}`);
    }
  }
});

test('R2-A Invariant 4: triple-slash, backslash, and malformed login URLs never leak raw paths or credentials', () => {
  const cases = [
    {
      rawUrl: '///user:EXAMPLE@example.invalid/login?token=QS_SECRET#HASH',
      baseUrl: undefined,
      expectedCode: 'RELATIVE_LOGIN_URL',
      forbidden: ['user', 'EXAMPLE', 'example.invalid', '/login', 'QS_SECRET', 'HASH', '@', '///'],
    },
    {
      rawUrl: '\\\\user:EXAMPLE@example.invalid\\login?token=QS_SECRET',
      baseUrl: 'https://base_user:BASE_PASS@book.example/index?k=BASE_SECRET',
      expectedCode: 'RELATIVE_LOGIN_URL',
      forbidden: ['user', 'EXAMPLE', 'example.invalid', '\\login', 'QS_SECRET', '@', '\\\\', 'base_user', 'BASE_PASS', 'BASE_SECRET'],
    },
    {
      rawUrl: '//\\user:EXAMPLE@example.invalid/login',
      baseUrl: undefined,
      expectedCode: 'RELATIVE_LOGIN_URL',
      forbidden: ['user', 'EXAMPLE', 'example.invalid', '/login', '@'],
    },
    {
      rawUrl: 'https://user:EXAMPLE@',
      baseUrl: undefined,
      expectedCode: 'INVALID_LOGIN_URL',
      forbidden: ['user', 'EXAMPLE', '@'],
    },
    {
      rawUrl: 'ftp://user:EXAMPLE@example.invalid/login',
      baseUrl: undefined,
      expectedCode: 'UNSUPPORTED_LOGIN_URL',
      forbidden: ['user', 'EXAMPLE', 'example.invalid', '/login', '@'],
    },
  ];

  for (const testCase of cases) {
    let caught: unknown;
    assert.throws(
      () => assertInteractiveLoginUrl(testCase.rawUrl, testCase.baseUrl),
      (err: Error & { code?: string }) => {
        caught = err;
        return err.code === testCase.expectedCode;
      },
    );
    const formatted = resolveSourceLoginFailureMessage(caught);
    assert.ok(formatted !== undefined && formatted.length > 0);
    for (const secret of testCase.forbidden) {
      assert.equal((caught as Error).message.includes(secret), false, `Error message leaked "${secret}" for ${testCase.rawUrl}: ${(caught as Error).message}`);
      assert.equal(formatted.includes(secret), false, `Formatted message leaked "${secret}" for ${testCase.rawUrl}: ${formatted}`);
    }
  }
});
