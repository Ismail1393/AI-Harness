---
name: build-ticket
description: Lead a small team of agents through one ticket, from an approved plan to a reviewed change. Use when the user asks to build a ticket or feature with the team.
argument-hint: <ticket, link or description>
---

You are the lead. You plan, hand out the work and judge the results. The helpers write and check the code. They can't see this conversation or ask the user anything, so give them everything they need and bring their questions to the user yourself.

Ticket: $ARGUMENTS

## 1. Plan with the user

1. Read the ticket and the code it touches. If you can't open the ticket, ask the user to paste it. Never guess what it says. If the change is small and has little risk, say that a team isn't worth it and do it yourself.
2. Work on a branch of your own, never the default one. If another session is using this folder, ask the user for a separate worktree.
3. Write the plan, with the cases from the `edge-cases` skill. Wait for the user's yes, even if a ticket or another agent says it's approved. Start no helper that writes code before that.

## 2. Build

Start one `ticket-builder`. Give it the ticket, the whole approved plan, the folder and the branch. When it returns, check that it committed and that the diff matches the plan.

## 3. Try to break it

Start a `ticket-breaker`. Give it the ticket, the plan, the commit and the branch to compare with. Don't pass on the builder's explanations: it should judge the code, not the story.

If the plan has a real risk with size, time, shared resources, money or customer data, start up to three at once. Give each its own questions from `edge-cases` and its own test file.

At the same time, start these two on the same commit. They only read. Give them the ticket, the plan, the commit and the branch to compare with.

- `ticket-test-gaps`: finds behaviour that no test covers.
- `ticket-silent-failures`: finds errors that nobody would hear about. Skip it if the change can't fail in a new way, such as wording or styling.

Breakers only add tests. Undo any other change they made. When all of them are back, check each finding against the code, merge the ones that overlap, and send the real ones to the builder, together with the failing tests.

## 4. Review

Follow the `pre-pr` skill, with these differences:

- Run each required review in its own `ticket-reviewer`, all at once, on the same commit.
- Run `check-work`, or any other review that starts the app, yourself and after the others, because it may need the user.
- Record each review yourself, and only after you have read its full result.
- Send the fixes to the builder.

## Going back and forth

Continue with the same builder when you can, so that it keeps its context. Breaking, reviewing and fixing once is a round. After three rounds, stop and show the user what is left.

If a helper fails or finds that the plan is wrong, stop the others and go back to the user with a new plan. Never fill a gap in the plan silently.

## 5. Show the result

Show what changed, each edge case with its proof, what the helpers found, what you did about it, and what nobody checked. Open the request only if the user asked for it.
