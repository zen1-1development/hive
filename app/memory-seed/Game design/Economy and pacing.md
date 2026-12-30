---
title: Economy and pacing
tags: [economy, balancing, progression, rarity]
updated: 2026-12-29
---

Starting points. Simulate them with your own prices before you trust them.

- Early gates cost 2 to 4 minutes of the player's current income. Past 4 to 5, players start to leave.
- Sources against sinks: 1.0 to 1.3 for mid-game players.
- Add bonuses within a category, multiply between categories, and cap each one.
- Work out income from a start time instead of adding a little every frame.
- Whole numbers are exact up to about 9e15.
- Repeating costs grow by a fixed step: `cost = start * r ^ level`, with r from 1.07 to 1.25.
- Plan something to spend on at the very top.
- Events: absolute start and end times in UTC, always with a countdown.
- Shared shop stock: seed a roll from `os.time() // 300` plus a server-only secret, and every server agrees without messages.
- Rebirth isn't a must. Add it only when the loop runs out of goals.

Be generous early: more luck and rewards at the start, not an easier game overall.
