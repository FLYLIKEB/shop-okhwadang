const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

const original = '# fixture\r\nOTHER="keep $ & #"\r\nTOSS_CLIENT_KEY=old\r\nTOSS_SECRET_KEY=previous\r\n';
const inputs = {
  BACKEND_ENV_PRODUCTION: original.replace('old', 'base').replace('previous', 'baseline'),
  OKHWADANG_TOSS_CLIENT_KEY: 'test_gck_fixture',
  OKHWADANG_TOSS_SECRET_KEY: 'test_gsk_fixture',
};

function fixture(t, content = original) {
  const cwd = fs.mkdtempSync(join(tmpdir(), 'widget-test-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const file = join(cwd, '.env');
  fs.writeFileSync(file, content, { mode: 0o600 });
  function run(env = inputs, mode = 'apply') {
    const result = spawnSync(process.execPath, [join(__dirname, 'toss-env.cjs'), mode], { cwd, env });
    assert.ok(result.stdout.length === 0 && result.stderr.length === 0);
    return result.status;
  }
  return { cwd, file, run };
}

test('check is read only, apply preserves other bytes, backup and no-op rerun', (t) => {
  const { cwd, file, run } = fixture(t);
  assert.equal(run(inputs, 'check'), 0);
  assert.deepEqual(fs.readdirSync(cwd), ['.env']);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.equal(run(), 0);
  const expected = original.replace('old', inputs.OKHWADANG_TOSS_CLIENT_KEY)
    .replace('previous', inputs.OKHWADANG_TOSS_SECRET_KEY);
  assert.equal(fs.readFileSync(file, 'utf8'), expected);
  assert.equal(run(), 0);
  assert.deepEqual(fs.readdirSync(cwd).sort(), ['.env', '.env.backup']);
  assert.equal(fs.readFileSync(file + '.backup', 'utf8'), original);
  for (const path of [file, file + '.backup']) assert.equal(fs.statSync(path).mode & 0o777, 0o600);
});

for (const [name, overrides] of Object.entries({
  ...Object.fromEntries(Object.keys(inputs).map((key) => [key, { [key]: '' }])),
  drift: { BACKEND_ENV_PRODUCTION: original.replace('keep', 'changed') },
  duplicate: { BACKEND_ENV_PRODUCTION: original + 'OTHER=extra\n' },
  wrongKind: { OKHWADANG_TOSS_CLIENT_KEY: 'test_ck_fixture' },
  live: { OKHWADANG_TOSS_SECRET_KEY: 'live_gsk_fixture' },
  injection: { OKHWADANG_TOSS_SECRET_KEY: 'test_gsk_fixture\nOTHER=changed' },
})) {
  test('rejects ' + name + ' silently before writing', (t) => {
    const { cwd, file, run } = fixture(t);
    assert.equal(run({ ...inputs, ...overrides }), 1);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
    assert.deepEqual(fs.readdirSync(cwd), ['.env']);
  });
}

test('duplicate target or missing target cannot be silently repaired', (t) => {
  for (const text of [original + 'TOSS_SECRET_KEY=more', original.replace('TOSS_CLIENT_KEY=old', '')]) {
    const { file, run } = fixture(t, text);
    assert.equal(run(), 1);
    assert.equal(fs.readFileSync(file, 'utf8'), text);
  }
});

test('existing rollback copy cannot be overwritten', (t) => {
  const { file, run } = fixture(t);
  fs.writeFileSync(file + '.backup', 'protected');
  assert.equal(run(inputs, 'check'), 1);
  assert.equal(run(), 1);
  assert.equal(fs.readFileSync(file + '.backup', 'utf8'), 'protected');
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('refuses symlinks and ambiguous multiline input without writing', (t) => {
  const { file, run, cwd } = fixture(t);
  fs.renameSync(file, file + '.target');
  fs.symlinkSync(file + '.target', file);
  assert.equal(run(), 1);
  assert.equal(fs.readFileSync(file + '.target', 'utf8'), original);
  assert.deepEqual(fs.readdirSync(cwd).sort(), ['.env', '.env.target']);
  const multiline = original + 'NOTE="one\ntwo"\n';
  const other = fixture(t, multiline);
  assert.equal(other.run({ ...inputs, BACKEND_ENV_PRODUCTION: multiline }), 1);
  assert.equal(fs.readFileSync(other.file, 'utf8'), multiline);
});
