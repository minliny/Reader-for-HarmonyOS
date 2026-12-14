import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  isHermeticHarmonyT0Ci,
  resolveMainRepoRoot,
  resolveReaderCoreRoot,
  resolveReaderUiRoot,
  resolveSiblingRepository,
} from './workspace-repositories.mjs';

test('workspace-repositories resolves main repo and sibling checkouts from linked worktree .git metadata', () => {
  const root = mkdtempSync(join(tmpdir(), 'reader-ws-resolver-'));
  try {
    const mainHarmony = join(root, 'Reader-for-HarmonyOS');
    const worktree = join(mainHarmony, '.worktrees/feature-a');
    const gitdir = join(mainHarmony, '.git/worktrees/feature-a');
    const core = join(root, 'Reader-Core');
    const ui = join(root, 'Reader-UI');
    mkdirSync(worktree, { recursive: true });
    mkdirSync(gitdir, { recursive: true });
    mkdirSync(core, { recursive: true });
    mkdirSync(ui, { recursive: true });
    writeFileSync(join(worktree, '.git'), `gitdir: ${gitdir}\n`);
    writeFileSync(join(gitdir, 'commondir'), '../..\n');

    assert.deepEqual(resolveMainRepoRoot(worktree), {
      mainRepoRoot: resolve(mainHarmony),
      isLinkedWorktree: true,
    });
    assert.equal(resolveReaderCoreRoot({ repoRoot: worktree, env: {} }), resolve(core));
    assert.equal(resolveReaderUiRoot({ repoRoot: worktree, env: {} }), resolve(ui));
    assert.equal(
      isHermeticHarmonyT0Ci({
        repoRoot: worktree,
        env: { GITHUB_ACTIONS: 'true', READER_HOST_TEST_TIER: 't0' },
      }),
      false,
    );

    const customCore = join(root, 'custom-core');
    const resolved = resolveSiblingRepository('Reader-Core', {
      repoRoot: worktree,
      env: { READER_CORE_ROOT: customCore },
    });
    assert.equal(resolved.root, resolve(customCore));
    assert.equal(resolved.explicitKey, 'READER_CORE_ROOT');

    const prevCwd = process.cwd();
    const relTarget = '../custom-rel-core';
    try {
      process.chdir(worktree);
      const relResolved = resolveSiblingRepository('Reader-Core', {
        repoRoot: worktree,
        env: { READER_CORE_ROOT: relTarget },
      });
      assert.equal(relResolved.root, resolve(process.cwd(), relTarget));
      assert.equal(relResolved.explicitKey, 'READER_CORE_ROOT');
    } finally {
      process.chdir(prevCwd);
    }
    assert.equal(
      isHermeticHarmonyT0Ci({
        repoRoot: mainHarmony,
        env: { GITHUB_ACTIONS: 'true', READER_HOST_TEST_TIER: 't0' },
        explicitKey: resolved.explicitKey,
      }),
      false,
    );
    assert.equal(
      isHermeticHarmonyT0Ci({
        repoRoot: mainHarmony,
        env: { GITHUB_ACTIONS: 'true', READER_HOST_TEST_TIER: 't0', READER_DEVECO_HOME: '/bad/deveco' },
        explicitKeys: ['READER_HARMONY_SDK_HOME', 'READER_DEVECO_HOME'],
      }),
      false,
    );
    assert.equal(
      isHermeticHarmonyT0Ci({
        repoRoot: mainHarmony,
        env: { GITHUB_ACTIONS: 'true', READER_HOST_TEST_TIER: 't0' },
        explicitKeys: ['READER_HARMONY_SDK_HOME', 'READER_DEVECO_HOME'],
      }),
      true,
    );
    assert.equal(
      isHermeticHarmonyT0Ci({
        repoRoot: mainHarmony,
        env: { GITHUB_ACTIONS: 'true', READER_HOST_TEST_TIER: 't0' },
      }),
      true,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
