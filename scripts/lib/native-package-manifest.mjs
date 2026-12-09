import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function assertRegularFile(path, label = 'file') {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) throw new Error(`${label} is missing: ${path}`);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error(`${label} must be a regular file: ${path}`);
  }
  return stat;
}

export function readRegularFile(path, encoding, label = 'file') {
  assertRegularFile(path, label);
  return readFileSync(path, encoding);
}

export function regularFileRecord(path, recordedPath = path, label = 'file') {
  const bytes = readRegularFile(path, undefined, label);
  return { path: recordedPath, bytes: bytes.length, sha256: sha256Hex(bytes) };
}

export function walkRegularFiles(rootDir, label = 'directory') {
  const rootStat = lstatSync(rootDir, { throwIfNoEntry: false });
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error(`${label} must be a real directory: ${rootDir}`);
  }
  const files = [];
  const visit = (directory) => {
    for (const name of readdirSync(directory).sort()) {
      const entry = join(directory, name);
      const stat = lstatSync(entry);
      if (stat.isSymbolicLink()) {
        throw new Error(`${label} must not contain symbolic links: ${entry}`);
      }
      if (stat.isDirectory()) {
        visit(entry);
      } else if (stat.isFile()) {
        files.push(entry);
      } else {
        throw new Error(`${label} must contain only regular files and directories: ${entry}`);
      }
    }
  };
  visit(rootDir);
  return files;
}

export function parsePackageManifest(path, { label = 'package manifest', validatePaths = false } = {}) {
  const rawBytes = readRegularFile(path, undefined, label);
  const record = { path, bytes: rawBytes.length, sha256: sha256Hex(rawBytes) };
  const content = rawBytes.toString('utf8').trim();
  if (!content) throw new Error(`${label} is empty`);
  const entries = content.split(/\r?\n/).map((line) => {
    const match = line.match(/^([0-9a-f]{64})\s+([0-9]+)\s+(.+)$/);
    if (!match) throw new Error(`Invalid ${label} line: ${line}`);
    const entryPath = match[3].replaceAll('\\', '/');
    if (validatePaths && (!entryPath || isAbsolute(entryPath) || entryPath.split('/').includes('..') || entryPath.startsWith('/'))) {
      throw new Error(`Unsafe package manifest path: ${entryPath}`);
    }
    return { sha256: match[1], bytes: Number.parseInt(match[2], 10), path: entryPath };
  });
  const map = new Map(entries.map((entry) => [entry.path, entry.sha256]));
  return { entries, map, record };
}

export function parseBuildEvidenceWithRecord(path, label = 'build evidence') {
  const rawBytes = readRegularFile(path, undefined, label);
  const record = { path, bytes: rawBytes.length, sha256: sha256Hex(rawBytes) };
  const content = rawBytes.toString('utf8').trim();
  if (!content) throw new Error(`${label} is empty`);
  const values = Object.create(null);
  for (const line of content.split(/\r?\n/)) {
    const separator = line.indexOf('=');
    if (separator <= 0) throw new Error(`Invalid ${label} line: ${line}`);
    values[line.slice(0, separator)] = line.slice(separator + 1);
  }
  return { record, values };
}

export function parseBuildEvidence(path, label = 'build evidence') {
  return parseBuildEvidenceWithRecord(path, label).values;
}
