// Installs the shared layer for one person, into ~/.claude, so it works in every project and worktree on this machine.
//   node install.mjs           show what would change
//   node install.mjs --write   do it (run again after an update)
//   --dir <folder>             somewhere other than ~/.claude
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: opt } = parseArgs({ options: { write: { type: 'boolean' }, dir: { type: 'string' } } });
const from = import.meta.dirname, to = opt.dir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
const files = {
  'core/reviews.mjs': 'harness/reviews.mjs',
  'core/rules.md': 'rules/harness.md',
  'skills/pre-pr/SKILL.md': 'skills/pre-pr/SKILL.md',
  'skills/edge-cases/SKILL.md': 'skills/edge-cases/SKILL.md',
};
const hash = (text) => createHash('sha256').update(text).digest('hex');
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);
const fail = (why) => { console.error(`Nothing was changed. ${why}`); process.exit(1); };

// What this installer wrote last time, so your own files and edits are never overwritten.
const manifestFile = join(to, 'harness/installed.json');
const manifest = JSON.parse(read(manifestFile) ?? '{}');
const todo = [];
for (const [source, target] of Object.entries(files)) {
  const text = readFileSync(join(from, source), 'utf8'), now = read(join(to, target));
  if (now !== null && now !== text && manifest[target] !== hash(now)) fail(`${join(to, target)} has other content. Move it or bring your edits into this repo first.`);
  if (now !== text) todo.push([now === null ? 'add   ' : 'update', target, () => writeFileSync(join(to, target), text)]);
  manifest[target] = hash(text);
}
if (read(join(to, 'harness/reviews.json')) === null) todo.push(['add   ', 'harness/reviews.json (empty: list your projects here)', () => writeFileSync(join(to, 'harness/reviews.json'), '{ "projects": [] }\n')]);

const settingsFile = join(to, 'settings.json');
let settings;
try { settings = JSON.parse(read(settingsFile) ?? '{}'); } catch (e) { fail(`${settingsFile} isn't valid JSON: ${e.message}`); }
const script = join(to, 'harness/reviews.mjs');
const entry = { matcher: '^Bash$|^mcp__.*create_(pull|merge)_request', hooks: [{ type: 'command', command: 'node', args: [script, 'gate'], timeout: 20 }] };
const hooks = ((settings.hooks ??= {}).PreToolUse ??= []);
const mine = hooks.findIndex((h) => h.hooks?.some((x) => x.args?.[0] === script));
if (JSON.stringify(hooks[mine]) !== JSON.stringify(entry)) {
  if (mine < 0) hooks.push(entry); else hooks[mine] = entry;
  todo.push(['update', 'settings.json (adds one PreToolUse hook, keeps the rest, saves a copy first)', () => {
    if (existsSync(settingsFile)) copyFileSync(settingsFile, `${settingsFile}.before-harness-${Date.now()}`);
    writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
  }]);
}

console.log(todo.length ? `In ${to}:\n${todo.map(([what, name]) => `  ${what} ${name}`).join('\n')}` : 'Already up to date.');
if (todo.length && !opt.write) console.log('Nothing changed yet. Add --write to do this.');
if (todo.length && opt.write) {
  for (const target of [...Object.values(files), 'harness/x']) mkdirSync(dirname(join(to, target)), { recursive: true });
  for (const [, , act] of todo) act();
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  console.log('Done. Start a new Claude Code session to use it.');
}
