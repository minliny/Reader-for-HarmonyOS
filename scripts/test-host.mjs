import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { journeys } from './lib/vm-journey-cases.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const testRoot = new URL('../tests/', import.meta.url);
const testsByDomain = new Map(readdirSync(testRoot, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== 'helpers')
  .map(entry => [entry.name, readdirSync(new URL(`${entry.name}/`, testRoot))
    .filter(name => name.endsWith('.test.ts')).sort().map(name => `tests/${entry.name}/${name}`)])
  .filter(([, files]) => files.length > 0).sort(([left], [right]) => left.localeCompare(right)));

// L0 static / source-scanning / structural guardrail host test files.
// Behavioral L1 host tests exclude these when running with `--behavioral`.
export const STATIC_HOST_TESTS = new Set([
  'tests/contracts/arkts-builder-binding.test.ts',
  'tests/contracts/core-wire.test.ts',
  'tests/contracts/reader-form-field-text-sync.test.ts',
  'tests/contracts/strict-harmony-hooks-guardrail.test.ts',
  'tests/delivery/architecture-ratchet.test.ts',
  'tests/delivery/vm-journey-ui-ids.test.ts',
  'tests/detail-reading/directory-toolbar-geometry.test.ts',
  'tests/detail-reading/reader-auto-page-highlight.test.ts',
  'tests/detail-reading/reader-control-native-motion.test.ts',
  'tests/detail-reading/reader-control-panel-contract.test.ts',
  'tests/detail-reading/reader-top-bar-subtitle.test.ts',
  'tests/navigation-geometry/design-size-contract.test.ts',
  'tests/navigation-geometry/layout-native-invariants.test.ts',
  'tests/navigation-geometry/option-group-contract.test.ts',
  'tests/navigation-geometry/overlay-chrome-lease.test.ts',
  'tests/navigation-geometry/page-chrome-adoption.test.ts',
  'tests/navigation-geometry/route-chrome-policy.test.ts',
  'tests/navigation-geometry/scroll-row-press.test.ts',
  'tests/navigation-geometry/source-journey-motion.test.ts',
  'tests/navigation-geometry/ui-structural-guardrails.test.ts',
  'tests/search/search-behavior.test.ts',
  'tests/settings-sync-rss/harmony-capability-policy.test.ts',
  'tests/settings-sync-rss/local-recovery-policy.test.ts',
  'tests/source-management/chapter-pay-confirmation.test.ts',
  'tests/source-management/cookie-sso-policy.test.ts',
  'tests/source-management/host-capabilities.test.ts',
  'tests/source-management/source-login-session.test.ts',
  'tests/source-switch/core-receipt.test.ts',
  'tests/source-switch/filter-geometry.test.ts',
]);

export function isStaticHostTest(file) {
  return STATIC_HOST_TESTS.has(file);
}

// These features share production seams. Paths outside known features need
// the full selection unless they are documentation or scoped Host tests.
const featureDomains = new Map([
  ['bookshelf', {
    hostDomains: ['bookshelf', 'contracts', 'search', 'detail-reading', 'downloads'],
    vmJourneys: ['J1', 'J2', 'J3', 'J14'],
  }],
  ['discover', { hostDomains: ['search', 'bookshelf'], vmJourneys: ['J7', 'J8'] }],
  ['downloads', { hostDomains: ['downloads', 'manga', 'navigation-geometry'], vmJourneys: ['J5'] }],
  ['manga', {
    hostDomains: ['manga', 'detail-reading', 'source-switch', 'downloads', 'navigation-geometry'],
    vmJourneys: ['J6'],
  }],
  ['reading', {
    hostDomains: ['detail-reading', 'bookshelf', 'manga', 'downloads', 'source-switch', 'settings-sync-rss', 'navigation-geometry'],
    vmJourneys: ['J2', 'J4', 'J6', 'J8', 'J9', 'J10', 'J11', 'J12', 'J14'],
  }],
  ['search', {
    hostDomains: ['search', 'bookshelf', 'contracts', 'detail-reading', 'source-switch', 'navigation-geometry'],
    vmJourneys: ['J2', 'J3', 'J6', 'J8'],
  }],
  ['settings', { hostDomains: ['settings-sync-rss', 'navigation-geometry'], vmJourneys: ['J7', 'J8', 'J11', 'J12', 'J14'] }],
  ['source', {
    hostDomains: ['bookshelf', 'contracts', 'search', 'source-management', 'source-switch'],
    vmJourneys: ['J2', 'J6', 'J7', 'J12', 'J13'],
  }],
  ['sync', { hostDomains: ['settings-sync-rss'], vmJourneys: ['J7', 'J8', 'J14'] }],
]);

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

export function committedHostChanges(baseRef, headRef = 'HEAD') {
  const base = git(['rev-parse', '--verify', '--end-of-options', `${baseRef}^{tree}`]).trim();
  const head = git(['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  if (headRef !== 'HEAD' && git(['rev-parse', '--verify', '--end-of-options', `${headRef}^{commit}`]).trim() !== head) {
    throw new Error('--head must match the checked-out commit');
  }
  const paths = git(['diff', '--name-only', '--no-renames', '-z', base, head, '--']).split('\0').filter(Boolean);
  return { base, head, paths };
}

function workingHostChanges(baseRef) {
  const base = git(['rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`]).trim();
  const fork = git(['merge-base', base, 'HEAD']).trim();
  const tracked = git(['diff', '--no-renames', '--name-only', '-z', fork, '--']);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']);
  return [...tracked.split('\0'), ...untracked.split('\0')].filter(Boolean);
}

export function isHostDocument(path) {
  return path.endsWith('.md') || path.startsWith('docs/') || path.startsWith('.reader-artifacts/');
}

function featureImpact(path) {
  const feature = /^entry\/src\/main\/ets\/features\/([^/]+)\//.exec(path)?.[1];
  return featureDomains.get(feature);
}

export function affectedHostDomains(paths) {
  const selected = new Set();
  for (const path of paths) {
    if (isHostDocument(path)) continue;
    if (path.startsWith('tests/helpers/')) return [...testsByDomain.keys()];
    const ownDomain = /^tests\/([^/]+)\//.exec(path)?.[1];
    if (ownDomain && testsByDomain.has(ownDomain)) {
      selected.add(ownDomain);
      continue;
    }
    const affected = featureImpact(path)?.hostDomains;
    if (affected === undefined) return [...testsByDomain.keys()];
    for (const domain of affected) selected.add(domain);
  }
  return [...selected].sort();
}

export function suggestedVmJourneys(paths) {
  const selected = new Set();
  for (const path of paths) {
    if (isHostDocument(path) || path.startsWith('tests/')) continue;
    const affected = featureImpact(path)?.vmJourneys;
    if (affected === undefined) return Object.keys(journeys);
    for (const journey of affected) selected.add(journey);
  }
  return Object.keys(journeys).filter(journey => selected.has(journey));
}

const usage = 'Usage: node scripts/test-host.mjs (--all | --static | --behavioral | --domain <name> | --changed-from <baseRef> [--committed]) [--static | --behavioral]';

function parseHostTestArgs(args) {
  let layerMode = 'all';
  let selector;
  let value;
  let committed = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help') {
      if (args.length !== 1) throw new Error(usage);
      return { help: true };
    }
    if (arg === '--static' || arg === '--behavioral') {
      const nextLayer = arg.slice(2);
      if (layerMode !== 'all' && layerMode !== nextLayer) {
        throw new Error(`Cannot combine --static and --behavioral\n${usage}`);
      }
      layerMode = nextLayer;
      continue;
    }
    if (arg === '--all') {
      if (selector) throw new Error(usage);
      selector = 'all';
      continue;
    }
    if (arg === '--domain') {
      if (selector || i + 1 >= args.length) throw new Error(usage);
      selector = 'domain';
      value = args[++i];
      continue;
    }
    if (arg === '--changed-from') {
      if (selector || i + 1 >= args.length) throw new Error(usage);
      selector = 'changed-from';
      value = args[++i];
      continue;
    }
    if (arg === '--committed') {
      committed = true;
      continue;
    }
    throw new Error(`${usage}\nDomains: ${[...testsByDomain.keys()].join(', ')}`);
  }

  if (committed && selector !== 'changed-from') throw new Error(usage);
  if (!selector) {
    if (layerMode === 'all') throw new Error(`${usage}\nDomains: ${[...testsByDomain.keys()].join(', ')}`);
    selector = 'all';
  }
  return { help: false, layerMode, selector, value, committed };
}

function main(args) {
  const parsed = parseHostTestArgs(args);
  if (parsed.help) {
    console.log(`${usage}\nDomains: ${[...testsByDomain.keys()].join(', ')}`);
    return;
  }
  if (testsByDomain.size === 0) throw new Error('No Host tests found');
  let domains;
  if (parsed.selector === 'all') domains = [...testsByDomain.keys()];
  else if (parsed.selector === 'domain' && parsed.value && testsByDomain.has(parsed.value)) domains = [parsed.value];
  else if (parsed.selector === 'changed-from' && parsed.value) {
    const paths = parsed.committed ? committedHostChanges(parsed.value).paths : workingHostChanges(parsed.value);
    domains = affectedHostDomains(paths);
  }
  else throw new Error(`${usage}\nDomains: ${[...testsByDomain.keys()].join(', ')}`);

  const candidateFiles = domains.flatMap(domain => testsByDomain.get(domain) ?? []);
  const files = parsed.layerMode === 'static'
    ? candidateFiles.filter(file => isStaticHostTest(file))
    : parsed.layerMode === 'behavioral'
      ? candidateFiles.filter(file => !isStaticHostTest(file))
      : candidateFiles;
  const staticCount = files.filter(file => isStaticHostTest(file)).length;
  const behavioralCount = files.length - staticCount;

  if (files.length === 0) {
    console.log(`Host tests NOT_RUN (mode: ${parsed.layerMode}, no matching test files)`);
  } else {
    console.log(`Host domains: ${domains.join(', ')}`);
    console.log(`Host test layer: ${parsed.layerMode} (static: ${staticCount} files, behavioral: ${behavioralCount} files)`);
    const compileCacheDir = process.env.NODE_COMPILE_CACHE || join(tmpdir(), 'reader-harmony-node-compile-cache');
    const result = spawnSync(process.execPath, ['--import', './scripts/lib/register-reader-ts-module-loader.mjs',
      '--test', ...files], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, NODE_COMPILE_CACHE: compileCacheDir },
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
