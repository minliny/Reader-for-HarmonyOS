import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import {
  failedReaderReadingImage, ReaderReadingImageResources, type ReaderGeometryImageResolution,
} from '../../entry/src/main/ets/features/reading/application/ReaderReadingImageResources.ts';
import type { ReadingSessionChapter, ReadingSessionImage } from '../../entry/src/main/ets/features/reading/application/ReadingChapterWindow.ts';

function requested(startScalar: number, knownGeometry = true): ReadingSessionImage {
  return { source: knownGeometry ? `reader-local-epub://bG9jYWw6${'a'.repeat(86)}/Zm9v` : 'https://example.test/image',
    startScalar, endScalar: startScalar + 1, baseUrl: undefined, state: 'pending', pixelMap: undefined, fileUri: '',
    intrinsicWidth: knownGeometry ? 300 : 0, intrinsicHeight: knownGeometry ? 200 : 0, revision: 'pending' };
}

function ready(image: ReadingSessionImage, resource: string): ReadingSessionImage {
  return { ...image, state: 'ready', fileUri: resource, revision: 'ready' };
}

function chapter(images: ReadingSessionImage[], facts: Partial<ReadingSessionChapter> = {}): ReadingSessionChapter {
  return { sourceId: 'local', bookId: 'book', chapterIndex: 1, chapterTitle: 'Chapter', chapterUrl: undefined,
    content: 'Text', contentVersion: 'content', extractionVia: 'local', images, ...facts };
}

function resources(released: string[]): ReaderReadingImageResources {
  return new ReaderReadingImageResources({ releaseReadingImage: resource => { released.push(resource); } });
}

test('geometry request coalesces and publishes one acquired handle to matching held bodies at flush', async () => {
  const released: string[] = [];
  const images = resources(released);
  const pending = requested(2);
  const display = chapter([pending]);
  const neighbour = chapter([{ ...pending }]);
  const differentVersion = chapter([pending], { contentVersion: 'other' });
  const candidates = () => [display, neighbour, display, undefined, differentVersion];
  const load = Promise.withResolvers<ReadingSessionImage>();
  const finished = Promise.withResolvers<void>();
  let initiated = 0;
  const host: ReaderGeometryImageResolution = {
    captureCurrent: () => () => true,
    ownerCandidates: candidates,
    load: (_chapter, _image, current) => { assert.equal(current(), true); initiated += 1; return load.promise; },
    ready: () => finished.resolve(),
    fail: error => assert.fail(error.message),
  };
  images.resolveGeometry(display, pending, host);
  images.resolveGeometry(display, pending, host);
  assert.equal(initiated, 1);
  const resolved = ready(pending, 'one-image-lease');
  load.resolve(resolved);
  await finished.promise;
  assert.equal(display.images[0], pending);
  assert.equal(images.length, 0);
  assert.equal(images.flushGeometry(candidates, (origin, owners, result) => {
    assert.equal(origin, display);
    assert.deepEqual(owners, [display, neighbour]);
    assert.equal(display.images[0], resolved);
    assert.equal(neighbour.images[0], resolved);
    assert.equal(differentVersion.images[0], pending);
    assert.equal(result, resolved);
    return true;
  }), true);
  assert.equal(images.length, 1);
  images.close();
  assert.deepEqual(released, ['one-image-lease']);
});

test('stale geometry after resize or selection retirement releases the acquired handle without publication', async () => {
  for (const stale of ['resize', 'selection']) {
    const released: string[] = [];
    const images = resources(released);
    const image = requested(2);
    const display = chapter([image]);
    const read = Promise.withResolvers<ReadingSessionImage>();
    let current = true;
    images.resolveGeometry(display, image, {
      captureCurrent: () => () => current,
      ownerCandidates: () => [display],
      load: () => read.promise,
      ready: () => assert.fail('stale pixels queued for visible publication'),
      fail: error => assert.fail(error.message),
    });
    if (stale === 'resize') display.images[0] = { ...image, intrinsicWidth: 500 };
    else current = false;
    read.resolve(ready(image, stale));
    await setImmediate();
    assert.deepEqual(released, [stale]);
    assert.equal(images.flushGeometry(() => [display], () => assert.fail()), false);
    assert.equal(images.length, 0);
  }
});

test('geometry deferred across a frame is rechecked and never publishes into a retired owner', async () => {
  const released: string[] = [];
  const owner = resources(released);
  const image = requested(1);
  const display = chapter([image]);
  const finished = Promise.withResolvers<void>();
  let current = true;
  owner.resolveGeometry(display, image, { captureCurrent: () => () => current, ownerCandidates: () => [display],
    load: async () => ready(image, 'deferred'), ready: () => finished.resolve(), fail: error => assert.fail(error.message) });
  await finished.promise;
  current = false;
  assert.equal(owner.flushGeometry(() => [display], () => assert.fail('retired delayed image published')), false);
  assert.equal(display.images[0], image);
  owner.close();
  assert.deepEqual(released, ['deferred']);
});

test('close releases completed geometry ahead of existing leases and rejects an unfinished result', async () => {
  const released: string[] = [];
  const owner = resources(released);
  const first = requested(1), second = requested(2);
  const display = chapter([first, second]);
  owner.adopt(ready(first, 'previously displayed'));
  const firstReady = Promise.withResolvers<void>();
  const secondRead = Promise.withResolvers<ReadingSessionImage>();
  owner.resolveGeometry(display, first, {
    captureCurrent: () => () => true, ownerCandidates: () => [display], load: async () => ready(first, 'waiting frame'),
    ready: () => firstReady.resolve(), fail: error => assert.fail(error.message),
  });
  owner.resolveGeometry(display, second, {
    captureCurrent: () => () => true, ownerCandidates: () => [display], load: () => secondRead.promise,
    ready: () => assert.fail('closed owner published late request'), fail: error => assert.fail(error.message),
  });
  await firstReady.promise;
  owner.close();
  assert.deepEqual(released, ['waiting frame', 'previously displayed']);
  secondRead.resolve(ready(second, 'finished after close'));
  await setImmediate();
  owner.close();
  assert.deepEqual(released, ['waiting frame', 'previously displayed', 'finished after close']);
});

test('continuous unknown image requests deduplicate, update chapter indexes and reset on selection', async () => {
  const released: string[] = [];
  const owner = resources(released);
  const image = requested(2, false);
  const display = chapter([image]);
  owner.indexChapter(display);
  assert.equal(owner.atScalar(2), image);
  const read = Promise.withResolvers<ReadingSessionImage>();
  const expected = ready(image, 'continuous');
  let loads = 0;
  const host = { captureCurrent: () => () => true, resolveGeometry: () => assert.fail('image has unknown geometry'),
    load: () => { loads += 1; return read.promise; },
    admit: (requested: ReadingSessionImage, resolved: ReadingSessionImage): void => {
      assert.equal(owner.length, 1);
      assert.equal(owner.replacePending(display, true, requested, resolved), true);
    },
    fail: (error: Error): void => assert.fail(error.message),
  };
  owner.resolveContinuous(display, 2, host);
  owner.resolveContinuous(display, 2, host);
  assert.equal(loads, 1);
  read.resolve(expected);
  await setImmediate();
  assert.equal(owner.atScalar(2), expected);
  assert.equal(display.images[0], expected);
  owner.resetChapter();
  assert.equal(owner.atScalar(2), undefined);
  owner.close();
  assert.deepEqual(released, ['continuous']);
});

test('a retired continuous image cannot release the replacement chapter’s request marker at the same scalar', async () => {
  const released: string[] = [];
  const owner = resources(released);
  const oldImage = requested(2, false), newImage = requested(2, false);
  const previous = chapter([oldImage]);
  const replacement = chapter([newImage], { chapterIndex: 2 });
  const oldRead = Promise.withResolvers<ReadingSessionImage>(), newRead = Promise.withResolvers<ReadingSessionImage>();
  const admitted: string[] = [];
  let loads = 0;
  const host = {
    captureCurrent: () => () => true,
    resolveGeometry: () => assert.fail('image has unknown geometry'),
    load: (current: ReadingSessionChapter) => {
      loads++;
      return current === previous ? oldRead.promise : newRead.promise;
    },
    admit: (_requested: ReadingSessionImage, resolved: ReadingSessionImage) => admitted.push(resolved.fileUri),
    fail: (error: Error) => assert.fail(error.message),
  };
  owner.indexChapter(previous);
  owner.resolveContinuous(previous, 2, host);
  owner.resetChapter();
  owner.indexChapter(replacement);
  owner.resolveContinuous(replacement, 2, host);
  oldRead.resolve(ready(oldImage, 'retired lease'));
  await setImmediate();
  owner.resolveContinuous(replacement, 2, host);
  assert.equal(loads, 2);
  assert.deepEqual(released, ['retired lease']);
  assert.deepEqual(admitted, []);
  newRead.resolve(ready(newImage, 'replacement lease'));
  await setImmediate();
  assert.deepEqual(admitted, ['replacement lease']);
  owner.close();
  assert.deepEqual(released, ['retired lease', 'replacement lease']);
});

test('measurement request discards a stale unknown image before host deadline and publication hooks', async () => {
  const released: string[] = [];
  const owner = resources(released);
  const image = requested(2, false);
  const display = chapter([image]);
  const pending = Promise.withResolvers<ReadingSessionImage>();
  let current = true;
  const operation = owner.resolvePending(display, image, () => current, {
    load: () => pending.promise,
    admit: () => assert.fail('a retired measurement resumed'),
    fail: error => assert.fail(error.message),
  });
  current = false;
  pending.resolve(ready(image, 'late measurement'));
  await operation;
  assert.equal(owner.length, 0);
  assert.deepEqual(released, ['late measurement']);
});

test('a measured image replaces its pending resource and cannot publish after the chapter is replaced', async () => {
  const released: string[] = [];
  const owner = resources(released);
  const pending = requested(2, false);
  const first = chapter([pending]);
  owner.indexChapter(first);
  const settled = { ...ready(pending, 'measured'), intrinsicWidth: 200, intrinsicHeight: 100 };
  assert.equal(await owner.resolveMeasured(first, pending, () => true, async () => settled), settled);
  assert.equal(owner.atScalar(2), settled);
  assert.equal(first.images[0], settled);

  const old = chapter([pending], { chapterIndex: 2 });
  owner.indexChapter(old);
  const load = Promise.withResolvers<ReadingSessionImage>();
  const resolving = owner.resolveMeasured(old, pending, () => true, () => load.promise);
  const replacement = chapter([{ ...pending }], { chapterIndex: 2, contentVersion: 'replacement' });
  owner.indexChapter(replacement);
  load.resolve(ready(pending, 'obsolete'));
  assert.equal(await resolving, undefined);
  assert.equal(owner.atScalar(2), replacement.images[0]);
  assert.equal(replacement.images[0].state, 'pending');
  assert.deepEqual(released, ['obsolete']);
});

test('H-4169-1: ReaderReadingImageResources.close() releases all retained resources and stays reusable for subsequent books', async () => {
  const released: string[] = [];
  const owner = resources(released);
  const imgA = ready(requested(1), 'book-a-img.png');
  const imgB = ready(requested(2), 'book-b-img.png');
  owner.adopt(imgA);
  assert.equal(owner.length, 1);

  // Simulate ReaderPaginationController.reset() closing image resources before switching books.
  owner.close();
  assert.equal(owner.length, 0);
  assert.deepEqual(released, ['book-a-img.png']);

  // Instance remains usable on the next opened book without unmounting.
  owner.adopt(imgB);
  assert.equal(owner.length, 1);
  owner.close();
  assert.deepEqual(released, ['book-a-img.png', 'book-b-img.png']);
});

test('an active single image failure admits the failed image at its original scalar span', async () => {
  const images = resources([]);
  const pending = requested(7, false);
  const body = chapter([pending]);
  images.indexChapter(body);
  const errors: string[] = [];
  const failed = await images.resolveMeasured(body, pending, () => true,
    async () => { throw new Error('decode failed'); }, error => { errors.push(error.message); });
  assert.deepEqual(errors, ['decode failed']);
  assert.equal(failed?.state, 'failed');
  assert.equal(failed?.startScalar, 7);
  assert.equal(failed?.endScalar, 8);
  assert.equal(images.atScalar(7), failed);
  assert.equal(body.images[0], failed);
});

test('geometry-known pending images can fail without changing the next image or acquiring a pixel lease', async () => {
  const images = resources([]);
  const pending = requested(7);
  const next = ready(requested(8), 'next-image');
  const body = chapter([pending, next]);
  images.indexChapter(body);
  assert.equal(pending.fileUri, '');
  const settled = Promise.withResolvers<void>();
  images.resolveGeometry(body, pending, {
    captureCurrent: () => () => true,
    ownerCandidates: () => [body],
    load: async (_chapter, image) => failedReaderReadingImage(image),
    ready: () => settled.resolve(),
    fail: error => assert.fail(error.message),
  });
  await settled.promise;
  assert.equal(images.flushGeometry(() => [body], (_chapter, _owners, image) =>
    image.startScalar === 7 && image.endScalar === 8 && image.state === 'failed'), true);
  assert.equal(body.images[0].state, 'failed');
  assert.equal(body.images[1], next);
  assert.equal(images.length, 0);
});
