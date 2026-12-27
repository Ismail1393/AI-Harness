// Blocks opening a pull or merge request until the project's reviews have run on the latest commit.
//   reviews.mjs gate                                PreToolUse hook, reads the tool call on stdin
//   reviews.mjs status                              what has run on the latest commit here
//   reviews.mjs record <commit> <review> <result>   note that a review finished
// The projects are listed in reviews.json next to this file. A project that isn't listed is never blocked.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const configFile = process.env.HARNESS_REVIEWS ?? join(import.meta.dirname, 'reviews.json');
const git = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const attempt = (f) => { try { return f(); } catch { return null; } };

// git@host:me/app.git, ssh://git@host:22/me/app and https://user@host/me/app.git all become host/me/app.
const normal = (url) => url.trim().replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '').replace(/^([^/:]+):\d+\//, '$1/').replace(/^([^/:]+):/, '$1/').replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase();

function projectAt(dir) {
  const remotes = attempt(() => git(dir, 'remote', '-v'));
  if (!remotes || !existsSync(configFile)) return null;
  let projects;
  try {
    ({ projects } = JSON.parse(readFileSync(configFile, 'utf8')));
    for (const p of projects) if (typeof p.remote !== 'string' || !Array.isArray(p.reviews)) throw new Error('every project needs "remote" and "reviews"');
  } catch (e) { throw new Error(`Can't read ${configFile}: ${e.message}`); }
  const urls = remotes.split('\n').map((l) => normal(l.split(/\s+/)[1] ?? ''));
  return projects.find((p) => urls.includes(normal(p.remote))) ?? null;
}

// Records sit in the shared git folder, so every worktree sees them. They are kept by content (the commit's tree),
// so rewording or squashing commits keeps them and any code change drops them.
const recordFile = (dir, commit, review) => join(resolve(dir, git(dir, 'rev-parse', '--git-common-dir')), 'harness-reviews', git(dir, 'rev-parse', `${commit}^{tree}`), `${encodeURIComponent(review)}.json`);
const missing = (dir, commit, project) => project.reviews.filter((r) => !existsSync(recordFile(dir, commit, r)));

// Splits a shell command into simple commands, each a list of words. Good enough to find a command, not a full shell.
export function split(text) {
  text = text.replace(/(?<!<)<<-?[ \t]*(['"]?)([\w-]+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?![\w-])/g, ' $3');
  const commands = [];
  let i = 0;
  function read(close) {
    let words = [], word = null, quote = null, depth = 0;
    const add = (s) => { word = (word ?? '') + s; };
    const endWord = () => { if (word !== null) words.push(word); word = null; };
    const end = () => { endWord(); if (words.length) commands.push(words); words = []; };
    for (; i < text.length; i++) {
      const c = text[i];
      if (quote === "'") { if (c === "'") quote = null; else add(c); continue; }
      if (c === '\\') { i++; if (text[i] !== '\n') add(text[i] ?? ''); continue; }
      if (c === '$' && text[i + 1] === '(') { i += 2; read(')'); add('$()'); continue; }
      if (c === '`') { if (close === '`') break; i++; read('`'); add('$()'); continue; }
      if (quote === '"') { if (c === '"') quote = null; else add(c); continue; }
      if (c === '"' || c === "'") { quote = c; add(''); continue; }
      if (c === '#' && word === null) { while (i + 1 < text.length && text[i + 1] !== '\n') i++; continue; }
      if (c === '(') { depth++; end(); continue; }
      if (c === ')') { if (close === ')' && !depth) break; depth--; end(); continue; }
      if (c === '&' && text[i - 1] === '>') { add(c); continue; }
      if (';|&\n'.includes(c)) { end(); continue; }
      if (/\s/.test(c)) { endWord(); continue; }
      add(c);
    }
    end();
  }
  read();
  return commands.flatMap(unwrap);
}
const before = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{', 'time', 'command', 'exec', 'env', 'nohup', 'sudo']);
function unwrap(words) {
  let w = words;
  while (w.length && (before.has(w[0]) || /^\w+=/.test(w[0]))) w = w.slice(1);
  if (w[0] === 'timeout') return unwrap(w.slice(w.findIndex((x, n) => n && /^[\d.]+[smhd]?$/.test(x)) + 1 || w.length));
  const c = /^(ba|z|da)?sh$/.test(basename(w[0] ?? '')) ? w.findIndex((x) => /^-\w*c$/.test(x)) : -1;
  if (c > 0) return split(w[c + 1] ?? '');
  if (w[0] === 'eval') return split(w.slice(1).join(' '));
  return w.length ? [w] : [];
}

const flag = (words, ...names) => {
  for (const [n, w] of words.entries()) for (const f of names) {
    if (w === f) return words[n + 1];
    if (f.startsWith('--') ? w.startsWith(`${f}=`) : w.startsWith(f) && !w.startsWith('--')) return w.slice(f.length).replace(/^=/, '');
  }
};
const without = (words, ...names) => words.filter((w, n) => !names.some((f) => w === f || w.startsWith(`${f}=`) || words[n - 1] === f));
// The branch a command opens a request for ("HEAD" for the current one), or null if it doesn't open one.
function opens([exe, ...args]) {
  const tool = basename(exe);
  if (tool === 'git') {
    const a = without(args, '-C', '-c');
    if (a[0] !== 'push' || !a.some((w) => /^(-o|--push-option=)?merge_request\.create/.test(w))) return null;
    const refspec = without(a.slice(1), '-o', '--push-option', '--repo').filter((w) => !w.startsWith('-'))[1];
    return refspec?.replace(/^\+/, '').split(':')[0] || 'HEAD';
  }
  if (tool !== 'gh' && tool !== 'glab') return null;
  const a = without(args, '-R', '--repo');
  if (a.includes('--help') || a.includes('-h') || a.includes('--dry-run')) return null;
  if (a[0] === (tool === 'gh' ? 'pr' : 'mr') && ['create', 'new'].includes(a[1])) return (tool === 'gh' ? flag(a, '--head', '-H') : flag(a, '--source-branch', '-s')) ?? 'HEAD';
  if (tool === 'glab' && a[0] === 'stack' && a[1] === 'sync') return 'HEAD';
  if (a[0] !== 'api') return null;
  if (a.includes('graphql')) return a.some((w) => /createPullRequest|mergeRequestCreate/.test(w)) ? 'HEAD' : null;
  const method = flag(a, '--method', '-X')?.toUpperCase() ?? (a.some((w) => /^(-f|-F|--field|--raw-field|--input|--form)/.test(w)) ? 'POST' : 'GET');
  const field = a.map((w) => w.match(/(?:^|=)(?:head|source_branch)=(.+)/)?.[1]).find(Boolean);
  return method === 'POST' && a.some((w) => /\/(pulls|merge_requests)\/?(\?.*)?$/.test(w)) ? field ?? 'HEAD' : null;
}
const changesCommit = new Set(['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'am', 'pull', 'reset', 'checkout', 'switch']);

function gate() {
  const { tool_name: tool = '', tool_input: input = {}, cwd = process.cwd() } = JSON.parse(readFileSync(0, 'utf8'));
  const requests = [];
  if (/create_(pull|merge)_request/.test(tool)) requests.push({ dir: cwd, ref: input.head ?? input.source_branch ?? 'HEAD' });
  else if (typeof input.command === 'string' && /\b(gh|glab|merge_request)\b/.test(input.command)) {
    let dir = cwd, moved = false;
    for (const words of split(input.command)) {
      const go = (to) => (to && !to.includes('$') && to !== '-' ? resolve(dir, to.replace(/^~(?=\/|$)/, homedir())) : dir);
      if (words[0] === 'cd') { dir = go(words[1]); continue; }
      const isGit = basename(words[0]) === 'git', at = isGit ? go(flag(words, '-C')) : dir;
      const ref = opens(words);
      if (ref !== null) requests.push({ dir: at, ref, moved });
      if (isGit && changesCommit.has(without(words.slice(1), '-C', '-c')[0])) moved = true;
    }
  }
  for (const { dir: wanted, ref, moved } of requests) {
    const dir = attempt(() => git(wanted, 'rev-parse', '--git-dir')) ? wanted : cwd;
    const project = projectAt(dir);
    if (!project) continue;
    if (moved) return 'Not run: commit or switch branches first, then open the request in a separate command, so the reviews can be checked on the final commit.';
    const branch = ref.replace(/^[^:]*:/, '').replace(/^refs\/heads\//, '');
    const commit = [branch, `origin/${branch}`].map((b) => attempt(() => git(dir, 'rev-parse', '--verify', '--quiet', `${b}^{commit}`))).find(Boolean);
    if (!commit) return `Not run: can't find the branch "${branch}" in ${dir}, so its reviews can't be checked.`;
    const left = missing(dir, commit, project);
    if (left.length) return `Not run: ${left.join(', ')} ${left.length > 1 ? "haven't" : "hasn't"} run on ${commit.slice(0, 10)}, the latest commit of ${branch === 'HEAD' ? 'this branch' : branch} in ${project.name ?? project.remote}. Run /pre-pr there first. Only the user can decide to skip a review.`;
  }
}

function status(dir) {
  const project = projectAt(dir);
  if (!project) return "This project isn't listed in reviews.json, so nothing is required or blocked.";
  const commit = git(dir, 'rev-parse', 'HEAD'), left = missing(dir, commit, project);
  const lines = project.reviews.map((r) => (left.includes(r) ? `TO RUN  ${r}` : `ran     ${r}: ${JSON.parse(readFileSync(recordFile(dir, commit, r), 'utf8')).result}`));
  const dirty = git(dir, 'status', '--porcelain') ? '\nThere are uncommitted files. Commit what belongs in the request before reviewing.' : '';
  return `Project ${project.name ?? project.remote}, commit ${commit}\n${lines.join('\n')}${dirty}`;
}

function record(dir, [commit, review, ...text]) {
  const result = text.join(' ').trim(), project = projectAt(dir);
  if (!project) return status(dir);
  if (!commit || !review || !result) throw new Error('Usage: reviews.mjs record <commit> <review> <result>');
  if (!project.reviews.includes(review)) throw new Error(`"${review}" isn't a review of this project. It has: ${project.reviews.join(', ')}`);
  if (git(dir, 'status', '--porcelain', '--untracked-files=no')) throw new Error('Not recorded: there are uncommitted changes, so the review may not have seen this commit as it is.');
  const file = recordFile(dir, commit, review);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, JSON.stringify({ review, result, commit: git(dir, 'rev-parse', commit), date: new Date().toISOString() }));
  return status(dir);
}

if (import.meta.main ?? process.argv[1]?.endsWith('reviews.mjs')) {
  const [action, ...args] = process.argv.slice(2);
  try {
    if (action === 'gate') { const why = gate(); if (why) { console.error(why); process.exitCode = 2; } }
    else if (action === 'status') console.log(status(process.cwd()));
    else if (action === 'record') console.log(record(process.cwd(), args));
    else throw new Error('Usage: reviews.mjs gate|status|record');
  } catch (e) { console.error(e.message); process.exitCode = action === 'gate' ? 2 : 1; }
}
