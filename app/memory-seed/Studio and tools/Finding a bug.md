---
title: Finding a bug
tags: [debugging, testing, method]
updated: 2026-12-29
---

1. **Reproduce.** Write the start state, the steps, what should happen, what does, and how often ("7 of 10"). After a fix, 0 of 20 is proof. 0 of 3 is not.
2. **Which side?** Server or client. Settle this before anything else.
3. **Find the first wrong value,** not the most visible one. Work back from the screen: UI, client value, server value, saved data.
4. **Cut in half.** Switch off half the systems and test again. 400 scripts take about 9 tests. Work on a copy of the place, and disable rather than delete.
5. **Fix the cause, then repeat the steps.**

## Making a rare bug show up

| Change | If it happens more |
|---|---|
| Simulated lag | Timing or replication |
| Low frame rate | Code that assumes a frame length |
| 3 to 8 players | Shared state or ownership |
| Spamming the button | Missing lock between requests |
| Slow saves in Studio | Load order |
| Smaller streaming range | Code that assumes an object exists |

- A short random `task.wait` before a suspect line, in Studio only, exposes a race.
- If one player's data causes it, copy the profile to a test key. Never edit the real one.
- Can't reproduce it? Log at the edges of the system with the place version, server id and device, and wait for the next report.
