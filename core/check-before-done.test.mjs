// Run: node --test core/check-before-done.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hook = fileURLToPath(new URL('./check-before-done.mjs', import.meta.url));
let root, repo;
const git = (...a) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], {
    cwd: repo,
    encoding: 'utf8',
    stdio: 'pipe',
  });
const write = (text) => writeFileSync(join(repo, 'app/file.txt'), text);
// The check passes unless the file says "broken", and counts its runs.
const check = `const fs=require('fs');fs.appendFileSync('../../runs','x');if(fs.readFileSync('file.txt','utf8').includes('broken')){console.error('found broken');process.exit(1)}`;
const runs = () => {
  try {
    return readFileSync(join(root, 'runs'), 'utf8').length;
  } catch {
    return 0;
  }
};
function stop(active = false) {
  const r = spawnSync(process.execPath, [hook, 'app', process.execPath, '-e', check], {
    input: JSON.stringify({ cwd: repo, stop_hook_active: active }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'done-'));
  repo = join(root, 'repo');
  const remote = join(root, 'remote.git');
  mkdirSync(join(repo, 'app'), { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  git('init', '-q', '-b', 'main');
  write('fine');
  git('add', '.');
  git('commit', '-qm', 'first');
  git('remote', 'add', 'origin', remote);
  git('push', '-q', 'origin', 'main');
  git('remote', 'set-head', 'origin', 'main');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('does nothing when no code changed', () => {
  assert.equal(stop(), null);
  assert.equal(runs(), 0);
});
test('ignores changes outside the folder', () => {
  writeFileSync(join(repo, 'notes.md'), 'broken');
  stop();
  assert.equal(runs(), 0);
});
test('blocks a failing change and shows why', () => {
  write('broken');
  const r = stop();
  assert.equal(r.decision, 'block');
  assert.match(r.reason, /found broken/);
});
test('blocks a failing change that was committed', () => {
  write('broken');
  git('commit', '-qam', 'x');
  assert.equal(stop().decision, 'block');
});
test('sees new files', () => {
  writeFileSync(join(repo, 'app/new.txt'), 'x');
  stop();
  assert.equal(runs(), 1);
});
test('passes once fixed, and does not run again until something changes', () => {
  write('broken');
  stop();
  write('better');
  assert.equal(stop(true), null);
  stop();
  assert.equal(runs(), 2);
});
test('lets Claude stop with a warning when it changed nothing since the last failure', () => {
  write('broken');
  stop();
  const r = stop(true);
  assert.equal(r.decision, undefined);
  assert.match(r.systemMessage, /NOT DONE/);
  assert.equal(runs(), 1);
});
test('blocks again on the next turn', () => {
  write('broken');
  stop();
  stop(true);
  assert.equal(stop().decision, 'block');
});
test('leaves the staged files alone', () => {
  write('staged');
  git('add', '.');
  write('later');
  const before = git('diff', '--cached');
  stop();
  assert.equal(git('diff', '--cached'), before);
});
