// MCP-Server über stdio, ohne Abhängigkeiten.
import { createInterface } from 'node:readline';
import { statSync } from 'node:fs';
import * as store from './store.mjs';
import { decrypt } from './crypto.mjs';
import { makeRedactor } from './redact.mjs';
import { DEFAULT_SHELL, run } from './run.mjs';

const VERSION = '0.3.2';
const MAX_OUTPUT = 30000;
const MAX_COMMAND = 8000;
// Claude fragt damit vor jedem Aufruf nach, auch im Auto-Modus und trotz Freigaberegeln.
// Normalerweise kommt hooks/register.tsx mit dem eigenen Panel zuvor, das hier ist der Rückfall.
const ASK = { 'anthropic/requiresUserInteraction': true };

const name = { type: 'string', description: 'Name des Secrets, z. B. KUNDE_API_TOKEN (A-Z, 0-9, _)' };
const TOOLS = [
  {
    name: 'secret_list',
    description: 'Listet hinterlegte Secrets mit Name und Beschreibung. Werte werden nie zurückgegeben.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { title: 'Secrets auflisten', readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'secret_run',
    description:
      'Führt einen Befehl aus und stellt die genannten Secrets als gleichnamige Umgebungsvariablen bereit (PowerShell: $env:NAME, Bash: "$NAME"). Der Nutzer bestätigt jeden Aufruf. Werte werden in der Ausgabe geschwärzt. Den Wert nie ausgeben, umkodieren oder in Dateien schreiben.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Befehl, der die Umgebungsvariablen nutzt' },
        purpose: { type: 'string', description: 'Ein kurzer Satz für den Nutzer: was der Befehl erreicht und ob er etwas ändert' },
        secrets: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Nur die Secrets, die der Befehl braucht' },
        shell: { type: 'string', enum: ['powershell', 'bash'], description: `Standard auf diesem Rechner: ${DEFAULT_SHELL}. Unter Windows ist bash die Git Bash.` },
        cwd: { type: 'string', description: 'Arbeitsverzeichnis, absoluter Pfad' },
        timeout_seconds: { type: 'integer', minimum: 1, maximum: 600, description: 'Standard: 120' },
      },
      required: ['command', 'secrets', 'purpose'],
      additionalProperties: false,
    },
    annotations: { title: 'Befehl mit Secrets ausführen', readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    _meta: ASK,
  },
  {
    name: 'secret_delete',
    description: 'Löscht ein Secret endgültig, nach Bestätigung des Nutzers.',
    inputSchema: { type: 'object', properties: { name }, required: ['name'], additionalProperties: false },
    annotations: { title: 'Secret löschen', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    _meta: ASK,
  },
];

const need = (n) => {
  const s = store.get(n);
  if (!s) throw new Error(`Secret ${n} gibt es nicht. Mit secret_list nachsehen oder mit secret_store anlegen.`);
  return s;
};

const handlers = {
  async secret_list() {
    const all = store.list();
    if (!all.length) return 'Der Tresor ist leer. Mit secret_store ein Secret anlegen.';
    return all
      .map((s) => `${s.name}: ${s.description || '(keine Beschreibung)'} [geändert ${s.updated.slice(0, 10)}]`)
      .join('\n');
  },

  async secret_run({ command, secrets, shell = DEFAULT_SHELL, cwd, timeout_seconds = 120 }, signal) {
    if (typeof command !== 'string' || !command.trim()) throw new Error('command fehlt.');
    if (command.length > MAX_COMMAND) throw new Error(`Befehl zu lang (max. ${MAX_COMMAND} Zeichen). Längeres in eine Skriptdatei auslagern.`);
    if (!Array.isArray(secrets) || !secrets.length) throw new Error('secrets fehlt. Für Befehle ohne Secret die normale Shell nutzen.');
    if (!['powershell', 'bash'].includes(shell)) throw new Error('shell muss powershell oder bash sein.');
    if (!Number.isInteger(timeout_seconds) || timeout_seconds < 1 || timeout_seconds > 600) throw new Error('timeout_seconds: 1 bis 600.');
    const dir = cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Verzeichnis nicht gefunden: ${dir}`);

    const entries = [...new Set(secrets)].map(need);
    const values = Object.fromEntries(await Promise.all(entries.map(async (e) => [e.name, await decrypt(e.blob, e.name)])));
    if (signal.aborted) return { text: 'Aufruf wurde beendet, nichts ausgeführt.', isError: true };
    const redact = makeRedactor(values);
    let r;
    try {
      r = await run({ command, shell, cwd: dir, timeoutMs: timeout_seconds * 1000, values, signal });
    } catch (e) {
      throw new Error(redact(e.message));
    }
    // Erst schwärzen, dann kürzen: Ein angeschnittener Wert würde sonst nicht erkannt.
    const cut = (t) => {
      const s = redact(t).trimEnd();
      return s.length <= MAX_OUTPUT ? s : `${s.slice(0, MAX_OUTPUT / 2)}\n[... ${s.length - MAX_OUTPUT} Zeichen gekürzt ...]\n${s.slice(-MAX_OUTPUT / 2)}`;
    };
    const out = [r.stopped ? `Abgebrochen: ${r.stopped}` : `Exit-Code ${r.code}`];
    if (r.stdout.trim()) out.push(cut(r.stdout));
    if (r.stderr.trim()) out.push(`[stderr]\n${cut(r.stderr)}`);
    return { text: out.join('\n'), isError: !!r.stopped || r.code !== 0 };
  },

  async secret_delete({ name }) {
    need(name);
    store.remove(name);
    return `${name} ist gelöscht.`;
  },
};

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const running = new Map();

async function callTool(id, params) {
  const handler = Object.hasOwn(handlers, params?.name ?? '') ? handlers[params.name] : null;
  if (!handler) return send({ id, error: { code: -32602, message: 'Unbekanntes Werkzeug' } });
  const ctl = new AbortController();
  running.set(id, ctl);
  try {
    const r = await handler(params.arguments ?? {}, ctl.signal);
    const { text, isError = false } = typeof r === 'string' ? { text: r } : r;
    send({ id, result: { content: [{ type: 'text', text }], isError } });
  } catch (e) {
    send({ id, result: { content: [{ type: 'text', text: `Fehler: ${e.message}` }], isError: true } });
  } finally {
    running.delete(id);
  }
}

createInterface({ input: process.stdin })
  .on('line', (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.method === 'notifications/cancelled') return running.get(m.params?.requestId)?.abort();
    if (m.id === undefined || !m.method) return;
    if (m.method === 'initialize')
      return send({
        id: m.id,
        result: {
          protocolVersion: m.params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'tresor', version: VERSION },
          instructions:
            'Lokaler Secret-Tresor. Braucht eine Aufgabe ein Passwort, Token oder einen Schlüssel: erst secret_list; fehlt es, secret_store (der Nutzer gibt den Wert im Tresor-Panel ein); dann secret_run. Nie im Chat nach Werten fragen.',
        },
      });
    if (m.method === 'ping') return send({ id: m.id, result: {} });
    if (m.method === 'tools/list') return send({ id: m.id, result: { tools: TOOLS } });
    if (m.method === 'tools/call') return void callTool(m.id, m.params);
    send({ id: m.id, error: { code: -32601, message: 'Methode nicht unterstützt' } });
  })
  .on('close', () => {
    // Sitzung zu Ende: laufende Befehle mitbeenden.
    for (const c of running.values()) c.abort();
    setTimeout(() => process.exit(0), running.size ? 1500 : 0);
  });
