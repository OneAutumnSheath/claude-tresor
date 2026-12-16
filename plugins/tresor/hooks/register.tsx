import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Form, Item } from '../types'

const PANE = 'tresor'
const EMPTY: Form = { name: '', description: '', note: '', isError: false, replace: '', round: 0, items: [], storage: '' }
const form = atom({ plugin: 'tresor', key: 'form' } as const, EMPTY, { shape: 'form-2' })

// Was gerade getippt wird. Nur im Speicher dieses Moduls: Der Wert darf nie in $.state, und Schreiben
// in $.state würde das Formular bei jedem Tastendruck neu zeichnen.
const draft = { name: '', description: '', secret: '' }
let isSaving = false

const SERVER = 'plugin:tresor:tresor'
const RUN = 'mcp__plugin_tresor_tresor__secret_run'
const DELETE = 'mcp__plugin_tresor_tresor__secret_delete'

// Offene Freigaben, je eine mit eigenem Panel. Enthält nur, was Claude selbst geschickt hat, keine Werte.
type Approval = { kind: 'run' | 'delete'; secrets: Item[]; purpose: string; command: string; place: string; hosts: string[] }
const approvals = new Map<string, Approval>()
let approvalCount = 0

type Answer = { ok: boolean; items?: Item[]; storage?: string; shell?: string; exists?: boolean; error?: string }

async function panel($: EngineInterface, request: Record<string, unknown>): Promise<Answer> {
  try {
    const r = await $.process.run(['node', `${$.plugin.root}/server/panel.mjs`], { stdin: JSON.stringify(request) })
    return JSON.parse(r.stdout) as Answer
  } catch {
    return { ok: false, error: 'Der Tresor antwortet nicht. Ist Node.js installiert?' }
  }
}

// "Kunde API-Token" wird zu KUNDE_API_TOKEN.
const toName = (text: string) =>
  text
    .toUpperCase()
    .replace(/Ä/g, 'AE').replace(/Ö/g, 'OE').replace(/Ü/g, 'UE').replace(/ß/g, 'SS')
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^[_0-9]+|_+$/g, '')

async function prepare($: EngineInterface, name: string, description: string) {
  const r = await panel($, { action: 'list' })
  const items = r.items ?? []
  const old = items.find(i => i.name === name)
  Object.assign(draft, { name, description: description || old?.description || '', secret: '' })
  await update($, form, f => ({
    ...EMPTY,
    round: f.round + 1,
    name,
    description: draft.description,
    items,
    storage: r.storage ?? '',
    note: r.error ?? (old ? `${name} gibt es schon. Speichern ersetzt den bisherigen Wert.` : ''),
    isError: !!r.error,
    replace: old ? name : '',
  }))
}

async function save($: EngineInterface) {
  if (isSaving) return
  isSaving = true
  try {
    const f = await read($, form)
    const name = toName(draft.name)
    const fail = (note: string, replace = '') => update($, form, x => ({ ...x, note, isError: true, replace }))
    if (!name) return void (await fail('Bitte einen Namen eingeben.'))
    if (!draft.secret.trim()) return void (await fail('Bitte den geheimen Wert eingeben.', f.replace))
    const r = await panel($, { action: 'save', name, description: draft.description, value: draft.secret, replace: f.replace === name })
    if (r.exists) return void (await fail(`${name} gibt es schon. Noch einmal speichern ersetzt den bisherigen Wert.`, name))
    if (!r.ok) return void (await fail(r.error ?? 'Speichern fehlgeschlagen.', f.replace))
    Object.assign(draft, { name: '', description: '', secret: '' })
    await update($, form, x => ({ ...EMPTY, round: x.round + 1, storage: x.storage, items: r.items ?? [], note: `${name} ist gespeichert.` }))
    // Weckt einen wartenden secret_store-Aufruf.
    await $.ui.close({ id: PANE, value: { saved: name } })
    $.ui.toast(`Tresor: ${name} ist gespeichert.`)
  } finally {
    isSaving = false
  }
}

// Unsichtbare und richtungsändernde Zeichen sichtbar machen: Was im Panel steht, wird genau so ausgeführt.
const reveal = (text: string) =>
  text.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g, c =>
    c === '\r' ? '' : `\\u{${c.charCodeAt(0).toString(16)}}`)

// Nur eine Lesehilfe. Verbindlich ist der Befehl darunter.
function hostsIn(command: string): string[] {
  const found = [...command.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/(?:[^\s/'"@]*@)?([^\s/'"?#)]+)/gi), ...command.matchAll(/[\w.-]+@([\w-]+(?:\.[\w-]+)+)/g)]
  return [...new Set(found.map(m => m[1] ?? ''))].filter(Boolean)
}

/** true: freigegeben, false: abgelehnt, null: Panel nicht verfügbar. */
async function approve($: EngineInterface, approval: Approval): Promise<boolean | null> {
  const id = `tresor-freigabe-${++approvalCount}`
  approvals.set(id, approval)
  try {
    const r = await $.ui.open({ id, title: approval.kind === 'run' ? 'Freigabe' : 'Löschen', focus: true, wait: true })
    if (!r.isPlaced) {
      await $.ui.close({ id })
      return null
    }
    return (r.value as { approved?: unknown } | undefined)?.approved === true
  } finally {
    approvals.delete(id)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tresor',
      description: 'Secret hinterlegen und vorhandene ansehen',
      argumentHint: '[NAME]',
      immediate: true,
    })
    await $.tool.register({
      name: 'secret_store',
      title: 'Secret hinterlegen',
      description:
        'Öffnet neben dem Chat das Tresor-Panel, in dem der Nutzer den geheimen Wert selbst eingibt, und wartet darauf. Nie im Chat nach dem Wert fragen und ihn nie als Parameter übergeben. Gibt es den Namen schon, wird der Wert ersetzt.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'z. B. KUNDE_API_TOKEN (A-Z, 0-9, _)' },
          description: { type: 'string', description: 'Dienst, Host, Benutzername. Nicht geheim.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
      searchHint: 'passwort token api key secret hinterlegen speichern',
    })
    return next(e)
  })

  on('command.run', { command: 'tresor' }, async ($, e) => {
    await prepare($, toName(e.args ?? ''), '')
    const { isPlaced } = await $.ui.open({ id: PANE, title: 'Tresor', focus: true })
    return { text: isPlaced ? 'Tresor ist geöffnet.' : 'Das Tresor-Panel lässt sich in dieser Ansicht nicht öffnen.' }
  })

  // Öffnet nur ein leeres Formular, deshalb ohne Freigabeabfrage davor.
  on('tool.call', { tool: 'mcp__tresor__secret_store' }, async ($, e) => {
    const input = e as unknown as { name?: unknown; description?: unknown }
    const name = toName(String(input.name ?? ''))
    await prepare($, name, String(input.description ?? ''))
    const r = await $.ui.open({ id: PANE, title: 'Tresor', focus: true, wait: true })
    const saved = (r as { value?: { saved?: string } }).value?.saved
    const text = saved
      ? `${saved} ist gespeichert. Nutzung über secret_run.`
      : r.isPlaced
        ? 'Der Nutzer hat das Panel geschlossen, ohne zu speichern.'
        : 'Das Panel lässt sich hier nicht öffnen. Der Nutzer kann /tresor in VS Code oder Claude Code Desktop aufrufen.'
    return { result: text }
  })

  // Eigenes Freigabe-Panel statt Claudes Standardabfrage. Überall, wo es nicht aufgehen kann oder etwas
  // schiefgeht, läuft der Aufruf mit next(e) weiter, und dann fragt Claude selbst (siehe ASK im Server).
  on('tool.call', { tool: [RUN, DELETE] }, async ($, e, next) => {
    const { tool, tool_use_id: _, ...rest } = e as unknown as Record<string, unknown>
    const kind = tool === RUN ? 'run' : 'delete'
    const input: Record<string, unknown> =
      kind === 'run'
        ? { command: rest.command, secrets: rest.secrets, shell: rest.shell, cwd: rest.cwd, timeout_seconds: rest.timeout_seconds }
        : { name: rest.name }
    for (const k of Object.keys(input)) if (input[k] === undefined) delete input[k]

    // Sperrregeln des Nutzers oder der Organisation gehen vor.
    if ((await $.tool.check({ tool: String(tool), input })).decision === 'deny') return next(e)

    const names = (kind === 'run' ? (Array.isArray(rest.secrets) ? rest.secrets : []) : [rest.name]).map(String)
    const { items = [], shell = 'bash' } = await panel($, { action: 'list' })
    // Festschreiben, damit genau die Shell läuft, die im Panel steht.
    if (kind === 'run') input.shell = rest.shell ?? shell
    const secrets = names.map(n => items.find(i => i.name === n))
    const isKnown = secrets.length > 0 && secrets.every(s => s !== undefined)
    if (!isKnown || (kind === 'run' && typeof rest.command !== 'string'))
      return { deny: 'Secret oder Befehl fehlt. Mit secret_list nachsehen, fehlende Secrets mit secret_store anlegen.' }

    const answer = await approve($, {
      kind,
      secrets: secrets as Item[],
      purpose: typeof rest.purpose === 'string' ? reveal(rest.purpose).slice(0, 300) : '',
      command: reveal(String(rest.command ?? '')),
      place: `${input.shell === 'bash' ? 'Bash' : 'PowerShell'}, ${rest.cwd ? `Ordner ${reveal(String(rest.cwd))}` : 'im Projektordner'}`,
      hosts: hostsIn(String(rest.command ?? '')).map(reveal),
    })
    if (answer === null) return next(e)
    if (!answer) return { deny: 'Der Nutzer hat abgelehnt. Es ist nichts passiert. Nicht ungefragt wiederholen.' }
    const done = await $.mcp.call(SERVER, kind === 'run' ? 'secret_run' : 'secret_delete', input)
    return { result: done.content.map(c => ('text' in c ? String(c.text) : '')).join('\n') }
  })

  // Leitplanke: Der Tresor-Ordner ist für Claudes Datei- und Shell-Werkzeuge tabu.
  on('tool.call', { tool: ['Bash', 'PowerShell', 'Read', 'Edit', 'Write', 'NotebookEdit', 'Grep', 'Glob'] }, ($, e, next) => {
    const i = e as unknown as Record<string, unknown>
    const targets = [i.command, i.file_path, i.notebook_path, i.path, i.pattern, i.glob]
    return targets.some(t => typeof t === 'string' && /\.claude-tresor\b/i.test(t))
      ? { deny: 'Der Tresor-Ordner ist gesperrt. Secrets nur über secret_list, secret_store, secret_run und secret_delete nutzen.' }
      : next(e)
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'Der Schutz des Tresor-Ordners konnte nicht prüfen.' }))

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    const a = approvals.get(e.requestId)
    if (!a) return next(e)
    const { Box, Text, Button, Code } = $.ui.resolve(e)
    const answer = (approved: boolean) => $.ui.close({ id: e.requestId, value: { approved } })
    const names = a.secrets.map(s => s.name).join(' und ')
    return (
      <Box flexDirection="column" gap={2}>
        <Text size="heading" weight="semibold">
          {a.kind === 'run' ? `Darf Claude ${names} verwenden?` : `${names} endgültig löschen?`}
        </Text>
        {a.kind === 'delete' && <Text>Der gespeicherte Wert lässt sich danach nicht wiederherstellen.</Text>}
        {a.purpose !== '' && (
          <Box flexDirection="column">
            <Text size="caption" dimColor>Wofür, laut Claude</Text>
            <Text>{a.purpose}</Text>
          </Box>
        )}
        <Box flexDirection="column">
          <Text size="caption" dimColor>{a.secrets.length > 1 ? 'Secrets' : 'Secret'}</Text>
          {a.secrets.map(s => <Text>{s.name}{s.description ? `: ${s.description}` : ''}</Text>)}
        </Box>
        {a.hosts.length > 0 && (
          <Box flexDirection="column">
            <Text size="caption" dimColor>Adressen im Befehl</Text>
            {a.hosts.map(host => <Text weight="semibold">{host}</Text>)}
          </Box>
        )}
        {a.kind === 'run' && (
          <Box flexDirection="column" gap={1}>
            <Text size="caption" dimColor>Genauer Befehl ({a.place})</Text>
            <Code source={a.command} language={a.place.startsWith('Bash') ? 'bash' : 'powershell'} wrap="wrap" />
          </Box>
        )}
        <Box justifyContent="flex-end" gap={1}>
          <Button key="deny" label="Ablehnen" autoFocus onPress={() => answer(false)} />
          <Button key="allow" label={a.kind === 'run' ? 'Einmal erlauben' : 'Secret löschen'} variant="primary" onPress={() => answer(true)} />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Input, Button } = $.ui.resolve(e)
    const f = await read($, form)
    return (
      <Box flexDirection="column" gap={1}>
        <Text dimColor>Der Wert wird verschlüsselt auf diesem Rechner gespeichert und geht nicht an Claude.</Text>
        <Input key={`name-${f.round}`} label="Name" placeholder="KUNDE_API_TOKEN" value={f.name}
          onInput={v => { draft.name = v }} onSubmit={v => { draft.name = v; void save($) }} submitLabel="speichern" />
        <Input key={`description-${f.round}`} label="Beschreibung (sieht Claude)" placeholder="Dienst, Host, Benutzername" value={f.description}
          onInput={v => { draft.description = v }} onSubmit={v => { draft.description = v; void save($) }} submitLabel="speichern" />
        <Input key={`value-${f.round}`} label="Geheimer Wert" placeholder="Passwort, Token oder Schlüssel" rows={3}
          onInput={v => { draft.secret = v }} onSubmit={v => { draft.secret = v; void save($) }} submitLabel="speichern" />
        {f.storage === 'file' && (
          <Text color="warning">Hinweis: Auf diesem Rechner gibt es keinen Schlüsselspeicher. Der Schlüssel liegt deshalb in einer Datei, die nur dein Benutzer lesen darf. Wer den ganzen Tresor-Ordner kopiert, kann ihn entschlüsseln.</Text>
        )}
        {f.note !== '' && <Text color={f.isError ? 'error' : undefined}>{f.note}</Text>}
        <Box justifyContent="flex-end">
          <Button key="save" label={f.replace !== '' ? 'Wert ersetzen' : 'Speichern'} variant="primary" onPress={() => save($)} />
        </Box>
        <Text bold>Hinterlegt</Text>
        {f.items.length === 0 && <Text dimColor>Noch keine Secrets.</Text>}
        {f.items.map(i => (
          <Text>{i.name}{i.description ? `: ${i.description}` : ''}</Text>
        ))}
      </Box>
    )
  })
}
