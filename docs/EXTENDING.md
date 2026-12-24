# Extending Reelwire

From least to most work:

| You want | You touch | Rebuild? |
|---|---|---|
| A new effect, transition or background | One JSON file | No |
| A repeatable job for your agent | One Markdown file | No |
| A look for text or captions | `TEXT_STYLES` in `src/core/registry.ts` | Yes |
| Something else that Review finds | `src/core/review.ts` | Yes |
| A new kind of edit | `src/core/ops.ts` | Yes |
| A new agent tool | `src/shared/tools.ts` and `src/ui/agent/tools.ts` | Yes |

## Effects, transitions and backgrounds

Each one is data: a name, some parameters and a GLSL function. [`examples/packs/print-shop.json`](../examples/packs/print-shop.json) has one of each. Try it: open the **Effects** or **Transitions** tab, press **Import pack**, and choose that file.

```json
[{
  "kind": "transition", "id": "blinds", "name": "Blinds", "description": "The new shot opens through slats.",
  "params": [{ "name": "slats", "type": "number", "default": 9, "min": 2, "max": 30, "step": 1 }],
  "glsl": "vec4 transition(vec2 uv){ return fract(uv.x * slats) < progress ? getToColor(uv) : getFromColor(uv); }"
}]
```

| Kind | Write | Read the picture with |
|---|---|---|
| `effect` | `vec4 effect(vec2 uv)` | `src(uv)` |
| `transition` | `vec4 transition(vec2 uv)` | `getFromColor(uv)`, `getToColor(uv)`, `progress` from 0 to 1 |
| `generator` | `vec4 generate(vec2 uv)` | nothing; it makes the picture |

- `uv` is (0,0) at the bottom left and (1,1) at the top right.
- `time` (seconds), `resolution` (pixels) and `ratio` (width / height) are always there.
- Each parameter becomes a uniform with its own name: `number` is a float, `color` a vec3, `bool` a float of 0 or 1. Do not declare them, and do not use GLSL's own names such as `dot` or `mix`.
- Transitions from [gl-transitions.com](https://gl-transitions.com) use the same functions. Remove their `uniform` lines and list those values under `params`.

The sliders, the preview tiles, the agent's catalogue and the export all read this one definition. Your agent can write one too: ask for "a VHS effect", then use **Save pack** to share it.

A pack is code that runs on your graphics card. It cannot read files or reach the network, but a badly written one can freeze the picture, so read packs from people you do not know.

## Jobs for your agent

A job is a Markdown file of steps. [`plugin/skills/batch-edit/SKILL.md`](../plugin/skills/batch-edit/SKILL.md) repeats one edit over a whole folder. Add your own folder next to it, then run `claude --plugin-dir /path/to/reelwire/plugin`. You can also have the agent write it: do the job once together, then ask it to save the steps.

## A look for text or captions

Add an entry to `TEXT_STYLES` in `src/core/registry.ts`. With `words`, the number of words that show at once, it becomes a look for captions; `spoken` then says how the spoken word stands out. The tiles, the agent's catalogue and the export read the same list.

## Something else that Review finds

Add a check to `CHECKS` in `src/core/review.ts`. It returns a sentence, the places, and, where a repair is safe, the operations that do it. A repair must not cause the next finding, and must not take away anything that is said. Put it into `ORDER` as well if it can be repaired, and name it in the `review` tool in `src/shared/tools.ts`.

## A new kind of edit

Every change, by mouse or by agent, is an operation in `src/core/ops.ts`:

1. Add its shape to the `Op` type and a `case` to `applyOp`. Return a new project; never change the old one. Call `fail('...')` with a message that says how to fix the problem, because agents read it.
2. List its fields in `FIELDS` in `src/core/checks.ts`. A field that is not listed is refused, so that a typing mistake never passes in silence.
3. Add a test to `test/edits.test.ts`.
4. Describe it in the `EDIT` text in `src/shared/tools.ts`, so agents know it exists. Keep that text under 4,096 characters: Claude Code cuts off the rest.

Undo, autosave and the history panel work without further changes.

## A new agent tool

Add an entry to `TOOLS` in `src/shared/tools.ts` and a `case` to `runTool` in `src/ui/agent/tools.ts`. Anything that may take over 40 seconds must be a job (see `transcribe`), because Codex gives up on a call after 60 seconds. `npm run e2e -- mcp` uses every tool the way an agent does.

## Something made by others

Packages are listed in `licences.txt` by themselves, with their terms. For anything else, such as a model or a piece of code, put a text called `<name>.LICENSE.txt` next to it in `src`. Every build adds it to the list.
