---
title: Sound effect list
tags: [sfx, sound, audio, ui, hatch]
pinned: true
updated: 2026-12-29
---

Every action gets a short, clean sound from one palette. Volumes are `Sound.Volume` before the group volume.

| Event | Sound | Length | Pitch | Volume |
|---|---|---|---|---|
| Button | Soft rounded pop, no tail | 0.05-0.12 s | ±6% | 0.4 |
| Hover (PC) | Quiet higher tick | 0.03-0.06 s | ±8% | 0.15 |
| Window opens | Rising whoosh-pop | 0.15-0.3 s | ±4% | 0.35 |
| Window closes | Lower, falling | 0.12-0.25 s | ±4% | 0.3 |
| Buy with cash | Coin flourish and chime | 0.4-0.8 s | ±3% | 0.6 |
| Buy with Robux | Sparkle sweep, warm chord | 1-1.8 s | none | 0.7 |
| Not enough money | Friendly low bonk, never a buzzer | 0.2-0.35 s | ±3% | 0.45 |
| Coin pickup | Bright ding, climbs in a combo | 0.1-0.25 s | ±1% | 0.35 |
| Level up | Rising arpeggio to a major chord | 1-2 s | none | 0.65 |
| Quest done | Stamp thud and chime | 0.6-1 s | ±2% | 0.6 |

## Hatch and reveal

1. Wobble ticks, each a little higher and closer together.
2. Two cracks, the second bigger and louder.
3. Toy-like shatter, not real glass.
4. Reveal by rarity: Common 0.3-0.5 s, Rare 0.7-1 s, Epic 1-1.5 s, Legendary 1.5-2.5 s, Mythic 2-3 s, Secret 2.5-4 s with a sound used nowhere else.

A player should know the rarity with their eyes closed. Several eggs at once share one crack sound and play only the best reveal.

## Combos

Raise the pitch along a pentatonic scale (0, 2, 4, 7, 9, 12 semitones), cap at one octave, reset after 0.5 to 0.8 s without a pickup.
