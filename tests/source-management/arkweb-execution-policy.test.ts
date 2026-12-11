import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arkWebEvaluationReady, arkWebMatchesLoadedHtml, arkWebUrlDisposition } from '../../entry/src/main/ets/platform/network/ArkWebAdmission.ts';

test('a denied subresource stays blocked without failing the admitted main document', () => {
  const host = 'reader.test';
  assert.equal(arkWebUrlDisposition('https://reader.test/style.css', host, false), 'allow');
  assert.equal(arkWebUrlDisposition('https://other.test/style.css', host, false), 'denyResource');
  assert.equal(arkWebUrlDisposition('https://other.test/', host, true), 'denyPage');
  assert.equal(arkWebUrlDisposition('https://reader.test/', undefined, false), 'denyResource');
});

test('inline schemes are admitted while other non-http schemes remain denied', () => {
  assert.equal(arkWebUrlDisposition('about:blank', undefined, true, true), 'allow');
  assert.equal(arkWebUrlDisposition('about:blank', undefined, true), 'denyPage');
  assert.equal(arkWebUrlDisposition('data:image/png;base64,AA==', undefined, false), 'allow');
  assert.equal(arkWebUrlDisposition('blob:https://reader.test/captcha', undefined, false), 'allow');
  assert.equal(arkWebUrlDisposition('data:text/html,inline', 'reader.test', true), 'denyPage');
  assert.equal(arkWebUrlDisposition('blob:https://reader.test/captcha', 'reader.test', true), 'denyPage');
  assert.equal(arkWebUrlDisposition('javascript:alert(1)', undefined, false), 'denyResource');
  assert.equal(arkWebUrlDisposition('file:///etc/passwd', undefined, true), 'denyPage');
});

test('ordinary ArkWeb evaluation admits an empty string after page readiness', () => {
  assert.equal(arkWebEvaluationReady(''), true);
  assert.equal(arkWebEvaluationReady(false), true);
  assert.equal(arkWebEvaluationReady(null), false);
});

test('the initial native data document must match the HTML passed by the Host', () => {
  const html = '<p>验证码 100%</p>';
  assert.equal(arkWebMatchesLoadedHtml(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`, html), true);
  assert.equal(arkWebMatchesLoadedHtml(`data:text/html,${html}`, html), true);
  assert.equal(arkWebMatchesLoadedHtml('data:text/html,another-page', html), false);
  assert.equal(arkWebMatchesLoadedHtml('data:text/html,%Q0', html), false);
  assert.equal(arkWebMatchesLoadedHtml('blob:https://reader.test/inline', html), false);
});
