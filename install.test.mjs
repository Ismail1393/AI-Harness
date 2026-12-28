// Run: node --test install.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

let dir;
const install = (...a) =>
  spawnSync(process.execPath, [fileURLToPath(new URL('./install.mjs', import.meta.url)), '--dir', dir, ...a], {
    encoding: 'utf8',
  });
const settings = () => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'install '));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('only shows the plan without --write', () => {
  assert.match(install().stdout, /add .*reviews\.mjs/);
  assert.deepEqual(readdirSync(dir), []);
});
test('keeps existing settings and is safe to run twice', () => {
  const own = { matcher: 'Bash', hooks: [{ type: 'command', command: 'mine.sh' }] };
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ model: 'opus', hooks: { PreToolUse: [own], Stop: [] } }));
  assert.equal(install('--write').status, 0);
  assert.match(install('--write').stdout, /up to date/);
  const s = settings();
  assert.equal(s.model, 'opus');
  assert.deepEqual(s.hooks.PreToolUse[0], own);
  assert.equal(s.hooks.PreToolUse.length, 2);
  assert.equal(readdirSync(dir).filter((f) => f.includes('before-harness')).length, 1);
});
test('the installed hook runs', () => {
  install('--write');
  const [
    {
      hooks: [h],
    },
  ] = settings().hooks.PreToolUse;
  const r = spawnSync(h.command, h.args, {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr create' }, cwd: dir }),
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
});
test('never overwrites your own file or edits', () => {
  mkdirSync(join(dir, 'skills/pre-pr'), { recursive: true });
  writeFileSync(join(dir, 'skills/pre-pr/SKILL.md'), 'mine');
  assert.equal(install('--write').status, 1);
  assert.equal(existsSync(join(dir, 'harness')), false);
});
test('keeps your project list on update', () => {
  install('--write');
  writeFileSync(join(dir, 'harness/reviews.json'), '{"projects":[1]}');
  install('--write');
  assert.match(readFileSync(join(dir, 'harness/reviews.json'), 'utf8'), /1/);
});
test('stops on broken settings', () => {
  writeFileSync(join(dir, 'settings.json'), '{');
  assert.equal(install('--write').status, 1);
  assert.deepEqual(readdirSync(dir), ['settings.json']);
});
test('installs every skill and agent in the repo', () => {
  install('--write');
  for (const folder of ['skills', 'agents']) {
    const inRepo = readdirSync(new URL(`./${folder}`, import.meta.url)).sort();
    assert.deepEqual(readdirSync(join(dir, folder)).sort(), inRepo);
  }
});
