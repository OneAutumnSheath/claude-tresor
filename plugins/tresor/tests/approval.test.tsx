import { expect, test } from 'claude-code/testing'

const RUN = 'mcp__plugin_tresor_tresor__secret_run'
const COMMAND = 'curl https://10.0.0.5/api -H "X: $DEMO_TOKEN"'
const pane = (requestId: string) => ({
  plugin: 'tresor', component: 'Pane', requestId,
  props: { title: 'Freigabe', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
}) as const

type Setup = { surface?: 'vscode' | 'desktop'; press?: 'allow' | 'deny'; placed?: boolean; verdict?: 'ask' | 'deny' }

// Stellt Claude Code unter dem Plugin nach und zählt, was wirklich ausgeführt würde.
async function call($: any, on: any, { surface = 'vscode', press, placed = true, verdict = 'ask' }: Setup, input: Record<string, unknown> = {}) {
  const seen = { ran: [] as unknown[], texts: [] as string[], panes: 0 }
  let closed: unknown
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify({ ok: true, items: [{ name: 'DEMO_TOKEN', description: 'Demo', updated: '2026-01-01' }] }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('tool.check', () => ({ decision: verdict }))
  on('mcp.call', (_: unknown, e: unknown) => { seen.ran.push(e); return { value: { content: [{ type: 'text', text: 'Exit-Code 0' }] } } })
  on('ui.close', (_: unknown, e: { value?: unknown }) => { closed = e.value; return { value: undefined } })
  on('ui.open', async (_: unknown, e: { id: string }) => {
    seen.panes++
    if (!placed) return { value: { isPlaced: false, reason: 'no-surface' } }
    const ui = await $.ui.mount({ ...pane(e.id), surface })
    seen.texts = (await ui.findAll({ type: 'Text' })).map((t: { text: string }) => t.text)
    seen.texts.push(JSON.stringify(await ui.findAll({ type: 'Code' })))
    if (press) await ui.press({ key: press })
    await ui.unmount()
    return { value: { isPlaced: true, origin: { kind: 'person' }, value: closed } }
  })
  const answer = JSON.stringify(await $.tool.call({ tool: RUN, command: COMMAND, secrets: ['DEMO_TOKEN'], shell: 'bash', purpose: 'Liest die Liste', ...input }))
  // Claudes eigene Abfrage kann im Test niemand beantworten, sie endet deshalb mit diesem Satz.
  return { ...seen, answer, native: answer.includes('Permission to use') ? 1 : 0 }
}

for (const surface of ['vscode', 'desktop'] as const)
  test(`Erlauben führt genau den gezeigten Befehl aus (${surface})`, async ($, on) => {
    const r = await call($, on, { surface, press: 'allow' })
    const text = r.texts.join('\n')
    for (const part of ['Darf Claude DEMO_TOKEN verwenden?', 'Liest die Liste', '10.0.0.5', 'curl https://10.0.0.5/api']) expect(text).toContain(part)
    expect(r.ran.length).toBe(1)
    expect(JSON.stringify(r.ran[0])).toContain(JSON.stringify(COMMAND).slice(1, -1))
    expect(r.native).toBe(0)
    expect(r.answer).toContain('Exit-Code 0')
  })

test('Ablehnen führt nichts aus', async ($, on) => {
  const r = await call($, on, { press: 'deny' })
  expect([r.ran.length, r.native]).toEqual([0, 0])
  expect(r.answer).toContain('abgelehnt')
})

test('Panel einfach schließen führt nichts aus', async ($, on) => {
  const r = await call($, on, {})
  expect([r.ran.length, r.native]).toEqual([0, 0])
})

test('Ohne Panel fragt Claude selbst', async ($, on) => {
  const r = await call($, on, { placed: false })
  expect([r.ran.length, r.native]).toEqual([0, 1])
})

test('Sperrregel geht vor', async ($, on) => {
  const r = await call($, on, { verdict: 'deny' })
  expect([r.ran.length, r.native, r.panes]).toEqual([0, 1, 0])
})

test('Unsichtbare Zeichen werden gezeigt', async ($, on) => {
  const r = await call($, on, { press: 'deny' }, { command: 'echo a\u202Eb $DEMO_TOKEN' })
  expect(r.texts.join('\n')).toContain('u{202e}')
})

test('Ohne Angabe läuft und steht da die Shell des Rechners', async ($, on) => {
  const r = await call($, on, { press: 'allow' }, { shell: undefined })
  expect(r.texts.join('\n')).toContain('Bash')
  expect(JSON.stringify(r.ran[0])).toContain('"shell":"bash"')
})
