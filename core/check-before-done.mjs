// Stop hook: Claude can't finish while the repo's check fails.
// Usage: node check-before-done.mjs <folder> <command> [args...]
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const input = JSON.parse(readFileSync(0, 'utf8'));
const [dir, command, ...args] = process.argv.slice(2);
const root = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;
const git = (a, env) => execFileSync('git', a, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const say = (o) => { console.log(JSON.stringify(o)); process.exit(0); };

const gitPath = (name) => resolve(root, git(['rev-parse', '--git-path', name]));
const stateFile = gitPath('check-before-done.json');
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
const save = (s) => writeFileSync(stateFile, JSON.stringify(s));

// A fingerprint of the folder as it is on disk, committed or not.
function fingerprint() {
  const index = gitPath(`check-before-done.${process.pid}.index`);
  try {
    if (existsSync(gitPath('index'))) copyFileSync(gitPath('index'), index);
    const env = { GIT_INDEX_FILE: index };
    git(['add', '-A', '--', dir], env);
    return git(['write-tree', ...(dir === '.' ? [] : [`--prefix=${dir}/`])], env);
  } finally { rmSync(index, { force: true }); }
}
// Nothing to check when the folder matches the default branch.
function onDefaultBranch(tree) {
  try { return git(['rev-parse', dir === '.' ? 'origin/HEAD^{tree}' : `origin/HEAD:${dir}`]) === tree; } catch { return false; }
}

const tree = fingerprint();
if (tree === state.passed || onDefaultBranch(tree)) process.exit(0);
if (tree === state.failed && input.stop_hook_active) {
  say({ systemMessage: `NOT DONE: "${[command, ...args].join(' ')}" still fails and Claude made no further change.` });
}

const run = spawnSync(command, args, { cwd: join(root, dir), encoding: 'utf8', timeout: 280_000, maxBuffer: 1e8, shell: process.platform === 'win32' });
if (run.status === 0) { save({ passed: tree }); process.exit(0); }
save({ failed: tree });
const output = `${run.stdout ?? ''}${run.stderr ?? ''}${run.error ?? ''}`.trim().split('\n').slice(-40).join('\n').slice(-4000);
say({ decision: 'block', reason: `The check fails, so this isn't done. Fix the cause, not the check. If you can't, say what still fails.\n\n${output}` });
