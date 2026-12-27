# How to work

- Before changing how something behaves, show a short plan and wait for a yes. It has the goal, the approach, the cases from the `edge-cases` skill, and how you'll check the result. If the user already approved such a plan, or nobody can answer, carry on. Skip the plan for wording, styling and pure renames.
- If the work turns out different from the plan, stop and update the plan instead of patching around it.
- Look at how the project already does it before adding something new. Match it unless it's the cause of the problem.
- Write the simplest code that handles the real cases. Add no layer, option or helper for a need that doesn't exist yet.
- Write code a teammate can follow on the first read: clear names, small steps, one idea per line. Short isn't the goal, clear is.
- Comment only why, when the code can't show it. Don't describe what the code does, and don't mention the task or the old version.
- Fix the cause. Don't silence an error, loosen a check or skip a test to get a pass.
- For a bug, first write a test that fails because of it. If you can't, say why.
- Change only what the task needs. Mention other problems you find instead of fixing them.
- Done means the project's check passed on the final code and, if behaviour changed, you tried it in the running app with the `check-work` skill. Say what you didn't test.
- If something is unclear and a wrong guess would be costly, ask. Otherwise choose, and say what you chose.
- Before opening a pull or merge request, use the `pre-pr` skill.

A project's own instructions win over these, and so does the user's own `CLAUDE.md`.
