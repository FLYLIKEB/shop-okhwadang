// Run only in the backend directory. Never print parser errors or input data.
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { parseEnv } = require('node:util');

function requireSafe(condition) {
  if (!condition) throw new Error('unsafe input');
}

// Allow only unambiguous, single-line assignments. Preserve unrelated bytes.
function replacePair(text, pair) {
  const seen = new Set();
  const output = text.split('\n').map((line) => {
    if (/^\s*(?:#.*)?$/.test(line.trimEnd())) return line;
    const match = /^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=[ \t]*(.*)$/.exec(line.replace(/\r$/, ''));
    requireSafe(match && !seen.has(match[1]));
    const [, name, raw] = match;
    seen.add(name);
    requireSafe(/^(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60[^\x60]*\x60|[^"'\x60#]*?)\s*(?:#.*)?$/.test(raw));
    if (!Object.hasOwn(pair, name)) return line;
    return name + '=' + pair[name] + (line.endsWith('\r') ? '\r' : '');
  }).join('\n');
  const parsed = parseEnv(output);
  for (const [key, value] of Object.entries(pair)) requireSafe(seen.has(key) && parsed[key] === value);
  return output;
}

function main() {
  const mode = process.argv[2];
  requireSafe(mode === 'check' || mode === 'apply');
  const pair = {
    TOSS_CLIENT_KEY: process.env.OKHWADANG_TOSS_CLIENT_KEY,
    TOSS_SECRET_KEY: process.env.OKHWADANG_TOSS_SECRET_KEY,
  };
  requireSafe(/^test_gck_[a-zA-Z0-9_-]+$/.test(pair.TOSS_CLIENT_KEY));
  requireSafe(/^test_gsk_[a-zA-Z0-9_-]+$/.test(pair.TOSS_SECRET_KEY));
  const file = '.env';
  const stat = fs.lstatSync(file);
  requireSafe(stat.isFile() && stat.uid === process.getuid());
  const original = fs.readFileSync(file);
  const text = original.toString('utf8');
  requireSafe(Buffer.from(text).equals(original) && !text.includes('\0'));
  const next = replacePair(text, pair);
  const base = replacePair(process.env.BACKEND_ENV_PRODUCTION, pair);
  const normalize = (s) => s.replace(/\r\n/g, '\n').replace(/\n$/, '');
  requireSafe(normalize(base) === normalize(next));
  if (text === next) return;
  const backup = file + '.backup';
  requireSafe(!fs.lstatSync(backup, { throwIfNoEntry: false }));
  if (mode === 'check') return;

  const tmp = file + '.' + randomUUID() + '.local';
  const options = { flag: 'wx', mode: 0o600, flush: true };
  try {
    fs.writeFileSync(tmp, next, options);
    requireSafe(fs.readFileSync(tmp, 'utf8') === next);
    fs.writeFileSync(backup, original, options);
    requireSafe(fs.readFileSync(backup).equals(original));
    requireSafe(fs.lstatSync(file).ino === stat.ino && fs.readFileSync(file).equals(original));
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

try {
  main();
} catch {
  process.exitCode = 1;
}
