// Installs the shared layer for one person, into ~/.claude, so it works in every project and worktree on this machine.
//   node install.mjs           show what would change
//   node install.mjs --write   do it (run again after an update)
//   --dir <folder>             somewhere other than ~/.claude
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: options } = parseArgs({ options: { write: { type: 'boolean' }, dir: { type: 'string' } } });
const claudeFolder = options.dir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');

const FILES = {
  'core/reviews.mjs': 'harness/reviews.mjs',
  'core/find-requests.mjs': 'harness/find-requests.mjs',
  'core/rules.md': 'rules/harness.md',
  'skills/pre-pr/SKILL.md': 'skills/pre-pr/SKILL.md',
  'skills/edge-cases/SKILL.md': 'skills/edge-cases/SKILL.md',
  'skills/check-work/SKILL.md': 'skills/check-work/SKILL.md',
  'skills/build-ticket/SKILL.md': 'skills/build-ticket/SKILL.md',
  'agents/ticket-builder.md': 'agents/ticket-builder.md',
  'agents/ticket-breaker.md': 'agents/ticket-breaker.md',
  'agents/ticket-reviewer.md': 'agents/ticket-reviewer.md',
  'agents/ticket-silent-failures.md': 'agents/ticket-silent-failures.md',
  'agents/ticket-test-gaps.md': 'agents/ticket-test-gaps.md',
};
const PROJECTS_FILE = 'harness/reviews.json';
const INSTALLED_FILE = 'harness/installed.json'; // what this installer wrote last time, to spot your own edits
const SETTINGS_FILE = 'settings.json';

const installed = (name) => join(claudeFolder, name);
const readInstalled = (name) => (existsSync(installed(name)) ? readFileSync(installed(name), 'utf8') : null);
const hash = (text) => createHash('sha256').update(text).digest('hex');

function writeInstalled(name, text) {
  mkdirSync(dirname(installed(name)), { recursive: true });
  writeFileSync(installed(name), text);
}

// Each plan function returns the changes it wants, as { label, apply }, and changes nothing itself.
// They throw when going on would lose something of yours.

function planFiles() {
  const lastHashes = JSON.parse(readInstalled(INSTALLED_FILE) ?? '{}');
  const newHashes = {};
  const changes = [];

  for (const [source, target] of Object.entries(FILES)) {
    const newText = readFileSync(join(import.meta.dirname, source), 'utf8');
    const currentText = readInstalled(target);
    newHashes[target] = hash(newText);
    if (currentText === newText) continue;

    const isYours = currentText !== null && hash(currentText) !== lastHashes[target];
    if (isYours) {
      throw new Error(`${installed(target)} has other content. Move it or bring your edits into this repo first.`);
    }
    const verb = currentText === null ? 'add   ' : 'update';
    changes.push({ label: `${verb} ${target}`, apply: () => writeInstalled(target, newText) });
  }

  if (changes.length) {
    const apply = () => writeInstalled(INSTALLED_FILE, JSON.stringify(newHashes, null, 2));
    changes.push({ label: `update ${INSTALLED_FILE} (remembers what was installed)`, apply });
  }
  return changes;
}

function planProjectsFile() {
  if (readInstalled(PROJECTS_FILE) !== null) return [];
  const apply = () => writeInstalled(PROJECTS_FILE, '{ "projects": [] }\n');
  return [{ label: `add    ${PROJECTS_FILE} (empty: list your projects here)`, apply }];
}

function planHook() {
  const script = installed('harness/reviews.mjs');
  const hook = {
    matcher: '^Bash$|^mcp__.*create_(pull|merge)_request',
    hooks: [{ type: 'command', command: 'node', args: [script, 'gate'], timeout: 20 }],
  };

  const settings = readSettings();
  settings.hooks ??= {};
  settings.hooks.PreToolUse ??= [];
  const hooks = settings.hooks.PreToolUse;
  const position = hooks.findIndex((entry) => entry.hooks?.some((each) => each.args?.[0] === script));

  if (JSON.stringify(hooks[position]) === JSON.stringify(hook)) return [];
  if (position === -1) hooks.push(hook);
  else hooks[position] = hook;

  const apply = () => {
    const file = installed(SETTINGS_FILE);
    if (existsSync(file)) copyFileSync(file, `${file}.before-harness-${Date.now()}`);
    writeInstalled(SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`);
  };
  return [{ label: `update ${SETTINGS_FILE} (adds one PreToolUse hook, keeps the rest, saves a copy first)`, apply }];
}

function readSettings() {
  try {
    return JSON.parse(readInstalled(SETTINGS_FILE) ?? '{}');
  } catch (error) {
    throw new Error(`${installed(SETTINGS_FILE)} isn't valid JSON: ${error.message}`);
  }
}

function main() {
  const changes = [...planFiles(), ...planProjectsFile(), ...planHook()];
  if (changes.length === 0) {
    console.log('Already up to date.');
    return;
  }

  console.log(`In ${claudeFolder}:`);
  for (const { label } of changes) console.log(`  ${label}`);
  if (!options.write) {
    console.log('Nothing changed yet. Add --write to do this.');
    return;
  }
  for (const { apply } of changes) apply();
  console.log('Done. Start a new Claude Code session to use it.');
}

try {
  main();
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
}
