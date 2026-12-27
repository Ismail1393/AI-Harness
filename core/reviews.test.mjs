// Run: node --test core/reviews.test.mjs
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./reviews.mjs', import.meta.url));
let root, repo, other, config;
const git = (dir, ...a) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], {
    cwd: dir,
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();
const run = (dir, args, input = '') =>
  spawnSync(process.execPath, [script, ...args], {
    cwd: dir,
    input,
    encoding: 'utf8',
    env: { ...process.env, HARNESS_REVIEWS: config },
  });
const call = (tool_name, tool_input, cwd) => {
  const r = run(root, ['gate'], JSON.stringify({ tool_name, tool_input, cwd }));
  assert.ok([0, 2].includes(r.status), r.stderr);
  return r.status === 2 ? r.stderr : null;
};
const bash = (command, cwd = repo) => call('Bash', { command }, cwd);
const commit = (dir, text) => {
  writeFileSync(join(dir, 'file.txt'), text);
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', text);
};
const record = (dir, review, at = 'HEAD') => run(dir, ['record', git(dir, 'rev-parse', at), review, 'nothing found']);
const reviewAll = (dir) => {
  for (const r of ['first', 'team:second']) assert.equal(record(dir, r).status, 0);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'reviews-'));
  repo = join(root, 'my repo');
  other = join(root, 'other');
  config = join(root, 'reviews.json');
  for (const [dir, url] of [
    [repo, 'git@gitlab.example.com:Group/app.git'],
    [other, 'https://github.com/me/other'],
  ]) {
    mkdirSync(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'remote', 'add', 'origin', url);
    commit(dir, 'start');
  }
  writeFileSync(
    config,
    JSON.stringify({
      projects: [{ name: 'app', remote: 'https://gitlab.example.com/group/app', reviews: ['first', 'team:second'] }],
    }),
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('blocks until every review has run', () => {
  assert.match(bash('glab mr create -f'), /first, team:second haven't run/);
  record(repo, 'first');
  assert.match(bash('glab mr create -f'), /team:second hasn't run/);
  record(repo, 'team:second');
  assert.equal(bash('glab mr create -f'), null);
});
test('a code change needs new reviews, a reworded commit does not', () => {
  reviewAll(repo);
  git(repo, 'commit', '-q', '--amend', '-m', 'better words');
  assert.equal(bash('glab mr create'), null);
  commit(repo, 'more');
  assert.match(bash('glab mr create'), /haven't run/);
});
test('never blocks a project that is not listed, or a folder without git', () => {
  assert.equal(bash('gh pr create', other), null);
  assert.equal(bash('gh pr create', root), null);
});
test('never blocks when there is no list', () => {
  rmSync(config);
  assert.equal(bash('glab mr create'), null);
});
test('says so when the list is broken, and only when opening a request', () => {
  writeFileSync(config, '{');
  assert.match(bash('glab mr create'), /Can't read/);
  assert.equal(bash('ls'), null);
});

for (const command of [
  'gh pr create --fill',
  'gh pr new',
  'gh -R group/app pr create',
  'glab mr new',
  'cd . && glab mr create',
  'URL=$(gh pr create -f)',
  'X=1 gh pr create',
  'if gh pr create; then echo; fi',
  'bash -lc "glab mr create"',
  'timeout 60 glab mr create',
  'git push -o merge_request.create',
  'git push --push-option=merge_request.create origin HEAD',
  'glab api projects/1/merge_requests -X POST',
  'gh api repos/a/b/pulls -f title=x',
  'gh pr create --title "a; b" --body "$(cat <<\'EOF\'\nit\'s (here)\nEOF\n)"',
  '/opt/homebrew/bin/gh pr create',
  'npm test\ngh pr create \\\n  --fill',
])
  test(`sees: ${command.split('\n')[0]}`, () => assert.match(bash(command) ?? '', /haven't run/));
for (const command of [
  'gh pr list',
  'gh pr view 1',
  'glab mr list',
  'git push',
  'echo "gh pr create"',
  'git commit -m "fix gh pr create"',
  'gh pr create --help',
  'gh api repos/a/b/pulls',
  'gh api "repos/a/b/pulls?state=open"',
  'cat > notes <<EOF\ngh pr create\nEOF',
  '# gh pr create',
  'gh pr comment 1 --body "run gh pr create"',
  'gh api repos/a/b/pulls/3/comments -f body=x',
])
  test(`leaves alone: ${command.split('\n')[0]}`, () => assert.equal(bash(command), null));

test('sees the GitHub and GitLab tools', () => {
  assert.match(call('mcp__github__create_pull_request', { head: 'main' }, repo), /haven't run/);
  assert.match(call('mcp__gitlab__create_merge_request', { source_branch: 'main' }, repo), /haven't run/);
  assert.equal(call('mcp__github__create_pull_request_review', { body: 'x' }, other), null);
});
test('worktrees share the records and are checked one by one', () => {
  const tree = join(root, 'wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'feature', tree);
  reviewAll(tree);
  assert.equal(bash('glab mr create', tree), null);
  assert.equal(bash('glab mr create'), null); // same content
  commit(tree, 'feature work');
  assert.match(bash(`cd ${tree} && glab mr create`), /latest commit of/);
  assert.equal(bash('glab mr create'), null);
  reviewAll(tree);
  assert.equal(bash(`cd ${tree} && glab mr create`), null);
  assert.equal(bash('glab mr create -s feature'), null);
  commit(repo, 'main moved');
  assert.match(bash('glab mr create'), /haven't run/);
  assert.equal(bash('glab mr create -s feature'), null);
});
test('checks the folder the command goes to', () => {
  assert.match(bash('cd "my repo" && glab mr create', root), /haven't run/);
  assert.equal(bash(`cd ${other} && gh pr create`), null);
  assert.match(bash('git -C "my repo" push -o merge_request.create', root), /haven't run/);
});
test('checks the branch the request is for', () => {
  git(repo, 'branch', 'done');
  reviewAll(repo);
  commit(repo, 'later');
  assert.equal(bash('gh pr create --head me:done'), null);
  assert.match(bash('gh pr create -H nowhere'), /can't find the branch/);
  assert.equal(bash('git push -o merge_request.create origin done:refs/heads/done'), null);
});
test('refuses to commit and open in one command', () => {
  reviewAll(repo);
  assert.match(bash('git commit -qam x && git push && glab mr create'), /separate command/);
  assert.equal(bash('git push && glab mr create'), null);
});
test('a late record counts for the commit that was reviewed', () => {
  const old = git(repo, 'rev-parse', 'HEAD');
  commit(repo, 'fix');
  for (const r of ['first', 'team:second']) run(repo, ['record', old, r, 'found one']);
  assert.match(bash('glab mr create'), /haven't run/);
});
test('records only real reviews of committed code, with a result', () => {
  const head = git(repo, 'rev-parse', 'HEAD');
  assert.match(run(repo, ['record', head, 'frist', 'ok']).stderr, /isn't a review/);
  assert.match(run(repo, ['record', head, 'first']).stderr, /Usage/);
  writeFileSync(join(repo, 'file.txt'), 'dirty');
  assert.match(run(repo, ['record', head, 'first', 'ok']).stderr, /uncommitted/);
});
test('status shows what ran', () => {
  record(repo, 'first');
  const out = run(repo, ['status']).stdout;
  assert.match(out, /ran {5}first: nothing found/);
  assert.match(out, /TO RUN {2}team:second/);
  assert.match(run(other, ['status']).stdout, /isn't listed/);
});
