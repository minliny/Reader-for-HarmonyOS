import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { BookSource, SourceCheckOutcome } from '../../entry/src/main/ets/common/SourceContracts.ts';
import {
  SourceCheckSession,
  type SourceCheckRunContext,
  type SourceCheckRunner,
} from '../../entry/src/main/ets/features/source/application/SourceCheckSession.ts';
import { registerStrictHarmonyHooks } from '../helpers/strict-harmony-hooks.ts';

// Keep the component lifecycle, listener and toggle methods executable while
// replacing only ArkUI builder/view declarations and boundary UI modules.
function sheetLogic(source: string): string {
  return source
    .replace(/^  (?:@\w+\r?\n  (?:private )?\w+\([^\r\n)]*\)|build\(\)) \{(?:[^\r\n]*\}|\r?\n[\s\S]*?^  \})\r?$/gm, '')
    .replace(/\bimport\s+lazy\s+/g, 'import ')
    .replace(/@Component\r?\n\s*(export\s+)?struct\s+(\w+)/g,
      (_match: string, exported: string | undefined, name: string): string => `${exported ?? ''}class ${name}`)
    .replace(/^([ \t]*)(?:@\w+(?:\([^)\n]*\))?[ \t]*)+/gm, '$1');
}

const hooks = registerStrictHarmonyHooks({
  loadEts: true,
  stripEtsDecorators: true,
  specifiers: {
    '@kit.ArkUI': 'export const LengthMetrics = { vp: (value) => value };',
  },
  suffixes: {
    '/ReaderWindowCoordinator':
      'export class ReaderWindowCoordinator { static metrics() { return { windowRect: { width: 390, height: 780 } }; } }',
    '/ReaderActionAccessibility': 'export function readerUnionTouchRegion() { return {}; }',
    '/ReaderButton': 'export function ReaderButton() {}',
    '/StatusBadge': 'export function StatusBadge() {}',
    '/ReaderPageState': 'export function ReaderPageState() {}',
    '/ReaderActionIconResources': 'export function readerUiSymbol() { return ""; }',
    '/ReaderAppColors': 'export function readerAppColor() { return "#000000"; }',
    '/ReaderPressFeedback': 'export class ReaderPressFeedback { constructor() {} }',
    '/ReaderPressMotion': `
      export class ReaderDelayedRowPress { constructor() {} cancel() {} observe() {} }
      export function readerAnimatePress() {}
      export function readerPressAnimation() { return {}; }
      export function readerPressOpacity() { return 1; }
      export function readerPressScale() { return 1; }
    `,
    '/ReaderSurfaceResolvers': `
      export function readerScaledControlHeight(value) { return value; }
      export function resolveSourceControlHeight() { return 44; }
      export const SOURCE_CHECK_CATEGORY_BADGE_LINE_HEIGHT = 17;
      export const SOURCE_CHECK_CATEGORY_BADGE_SIZE = 28;
      export const SOURCE_FILTER_CHIP_MIN_WIDTH = 64;
      export const SOURCE_FORM_INPUT_RADIUS = 8;
    `,
    '/ReaderSymbolIcon': 'export function ReaderSymbolIcon() {}',
    '/ReaderTokens': 'export const TOK_BORDER_W = 1;',
    '/ReaderBottomSheet': 'export function ReaderBottomSheet() {}',
    '/ReaderBoundedSurfaceHeader': 'export function ReaderBoundedSurfaceHeader() {}',
    '/ReaderSurfaceMaterial': 'export function defaultNavigationPreferences() { return {}; }',
    '/ReaderSurfaceSpecs': 'export function resolveSheetSpec() { return { maxWidth: 440 }; }',
    '/SourceActionDock': 'export function SourceActionDock() {}',
  },
  load(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:' || !parsed.pathname.endsWith('/SourceCheckSheet.ets')) return undefined;
    const raw = readFileSync(fileURLToPath(parsed), 'utf8');
    return {
      format: 'module',
      source: stripTypeScriptTypes(sheetLogic(raw), { mode: 'strip', sourceUrl: parsed.href }),
      shortCircuit: true,
    };
  },
});

const { SourceCheckSheet } = await import('../../entry/src/main/ets/features/source/ui/SourceCheckSheet.ets');
hooks.deregister();

interface ToggleResult {
  readonly updatedIds: string[];
  readonly updatedVersions?: Record<string, string>;
  readonly failedCount: number;
  readonly blocked: boolean;
  readonly errorMessage?: string;
}

interface ToggleCall {
  readonly identity: string;
  readonly sourceIds: string[];
  readonly enabled: boolean;
  readonly currentOnly: boolean;
  readonly expectedVersions?: Record<string, string>;
  readonly resolve: (result: ToggleResult) => void;
  readonly reject: (error: Error) => void;
}

interface PendingDispatch {
  readonly source: BookSource;
  readonly context: SourceCheckRunContext;
  readonly resolve: (outcome?: SourceCheckOutcome) => void;
  readonly reject: (error: Error) => void;
}

interface FakeHost {
  checkSession(): SourceCheckSession;
  setEnabled(
    identity: string,
    sourceIds: string[],
    enabled: boolean,
    currentOnly: boolean,
    expectedVersions?: Record<string, string>,
  ): Promise<ToggleResult>;
}

interface FakeHostState {
  readonly host: FakeHost;
  readonly sessions: SourceCheckSession[];
  readonly pending: PendingDispatch[];
  readonly startedIds: string[];
  readonly toggleCalls: ToggleCall[];
  session(): SourceCheckSession;
}

function makeSource(
  id: string,
  name: string,
  enabled: boolean = true,
  sourceVersion: string = 'v1',
): BookSource {
  return {
    sourceId: id,
    name,
    baseUrl: id,
    enabled,
    enabledExplore: true,
    sourceVersion,
    category: 'novel',
  };
}

function passOutcome(sourceId: string, sourceVersion: string = 'v1'): SourceCheckOutcome {
  return {
    sourceId,
    traceId: `trace-${sourceId}-${sourceVersion}`,
    available: true,
    levelsPassed: ['L1', 'L2'],
    durationMs: 40,
    hostEvidenceCount: 0,
    logs: [],
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    report: {
      version: 2,
      mode: 'search',
      traceId: `trace-${sourceId}-${sourceVersion}`,
      ruleDigest: sourceVersion,
      inputDigest: 'b'.repeat(64),
      steps: [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 20 },
        { level: 'L2', requested: true, executed: true, status: 'pass', durationMs: 20 },
      ],
    },
  };
}

function ruleFailureOutcome(sourceId: string, sourceVersion: string = 'v1'): SourceCheckOutcome {
  return {
    sourceId,
    traceId: `trace-${sourceId}-${sourceVersion}`,
    available: false,
    levelsPassed: ['L1'],
    failureReason: 'L2: missing search rule',
    durationMs: 40,
    hostEvidenceCount: 0,
    logs: [],
    mode: 'search',
    requestedLevels: ['L1', 'L2'],
    report: {
      version: 2,
      mode: 'search',
      traceId: `trace-${sourceId}-${sourceVersion}`,
      ruleDigest: sourceVersion,
      inputDigest: 'b'.repeat(64),
      steps: [
        { level: 'L1', requested: true, executed: true, status: 'pass', durationMs: 20 },
        { level: 'L2', requested: true, executed: true, status: 'fail', reason: 'missing_rule', durationMs: 20 },
      ],
    },
  };
}

function createFakeHost(options: { failOnRunCompleted?: string } = {}): FakeHostState {
  const sessions: SourceCheckSession[] = [];
  const pending: PendingDispatch[] = [];
  const startedIds: string[] = [];
  const toggleCalls: ToggleCall[] = [];
  let currentSession: SourceCheckSession | undefined = undefined;
  const host: FakeHost = {
    checkSession(): SourceCheckSession {
      if (currentSession === undefined || currentSession.snapshot().retired) {
        const runner: SourceCheckRunner = {
          checkSource: (source, _runOptions, context): Promise<SourceCheckOutcome | undefined> =>
            new Promise<SourceCheckOutcome | undefined>((resolve, reject): void => {
              startedIds.push(source.sourceId);
              pending.push({ source, context, resolve, reject });
            }),
          onRunCompleted: options.failOnRunCompleted === undefined
            ? undefined
            : (): void => { throw new Error(options.failOnRunCompleted); },
        };
        currentSession = new SourceCheckSession({ runner });
        sessions.push(currentSession);
      }
      return currentSession;
    },
    setEnabled(
      identity: string,
      sourceIds: string[],
      enabled: boolean,
      currentOnly: boolean,
      expectedVersions?: Record<string, string>,
    ): Promise<ToggleResult> {
      return new Promise<ToggleResult>((resolve, reject): void => {
        toggleCalls.push({ identity, sourceIds: sourceIds.slice(), enabled, currentOnly, expectedVersions, resolve, reject });
      });
    },
  };
  return {
    host,
    sessions,
    pending,
    startedIds,
    toggleCalls,
    session: (): SourceCheckSession => {
      if (currentSession === undefined) throw new Error('host has not created a check session');
      return currentSession;
    },
  };
}

interface HostRef {
  current: FakeHost | undefined;
}

interface PanelHarness {
  readonly panel: InstanceType<typeof SourceCheckSheet>;
  readonly events: string[];
  readonly errors: string[];
  readonly togglingChanges: boolean[];
  readonly closes: number[];
  readonly current: { value: boolean };
  readonly acceptsAction: { value: boolean };
}

function createPanel(input: {
  hostRef: HostRef;
  checkIds: string[];
  sources: BookSource[];
  identity?: string;
  visible?: boolean;
}): PanelHarness {
  const events: string[] = [];
  const errors: string[] = [];
  const togglingChanges: boolean[] = [];
  const closes: number[] = [];
  const current = { value: true };
  const acceptsAction = { value: true };
  const panel = new SourceCheckSheet();
  panel.visible = input.visible ?? true;
  panel.identity = input.identity ?? 'identity-1';
  panel.checkIds = input.checkIds.slice();
  panel.sources = input.sources.slice();
  panel.scheme = 'day';
  panel.reduceMotion = false;
  panel.busy = false;
  panel.blocked = false;
  panel.errorMessage = '';
  panel.host = (): FakeHost | undefined => input.hostRef.current;
  panel.isCurrent = (): boolean => current.value;
  panel.acceptsAction = (): boolean => acceptsAction.value;
  panel.onError = (message: string): void => {
    errors.push(message);
    events.push(`error:${message}`);
  };
  panel.onTogglingChange = (value: boolean): void => {
    togglingChanges.push(value);
    events.push(`toggling:${value}`);
  };
  panel.onClose = (): void => {
    closes.push(1);
    events.push('close');
  };
  panel.getUIContext = (): object => ({});
  return { panel, events, errors, togglingChanges, closes, current, acceptsAction };
}

function listenerCount(session: SourceCheckSession): number {
  const listeners = Reflect.get(session, 'listeners');
  return listeners instanceof Set ? listeners.size : -1;
}

async function waitForPending(
  pending: PendingDispatch[],
  sourceId: string,
  count: number = 1,
): Promise<PendingDispatch> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const matches = pending.filter((entry) => entry.source.sourceId === sourceId);
    if (matches.length >= count) return matches[count - 1];
    await setImmediate();
  }
  throw new Error(`check for ${sourceId} #${count} was not dispatched`);
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await setImmediate();
}

function installToastSink(): { toasts: Array<{ message: string; key: string }>; restore: () => void } {
  const store = new Map<string, unknown>();
  store.set('readerAppForeground', true);
  const toasts: Array<{ message: string; key: string }> = [];
  const globalObj = globalThis as Record<string, unknown>;
  const previous = globalObj['AppStorage'];
  globalObj['AppStorage'] = {
    get: (key: string): unknown => store.get(key),
    setOrCreate: (key: string, value: unknown): void => {
      store.set(key, value);
      if (key === 'readerTransientToast' && typeof value === 'object' && value !== null) {
        const toast = value as { visible?: boolean; message?: string; key?: string };
        if (toast.visible === true) toasts.push({ message: toast.message ?? '', key: toast.key ?? '' });
      }
    },
  };
  return {
    toasts,
    restore: (): void => {
      if (previous === undefined) delete globalObj['AppStorage'];
      else globalObj['AppStorage'] = previous;
    },
  };
}

test('WB06 real SourceCheckSheet binds session, closes only the view, and reopens the same task with one listener', async () => {
  const toastSink = installToastSink();
  try {
    const a = makeSource('https://wb06-panel-a.example/', 'PanelA');
    const b = makeSource('https://wb06-panel-b.example/', 'PanelB');
    const c = makeSource('https://wb06-panel-c.example/', 'PanelC');
    const fake = createFakeHost();
    const hostRef: HostRef = { current: fake.host };
    const harness = createPanel({
      hostRef,
      checkIds: [a.sourceId, b.sourceId, c.sourceId],
      sources: [a, b, c],
    });
    const { panel, closes } = harness;
    panel.aboutToAppear();
    assert.equal(panel.mounted, true);
    assert.equal(fake.sessions.length, 1);
    const session = fake.session();
    assert.equal(panel.boundSession, session);
    assert.equal(listenerCount(session), 1);
    assert.equal(session.snapshot().presentationAttached, true);
    assert.equal(panel.view.batchMode, true);
    assert.equal(panel.view.visibleRowCount, 3);
    assert.equal(panel.view.footerState.primaryLabel, '开始检测');
    assert.equal(panel.view.configEditable, true);
    assert.equal(panel.isBusy(), false);

    // Repeated watcher invocations with identical inputs are no-ops.
    panel.onSessionInputsChanged();
    panel.onSessionInputsChanged();
    assert.equal(fake.sessions.length, 1);
    assert.equal(listenerCount(session), 1);

    panel.startChecks();
    const dA = await waitForPending(fake.pending, a.sourceId, 1);
    const dB = await waitForPending(fake.pending, b.sourceId, 1);
    assert.deepEqual(fake.startedIds, [a.sourceId, b.sourceId]);
    assert.equal(session.snapshot().running, true);
    assert.equal(panel.view.running, true);
    assert.equal(panel.view.footerState.primaryLabel, '停止检测');
    assert.equal(panel.view.configEditable, false);
    assert.equal(panel.isBusy(), true);
    assert.equal(panel.view.headerAccessoryText, '0/3');

    dA.resolve(passOutcome(a.sourceId));
    const dC = await waitForPending(fake.pending, c.sourceId, 1);
    await flushMicrotasks();
    assert.equal(panel.view.summary.done, 1);
    assert.equal(panel.view.summary.passed, 1);
    assert.equal(panel.view.headerAccessoryText, '1/3');
    assert.equal(panel.view.running, true);
    assert.equal(panel.view.configEditable, false);

    // Closing detaches the view only; the task keeps dispatching and stays current.
    panel.closeSheet();
    assert.equal(closes.length, 1);
    assert.equal(panel.boundSession, undefined);
    assert.equal(listenerCount(session), 0);
    assert.equal(session.snapshot().running, true);
    assert.equal(session.snapshot().presentationAttached, false);
    assert.equal(session.snapshot().lastRunDisposition, 'running');
    assert.equal(dB.context.isCurrent(), true);
    assert.equal(dC.context.isCurrent(), true);

    // Parent clears visible/checkIds after onClose; panel stays detached while hidden.
    panel.checkIds = [];
    panel.visible = false;
    panel.onSessionInputsChanged();
    assert.equal(listenerCount(session), 0);
    assert.equal(session.snapshot().running, true);
    assert.deepEqual(fake.startedIds, [a.sourceId, b.sourceId, c.sourceId]);

    // Hidden completion of B still advances the same session; no duplicate dispatch.
    dB.resolve(passOutcome(b.sourceId));
    await flushMicrotasks();
    assert.equal(session.snapshot().summary.done, 2);
    assert.equal(session.snapshot().summary.passed, 2);
    assert.equal(session.snapshot().running, true);
    assert.equal(fake.startedIds.length, 3);

    // Reopen same checkIds: same session instance, one listener, no duplicate dispatch.
    panel.checkIds = [a.sourceId, b.sourceId, c.sourceId];
    panel.visible = true;
    panel.onSessionInputsChanged();
    assert.equal(fake.sessions.length, 1);
    assert.equal(panel.boundSession, session);
    assert.equal(listenerCount(session), 1);
    assert.deepEqual(fake.startedIds, [a.sourceId, b.sourceId, c.sourceId]);
    assert.equal(panel.view.running, true);
    assert.equal(panel.view.visibleRowCount, 3);
    assert.equal(panel.view.summary.done, 2);
    assert.equal(panel.view.summary.passed, 2);
    assert.equal(panel.view.headerAccessoryText, '2/3');
    assert.equal(panel.view.footerState.primaryLabel, '停止检测');
    assert.equal(panel.view.configEditable, false);
    assert.equal(panel.isBusy(), true);

    dC.resolve(passOutcome(c.sourceId));
    await flushMicrotasks();
    assert.equal(session.snapshot().running, false);
    assert.equal(panel.view.running, false);
    assert.equal(panel.view.summary.done, 3);
    assert.equal(panel.view.summary.passed, 3);
    assert.equal(panel.view.footerState.primaryLabel, '重新检测');
    assert.equal(panel.view.configEditable, true);
    assert.equal(panel.isBusy(), false);
    assert.equal(listenerCount(session), 1);
  } finally {
    toastSink.restore();
  }
});

test('WB06 visible sheet auto-rebinds a retired session to its successor exactly once', async () => {
  const toastSink = installToastSink();
  try {
    const a = makeSource('https://wb06-retire-a.example/', 'RetireA');
    const b = makeSource('https://wb06-retire-b.example/', 'RetireB');
    const fake = createFakeHost();
    const hostRef: HostRef = { current: fake.host };
    const { panel } = createPanel({
      hostRef,
      checkIds: [a.sourceId, b.sourceId],
      sources: [a, b],
    });
    panel.aboutToAppear();
    const oldSession = fake.session();
    assert.equal(listenerCount(oldSession), 1);

    panel.startChecks();
    const oldA = await waitForPending(fake.pending, a.sourceId, 1);
    const oldB = await waitForPending(fake.pending, b.sourceId, 1);
    assert.equal(panel.view.running, true);

    // Production library reset/shutdown retires the old session while the sheet is visible.
    oldSession.retire('retired');
    assert.equal(panel.boundSession, undefined);
    assert.equal(panel.view.visibleRowCount, 0);
    assert.equal(panel.view.running, false);
    assert.equal(listenerCount(oldSession), 0);
    assert.equal(fake.sessions.length, 1);

    // Repeated retirement delivery before the microtask must not double-bind.
    panel.applySessionSnapshot(oldSession.snapshot());
    await flushMicrotasks();
    assert.equal(fake.sessions.length, 2);
    const successor = fake.session();
    assert.notEqual(successor, oldSession);
    assert.equal(panel.boundSession, successor);
    assert.equal(listenerCount(successor), 1);
    assert.equal(successor.snapshot().presentationAttached, true);
    assert.equal(panel.view.visibleRowCount, 2);
    assert.equal(panel.view.batchMode, true);
    assert.equal(panel.view.running, false);
    assert.equal(panel.view.footerState.phase, 'idle');
    assert.equal(successor.snapshot().items.length, 2);
    assert.equal(successor.snapshot().running, false);

    // Old in-flight results stay fenced and never mutate the successor or panel view.
    assert.equal(oldA.context.isCurrent(), false);
    assert.equal(oldB.context.isCurrent(), false);
    oldA.resolve(passOutcome(a.sourceId));
    oldB.reject(new Error('late error after retire'));
    await flushMicrotasks();
    assert.equal(successor.snapshot().summary.done, 0);
    assert.equal(successor.snapshot().runError, '');
    assert.equal(panel.view.summary.done, 0);
    assert.equal(panel.view.runError, '');
    assert.equal(listenerCount(successor), 1);

    // Retiring the successor also rebinds once, even with duplicate retired delivery.
    successor.retire('retired');
    successor.retire('retired');
    panel.applySessionSnapshot(successor.snapshot());
    await flushMicrotasks();
    assert.equal(fake.sessions.length, 3);
    const secondSuccessor = fake.session();
    assert.equal(panel.boundSession, secondSuccessor);
    assert.equal(listenerCount(secondSuccessor), 1);
    assert.equal(panel.view.visibleRowCount, 2);
  } finally {
    toastSink.restore();
  }
});

test('WB06 retirement between retire and microtask stays unbound while hidden or unmounted', async () => {
  const toastSink = installToastSink();
  try {
    const a = makeSource('https://wb06-hidden-a.example/', 'HiddenA');
    const fake = createFakeHost();
    const hostRef: HostRef = { current: fake.host };
    const { panel } = createPanel({ hostRef, checkIds: [a.sourceId], sources: [a] });
    panel.aboutToAppear();
    const first = fake.session();

    // Hide before the rebind microtask: no successor session is created.
    first.retire('retired');
    panel.visible = false;
    panel.onSessionInputsChanged();
    await flushMicrotasks();
    assert.equal(fake.sessions.length, 1);
    assert.equal(panel.boundSession, undefined);
    assert.equal(panel.view.visibleRowCount, 0);

    // Showing again on the existing visible input recovers exactly one successor.
    panel.visible = true;
    panel.onSessionInputsChanged();
    assert.equal(fake.sessions.length, 2);
    const second = fake.session();
    assert.equal(panel.boundSession, second);
    assert.equal(listenerCount(second), 1);
    assert.equal(panel.view.visibleRowCount, 3);

    // Unmount before the rebind microtask: no successor session is created.
    second.retire('retired');
    panel.aboutToDisappear();
    await flushMicrotasks();
    assert.equal(fake.sessions.length, 2);
    assert.equal(panel.mounted, false);
    assert.equal(panel.boundSession, undefined);
    assert.equal(listenerCount(second), 0);

    // Remount through the real lifecycle binds one successor.
    panel.aboutToAppear();
    assert.equal(fake.sessions.length, 3);
    const third = fake.session();
    assert.equal(panel.boundSession, third);
    assert.equal(listenerCount(third), 1);
    assert.equal(panel.view.visibleRowCount, 3);
  } finally {
    toastSink.restore();
  }
});

test('WB06 host missing at the rebind microtask recovers on existing input events without polling', async () => {
  const toastSink = installToastSink();
  try {
    const a = makeSource('https://wb06-hostgap-a.example/', 'HostGapA');
    const fake = createFakeHost();
    const hostRef: HostRef = { current: fake.host };
    const { panel } = createPanel({ hostRef, checkIds: [a.sourceId], sources: [a] });
    panel.aboutToAppear();
    const first = fake.session();

    first.retire('retired');
    hostRef.current = undefined;
    await flushMicrotasks();
    assert.equal(fake.sessions.length, 1);
    assert.equal(panel.boundSession, undefined);
    assert.equal(panel.view.visibleRowCount, 0);

    // Repeated existing input events while host is still missing create nothing.
    panel.onSourcesChanged();
    panel.onUiStateChanged();
    await flushMicrotasks();
    assert.equal(fake.sessions.length, 1);
    assert.equal(panel.boundSession, undefined);

    // Host becomes available; the next source input recovers the successor once.
    hostRef.current = fake.host;
    panel.sources = [a];
    panel.onSourcesChanged();
    assert.equal(fake.sessions.length, 2);
    const second = fake.session();
    assert.equal(panel.boundSession, second);
    assert.equal(listenerCount(second), 1);
    assert.equal(panel.view.visibleRowCount, 3);
    assert.equal(panel.view.batchMode, false);

    // The same recovery works through the UI activation input path.
    second.retire('retired');
    hostRef.current = undefined;
    await flushMicrotasks();
    assert.equal(panel.boundSession, undefined);
    hostRef.current = fake.host;
    panel.busy = true;
    panel.onUiStateChanged();
    assert.equal(fake.sessions.length, 3);
    const third = fake.session();
    assert.equal(panel.boundSession, third);
    assert.equal(listenerCount(third), 1);
    assert.equal(panel.view.visibleRowCount, 3);
    assert.equal(panel.view.footerState.primaryEnabled, false);
  } finally {
    toastSink.restore();
  }
});

test('WB06 late toggle success or failure across retire/rebind cannot clear successor busy state or publish to the old parent', async () => {
  const toastSink = installToastSink();
  try {
    const a = makeSource('https://wb06-toggle-a.example/', 'ToggleA', true, 'v1');
    const fake = createFakeHost();
    const hostRef: HostRef = { current: fake.host };
    const { panel, errors, togglingChanges, events } = createPanel({
      hostRef,
      checkIds: [a.sourceId],
      sources: [a],
    });
    panel.aboutToAppear();
    const first = fake.session();
    assert.equal(listenerCount(first), 1);

    const toggleA = panel.toggleSingleSource(a.sourceId, true);
    assert.equal(fake.toggleCalls.length, 1);
    assert.equal(fake.toggleCalls[0].identity, 'identity-1');
    assert.deepEqual(fake.toggleCalls[0].sourceIds, [a.sourceId]);
    assert.equal(fake.toggleCalls[0].enabled, false);
    assert.equal(fake.toggleCalls[0].currentOnly, true);
    assert.deepEqual(fake.toggleCalls[0].expectedVersions, { [a.sourceId]: 'v1' });
    assert.equal(panel.toggling, true);
    assert.equal(panel.isBusy(), true);
    assert.equal(panel.view.footerState.primaryEnabled, false);
    assert.equal(togglingChanges.at(-1), true);
    assert.equal(events.at(-1), 'toggling:true');

    // Retire while A is in flight; the visible panel rebinds its successor.
    first.retire('retired');
    assert.equal(panel.boundSession, undefined);
    assert.equal(panel.toggling, false);
    assert.equal(togglingChanges.at(-1), false);
    await flushMicrotasks();
    const second = fake.session();
    assert.notEqual(second, first);
    assert.equal(fake.sessions.length, 2);
    assert.equal(panel.boundSession, second);
    assert.equal(listenerCount(second), 1);
    assert.equal(listenerCount(first), 0);
    assert.equal(panel.view.visibleRowCount, 3);
    assert.equal(panel.view.running, false);
    assert.equal(panel.view.footerState.primaryEnabled, true);
    assert.equal(panel.isBusy(), false);

    // B starts on the successor; A settles late success and must not clear B busy state.
    const toggleB = panel.toggleSingleSource(a.sourceId, true);
    assert.equal(fake.toggleCalls.length, 2);
    assert.equal(fake.toggleCalls[1].identity, 'identity-1');
    assert.equal(panel.toggling, true);
    assert.equal(panel.isBusy(), true);
    assert.equal(panel.view.footerState.primaryEnabled, false);
    const togglingBeforeA = togglingChanges.length;
    const errorsBeforeA = errors.length;
    const toastsBeforeA = toastSink.toasts.length;
    const callsBeforeA = fake.toggleCalls.length;

    fake.toggleCalls[0].resolve({
      updatedIds: [a.sourceId],
      updatedVersions: { [a.sourceId]: 'v2' },
      failedCount: 0,
      blocked: false,
    });
    await toggleA;
    assert.equal(panel.toggling, true);
    assert.equal(panel.isBusy(), true);
    assert.equal(panel.view.footerState.primaryEnabled, false);
    assert.equal(togglingChanges.length, togglingBeforeA);
    assert.equal(errors.length, errorsBeforeA);
    assert.equal(toastSink.toasts.length, toastsBeforeA);
    assert.equal(fake.toggleCalls.length, callsBeforeA);
    assert.equal(panel.toggleError, '');

    fake.toggleCalls[1].resolve({
      updatedIds: [a.sourceId],
      updatedVersions: { [a.sourceId]: 'v3' },
      failedCount: 0,
      blocked: false,
    });
    await toggleB;
    assert.equal(panel.toggling, false);
    assert.equal(panel.isBusy(), false);
    assert.equal(panel.view.footerState.primaryEnabled, true);
    assert.equal(togglingChanges.at(-1), false);
    assert.equal(toastSink.toasts.length, toastsBeforeA + 1);
    assert.equal(toastSink.toasts.at(-1)?.message, '已禁用「ToggleA」');

    // C starts, retires again, D starts on the next successor, then C rejects late.
    const toggleC = panel.toggleSingleSource(a.sourceId, false);
    assert.equal(fake.toggleCalls.length, 3);
    second.retire('retired');
    await flushMicrotasks();
    const third = fake.session();
    assert.equal(fake.sessions.length, 3);
    assert.equal(panel.boundSession, third);
    assert.equal(listenerCount(third), 1);
    assert.equal(panel.toggling, false);

    const toggleD = panel.toggleSingleSource(a.sourceId, true);
    assert.equal(fake.toggleCalls.length, 4);
    assert.equal(panel.toggling, true);
    const togglingBeforeC = togglingChanges.length;
    const errorsBeforeC = errors.length;
    const toastsBeforeC = toastSink.toasts.length;
    const callsBeforeC = fake.toggleCalls.length;
    const toggleCSettled = toggleC.then((): string => 'resolved', (): string => 'rejected');
    fake.toggleCalls[2].reject(new Error('late old toggle failure'));
    assert.equal(await toggleCSettled, 'rejected');
    assert.equal(panel.toggling, true);
    assert.equal(panel.isBusy(), true);
    assert.equal(panel.view.footerState.primaryEnabled, false);
    assert.equal(togglingChanges.length, togglingBeforeC);
    assert.equal(errors.length, errorsBeforeC);
    assert.equal(toastSink.toasts.length, toastsBeforeC);
    assert.equal(fake.toggleCalls.length, callsBeforeC);
    assert.equal(panel.toggleError, '');
    assert.equal(panel.effectiveError(), '');

    fake.toggleCalls[3].resolve({
      updatedIds: [a.sourceId],
      updatedVersions: { [a.sourceId]: 'v4' },
      failedCount: 0,
      blocked: false,
    });
    await toggleD;
    assert.equal(panel.toggling, false);
    assert.equal(panel.isBusy(), false);
    assert.equal(toastSink.toasts.length, toastsBeforeC + 1);

    // A toggle settling after unmount cannot notify the parent or revive busy state.
    const toggleE = panel.toggleSingleSource(a.sourceId, true);
    assert.equal(fake.toggleCalls.length, 5);
    panel.aboutToDisappear();
    assert.equal(panel.mounted, false);
    assert.equal(panel.toggling, false);
    assert.equal(panel.boundSession, undefined);
    assert.equal(listenerCount(third), 0);
    const errorsBeforeE = errors.length;
    const toastsBeforeE = toastSink.toasts.length;
    fake.toggleCalls[4].resolve({ updatedIds: [a.sourceId], failedCount: 0, blocked: false });
    await toggleE;
    assert.equal(errors.length, errorsBeforeE);
    assert.equal(toastSink.toasts.length, toastsBeforeE);
    assert.equal(panel.toggling, false);
  } finally {
    toastSink.restore();
  }
});

test('WB06 same checkIds identity switch fences the old toggle and rebinds the new identity host', async () => {
  const toastSink = installToastSink();
  try {
    const a = makeSource('https://wb06-identity.example/', 'IdentityA', true, 'v1');
    const fakeA = createFakeHost();
    const fakeB = createFakeHost();
    const hostRef: HostRef = { current: fakeA.host };
    const { panel, errors, togglingChanges } = createPanel({
      hostRef,
      identity: 'identity-A',
      checkIds: [a.sourceId],
      sources: [a],
    });
    panel.aboutToAppear();
    const sessionA = fakeA.session();
    const toggleA = panel.toggleSingleSource(a.sourceId, true);
    assert.equal(fakeA.toggleCalls.length, 1);
    assert.equal(fakeA.toggleCalls[0].identity, 'identity-A');
    assert.equal(panel.toggling, true);

    // Same checkIds, new identity: production host lookup now returns another session.
    panel.identity = 'identity-B';
    hostRef.current = fakeB.host;
    panel.onSessionInputsChanged();
    assert.equal(fakeB.sessions.length, 1);
    const sessionB = fakeB.session();
    assert.equal(panel.boundSession, sessionB);
    assert.equal(panel.boundIdentity, 'identity-B');
    assert.equal(listenerCount(sessionA), 0);
    assert.equal(listenerCount(sessionB), 1);
    assert.equal(panel.view.visibleRowCount, 3);
    assert.equal(panel.toggling, false);

    const toggleB = panel.toggleSingleSource(a.sourceId, true);
    assert.equal(fakeB.toggleCalls.length, 1);
    assert.equal(fakeB.toggleCalls[0].identity, 'identity-B');
    assert.equal(panel.toggling, true);
    const errorsBeforeA = errors.length;
    const togglingBeforeA = togglingChanges.length;
    const toastsBeforeA = toastSink.toasts.length;

    fakeA.toggleCalls[0].resolve({
      updatedIds: [a.sourceId],
      updatedVersions: { [a.sourceId]: 'v2' },
      failedCount: 0,
      blocked: false,
    });
    await toggleA;
    assert.equal(panel.toggling, true);
    assert.equal(panel.isBusy(), true);
    assert.equal(errors.length, errorsBeforeA);
    assert.equal(togglingChanges.length, togglingBeforeA);
    assert.equal(toastSink.toasts.length, toastsBeforeA);
    assert.equal(fakeA.toggleCalls.length, 1);
    assert.equal(fakeB.toggleCalls.length, 1);

    fakeB.toggleCalls[0].resolve({
      updatedIds: [a.sourceId],
      updatedVersions: { [a.sourceId]: 'v3' },
      failedCount: 0,
      blocked: false,
    });
    await toggleB;
    assert.equal(panel.toggling, false);
    assert.equal(toastSink.toasts.length, toastsBeforeA + 1);

    // Same session identity change still detaches/rebinds one listener and fences a delayed result.
    panel.identity = 'identity-C';
    panel.onSessionInputsChanged();
    assert.equal(panel.boundSession, sessionB);
    assert.equal(panel.boundIdentity, 'identity-C');
    assert.equal(listenerCount(sessionB), 1);
    const toggleC = panel.toggleSingleSource(a.sourceId, true);
    assert.equal(fakeB.toggleCalls.length, 2);
    assert.equal(fakeB.toggleCalls[1].identity, 'identity-C');
    assert.equal(panel.toggling, true);
    // Identity prop changes before the watcher runs; the late result must be rejected by the identity guard.
    panel.identity = 'identity-D';
    const toastsBeforeC = toastSink.toasts.length;
    const errorsBeforeC = errors.length;
    fakeB.toggleCalls[1].resolve({ updatedIds: [a.sourceId], failedCount: 0, blocked: false });
    await toggleC;
    assert.equal(toastSink.toasts.length, toastsBeforeC);
    assert.equal(errors.length, errorsBeforeC);
    assert.equal(panel.toggling, true);
    panel.onSessionInputsChanged();
    assert.equal(panel.boundIdentity, 'identity-D');
    assert.equal(panel.toggling, false);
    assert.equal(listenerCount(sessionB), 1);
  } finally {
    toastSink.restore();
  }
});

test('WB06 panel target lifecycle handles empty lists, same-ID re-import, version drift, fenced in-flight checks and repeated toggles', async () => {
  const toastSink = installToastSink();
  try {
    const aV1 = makeSource('https://wb06-lifecycle.example/', 'LifecycleV1', true, 'v1');
    const aV2 = makeSource('https://wb06-lifecycle.example/', 'LifecycleV2', true, 'v2');
    const aV3 = makeSource('https://wb06-lifecycle.example/', 'LifecycleV3', true, 'v3');
    const fake = createFakeHost();
    const hostRef: HostRef = { current: fake.host };
    const { panel } = createPanel({ hostRef, checkIds: [aV1.sourceId], sources: [aV1] });
    panel.aboutToAppear();
    const session = fake.session();
    assert.equal(panel.view.visibleRowCount, 3);

    // v1 rule failure produces a stale recommendation that must not survive re-import.
    panel.startChecks();
    const d1 = await waitForPending(fake.pending, aV1.sourceId, 1);
    d1.resolve(ruleFailureOutcome(aV1.sourceId, 'v1'));
    await flushMicrotasks();
    assert.equal(panel.view.summary.failed, 1);
    assert.deepEqual(panel.view.summary.recommendedDisableIds, [aV1.sourceId]);

    // Target list becomes empty: full clear falls back to idle and the empty state.
    panel.sources = [];
    panel.onSourcesChanged();
    assert.equal(session.snapshot().items.length, 0);
    assert.equal(session.snapshot().lastRunDisposition, 'idle');
    assert.equal(panel.view.visibleRowCount, 0);
    assert.equal(panel.view.summary.total, 0);
    assert.equal(panel.view.emptyState.title, '没有可检测的书源');
    assert.equal(panel.view.footerState.primaryEnabled, false);

    // Same-ID re-import with a new version restores a fresh row with no old outcome.
    panel.sources = [aV2];
    panel.onSourcesChanged();
    assert.equal(session.snapshot().items.length, 1);
    assert.equal(session.snapshot().items[0].source.sourceVersion, 'v2');
    assert.equal(session.snapshot().items[0].outcome, undefined);
    assert.equal(session.snapshot().items[0].error, undefined);
    assert.equal(panel.view.visibleRowCount, 3);
    assert.equal(panel.view.summary.done, 0);
    assert.deepEqual(panel.view.summary.recommendedDisableIds, []);

    panel.startChecks();
    const d2 = await waitForPending(fake.pending, aV1.sourceId, 2);
    assert.equal(d2.source.sourceVersion, 'v2');
    d2.resolve(passOutcome(aV1.sourceId, 'v2'));
    await flushMicrotasks();
    assert.equal(panel.view.summary.passed, 1);

    // Version drift without deletion clears the prior outcome; the live update keeps run disposition.
    panel.sources = [aV3];
    panel.onSourcesChanged();
    assert.equal(session.snapshot().items[0].source.sourceVersion, 'v3');
    assert.equal(session.snapshot().items[0].outcome, undefined);
    assert.equal(session.snapshot().lastRunDisposition, 'completed');
    assert.equal(panel.view.summary.done, 0);
    assert.equal(panel.view.footerState.primaryLabel, '开始检测');

    // In-flight delete plus same-ID re-import fences the old v3 result.
    panel.startChecks();
    const d3 = await waitForPending(fake.pending, aV1.sourceId, 3);
    assert.equal(d3.source.sourceVersion, 'v3');
    panel.sources = [];
    panel.onSourcesChanged();
    panel.sources = [aV2];
    panel.onSourcesChanged();
    assert.equal(d3.context.isCurrent(), false);
    d3.resolve(passOutcome(aV1.sourceId, 'v3'));
    await flushMicrotasks();
    assert.equal(panel.view.runError, '');
    assert.equal(panel.view.summary.done, 0);
    assert.equal(panel.view.summary.passed, 0);
    assert.equal(session.snapshot().items[0].source.sourceVersion, 'v2');
    assert.equal(session.snapshot().items[0].outcome, undefined);
    assert.equal(session.snapshot().items[0].active, false);

    // Repeated toggles reuse the same session and settle independently.
    const t1 = panel.toggleSingleSource(aV1.sourceId, true);
    assert.equal(fake.toggleCalls.length, 1);
    assert.equal(panel.toggling, true);
    fake.toggleCalls[0].resolve({
      updatedIds: [aV1.sourceId],
      updatedVersions: { [aV1.sourceId]: 'v4' },
      failedCount: 0,
      blocked: false,
    });
    await t1;
    assert.equal(panel.toggling, false);
    const t2 = panel.toggleSingleSource(aV1.sourceId, false);
    assert.equal(fake.toggleCalls.length, 2);
    assert.equal(fake.toggleCalls[1].enabled, true);
    assert.equal(panel.toggling, true);
    fake.toggleCalls[1].resolve({
      updatedIds: [aV1.sourceId],
      updatedVersions: { [aV1.sourceId]: 'v5' },
      failedCount: 0,
      blocked: false,
    });
    await t2;
    assert.equal(panel.toggling, false);
    assert.equal(fake.sessions.length, 1);
    assert.equal(listenerCount(session), 1);
    assert.equal(toastSink.toasts.length, 2);
  } finally {
    toastSink.restore();
  }
});

test('WB06 panel keeps failed runError and explicit user_stop across live source updates', async () => {
  const toastSink = installToastSink();
  try {
    const a = makeSource('https://wb06-panel-fail-a.example/', 'PanelFailA', true, 'v1');
    const b = makeSource('https://wb06-panel-fail-b.example/', 'PanelFailB', true, 'v1');
    const bV2 = makeSource(b.sourceId, 'PanelFailBV2', true, 'v2');
    const fake = createFakeHost({ failOnRunCompleted: 'source.list failed after check' });
    const hostRef: HostRef = { current: fake.host };
    const { panel } = createPanel({
      hostRef,
      checkIds: [a.sourceId, b.sourceId],
      sources: [a, b],
    });
    panel.aboutToAppear();
    const session = fake.session();
    panel.startChecks();
    const dA = await waitForPending(fake.pending, a.sourceId, 1);
    const dB = await waitForPending(fake.pending, b.sourceId, 1);
    dA.resolve(passOutcome(a.sourceId, 'v1'));
    dB.resolve(passOutcome(b.sourceId, 'v1'));
    await flushMicrotasks();
    assert.equal(panel.view.runError, 'source.list failed after check');
    assert.equal(session.snapshot().lastRunDisposition, 'failed');
    assert.equal(panel.effectiveError(), 'source.list failed after check');

    // Live update drifts B while A keeps its outcome: the run error must remain visible.
    panel.sources = [a, bV2];
    panel.onSourcesChanged();
    assert.equal(panel.view.runError, 'source.list failed after check');
    assert.equal(session.snapshot().runError, 'source.list failed after check');
    assert.equal(session.snapshot().lastRunDisposition, 'failed');
    assert.equal(panel.effectiveError(), 'source.list failed after check');

    // Explicit stop keeps user_stop across a live delete of another target.
    panel.sources = [a, b];
    panel.onSourcesChanged();
    panel.startChecks();
    const dA2 = await waitForPending(fake.pending, a.sourceId, 2);
    const dB2 = await waitForPending(fake.pending, b.sourceId, 2);
    panel.stopChecks();
    assert.equal(session.snapshot().lastStopReason, 'user_stop');
    assert.equal(session.snapshot().lastRunDisposition, 'stopped');
    panel.sources = [a];
    panel.onSourcesChanged();
    assert.equal(session.snapshot().items.length, 1);
    assert.equal(session.snapshot().lastStopReason, 'user_stop');
    assert.equal(session.snapshot().lastRunDisposition, 'stopped');
    assert.equal(panel.view.running, false);
    assert.equal(panel.view.footerState.primaryLabel, '开始检测');
    dA2.resolve(passOutcome(a.sourceId, 'v1'));
    dB2.resolve(passOutcome(b.sourceId, 'v1'));
    await flushMicrotasks();
  } finally {
    toastSink.restore();
  }
});
