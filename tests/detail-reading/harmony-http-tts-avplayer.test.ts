import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_HARMONY_AVPLAYER_STUB,
  resetStrictHarmonyAvPlayers,
} from '../helpers/strict-harmony-avplayer-stub.ts';
import {
  STRICT_ABILITY_KIT_STUB,
  STRICT_ARKTS_UTIL_STUB,
  STRICT_EMPTY_RCP_STUB,
  STRICT_OHOS_HTTP_STUB,
  STRICT_OHOS_URL_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const events: Array<{ type: string; state?: string; message?: string }> = [];

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.MediaKit': STRICT_HARMONY_AVPLAYER_STUB,
    '@kit.AudioKit': 'export const audio = { StreamUsage: { STREAM_USAGE_AUDIOBOOK: 4 }, InterruptForceType: { INTERRUPT_FORCE: 0 }, InterruptHint: { INTERRUPT_HINT_PAUSE: 2 }, AudioSessionManager: class {}, getAudioManager() { return { getSessionManager() { return { async activateAudioSession() {}, async deactivateAudioSession() {}, on() {}, off() {} }; } }; } };',
    '@kit.AbilityKit': STRICT_ABILITY_KIT_STUB,
    '@kit.AssetStoreKit': 'export const asset = {};',
    '@kit.ArkTS': STRICT_ARKTS_UTIL_STUB,
    '@ohos.net.http': STRICT_OHOS_HTTP_STUB,
    '@kit.RemoteCommunicationKit': STRICT_EMPTY_RCP_STUB,
    '@ohos.url': STRICT_OHOS_URL_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/HttpTtsAudioCache': 'export class HttpTtsAudioCache {}',
    '/HarmonyTtsAudioListenerRegistry': 'export class HarmonyTtsAudioListenerRegistry { activate() {} close() {} }',
    '/HttpExecuteHost': `export class HttpExecuteHost {
      static instance = {
        async executeBytes() {
          return { status: 200, bytes: Uint8Array.from([1, 2, 3, 4]), headers: {} };
        },
      };
    }`,
    '/ReaderTtsCredentialStore': 'export class ReaderTtsCredentialStore {}',
  },
});

const { HarmonyHttpTtsHost } = await import('../../entry/src/main/ets/platform/tts/HarmonyHttpTtsHost.ts');
hooks.deregister();

test('HarmonyHttpTtsHost waits for AVPlayer initialized state before setting audioRendererInfo and calling prepare/play', async () => {
  events.length = 0;
  resetStrictHarmonyAvPlayers();
  const createdPlayers: Array<{ state: string; audioRendererInfo?: unknown }> = [];
  (globalThis as Record<string, unknown>).__strictAvPlayers = createdPlayers;
  (globalThis as Record<string, unknown>).__strictAvPlayerAutoCompleteMs = 10;

  const runtime = {
    async request(method: string) {
      if (method === 'http-tts.build-request') {
        return {
          data: {
            method: 'GET',
            url: 'https://tts.example/speak',
            headers: {},
          },
        };
      }
      if (method === 'http-tts.get') {
        return {
          data: {
            tts: { id: 1, name: 'Test TTS', url: 'https://tts.example/speak' },
          },
        };
      }
      return { data: {} };
    },
  };

  const host = new HarmonyHttpTtsHost(runtime as never);
  assert.equal(await host.selectEngine('http-tts:1'), true);
  host.setEventListener((event: { type: string; message?: string }) => {
    events.push(event);
  }, 'test');

  try {
    await host.speak({ requestId: 'req-1', text: '测试朗读内容', rate: 1.0 });
    await new Promise<void>((resolve) => setTimeout(resolve, 40));
    assert.equal(createdPlayers.length, 1);
    assert.ok(events.some((e) => e.type === 'start'));
    assert.ok(events.some((e) => e.type === 'complete'));
    assert.equal(events.some((e) => e.type === 'error'), false);
  } finally {
    host.clearEventListener('test');
    await host.close();
    resetStrictHarmonyAvPlayers();
    delete (globalThis as Record<string, unknown>).__strictAvPlayers;
  }
});

test('R27: single-slot AVPlayer waits keep playback error and state listeners active during playback', async () => {
  events.length = 0;
  resetStrictHarmonyAvPlayers();
  const createdPlayers: Array<{ _emit: (event: string, ...args: unknown[]) => void }> = [];
  (globalThis as Record<string, unknown>).__strictAvPlayers = createdPlayers;

  const runtime = {
    async request(method: string) {
      if (method === 'http-tts.build-request') {
        return { data: { method: 'GET', url: 'https://tts.example/speak', headers: {} } };
      }
      if (method === 'http-tts.get') {
        return { data: { tts: { id: 1, name: 'Test TTS', url: 'https://tts.example/speak' } } };
      }
      return { data: {} };
    },
  };

  const host = new HarmonyHttpTtsHost(runtime as never);
  assert.equal(await host.selectEngine('http-tts:1'), true);
  host.setEventListener((event: { type: string; message?: string }) => {
    events.push(event);
  }, 'test');

  try {
    await host.speak({ requestId: 'req-r27', text: '测试播放错误', rate: 1.0 });
    assert.equal(createdPlayers.length, 1);
    assert.ok(events.some((e) => e.type === 'start'));

    createdPlayers[0]._emit('error', new Error('MID_STREAM_AUDIO_FAILURE'));
    assert.ok(
      events.some((e) => e.type === 'error' && e.message === 'MID_STREAM_AUDIO_FAILURE'),
      'playback error listener must stay alive after initialized/prepared waits under single-slot AVPlayer.on',
    );
  } finally {
    host.clearEventListener('test');
    await host.close();
    resetStrictHarmonyAvPlayers();
    delete (globalThis as Record<string, unknown>).__strictAvPlayers;
  }
});
