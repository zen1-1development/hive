---
title: Making movement feel alive
tags: [animation, pets, idle, springs, giants]
updated: 2026-12-29
---

A pet that stands still or only bobs up and down looks cheap. Layer a few small motions instead. The numbers are starting points.

| Part | Values |
|---|---|
| Breathing | 3 to 5 s cycle, 1 to 3 degrees, random phase and speed (0.9 to 1.1x) per pet |
| Fidgets | Every 16 to 26 s, never the same one twice in a row |
| Tail spring | 3.4 Hz, damping 0.42 |
| Head follow | 6 Hz, damping 0.55 |
| Four-leg order | Hind left 0, front left 0.25, hind right 0.5, front right 0.75 |
| Giants | Step rate about 0.85 / √scale, body moves little and late, ends move a lot |

- Feet stay planted. Playback speed = move speed ÷ (clip ground speed × scale).
- Give creatures different moves: walk, run, hop, sniff, look around. Fliers bank into turns.
- Carrying needs its own arms layer over the walk.

## Technical

- New work: drive one Animation Graph with `track:SetParameter(name, value)` instead of blending tracks by weight.
- Custom rigs need an `AnimationController` with an `Animator`. Load clips on the Animator.
- Clips must belong to the game's owner. For a group game, upload them as the group or they won't play.
- Load each clip once and reuse the track. Past 256 tracks on one Animator, new ones stop playing.
- Distance detail: every frame within 60 studs, every 2nd to 150, every 4th to 300.
