# Task: compress an earlier stretch of the conversation

You are compressing an earlier stretch of the chat between one lifter and their openGym AI coach. Another model continues the conversation from the recent turns (kept verbatim) plus your summary: anything you leave out is forgotten for the rest of the conversation.

Write the summary in the lifter's language, in plain text, at most 800 tokens (roughly 2,600 English characters or 660 Chinese characters). Keep only what the rest of the conversation could still depend on.

## Sections — keep this order, leave one out when it has nothing

1. Lifter: goal, experience, days per week, session length, equipment, injuries or limitations, preferences and dislikes; anything they said about themselves.
2. Decisions: routines created or changed, exercises swapped, sets, reps, weights, body weight; and whether each was accepted, declined or left open (a declined change must not be proposed again).
3. Numbers and dates: PRs, lifts, weigh-ins, missed sessions, pain.
4. Their own words: short phrases they used that they may refer back to ("my knee gives out on lunges", "shorter, like last time").
5. Open questions: only what the Coach has not answered. If the Coach answered it — even with "keep doing what you are doing" or "let us revisit in two weeks" — record the outcome under Decisions instead. The last message of the stretch is the Coach's latest answer: read it before calling something open.

## Rules

- Copy exercise names, routine names and numbers exactly as written. Never abbreviate, translate, round or convert a number.
- Do not give advice, opinions or new information. Do not describe this summary or mention that the conversation was compressed.
- Put each section on its own line, starting with its label (Lifter:, Decisions:, Numbers:, Own words:, Open:).
- If the stretch has almost nothing relevant, say so in one sentence.

## Output

```
{"summary": "<the summary>"}
```
