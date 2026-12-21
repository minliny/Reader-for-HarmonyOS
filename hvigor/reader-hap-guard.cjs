const { readFileSync, lstatSync, realpathSync } = require('node:fs');
const { resolve } = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { assertPrivateFilePermissions } = require('../scripts/lib/private-file.cjs');

function isPackageTask(name) {
  return /(?:^|[:@])(?:assemble|package|sign)(?:hap|app|hsp|har)$/i.test(name);
}

function isBuildResourceTask(name) {
  return isPackageTask(name) || /(?:^|[:@])(?:compileArkTS|compileTS|compileJS|compileNative|ConfigureCmake|BuildNativeWithCmake|BuildNativeWithNinja|ProcessLibs|DoNativeStrip|CacheNativeLibs|cleanNative|clean)$/i.test(name);
}

function isSingleArkTsCompile(tasks) {
  return tasks.length === 1 && /^(?::?entry:)?default@CompileArkTS$/i.test(tasks[0]);
}

function assertArkTsOnlyTaskAllowed(entryTasks, task) {
  if (!isSingleArkTsCompile(entryTasks)) return;
  const compileSource = /(?:^|[:@])(?:compileArkTS|compileTS|compileJS)$/i.test(task);
  if (isBuildResourceTask(task) && !compileSource) {
    throw new Error(`Standalone CompileArkTS cannot run Native, clean, packaging or signing task: ${task}`);
  }
}

// An accidental IDE Run must fail before deployment can uninstall the app.
// This is an invocation guard, not an authentication/security boundary.
function assertCanonicalHapInvocation(tasks, cwd = process.cwd(), env = process.env) {
  if (!tasks.some(isPackageTask)) return undefined;
  const stop = () => { throw new Error('Reader HAP packaging requires: node scripts/hap-pipeline.mjs build --class iteration. DevEco Run must not install shared or unsigned outputs.'); };
  try {
    if (!env.READER_HAP_PIPELINE_ROOT || realpathSync(cwd) !== realpathSync(env.READER_HAP_PIPELINE_ROOT)) stop();
    const markerPath = resolve(cwd, '.reader-pipeline-session.json');
    const stat = lstatSync(markerPath);
    if (!stat.isFile() || stat.isSymbolicLink()) stop();
    assertPrivateFilePermissions(markerPath);
    const marker = JSON.parse(readFileSync(markerPath, 'utf8'));
    const digest = createHash('sha256').update(readFileSync(resolve(cwd, 'build-profile.json5'))).digest('hex');
    if (!marker.token || marker.token !== env.READER_HAP_PIPELINE_TOKEN || marker.profileSha256 !== digest) stop();
    const identityDigest = createHash('sha256').update(readFileSync(resolve(cwd, '.reader-app-build.json'))).digest('hex');
    if (marker.appIdentitySha256 !== identityDigest) stop();
    return marker;
  } catch (_) { stop(); }
}

async function configureIdeSigning(context, cwd = process.cwd(), env = process.env) {
  if (env.READER_HAP_PIPELINE_ROOT || env.READER_HAP_PIPELINE_TOKEN) {
    assertCanonicalHapInvocation(['assembleHap'], cwd, env);
    return undefined;
  }
  const pipeline = await import(pathToFileURL(resolve(cwd, 'scripts/hap-pipeline.mjs')).href);
  const session = pipeline.prepareIdeSigningProfile(context.getBuildProfileOpt());
  context.setBuildProfileOpt(session.profile);
  return { pipeline, session };
}

function assertReaderHapInvocation(tasks, ide, cwd = process.cwd(), env = process.env) {
  if (!tasks.some(isPackageTask)) return;
  if (env.READER_HAP_PIPELINE_ROOT || env.READER_HAP_PIPELINE_TOKEN || !ide) {
    return assertCanonicalHapInvocation(tasks, cwd, env);
  }
  ide.pipeline.assertIdeSigningUnchanged(ide.session, buildLease?.env);
}

function verifyIdeOutput(ide, cwd = process.cwd()) {
  if (!ide) return;
  const artifact = ide.pipeline.verifyIdeSignedHap(
    resolve(cwd, 'entry/build/default/outputs/default/entry-default-signed.hap'), ide.session, buildLease?.env);
  console.log(`Reader DevEco signed HAP verified: ${artifact.sha256}`);
}

module.exports = { assertCanonicalHapInvocation, isPackageTask, isBuildResourceTask, configureIdeSigning,
  assertReaderHapInvocation, verifyIdeOutput, isSingleArkTsCompile, assertArkTsOnlyTaskAllowed };

let buildLease, buildLeaseReady, buildEnvironmentBefore, buildGeneration = 0;
async function beginIdeBuild(ide) {
  if (!ide) return;
  if (buildLease) return buildLease.env;
  if (!buildLeaseReady) {
    const admittedGeneration = buildGeneration;
    buildLeaseReady = import(pathToFileURL(resolve(__dirname, '../scripts/lib/workspace-repositories.mjs')).href)
      .then(({ coreModuleUrl }) => import(coreModuleUrl('scripts/lib/build-resource-lock.mjs')))
      .then(({ acquireBuildLease }) => {
    if (admittedGeneration !== buildGeneration) throw new Error('Reader IDE build ended before resource admission');
    buildLease = acquireBuildLease();
    buildEnvironmentBefore = new Map();
    for (const [key, value] of Object.entries(buildLease.env)) {
      if (process.env[key] === value) continue;
      buildEnvironmentBefore.set(key, { before: process.env[key], applied: value });
      process.env[key] = value;
    }
    });
  }
  const pending = buildLeaseReady;
  try { await pending; }
  catch (error) { if (buildLeaseReady === pending) buildLeaseReady = undefined; throw error; }
  return buildLease.env;
}
function finishIdeBuild() {
  const lease = buildLease, previous = buildEnvironmentBefore;
  buildGeneration++;
  buildLease = undefined; buildLeaseReady = undefined; buildEnvironmentBefore = undefined;
  try { lease?.release(); }
  finally {
    for (const [key, { before, applied }] of previous ?? []) {
      if (process.env[key] !== applied) continue;
      if (before === undefined) delete process.env[key];
      else process.env[key] = before;
    }
  }
}
module.exports.beginIdeBuild = beginIdeBuild;
module.exports.finishIdeBuild = finishIdeBuild;

// Both entries inject through public Hvigor APIs; no source/resource file is generated.
async function configureAppBuildIdentity(appContext, moduleContexts, ide, cwd = process.cwd(), env = process.env) {
  const identity = await import(pathToFileURL(resolve(cwd, 'scripts/lib/app-build-identity.mjs')).href);
  let expected;
  if (env.READER_HAP_PIPELINE_ROOT || env.READER_HAP_PIPELINE_TOKEN) {
    const marker = assertCanonicalHapInvocation(['assembleHap'], cwd, env);
    if (!['debug', 'release'].includes(marker.buildMode) || appContext.getBuildMode() !== marker.buildMode) {
      throw new Error(`Reader HAP buildMode mismatch: expected ${marker.buildMode}, got ${appContext.getBuildMode()}`);
    }
    expected = identity.validateAppBuildIdentity(JSON.parse(readFileSync(resolve(cwd, '.reader-app-build.json'), 'utf8')));
  } else {
    if (!ide) throw new Error('Reader IDE signing session is not configured');
    ide.session.appIdentity = ide.pipeline.prepareIdeAppBuildIdentity({
      buildMode: appContext.getBuildMode(), product: appContext.getCurrentProduct().getProductName(),
    }, env);
    expected = ide.session.appIdentity.expectedVersion;
  }
  const entries = moduleContexts.filter(context => context.getModuleName() === 'entry');
  if (entries.length !== 1) throw new Error('Reader app identity requires exactly one entry module');
  const injected = identity.injectAppIdentity(appContext.getAppJsonOpt(), entries[0].getModuleJsonOpt(), expected);
  const profile = structuredClone(appContext.getBuildProfileOpt());
  const products = profile.app?.products?.filter(product => product.name === 'default');
  if (products?.length !== 1) throw new Error('Reader version assignment requires one default product');
  products[0].versionName = expected.versionName;
  products[0].versionCode = expected.versionCode;
  appContext.setBuildProfileOpt(profile);
  appContext.setAppJsonOpt(injected.app);
  entries[0].setModuleJsonOpt(injected.module);
  console.log(`Reader app identity: ${expected.appBuildId} / code ${expected.versionCode}`);
  return expected;
}
module.exports.configureAppBuildIdentity = configureAppBuildIdentity;
