---
title: ParticleEmitter traps
tags: [vfx, particles, particleemitter, flipbooks]
updated: 2026-12-29
source: Limits checked in the Roblox docs, December 2026
---

- **Set `LightInfluence = 0` yourself.** Emitters inserted in Studio default to 1 and go dark in the shade.
- **Brightness goes down as size goes up.** Sprites of 5 to 20 studs: 0.001 to 0.1. Specks under 0.5 studs: 5 to 30.
- **Scale `Emit()` bursts yourself.** Multiply the count by your own detail setting, so weak phones draw fewer.
- **`Rate` caps at 400 a second, 100 on phones.** `Lifetime` caps at 20 s.
- **`Acceleration` is world space.** It does not turn with the emitter.
- **`Sphere` and `Cylinder` shapes** don't display correctly on an Attachment. Use a part.
- **Rate emission doesn't run in Edit mode.** Bursts do.
- **Fresh uploads can take a minute to load.** Don't call a texture broken before that.
- **Flipbooks:** 2x2, 4x4, 8x8 or a custom grid. Devices low on memory switch them off, so frame one must look right alone.
- `LockedToPart` keeps particles on the body (auras). `VelocityInheritance` only gives a starting push (dust).

## Quality-aware burst

```lua
--!strict
-- Emitters may carry EmitCount, EmitDelay and MinDetail attributes.
local Burst = { detail = 1 } -- 0 to 1, from your graphics setting

local function emitOne(emitter: ParticleEmitter, scale: number)
	local count = emitter:GetAttribute("EmitCount")
	local minDetail = emitter:GetAttribute("MinDetail")
	if type(minDetail) == "number" and Burst.detail < minDetail then
		return
	end
	local n = if type(count) == "number" then count else 1
	emitter:Emit(math.max(1, math.round(n * scale * Burst.detail)))
end

function Burst.play(root: Instance, scale: number?)
	for _, d in root:GetDescendants() do
		if not d:IsA("ParticleEmitter") then
			continue
		end
		local delay = d:GetAttribute("EmitDelay")
		if type(delay) == "number" and delay > 0 then
			task.delay(delay, function()
				if d.Parent then
					emitOne(d, scale or 1)
				end
			end)
		else
			emitOne(d, scale or 1)
		end
	end
end

return Burst
```
