import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAppScope } from '../../entry/src/main/ets/app/AppScope.ts';
import {
  BookshelfViewModeStore,
  type BookshelfViewMode,
} from '../../entry/src/main/ets/features/bookshelf/application/BookshelfViewModeStore.ts';

test('BookshelfViewModeStore persists view mode serially and enforces restore fence without touching WebDAV', async () => {
  let storedMode: BookshelfViewMode | undefined = undefined;
  let restorePending = false;

  const store = new BookshelfViewModeStore({
    async readMode() {
      return storedMode;
    },
    async writeMode(mode) {
      storedMode = mode;
    },
    async isRestorePending() {
      return restorePending;
    },
  });

  assert.equal(await store.load(), 'list');
  assert.equal(store.current(), 'list');

  await store.save('cover');
  assert.equal(store.current(), 'cover');
  assert.equal(storedMode, 'cover');

  restorePending = true;
  await assert.rejects(() => store.save('list'), /BOOKSHELF_RESTORE_PENDING/);
  assert.equal(store.current(), 'cover');

  await store.save('list', true);
  assert.equal(store.current(), 'list');
  restorePending = false;
  store.resetContext();
  assert.equal(store.current(), undefined);
  assert.equal(await store.load(), 'list');
});

test('createAppScope coordinates explicit preferences, platform resources, and idempotent shutdown', async () => {
  const order: string[] = [];
  let mode: BookshelfViewMode = 'cover';

  const scope = createAppScope({
    coreHost: {
      core: {
        request: async () => ({ type: 'result', protocolVersion: 1, requestId: 1, data: {} }),
      },
      async shutdown() {
        order.push('core');
      },
    },
    platform: {
      images: {
        loadImage: async () => undefined,
        async releaseUnretained() {
          order.push('images');
        },
      },
      windowAndInteraction: {
        getViewport: () => ({ width: 390, height: 844, topInset: 0, bottomInset: 0, isCompactWidth: true }),
        subscribeViewport: () => (): void => {},
      },
      theme: {
        getTheme: () => ({ themeId: 'paper', backgroundColor: '#fff', textColor: '#111', isDark: false }),
        subscribeTheme: () => (): void => {},
      },
      fonts: { listFonts: () => [], getActiveFontId: () => 'default', setActiveFontId: async () => {} },
      tts: {
        isPrivacyAdmitted: async () => true,
        speak: async () => {},
        pause: async () => {},
        async stopAndReleaseSession() {
          order.push('tts');
        },
        getPlaybackState: () => ({ status: 'idle', rate: 1 }),
      },
      brightness: { getBrightness: async () => 0.5, setBrightness: async () => {}, restoreSystemBrightness: async () => {} },
      shareAndRecords: { shareText: async () => {}, copyText: async () => {}, recordReadingTime: async () => {} },
    },
    preferences: {
      readingPreferences: {
        getAppearance: () => ({ fontSize: 18, lineHeight: 1.5, fontScale: 1, paragraphSpacing: 8, turnMode: 'flat' }),
        updateAppearance: async () => {},
        subscribeAppearance: () => (): void => {},
      },
      getBookshelfViewMode: async () => mode,
      setBookshelfViewMode: async (next) => {
        mode = next;
      },
    },
    async onDispose() {
      order.push('scope');
    },
  });

  assert.equal(await scope.preferences.getBookshelfViewMode(), 'cover');
  await scope.preferences.setBookshelfViewMode('list');
  assert.equal(await scope.preferences.getBookshelfViewMode(), 'list');

  await scope.dispose();
  await scope.dispose();
  assert.deepEqual(order, ['tts', 'images', 'scope', 'core']);
});
