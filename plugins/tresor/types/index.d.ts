export type Item = { name: string; description: string; updated: string }

// Der geheime Wert steht bewusst nicht hier: Zustand kann die Sitzung überdauern.
export type Form = {
  name: string
  description: string
  note: string
  isError: boolean
  /** Name, dessen Ersetzen der nächste Klick bestätigt. */
  replace: string
  /** Zählt hoch, um die Felder zu leeren. */
  round: number
  items: Item[]
  /** Wo der Schlüssel liegt: dpapi, keychain, keyring oder file. */
  storage: string
}

declare module 'claude-code' {
  interface PluginState {
    tresor: { form: Shaped<Form> }
  }
}
