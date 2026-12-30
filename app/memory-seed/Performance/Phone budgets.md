---
title: Phone budgets
tags: [performance, mobile, budgets, draw-calls]
pinned: true
updated: 2026-12-29
---

Working targets, not Roblox limits. Pick your weakest phone and tighten them until it runs well.

| Budget | Target | Limit |
|---|---|---|
| Frame rate | 60 on mid-range phones | Never under 25 |
| Client scripts | about 2 ms a frame | |
| Client memory | about 1,000 MB | 1,400 MB |
| Loading | 10 s | 15 s |
| Draw calls | 1,000 | 2,000 |
| Triangles on screen | 500K | 1M |
| Parts in streaming range | 5,000 | 10,000 |
| Particles on screen | | 3,000 |
| Lights in view | under 20 | |
| Network per player | 50 KB/s | 100 KB/s |

- Draw calls often matter more than triangles. Textures and Decals add more of them.
- Copies batch only when they share the same mesh and SurfaceAppearance.
- Decoration: CanCollide, CanTouch and CanQuery off, no shadows on small parts.
- Pets: anchored, no Humanoid, moved by one client loop with `BulkMoveTo`.
- Give players an effects setting, and start phones on the low one. Don't steer effects by `SavedQualityLevel`; Roblox scales quality by itself.
- Clear per-player tables when players leave. `Destroy` doesn't disconnect events on other objects.
- Measure with the MicroProfiler over 30 to 90 frames, then change one thing.
- Studio runs the server and the client together, so its memory number is too high. Finish with 15 minutes on a real low-end Android phone and an older iPhone.
