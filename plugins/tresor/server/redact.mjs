// Schwärzt Secret-Werte und ihre üblichen Kodierungen in Ausgaben.
// Schutz gegen Versehen, nicht gegen Absicht: Wer den Wert rückwärts ausgibt, umgeht das.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function base64Cores(buf) {
  // Steckt der Wert mitten in einem Base64-Text (z. B. "user:passwort" bei Basic Auth), hängt die Kodierung
  // von der Position modulo 3 ab. Je Position der Teil, der nur vom Wert selbst bestimmt ist.
  const out = [];
  for (let shift = 0; shift < 3; shift++) {
    const b64 = Buffer.concat([Buffer.alloc(shift), buf]).toString('base64').replace(/=+$/, '');
    const start = shift === 0 ? 0 : shift + 1;
    const end = (shift + buf.length) % 3 === 0 ? b64.length : b64.length - 1;
    out.push(b64.slice(start, end));
  }
  return out;
}

function patterns(value) {
  const plain = new Set();
  const encoded = new Map(); // Muster -> Groß/Klein egal?
  const whole = new Set([value, value.trim()]);
  for (const v of new Set([...whole, ...value.split(/\r?\n/).map((l) => l.trim())])) {
    // Kopfzeilen wie "-----BEGIN ... KEY-----" sind nicht geheim, kurze Zeilenreste träfen harmlosen Text.
    if (/^-----(BEGIN|END) [A-Z0-9 ]+-----$/.test(v)) continue;
    if (v.length < (whole.has(v) ? 4 : 8)) continue;
    plain.add(v);
    plain.add(JSON.stringify(v).slice(1, -1));
    plain.add(v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'));
    const url = encodeURIComponent(v);
    encoded.set(esc(url), true);
    encoded.set(esc(url.replace(/%20/g, '+')), true);
    const buf = Buffer.from(v, 'utf8');
    encoded.set(buf.toString('hex'), true);
    for (const b of [...base64Cores(buf), ...base64Cores(Buffer.from(v, 'utf16le'))]) {
      if (b.length < 5) continue;
      // Standard- und URL-Variante von Base64, auch mit Zeilenumbrüchen alle 64 oder 76 Zeichen.
      encoded.set([...b].map((c) => (c === '+' ? '[+-]' : c === '/' ? '[/_]' : c)).join('(?:\\r?\\n)?'), false);
    }
  }
  return [
    // Fremde Codepages machen aus Umlauten andere Zeichen: Nicht-ASCII darf deshalb abweichen.
    ...[...plain].map((s) => ({ src: esc(s).replace(/[^\x00-\x7F]+/g, (m) => `[^\\x00-\\x7F]{1,${m.length * 4}}`), flags: 'g' })),
    ...[...encoded].map(([src, anyCase]) => ({ src, flags: anyCase ? 'gi' : 'g' })),
  ];
}

export function makeRedactor(values) {
  const list = Object.entries(values)
    .flatMap(([name, value]) => patterns(value).map((p) => ({ ...p, name })))
    .sort((a, b) => b.src.length - a.src.length)
    .map((p) => ({ re: new RegExp(p.src, p.flags), name: p.name }));
  return (text) => {
    let t = text.replace(/\0/g, ''); // UTF-16-Ausgabe, z. B. von wsl.exe
    for (const { re, name } of list) t = t.replace(re, () => `[${name} geschwärzt]`);
    return t;
  };
}
