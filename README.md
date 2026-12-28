# AI-Harness

A small Claude Code setup in six layers. Layer 1 forces, the others guide. Only layers 2 and 3 load in every session.

| Layer | What | Where it goes |
|---|---|---|
| 1. Checks | Claude can't call work done while the check fails, or open a pull request before its reviews have run | `core/*.mjs` |
| 2. Shared rules | How to work, in any project | `core/rules.md` |
| 3. Project guide | What's special about one project | `templates/CLAUDE.md` |
| 4. Area rules | Load only for certain files | `templates/.claude/rules/` |
| 5. Skills | `/edge-cases` for the plan, `/check-work` to try it in the running app, `/pre-pr` before a pull request, `/build-ticket` to do it all with a team | `skills/`, `agents/` |
| 6. Decisions and lessons | Why things are the way they are | `templates/docs/` |

`evals/` measures whether it helps. You need Node 22 or newer.

## Install it for yourself

This puts layers 2 and 5 and the review check in `~/.claude`, so they work in every project and git worktree on your machine.

```sh
node install.mjs           # shows what would change
node install.mjs --write   # does it
```

It keeps your settings, saves a copy of them, and stops rather than replace a file you wrote. To update, pull and run it again.

Then list your projects in `~/.claude/harness/reviews.json`. This file stays on your machine. `reviews.example.json` shows the format:

- `remote` is the project's address as `git remote -v` shows it. Every worktree has the same one.
- `reviews` are the names of the skills to run, as you would type them after `/`. Add `check-work` for a project Claude can run on your machine.

Projects that aren't listed are never blocked. For a listed one, Claude can't open a pull or merge request until each review is recorded for the latest commit. Any code change needs new reviews.

To remove it, delete `harness/`, `rules/harness.md`, `agents/ticket-*.md` and the folders `pre-pr`, `edge-cases`, `check-work` and `build-ticket` in `skills/` from `~/.claude`, and the hook that runs `harness/reviews.mjs` from `settings.json`.

**What it doesn't stop:** requests you open yourself, ones opened from a script, and commits pushed after the request is open. Claude also records the reviews itself, so the check catches forgetting, not lying.

### Make Claude plan first

The shared rules ask for a plan before a change in behaviour. To enforce it, start the project's sessions in plan mode, where Claude's edit tools are blocked until you approve the plan. Add this to `.claude/settings.local.json` in the project's main folder, and make sure git ignores that file:

```json
{ "permissions": { "defaultMode": "plan" } }
```

On Mac and Linux, every worktree uses the main folder's copy.

- Approving a plan ends plan mode. For the next task, start a new session or type `/plan`.
- The desktop app prefers the mode you last picked for that folder. The VS Code extension ignores this file: set `claudeCode.initialPermissionMode` to `plan` there.
- Shell commands can still change files during planning.

### Build a ticket with a team

`/build-ticket <ticket>` turns your session into the lead of a small team. It uses the same steps and checks as above, but the agent that writes the code isn't the one that judges it.

```text
You approve the lead's plan
  → ticket-builder writes the code and tests
  → ticket-breaker tries to break it, with failing tests as proof
    ticket-silent-failures looks for hidden errors, ticket-test-gaps for missing tests
  → ticket-reviewer runs each required review, one agent per review
  → the lead sends problems back, runs /check-work and shows you the proof
```

- **Several tickets at once:** open one session per ticket, each in its own worktree. Each has its own lead, and you approve each plan.
- **Checks:** hooks also run for the helpers, so none of them can open a request before the reviews are recorded.
- **Cost:** every helper reads the code for itself, so a team uses more of your plan than one session. For a small change, the lead should say so and work alone.
- **Agent teams:** this uses subagents, not Claude Code's experimental agent teams. Those can approve a helper's plan without asking you.

## Set up a project

1. Copy `templates/CLAUDE.md`, and the other templates only when you have something real to put in them. Keep `CLAUDE.md` under 50 lines.
2. Give the project one command that runs its types, lint and tests, such as `npm run check`. Run the same command on every pull request.
3. Copy `core/check-before-done.mjs` to `.claude/hooks/`, then add this to `.claude/settings.json`. The arguments after the script are the folder to watch (`.` for the whole repo) and the command.

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node",
            "args": ["${CLAUDE_PROJECT_DIR}/.claude/hooks/check-before-done.mjs", ".", "npm", "run", "--silent", "check"],
            "timeout": 300
          }
        ]
      }
    ]
  }
}
```

It skips the check when nothing changed since the last pass. If Claude can't fix a failure, it may stop, and you see a "NOT DONE" warning. Repo hooks don't run in every cloud session, so keep the pull request check too.

## Measure it

`evals/run.mjs` gives Claude past work from your project, from the commit before it was done, and grades the result with a hidden test. It's written for Node projects with an `npm run check` script and ESLint.

In the project, add `evals/tasks.json`, plus `evals/<id>/grade.test.ts` for each task. There are two kinds:

```json
{
  "app": ".",
  "tasks": [
    { "id": "date-bug", "base": "<commit before the fix>", "fix": "<commit with the fix>", "prompt": "The bug, as a user would report it." },
    { "id": "search", "base": "<commit before the feature>", "missed": "<commit that first shipped it>", "fix": "<commit that fixed the missed case>", "prompt": "The original request. It doesn't mention the case that was missed." }
  ],
  "holdout": []
}
```

The second kind shows whether Claude finds edge cases nobody mentioned. The request must name the file and function the test calls, or a correct answer could fail. Give each edge case its own named test, because the results list the ones that failed.

```sh
node evals/run.mjs ../my-project --validate      # graders fail before each fix and pass after it
node evals/run.mjs ../my-project --arm none      # Claude without the setup
node evals/run.mjs ../my-project --arm harness   # Claude with it
```

The last two use your Claude plan. Tune only against `tasks`, and run `--holdout` once at the end.

## Test this repo

`node --test`

## Credits

`agents/ticket-silent-failures.md` and `agents/ticket-test-gaps.md` are adapted from Anthropic's [pr-review-toolkit](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/pr-review-toolkit), under the [Apache License 2.0](licenses/apache-2.0.txt).
