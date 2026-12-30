---
title: Toasts and pop-ups
tags: [ui, notifications, toasts, hud]
updated: 2026-12-29
---

Pick the channel first, then the look. Too many pop-ups is one of the quickest ways to annoy players.

| Message | Where it goes |
|---|---|
| Result at the spot (+5, damage) | Floating number, 0.6 to 1.2 s |
| Item, quest step, friend joined | Toast, 2.5 to 7 s |
| Level up, rare drop, new zone | Centre banner, 2 to 4 s, queued |
| Not enough cash, bag full | On the button itself: shake it, show what's missing |
| Something that can't be undone | A window that asks |
| Gifts and offline rewards | A badge that stays until claimed |

## Toast rules

- At once: 2 to 3 on phones, 4 to 5 on PC. Top centre or upper right; the bottom right belongs to the jump button.
- Time on screen: `math.clamp(1.6 + words * 0.3, 2.5, 7)` seconds.
- Merge repeats: cash within 1.5 s becomes one total, the same item becomes "x3", quest progress replaces itself.
- Cap the waiting line at 8 to 10 and drop stale ones.
- One queue for everything that pops up. At most one unprompted offer per session.

## Structure

Send a kind and its values from the server (`ItemObtained`, item, count), never finished text. The client picks the icon, merges and translates.
