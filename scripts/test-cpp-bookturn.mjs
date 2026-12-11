#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const SUITES = [
  {
    name: 'bookturn_solver_test',
    sources: [
      'tests/cpp-bookturn/bookturn_solver_test.cpp',
      'entry/src/main/cpp/bookturn/bookturn_solver.cpp',
    ],
    includes: ['entry/src/main/cpp/bookturn'],
  },
  {
    name: 'bookturn_motion_test',
    sources: [
      'tests/cpp-bookturn/bookturn_motion_test.cpp',
      'entry/src/main/cpp/bookturn/bookturn_motion.cpp',
      'entry/src/main/cpp/bookturn/bookturn_solver.cpp',
    ],
    includes: ['entry/src/main/cpp/bookturn'],
  },
  {
    name: 'bookturn_render_state_test',
    sources: [
      'tests/cpp-bookturn/bookturn_render_state_test.cpp',
      'tests/cpp-bookturn/glmock/gl_mock.cpp',
      'entry/src/main/cpp/bookturn/bookturn_renderer.cpp',
      'entry/src/main/cpp/bookturn/bookturn_solver.cpp',
    ],
    includes: [
      'entry/src/main/cpp/bookturn',
      'tests/cpp-bookturn/glmock',
      'tests/cpp-bookturn/mocksdk',
    ],
  },
  {
    name: 'bookturn_present_barrier_test',
    sources: [
      'tests/cpp-bookturn/bookturn_present_barrier_test.cpp',
      'tests/cpp-bookturn/mocksdk/ohos_host_mocks.cpp',
      'tests/cpp-bookturn/glmock/gl_mock.cpp',
      'entry/src/main/cpp/bookturn/bookturn_host.cpp',
      'entry/src/main/cpp/bookturn/bookturn_motion.cpp',
      'entry/src/main/cpp/bookturn/bookturn_renderer.cpp',
      'entry/src/main/cpp/bookturn/bookturn_solver.cpp',
    ],
    includes: [
      'entry/src/main/cpp/bookturn',
      'tests/cpp-bookturn/glmock',
      'tests/cpp-bookturn/mocksdk',
    ],
  },
  {
    name: 'bookturn_chessboard_replay',
    sources: [
      'tests/cpp-bookturn/bookturn_chessboard_replay.cpp',
      'entry/src/main/cpp/bookturn/bookturn_solver.cpp',
    ],
    includes: ['entry/src/main/cpp/bookturn'],
    makeArgs: (workDir) => {
      const replayDir = join(workDir, 'replay-out');
      mkdirSync(replayDir, { recursive: true });
      return [replayDir];
    },
  },
];

function resolveCompiler() {
  for (const candidate of ['clang++', 'c++', 'g++']) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' });
      return candidate;
    } catch (_) {
      // Try next C++ compiler.
    }
  }
  throw new Error('No C++17 compiler (clang++, c++, g++) found in PATH');
}

function main() {
  const compiler = resolveCompiler();
  const workDir = mkdtempSync(join(tmpdir(), 'reader-cpp-bookturn-'));
  try {
    for (const suite of SUITES) {
      const binPath = join(workDir, process.platform === 'win32' ? `${suite.name}.exe` : suite.name);
      const compileArgs = [
        '-std=c++17',
        '-O2',
        '-Wall',
        '-Wextra',
        '-Werror',
        ...suite.includes.flatMap((inc) => ['-I', resolve(root, inc)]),
        ...suite.sources.map((src) => resolve(root, src)),
        '-o',
        binPath,
      ];
      console.log(`[cpp-bookturn] compiling ${suite.name}...`);
      execFileSync(compiler, compileArgs, { cwd: root, stdio: 'inherit' });
      const runArgs = suite.makeArgs ? suite.makeArgs(workDir) : [];
      console.log(`[cpp-bookturn] running ${suite.name}...`);
      execFileSync(binPath, runArgs, { cwd: root, stdio: 'inherit', timeout: 60_000 });
      console.log(`[cpp-bookturn] PASS ${suite.name}`);
    }
    console.log(`[cpp-bookturn] All ${SUITES.length}/${SUITES.length} suites PASS`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main();
