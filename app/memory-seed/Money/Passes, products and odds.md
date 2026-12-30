---
title: Passes, products and odds
tags: [monetization, game-passes, policy, odds]
updated: 2026-12-29
source: Roblox paid random items policy, December 2026
---

Platform rules change. Check the Creator Hub before relying on this note.

## Paid random items

- This covers eggs, spins, luck boosts, pity systems and shop refreshes bought with Robux, or with currency bought with Robux. Selling coins for Robux makes everything random that coins buy a paid random item.
- Check `PolicyService:GetPolicyInfoForPlayerAsync` for each player. If `ArePaidRandomItemsRestricted`, hide it, sell the result directly or offer a free way to earn it, and enforce that on the server. If the check fails, treat the player as restricted.
- Show every outcome and its odds as a percentage before the purchase, adding up to 100%. Update them while a luck boost or a pity counter changes them.
- A long list may sit behind a button that says "Details" or "Info". A lone (i) symbol isn't enough.
- Allow trading of paid items only if `IsPaidItemTradingAllowed`.
- Rewarded video ads can't give random items.

## Shop

- Start with 3 to 5 passes. Things players buy again are developer products.
- Cards: one bright colour, a big picture, a title, the price button.
- One unprompted offer per session at most, and never in the first minute.
- No fake timers, fake odds or guilt messages. Many players are children.
- Never reward likes or favourites.
- Passes can have free trials. `UserOwnsGamePassAsync` is true during a trial, so check `Owned` from `GetPassOwnershipAsync` before granting something permanent.

The code side of purchases is in the Saving topic.
