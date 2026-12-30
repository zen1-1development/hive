---
title: The 8 layers of a big effect
tags: [vfx, layers, particles, impact]
pinned: true
updated: 2026-12-29
---

Use all eight for headline moments only: rare catches, reveals, big impacts, level-ups, purchases. Small, frequent effects stay light.

| # | Layer | What it does | Typical build |
|---|---|---|---|
| 1 | Peak | The hot flash at the hit | Star sprite, 0.03 to 0.09 s, Brightness 10 to 40, ZOffset 4 to 10 |
| 2 | Form | The shape people read | Slash cards, beam arc, splash, 0.2 to 0.4 s |
| 3 | Dark twin | Contrast, so it isn't a white blob | Dark smoke at LightEmission 0, or a dark ring at 0.25 |
| 4 | Motion | Which way it travels | Streaks along the swing, not radial |
| 5 | Contact | Where it meets the floor | Flat ring, cracks, dust, 0.3 to 0.7 s |
| 6 | Debris | Small bits | Sparks and shards with gravity and drag, 0.3 to 0.8 s |
| 7 | Tail | How it fades | Haze or wisps at very low brightness, 0.6 to 2 s |
| 8 | Light | Lights the surroundings | PointLight about 2.6 bright, range up to twice the burst |

## Rules that keep it premium

- Write the layer table before building anything.
- Every bright stack gets one dark layer.
- White core, colour at the edge, dark rim. One base hue plus one hot accent.
- If an effect feels long, it is far too long.
- Fire everything from animation markers, not guessed delays.

## When the screen washes out

A light at brightness 8 over about 50 studs with fully additive flames turns the whole screen one colour. Try a light of about 2.6, flames at LightEmission 0.55 and dark smoke at LightInfluence 0.15. A burst behind a full-screen card is never seen, so fire it when the card closes.
