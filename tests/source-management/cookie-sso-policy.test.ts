import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  interactiveCookieDomainScopes,
  isCookieVisibleToScript,
  isInteractiveCookieDomainScope,
} from '../../entry/src/main/ets/platform/network/CookieSecurityPolicy.ts';

const arkWebSource = readFileSync(new URL('../../entry/src/main/ets/platform/network/ArkWebExecutor.ts', import.meta.url), 'utf8');

test('interactive SSO derives only finite exact and parent scopes from observed hosts', () => {
  const observed = ['login.jjwxc.net', 'sso.qq.com'];
  assert.deepEqual(interactiveCookieDomainScopes(observed).sort(),
    ['jjwxc.net', 'login.jjwxc.net', 'qq.com', 'sso.qq.com']);
  assert.equal(isInteractiveCookieDomainScope('login.jjwxc.net', '.jjwxc.net', observed), true);
  assert.equal(isInteractiveCookieDomainScope('sso.qq.com', '.qq.com', observed), true);
  assert.equal(isInteractiveCookieDomainScope('login.jjwxc.net', '.com', observed), false);
  assert.equal(isInteractiveCookieDomainScope('login.jjwxc.net', '.evil.com', observed), false);
  assert.equal(isInteractiveCookieDomainScope('evil.com', '.jjwxc.net', observed), false);
});

test('public second-level suffixes and script visibility remain fail-closed', () => {
  const observed = ['auth.example.co.uk'];
  assert.ok(interactiveCookieDomainScopes(observed).includes('example.co.uk'));
  assert.ok(!interactiveCookieDomainScopes(observed).includes('co.uk'));
  assert.equal(isCookieVisibleToScript(false), true);
  assert.equal(isCookieVisibleToScript(true), false);
});

test('interactive cookie capture is restricted to interactive jobs and profile-scoped seeds', () => {
  const store = readFileSync(new URL('../../entry/src/main/ets/platform/network/CookieSessionStore.ts', import.meta.url), 'utf8');
  const arkWeb = readFileSync(new URL('../../entry/src/main/ets/platform/network/ArkWebExecutor.ts', import.meta.url), 'utf8');
  assert.match(store, /isInteractiveCookieDomainScope/);
  assert.match(store, /observedHosts\?: readonly string\[\]/);
  assert.match(store, /hostOnly: observedHosts === undefined \? true : record\.hostOnly/);
  assert.match(arkWeb, /(?:job\?\.)?interactive === true/);
  assert.match(arkWeb, /interactiveCookieDomainScopes/);
  assert.match(arkWeb, /reconcileArkWebCookies\(profileId, seeds, observed, expectedGeneration,\s*observedHosts\)/);
});

test('interactive public subresources are admitted without expanding cookie observation hosts', () => {
  const admission = arkWebSource.slice(arkWebSource.indexOf('blockNetworkUrl('), arkWebSource.indexOf('private async pinDocumentTarget'));
  assert.match(admission, /if \(mainFrame\) job\.observedHosts\.add\(host\);\s*return false;/);
  assert.doesNotMatch(admission, /!mainFrame[\s\S]*observedHosts\.add\(host\)/);
});

test('interactive login cookie clear retries are bounded by MAX_INTERACTIVE_CLEAR_RETRIES', () => {
  assert.match(arkWebSource, /const MAX_INTERACTIVE_CLEAR_RETRIES = \d+;/);
  assert.match(arkWebSource, /SOURCE_LOGIN_COOKIE_CLEAR_RETRY_EXCEEDED/);
});
