---
title: Saving without losing data
tags: [datastore, data, session-locking, receipts]
pinned: true
updated: 2026-12-29
source: Purchases checked in the Roblox docs, December 2026
---

## Player data

- One key per player holding everything that must save together. For a **new** game use `User_` plus the user id, and pass `{player.UserId}` as the user ids, so requests to delete someone's data can be handled. Never rename the keys of a live game without a migration.
- **Session lock** with a token, so two servers never write the same player.
- If loading fails, kick with a clear message. **Never fall back to default data.**
- Block purchases until the profile is ready.
- Autosave every 60 to 180 s with some randomness. Save soon after purchases and trades.
- `BindToClose` has 30 s. Save players in parallel and finish by about 25 s.
- Keep a version number and every old migration. Refuse to save data from a newer version.
- Anything that can change owner gets a GUID.
- Check `math.isfinite` before saving money. Never save on every income tick.

## Purchases

- New code can use `MarketplaceService:BindReceiptHandler`, with one handler per group of products. It returns `ReceiptDecision.Processed` or `NotProcessedYet`.
- `ProcessReceipt` still works. Set it exactly once in the whole game: a second one silently replaces the first.
- Never grant from `PromptProductPurchaseFinished`. It doesn't confirm a purchase.
- The same receipt can arrive twice. Record the grant and the `PurchaseId` in the same save, with no yield between them.
- Confirm only after that save worked. When unsure, `NotProcessedYet`.
- Keep the newest 100 to 200 PurchaseIds.
- Fail loudly on any product id left at 0, or the shop breaks without anyone noticing.
- A failed pass check never takes anything away.

## Test

Leave, rejoin, server shutdown, two Studio plays in a row, and a purchase in a live server.
