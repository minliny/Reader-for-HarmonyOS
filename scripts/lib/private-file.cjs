const { chmodSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

let cachedUserSid;

function windowsUserSid(systemRoot) {
  if (cachedUserSid) return cachedUserSid;
  const identity = spawnSync(join(systemRoot, 'System32/whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  const userSid = identity.status === 0 ? identity.stdout.trim().match(/"(S-1-\d+(?:-\d+)+)"$/)?.[1] : undefined;
  if (userSid) cachedUserSid = userSid;
  return userSid;
}

// Only the current account, LocalSystem and local administrators may have
// access. Deny entries do not grant access; unknown allow/object ACEs fail shut.
function privateWindowsAcl(sddl, userSid) {
  if (!/^S-1-\d+(?:-\d+)+$/.test(userSid)) return false;
  // icacls /save writes the filename before the DACL. A file on drive D:
  // must not be mistaken for the ACL declaration.
  const declaration = sddl.split(/\r?\n/).map(line => line.trim())
    .find(line => /^D:(?:P|AI|AR)*(?:\(|$)/.test(line));
  const acl = declaration?.slice(2);
  if (!acl) return false;
  const entries = [...acl.matchAll(/\(([^()]*)\)/g)];
  if (!entries.length || !entries.some(entry => entry[1].split(';')[0] === 'A')) return false;
  const allowed = new Set(['SY', 'BA', 'S-1-5-18', 'S-1-5-32-544', userSid, ...(userSid.endsWith('-500') ? ['LA'] : [])]);
  return entries.every(entry => {
    const fields = entry[1].split(';');
    return fields[0] === 'D' || (fields.length === 6 && fields[0] === 'A' && allowed.has(fields[5]));
  });
}

function verifyWindowsPrivateAcl(path, label) {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR;
  if (!systemRoot) throw new Error(`Windows ${label.toLowerCase()} ACL verification requires SystemRoot.`);
  const userSid = windowsUserSid(systemRoot);
  const temporary = mkdtempSync(join(tmpdir(), 'reader-private-acl-'));
  try {
    const output = join(temporary, 'acl.txt');
    const result = spawnSync(join(systemRoot, 'System32/icacls.exe'), [path, '/save', output, '/q'], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0 || !userSid) throw new Error(`Windows ${label.toLowerCase()} ACL verification is unavailable.`);
    const bytes = readFileSync(output);
    const acl = bytes.includes(0) ? bytes.toString('utf16le') : bytes.toString('utf8');
    if (!privateWindowsAcl(acl, userSid)) {
      throw new Error(`${label} ACL must allow only the current user, SYSTEM and Administrators: ${path}`);
    }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}

function assertPrivateFilePermissions(path) {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error(`Private input is not a regular file: ${path}`);
  if (process.platform !== 'win32') {
    if ((stat.mode & 0o077) !== 0) throw new Error(`Private input permissions must exclude group/other access: ${path}`);
    return;
  }
  verifyWindowsPrivateAcl(path, 'Private input');
}

function restrictPrivateFilePermissions(path) {
  if (process.platform !== 'win32') {
    chmodSync(path, 0o600);
    return;
  }
  const systemRoot = process.env.SystemRoot || process.env.WINDIR;
  const userSid = systemRoot ? windowsUserSid(systemRoot) : undefined;
  if (!systemRoot || !userSid) throw new Error('Windows private-file ACL restriction requires SystemRoot and current user SID.');
  const result = spawnSync(
    join(systemRoot, 'System32/icacls.exe'),
    [path, '/inheritance:r', '/grant:r', '*S-1-5-18:(F)', '*S-1-5-32-544:(F)', `*${userSid}:(F)`, '/q'],
    { encoding: 'utf8', windowsHide: true },
  );
  if (result.status !== 0) throw new Error(`Windows private-file ACL restriction failed: ${path}`);
}

function assertPrivateDirectoryPermissions(path) {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`Private directory is not a real directory: ${path}`);
  }
  if (process.platform !== 'win32') {
    if ((stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid())) {
      throw new Error(`Private directory permissions must exclude group/other access: ${path}`);
    }
    return;
  }
  verifyWindowsPrivateAcl(path, 'Private directory');
}

function restrictPrivateDirectoryPermissions(path) {
  if (process.platform !== 'win32') {
    chmodSync(path, 0o700);
    return;
  }
  const systemRoot = process.env.SystemRoot || process.env.WINDIR;
  const userSid = systemRoot ? windowsUserSid(systemRoot) : undefined;
  if (!systemRoot || !userSid) throw new Error('Windows private-directory ACL restriction requires SystemRoot and current user SID.');
  const result = spawnSync(
    join(systemRoot, 'System32/icacls.exe'),
    [path, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)(F)', '*S-1-5-32-544:(OI)(CI)(F)', `*${userSid}:(OI)(CI)(F)`, '/q'],
    { encoding: 'utf8', windowsHide: true },
  );
  if (result.status !== 0) throw new Error(`Windows private-directory ACL restriction failed: ${path}`);
}

module.exports = {
  assertPrivateDirectoryPermissions,
  assertPrivateFilePermissions,
  privateWindowsAcl,
  restrictPrivateDirectoryPermissions,
  restrictPrivateFilePermissions,
};
