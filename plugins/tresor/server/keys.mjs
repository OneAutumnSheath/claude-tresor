// Hauptschlüssel für macOS und Linux: im Schlüsselspeicher des Systems, unter Linux notfalls in einer Datei.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DIR } from './store.mjs';

const SERVICE = 'claude-tresor';
// Ein abweichender Ordner (Tests) bekommt einen eigenen Schlüssel und rührt den echten nicht an.
const ACCOUNT = process.env.TRESOR_DIR ? `dir-${createHash('sha256').update(DIR).digest('hex').slice(0, 16)}` : 'master';
const KEY_FILE = path.join(DIR, '.key');
const isKey = (s) => /^[0-9a-f]{64}$/.test(s);

function exec(cmd, args, stdin = '') {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    // Großzügig: Das System darf zwischendurch nach dem Passwort des Schlüsselspeichers fragen.
    const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
    const done = (code) => {
      clearTimeout(timer);
      resolve({ code, out: out.trim(), err: err.trim() });
    };
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.stdin.on('error', () => {});
    child.on('error', () => done(-1));
    child.on('close', done);
    child.stdin.end(stdin);
  });
}

// Jeder Speicher: read() liefert Schlüssel, null (keiner da) oder wirft (nicht erreichbar). create() legt an,
// ohne einen vorhandenen zu ersetzen.
const keychain = {
  async read() {
    const r = await exec('/usr/bin/security', ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w']);
    if (r.code === 0 && isKey(r.out)) return r.out;
    if (r.code === 44) return null; // errSecItemNotFound
    throw new Error('Der macOS-Schlüsselbund ist nicht erreichbar oder gesperrt.');
  },
  async create(key) {
    // Über stdin, damit der Schlüssel nicht in der Prozessliste steht. Ohne -U schlägt ein Duplikat fehl.
    await exec('/usr/bin/security', ['-i'], `add-generic-password -s ${SERVICE} -a ${ACCOUNT} -l "Claude Tresor" -w ${key}\n`);
  },
};

const keyring = {
  async read() {
    const r = await exec('secret-tool', ['lookup', 'service', SERVICE, 'account', ACCOUNT]);
    if (r.code === 0 && isKey(r.out)) return r.out;
    if (r.code === 1 && !r.err && !r.out) return null;
    throw new Error('Der Schlüsselspeicher (Secret Service) ist nicht erreichbar oder gesperrt.');
  },
  async create(key) {
    await exec('secret-tool', ['store', '--label=Claude Tresor', 'service', SERVICE, 'account', ACCOUNT], key);
  },
};

const file = {
  async read() {
    try {
      const key = readFileSync(KEY_FILE, 'utf8').trim();
      if (isKey(key)) return key;
    } catch (e) {
      if (e.code === 'ENOENT') return null;
    }
    throw new Error('Die Schlüsseldatei des Tresors ist nicht lesbar oder beschädigt.');
  },
  async create(key) {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    chmodSync(DIR, 0o700);
    const tmp = `${KEY_FILE}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(tmp, key, { mode: 0o600 });
    try {
      linkSync(tmp, KEY_FILE); // schlägt fehl, wenn schon einer da ist
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    } finally {
      rmSync(tmp);
    }
  },
};

const SOURCES = { keychain, keyring, file };

/** Wohin ein neues Secret käme: keychain, keyring oder file. */
export async function preferredSource() {
  if (process.platform === 'darwin') return 'keychain';
  try {
    await keyring.read();
    return 'keyring';
  } catch {
    return 'file';
  }
}

export async function existingKey(source) {
  if (!Object.hasOwn(SOURCES, source)) throw new Error('Unbekannter Schlüsselspeicher.');
  const key = await SOURCES[source].read();
  if (!key) throw new Error('Der Schlüssel zu diesem Secret fehlt auf diesem Rechner. Bitte das Secret neu hinterlegen.');
  return Buffer.from(key, 'hex');
}

export async function keyForWriting() {
  const source = await preferredSource();
  if (!(await SOURCES[source].read())) await SOURCES[source].create(randomBytes(32).toString('hex'));
  // Immer zurücklesen: So gilt der wirklich gespeicherte Schlüssel, auch wenn ein anderer Prozess schneller war.
  return { source, key: await existingKey(source) };
}
