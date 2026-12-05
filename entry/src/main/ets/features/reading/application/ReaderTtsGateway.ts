import type {
  ReaderTtsCallbackResult,
  ReaderTtsChapterRef,
  ReaderTtsChapterTransition,
  ReaderTtsConfig,
  ReaderTtsConfigUpdate,
  ReaderTtsJsonObject,
  ReaderTtsQueueSnapshot,
  ReaderTtsRuntime,
  ReaderTtsSlice,
  ReaderTtsSlicePlan,
  ReaderTtsSliceStatus,
  ReaderTtsSlicingStrategy,
} from '../../../common/tts/ReaderTtsContracts';

export type {
  ReaderTtsQueueState,
  ReaderTtsCallbackResult,
  ReaderTtsChapterRef,
  ReaderTtsChapterTransition,
  ReaderTtsConfig,
  ReaderTtsConfigUpdate,
  ReaderTtsJsonObject,
  ReaderTtsQueueSnapshot,
  ReaderTtsRuntime,
  ReaderTtsSlice,
  ReaderTtsSlicePlan,
  ReaderTtsSliceStatus,
  ReaderTtsSlicingStrategy,
} from '../../../common/tts/ReaderTtsContracts';

function fields(value: unknown, allowed: string[], command: string): ReaderTtsJsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(command + ' requires an object');
  const data = value as ReaderTtsJsonObject;
  for (const field of Object.keys(data)) {
    if (!allowed.includes(field)) throw new Error(command + ' returned unexpected field ' + field);
  }
  return data;
}

function integer(value: unknown, field: string, nonnegative: boolean = true): number {
  if (!Number.isSafeInteger(value) || (nonnegative && Number(value) < 0)) throw new Error('Invalid Reader TTS ' + field);
  return value as number;
}

function optionalText(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('Invalid Reader TTS ' + field);
  return value;
}

function requiredText(value: unknown, field: string): string {
  const text = optionalText(value, field);
  if (text === undefined || text.trim().length === 0) throw new Error('Missing Reader TTS ' + field);
  return text;
}

function ratePercent(value: number): number {
  if (!Number.isSafeInteger(value) || value < 50 || value > 200 || value % 5 !== 0) {
    throw new Error('朗读语速必须在0.5–2.0倍之间，步长0.05');
  }
  return value;
}

function chapter(value: unknown, wire: boolean = true): ReaderTtsChapterRef {
  const keys = ['sourceId', 'bookId', 'chapterIndex', 'chapterTitle', 'chapterUrl'];
  const data = fields(value, wire ? keys : keys.concat(['bodyVersion', 'processingVersion']), 'TTS chapter');
  if (!wire) {
    optionalText(data['bodyVersion'], 'bodyVersion');
    optionalText(data['processingVersion'], 'processingVersion');
  }
  const ref: ReaderTtsChapterRef = { sourceId: requiredText(data['sourceId'], 'sourceId'),
    bookId: requiredText(data['bookId'], 'bookId'), chapterIndex: integer(data['chapterIndex'], 'chapterIndex') };
  const title = optionalText(data['chapterTitle'], 'chapterTitle');
  const url = optionalText(data['chapterUrl'], 'chapterUrl');
  if (title !== undefined) ref.chapterTitle = title;
  if (url !== undefined) ref.chapterUrl = url;
  return ref;
}

function sameChapter(actual: ReaderTtsChapterRef, expected: ReaderTtsChapterRef, command: string): void {
  if (actual.sourceId !== expected.sourceId || actual.bookId !== expected.bookId || actual.chapterIndex !== expected.chapterIndex) {
    throw new Error(command + ' returned a mismatched chapter identity');
  }
}

function strategy(value: unknown): ReaderTtsSlicingStrategy {
  if (value === 'paragraph' || value === 'sentence' || value === 'paragraph-then-sentence' || value === 'line-break') return value;
  throw new Error('Invalid Reader TTS slicing strategy');
}

function plan(value: unknown): ReaderTtsSlicePlan {
  const data = fields(value, ['chapter', 'strategy', 'slices', 'sourceCharCount'], 'TTS plan');
  const sourceCharCount = integer(data['sourceCharCount'], 'sourceCharCount');
  const raw = data['slices'];
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('Reader TTS returned an empty or invalid slice plan');
  let priorEnd = 0;
  const slices: ReaderTtsSlice[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = fields(raw[index], ['index', 'text', 'charStart', 'charEnd', 'paragraphIndex'], 'TTS slice');
    const charStart = integer(item['charStart'], 'charStart');
    const charEnd = integer(item['charEnd'], 'charEnd');
    if (integer(item['index'], 'index') !== index || charEnd <= charStart || charEnd > sourceCharCount || charStart < priorEnd) {
      throw new Error('Reader TTS returned an inconsistent slice plan');
    }
    slices.push({ index, text: requiredText(item['text'], 'text'), charStart, charEnd,
      paragraphIndex: integer(item['paragraphIndex'], 'paragraphIndex') });
    priorEnd = charEnd;
  }
  return { chapter: chapter(data['chapter']), strategy: strategy(data['strategy']), sourceCharCount, slices };
}

function decodeConfig(value: unknown): ReaderTtsConfig {
  const data = fields(value, ['configId', 'engine', 'rate', 'ratePercent', 'pitch', 'followSys'], 'TTS config');
  const followSys = data['followSys'];
  if (typeof followSys !== 'boolean') throw new Error('Invalid Reader TTS followSys');
  const result: ReaderTtsConfig = { rate: integer(data['rate'], 'rate', false),
    pitch: integer(data['pitch'], 'pitch', false), followSys };
  const percent = data['ratePercent'];
  const id = data['configId'];
  const engine = optionalText(data['engine'], 'engine');
  if (percent !== undefined && percent !== null) result.ratePercent = ratePercent(integer(percent, 'ratePercent'));
  if (id !== undefined && id !== null) result.configId = integer(id, 'configId', false);
  if (engine !== undefined) result.engine = engine;
  return result;
}

function queue(value: unknown, expected: ReaderTtsChapterRef, command: string): ReaderTtsQueueSnapshot {
  const data = fields(value, ['state', 'currentSliceIndex', 'totalSlices', 'completedSlices', 'chapter', 'sliceStatuses',
    'failurePolicy', 'consecutiveFailures', 'failureLimit', 'drainBehavior', 'restartPolicy'], command);
  const ref = chapter(data['chapter']);
  sameChapter(ref, expected, command);
  const state = data['state'];
  if (state !== 'idle' && state !== 'playing' && state !== 'paused' && state !== 'completed' && state !== 'stopped') {
    throw new Error(command + ' returned an invalid queue state');
  }
  const count = integer(data['totalSlices'], 'totalSlices');
  const completed = integer(data['completedSlices'], 'completedSlices');
  const limit = integer(data['failureLimit'], 'failureLimit');
  const failurePolicy = data['failurePolicy'];
  const drainBehavior = data['drainBehavior'];
  if (completed > count || limit === 0 || (failurePolicy !== 'skip' && failurePolicy !== 'stop') ||
    (drainBehavior !== 'advance-to-next' && drainBehavior !== 'stop-on-boundary') || data['restartPolicy'] !== 'reset-on-core-restart') {
    throw new Error(command + ' returned an inconsistent queue');
  }
  const statuses = data['sliceStatuses'];
  const sliceStatuses: ReaderTtsSliceStatus[] = [];
  if (statuses !== undefined) {
    if (!Array.isArray(statuses) || (statuses.length !== count && statuses.length !== 0)) {
      throw new Error(command + ' returned invalid sliceStatuses length');
    }
    for (const status of statuses) {
      if (status !== 'pending' && status !== 'speaking' && status !== 'done' && status !== 'skipped' && status !== 'failed') {
        throw new Error(command + ' returned an invalid slice status');
      }
      sliceStatuses.push(status);
    }
  }
  const snapshot: ReaderTtsQueueSnapshot = { state, chapter: ref, totalSlices: count, completedSlices: completed,
    failureLimit: limit, failurePolicy, drainBehavior, restartPolicy: 'reset-on-core-restart', sliceStatuses,
    consecutiveFailures: integer(data['consecutiveFailures'], 'consecutiveFailures') };
  const cursor = data['currentSliceIndex'];
  if (cursor !== undefined && cursor !== null) {
    snapshot.currentSliceIndex = integer(cursor, 'currentSliceIndex');
    if (snapshot.currentSliceIndex >= count) throw new Error(command + ' returned an out-of-bounds currentSliceIndex');
  }
  return snapshot;
}

/** Core command adapter. Local materialization versions stay on the session's chapter lease. */
export class ReaderTtsGateway {
  private readonly runtime: ReaderTtsRuntime;
  constructor(runtime: ReaderTtsRuntime) { this.runtime = runtime; }

  async getConfig(): Promise<ReaderTtsConfig | undefined> {
    const raw = (await this.runtime.request('tts.config.get', {})).data['config'];
    return raw === undefined || raw === null ? undefined : decodeConfig(raw);
  }

  async putConfig(update: ReaderTtsConfigUpdate, onDispatch?: () => void): Promise<ReaderTtsConfig> {
    if (typeof update.followSys !== 'boolean') throw new Error('Invalid Reader TTS followSys');
    if (update.engine !== undefined && typeof update.engine !== 'string') throw new Error('Invalid Reader TTS engine');
    const params: ReaderTtsJsonObject = { rate: integer(update.rate, 'rate', false),
      pitch: integer(update.pitch, 'pitch', false), followSys: update.followSys };
    if (update.ratePercent !== undefined) params['ratePercent'] = ratePercent(update.ratePercent);
    if (update.engine !== undefined) params['engine'] = update.engine;
    onDispatch?.();
    return decodeConfig((await this.runtime.request('tts.config.put', params)).data['config']);
  }

  async slice(ref: ReaderTtsChapterRef, content: string, slicing: ReaderTtsSlicingStrategy = 'paragraph-then-sentence'): Promise<ReaderTtsSlicePlan> {
    const { data } = await this.runtime.request('tts.slice', { chapter: chapter(ref, false),
      content: requiredText(content, 'content'), strategy: strategy(slicing) });
    const admitted = plan(data['plan']);
    sameChapter(admitted.chapter, ref, 'tts.slice');
    return admitted;
  }

  async play(candidate: ReaderTtsSlicePlan, startSliceIndex: number): Promise<ReaderTtsQueueSnapshot> {
    fields(candidate, ['chapter', 'strategy', 'slices', 'sourceCharCount'], 'tts.queue.play');
    const admitted = plan({ chapter: chapter(candidate.chapter, false), strategy: candidate.strategy,
      slices: candidate.slices, sourceCharCount: candidate.sourceCharCount });
    if (integer(startSliceIndex, 'startSliceIndex') >= admitted.slices.length) throw new Error('Reader TTS startSliceIndex is outside the plan');
    const { data } = await this.runtime.request('tts.queue.play', { plan: admitted, startSliceIndex });
    return queue(data['snapshot'], admitted.chapter, 'tts.queue.play');
  }

  pause(ref: ReaderTtsChapterRef): Promise<ReaderTtsQueueSnapshot> { return this.control('tts.queue.pause', ref); }
  resume(ref: ReaderTtsChapterRef): Promise<ReaderTtsQueueSnapshot> { return this.control('tts.queue.resume', ref); }
  stop(ref: ReaderTtsChapterRef): Promise<ReaderTtsQueueSnapshot> { return this.control('tts.queue.stop', ref); }
  previous(ref: ReaderTtsChapterRef): Promise<ReaderTtsQueueSnapshot> { return this.control('tts.queue.prev', ref); }
  skip(ref: ReaderTtsChapterRef): Promise<ReaderTtsQueueSnapshot> { return this.control('tts.queue.skip', ref); }

  seek(ref: ReaderTtsChapterRef, index: number): Promise<ReaderTtsQueueSnapshot> {
    return this.control('tts.queue.seek', ref, { sliceIndex: integer(index, 'sliceIndex') });
  }

  private async control(command: string, ref: ReaderTtsChapterRef, params: ReaderTtsJsonObject = {}): Promise<ReaderTtsQueueSnapshot> {
    params['chapter'] = chapter(ref, false);
    const { data } = await this.runtime.request(command, params);
    return queue(data['snapshot'], ref, command);
  }

  async setRate(ref: ReaderTtsChapterRef, rate: number): Promise<ReaderTtsQueueSnapshot> {
    const command = 'tts.queue.set-rate';
    const { data } = await this.runtime.request(command, { chapter: chapter(ref, false), rate: integer(rate, 'rate') });
    if (data['rate'] !== rate) throw new Error(command + ' returned a mismatched rate');
    return queue(data['snapshot'], ref, command);
  }

  async reportCallback(ref: ReaderTtsChapterRef, sliceIndex: number, status: 'speaking' | 'done' | 'failed',
    callbackId: string, failurePolicy: 'skip' | 'stop', failureLimit: number = 3): Promise<ReaderTtsCallbackResult> {
    const command = 'tts.queue.report-callback';
    if (integer(failureLimit, 'failureLimit') === 0 || callbackId.trim().length === 0) throw new Error('Invalid Reader TTS callback');
    const { data } = await this.runtime.request(command, { chapter: chapter(ref, false),
      sliceIndex: integer(sliceIndex, 'sliceIndex'), status, callbackId, failurePolicy, failureLimit });
    const disposition = data['callbackDisposition'];
    const action = data['failureAction'];
    if (disposition !== 'applied' && disposition !== 'duplicate' && disposition !== 'stale') {
      throw new Error(command + ' returned invalid callbackDisposition');
    }
    if (action !== undefined && action !== null && action !== 'skip' && action !== 'stop') {
      throw new Error(command + ' returned invalid failureAction');
    }
    const result: ReaderTtsCallbackResult = { snapshot: queue(data['snapshot'], ref, command), callbackDisposition: disposition };
    if (action === 'skip' || action === 'stop') result.failureAction = action;
    return result;
  }

  async chapterPlan(current: ReaderTtsChapterRef, next: ReaderTtsChapterRef | undefined,
    drainBehavior: 'stop-on-boundary' | 'advance-to-next' = 'advance-to-next'): Promise<ReaderTtsChapterTransition> {
    const command = 'tts.chapter.plan';
    const params: ReaderTtsJsonObject = { chapter: chapter(current, false), drainBehavior };
    if (next !== undefined) params['nextChapter'] = chapter(next, false);
    const { data } = await this.runtime.request(command, params);
    const raw = fields(data['transition'], ['current', 'next', 'drainBehavior'], command);
    const behavior = raw['drainBehavior'];
    if (behavior !== 'stop-on-boundary' && behavior !== 'advance-to-next') throw new Error(command + ' returned invalid drainBehavior');
    const result: ReaderTtsChapterTransition = { current: chapter(raw['current']), drainBehavior: behavior };
    sameChapter(result.current, current, command);
    const target = raw['next'];
    if (target !== undefined && target !== null) result.next = chapter(target);
    if (next !== undefined) {
      if (result.next === undefined) throw new Error(command + ' omitted the supplied next chapter');
      sameChapter(result.next, next, command);
    }
    return result;
  }
}
