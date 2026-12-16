// Aufruf: node tests/server.mjs   (Wegwerf-Ordner, keine Fenster)
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeRedactor } from '../server/redact.mjs';

const server = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server');
const dir = mkdtempSync(path.join(os.tmpdir(), 'tresor-test-'));
const env = { ...process.env, TRESOR_DIR: dir };
const isWindows = process.platform === 'win32';
const ok = (t) => console.log(`ok   ${t}`);
const b64 = (s) => Buffer.from(s).toString('base64');
const panel = (r) => JSON.parse(spawnSync(process.execPath, [path.join(server, 'panel.mjs')], { input: typeof r === 'string' ? r : JSON.stringify(r), env, encoding: 'utf8' }).stdout);

try {
  const SECRET = 'Gänse+Füße/42?&"x"';
  const key = `-----BEGIN TEST KEY-----\n${'a1B2'.repeat(16)}\n${'c3D4'.repeat(16)}\n-----END TEST KEY-----\n`;

  const red = makeRedactor({ A: SECRET });
  for (const s of [SECRET, JSON.stringify(SECRET), encodeURIComponent(SECRET).toLowerCase(), b64(SECRET), b64(`u:${SECRET}`), b64(`us:${SECRET}`), b64(`usr:${SECRET}!`), Buffer.from(SECRET).toString('base64url'), Buffer.from(SECRET).toString('hex').toUpperCase(), [...SECRET].join('\0'), Buffer.from(SECRET, 'utf16le').toString('base64')])
    assert.match(red(`vor ${s} nach`), /^vor .{0,8}\[A geschwärzt\].{0,6} nach$/s, s);
  assert.ok(!makeRedactor({ K: key })(key.replace(/\n/g, '\r\n')).includes('a1B2'));
  ok('Schwärzung: Klartext, JSON, URL, Base64, Hex, UTF-16, mehrzeilig');

  assert.equal(panel({ action: 'save', name: 'T_EINS', description: 'Testdienst, Benutzer müller', value: SECRET }).ok, true);
  assert.equal(panel({ action: 'save', name: 'T_KEY', value: key.replace(/\n/g, '\r\n') }).ok, true);
  assert.equal(panel({ action: 'save', name: 'T_EINS', value: 'anderer' }).exists, true);
  assert.match(panel({ action: 'save', name: 'T_KURZ', value: 'abc' }).error, /4 Zeichen/);
  for (const bad of ['PATH', 'klein', '../X', 'CON']) assert.ok(panel({ action: 'save', name: bad, value: SECRET }).error, bad);
  assert.equal(panel('{kaputt geheim').error, 'Ungültige Anfrage.');
  const { storage } = panel({ action: 'list' });
  console.log(`     Schlüsselspeicher: ${storage}`);
  assert.equal(storage, process.env.TRESOR_EXPECT ?? { win32: 'dpapi', darwin: 'keychain' }[process.platform] ?? storage);
  assert.equal(readdirSync(dir).includes('.key'), storage === 'file');
  if (!isWindows) for (const f of readdirSync(dir)) assert.equal(statSync(path.join(dir, f)).mode & 0o777, 0o600, f);
  for (const f of readdirSync(dir)) {
    const raw = readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!raw.includes('Gänse') && !raw.includes('a1B2') && !raw.includes(b64(SECRET)), f);
  }
  ok('Speichern: verschlüsselt, kein Überschreiben ohne Bestätigung');

  const child = spawn(process.execPath, [path.join(server, 'index.mjs')], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  const wait = new Map();
  let id = 0;
  createInterface({ input: child.stdout }).on('line', (l) => { const m = JSON.parse(l); wait.get(m.id)?.(m); });
  const rpc = (method, params) => new Promise((r) => { wait.set(++id, r); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const tool = async (name, args = {}) => { const r = (await rpc('tools/call', { name, arguments: args })).result; return { text: r.content[0].text, isError: r.isError }; };

  await rpc('initialize', { protocolVersion: '2025-06-18' });
  const tools = (await rpc('tools/list')).result.tools;
  assert.deepEqual(tools.filter((t) => t._meta?.['anthropic/requiresUserInteraction'] === true).map((t) => t.name), ['secret_run', 'secret_delete']);
  const list = (await tool('secret_list')).text;
  assert.ok(list.includes('T_EINS: Testdienst, Benutzer müller') && !list.includes('Gänse'));
  ok('Ausführen und Löschen verlangen Claudes Freigabe, Liste ohne Werte');

  let r = await tool('secret_run', { command: 'Write-Output "Wert=$env:T_EINS Ende"; $env:T_EINS.Length', secrets: ['T_EINS'], shell: 'powershell' });
  if (!isWindows && /nicht installiert/.test(r.text)) console.log('     PowerShell fehlt hier, übersprungen');
  else assert.equal(r.text.replace(/\r/g, ''), `Exit-Code 0\nWert=[T_EINS geschwärzt] Ende\n${SECRET.length}`);
  r = await tool('secret_run', { command: 'printf %s "$T_EINS" | base64; echo fehler >&2; exit 3', secrets: ['T_EINS'], shell: 'bash' });
  assert.ok(r.isError && /Exit-Code 3/.test(r.text) && r.text.includes('[T_EINS geschwärzt]') && /\[stderr\]\nfehler/.test(r.text), r.text);
  r = await tool('secret_run', { command: `node -e "console.log(require('crypto').createHash('sha256').update(process.env.T_KEY).digest('hex'))"`, secrets: ['T_KEY', 'T_EINS'], shell: 'bash' });
  assert.ok(r.text.includes(createHash('sha256').update(key).digest('hex')), r.text);
  ok('PowerShell und Bash: Wert kommt exakt an, Ausgabe ist geschwärzt');

  r = await tool('secret_run', { command: isWindows ? 'Start-Sleep 30' : 'sleep 30 & sleep 30 | cat', secrets: ['T_EINS'], timeout_seconds: 3 });
  assert.match(r.text, /Zeitlimit/);
  if (!isWindows) {
    // Vertauschte und veränderte Einträge müssen auffallen.
    const at = (n) => path.join(dir, `${n}.json`);
    const [one, two] = ['T_EINS', 'T_KEY'].map((n) => readFileSync(at(n), 'utf8'));
    writeFileSync(at('T_EINS'), JSON.stringify({ ...JSON.parse(one), blob: JSON.parse(two).blob }));
    assert.match((await tool('secret_run', { command: 'true', secrets: ['T_EINS'] })).text, /nicht entschlüsseln/);
    writeFileSync(at('T_EINS'), one);
    assert.match((await tool('secret_run', { command: 'echo gut', secrets: ['T_EINS'] })).text, /gut/);
    ok('Vertauschter Eintrag wird erkannt');
  }
  assert.match((await tool('secret_run', { command: 'ls', secrets: ['GIBTS_NICHT'] })).text, /gibt es nicht/);
  assert.match((await tool('secret_delete', { name: 'T_EINS' })).text, /gelöscht/);
  assert.ok(!(await tool('secret_list')).text.includes('T_EINS'));
  ok('Zeitlimit, unbekanntes Secret, Löschen');
  child.stdin.end();
  console.log('Alle Prüfungen bestanden.');
} finally {
  // Den Testschlüssel wieder aus dem Schlüsselspeicher nehmen.
  const account = `dir-${createHash('sha256').update(dir).digest('hex').slice(0, 16)}`;
  if (process.platform === 'darwin') spawnSync('/usr/bin/security', ['delete-generic-password', '-s', 'claude-tresor', '-a', account]);
  if (process.platform === 'linux') spawnSync('secret-tool', ['clear', 'service', 'claude-tresor', 'account', account]);
  rmSync(dir, { recursive: true, force: true });
}
