import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as drainTasks } from 'node:timers/promises';
import { ReaderBrightnessWriter } from '../../entry/src/main/ets/app/ReaderBrightnessWriter.ts';
import {
  readerBrightnessControlPercent,
  readerBrightnessWindowValue,
} from '../../entry/src/main/ets/common/reading/ReaderBrightnessCurve.ts';
import { ReaderBrightnessSession } from '../../entry/src/main/ets/features/reading/ui/ReaderBrightnessSession.ts';

function createDeferredWriter() {
  let releaseWrite: () => void = () => {};
  const writeGate = new Promise<void>(resolve => { releaseWrite = resolve; });
  const writes: number[] = [];
  let native = -1;
  let inFlight = false;
  const writer = new ReaderBrightnessWriter(async () => ({
    getWindowProperties: () => ({ brightness: native }),
    setWindowBrightness: async value => {
      writes.push(value);
      inFlight = true;
      await writeGate;
      native = value;
      inFlight = false;
    },
  }));
  return { writer, writes, releaseWrite, isInFlight: () => inFlight };
}

test('cancel waits for the issued native write before admitting its settled acknowledgement', async () => {
  const { writer, writes, releaseWrite, isInFlight } = createDeferredWriter();
  let automatic = true;
  let rail = 50;
  let revision = 0;
  const failures: string[] = [];
  const owner = new ReaderBrightnessSession({
    writer: () => writer,
    isMounted: () => true,
    observeSystemBrightness: () => undefined,
    readAutomatic: () => automatic,
    readPercent: () => rail,
    publishAutomatic: next => { automatic = next; },
    publishPercent: next => { rail = next; },
    publishRevision: () => { revision += 1; },
    reportFailure: (operation, error) => { failures.push(`${operation}:${error.message}`); },
  });

  owner.setManual(70);
  await drainTasks();
  const manual = readerBrightnessWindowValue(70);
  assert.deepEqual(writes, [manual]);
  assert.equal(isInFlight(), true);
  assert.equal(rail, 50);
  assert.equal(revision, 0);

  owner.cancel();
  await drainTasks();
  // The cancelled request must not publish or roll back while the native write is still unsettled.
  assert.deepEqual(writes, [manual]);
  assert.equal(rail, 50);
  assert.equal(automatic, true);
  // The published value is still the old automatic state; the pending manual
  // intent is already recorded and is not cleared until the issued write settles.
  assert.equal(owner.automatic(), false);
  assert.equal(revision, 0);

  releaseWrite();
  await drainTasks();
  assert.equal(isInFlight(), false);
  assert.equal(automatic, false);
  assert.equal(owner.automatic(), false);
  assert.equal(rail, readerBrightnessControlPercent(manual));
  assert.equal(revision, 1);
  assert.deepEqual(failures, []);

  owner.restore();
  await drainTasks();
  assert.deepEqual(writes, [manual, -1]);
});

test('a new intent issued after cancel wins over the late cancelled settlement', async () => {
  const { writer, writes, releaseWrite, isInFlight } = createDeferredWriter();
  let automatic = true;
  let rail = 50;
  let revision = 0;
  const failures: string[] = [];
  const owner = new ReaderBrightnessSession({
    writer: () => writer,
    isMounted: () => true,
    observeSystemBrightness: () => undefined,
    readAutomatic: () => automatic,
    readPercent: () => rail,
    publishAutomatic: next => { automatic = next; },
    publishPercent: next => { rail = next; },
    publishRevision: () => { revision += 1; },
    reportFailure: (operation, error) => { failures.push(`${operation}:${error.message}`); },
  });

  owner.setManual(70);
  await drainTasks();
  owner.cancel();
  await drainTasks();
  owner.setManual(30);
  await drainTasks();
  const first = readerBrightnessWindowValue(70);
  const second = readerBrightnessWindowValue(30);
  // The replacement sample stays queued behind the issued native write; nothing is published yet.
  assert.deepEqual(writes, [first]);
  assert.equal(isInFlight(), true);
  assert.equal(rail, 50);
  assert.equal(revision, 0);

  releaseWrite();
  await drainTasks();
  assert.deepEqual(writes, [first, second]);
  assert.equal(isInFlight(), false);
  assert.equal(automatic, false);
  assert.equal(rail, readerBrightnessControlPercent(second));
  assert.equal(revision, 1);
  assert.deepEqual(failures, []);
});

test('cancel before any brightness owner is claimed neither writes nor reports failure', async () => {
  const { writer, writes } = createDeferredWriter();
  const failures: string[] = [];
  let revision = 0;
  const owner = new ReaderBrightnessSession({
    writer: () => writer,
    isMounted: () => true,
    observeSystemBrightness: () => undefined,
    readAutomatic: () => true,
    readPercent: () => 50,
    publishAutomatic: () => {},
    publishPercent: () => {},
    publishRevision: () => { revision += 1; },
    reportFailure: (operation, error) => { failures.push(`${operation}:${error.message}`); },
  });
  owner.cancel();
  await drainTasks();
  assert.deepEqual(writes, []);
  assert.deepEqual(failures, []);
  assert.equal(revision, 0);
  assert.equal(owner.automatic(), true);
});
