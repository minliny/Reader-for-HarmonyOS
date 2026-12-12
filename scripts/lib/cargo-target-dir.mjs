// Generated from Reader-Core/scripts/lib/cargo-target-dir.mjs; run sync-workspace.mjs --write.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';

function readIfPresent(path) {
  try { return readFileSync(path, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function absoluteTarget(base, target, invalid) {
  if (!target || target.includes('\0')) throw invalid();
  const parts = target.split(process.platform === 'win32' ? /[\\/]/ : '/');
  if (!parts.includes('..')) return resolve(base, target);
  // A parent traversal after a symlink starts at its destination. Resolve the
  // longest existing prefix before joining any not-yet-created output path.
  let candidate = isAbsolute(target) ? target : `${base}${sep}${target}`;
  const missing = [];
  for (;;) {
    try { return resolve(realpathSync.native(candidate), ...missing); }
    catch (error) {
      const parent = dirname(candidate);
      if (error.code !== 'ENOENT' || parent === candidate) throw error;
      missing.unshift(basename(candidate));
      candidate = parent;
    }
  }
}

// Tokenize only the config keys and values we need. Preserve whole strings
// and compound values so unrelated settings cannot be mistaken for keys.
const tomlToken = /"""(?:\\[\s\S]|(?!"{3})[^\\])*"{3,5}|'''[\s\S]*?'{3,5}|"(?:\\[^\r\n]|[^"\\\r\n])*"|'[^'\r\n]*'|#[^\r\n]*|[ \t\r]+|[A-Za-z0-9_-]+|[\s\S]/g;
const tomlEscapes = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };

function stringValue(token, invalid) {
  if (!token || !['"', "'"].includes(token[0]) || token.length < 2) throw invalid();
  const quote = token[0], multiline = token.startsWith(quote.repeat(3));
  if (multiline && token.length < 6) throw invalid();
  const delimiter = multiline ? 3 : 1;
  if (!token.endsWith(quote.repeat(delimiter))) throw invalid();
  const content = token.slice(delimiter, -delimiter);
  const raw = multiline ? content.replace(/^\r?\n/, '') : content;
  if (quote === "'") return raw;
  return raw.replace(/\\([ \t]*\r?\n[ \t\r\n]*|u[\da-fA-F]{4}|U[\da-fA-F]{8}|x[\da-fA-F]{2}|[\s\S])/g, (_, escape) => {
    if (multiline && escape.includes('\n')) return '';
    if (escape in tomlEscapes) return tomlEscapes[escape];
    if (escape.length > 1 && /^[uUx]/.test(escape)) {
      const point = Number.parseInt(escape.slice(1), 16);
      if (point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)) return String.fromCodePoint(point);
    }
    throw invalid();
  });
}

function* statements(tokens, separator) {
  let depth = 0, current = [];
  for (const token of tokens) {
    if (!depth && token === separator) {
      if (current.length) yield current;
      current = [];
    } else if (token !== '\n') {
      if (token === '[' || token === '{') depth++;
      if (token === ']' || token === '}') depth--;
      current.push(token);
    }
  }
  if (current.length) yield current;
}

function keys(tokens, invalid) {
  return tokens.filter((_, index) => index % 2 === 0)
    .map(token => /^[\w-]+$/.test(token) ? token : stringValue(token, invalid));
}

function assignments(tokens, invalid) {
  return [...statements(tokens, ',')].map(field => {
    const split = field.indexOf('=');
    if (split < 1) throw invalid();
    return [keys(field.slice(0, split), invalid), field.slice(split + 1)];
  });
}

function cargoTargetInConfig(path, content, visiting = new Set()) {
  const invalid = () => new Error(`Cannot resolve build.target-dir in ${path}; set CARGO_TARGET_DIR explicitly`);
  const identity = realpathSync(path);
  if (visiting.has(identity)) throw invalid();
  visiting.add(identity);
  try {
    const tokens = (content.replace(/^\uFEFF/, '').match(tomlToken) ?? []).filter(token => !/^[# \t\r]/.test(token));
    let table = [], includes = [], target;
    for (const statement of statements(tokens, '\n')) {
      if (statement[0] === '[') {
        table = keys(statement.slice(1, -1).filter(token => token !== '[' && token !== ']'), invalid);
        if (table[0] === 'build' && (table[1] === 'target-dir' || statement[1] === '[')) throw invalid();
        continue;
      }
      const split = statement.indexOf('=');
      if (split < 1) throw invalid();
      const key = [...table, ...keys(statement.slice(0, split), invalid)];
      const value = statement.slice(split + 1);
      if (key[0] === 'build' && key[1] === 'target-dir') {
        if (key.length !== 2) throw invalid();
        target = value;
      } else if (key.length === 1 && key[0] === 'build') {
        if (value[0] !== '{' || value.at(-1) !== '}') throw invalid();
        const entry = assignments(value.slice(1, -1), invalid).find(([key]) => key.length === 1 && key[0] === 'target-dir');
        if (entry) target = entry[1];
      } else if (key.length === 1 && key[0] === 'include') {
        if (value[0] !== '[' || value.at(-1) !== ']') throw invalid();
        includes = [...statements(value.slice(1, -1), ',')];
      }
    }
    let inherited;
    for (const entry of includes) {
      const fields = entry[0] === '{' && entry.at(-1) === '}'
        ? new Map(assignments(entry.slice(1, -1), invalid).map(([key, value]) => [key[0], value[0]]))
        : new Map([['path', entry[0]]]);
      const filename = stringValue(fields.get('path'), invalid);
      if (!filename.endsWith('.toml')) throw invalid();
      const include = resolve(dirname(path), filename);
      const included = readIfPresent(include);
      if (included === undefined) {
        if (fields.get('optional') !== 'true') throw invalid();
        continue;
      }
      inherited = cargoTargetInConfig(include, included, visiting) ?? inherited;
    }
    if (target === undefined) return inherited;
    return () => {
      if (target.length !== 1) throw invalid();
      return absoluteTarget(dirname(dirname(path)), stringValue(target[0], invalid), invalid);
    };
  } finally { visiting.delete(identity); }
}

function targetInConfigDirectory(directory) {
  for (const name of ['config', 'config.toml']) {
    const path = join(directory, name);
    const content = readIfPresent(path);
    if (content !== undefined) return cargoTargetInConfig(path, content);
  }
}

function linkedWorktreeMainRoot(root) {
  const dotGit = join(root, '.git');
  if (!statSync(dotGit, { throwIfNoEntry: false })?.isFile()) return;
  const pointer = /^gitdir: (.+)$/.exec(readIfPresent(dotGit)?.trim());
  if (!pointer) return;
  const gitDir = resolve(root, pointer[1]);
  const commonPointer = readIfPresent(join(gitDir, 'commondir'))?.trim();
  if (!commonPointer) return;
  const commonDir = resolve(gitDir, commonPointer);
  const mainRoot = dirname(commonDir);
  if (basename(commonDir) === '.git' && dirname(gitDir) === join(commonDir, 'worktrees') &&
      statSync(join(mainRoot, 'Cargo.toml'), { throwIfNoEntry: false })?.isFile()) return mainRoot;
  throw new Error(`Cannot locate the main Cargo checkout for linked worktree ${root}; set CARGO_TARGET_DIR explicitly`);
}

function physicalCheckout(coreRoot) {
  try { return realpathSync.native(coreRoot); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return resolve(coreRoot);
  }
}

export function resolveCargoTargetDir(coreRoot, env = process.env, { fallbackTargetDir } = {}) {
  const root = physicalCheckout(coreRoot);
  for (const key of ['CARGO_TARGET_DIR', 'CARGO_BUILD_TARGET_DIR']) {
    if (env[key] !== undefined) return absoluteTarget(root, env[key], () => new Error(`Invalid ${key}; expected a nonempty path without NUL`));
  }
  let configured;
  for (let dir = root; ; dir = dirname(dir)) {
    const candidate = targetInConfigDirectory(join(dir, '.cargo'));
    configured ??= candidate;
    if (dir === dirname(dir)) break;
  }
  const home = (process.platform === 'win32' ? env.USERPROFILE : env.HOME) || homedir();
  const userTarget = targetInConfigDirectory(resolve(root, env.CARGO_HOME || join(home, '.cargo')));
  const selected = configured ?? userTarget;
  if (selected) return selected();
  if (fallbackTargetDir !== undefined) {
    return absoluteTarget(root, fallbackTargetDir, () => new Error('Invalid Cargo target fallback; expected a nonempty path without NUL'));
  }
  return join(linkedWorktreeMainRoot(root) ?? root, 'target');
}

export function resolveCargoBuildDir(coreRoot, env = process.env) {
  return env.CARGO_BUILD_BUILD_DIR ?? join(resolveCargoTargetDir(coreRoot, env), 'intermediate', '{workspace-path-hash}');
}

export function resolveCargoDirectories(coreRoot, env = process.env, options) {
  const targetDir = resolveCargoTargetDir(coreRoot, env, options);
  const buildDir = resolveCargoBuildDir(coreRoot, { ...env, CARGO_TARGET_DIR: targetDir });
  return { targetDir, buildDir };
}

if (import.meta.main) {
  try {
    const [modeOrRoot, root, fallbackTargetDir] = process.argv.slice(2);
    if (modeOrRoot === '--env0' || modeOrRoot === '--json') {
      const directories = resolveCargoDirectories(root || process.cwd(), process.env, { fallbackTargetDir });
      if (modeOrRoot === '--json') console.log(JSON.stringify(directories));
      else process.stdout.write(`${directories.targetDir}\0${directories.buildDir}\0`);
    } else console.log(resolveCargoTargetDir(modeOrRoot || process.cwd()));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
