# AI-Harness

A small Claude Code setup you copy into a project. Claude can't call work done while the project's own check fails, and you can measure whether the setup helps.

## 1. Add the check

Give the project one command that runs its types, lint and tests, such as `npm run check`. Run the same command on every pull request.

Copy `core/check-before-done.mjs` to `.claude/hooks/`, then add this to `.claude/settings.json`. The arguments after the script are the folder to watch (`.` for the whole repo) and the command.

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

It skips the check when nothing changed since the last pass. If Claude can't fix a failure, it may stop, and you see a "NOT DONE" warning.

Repo hooks don't run in every cloud session, so keep the pull request check too.

Test the hook with `node --test core/check-before-done.test.mjs`.

## 2. Measure it

`evals/run.mjs` gives Claude bugs you already fixed, from the commit before each fix, and grades the result with a hidden test. It's written for Node projects with an `npm run check` script and ESLint.

In the project, add `evals/tasks.json`, plus `evals/<id>/grade.test.ts` for each task:

```json
{
  "app": ".",
  "tasks": [{ "id": "date-bug", "base": "<commit before the fix>", "fix": "<commit with the fix>", "prompt": "The bug, as a user would report it." }],
  "holdout": []
}
```

```sh
node evals/run.mjs ../my-project --validate      # graders fail before each fix and pass after it
node evals/run.mjs ../my-project --arm none      # Claude without the setup
node evals/run.mjs ../my-project --arm harness   # Claude with it
```

The last two use your Claude plan. Tune only against `tasks`, and run `--holdout` once at the end.
