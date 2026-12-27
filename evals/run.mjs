// Measures Claude on past bugs, with and without the harness.
//   node evals/run.mjs <repo> --validate                  graders fail before each fix and pass after it (no Claude)
//   node evals/run.mjs <repo> --arm none|harness [--runs 3] [--only id] [--holdout] [--model m]
// The tasks are read from <repo>/evals, or the folder given with --suite. Real runs use your Claude plan. Results are added to evals/results.jsonl.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values: opt, positionals: [repoArg] } = parseArgs({ allowPositionals: true, options: {
  validate: { type: 'boolean' }, arm: { type: 'string' }, runs: { type: 'string', default: '3' }, only: { type: 'string' },
  holdout: { type: 'boolean' }, model: { type: 'string', default: 'opus' }, suite: { type: 'string' }, claude: { type: 'string', default: 'claude' },
} });
if (!repoArg || (!opt.validate && !['none', 'harness'].includes(opt.arm))) { console.error('Usage: see the top of evals/run.mjs'); process.exit(1); }
const repo = resolve(repoArg), here = import.meta.dirname, suite = resolve(opt.suite ?? join(repo, 'evals'));
const { app, tasks, holdout } = JSON.parse(readFileSync(join(suite, 'tasks.json'), 'utf8'));
const chosen = (opt.validate ? [...tasks, ...(holdout ?? [])] : opt.holdout ? holdout ?? [] : tasks).filter((t) => !opt.only || t.id === opt.only);
const sh = (cmd, args, cwd, stdio = 'pipe') => execFileSync(cmd, args, { cwd, stdio, encoding: 'utf8', maxBuffer: 1e8 });

// A copy of the repo at one commit, with no history, so the later fix can't be looked up.
function checkout(commit) {
  const dir = mkdtempSync(join(tmpdir(), 'eval-'));
  const tar = execFileSync('git', ['archive', commit], { cwd: repo, maxBuffer: 1e9 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  return dir;
}
function grade(dir, id) {
  const file = join(dir, app, 'tests/hidden-grade.test.ts');
  mkdirSync(join(dir, app, 'tests'), { recursive: true });
  cpSync(join(suite, id, 'grade.test.ts'), file);
  const alias = join(dir, app, 'tests/hidden-alias.mjs');
  const hasAlias = existsSync(join(suite, 'alias.mjs')); // optional: resolves the app's import aliases
  if (hasAlias) cpSync(join(suite, 'alias.mjs'), alias);
  const r = spawnSync(process.execPath, [...(hasAlias ? ['--import', alias] : []), '--test', file], { cwd: join(dir, app), encoding: 'utf8' });
  rmSync(file); rmSync(alias, { force: true });
  return r.status === 0;
}
// npm ci once per lockfile.
function install(dir) {
  const hash = sh('git', ['hash-object', join(dir, app, 'package-lock.json')], dir).trim();
  const cache = join(tmpdir(), `eval-modules-${hash}`);
  if (!existsSync(cache)) { sh('npm', ['ci', '--no-audit', '--no-fund'], join(dir, app)); cpSync(join(dir, app, 'node_modules'), cache, { recursive: true, verbatimSymlinks: true }); }
  else cpSync(cache, join(dir, app, 'node_modules'), { recursive: true, verbatimSymlinks: true });
}
const init = (dir) => { for (const a of [['init', '-q', '-b', 'main'], ['add', '-A'], ['-c', 'user.name=eval', '-c', 'user.email=eval@example.com', 'commit', '-qm', 'start']]) sh('git', a, dir); };
// The harness arm: the setup now in the repo, put on top of the old commit.
function addHarness(dir) {
  for (const f of ['.claude/hooks', '.claude/settings.json', '.claude/rules', 'CLAUDE.md']) if (existsSync(join(repo, f))) cpSync(join(repo, f), join(dir, f), { recursive: true });
  const now = JSON.parse(readFileSync(join(repo, app, 'package.json'), 'utf8')).scripts;
  for (const s of ['typecheck', 'test', 'check']) sh('npm', ['pkg', 'set', `scripts.${s}=${now[s]}`], join(dir, app));
  mkdirSync(join(dir, app, 'tests'), { recursive: true });
  const testAlias = join(repo, app, 'tests/alias.mjs');
  if (existsSync(testAlias)) cpSync(testAlias, join(dir, app, 'tests/alias.mjs'));
  spawnSync('npx', ['eslint', '--suppress-all'], { cwd: join(dir, app) });
}

let bad = 0;
if (opt.validate) {
  for (const t of chosen) {
    const got = ['base', 'fix'].map((k) => { const d = checkout(t[k]); install(d); const ok = grade(d, t.id); rmSync(d, { recursive: true, force: true }); return ok; });
    const ok = !got[0] && got[1]; if (!ok) bad++;
    console.log(`${ok ? 'ok ' : 'BAD'} ${t.id}: before the fix ${got[0] ? 'passes' : 'fails'}, after it ${got[1] ? 'passes' : 'fails'}`);
  }
} else {
  for (const t of chosen) for (let n = 1; n <= Number(opt.runs); n++) {
    const dir = checkout(t.base); install(dir);
    if (opt.arm === 'harness') addHarness(dir);
    init(dir);
    const start = Date.now();
    const r = spawnSync(opt.claude, ['-p', t.prompt, '--output-format', 'json', '--model', opt.model, '--setting-sources', 'project', '--permission-mode', 'acceptEdits',
      '--allowedTools', 'Bash(npm run *)', 'Bash(npm test *)', 'Bash(npx tsc *)', 'Bash(npx eslint *)', 'Bash(node --test *)', '--max-turns', '60'],
      { cwd: dir, stdio: ["ignore", "pipe", opt.claude === "claude" ? "pipe" : "inherit"], encoding: 'utf8', maxBuffer: 1e8, timeout: 20 * 60_000, env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } });
    let out = {}; try { out = JSON.parse(r.stdout); } catch { /* reported below */ }
    if (!out.usage || out.is_error) { console.error(`${t.id} #${n}: Claude didn't finish: ${out.result ?? r.stderr ?? r.error}`); bad++; if (!out.usage?.output_tokens) process.exit(1); }
    const u = out.usage ?? {};
    const row = { date: new Date().toISOString(), task: t.id, arm: opt.arm, run: n, model: opt.model, passed: grade(dir, t.id),
      addedTest: /tests\/|\.test\./.test(sh('git', ['status', '--porcelain', '-uall'], dir)), turns: out.num_turns,
      input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), output: u.output_tokens, costUsd: out.total_cost_usd, seconds: Math.round((Date.now() - start) / 1000) };
    appendFileSync(join(here, 'results.jsonl'), JSON.stringify(row) + '\n');
    console.log(`${row.passed ? 'pass' : 'FAIL'} ${t.id} #${n} ${row.input + row.output} tokens, ${row.seconds}s${row.addedTest ? ', added a test' : ''}`);
    rmSync(dir, { recursive: true, force: true });
  }
}
process.exit(bad ? 1 : 0);
