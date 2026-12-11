import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  STRICT_IMAGEKIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.ImageKit': STRICT_IMAGEKIT_STUB,
  },
});
const { validateMangaGraphicsPlan } =
  await import('../../entry/src/main/ets/platform/reading-resources/MangaImagePlatform.ts');
hooks.deregister();

const stripFixture = JSON.parse(readFileSync(new URL('../../tools/fixtures/manga-graphics/plan.json', import.meta.url), 'utf8'));

test('graphics admission preserves the checked-in legacy strip permutation', () => {
  const plan = validateMangaGraphicsPlan(stripFixture);
  assert.deepEqual(plan.output, { width: 8, height: 103 });
  assert.equal(plan.tiles.length, 14);
  assert.deepEqual(plan.tiles[0], {
    source: { left: 0, top: 0, right: 8, bottom: 7 },
    target: { left: 0, top: 96, right: 8, bottom: 103 },
  });
});

test('v2 JPEG and RGB565 admit rectangles with the same coverage as legacy strips', () => {
  const { width, height, strips } = stripFixture;
  const rectangles = strips.map(({ sourceY, targetY, height: stripHeight }) => ({
    source: { left: 0, top: sourceY, right: width, bottom: sourceY + stripHeight },
    target: { left: 0, top: targetY, right: width, bottom: targetY + stripHeight },
  }));
  const v2 = { __readerMangaGraphicsPlan: true, version: 2, width, height,
    outputWidth: width, outputHeight: height, format: 'jpeg', quality: 90, pixelFormat: 'rgb565', rotation: 0,
    rects: rectangles };
  assert.deepEqual(validateMangaGraphicsPlan(v2), validateMangaGraphicsPlan(stripFixture));
  rectangles[0].target.bottom = height + 1;
  assert.throws(() => validateMangaGraphicsPlan(v2), /MANGA_GRAPHICS_RECT/);
});

test('Core asset upload preserves chunk bounds and releases an operation whose owner retires', async () => {
  const { publishCoreResponseAsset } = await import('../../entry/src/main/ets/platform/network/HttpTransportPolicy.ts');
  const chunk = 1024 * 1024, bytes = new Uint8Array(chunk + 17), sent: number[] = [], closed: number[] = [];
  const bridge = {
    begin: async () => 9,
    write: async (_request: number, _operation: number, asset: number, value: Uint8Array) => {
      assert.equal(asset, 9); sent.push(value.byteLength); return value.byteLength;
    },
    commit: async () => sent.reduce((total, size) => total + size, 0),
    release: async (_request: number, _operation: number, asset: number) => { closed.push(asset); },
  };
  const owner = { bridge, requestId: 10, operationId: 11 };
  assert.equal(await publishCoreResponseAsset(owner, bytes), 9);
  assert.deepEqual(sent, [chunk, 17]);
  assert.deepEqual(closed, []);
  sent.length = 0;
  await assert.rejects(() => publishCoreResponseAsset(owner, bytes, () => {
    if (sent.length > 0) throw new Error('owner retired');
  }), /owner retired/);
  assert.deepEqual(sent, [chunk]);
  assert.deepEqual(closed, [9]);
});

test('retirement while Core allocates a response asset waits for its release', async () => {
  const { publishCoreResponseAsset } = await import('../../entry/src/main/ets/platform/network/HttpTransportPolicy.ts');
  const allocated = Promise.withResolvers<number>();
  const releaseStarted = Promise.withResolvers<number>();
  const released = Promise.withResolvers<void>();
  let current = true;
  let settled = false;
  const owner = { requestId: 10, operationId: 11, bridge: {
    begin: () => allocated.promise,
    write: async () => assert.fail('retired upload cannot write'),
    commit: async () => assert.fail('retired upload cannot commit'),
    release: (_request: number, _operation: number, asset: number) => {
      releaseStarted.resolve(asset);
      return released.promise;
    },
  } };
  const pending = publishCoreResponseAsset(owner, new Uint8Array([1]), () => {
    if (!current) throw new Error('owner retired during allocation');
  });
  const terminal = assert.rejects(pending, /owner retired during allocation/).finally(() => { settled = true; });
  current = false;
  allocated.resolve(9);
  assert.equal(await releaseStarted.promise, 9);
  assert.equal(settled, false);
  released.resolve();
  await terminal;
});

test('a rejected Core write remains the result after asynchronous asset cleanup fails', async () => {
  const { publishCoreResponseAsset } = await import('../../entry/src/main/ets/platform/network/HttpTransportPolicy.ts');
  const writeStarted = Promise.withResolvers<void>();
  const written = Promise.withResolvers<number>();
  const releaseStarted = Promise.withResolvers<number>();
  const released = Promise.withResolvers<void>();
  const failure = new Error('Core write failed');
  const owner = { requestId: 10, operationId: 11, bridge: {
    begin: async () => 9,
    write: (_request: number, _operation: number, asset: number, bytes: Uint8Array) => {
      assert.equal(asset, 9);
      assert.deepEqual(bytes, new Uint8Array([1, 2]));
      writeStarted.resolve();
      return written.promise;
    },
    commit: async () => assert.fail('failed write cannot commit'),
    release: (_request: number, _operation: number, asset: number) => {
      releaseStarted.resolve(asset);
      return released.promise;
    },
  } };
  const pending = publishCoreResponseAsset(owner, new Uint8Array([1, 2]));
  const terminal = assert.rejects(pending, error => error === failure);
  await writeStarted.promise;
  written.reject(failure);
  assert.equal(await releaseStarted.promise, 9);
  released.reject(new Error('Core closed during release'));
  await terminal;
});
