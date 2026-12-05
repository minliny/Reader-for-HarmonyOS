import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const hostRegistry = readFileSync(new URL('../../entry/src/main/ets/app/ReaderHostRegistry.ts', import.meta.url), 'utf8');
const runtimeOwner = readFileSync(new URL('../../entry/src/main/ets/app/ReaderRuntimeOwner.ts', import.meta.url), 'utf8');
const arkWeb = readFileSync(new URL('../../entry/src/main/ets/platform/network/ArkWebExecutor.ts', import.meta.url), 'utf8');

test('Batch 2 host capabilities reuse the external request id for cancellation', () => {
  assert.match(hostRegistry, /router\.register\('browser\.interactive'/);
  assert.match(hostRegistry, /router\.register\('captcha\.verify'/);
  assert.match(hostRegistry, /openInteractive\([\s\S]*event\.requestId/);
  assert.match(hostRegistry, /ArkWebExecutor\.instance\.cancel\(event\.requestId\)/);
  assert.match(runtimeOwner, /'browser\.interactive'/);
  assert.match(runtimeOwner, /'captcha\.verify'/);
  assert.match(arkWeb, /requestId\?: number/);
  assert.match(arkWeb, /interactiveRequestId/);
});

test('Legado source action intents route through the transient feedback host seam', () => {
  assert.match(hostRegistry, /router\.register\('source\.action'/);
  assert.match(hostRegistry, /publishReaderTransientFeedbackFromHost/);
  assert.match(hostRegistry, /publishReaderSourceActionFromHost/);
  const readingEntryHost = readFileSync(new URL('../../entry/src/main/ets/features/reading/application/ReadingEntryLifecycle.ts', import.meta.url), 'utf8');
  assert.match(readingEntryHost, /handleSourceAction/);
  assert.match(readingEntryHost, /refreshInBackground/);
  const discover = readFileSync(new URL('../../entry/src/main/ets/features/discover/application/DiscoverOrchestrator.ets', import.meta.url), 'utf8');
  assert.match(discover, /action !== 'refreshExplore'/);
  assert.match(discover, /this\.refresh\(\)/);
});

test('source action and interactive capabilities preserve nullable source identity fallbacks', () => {
  assert.match(hostRegistry, /sourceIdValue !== undefined && sourceIdValue !== null/);
  assert.match(hostRegistry, /profileIdValue === undefined \|\| profileIdValue === null \? event\.params\['sourceId'\] : profileIdValue/);
  assert.match(hostRegistry, /browser\.interactive requires url and profileId/);
  assert.match(hostRegistry, /captcha\.verify requires imageUrl and profileId/);
});

test('interactive browser presentation is published before navigation starts', () => {
  const loadStart = arkWeb.indexOf('job.loadStarted = true;');
  const publish = arkWeb.indexOf('this.publishPresentation(job, true, job.presentationTitle);', loadStart);
  const load = arkWeb.indexOf('controller.loadUrl(', loadStart);
  assert.ok(loadStart >= 0 && publish > loadStart && load > publish);
});
