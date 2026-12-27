// Blocks opening a pull or merge request until the project's reviews have run on the latest commit.
//   reviews.mjs gate                                PreToolUse hook, reads the tool call on stdin
//   reviews.mjs status                              what has run on the latest commit here
//   reviews.mjs record <commit> <review> <result>   note that a review finished
// The projects are listed in reviews.json next to this file. A project that isn't listed is never blocked.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { findRequests } from './find-requests.mjs';

const projectsFile = process.env.HARNESS_REVIEWS ?? join(import.meta.dirname, 'reviews.json');

function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/** Like git(), but null when git fails, for questions where "no" is a normal answer. */
function tryGit(dir, ...args) {
  try {
    return git(dir, ...args);
  } catch {
    return null;
  }
}

// ---- Projects ----

function findProject(dir) {
  const remotes = tryGit(dir, 'remote', '-v');
  if (!remotes || !existsSync(projectsFile)) return null;

  const addresses = remotes.split('\n').map((line) => normalAddress(line.split(/\s+/)[1]));
  return readProjects().find((project) => addresses.includes(normalAddress(project.remote))) ?? null;
}

function readProjects() {
  try {
    const { projects } = JSON.parse(readFileSync(projectsFile, 'utf8'));
    for (const project of projects) {
      const isComplete = typeof project.remote === 'string' && Array.isArray(project.reviews);
      if (!isComplete) throw new Error('every project needs "remote" and "reviews"');
    }
    return projects;
  } catch (error) {
    throw new Error(`Can't read ${projectsFile}: ${error.message}`);
  }
}

/** git@host:me/app.git, ssh://git@host:22/me/app and https://user@host/me/app.git all become host/me/app. */
function normalAddress(address) {
  return address
    .replace(/^[a-z+]+:\/\//i, '') // https://
    .replace(/^[^@/]+@/, '') // git@
    .replace(/^([^/:]+):\d+\//, '$1/') // host:22/
    .replace(/^([^/:]+):/, '$1/') // host:me
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .toLowerCase();
}

const nameOf = (project) => project.name ?? project.remote;

// ---- Records ----

// Records are kept in the shared git folder, so every worktree sees them. They belong to the commit's content (its
// tree), so rewording or squashing commits keeps them and any code change drops them.
function recordFile(dir, commit, review) {
  const gitFolder = resolve(dir, git(dir, 'rev-parse', '--git-common-dir'));
  const content = git(dir, 'rev-parse', `${commit}^{tree}`);
  return join(gitFolder, 'harness-reviews', content, `${encodeURIComponent(review)}.json`);
}

function missingReviews(dir, commit, project) {
  return project.reviews.filter((review) => !existsSync(recordFile(dir, commit, review)));
}

// ---- Commands ----

/** Why the tool call on stdin must not run, or null when it may. */
function gate() {
  const call = JSON.parse(readFileSync(0, 'utf8'));
  for (const request of requestsIn(call)) {
    const problem = problemWith(request, call.cwd);
    if (problem) return problem;
  }
  return null;
}

function requestsIn({ tool_name: tool, tool_input: input = {}, cwd }) {
  if (/create_(pull|merge)_request/.test(tool)) {
    const branch = input.head ?? input.source_branch ?? 'HEAD';
    return [{ dir: cwd, branch, commitsFirst: false }];
  }
  // This runs before every shell command, so skip the ones that can't matter.
  const mayOpenOne = /\b(gh|glab|merge_request)\b/.test(input.command ?? '');
  return mayOpenOne ? findRequests(input.command, cwd) : [];
}

function problemWith(request, cwd) {
  const isRepo = tryGit(request.dir, 'rev-parse', '--git-dir') !== null;
  const dir = isRepo ? request.dir : cwd;
  const project = findProject(dir);
  if (!project) return null;

  if (request.commitsFirst) {
    return 'Not run: commit or switch branches first, then open the request in a separate command, so the reviews can be checked on the final commit.';
  }

  const branch = request.branch.replace(/^[^:]*:/, '').replace(/^refs\/heads\//, ''); // "owner:branch" on GitHub
  const commit = findCommit(dir, branch) ?? findCommit(dir, `origin/${branch}`);
  if (!commit) return `Not run: can't find the branch "${branch}" in ${dir}, so its reviews can't be checked.`;

  const missing = missingReviews(dir, commit, project);
  if (missing.length === 0) return null;
  const verb = missing.length > 1 ? "haven't" : "hasn't";
  const where = branch === 'HEAD' ? 'this branch' : branch;
  return `Not run: ${missing.join(', ')} ${verb} run on ${commit.slice(0, 10)}, the latest commit of ${where} in ${nameOf(project)}. `
    + 'Run /pre-pr there first. Only the user can decide to skip a review.';
}

const findCommit = (dir, name) => tryGit(dir, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`);

function status(dir) {
  const project = findProject(dir);
  if (!project) return "This project isn't listed in reviews.json, so nothing is required or blocked.";

  const commit = git(dir, 'rev-parse', 'HEAD');
  const missing = missingReviews(dir, commit, project);
  const lines = [`Project ${nameOf(project)}, commit ${commit}`];
  for (const review of project.reviews) {
    if (missing.includes(review)) {
      lines.push(`TO RUN  ${review}`);
    } else {
      const { result } = JSON.parse(readFileSync(recordFile(dir, commit, review), 'utf8'));
      lines.push(`ran     ${review}: ${result}`);
    }
  }
  if (git(dir, 'status', '--porcelain')) {
    lines.push('There are uncommitted files. Commit what belongs in the request before reviewing.');
  }
  return lines.join('\n');
}

function record(dir, [commit, review, ...resultWords]) {
  const project = findProject(dir);
  if (!project) return status(dir);

  const result = resultWords.join(' ').trim();
  if (!commit || !review || !result) throw new Error('Usage: reviews.mjs record <commit> <review> <result>');
  if (!project.reviews.includes(review)) {
    throw new Error(`"${review}" isn't a review of this project. It has: ${project.reviews.join(', ')}`);
  }
  if (git(dir, 'status', '--porcelain', '--untracked-files=no')) {
    throw new Error('Not recorded: there are uncommitted changes, so the review may not have seen this commit as it is.');
  }

  const file = recordFile(dir, commit, review);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ review, result, commit: git(dir, 'rev-parse', commit), date: new Date().toISOString() }));
  return status(dir);
}

// ---- Start ----

const BLOCK = 2; // the exit code that makes Claude Code stop the tool call and show Claude the reason
const [action, ...args] = process.argv.slice(2);
try {
  if (action === 'gate') {
    const problem = gate();
    if (problem) {
      console.error(problem);
      process.exitCode = BLOCK;
    }
  } else if (action === 'status') {
    console.log(status(process.cwd()));
  } else if (action === 'record') {
    console.log(record(process.cwd(), args));
  } else {
    throw new Error('Usage: reviews.mjs gate|status|record');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = action === 'gate' ? BLOCK : 1;
}
