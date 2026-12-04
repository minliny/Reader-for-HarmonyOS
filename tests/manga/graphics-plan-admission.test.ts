import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@kit.ImageKit') {
      return { shortCircuit: true, url: 'data:text/javascript,export const image = {}' };
    }
    return next(specifier, context);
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
    begin: () => 9,
    write: (_request: number, _operation: number, asset: number, value: Uint8Array) => {
      assert.equal(asset, 9); sent.push(value.byteLength); return value.byteLength;
    },
    commit: () => sent.reduce((total, size) => total + size, 0),
    release: (_request: number, _operation: number, asset: number) => { closed.push(asset); },
  };
  const owner = { bridge, requestId: 10, operationId: 11 };
  assert.equal(publishCoreResponseAsset(owner, bytes), 9);
  assert.deepEqual(sent, [chunk, 17]);
  assert.deepEqual(closed, []);
  sent.length = 0;
  assert.throws(() => publishCoreResponseAsset(owner, bytes, () => {
    if (sent.length > 0) throw new Error('owner retired');
  }), /owner retired/);
  assert.deepEqual(sent, [chunk]);
  assert.deepEqual(closed, [9]);
});
