import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

test('a late system lock query cannot unlock a newer screen-off event or publish after retirement', async () => {
  const inputs: Array<(locked: boolean) => void> = [];
  const observed: boolean[] = [];
  let screenEvent: ((data: { event: string }) => void) | undefined;
  let subscriptions = 0;
  let released = 0;
  const system = {
    lock: { isScreenLocked: () => new Promise<boolean>(resolve => inputs.push(resolve)) },
    events: {
      Support: {
        COMMON_EVENT_SCREEN_OFF: 'off', COMMON_EVENT_SCREEN_ON: 'on',
        COMMON_EVENT_SCREEN_LOCKED: 'locked', COMMON_EVENT_SCREEN_UNLOCKED: 'unlocked',
      },
      createSubscriber: async () => ({ id: 1 }),
      subscribeToEvent: async (_owner: object, receive: typeof screenEvent) => { screenEvent = receive; subscriptions++; },
      unsubscribe: () => { released++; },
    },
  };
  const globals = globalThis as unknown as { readerSessionSystemTest?: typeof system };
  globals.readerSessionSystemTest = system;
  const adapters = new Map([
    ['@ohos.screenLock', 'export default globalThis.readerSessionSystemTest.lock'],
    ['@kit.BasicServicesKit', 'export const commonEventManager = globalThis.readerSessionSystemTest.events'],
    ['@kit.InputKit', 'export const inputConsumer = {}; export const KeyCode = {}'],
  ]);
  const hook = registerHooks({ resolve(name, context, next) {
    const adapter = adapters.get(name);
    return adapter === undefined ? next(name, context) :
      { url: 'data:text/javascript,' + encodeURIComponent(adapter), shortCircuit: true };
  } });
  try {
    const { ReaderReadingSystemEventHost } = await import('../../entry/src/main/ets/app/ReaderReadingSystemEventHost.ts');
    const host = new ReaderReadingSystemEventHost();
    host.setScreenLockHandler(value => observed.push(value));
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(inputs.length, 1);
    assert.equal(subscriptions, 1);
    screenEvent!({ event: 'off' });
    inputs.shift()!(false);
    await Promise.resolve();
    assert.deepEqual(observed, [true]);
    screenEvent!({ event: 'on' });
    inputs.shift()!(false);
    await Promise.resolve();
    assert.deepEqual(observed, [true, false]);
    screenEvent!({ event: 'on' });
    host.dispose();
    inputs.shift()!(true);
    await Promise.resolve();
    assert.deepEqual(observed, [true, false]);
    assert.equal(released, 1);
  } finally {
    hook.deregister();
    delete globals.readerSessionSystemTest;
  }
});
