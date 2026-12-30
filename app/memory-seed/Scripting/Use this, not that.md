---
title: Use this, not that
tags: [luau, api, best-practices, input, characters]
pinned: true
updated: 2026-12-29
source: Checked in the Roblox docs, December 2026
---

Roblox changes faster than any model's training. Before building, ask the Studio MCP for `get_best_practices` and the matching skill.

| Use | Instead of |
|---|---|
| `InputContext`, `InputAction`, `InputBinding` | `ContextActionService` (planned for deprecation), `InputBegan` for gameplay |
| `UserInputService.PreferredInput` | `TouchEnabled` checks |
| Server Authority (`Workspace.AuthorityMode`) | Home-made speed and teleport checks |
| Character Controller Library (beta) | `WalkSpeed` and `ChangeState` tricks |
| `AnimationConstraint` joints | `Motor6D` edits on R15 players |
| Animation Graphs with `SetParameter` | Blending tracks by weight |
| `AudioPlayer`, `AudioEmitter`, `Wire` for new audio | New `Sound` systems |
| `SLIM` level of detail | `StreamingMesh` (legacy) |
| `Terrain:SetMaterialSlot` | Overriding a base material to restyle one area |
| `Player.Presence` | Starting rounds the moment a player joins |
| `TeleportAsync`, with `Player.PartyId` to find friends | `TeleportPartyAsync` (deprecated) |
| `BindReceiptHandler` for new purchase code | A second `ProcessReceipt` |
| `User_{UserId}` data keys | Keys from names or random ids |

- Server Authority, the character library and the input setting are switched on by hand in Studio. Scripts can't do it.
- Working older code in a live game can stay. Change it when there is a reason.
