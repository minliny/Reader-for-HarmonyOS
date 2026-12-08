import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  executeBrowserInteractiveCapability,
  executeCaptchaVerifyCapability,
  resolveInteractiveProfileId,
} from '../../entry/src/main/ets/app/InteractiveHostCapabilityAdapter.ts';

test('resolveInteractiveProfileId falls back from profileId -> sourceId -> hostname -> interactive-default', () => {
  assert.equal(
    resolveInteractiveProfileId({ profileId: '  custom-profile  ', sourceId: 'src-1' }, 'https://example.com/login'),
    'custom-profile',
  );
  assert.equal(
    resolveInteractiveProfileId({ sourceId: 'src-1' }, 'https://example.com/login'),
    'src-1',
  );
  assert.equal(
    resolveInteractiveProfileId({}, 'https://Example.COM:8443/login', (raw) => new URL(raw).hostname),
    'interactive:example.com',
  );
  assert.equal(
    resolveInteractiveProfileId({}, 'not-a-valid-url', () => {
      throw new Error('bad url');
    }),
    'interactive-default',
  );
});

test('browser.interactive accepts Core request without profileId and returns strict HostBrowserInteractiveResponse shape', async () => {
  const calls: Array<{ url: string; profileId: string; title: string; requestId?: number }> = [];
  const response = await executeBrowserInteractiveCapability(
    {
      url: 'https://books.example.test/verify',
      title: '完成验证',
      awaitCompletion: true,
      refetchAfterSuccess: true,
    },
    42,
    async (targetUrl, profileId, title, requestId) => {
      calls.push({ url: targetUrl, profileId, title, requestId });
      return {
        value: '<html>ok</html>',
        title: 'Ignored Title',
        finalUrl: 'https://books.example.test/done',
      };
    },
    (raw) => new URL(raw).hostname,
  );

  assert.deepEqual(calls, [{
    url: 'https://books.example.test/verify',
    profileId: 'interactive:books.example.test',
    title: '完成验证',
    requestId: 42,
  }]);
  assert.deepEqual(response, {
    accepted: true,
    completed: true,
    finalUrl: 'https://books.example.test/done',
  });
});

test('browser.interactive rejects blank url', async () => {
  await assert.rejects(
    () => executeBrowserInteractiveCapability({ url: '   ' }, 1, async () => ({})),
    /browser\.interactive requires url/,
  );
});

test('captcha.verify accepts Core imageUrl without profileId, returns strict { code }, and rejects empty code', async () => {
  const calls: Array<{ url: string; profileId: string; title: string; requestId?: number }> = [];
  const response = await executeCaptchaVerifyCapability(
    { imageUrl: 'https://captcha.example.test/challenge.png' },
    99,
    async (imageUrl, profileId, title, requestId) => {
      calls.push({ url: imageUrl, profileId, title, requestId });
      return {
        value: '  ab12  ',
        finalUrl: 'https://captcha.example.test/done',
      };
    },
    (raw) => new URL(raw).hostname,
  );

  assert.deepEqual(calls, [{
    url: 'https://captcha.example.test/challenge.png',
    profileId: 'interactive:captcha.example.test',
    title: '验证码',
    requestId: 99,
  }]);
  assert.deepEqual(response, { code: 'ab12' });

  await assert.rejects(
    () => executeCaptchaVerifyCapability(
      { imageUrl: 'https://captcha.example.test/challenge.png' },
      100,
      async () => ({ value: '   ', finalUrl: 'https://captcha.example.test/challenge.png' }),
    ),
    /captcha\.verify returned empty code/,
  );
});
