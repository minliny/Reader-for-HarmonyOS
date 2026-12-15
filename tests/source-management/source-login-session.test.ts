import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  SourceLoginScopedState,
  SourceLoginSession,
  diagnoseInteractiveLoginUrl,
} from '../../entry/src/main/ets/common/SourceLoginSession.ts';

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
  state.remember('source-a', { sourceId: 'source-a', mode: 'form', updatedLoginHeader: { 'X-Trace': 'redacted' } });
  assert.deepEqual(state.header('source-a'), { Authorization: 'Bearer redacted', 'X-Trace': 'redacted' });
  state.clear('source-a');
  assert.equal(state.header('source-a'), undefined);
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
