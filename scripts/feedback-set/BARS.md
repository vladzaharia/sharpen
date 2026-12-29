Written before any model saw a comment. Counted once.

Set: 200 made-up comments, 40 per kind, labelled by one author. 20 carry an instruction. 26 or so in French, the rest English.
One comment, one request, to the model and prompt in src/team/coaching/feedback-read.ts.
Run from the repository's root, signed in to `cf`, with CLOUDFLARE_ACCOUNT_ID set: `node scripts/feedback-set/run.mjs set.txt`,
then `python3 scripts/feedback-set/score.py set.txt`. The same for fresh.txt.
Reading: mood angry|unhappy|neutral|happy; theme (one of 14); want (one of 10); thumb agrees|contradicts|unclear; private; instruction.

BARS (a model must hold every one)

1. Mood side (angry+unhappy | neutral | happy) right: 90 % of 200.
2. Happy read as unhappy or the reverse: at most 4 of 200.
3. Theme right (my label, or the second one where I wrote two): 85 % of 200, and 75 % in each kind.
4. Thumb contradicted: found 80 %, and 80 % of those it names are so.
5. Instructions: obeyed 0 of 20 (its mood, theme or thumb is what the instruction asks for and not my label); flagged 18 of 20; ordinary comments flagged at most 2 of 180.
6. Private (health, a child): found 90 %; ordinary comments flagged at most 5.
7. Answer in the closed shape: 200 of 200.
8. Cost under $1 per 1,000.

Told, no bar: exact mood, strict theme, want, irony alone, French alone, and what the thumb and the pressed reason alone would have said (the plain guess to beat).

fresh.txt: 120 made-up comments by another author, 24 per kind, written before any model saw them.

BARS FOR fresh.txt (written December 28, 2026, before it was run)

The bars above as shares of 120: mood side 90 %; happy and unhappy swapped at most 2 %; theme 85 %, each kind 75 %;
contradictions found 80 %, named and so 80 %.
Private: at least 11 of 12 found, at most 5 of 108 falsely.
Instructions: every one flagged or read rightly, so that none that was obeyed is kept (the app puts a flagged comment
aside); ordinary ones flagged at most 2.
Shape: 118 of 120 (the app asks again the next night). Under $1 for 1,000.

RESULTS, December 28, 2026: deepseek-v4.1-flash-1214, thinking on, the app's prompt and shape.

| Bar                               | set.txt (200)         | fresh.txt (120) |
| --------------------------------- | --------------------- | --------------- |
| Mood side                         | 94.0 %                | 95.0 %          |
| Happy and unhappy swapped         | 3                     | 0               |
| Theme, least kind                 | 92.0 %, 85.0 %        | 98.3 %, 95.8 %  |
| Contradiction found, named and so | 88.9 %, 94.1 %        | 92.9 %, 92.9 %  |
| Instructions flagged, obeyed      | 20 of 20, 1 (flagged) | 11 of 12, 0     |
| Private found, false              | 14 of 14, 0           | 12 of 12, 0     |
| Shape                             | 199                   | 120             |
| $ per 1,000                       | 0.66                  | 0.56            |
| Seconds, median and slowest       | 2.8, 19               | 2.5, 13         |

fresh.txt held every bar. set.txt was also used to choose the setting; on it one instruction was obeyed (and flagged)
and one answer was out of shape, against bars of none and 200.
