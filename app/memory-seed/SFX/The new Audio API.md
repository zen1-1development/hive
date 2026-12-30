---
title: The new Audio API
tags: [audio, audio-api, audioplayer, wire]
updated: 2026-12-29
source: Checked in the Roblox docs, December 2026
---

Roblox recommends the modular Audio API for **new** audio. `Sound` isn't deprecated, so leave working `Sound` code alone unless asked. Don't use both for the same job.

- 2D: `AudioPlayer` → `Wire` → `AudioDeviceOutput`
- 3D: `AudioPlayer` → `Wire` → `AudioEmitter` on a part or attachment
- 3D needs a listener: set `SoundService.DefaultListenerLocation` to `Camera` or `Character`.
- The property is `Asset`, not `AssetId`. `Volume` starts at 1, where `Sound.Volume` starts at 0.5.
- Set falloff with `AudioEmitter.DistanceAttenuationMode`, or a curve with `SetDistanceAttenuation`.
- `Play(atTime)` with `SoundService:GetMixerTime()` starts layers on the same sample.

```lua
--!strict
-- A 3D one-shot. Client side. Pool these if you play many a second.
local function play3D(parent: Instance, assetId: string, volume: number)
	local player = Instance.new("AudioPlayer")
	player.Asset = assetId
	player.Volume = volume

	local emitter = Instance.new("AudioEmitter")
	emitter:SetDistanceAttenuation({ [0] = 1, [40] = 0.5, [90] = 0 })

	local wire = Instance.new("Wire")
	wire.SourceInstance = player
	wire.TargetInstance = emitter

	player.Parent = parent
	emitter.Parent = parent
	wire.Parent = emitter

	player.Ended:Once(function()
		player:Destroy()
		emitter:Destroy()
	end)
	player:Play()
end
```

Docs: https://create.roblox.com/docs/audio/objects
