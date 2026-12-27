---
name: pre-pr
description: Run the project's required reviews on the latest commit and fix what they find. Use before opening a pull request or merge request, or when a hook says reviews haven't run.
---

The tool is `node "${CLAUDE_SKILL_DIR}/../../harness/reviews.mjs"`, called `reviews` below. Run it inside the worktree you are about to open the request from.

1. Commit the work and run the project's check.
2. Use the `edge-cases` skill on the branch's full diff against its target branch. Every case needs a test or a reason.
3. Read the diff once as a teammate seeing it for the first time. What can be deleted, or made simpler or clearer, without losing one of those cases? Make those changes, run the check and commit.
4. Run `reviews status`. It prints the commit and which reviews are still to run. If the project isn't listed, say so and skip to step 8. Run every review marked TO RUN, each as the skill of that name, on that same diff. One that already ran on this exact commit counts. Run them all before fixing anything. Where a review takes instructions, also ask it: "What happens if one run passes its time limit, and what else goes down with it?"
5. Record each review once it has finished, with the commit it looked at: `reviews record <commit> "<review>" "<what it found>"`.
6. Check each finding against the code. Fix the real ones, with a test where one is possible. Say why the others are wrong or can wait. A serious finding is one that could break production, lose or expose data, or charge someone the wrong amount. If you don't fix one, for any reason, ask the user before you open the request, even if they already asked you to open it.
7. If you changed code, run the check, commit, and go back to step 4. The new commit needs its own reviews. From the second round on, a review only needs to cover what changed since the last one and the code that depends on it. After three rounds, stop and show the user what is left.
8. Open the request only if the user asked for it. Put the edge cases, the reviews and any finding you didn't fix in its description.

Never record a review that didn't run to the end. If one can't run, tell the user. Only if they say to skip it, record it as "skipped: <their reason>".
