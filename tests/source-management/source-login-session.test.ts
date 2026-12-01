import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { SourceLoginScopedState, SourceLoginSession } from '../../entry/src/main/ets/features/source/application/SourceLoginSession.ts';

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

test('source-management mounts the dynamic login form and keeps the URL webview fallback', () => {
  const surface = readFileSync(new URL('../../entry/src/main/ets/features/source/ui/SourceJourneySurface.ets', import.meta.url), 'utf8');
  const overlay = readFileSync(new URL('../../entry/src/main/ets/features/source/ui/SourceLoginOverlay.ets', import.meta.url), 'utf8');
  assert.match(surface, /inspectLogin\(id, this\.identity\)/);
  assert.match(surface, /SourceLoginOverlay\(\{ state: this\.loginForm/);
  assert.match(surface, /host\.submitLoginForm\(/);
  assert.match(overlay, /field\.type === 'text' \|\| field\.type === 'password'/);
  assert.match(overlay, /ReaderToggle/);
  assert.match(overlay, /ReaderInlineSelect/);
  assert.match(overlay, /field\.type === 'button'/);
  assert.match(overlay, /unknown field types remain visible/);
});

test('source login failures remain visible and cancellation retires the Host session', () => {
  const surface = readFileSync(new URL('../../entry/src/main/ets/features/source/ui/SourceJourneySurface.ets', import.meta.url), 'utf8');
  const orchestrator = readFileSync(new URL('../../entry/src/main/ets/features/source/application/SourceOrchestrator.ets', import.meta.url), 'utf8');
  const host = readFileSync(new URL('../../entry/src/main/ets/features/source/application/SourceHost.ets', import.meta.url), 'utf8');
  const overlay = readFileSync(new URL('../../entry/src/main/ets/features/source/ui/SourceLoginOverlay.ets', import.meta.url), 'utf8');
  assert.match(surface, /@State private loginError: string = ''/);
  assert.match(surface, /this\.loginError = errorMessageOf\(error\)/);
  assert.match(surface, /cancelLoginForm\(this\.identity\)/);
  assert.match(orchestrator, /cancelLoginForm\(\): void/);
  assert.match(host, /cancelLoginForm\(identity: string\)/);
  assert.match(overlay, /@Prop errorMessage: string = ''/);
  assert.match(overlay, /this\.errorMessage\.trim\(\)\.length > 0/);
  assert.match(overlay, /readerAppColor\('TOK_CARD_BG'/);
});

test('login overlay is mounted by the journey Stack above management content', () => {
  const surface = readFileSync(new URL('../../entry/src/main/ets/features/source/ui/SourceJourneySurface.ets', import.meta.url), 'utf8');
  const journey = surface.indexOf('private managementJourney()');
  const page = surface.indexOf('private managementPage()');
  const overlay = surface.indexOf('SourceLoginOverlay({ state: this.loginForm');
  assert.ok(journey >= 0 && page > journey && overlay > journey);
  assert.ok(overlay < surface.indexOf('}.width(\'100%\').height(\'100%\').clip(true)', journey));
});

test('interactive ArkWeb toast overlay passes hit tests through to browser controls', () => {
  const host = readFileSync(new URL('../../entry/src/main/ets/ui/platform/ArkWebExecutionHost.ets', import.meta.url), 'utf8');
  assert.match(
    host,
    /ReaderTransientToast\(\{\s*priority:\s*10,\s*bounded:\s*true\s*\}\)\s*\.width\(this\.safeWidth\(\)\)\.height\(this\.safeHeight\(\)\)\s*\.position\(\{ x: this\.safeLeft\(\), y: this\.safeTop\(\) \}\)\s*\.hitTestBehavior\(HitTestMode\.None\)/,
  );
});
