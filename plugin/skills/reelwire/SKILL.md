---
name: reelwire
description: Edit videos in the user's open Reelwire browser tab using MCP tools.
---

# Reelwire editing workflow

1. Call `get_project` first. Clip ids change after splits, so read it again after large edits.
2. Call `listen` to find silent stretches and `transcribe` for timed words before cutting.
3. Call `look` to inspect real rendered frames before and after visual changes.
4. Send related timeline operations together in one `edit` call with a short descriptive `label` (each call is one atomic undo step).
5. Use `catalog` for built-in effects, transitions, generators, text styles, and fonts. Use `create_effect` to add custom GLSL ES 3.00 shaders when needed.
6. Only call `export_video` when the user explicitly asks to export a file.
7. If a call reports no editor is open, call `open_editor`. If a job is still running, call `wait`.
