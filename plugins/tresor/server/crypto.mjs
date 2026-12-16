// Windows: DPAPI, gebunden an das angemeldete Windows-Konto. Werte laufen über stdin/stdout, nie über die
// Befehlszeile. macOS und Linux: AES-256-GCM mit einem Hauptschlüssel aus keys.mjs.
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existingKey, keyForWriting, preferredSource } from './keys.mjs';

const isWindows = process.platform === 'win32';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

function dpapi(method, base64) {
  const script =
    'Add-Type -AssemblyName System.Security; ' +
    `$b = [Security.Cryptography.ProtectedData]::${method}([Convert]::FromBase64String([Console]::In.ReadLine()), [Text.Encoding]::UTF8.GetBytes('claude-tresor/v1'), 'CurrentUser'); ` +
    '[Console]::Out.WriteLine([Convert]::ToBase64String($b))';
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', (code) => {
      const line = out.trim();
      if (code === 0 && /^[A-Za-z0-9+/]+=*$/.test(line)) resolve(line);
      else reject(new Error(method === 'Protect' ? 'Verschlüsseln fehlgeschlagen.' : 'Entschlüsseln fehlgeschlagen. Das geht nur mit dem Windows-Konto und Rechner, auf dem das Secret hinterlegt wurde.'));
    });
    child.stdin.end(`${base64}\n`);
  });
}

// Format: aes1:<Schlüsselspeicher>:<Base64 aus IV, Prüfsumme, Daten>. Der Name ist mit abgesichert, ein Eintrag
// lässt sich also nicht unbemerkt unter einen anderen Namen legen.
async function aesEncrypt(text, name) {
  const { source, key } = await keyForWriting();
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(name));
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `aes1:${source}:${Buffer.concat([iv, c.getAuthTag(), data]).toString('base64')}`;
}

async function aesDecrypt(blob, name) {
  const [, source, data] = blob.split(':');
  const key = await existingKey(source);
  const raw = Buffer.from(data ?? '', 'base64');
  try {
    const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(name));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch {
    throw new Error(`${name} lässt sich nicht entschlüsseln: Die Datei wurde verändert oder gehört zu einem anderen Schlüssel.`);
  }
}

export const encrypt = (text, name) => (isWindows ? dpapi('Protect', b64(text)) : aesEncrypt(text, name));

export async function decrypt(blob, name) {
  if (blob.startsWith('aes1:') === isWindows) throw new Error(`${name} wurde auf einem anderen Betriebssystem hinterlegt. Bitte hier neu hinterlegen.`);
  return isWindows ? Buffer.from(await dpapi('Unprotect', blob), 'base64').toString('utf8') : aesDecrypt(blob, name);
}

/** dpapi, keychain, keyring oder file. */
export const storage = async () => (isWindows ? 'dpapi' : preferredSource());
