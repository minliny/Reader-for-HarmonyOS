import assert from 'node:assert/strict';
import test from 'node:test';
import { AsyncSerialLane } from '../../entry/src/main/ets/common/AsyncSerialLane.ts';

test('AsyncSerialLane runs overlapping operations strictly in FIFO order and preserves return values', async () => {
  const lane = new AsyncSerialLane();
  const events: string[] = [];

  const first = lane.enqueue(async (): Promise<string> => {
    events.push('start-1');
    await new Promise<void>((resolve) => setTimeout(resolve, 15));
    events.push('end-1');
    return 'one';
  });
  const second = lane.enqueue(async (): Promise<number> => {
    events.push('start-2');
    events.push('end-2');
    return 2;
  });

  const results = await Promise.all([first, second]);
  assert.deepEqual(results, ['one', 2]);
  assert.deepEqual(events, ['start-1', 'end-1', 'start-2', 'end-2']);
});

test('AsyncSerialLane isolates failures so subsequent queued operations still execute', async () => {
  const lane = new AsyncSerialLane();

  const failing = lane.enqueue(async (): Promise<string> => {
    throw new Error('boom');
  });
  const recovering = lane.enqueue(async (): Promise<string> => 'ok');

  await assert.rejects(failing, /boom/);
  assert.equal(await recovering, 'ok');
});
