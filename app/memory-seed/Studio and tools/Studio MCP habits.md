---
title: Studio MCP habits
tags: [mcp, studio, testing, tooling]
pinned: true
updated: 2026-12-29
source: Checked against the Studio MCP server, December 2026
---

Switch it on in Studio: Assistant, the ... menu, Manage MCP Servers, Enable Studio as MCP server.

## Before editing

- `list_roblox_studios` first. Pick the game by place id; the studio id changes when a place closes or Studio restarts. Several games may be open.
- `get_studio_state` next. Stop Play before editing, unless the tool says it can reach Edit during a playtest.
- Read a script before editing it, and again after a sync.

## Exact parameters

- `start_stop_play`: `is_start: true` or `false`
- `execute_luau`: `code` and `datamodel_type` ("Edit", "Client" or "Server")
- `script_read` range: `should_read_entire_file: false`, `start_line_one_indexed`, `end_line_one_indexed_inclusive`
- `screen_capture` needs a `capture_id`

## Traps

- **Don't `require` game modules from `execute_luau` in Play.** It runs a second copy with its own state and can break the running game. Use remotes or attributes.
- A capture that times out usually means Studio's window is covered or minimised. Uncover it and try once more.
- `screen_capture` can leave out AlwaysOnTop billboards. Check the object exists before calling it missing.
- Scripts over 200,000 characters: `ScriptEditorService:UpdateSourceAsync`.
- `execute_luau` freezes Studio until the code yields. Split heavy work into chunks.
- Permission errors need the place's owner. Don't retry them.
- Test anything that involves more than one player with two players.
- Delete test objects when the test is over.
