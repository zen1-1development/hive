---
title: VFX recipes and budgets
tags: [vfx, recipes, budgets, performance]
updated: 2026-12-29
---

Starting points to tune in your own game.

## Recipes

| Effect | Build |
|---|---|
| Slash | 6 to 8 flipbook cards on one attachment, life 0.3, constant size 10 to 17, `VelocityPerpendicular`, a different texture per card, plus one faint glow copy at 1.3x |
| Sparks | `VelocityParallel`, Speed 68 to 170, Acceleration (0, -129, 0), Drag 4.8, size 3.5 to 0 |
| Debris that hangs | Speed 80 to 100, Drag 7, gravity about -31 |
| Ground burst | 3 to 6 ring cards, size 0 to 25-35 eased out, big rings at Brightness 0.15 or less |
| Lightning | 4x4 OneShot flipbooks at Rate 10, or 5 neon segments with 3 studs of jitter, 10 ms apart |
| Water | Splash cards at LightEmission -0.1 to -0.5 and Brightness 10 to 45, then mist |
| Aura | Breathing sprites (life 2, Rate 1, LockedToPart), rising specks, a decal at the feet |

## Budgets

- About 40 particles per pet, 3,000 on screen.
- One ground ring at a time. At most 3 big pieces covering up to 35% of the screen.
- Bursts last 1.4 s or less.
- At most 2 lights per effect, no shadows.
- Other players' effects run at half detail and drop decoration beyond about 160 studs.
- Keep glow to a small part of a model, or its shape disappears.

## Structure

- The server says what happened. Each client builds the effect.
- Keep templates in ReplicatedStorage, pool them, recolour by role (main, hot, dark).
- When two systems can draw the same moment, let one claim it, or you get two explosions in one spot.
- Bake textures and upload them. EditableImage and EditableMesh are for building, not for live effects.
- Check in the darkest and brightest zone, on a phone, at real camera distance.
