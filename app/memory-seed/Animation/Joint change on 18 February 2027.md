---
title: Joint change on 18 February 2027
tags: [animation, rigging, r15, motor6d, deadline]
pinned: true
updated: 2026-12-29
source: Roblox announcement of 1 December 2026
---

> [!warning] Every R15 game switches on 18 February 2027, with no opt-out
> The engine then builds R15 avatars with `AnimationConstraint` joints instead of `Motor6D`. Code that looks for Motor6Ds or writes `C0` or `C1` on players breaks. R6, and models that already hold Motor6Ds, don't change.

## Check each live game for

- `IsA("Motor6D")` or `FindFirstChildWhichIsA("Motor6D")` on player characters
- Writes to `C0`, `C1`, `Part0` or `Part1`
- `AccessoryWeld`. Rigid accessories now use `AccessoryRigidConstraint`.
- Ragdolls that swap Motor6Ds for ball sockets
- Code that moves attachment CFrames for poses

## Use instead

- Pose: `joint.Transform = offset * joint.Transform` in a client `PreSimulation` handler, skipped while `Animator.EvaluationThrottled` is true.
- Look-at and reach: `IKControl`. It now respects the limits on each joint's `BallSocketConstraint`.
- Ragdoll deaths: `StarterPlayer.CharacterBreakJointsOnDeath = false`.
- Pick joints by class. One body joint holds both an `AnimationConstraint` and a `BallSocketConstraint`.

Test in a copy of the place with `StarterPlayer.AvatarJointUpgrade` switched on in Studio (scripts can't change it): animations, ragdolls, accessories, weapons, VR.

Announcement: https://devforum.roblox.com/t/action-required-avatar-joint-upgrade-on-february-18/5011479
