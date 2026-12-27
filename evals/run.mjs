// Measures Claude on past work, with and without the harness.
//   node evals/run.mjs <repo> --validate                  graders fail before each fix and pass after it (no Claude)
//   node evals/run.mjs <repo> --arm none|harness [--runs 3] [--only id] [--holdout] [--model m]
// The tasks are read from <repo>/evals, or the folder given with --suite. The README explains their format.
// Real runs use your Claude plan. Results are added to evals/results.jsonl.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    validate: { type: 'boolean' },
    arm: { type: 'string' },
    runs: { type: 'string', default: '3' },
    only: { type: 'string' },
    holdout: { type: 'boolean' },
    model: { type: 'string', default: 'opus' },
    suite: { type: 'string' },
    claude: { type: 'string', default: 'claude' },
  },
});
const isUsable = positionals[0] && (options.validate || ['none', 'harness'].includes(options.arm));
if (!isUsable) {
  console.error('Usage: see the top of evals/run.mjs');
  process.exit(1);
}

const repo = resolve(positionals[0]);
const suite = resolve(options.suite ?? join(repo, 'evals'));
const harness = resolve(import.meta.dirname, '..');
const resultsFile = join(import.meta.dirname, 'results.jsonl');
const { app, tasks, holdout = [] } = JSON.parse(readFileSync(join(suite, 'tasks.json'), 'utf8'));

function run(command, args, cwd) {
  return execFileSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 1e8 });
}

function copyIfPresent(from, to) {
  if (existsSync(from)) cpSync(from, to, { recursive: true });
}

// ---- Preparing a copy of the project ----

/** A copy of the repo at one commit, with no history, so the later fix can't be looked up. */
function checkout(commit) {
  const dir = mkdtempSync(join(tmpdir(), 'eval-'));
  const archive = execFileSync('git', ['archive', commit], { cwd: repo, maxBuffer: 1e9 });
  execFileSync('tar', ['-x', '-C', dir], { input: archive });
  installPackages(dir);
  return dir;
}

/** Runs npm ci once per lockfile, and copies the result after that. */
function installPackages(dir) {
  const lockfileHash = run('git', ['hash-object', join(dir, app, 'package-lock.json')], dir).trim();
  const cache = join(tmpdir(), `eval-modules-${lockfileHash}`);
  const modules = join(dir, app, 'node_modules');
  const copyOptions = { recursive: true, verbatimSymlinks: true };

  if (existsSync(cache)) {
    cpSync(cache, modules, copyOptions);
  } else {
    run('npm', ['ci', '--no-audit', '--no-fund'], join(dir, app));
    cpSync(modules, cache, copyOptions);
  }
}

/** Puts the shared rules and skills, then the setup now in the repo, on top of the old commit. */
function addHarness(dir) {
  cpSync(join(harness, 'core/rules.md'), join(dir, '.claude/rules/harness.md'));
  for (const skill of ['edge-cases', 'check-work']) {
    cpSync(join(harness, 'skills', skill), join(dir, '.claude/skills', skill), { recursive: true });
  }
  for (const path of ['.claude/hooks', '.claude/settings.json', '.claude/rules', 'CLAUDE.md']) {
    copyIfPresent(join(repo, path), join(dir, path));
  }

  const { scripts } = JSON.parse(readFileSync(join(repo, app, 'package.json'), 'utf8'));
  for (const name of ['typecheck', 'test', 'check']) {
    run('npm', ['pkg', 'set', `scripts.${name}=${scripts[name]}`], join(dir, app));
  }
  copyIfPresent(join(repo, app, 'tests/alias.mjs'), join(dir, app, 'tests/alias.mjs'));

  // The old commit has lint errors of its own, which would fail the check whatever Claude does.
  spawnSync('npx', ['eslint', '--suppress-all'], { cwd: join(dir, app) });
}

function startHistory(dir) {
  run('git', ['init', '-q', '-b', 'main'], dir);
  run('git', ['add', '-A'], dir);
  run('git', ['-c', 'user.name=eval', '-c', 'user.email=eval@example.com', 'commit', '-qm', 'start'], dir);
}

// ---- Grading ----

/** Runs the hidden test and returns whether it passed and the names of the tests that failed. */
function grade(dir, taskId) {
  const tests = join(dir, app, 'tests');
  const gradeFile = join(tests, 'hidden-grade.test.ts');
  const aliasFile = join(tests, 'hidden-alias.mjs'); // optional: resolves the app's import aliases
  mkdirSync(tests, { recursive: true });
  cpSync(join(suite, taskId, 'grade.test.ts'), gradeFile);
  copyIfPresent(join(suite, 'alias.mjs'), aliasFile);

  const aliasArgs = existsSync(aliasFile) ? ['--import', aliasFile] : [];
  const args = [...aliasArgs, '--test', '--test-reporter=tap', gradeFile];
  const result = spawnSync(process.execPath, args, { cwd: join(dir, app), encoding: 'utf8' });
  rmSync(gradeFile);
  rmSync(aliasFile, { force: true });

  const failures = result.stdout.matchAll(/^\s*not ok \d+ - (.+)$/gm);
  return { passed: result.status === 0, failed: Array.from(failures, (match) => match[1]) };
}

/** Checks that a task's test really tells the commits apart. Returns whether it does. */
function validate(task) {
  const shouldPass = { base: false, missed: false, fix: true };
  const notes = [];
  let isValid = true;

  for (const [name, expected] of Object.entries(shouldPass)) {
    if (!task[name]) continue; // only past features have a "missed" commit
    const dir = checkout(task[name]);
    const { passed, failed } = grade(dir, task.id);
    rmSync(dir, { recursive: true, force: true });

    if (passed !== expected) isValid = false;
    notes.push(passed ? `${name} passes` : `${name} fails (${failed.join('; ')})`);
  }
  console.log(`${isValid ? 'ok ' : 'BAD'} ${task.id}: ${notes.join(', ')}`);
  return isValid;
}

// ---- Running Claude ----

function askClaude(prompt, dir) {
  const allowedTools = ['Bash(npm run *)', 'Bash(npm test *)', 'Bash(npx tsc *)', 'Bash(npx eslint *)', 'Bash(node --test *)'];
  if (options.arm === 'harness') allowedTools.push('Skill');

  const args = [
    '-p', prompt,
    '--output-format', 'json',
    '--model', options.model,
    '--setting-sources', 'project', // leaves out your own ~/.claude, so both arms start equal
    '--permission-mode', 'acceptEdits',
    '--allowedTools', ...allowedTools,
    '--max-turns', '60',
  ];
  const result = spawnSync(options.claude, args, {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    maxBuffer: 1e8,
    timeout: 20 * 60_000,
    env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
  });
  try {
    return JSON.parse(result.stdout);
  } catch {
    return { is_error: true, result: result.stderr || result.error?.message || 'no output' };
  }
}

/** Gives Claude one task, saves the graded result, and returns whether Claude finished. */
function runTask(task, runNumber) {
  const label = `${task.id} #${runNumber}`;
  const dir = checkout(task.base);
  if (options.arm === 'harness') addHarness(dir);
  startHistory(dir);

  const startedAt = Date.now();
  const answer = askClaude(task.prompt, dir);
  const seconds = Math.round((Date.now() - startedAt) / 1000);

  const usage = answer.usage ?? {};
  const finished = Boolean(answer.usage) && !answer.is_error;
  if (!finished) console.error(`${label}: Claude didn't finish: ${answer.result}`);
  if (!usage.output_tokens) {
    console.error('Claude never started, so the other runs would fail too.');
    process.exit(1);
  }

  const { passed, failed } = grade(dir, task.id);
  const changedFiles = run('git', ['status', '--porcelain', '-uall'], dir);
  const row = {
    date: new Date().toISOString(),
    task: task.id,
    arm: options.arm,
    run: runNumber,
    model: options.model,
    finished,
    passed,
    failed,
    addedTest: /tests\/|\.test\./.test(changedFiles),
    turns: answer.num_turns,
    input: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    output: usage.output_tokens,
    costUsd: answer.total_cost_usd,
    seconds,
  };
  appendFileSync(resultsFile, `${JSON.stringify(row)}\n`);
  rmSync(dir, { recursive: true, force: true });

  const notes = [`${row.input + row.output} tokens`, `${seconds}s`];
  if (failed.length) notes.push(`missed: ${failed.join('; ')}`);
  if (row.addedTest) notes.push('added a test');
  console.log(`${passed ? 'pass' : 'FAIL'} ${label} ${notes.join(', ')}`);
  return finished;
}

// ---- Start ----

function chooseTasks() {
  let chosen = options.holdout ? holdout : tasks;
  if (options.validate) chosen = [...tasks, ...holdout];
  return options.only ? chosen.filter((task) => task.id === options.only) : chosen;
}

let allGood = true;
for (const task of chooseTasks()) {
  if (options.validate) {
    allGood = validate(task) && allGood;
    continue;
  }
  for (let runNumber = 1; runNumber <= Number(options.runs); runNumber++) {
    allGood = runTask(task, runNumber) && allGood;
  }
}
process.exit(allGood ? 0 : 1);
