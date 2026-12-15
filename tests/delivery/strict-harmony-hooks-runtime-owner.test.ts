import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { READING_COMMON_SUFFIXES, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

interface StubReaderRuntimeOwner {
  acceptsNewWork(): boolean;
  admitsDirectoryState(): boolean;
  retire(): void;
  close(): Promise<void>;
}

interface StubReaderRuntimeOwnerClass {
  new (): StubReaderRuntimeOwner;
  install(): StubReaderRuntimeOwner;
  current(): StubReaderRuntimeOwner;
  directoryStateOwner(): StubReaderRuntimeOwner | undefined;
  isCurrent(owner: StubReaderRuntimeOwner | undefined): boolean;
  retire(owner?: StubReaderRuntimeOwner): void;
}

test('READING_COMMON_SUFFIXES[/ReaderRuntimeOwner] tracks install, retirement, recreation, and stale callbacks truthfully', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'strict-hooks-owner-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const modA = join(dir, 'consumerA.ts');
  const modB = join(dir, 'consumerB.ts');
  await writeFile(modA, "export { ReaderRuntimeOwner } from '../app/ReaderRuntimeOwner';\n");
  await writeFile(modB, "export { ReaderRuntimeOwner } from '../app/ReaderRuntimeOwner';\n");

  const hooks = registerStrictHarmonyHooks({ suffixes: READING_COMMON_SUFFIXES });
  let ReaderRuntimeOwner!: StubReaderRuntimeOwnerClass;
  let OwnerFromB!: StubReaderRuntimeOwnerClass;
  try {
    ({ ReaderRuntimeOwner } = await import(pathToFileURL(modA).href));
    ({ ReaderRuntimeOwner: OwnerFromB } = await import(pathToFileURL(modB).href));
  } finally {
    hooks.deregister();
  }

  assert.equal(ReaderRuntimeOwner, OwnerFromB, 'all modules must share the same ReaderRuntimeOwner singleton');

  // Uninstalled state: no current owner, uninstalled instances are not current.
  assert.equal(ReaderRuntimeOwner.directoryStateOwner(), undefined);
  assert.throws(() => ReaderRuntimeOwner.current(), /ReaderRuntimeOwner must be installed by EntryAbility/);
  assert.equal(ReaderRuntimeOwner.isCurrent(undefined), false);
  const uninstalled = new ReaderRuntimeOwner();
  assert.equal(ReaderRuntimeOwner.isCurrent(uninstalled), false);
  assert.equal(uninstalled.admitsDirectoryState(), false);

  // Registration via install().
  const owner1 = ReaderRuntimeOwner.install();
  assert.equal(ReaderRuntimeOwner.current(), owner1);
  assert.equal(ReaderRuntimeOwner.directoryStateOwner(), owner1);
  assert.equal(ReaderRuntimeOwner.isCurrent(owner1), true);
  assert.equal(owner1.acceptsNewWork(), true);
  assert.equal(owner1.admitsDirectoryState(), true);
  assert.equal(ReaderRuntimeOwner.isCurrent(uninstalled), false);
  assert.equal(ReaderRuntimeOwner.install(), owner1, 'install() reuses active owner before retirement');

  // Capture a stale callback bound to owner1 before retirement.
  const staleCallback1 = () => ReaderRuntimeOwner.isCurrent(owner1);
  assert.equal(staleCallback1(), true);

  // Retirement clears active ownership and rejects stale callbacks.
  owner1.retire();
  assert.equal(owner1.acceptsNewWork(), false);
  assert.equal(owner1.admitsDirectoryState(), false);
  assert.equal(ReaderRuntimeOwner.isCurrent(owner1), false);
  assert.equal(staleCallback1(), false);
  assert.equal(ReaderRuntimeOwner.directoryStateOwner(), undefined);
  assert.throws(() => ReaderRuntimeOwner.current(), /ReaderRuntimeOwner must be installed by EntryAbility/);

  // Recreation creates a distinct owner2 while owner1's callback stays false.
  const owner2 = OwnerFromB.install();
  assert.notEqual(owner2, owner1);
  assert.equal(ReaderRuntimeOwner.current(), owner2);
  assert.equal(ReaderRuntimeOwner.isCurrent(owner2), true);
  assert.equal(ReaderRuntimeOwner.isCurrent(owner1), false);
  assert.equal(staleCallback1(), false);

  // Re-retiring old owner1 must not disturb active owner2.
  owner1.retire();
  assert.equal(ReaderRuntimeOwner.isCurrent(owner2), true);
  assert.equal(ReaderRuntimeOwner.current(), owner2);

  // Async close() also retires owner2 cleanly before recreation of owner3.
  const staleCallback2 = () => OwnerFromB.isCurrent(owner2);
  await owner2.close();
  assert.equal(owner2.acceptsNewWork(), false);
  assert.equal(owner2.admitsDirectoryState(), false);
  assert.equal(staleCallback2(), false);
  assert.equal(ReaderRuntimeOwner.isCurrent(owner2), false);

  const owner3 = ReaderRuntimeOwner.install();
  assert.notEqual(owner3, owner2);
  assert.equal(ReaderRuntimeOwner.isCurrent(owner3), true);
  assert.equal(staleCallback2(), false);

  // Explicit undefined must not retire the active owner; static retire(owner) retires it cleanly.
  ReaderRuntimeOwner.retire(undefined);
  assert.equal(ReaderRuntimeOwner.isCurrent(owner3), true);
  assert.equal(ReaderRuntimeOwner.current(), owner3);

  ReaderRuntimeOwner.retire(owner3);
  assert.equal(ReaderRuntimeOwner.isCurrent(owner3), false);
  assert.equal(owner3.acceptsNewWork(), false);
  assert.equal(ReaderRuntimeOwner.directoryStateOwner(), undefined);
});
