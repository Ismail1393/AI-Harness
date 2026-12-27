---
name: check-work
description: Run the app and try the change the way a user would, including its edge cases, then show what happened. Use after changing how something behaves, before saying it's done, and when a project lists it as a review.
---

Passing tests don't count here. This is about what the running app does.

1. Find out how to run it: the project's `CLAUDE.md` first, then the `run` skill. Before you start it, check which database and services it will use. They must be local or for testing, with made-up data. Never use production, and never send real messages or payments.
2. Start the app and note where its logs go.
3. Try the main path as a user would: click it, call it, or run the job. Look at the result itself: the screen, the response, the saved record.
4. Try every edge case from the plan that you can cause. For the others, name the test that covers it.
5. If the plan has a size or traffic test, run it. Give the result next to its limit, and say if it's close.
6. Read the logs and the browser console from that time. Explain every new error or warning.
7. If something is wrong, fix it (as a review in `pre-pr`, finish the other reviews first), add a test where one is possible, and try it again on the final code.
8. Stop what you started and remove the data you made.

Then show a short table: what you tried, what should happen, what happened, and the proof, such as a screenshot, a response or a log line. Below it, list what you couldn't try and why.

If the app won't run, or you couldn't try the main path, the check didn't pass. Say so and don't record it. If the change can't affect the running app, such as a docs change, that is the result.
