---
title: Hit-stop and shake numbers
tags: [animation, combat, hit-stop, camera-shake, game-feel]
updated: 2026-12-29
---

Give every hit one strength number and work out the rest from it. Hit-stop = `0.03 + 0.045 * strength` seconds. Trauma and kick are starting points to tune.

| Hit | Strength | Hit-stop | Trauma | Camera kick (screen height) |
|---|---|---|---|---|
| Light | 0.30 | none | 0 | none |
| Medium | 0.45 | 50 ms | 0.12 | 0.25% |
| Heavy | 0.80 | 66 ms | 0.25 | 0.5% |
| Finisher | 1.00 | 75 ms | 0.35 | 0.8% |
| Ultimate | 1.30 | 89 ms | 0.60 | 1.2% |

- Visible shake is trauma squared, so small hits only build up in a flurry.
- One hit-stop per swing, however many targets it hits.
- At most 140 ms of hit-stop in any 0.6 s. Keep room for the finisher.
- Stops under about 66 ms are unreliable on 30 fps phones. Don't hang anything important on them.
- White flashes: count one or two rendered frames, not seconds.
- Shake looks almost twice as strong when zoomed to FOV 40. Scale it by `tan(FOV / 2) / tan(35°)`.
- Cap shake noise at 0.4 x the frame rate, or phones show random jumps.
- Rotate the camera for impacts. Move it only when the ground itself shook.
- Give players a shake slider, and turn shake down when `GuiService.ReducedMotionEnabled` is on.
