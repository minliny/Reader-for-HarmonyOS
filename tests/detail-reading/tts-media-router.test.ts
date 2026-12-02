import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  ReaderTtsHostEvent,
  ReaderTtsMediaMetadata,
} from '../../entry/src/main/ets/features/reading/application/ReaderTtsHostContract.ts';
import {
  DEFAULT_TTS_MEDIA_METADATA,
  resolveTtsMediaMetadata,
} from '../../entry/src/main/ets/features/reading/application/ReaderTtsSessionCoordinator.ts';
import {
  HarmonyTtsHostRouter,
  type ReaderTtsBackgroundSessionBridge,
  type ReaderTtsSystemHost,
} from '../../entry/src/main/ets/platform/tts/HarmonyTtsHostRouter.ts';

function speechTransport(): ReaderTtsSystemHost {
  return {
    setEventListener() {},
    clearEventListener() {},
    selectEngine: async () => true,
    probe: async () => ({ available: true }),
    isAvailable: async () => true,
    activateAudioSession: async () => {},
    deactivateAudioSession: async () => {},
    speak: async () => {},
    stop: async () => {},
    publishPlaybackState() {},
    listVoices: async () => [],
    close: async () => {},
  };
}

test('media background mode follows the acquired lease, revocation and preference changes', async () => {
  const modes: boolean[] = [];
  const events: ReaderTtsHostEvent[] = [];
  const admission = Promise.withResolvers<void>();
  let active = false;
  let foreground = true;
  let revoke: (() => void) | undefined;
  const release = async (): Promise<void> => { active = false; };
  const background: ReaderTtsBackgroundSessionBridge = {
    setRevocationListener(listener) { revoke = listener; },
    isActive: () => active,
    async activate() {
      await admission.promise;
      active = true;
      return true;
    },
    close: release,
    deactivate: release,
  };
  const router = new HarmonyTtsHostRouter(speechTransport(), speechTransport(), {
    setBackgroundPlaybackEnabled: (enabled) => { modes.push(enabled); },
    setEventListener() {},
    activate: async () => {},
    deactivate: async () => {},
    publish() {},
    close: async () => {},
  }, background, () => foreground);

  try {
    router.setEventListener((event) => { events.push(event); }, 'reader');
    await router.activateAudioSession(false);
    assert.equal(router.isBackgroundPlaybackActive(), false);
    assert.equal(modes.at(-1), false);
    const ready = router.waitForBackgroundPlaybackAdmission();
    admission.resolve();
    assert.equal(await ready, true);
    assert.equal(modes.at(-1), true);

    foreground = false;
    active = false;
    assert.ok(revoke);
    revoke();
    assert.equal(modes.at(-1), false);
    assert.deepEqual(events, [{ type: 'backgroundLeaseRevoked' }]);

    router.setBackgroundPlaybackEnabled(false);
    assert.equal(await router.waitForBackgroundPlaybackAdmission(), false);
    router.setBackgroundPlaybackEnabled(true);
    assert.equal(await router.waitForBackgroundPlaybackAdmission(), true);
    assert.equal(modes.at(-1), true);

    await router.deactivateAudioSession();
    assert.equal(modes.at(-1), false);
  } finally {
    admission.resolve();
    await router.close();
  }
});

test('releasing audio publishes stopped and awaits native media deactivation', async () => {
  const events: string[] = [];
  const removal = Promise.withResolvers<void>();
  const router = new HarmonyTtsHostRouter(speechTransport(), speechTransport(), {
    setEventListener() {},
    activate: async () => { events.push('activate'); },
    publish: (state) => { events.push(state); },
    async deactivate() {
      events.push('deactivate');
      await removal.promise;
    },
    close: async () => {},
  });

  try {
    await router.activateAudioSession(false);
    let released = false;
    const release = router.deactivateAudioSession().then(() => { released = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(events, ['activate', 'stopped', 'deactivate']);
    assert.equal(released, false);
    removal.resolve();
    await release;
    assert.equal(released, true);
    await router.activateAudioSession(false);
    assert.equal(events.at(-1), 'activate');
  } finally {
    removal.resolve();
    await router.close();
  }
});

test('an optional media deactivation failure does not fail the foreground speech release', async () => {
  let speechReleased = false;
  const foreground = speechTransport();
  foreground.deactivateAudioSession = async () => { speechReleased = true; };
  const router = new HarmonyTtsHostRouter(foreground, speechTransport(), {
    setEventListener() {},
    activate: async () => {},
    publish() {},
    deactivate: async () => { throw new Error('AVSession unavailable'); },
    close: async () => {},
  });

  try {
    await router.activateAudioSession(false);
    await router.deactivateAudioSession();
    assert.equal(speechReleased, true);
  } finally {
    await router.close();
  }
});

test('releasing a paused speech lease preserves native Play until terminal release', async () => {
  const media: string[] = [];
  const events: ReaderTtsHostEvent[] = [];
  let mediaCallback: ((event: ReaderTtsHostEvent) => void) | undefined;
  const router = new HarmonyTtsHostRouter(speechTransport(), speechTransport(), {
    setEventListener(listener) { mediaCallback = listener; },
    activate: async () => { media.push('activate'); },
    publish: (state) => { media.push(state); },
    deactivate: async () => { media.push('deactivate'); },
    close: async () => {},
  });

  try {
    router.setEventListener((event) => { events.push(event); }, 'reader');
    await router.activateAudioSession(false);
    router.publishPlaybackState('paused');
    await router.deactivateAudioSession('pause');
    mediaCallback?.({ type: 'mediaControl', action: 'play' });
    assert.deepEqual(media, ['activate', 'paused']);
    assert.deepEqual(events, [{ type: 'mediaControl', action: 'play' }]);

    await router.deactivateAudioSession();
    mediaCallback?.({ type: 'mediaControl', action: 'play' });
    assert.deepEqual(media, ['activate', 'paused', 'stopped', 'deactivate']);
    assert.equal(events.length, 1);
  } finally {
    await router.close();
  }
});

test('a missing native media acknowledgement does not block speech or admit callbacks for its successor', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const removal = Promise.withResolvers<void>();
  const nextActivation = Promise.withResolvers<void>();
  const events: ReaderTtsHostEvent[] = [];
  let mediaCallback: ((event: ReaderTtsHostEvent) => void) | undefined;
  let activationCount = 0;
  const router = new HarmonyTtsHostRouter(speechTransport(), speechTransport(), {
    setEventListener(listener) { mediaCallback = listener; },
    async activate() {
      if (++activationCount > 1) await nextActivation.promise;
    },
    publish() {},
    deactivate: () => removal.promise,
    close: async () => {},
  });

  try {
    router.setEventListener((event) => { events.push(event); }, 'reader');
    await router.activateAudioSession(false);
    let released = false;
    const release = router.deactivateAudioSession().then(() => { released = true; });
    t.mock.timers.tick(2000);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(released, true);
    await release;

    await router.activateAudioSession(false);
    mediaCallback?.({ type: 'mediaControl', action: 'play' });
    removal.resolve();
    assert.equal(events.length, 0);
    nextActivation.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
    mediaCallback?.({ type: 'mediaControl', action: 'play' });
    assert.deepEqual(events, [{ type: 'mediaControl', action: 'play' }]);
  } finally {
    removal.resolve();
    nextActivation.resolve();
    await router.close();
  }
});

test('resolveTtsMediaMetadata respects lock-screen privacy toggle and falls back cleanly', () => {
  const chapter = { sourceId: 'local', bookId: 'book-1', chapterIndex: 4, chapterTitle: '第五章 · 归途' };
  const visible = resolveTtsMediaMetadata({
    chapter,
    bookTitle: '雪中悍刀行',
    bookAuthor: '烽火戏诸侯',
    coverUri: 'file:///covers/book-1.jpg',
  }, false);
  assert.deepEqual(visible, {
    assetId: 'local:book-1:4',
    title: '雪中悍刀行',
    subtitle: '第五章 · 归途',
    artist: '烽火戏诸侯',
    mediaImage: 'file:///covers/book-1.jpg',
  });

  const hidden = resolveTtsMediaMetadata({
    chapter,
    bookTitle: '雪中悍刀行',
    bookAuthor: '烽火戏诸侯',
    coverUri: 'file:///covers/book-1.jpg',
  }, true);
  assert.deepEqual(hidden, DEFAULT_TTS_MEDIA_METADATA);

  const blankFields = resolveTtsMediaMetadata({
    chapter: { sourceId: 'local', bookId: 'book-1', chapterIndex: 4, chapterTitle: '   ' },
    bookTitle: '  ',
    bookAuthor: '',
    coverUri: ' ',
  }, false);
  assert.deepEqual(blankFields, {
    assetId: 'local:book-1:4',
    title: DEFAULT_TTS_MEDIA_METADATA.title,
    subtitle: undefined,
    artist: 'Reader',
    mediaImage: undefined,
  });
});

test('HarmonyTtsHostRouter forwards updateMediaMetadata to the media session adapter', async () => {
  const received: ReaderTtsMediaMetadata[] = [];
  const router = new HarmonyTtsHostRouter(speechTransport(), speechTransport(), {
    setEventListener() {},
    activate: async () => {},
    publish() {},
    updateMetadata(metadata) { received.push(metadata); },
    deactivate: async () => {},
    close: async () => {},
  });

  try {
    const sample: ReaderTtsMediaMetadata = {
      assetId: 'local:book-2:0',
      title: '三体',
      subtitle: '第一章 科学边界',
      artist: '刘慈欣',
    };
    router.updateMediaMetadata(sample);
    router.updateMediaMetadata(DEFAULT_TTS_MEDIA_METADATA);
    assert.deepEqual(received, [sample, DEFAULT_TTS_MEDIA_METADATA]);
  } finally {
    await router.close();
  }
});
