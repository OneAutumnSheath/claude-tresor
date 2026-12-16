// Ablage: eine Datei je Secret, damit mehrere Sitzungen sich nicht überschreiben.
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

// Bewusst nicht %APPDATA%: Bei als MSIX installierten Apps kann Windows Schreibzugriffe dorthin in einen
// App-eigenen Ordner umleiten. VS Code und Desktop sähen dann verschiedene Tresore.
export const DIR = process.env.TRESOR_DIR || path.join(os.homedir(), '.claude-tresor');

const RESERVED = new Set([
  'PATH', 'PATHEXT', 'COMSPEC', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'SHELL', 'USER', 'LOGNAME', 'PWD', 'IFS', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH', 'DBUS_SESSION_BUS_ADDRESS',
  'PSMODULEPATH', 'NODE_OPTIONS', 'BASH_ENV', 'ENV', 'LD_PRELOAD', 'PYTHONPATH', 'PYTHONSTARTUP', 'GIT_SSH_COMMAND',
]);

export function checkName(name) {
  if (typeof name !== 'string' || !/^[A-Z][A-Z0-9_]{1,63}$/.test(name))
    throw new Error('Ungültiger Name. Erlaubt: Großbuchstaben, Ziffern, Unterstrich, z. B. KUNDE_API_TOKEN.');
  // Windows-Gerätenamen (CON, NUL, COM1) sind als Dateiname nicht nutzbar.
  if (RESERVED.has(name) || /^(CON|PRN|AUX|NUL|COM\d|LPT\d)$/.test(name))
    throw new Error(`Der Name ${name} ist vom System belegt.`);
  return name;
}

const file = (name) => path.join(DIR, `${checkName(name)}.json`);

export function get(name) {
  try {
    return JSON.parse(readFileSync(file(name), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

export function put(entry) {
  // Nur der eigene Benutzer (wirkt unter macOS und Linux, unter Windows gelten die Rechte des Benutzerordners).
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  chmodSync(DIR, 0o700);
  const target = file(entry.name);
  const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(entry, null, 2), { mode: 0o600 });
  renameSync(tmp, target);
}

export const remove = (name) => rmSync(file(name));

export function list() {
  let files;
  try {
    files = readdirSync(DIR);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return files
    .filter((f) => /^[A-Z][A-Z0-9_]*\.json$/.test(f))
    .sort()
    .map((f) => get(f.slice(0, -5)))
    .filter(Boolean);
}
