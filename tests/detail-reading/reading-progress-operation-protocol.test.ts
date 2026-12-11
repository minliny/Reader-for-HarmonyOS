import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { JsonObject } from '@reader/core-harmony';
import { LOCAL_SOURCE_ID } from '../../entry/src/main/ets/common/reading/LocalReadingFlowTypes.ts';
import type { ReadingGatewayRuntime } from '../../entry/src/main/ets/features/reading/application/ReadingGatewayRuntime.ts';
import { createRealCoreCliRuntime } from '../helpers/real-core-cli-runtime.ts';
import { STRICT_OHOS_UTIL_STUB, registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({ specifiers: { '@ohos.util': STRICT_OHOS_UTIL_STUB } });
const { ReadingSessionProgressOwner } =
  await import('../../entry/src/main/ets/features/reading/application/ReadingSessionProgressOwner.ts');
hooks.deregister();

test('real Core commits, queries and replays the production operation while keeping the same revision', async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'reader-progress-operation-'));
  try {
    const cli = await createRealCoreCliRuntime({ dataDirectory });
    try {
      const bytes = Buffer.from('第一章 出发\n正文甲乙丙丁戊己庚辛壬癸。\n第二章 继续\n正文乙。');
      const bookId = `local:${createHash('sha256').update(bytes).digest('hex')}`;
      await cli.request('local_book.import', { bookId, bytesBase64: bytes.toString('base64'), fileName: 'progress.txt' });
      const calls: Array<{ method: string; params: JsonObject }> = [];
      let dropAck = true;
      let committed: JsonObject | undefined;
      const runtime = {
        supportsCoreCapability: (capability: string) => cli.supportsCoreCapability(capability),
        readingEntryPreparations: () => ({ captureContentValidity: () => () => true } as never),
        async request(method: string, params: JsonObject) {
          calls.push({ method, params: structuredClone(params) });
          const result = await cli.request(method, params);
          if (method === 'reading.progress.update' && dropAck) {
            dropAck = false;
            committed = result.data;
            throw new Error('Reader-Core request timed out after a real commit');
          }
          return result;
        },
      } as unknown as ReadingGatewayRuntime;
      const owner = new ReadingSessionProgressOwner(runtime, LOCAL_SOURCE_ID, bookId, (operation) => operation());
      const progress = await owner.persistPresented('第一章 出发', {
        chapterIndex: 0, chapterOffset: 1, chapterProgress: 0.05,
      }, { viewportWidth: 360, viewportHeight: 780, fontScale: 1 });
      const update = calls.find(({ method }) => method === 'reading.progress.update');
      const query = calls.find(({ method }) => method === 'reading.progress.operation.query');
      assert.ok(update !== undefined && query !== undefined);
      assert.equal(calls.filter(({ method }) => method === 'reading.progress.update').length, 1);
      assert.equal(typeof update.params.operationId, 'string');
      assert.equal(query.params.operationId, update.params.operationId);
      assert.equal(committed?.operationId, update.params.operationId);
      assert.equal(committed?.operationReplayed, false);
      assert.equal(progress.progressRevision, committed?.progressRevision);
      assert.equal(progress.locationRevision, committed?.locationRevision);
      const replay = await cli.request(update.method, update.params);
      assert.equal(replay.data.operationReplayed, true);
      assert.equal(replay.data.progressRevision, progress.progressRevision);
      const status = await cli.request('reading.progress.operation.query', query.params);
      assert.equal(status.data.status, 'committed');
      assert.equal((status.data.receipt as JsonObject).committedRevision, progress.progressRevision);
    } finally {
      await cli.close();
    }
  } finally {
    await rm(dataDirectory, { recursive: true, force: true });
  }
});
