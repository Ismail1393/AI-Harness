// Stop hook: Claude can't finish while the repo's check fails.
// Usage: node check-before-done.mjs <folder> <command> [args...]
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const CHECK_TIMEOUT_MS = 280_000; // just under the hook's own 300 seconds
const hookInput = JSON.parse(readFileSync(0, 'utf8'));
const [folder, command, ...args] = process.argv.slice(2);
const root = process.env.CLAUDE_PROJECT_DIR ?? hookInput.cwd;
const isWholeRepo = folder === '.';
const lastRunFile = gitFile('check-before-done.json');

function git(gitArgs, env) {
  const options = { cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'ignore'] };
  return execFileSync('git', gitArgs, options).trim();
}

/** The path of a file inside this worktree's git folder. */
function gitFile(name) {
  return resolve(root, git(['rev-parse', '--git-path', name]));
}

/** An id for the folder's content as it is on disk, committed or not. */
function contentOnDisk() {
  // A copy of git's index, so the files someone staged stay as they are.
  const indexCopy = gitFile(`check-before-done.${process.pid}.index`);
  const env = { GIT_INDEX_FILE: indexCopy };
  try {
    if (existsSync(gitFile('index'))) copyFileSync(gitFile('index'), indexCopy);
    git(['add', '-A', '--', folder], env);
    return git(isWholeRepo ? ['write-tree'] : ['write-tree', `--prefix=${folder}/`], env);
  } finally {
    rmSync(indexCopy, { force: true });
  }
}

/** The same kind of id for the default branch, or null when it isn't known. */
function contentOnDefaultBranch() {
  try {
    return git(['rev-parse', isWholeRepo ? 'origin/HEAD^{tree}' : `origin/HEAD:${folder}`]);
  } catch {
    return null;
  }
}

function runCheck() {
  return spawnSync(command, args, {
    cwd: join(root, folder),
    encoding: 'utf8',
    timeout: CHECK_TIMEOUT_MS,
    maxBuffer: 1e8,
    shell: process.platform === 'win32',
  });
}

function endOfOutput(run) {
  const output = [run.stdout, run.stderr, run.error].filter(Boolean).join('');
  return output.trim().split('\n').slice(-40).join('\n').slice(-4000);
}

const readLastRun = () => (existsSync(lastRunFile) ? JSON.parse(readFileSync(lastRunFile, 'utf8')) : {});
const saveLastRun = (result) => writeFileSync(lastRunFile, JSON.stringify(result));
const answerClaude = (answer) => console.log(JSON.stringify(answer));

function main() {
  const content = contentOnDisk();
  const lastRun = readLastRun();
  if (content === lastRun.passed || content === contentOnDefaultBranch()) return;

  const claudeGaveUp = content === lastRun.failed && hookInput.stop_hook_active;
  if (claudeGaveUp) {
    const check = [command, ...args].join(' ');
    answerClaude({ systemMessage: `NOT DONE: "${check}" still fails and Claude made no further change.` });
    return;
  }

  const run = runCheck();
  if (run.status === 0) {
    saveLastRun({ passed: content });
    return;
  }
  saveLastRun({ failed: content });
  const instruction = "The check fails, so this isn't done. Fix the cause, not the check. If you can't, say what still fails.";
  answerClaude({ decision: 'block', reason: `${instruction}\n\n${endOfOutput(run)}` });
}

main();
