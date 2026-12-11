import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STRICT_ARKDATA_STUB,
  STRICT_HILOG_STUB,
  STRICT_OHOS_UTIL_STUB,
  STRICT_PERFORMANCE_KIT_STUB,
  registerStrictHarmonyHooks,
} from '../helpers/strict-harmony-hooks.ts';

const hooks = registerStrictHarmonyHooks({
  specifiers: {
    '@kit.ArkData': STRICT_ARKDATA_STUB,
    '@kit.PerformanceAnalysisKit': STRICT_PERFORMANCE_KIT_STUB,
    '@ohos.hilog': STRICT_HILOG_STUB,
    '@ohos.util': STRICT_OHOS_UTIL_STUB,
  },
  suffixes: {
    '/ReaderRuntimeOwner': 'export class ReaderRuntimeOwner {}',
  },
});
const { LocalBookImportGateway } =
  await import('../../entry/src/main/ets/features/bookshelf/application/LocalBookImportGateway.ts');
hooks.deregister();

test('rematerializeRetainedLocalBook returns false when retained .source file is missing', async () => {
  const calls: string[] = [];
  const runtime = {
    localBooks: {
      async retainedLocalBookSourcePath() { return undefined; },
    },
    async request(method: string) { calls.push(method); assert.fail('unexpected method: ' + method); },
  };
  const gateway = new LocalBookImportGateway(runtime as never);
  assert.equal(await gateway.rematerializeRetainedLocalBook('book-missing', 'Novel'), false);
  assert.equal(calls.length, 0);
});
