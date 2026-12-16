// Führt einen Befehl mit Secrets als Umgebungsvariablen aus.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 20 * 1024 * 1024;

const isWindows = process.platform === 'win32';
export const DEFAULT_SHELL = isWindows ? 'powershell' : 'bash';

const onPath = (exe) =>
  (process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, exe)).find((p) => existsSync(p));

function bashPath() {
  if (!isWindows) return onPath('bash') || '/bin/bash';
  // Nie einfach "bash" aus dem PATH: Das wäre unter Windows oft WSL.
  const git = onPath('git.exe');
  const found = [
    process.env.CLAUDE_CODE_GIT_BASH_PATH,
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'bin', 'bash.exe'),
    git && path.join(path.dirname(git), '..', 'bin', 'bash.exe'),
  ].find((p) => p && existsSync(p));
  if (!found) throw new Error('Git Bash nicht gefunden. Nutze shell "powershell".');
  return found;
}

function invocation(shell, command) {
  if (shell === 'bash') return [bashPath(), ['-c', command]];
  const script =
    "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=New-Object Text.UTF8Encoding($false); $OutputEncoding=[Console]::OutputEncoding\n" +
    `${command}\nif ($LASTEXITCODE) { exit $LASTEXITCODE }`;
  const pwsh = isWindows ? onPath('pwsh.exe') || 'powershell.exe' : onPath('pwsh');
  if (!pwsh) throw new Error('PowerShell ist nicht installiert. Nutze shell "bash".');
  return [pwsh, ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-Command', script]];
}

export function run({ command, shell, cwd, timeoutMs, values, signal }) {
  const [exe, args] = invocation(shell, command);
  const env = { ...process.env, ...values };
  // Git Bash würde Werte, die mit "/" beginnen, sonst in Windows-Pfade umschreiben.
  if (isWindows && shell === 'bash') env.MSYS2_ENV_CONV_EXCL = [process.env.MSYS2_ENV_CONV_EXCL, ...Object.keys(values)].filter(Boolean).join(';');
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd, env, windowsHide: true, detached: !isWindows, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = { stdout: [], stderr: [] };
    let bytes = 0;
    let stopped = null;
    const stop = (why) => {
      if (stopped) return;
      stopped = why;
      if (!isWindows) {
        // detached gibt dem Befehl eine eigene Prozessgruppe, so enden auch seine Kindprozesse.
        const kill = (sig) => {
          try {
            process.kill(-child.pid, sig);
          } catch {}
        };
        kill('SIGTERM');
        setTimeout(() => kill('SIGKILL'), 1000).unref();
        return;
      }
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
    };
    for (const s of ['stdout', 'stderr'])
      child[s].on('data', (d) => {
        bytes += d.length;
        if (bytes > MAX_BYTES) return stop('Ausgabe zu groß');
        chunks[s].push(d);
      });
    const timer = setTimeout(() => stop(`Zeitlimit von ${timeoutMs / 1000} s erreicht`), timeoutMs);
    const onAbort = () => stop('Aufruf wurde beendet');
    signal.addEventListener('abort', onAbort);
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    child.on('error', (e) => {
      done();
      reject(e);
    });
    child.on('close', (code) => {
      done();
      resolve({
        code,
        stopped,
        stdout: Buffer.concat(chunks.stdout).toString('utf8'),
        stderr: Buffer.concat(chunks.stderr).toString('utf8'),
      });
    });
  });
}
