---
title: Pets, props and studs
tags: [modeling, pets, studs, blender, import]
updated: 2026-12-29
source: Mesh limit checked in the Roblox docs, December 2026
---

Pick one model style for the whole game (studded parts, faceted low-poly, smooth) and get one finished example right before making the rest.

## Shape

- One bold exaggerated feature per creature, tapered limbs.
- Eyes sit in sockets and hold the brightest pixels.
- Check the outline from four sides, then from the real game camera on a phone.
- Rarer can simply mean bigger. Giants need their own space.

## Budgets

| Asset | Triangles | Texture |
|---|---|---|
| Pet | 2,000 to 5,000 | 1K |
| Giant | up to about 10,000 | 2K |
| Engine limit per mesh | 20,000 | |

The first two are rules of thumb. The last one is Roblox's own limit.

## Studs

- Use a tiled texture or a normal map, not real geometry. Keep one stud size across the game.
- Scaling a mesh up scales its studs too, so set the density per size class.

## Blender to Roblox

- 1 unit = 1 stud. Apply transforms. Model at final size.
- One skinned mesh for anything with a neck or tail. At most 4 weights per vertex.
- Importer: check the rig type, the scale unit, Merge Meshes and the creator (your group for a group game) before you press Import.
- Check the size and the facing of the first import. FBX files often arrive 100 times too big or turned around.
- Clone meshes instead of importing them again, or they won't batch.
