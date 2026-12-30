---
title: Maps and lighting
tags: [world-building, lighting, layout, streaming]
updated: 2026-12-29
source: Streaming checked in the Roblox docs, December 2026
---

## Layout

- Compact and easy to read: wide paths, one landmark per zone, shops where players already walk.
- Every prop has a reason to be there. Random scatter reads as clutter.
- Things players use are real objects in the map with an icon and a name above them.
- Arrows or chevrons on the ground guide better than floating text.

## Bright cartoon lighting, one starting point

| Object | Settings |
|---|---|
| Lighting | Brightness 2.5, Ambient (110, 110, 125), OutdoorAmbient (150, 150, 160), ColorShift_Top (255, 240, 215), ClockTime 13.5, EnvironmentDiffuseScale 0.3, EnvironmentSpecularScale 0, GlobalShadows on |
| Atmosphere | Density 0.25, Offset 0.1, Haze 0.5, Glare 0, Color (200, 225, 255), Decay (120, 160, 210) |
| Bloom | Intensity 0.5, Size 24, Threshold 1.2 |
| ColorCorrection | Brightness 0.02, Contrast 0.08, Saturation 0.15 |

Check the map without shadows and in greyscale. Things players use must still stand out.

## Streaming

- With streaming on, use `WaitForChild` with a timeout and don't assume something in Workspace is there.
- The player's own base: `PersistentPerPlayer`. Models a script needs whole: `Atomic`.
- Distant scenery: `Model.LevelOfDetail = SLIM` replaces the older `StreamingMesh`. For models that never move or change.
- `Lighting.Technology` and the streaming settings can't be set from scripts. Change them in Studio.
