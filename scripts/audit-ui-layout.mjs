#!/usr/bin/env node
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  auditDumpLayout,
  renderLayoutAuditHtml,
  renderLayoutAuditMarkdown,
} from './lib/layout-size-budget-audit.mjs';

function main() {
  const { values } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h', default: false },
      dump: { type: 'string', multiple: true },
      'dump-dir': { type: 'string' },
      density: { type: 'string' },
      screen: { type: 'string', default: 'auto' },
      html: { type: 'string' },
      md: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
  });

  const usage = 'Usage: node scripts/audit-ui-layout.mjs --dump <path> [--dump-dir <dir>] [--density <n>] [--screen <name>] [--html <path>] [--md <path>] [--json]';
  if (values.help) {
    console.log(usage);
    return;
  }

  const files = [...(values.dump ?? [])];
  if (values['dump-dir']) {
    for (const entry of readdirSync(values['dump-dir']).filter(f => f.endsWith('.json')).sort()) {
      files.push(resolve(values['dump-dir'], entry));
    }
  }
  if (files.length === 0) {
    console.error(usage);
    process.exit(2);
  }

  const density = values.density === undefined ? undefined : Number(values.density);
  const results = files.map(filePath => {
    const tree = JSON.parse(readFileSync(filePath, 'utf8'));
    return auditDumpLayout(tree, {
      source: basename(filePath),
      density,
      screen: values.screen,
    });
  });

  if (values.html) {
    mkdirSync(dirname(values.html), { recursive: true });
    writeFileSync(values.html, renderLayoutAuditHtml(results));
  }
  if (values.md) {
    mkdirSync(dirname(values.md), { recursive: true });
    writeFileSync(values.md, renderLayoutAuditMarkdown(results));
  }

  if (values.json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    console.log(renderLayoutAuditMarkdown(results));
  }

  const hasFailOrUnsupported = results.length === 0 || results.some(result =>
    result.status === 'FAIL' ||
    result.status === 'UNSUPPORTED' ||
    result.violations.some(v => v.severity === 'BLOCK'));
  process.exitCode = hasFailOrUnsupported ? 1 : 0;
}

main();
