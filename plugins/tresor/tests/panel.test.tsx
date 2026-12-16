import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'tresor', component: 'Pane', requestId: 'tresor',
  props: { title: 'Tresor', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

for (const surface of ['vscode', 'desktop'] as const)
  test(`Eingabe, Fehler, Ersetzen und Leeren (${surface})`, async ($, on) => {
    const requests: Record<string, unknown>[] = []
    const argv: string[] = []
    const writes: string[] = []
    let closed: unknown
    on('process.run', (_, e) => {
      const request = JSON.parse(e.init?.stdin ?? '{}')
      requests.push(request)
      argv.push(e.argv.join(' '))
      const items = [{ name: 'KUNDE_API_TOKEN', description: 'Test', updated: '2026-01-01' }]
      const answer = request.replace ? { ok: true, items } : { ok: false, exists: true }
      return { value: { exitCode: 0, stdout: JSON.stringify(answer), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    on('state.set', (_, e, next) => { writes.push(JSON.stringify(e)); return next(e) })
    on('ui.close', (_, e) => { closed = (e as { value?: unknown }).value; return { value: undefined } })
    on('ui.toast', () => ({ value: undefined }))

    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'save' })
    expect(await ui.find({ type: 'Text', text: /Bitte einen Namen/ })).toBeDefined()
    await ui.input({ key: 'name-0', text: 'Kunde API-Token', kind: 'change' })
    await ui.press({ key: 'save' })
    expect(await ui.find({ type: 'Text', text: /Bitte den geheimen Wert/ })).toBeDefined()
    expect(requests.length).toBe(0)

    await ui.input({ key: 'value-0', text: 'streng-geheim-1', kind: 'change' })
    await ui.press({ key: 'save' })
    expect(await ui.find({ type: 'Text', text: /gibt es schon/ })).toBeDefined()
    expect(requests.map(r => r.replace)).toEqual([false])
    await ui.press({ key: 'save' })
    expect(requests.at(-1)).toEqual({ action: 'save', name: 'KUNDE_API_TOKEN', description: '', value: 'streng-geheim-1', replace: true })
    expect(closed).toEqual({ saved: 'KUNDE_API_TOKEN' })
    expect(await ui.find({ key: 'value-1' })).toBeDefined()
    expect(writes.join().includes('geheim-1')).toBe(false)
    expect(argv.join().includes('geheim-1')).toBe(false)
    await ui.unmount()
  })

test('Tresor-Ordner ist gesperrt, anderes läuft', async ($, on) => {
  on('tool.call', () => ({ result: 'lief' }))
  expect(JSON.stringify(await $.tool.call({ tool: 'Bash', command: 'cat ~/.claude-tresor/A.json' }))).toContain('gesperrt')
  expect(JSON.stringify(await $.tool.call({ tool: 'Bash', command: 'ls' }))).toContain('lief')
})
