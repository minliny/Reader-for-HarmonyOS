import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SDK_KEYS } from '../../scripts/lib/development-environment.mjs';
import { createHarmonyEtsParser } from '../../scripts/lib/harmony-ets-source.mjs';
import { resolveHarmonyTool } from '../../scripts/lib/harmony-toolchain.mjs';
import { isHermeticHarmonyT0Ci } from '../../scripts/lib/workspace-repositories.mjs';
import {
  assertNoWiderSessionTypes,
  findWiderSessionCapabilities,
} from '../../scripts/lib/reader-session-context-gate.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const SESSION_SOURCE = [
  'export interface ReadingSessionRoute {',
  '  readonly bookId: () => string;',
  '  readonly onSwitchSource: (focusId?: string) => void;',
  '}',
  'export interface ReadingSessionSharedActors {',
  '  readonly pageGeometry: { readonly width: number };',
  '}',
  'export interface ReadingSessionResources {',
  '  readonly route: ReadingSessionRoute;',
  '  readonly shared: ReadingSessionSharedActors;',
  '}',
  'export interface ReadingSessionOtherRoute {',
  '  readonly onSwitchSource: (focusId?: string) => void;',
  '}',
  '',
].join('\n');

function parserOrSkip(t) {
  const etsLoader = resolveHarmonyTool('etsLoader', { cwd: REPO_ROOT, required: false });
  if (etsLoader === undefined && isHermeticHarmonyT0Ci({
    repoRoot: REPO_ROOT,
    explicitKeys: [...SDK_KEYS, 'READER_ETS_LOADER_ROOT', 'READER_DEVECO_HOME', 'DEVECO_HOME'],
  })) {
    t.skip('NOT_RUN: Harmony SDK etsLoader unavailable in hermetic CI T0');
    return undefined;
  }
  return createHarmonyEtsParser({ cwd: REPO_ROOT });
}

function withFixture(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-session-context-gate-'));
  try {
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function gateFor(ts, dir, files, consumerName, options = {}) {
  const program = ts.createProgram(Object.keys(files).map(name => join(dir, name)), {
    noEmit: true,
    types: [],
    noResolve: true,
    ...options.compilerOptions,
  });
  const checker = program.getTypeChecker();
  const sessionSource = program.getSourceFile(join(dir, options.sessionFile ?? 'session.ts'));
  const sessionInterface = name => {
    const matches = sessionSource.statements.filter(node =>
      ts.isInterfaceDeclaration(node) && node.name.text === name);
    assert.equal(matches.length, 1, name);
    return matches[0];
  };
  const typeOf = name => checker.getTypeAtLocation(sessionInterface(name));
  const consumerSource = program.getSourceFile(join(dir, consumerName));
  let view;
  if (options.viewName !== undefined) {
    const matches = consumerSource.statements.filter(node =>
      ts.isInterfaceDeclaration(node) && node.name.text === options.viewName);
    assert.equal(matches.length, 1, options.viewName);
    view = checker.getTypeAtLocation(matches[0]);
  }
  const names = options.sessionNames ?? {
    resources: 'ReadingSessionResources',
    route: 'ReadingSessionRoute',
    shared: 'ReadingSessionSharedActors',
  };
  const callbacks = options.callbacks ?? ['bookId'];
  const actors = options.actors ?? ['pageGeometry'];
  const args = [
    ts, checker, typeOf(names.resources), typeOf(names.route),
    typeOf(names.shared), consumerSource, callbacks, actors, 'Consumer', view,
  ];
  return {
    results: () => findWiderSessionCapabilities(...args),
    check: () => assertNoWiderSessionTypes(...args),
  };
}

test('context gate accepts legitimate external narrow views and equivalent refactors in both directions', t => {
  const parser = parserOrSkip(t);
  if (parser === undefined) return;
  const { ts } = parser;

  withFixture({
    'session.ts': SESSION_SOURCE,
    'view.ts': [
      'export interface ReaderSceneSwitchAction {',
      '  readonly onSwitchSource: (focusId?: string) => void;',
      '}',
      'export interface ReaderSceneSwitchMethod {',
      '  onSwitchSource(focusId?: string): void;',
      '}',
      'export interface ReaderBookKeyView {',
      '  readonly bookId: () => string;',
      '}',
      '',
    ].join('\n'),
    'consumer.ts': [
      "import type { ReaderSceneSwitchAction as NarrowSwitchAction } from './view';",
      'export interface ReaderMountedReadingSceneView extends NarrowSwitchAction {',
      '  readonly resources: { readonly route: { readonly bookId: () => string }; readonly shared: { readonly pageGeometry: { readonly width: number } } };',
      '}',
      'export function requestSceneSwitch(action: NarrowSwitchAction, focusId: string): void {',
      '  action.onSwitchSource(focusId);',
      '}',
      'export function readSurface(resources: { readonly route: { readonly bookId: () => string }; readonly shared: { readonly pageGeometry: { readonly width: number } } }): string {',
      '  return resources.route.bookId();',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'view.ts': readFileSync(join(dir, 'view.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    assert.deepEqual(gateFor(ts, dir, files, 'consumer.ts', {
      viewName: 'ReaderMountedReadingSceneView',
    }).results(), []);
    // Without an explicit mounted scene view, external interfaces sharing session capability
    // names must not bypass the gate.
    const unmounted = gateFor(ts, dir, files, 'consumer.ts').results();
    assert.ok(unmounted.some(result => result.leaks.includes('route.onSwitchSource')), JSON.stringify(unmounted));
    assert.ok(unmounted.every(result => !result.leaks.includes('route.bookId')), JSON.stringify(unmounted));
  });

  // Method-signature narrow view extended by the explicit scene view is also accepted.
  withFixture({
    'session.ts': SESSION_SOURCE,
    'view.ts': [
      'export interface ReaderSceneSwitchMethod {',
      '  onSwitchSource(focusId?: string): void;',
      '}',
      'export interface ReaderBookKeyView {',
      '  readonly bookId: () => string;',
      '}',
      '',
    ].join('\n'),
    'consumer.ts': [
      "import type { ReaderSceneSwitchMethod, ReaderBookKeyView } from './view';",
      'export interface ReaderMountedReadingSceneView extends ReaderSceneSwitchMethod, ReaderBookKeyView {',
      '  readonly resources: { readonly route: { readonly bookId: () => string }; readonly shared: { readonly pageGeometry: { readonly width: number } } };',
      '}',
      'export function requestSceneSwitchMethod(action: ReaderSceneSwitchMethod, focusId: string): void {',
      '  action.onSwitchSource(focusId);',
      '}',
      'export function readBook(view: ReaderBookKeyView): string {',
      '  return view.bookId();',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'view.ts': readFileSync(join(dir, 'view.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    assert.deepEqual(gateFor(ts, dir, files, 'consumer.ts', {
      viewName: 'ReaderMountedReadingSceneView',
    }).results(), []);
  });

  // A local narrow callback declared on the explicit scene view remains legal.
  withFixture({
    'session.ts': SESSION_SOURCE,
    'consumer.ts': [
      'interface ReaderSceneSwitchAction {',
      '  readonly onSwitchSource: (focusId?: string) => void;',
      '}',
      'function requestSceneSwitch(action: ReaderSceneSwitchAction, focusId: string): void {',
      '  action.onSwitchSource(focusId);',
      '}',
      'export interface ReaderMountedReadingSceneView extends ReaderSceneSwitchAction {',
      '  readonly resources: { readonly route: { readonly bookId: () => string }; readonly shared: { readonly pageGeometry: { readonly width: number } } };',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    assert.deepEqual(gateFor(ts, dir, files, 'consumer.ts', {
      viewName: 'ReaderMountedReadingSceneView',
    }).results(), []);
  });
});

test('context gate blocks full session providers, holders, unions and local route-like types', t => {
  const parser = parserOrSkip(t);
  if (parser === undefined) return;
  const { ts } = parser;

  withFixture({
    'session.ts': SESSION_SOURCE,
    'view.ts': [
      'export interface ReaderSceneSwitchAction {',
      '  readonly onSwitchSource: (focusId?: string) => void;',
      '}',
      '',
    ].join('\n'),
    'aliases.ts': [
      "import type { ReadingSessionResources, ReadingSessionRoute } from './session';",
      'export type ReaderRouteProvider = () => ReadingSessionRoute;',
      'export type ReaderRouteList = ReadingSessionRoute[];',
      'export type ReaderSessionProvider = () => ReadingSessionResources;',
      'export interface ReaderRouteBox<T> { readonly value: T; }',
      'export interface ReaderSessionHolder { readonly session: ReadingSessionResources; }',
      '',
    ].join('\n'),
    'consumer.ts': [
      "import type { ReaderSceneSwitchAction } from './view';",
      "import type { ReadingSessionRoute, ReadingSessionOtherRoute } from './session';",
      "import type { ReaderRouteProvider, ReaderRouteList, ReaderRouteBox, ReaderSessionProvider, ReaderSessionHolder } from './aliases';",
      'interface ExtraResources { readonly route: ReaderSceneSwitchAction; }',
      'interface ReaderOtherRoute { readonly onSwitchSource: (focusId?: string) => void; }',
      'export function localProvider(): () => ReadingSessionRoute {',
      '  return (): ReadingSessionRoute => ({ bookId: () => "b", onSwitchSource: () => {} });',
      '}',
      'export function useProvider(provider: ReaderRouteProvider): void { provider(); }',
      'export function useList(routes: ReaderRouteList): void { void routes; }',
      'export function useBox(box: ReaderRouteBox<ReadingSessionRoute>): void { void box; }',
      'export function useSessionProvider(provider: ReaderSessionProvider): void { provider(); }',
      'export function useSessionHolder(holder: ReaderSessionHolder): void { void holder.session; }',
      'export function useHolder(resources: ExtraResources): void { resources.route.onSwitchSource("x"); }',
      'export function useOther(route: ReaderOtherRoute): void { route.onSwitchSource(); }',
      'export function useContractRoute(route: ReadingSessionOtherRoute): void { route.onSwitchSource(); }',
      'export function useUnion(route: ReadingSessionRoute | { readonly bookId: () => string }): void {',
      '  if ("onSwitchSource" in route) route.onSwitchSource();',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'view.ts': readFileSync(join(dir, 'view.ts'), 'utf8'),
      'aliases.ts': readFileSync(join(dir, 'aliases.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    const results = gateFor(ts, dir, files, 'consumer.ts').results();
    assert.ok(results.some(result => result.kind === 'type' &&
      result.leaks.includes('route.onSwitchSource')), JSON.stringify(results));
    const gate = gateFor(ts, dir, files, 'consumer.ts');
    assert.throws(() => gate.check(), /exposes wider session capability \(route\.onSwitchSource\)/);

    const byText = text => results.filter(result => result.text === text);
    assert.ok(byText('ReaderRouteProvider').length > 0, 'cross-file provider alias must be blocked');
    assert.ok(byText('ReaderRouteList').length > 0, 'cross-file route list alias must be blocked');
    assert.ok(byText('ReaderSessionProvider').length > 0, 'cross-file full session provider must be blocked');
    assert.ok(byText('ReaderSessionHolder').length > 0, 'cross-file holder wrapping the full session must be blocked');
    assert.ok(results.some(result => result.text.startsWith('ReaderRouteBox')),
      'generic holder must be blocked');
    assert.ok(byText('ExtraResources').length > 0, 'holder reached via session must be blocked');
    assert.ok(byText('ReaderOtherRoute').length > 0, 'local route-like type must not be treated as an external view');
    assert.ok(byText('ReadingSessionOtherRoute').length > 0, 'session contract route types must not be treated as external views');
  });
});

test('context gate distinguishes runtime provider references from type-only references', t => {
  const parser = parserOrSkip(t);
  if (parser === undefined) return;
  const { ts } = parser;

  withFixture({
    'session.ts': SESSION_SOURCE,
    'aliases.ts': [
      "import type { ReadingSessionRoute } from './session';",
      'export function routeProvider(): () => ReadingSessionRoute {',
      '  return (): ReadingSessionRoute => ({ bookId: () => "b", onSwitchSource: () => {} });',
      '}',
      'export function narrowProvider(): () => { readonly bookId: () => string } {',
      '  return () => ({ bookId: () => "b" });',
      '}',
      '',
    ].join('\n'),
    'consumer.ts': [
      "import { routeProvider, narrowProvider } from './aliases';",
      'export function useProvider(): void {',
      '  routeProvider()().onSwitchSource("x");',
      '}',
      'export function useNarrow(): string {',
      '  return narrowProvider()().bookId();',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'aliases.ts': readFileSync(join(dir, 'aliases.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    const results = gateFor(ts, dir, files, 'consumer.ts').results();
    assert.ok(results.some(result => result.kind === 'runtime' &&
      result.leaks.includes('route.onSwitchSource')), JSON.stringify(results));
    assert.ok(results.every(result => result.kind === 'runtime'), JSON.stringify(results));
  });

  // A type-only alias is reported as a type reference, never as a runtime value.
  withFixture({
    'session.ts': SESSION_SOURCE,
    'aliases.ts': [
      "import type { ReadingSessionRoute } from './session';",
      'export type ReaderRouteProvider = () => ReadingSessionRoute;',
      '',
    ].join('\n'),
    'consumer.ts': [
      "import type { ReaderRouteProvider } from './aliases';",
      'export type LocalProvider = ReaderRouteProvider;',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'aliases.ts': readFileSync(join(dir, 'aliases.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    const results = gateFor(ts, dir, files, 'consumer.ts').results();
    assert.ok(results.some(result => result.kind === 'type' &&
      result.leaks.includes('route.onSwitchSource')), JSON.stringify(results));
    assert.ok(results.every(result => result.kind === 'type'), JSON.stringify(results));
  });

  // The same syntax over a narrow provider is legal and must not be reported.
  withFixture({
    'session.ts': SESSION_SOURCE,
    'consumer.ts': [
      'export function useNarrow(provider: () => { readonly bookId: () => string }): string {',
      '  return provider().bookId();',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    assert.deepEqual(gateFor(ts, dir, files, 'consumer.ts').results(), []);
  });
});

test('context gate rejects explicit any types while keeping unknown and never compliant', t => {
  const parser = parserOrSkip(t);
  if (parser === undefined) return;
  const { ts } = parser;

  withFixture({
    'session.ts': SESSION_SOURCE,
    'consumer.ts': [
      'export function readLoose(resources: any): void {',
      '  void resources;',
      '}',
      'export function castLoose(value: unknown): void {',
      '  const loose = value as any;',
      '  void loose;',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    const results = gateFor(ts, dir, files, 'consumer.ts').results();
    assert.ok(results.some(result => result.kind === 'type' && result.leaks.includes('any')),
      JSON.stringify(results));
    assert.ok(results.some(result => result.kind === 'runtime' && result.leaks.includes('any')),
      JSON.stringify(results));
    assert.throws(() => gateFor(ts, dir, files, 'consumer.ts').check(),
      /exposes wider session capability \(any\)/);
  });

  withFixture({
    'session.ts': SESSION_SOURCE,
    'consumer.ts': [
      'export function acceptUnknown(value: unknown): void {',
      '  void value;',
      '}',
      'export function neverReturns(): never {',
      '  throw new Error("never");',
      '}',
      'export function acceptUnion(value: unknown | never): void {',
      '  void value;',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    assert.deepEqual(gateFor(ts, dir, files, 'consumer.ts').results(), []);
  });
});

test('context gate ignores checker-inferred any from unresolved imports and catch clauses', t => {
  const parser = parserOrSkip(t);
  if (parser === undefined) return;
  const { ts } = parser;

  withFixture({
    'session.ts': SESSION_SOURCE,
    'consumer.ts': [
      "import { ExternalNav } from './missing';",
      'export function navigate(): void {',
      '  let entry: ExternalNav | undefined;',
      '  void entry;',
      '}',
      'export function guard(): void {',
      '  try {',
      '    throw new Error("boom");',
      '  } catch (error) {',
      '    void error;',
      '  }',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'session.ts': readFileSync(join(dir, 'session.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    const results = gateFor(ts, dir, files, 'consumer.ts', {
      compilerOptions: { noLib: true, noResolve: true, strict: false },
    }).results();
    assert.deepEqual(results, []);
  });
});

test('context gate follows session symbols when contract types are renamed', t => {
  const parser = parserOrSkip(t);
  if (parser === undefined) return;
  const { ts } = parser;
  const contract = [
    'export interface RenamedRoute {',
    '  readonly bookId: () => string;',
    '  readonly onSwitchSource: (focusId?: string) => void;',
    '}',
    'export interface RenamedActors {',
    '  readonly pageGeometry: { readonly width: number };',
    '}',
    'export interface RenamedResources {',
    '  readonly route: RenamedRoute;',
    '  readonly shared: RenamedActors;',
    '}',
    '',
  ].join('\n');
  const sessionOptions = {
    sessionFile: 'contract.ts',
    sessionNames: { resources: 'RenamedResources', route: 'RenamedRoute', shared: 'RenamedActors' },
  };

  withFixture({
    'contract.ts': contract,
    'view.ts': [
      'export interface NarrowSceneAction {',
      '  readonly onSwitchSource: (focusId?: string) => void;',
      '}',
      '',
    ].join('\n'),
    'consumer.ts': [
      "import type { NarrowSceneAction as RenamedAction } from './view';",
      'export interface MountedView extends RenamedAction {',
      '  readonly resources: { readonly route: { readonly bookId: () => string }; readonly shared: { readonly pageGeometry: { readonly width: number } } };',
      '}',
      'export function requestSwitch(action: RenamedAction, focusId: string): void {',
      '  action.onSwitchSource(focusId);',
      '}',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'contract.ts': readFileSync(join(dir, 'contract.ts'), 'utf8'),
      'view.ts': readFileSync(join(dir, 'view.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    assert.deepEqual(gateFor(ts, dir, files, 'consumer.ts', {
      ...sessionOptions,
      viewName: 'MountedView',
    }).results(), []);
  });

  withFixture({
    'contract.ts': contract,
    'consumer.ts': [
      "import type { RenamedRoute } from './contract';",
      'export type RenamedProvider = () => RenamedRoute;',
      '',
    ].join('\n'),
  }, dir => {
    const files = {
      'contract.ts': readFileSync(join(dir, 'contract.ts'), 'utf8'),
      'consumer.ts': readFileSync(join(dir, 'consumer.ts'), 'utf8'),
    };
    const results = gateFor(ts, dir, files, 'consumer.ts', sessionOptions).results();
    assert.ok(results.some(result => result.kind === 'type' &&
      result.leaks.includes('route.onSwitchSource')), JSON.stringify(results));
  });
});
