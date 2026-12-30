---
title: Remotes and security
tags: [remotes, security, exploits, networking, luau]
updated: 2026-12-29
---

The server owns cash, items, positions that matter, rolls and stock. The client owns pets on screen, effects and UI.

## Check every remote in this order

1. Rate limit
2. Types, and no extra arguments
3. Bounds: NaN, infinity, whole numbers, string length
4. Ownership and state
5. A per-player lock if the handler yields or moves value
6. Act
7. Count violations. Never kick on the first one.

- Use the `player` Roblox passes in, never an id from the message. Send ids, not Instances.
- Never call `InvokeClient`.
- Prompts and `Touched` can be faked. Check the distance again on the server.
- **Spend first, then yield.** A yield between checking and spending duplicates items.
- Anything the client receives can be read by an exploiter: codes, odds secrets and hidden positions stay on the server.
- Token buckets (per second / burst), as a start: hatch 2/3, equip 5/10, buy 4/6, sell 2/4, rebirth 1/3.

## Structure

- One server Script, one client LocalScript, everything else modules.
- `init` creates remotes, then `start` runs each system in its own protected thread.
- `--!strict`, the `task` library, balance numbers in frozen Config tables, split a system past about 500 lines.
- Lasting public state goes in attributes, moments in RemoteEvents, cosmetics in UnreliableRemoteEvents.
