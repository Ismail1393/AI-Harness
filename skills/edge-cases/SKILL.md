---
name: edge-cases
description: List what could go wrong with a change and settle each case with a test or a reason. Use before writing code that changes behaviour, and again when reviewing it.
---

The usual miss is a case nobody mentioned. Find those cases before you write the code.

1. Read the code you will change, what calls it, and where it runs: which app, job or queue, and that app's limits.
2. Go through the questions below. Write down only cases that can really happen here, worst first.
3. Put the list in the plan, before you code. Each line has the case, what should happen, and how it's settled: a test, or one reason it needs none.
4. If size, time or traffic is a real risk here, add one test with a clear limit (see below). Most changes don't need one.
5. If the right behaviour is a product decision, ask. Don't choose silently.
6. Write the tests with the code. At the end, check the list against the final code and put it in the pull request under "Edge cases".

## Size and traffic tests

- **Size:** one run as big as the largest customer's, for syncs, queues, imports and reports. For example: 10,000 records finish in under 10 minutes.
- **Traffic:** many requests at once, for webhooks, public APIs and busy pages. For example: 200 requests a second for a minute, with no errors and 95% answered within a second.

Ask for the real sizes and limits if the project doesn't say. Never run these against production. Use made-up data, and stand-ins for other companies' services. Keep slow ones out of the project's normal check.

## Questions

- **Size and time:** What does the largest customer's data do to this? What happens if one run goes past the time limit: does it stop cleanly, continue where it stopped, or start again and hit the limit forever?
- **What it shares:** What else runs in the same app, process, queue, database or connection pool? If this hangs, crashes or uses everything, what goes down with it?
- **Twice or at once:** What if it's retried, delivered twice, double-clicked, or two people or workers do it together?
- **Halfway:** What if it stops between two steps? What is saved, and does running it again repair or repeat it?
- **Other services:** What if one is slow, down, limits us or returns something unexpected? Is there a timeout, and do retries end?
- **Input:** Empty, missing, zero, negative, duplicate, very long, odd characters, wrong type.
- **Existing data:** Do records from before this change still work? What about old and new code running together during a deploy?
- **Who:** Another customer's data, a missing permission, an expired session.
- **Dates and money:** Time zones, clock changes, month ends, rounding.
- **When it fails:** Who finds out, and how? Can it be turned off or undone?
