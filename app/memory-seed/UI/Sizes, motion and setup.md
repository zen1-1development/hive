---
title: Sizes, motion and setup
tags: [ui, mobile, motion, screengui, layout]
updated: 2026-12-29
---

## ScreenGui

- `ResetOnSpawn = false`, `ZIndexBehavior = Sibling`, `ScreenInsets = DeviceSafeInsets`.
- Give DisplayOrder fixed bands, for example HUD 5 to 20, panels 20 to 100, toasts 100 to 199, tutorial 200 to 299, loading 1000+.

## Phone sizes

- Text drawn at 12 px or more. Tap targets 44 px or more, 48 on the HUD. Gaps 8 px or more.
- A big close button in the same place on every window.
- Test at 844 x 390 and 667 x 375, plus a phone with a notch.
- Keep the bottom left clear for the thumbstick and the bottom right clear for jump.
- Pick layouts from `UserInputService.PreferredInput`, not `TouchEnabled`.

## Motion

| Moment | Values |
|---|---|
| Window opens | UIScale 0.92 to 1, about 0.14 s, Back Out |
| Window closes | 0.12 to 0.14 s, Quad In, never Back In |
| Hover, press | 1.06, 0.94 |
| List items | 0.03 to 0.07 s apart, at most 0.4 s in total |
| Counters | Roll to 99% in about 0.4 s |
| Floating numbers | Rise 3 studs over 0.8 s, pooled, 12 at most |

- Tween `UIScale`, not `Size`. Avoid tweening `UIStroke.Thickness`.
- Buttons work from the first frame, before the animation ends.

## Behaviour

- One panel open at a time. Backdrop tap and gamepad B also close it.
- Nothing pops up in the first 30 seconds.
- New windows must work with a controller.
- Respect `ReducedMotionEnabled`, `PreferredTextSize` and `PreferredTransparency` on `GuiService`.
