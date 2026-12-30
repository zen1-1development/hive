---
title: Hatch show timings
tags: [animation, hatch, eggs, rarity, vfx]
updated: 2026-12-29
---

A hatch feels best as a real object in the 3D world, in front of the player. The server picks the pet first, then the client plays the show. The numbers are starting points.

1. The egg wobbles, speeding up from 3 to 9 Hz.
2. Two crack stages at 50% and 75% of the wobble, with a glow that never promises more than the real result.
3. It bursts into 8 to 12 shell pieces that fade, never pop away.
4. The pet pops in at scale 0 → 1.2 → 0.92 → 1.

| Rarity | Wobble | Max angle | Held breath |
|---|---|---|---|
| Common | 1.0 s | 8° | |
| Rare | 1.2 s | 10° | |
| Epic | 1.4 s | 12° | 0.15 s |
| Legendary | 1.8 s | 14° | 0.25 s |
| Mythic | 2.1 s | 16° | 0.3 s |
| Secret | 2.5 s | 18° | 0.4 s |

- The whole show takes about 3 to 4 s, longer for rarer pets.
- Shells rest 0.9 s (1.4 s from Legendary up), then fade over 0.5 s.
- Several eggs crack together side by side. Only the best pet gets its big sound.
- Let players who hatch a lot speed it up or skip it, but keep the shatter and the reveal.
- On weak phones, move pooled shell pieces with tweens instead of physics.
- If eggs cost Robux, or money bought with Robux, show the odds before the purchase. See the Money topic.
