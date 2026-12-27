# How to work

- Before changing how something behaves, use the `edge-cases` skill. Skip it for wording, styling and pure renames.
- Look at how the project already does it before adding something new. Match it unless it's the cause of the problem.
- Write the simplest code that handles the real cases. Add no layer, option or helper for a need that doesn't exist yet.
- Write code a teammate can follow on the first read: clear names, small steps, one idea per line. Short isn't the goal, clear is.
- Comment only why, when the code can't show it. Don't describe what the code does, and don't mention the task or the old version.
- Fix the cause. Don't silence an error, loosen a check or skip a test to get a pass.
- For a bug, first write a test that fails because of it. If you can't, say why.
- Change only what the task needs. Mention other problems you find instead of fixing them.
- Done means you ran the project's check on the final code and it passed. Say what you didn't test.
- If something is unclear and a wrong guess would be costly, ask. Otherwise choose, and say what you chose.
- Before opening a pull or merge request, use the `pre-pr` skill.

A project's own instructions win over these.
