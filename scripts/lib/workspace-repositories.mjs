import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HARMONY_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Resolve the git main repository root, detecting linked worktrees via `.git` metadata. */
export function resolveMainRepoRoot(repoRoot = HARMONY_REPO_ROOT) {
  const absRoot = resolve(repoRoot);
  const dotGit = resolve(absRoot, '.git');
  try {
    if (statSync(dotGit).isFile()) {
      const content = readFileSync(dotGit, 'utf8');
      const gitdirLine = content.split(/\r?\n/).find(line => line.startsWith('gitdir:'));
      if (gitdirLine) {
        const gitdir = resolve(absRoot, gitdirLine.slice('gitdir:'.length).trim());
        const commondirPath = resolve(gitdir, 'commondir');
        if (existsSync(commondirPath)) {
          const commondir = resolve(gitdir, readFileSync(commondirPath, 'utf8').trim());
          if (basename(commondir) === '.git') {
            return { mainRepoRoot: dirname(commondir), isLinkedWorktree: true };
          }
        }
      }
    }
  } catch {
    // Non-git directory or unreadable .git: fall back to checkout root.
  }
  return { mainRepoRoot: absRoot, isLinkedWorktree: false };
}

export function resolveWorkspaceRoot(repoRoot = HARMONY_REPO_ROOT) {
  return dirname(resolveMainRepoRoot(repoRoot).mainRepoRoot);
}

/** Resolve a sibling checkout (`Reader-Core`, `Reader-UI`), preferring explicit env vars (relative to CWD). */
export function resolveSiblingRepository(name, {
  repoRoot = HARMONY_REPO_ROOT,
  env = process.env,
  envKeys = name === 'Reader-Core'
    ? ['READER_CORE_ROOT']
    : name === 'Reader-UI'
      ? ['READER_UI_ROOT', 'READER_UI_DIR']
      : [],
} = {}) {
  const { mainRepoRoot, isLinkedWorktree } = resolveMainRepoRoot(repoRoot);
  for (const key of envKeys) {
    const explicit = env[key]?.trim();
    if (explicit) {
      return {
        root: resolve(explicit),
        explicitKey: key,
        isLinkedWorktree,
      };
    }
  }
  return {
    root: resolve(dirname(mainRepoRoot), name),
    explicitKey: undefined,
    isLinkedWorktree,
  };
}

export function resolveReaderCoreRoot(options = {}) {
  return resolveSiblingRepository('Reader-Core', options).root;
}

export function resolveReaderUiRoot(options = {}) {
  return resolveSiblingRepository('Reader-UI', options).root;
}

export function coreModuleUrl(relPath, options = {}) {
  return pathToFileURL(resolve(resolveReaderCoreRoot(options), relPath)).href;
}

/** Return true only in hermetic GitHub Actions T0 CI without linked worktrees or explicit overrides. */
export function isHermeticHarmonyT0Ci({
  repoRoot = HARMONY_REPO_ROOT,
  env = process.env,
  explicitKey,
  explicitKeys,
} = {}) {
  if (explicitKey) return false;
  if (explicitKeys?.some(key => Boolean(env[key]?.trim()))) return false;
  const { isLinkedWorktree } = resolveMainRepoRoot(repoRoot);
  return env.GITHUB_ACTIONS === 'true' && env.READER_HOST_TEST_TIER === 't0' && !isLinkedWorktree;
}
