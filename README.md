# Tresor: secrets for Claude Code

**English** | [Deutsch](README.de.md)

Many tasks need a password, an API token or an SSH key. Paste it into the chat and it stays in the history. Tresor (German for "vault") fixes that: you enter the value once in a panel next to the chat, and it is stored encrypted on your machine. Claude only knows the name and description, yet can still use the secret in commands.

- **Entered in a panel:** the value does not go through the chat or to the model.
- **Approval before every use:** you see which secret is used, what for, which address it goes to and the exact command.
- **Redacted output:** if the value shows up in a command's output, Tresor replaces it with the name.
- **No cloud, no npm packages:** storage and encryption are local.

Works in Claude Code for VS Code and in the Claude desktop app (Code tab). The panels and messages are in German.

**Requirements:** Windows, macOS or Linux, Claude Code 2.1.345 or later, Node.js on the PATH. On Windows, Bash commands also need Git for Windows. On Linux, install `secret-tool` (package `libsecret-tools` on Debian and Ubuntu) so that the key goes into your keyring.

## Install

In a terminal:

```
claude plugin marketplace add OneAutumnSheath/claude-tresor
claude plugin install tresor@oneautumnsheath --scope user
```

Or in one step inside a Claude session in the terminal:

```
/plugin install tresor --marketplace OneAutumnSheath/claude-tresor
```

Or type `/plugins` in VS Code, add `OneAutumnSheath/claude-tresor` under Marketplaces and install `tresor` with "Install for you".

Then reload VS Code (`Ctrl+Shift+P`, on macOS `Cmd+Shift+P`, "Developer: Reload Window") and restart the desktop app. Both share the same installation.

### "Plugin couldn't be added" or "failed to load"?

Claude is usually too old. Run `claude update` in a terminal, update the VS Code extension and the desktop app, restart everything and install again. Tresor needs Claude Code 2.1.345 or later; `claude --version` shows yours. The desktop app ships its own Claude Code version, so `claude update` does not change it: update the app itself.

## Update

```
claude plugin marketplace update oneautumnsheath
claude plugin update tresor@oneautumnsheath
```

Then reload VS Code and restart the desktop app. Your stored secrets are kept.

## Use

- **Store:** `/tresor` or `/tresor CUSTOMER_API_TOKEN`. Claude also opens the panel itself when a secret is missing.
- **Use:** just describe the task, for example "Use CUSTOMER_API_TOKEN to list the invoices". An approval panel opens before every use. If the panel cannot open, Claude falls back to its built-in prompt.
- **Delete:** ask Claude to do it. You confirm this as well.

## How secrets are protected

- Values are stored encrypted in the folder `~/.claude-tresor` (`~` is your user folder) and can only be decrypted with your account on this machine. They are not synced or backed up, so keep the original in your password manager.
- Commands receive the secret as an environment variable. Output is redacted, including Base64, hex and URL-encoded forms.
- Claude's file and shell tools are blocked from the vault folder.

| System | Encryption | Where the key is kept |
|---|---|---|
| Windows | DPAPI | tied to your Windows account |
| macOS | AES-256-GCM | macOS Keychain |
| Linux with a keyring (GNOME, KDE) | AES-256-GCM | Secret Service |
| Linux without one, such as servers | AES-256-GCM | a file only your user can read; the panel tells you |

In the last case, anyone who copies the whole vault folder can decrypt it. That is comparable to an SSH key without a passphrase.

## Limits

- The value is visible while you type it. Claude's input field cannot mask it.
- An approved command can do anything with the secret, including sending it somewhere. Read it before you approve.
- Redaction and the folder block protect against accidents, not against intent. Any program running under your user account could decrypt the vault.

## Develop

```
cd plugins/tresor
node tests/server.mjs
claude plugin test .
claude plugin validate .
```

`tests/server.mjs` covers encryption, execution and redaction in a throwaway folder, `claude plugin test` covers the panels.

Claude always runs an installed copy. A change only takes effect once you raise the version in `plugins/tresor/.claude-plugin/plugin.json` and `plugins/tresor/server/index.mjs` and update the plugin.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). In short (the license text is what counts):

- **Allowed:** private and other noncommercial use, changing it and sharing it.
- **Not allowed:** commercial use, such as selling it or building a product for sale on top of it.
- **Credit required:** anyone who passes it on, changed or not, must include the license and this line:

> Required Notice: Copyright (c) 2026 Peter Stritzke / OneAutumnSheath (https://github.com/OneAutumnSheath/claude-tresor)

For commercial use, please ask me first.
