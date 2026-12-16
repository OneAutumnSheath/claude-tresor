// Gegenstelle des Panels: liest eine Anfrage als JSON von stdin, antwortet als JSON.
import * as store from './store.mjs';
import { encrypt, storage } from './crypto.mjs';
import { DEFAULT_SHELL } from './run.mjs';

const summary = () => store.list().map(({ name, description, updated }) => ({ name, description, updated }));

async function handle({ action, name, description = '', value, replace }) {
  if (action === 'list') return { ok: true, items: summary(), storage: await storage(), shell: DEFAULT_SHELL };
  store.checkName(name);
  // Schlüsseldateien: Unix-Zeilenenden und genau ein Umbruch am Ende, sonst lehnt OpenSSH sie ab.
  let v = String(value ?? '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
  if (v.includes('\n')) v += '\n';
  if (v.trim().length < 4) throw new Error('Der Wert braucht mindestens 4 Zeichen, sonst lässt er sich in Ausgaben nicht zuverlässig schwärzen.');
  const old = store.get(name);
  if (old && !replace) return { ok: false, exists: true };
  const now = new Date().toISOString();
  store.put({ v: 1, name, description: String(description).replace(/\s+/g, ' ').trim().slice(0, 300), created: old?.created ?? now, updated: now, blob: await encrypt(v, name) });
  return { ok: true, items: summary() };
}

let raw = '';
for await (const d of process.stdin.setEncoding('utf8')) raw += d;
let answer;
try {
  answer = await handle(JSON.parse(raw));
} catch (e) {
  // Bei kaputtem JSON stünde ein Stück der Eingabe in der Meldung, also auch vom Wert.
  answer = { ok: false, error: e instanceof SyntaxError ? 'Ungültige Anfrage.' : e.message };
}
process.stdout.write(JSON.stringify(answer));
