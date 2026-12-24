# Reelwire: research, architecture and roadmap

*22 December 2026. "Reelwire" is a working name. Sections 1 to 9 were written before any code. Section 10, added the same day after the MVP was built, checks the plan against the result. Section 11, from 24 December, says what came after it and why it is built that way.*

**The idea:** a free, open-source video editor that opens in a browser tab, and that Claude Code or Codex can drive while you watch. The AI is never inside the editor. The editor is a tool that your agent uses.

**The decision in one paragraph:** build a new editor instead of forking OpenCut. Write it in TypeScript, and run decoding, compositing and export in a Web Worker on WebCodecs and WebGL2. Connect agents through one small local bridge that speaks MCP. Do not write the engine in Rust for now: the measurements below show that OpenCut's Rust compositor is where its slow path lives, and that the fix is about where frames travel, not which language moves them.

---

## 1. What OpenCut is

There are two OpenCuts.

| | `OpenCut` (main repo, 100k stars) | `opencut-classic` (what opencut.app runs) |
|---|---|---|
| State | Rewrite. Editor route says "Coming soon" | Working editor, archived May 2026 |
| Last commit | 24 Sep 2026; several open "is this dead?" issues | 17 May 2026 |
| Stack | TanStack Start, GPUI desktop shell, Elysia API | Next.js 16, React 19, Zustand, Rust/wgpu compiled to WASM |
| Size | ~130 files, mostly stock UI components | ~91k lines TypeScript, ~4.8k lines Rust and shaders |

**How classic works.** An `EditorCore` singleton owns 12 managers. Edits are command objects with undo. Time is an integer at 120,000 ticks per second. A scene has overlay tracks, one main track and audio tracks. For each frame, TypeScript resolves the scene into a frame descriptor, and the Rust compositor draws it. Mediabunny handles decoding and muxing. Projects live in IndexedDB, media is copied into browser storage.

**Worth copying:** integer time, commands with undo, a registry for effects, local-first storage.

**Missing or stubbed:** transitions ("coming soon"), adjustments ("coming soon"), freeze frame ("coming soon"), stickers (empty), one effect in total (blur). There is no API, plugin system or agent access.

## 2. What I measured

Setup: production build of classic, Chrome 159 on Linux, Intel UHD graphics, 8 threads, 7 GB RAM. One 60 s 1080p30 H.264 clip on the timeline, nothing else.

| | OpenCut classic | Direct-path spike |
|---|---|---|
| UI frame rate during playback | **36 fps** (60 when idle) | not applicable (runs in a worker) |
| Cost per 1080p frame | 27.3 ms (path reproduced in the spike) | **9.0 ms** |
| Picture updates while scrubbing | ~8 per second | 64 ms median seek (~15 per second) |
| Export of 60 s | **69.7 s** | **22.6 s**, same file size |
| Export of 10 min | sits at 5% for 14 s, then ~0.15% per second; up to 1.9 GB RAM | not measured |

The spike draws a single layer with no audio, so treat its export time as a floor, not a promise.

### Why it is slow

1. **Every frame goes GPU → CPU → GPU, on the main thread.** 46% of main-thread time during playback is `getImageData`. When WebGPU is missing, `rust/crates/gpu/src/context.rs:536` reads the whole frame back, copies it again, then uploads it. WebGPU was missing in stock Chrome on this machine, so this is the normal path for users like this one.
2. **Everything shares one thread.** Decode handling, compositing and React all compete, so the interface stutters when the video plays.
3. **One decoder per media file.** Two clips cut from the same file, visible at once, make it seek back and forth.
4. **Export builds everything in memory.** All audio is decoded and mixed before the first video frame (the "stuck at 5%" reports), and the finished file is one RAM buffer (the "Array buffer allocation failed" report).

I did not reproduce a permanent hang at 5%. On this machine it was a 14 s stall.

### Other friction found while installing and using it

- `bun run build` fails on a clean clone: two Next.js versions are installed and their types conflict.
- First run shows three text dialogs before you can do anything.
- After importing a clip the timeline stays empty, and the "add" button only appears on hover.
- "MP4" export silently contains Opus audio where the browser has no AAC encoder (Chrome on Linux). Many players will not play the sound.

## 3. The field is not empty

"Browser timeline plus MCP server" already exists, and anyone launching this should know it.

| Project | Stars | Shape |
|---|---|---|
| FreeCut | 2.4k | Strong browser editor, WebGPU-first. No agent access mentioned in its README |
| FableCut | 864 | `npx fablecut`, JSON timeline, MCP. Fast export wants ffmpeg |
| MakeMyClip | 135 | ffmpeg-based, transcript editing, plugins for Claude and Codex |
| Cutlass | 116 | Native Rust app with built-in agent and MCP |
| CutVoke | 77 | Desktop app, Python engine, MCP |
| Frontstage | 18 | Browser + Windows. MCP only in the desktop app. GPL |
| Cutline | 2 | Closest in design. Needs clone, pnpm, ffmpeg |

So "it has MCP" is not a differentiator. These are the gaps I would compete on:

1. **Onboarding.** Every one of these with agent access needs an install, a clone or ffmpeg first. The editor should open and be useful in a tab, and connecting an agent should be one pasted line with live confirmation.
2. **Agents that can see and extend.** The agent gets rendered frames back after an edit, and can write a new effect or transition as a small shader, get compile errors, look at the result and keep it.
3. **Speed on ordinary laptops.** Not only on machines with WebGPU and hardware codecs.

## 4. How Claude Code and Codex connect

Both speak MCP, and both can launch a local command (stdio) or call a local URL.

| | Claude Code | Codex |
|---|---|---|
| Add a local tool | `claude mcp add --scope user reelwire -- <command>` | `codex mcp add reelwire -- <command>` |
| Tool time limit | Very long by default | **60 s** by default, 10 s to start |
| Output limit | 25,000 tokens; images are shown to the model | Per-tool limit; image support not stated in the docs |
| Packaging | Plugin: MCP server + skill from a GitHub repo | Plugin and skills, also from a GitHub repo |

What this means for the design:

- **Use stdio.** The agent starts the bridge itself, so there is no "first start a server" step.
- **Bundle the bridge into one file with no dependencies**, so it starts well within Codex's 10 s.
- **Long work must be a job.** Export and transcription return within ~40 s with progress, and the agent asks again.
- **Few tools, big batches.** One atomic `edit` tool taking a list of operations beats forty small tools: fewer round trips, one undo step.
- **A hosted page reaching `localhost` triggers Chrome's local-network permission prompt.** The bridge therefore also serves the editor itself, where no prompt appears.

## 5. Technology choice

**Rust?** Not for the engine now. In OpenCut's profile, over half of the busy time is moving pixels between browser APIs, and the browser's own codecs do the decoding. Rust compiled to WASM cannot touch a decoded frame without going through those same APIs. It also raises the bar for contributors and for agents extending the editor. Rust stays a good option for a later native renderer, because the core model is plain JSON plus pure functions and can be ported.

**"Rattle"?** I know of no video or UI technology with that name. If you meant **Tauri**, it is a way to wrap a web app as a desktop app. It would suit a desktop version later and needs no change to this design.

### The options side by side

| Option | Runs in a browser tab | Evidence | Verdict |
|---|---|---|---|
| **TypeScript, WebCodecs and WebGL2 in a worker** | Yes | Measured: 9.0 ms per 1080p frame in the spike. The finished editor plays at 60 fps and exports 60 s in 23.4 s | **Chosen** |
| Rust compositor compiled to WASM | Yes | Measured in OpenCut classic: 36 fps, 69.7 s export. Its frame path, reproduced in the spike, costs 27.3 ms. The main cause is the read-back in section 2, not Rust itself | Not now |
| WebGPU compositor, in TypeScript or Rust | Only where WebGPU works | It was missing in stock Chrome on the test laptop | Later, behind the same interface |
| Native Rust app, as Cutlass is | No | Not measured. It breaks the "open it in a browser" requirement | Possible later renderer |
| Tauri around the web app | No, it is a desktop wrapper | Not measured. It needs no change to this design | Desktop version, phase 5 |

I did not build a Rust engine of my own. A Rust compositor that avoided the read-back could be much faster than OpenCut's, but the browser would still do the decoding and encoding. It becomes worth testing if profiling shows time going into our own calculations, not into moving frames.

### The parts

| Layer | Choice | Reason |
|---|---|---|
| Decode, encode | WebCodecs through Mediabunny (MPL-2.0) | The browser's own codecs, streaming in and out |
| Compositor | WebGL2 in a worker | Available where WebGPU is not. A WebGPU backend can be added behind the same interface |
| Audio | Own streaming mixer, same code for preview and export | What you hear is what you export, in constant memory |
| AAC | Mediabunny's WASM encoder when the browser has none | Real MP4 files everywhere |
| Model and edits | Pure TypeScript, no dependencies | Runs in browser, Node and tests |
| Interface | React and plain CSS, Vite | Most contributors know it. It never touches frames |
| Bridge | Node, bundled to one file | Same runtime as the web code |

## 6. Architecture

```
 Claude Code ──stdio──┐                       ┌───────────── browser tab ─────────────┐
                      ├─► bridge (localhost) ─┤  UI (React)                           │
 Codex ───────stdio───┘   MCP ⇄ WebSocket     │   │  edits as operations              │
                          serves the editor   │   ▼                                   │
                          serves local media  │  core: project JSON + ops + undo      │
                          saves exports       │   │  project snapshot                 │
                                              │   ▼                                   │
                                              │  engine (worker): decode → WebGL2     │
                                              │   → preview / contact sheet / export  │
                                              └───────────────────────────────────────┘
```

Rules that keep it honest:

1. **One way to change a project.** The mouse and the agent both send the same operations through the same function. An agent can do anything a person can, and there is one undo history, labelled by who did it.
2. **The open tab is the source of truth.** The bridge holds no project state.
3. **The engine never runs on the main thread.** Only finished frames reach the screen.
4. **Everything streams.** No step may hold a whole file in memory.
5. **Effects, transitions and generators are data:** an id, parameters and a shader. The interface, the agent catalogue and the renderer all read the same registry, so an extension appears in all three at once.

**Safety.** The bridge listens on 127.0.0.1 only, checks the `Origin` and `Host` headers so other websites cannot drive the editor, requires a token from agents, serves only files an agent imported, and never overwrites a file unless told to.

## 7. MVP

**The first five minutes, which come before any feature:**

1. Open the page. The editor is there: no account, no dialogs.
2. Drop a video. It lands on the timeline, and the canvas matches its shape. Or click "Try the sample".
3. Click "Connect an agent", pick Claude Code or Codex, paste one line. The dialog turns green when the agent arrives and offers prompts to try.
4. Ask for an edit. Watch it happen. Undo the agent's whole change with one click.
5. Export a file that plays everywhere.

**Editing:** multi-track timeline; import video, audio and images; move, trim, split, ripple delete, snapping; text with styles; keyframes; entrance and exit animations; transitions; effects; captions with SRT import; speed, volume, fades; undo; autosave; MP4 and WebM export.

**Agent tools:** open the editor, read the project, import files, edit in batches, look at frames, listen for silence and loudness, transcribe, browse the catalogue, create effects, undo, export.

**Left out on purpose:** accounts, cloud, collaboration, AI generation, masks, colour scopes, mobile layout, pitch-preserving speed.

**Done means:** a first-time user goes from opening the page to an exported edit without documentation; playback holds 60 fps in the interface on the machine above; a 60 s 1080p export beats OpenCut by at least 2×; Claude Code and Codex each complete a real edit end to end.

## 8. Roadmap

| Phase | Goal | Contents |
|---|---|---|
| **1. MVP** | One person and one agent finish a real video | Everything in section 7 |
| **2. Launch** | Strangers can use it | Done: hosted site, crash recovery, help, phones, use without a connection. Open: npm package, Claude and Codex plugins published, a pass in Safari |
| **3. Creator depth** | Replace CapCut for short-form | Done: transcript editing, shorts, auto-reframe, pitch-preserving speed, masks, noise removal, recorder. Open: more templates, chroma key polish, proxies for 4K |
| **4. Ecosystem** | Others extend it | Extension packs from GitHub, a gallery, reusable agent workflows ("podcast to shorts") |
| **5. Scale** | Beyond one tab | Headless batch rendering, desktop app, optional WebGPU or Rust renderer where profiling justifies it |

## 9. Main risks

| Risk | Response |
|---|---|
| Crowded field | Compete on onboarding, agent vision and speed. Re-check after launch whether any of the three really wins users |
| Browsers differ in codecs | Test for each capability at start, say clearly what is missing, prefer paths that work everywhere |
| Agents make poor cuts | They must look at frames after editing; every agent change is one labelled undo step |
| Agent-written shaders hang the GPU | They run only in WebGL, and are switched off when the graphics stop twice (see section 11) |
| Large 4K files | Preview renders at screen size now; proxies in phase 3 |

## 10. After building the MVP

### The "done" list from section 7

| Target | Result | Met |
|---|---|---|
| Interface holds 60 fps during playback | 60.1 fps, no skipped frames (OpenCut: 36) | Yes |
| 60 s 1080p export at least 2× faster than OpenCut | 23.4 s against 69.7 s: 3.0× | Yes |
| Claude Code and Codex each finish a real edit | Both, from the side panel, each undone in one step | Yes |
| A first-time user exports without documentation | Two AI testers who had never seen the editor, using only the screen, finished all nine tasks including export. No real person has tried it yet | **Not proven** |

Same machine and browser as section 2. The 10 minute export took 226.5 s and 974 MB; OpenCut was at 37% after 240 s and reached 1.9 GB. Scrubbing that same clip (30 fps, a key frame every 2 s) gives about 13 new pictures per second against OpenCut's 8, counted a different way in each editor, so treat that one as approximate. A 60 fps recording with a key frame every 4 s gives only about 5; decoding is the limit, and OpenCut was not measured on it.

### What first-time testers found

Both testers were AI agents given a to-do list and a screen, not the code. The first needed about 20 tries to write a title; after the fixes the second needed 6 actions. Fixed because of them:

- Fast typing lost letters, and moving a title threw away what had been typed.
- Clicking a caption in the list did not select it, so Delete removed something else.
- The last caption only flashed, or ran past the end of the video and added black to the export.
- Pictures of an imported video took 2 to 9 seconds to appear, which looked like a failed import. Rough ones now show in about 0.1 s on the test clip, then the exact ones replace them.
- Trimming had no visible hint, icons had no words, and "playhead" and "agent" were jargon.

### What agents were seen doing

| Ability | Evidence |
|---|---|
| Edit, cut, title and caption a real video | Claude Code cut silences from a 75 s narration and added 36 word-highlighted captions in one request |
| Repeat work over many files | Claude Code cut, titled and exported three videos in one request, in 71 s. The files were checked for length, leftover silence and content |
| Write a workflow | It saved its steps as a reusable file. A tidied version ships as `plugin/skills/batch-edit` |
| Add transitions, effects, animation, layers, audio and shaders | All 14 tools of that day pass through MCP, including a shader that failed to compile and was then corrected |

### Where the plan changed

- **Connecting is easier than planned.** The bridge can start the Claude Code or Codex already installed on the computer, so the side panel works with nothing to paste.
- **Speech has two model sizes.** The small one wrote Hindi in Urdu script, so other languages use the larger one. Hindi still has spelling mistakes.
- **Correcting a caption had to keep its word timing.** An agent had to choose between right spelling and highlighting until this was fixed.
- **Codex passes no environment variables to its tools**, so the bridge now states everything it needs.

## 11. What came after the MVP

*24 December 2026.* The aim was to cover what people open CapCut for, without an account, a server, a paid service or an upload.

### How the new parts are built

| Part | Choice | Reason |
|---|---|---|
| Editing by text | The words belong to the media file, not to the clips. The script is worked out from the timeline each time | Cuts, copies and undo need no second set of rules, and a file is never listened to twice |
| Speech | Whisper in three sizes: 80 MB for English, 250 MB for other languages, 135 MB for Hinglish. The language is found from the sound first | Small models write other languages badly, and everything was written down as English before |
| Captions | Lines break where a thought ends, and are drawn by the same code as titles, in nine font families with every alphabet they have, or in a font of one's own, which is kept and backed up like any other file | Right-to-left and Indian scripts come out as they are written |
| Following faces | YuNet, 230 KB, part of the app. Whoever moves the mouth is the one who talks | Works offline, and needs no second model |
| Shorts | Parts are chosen by rules: whole sentences, a clear beginning, 15 to 60 s. Each becomes a project of its own | The long video stays as it is, and every short can still be edited |
| Recorder | Written in pieces to the browser's own file system as MKV, which stays readable when it is cut off | A crash costs about a second, not the recording |
| Noise | DeepFilterNet 3, a 9 MB download. Of four models measured on noisy speech, DPDFNet 2 cleans a little better, but this one cleans 41 seconds of sound per second on one thread instead of 4 | It works while the video plays, so nobody waits for it |
| Loudness | Measured as in broadcasting (LUFS), with a limiter at the end | Clips match, and loud moments are turned down instead of being cut off |
| Review | One list of checks in `src/core/review.ts`, used by the panel and by agents | Both see the same, and a repair is an ordinary edit with an undo |
| Backups | One TAR file with the project and its footage, `.reelwire` | Opens on another computer, and without Reelwire too |
| No connection | A service worker keeps all files of one version. The page comes from the network first | Always the newest version online, and a complete one offline |
| Phones | The same editor, laid out again: the picture on top, the timeline or one panel below | One code base, and nothing is missing |

### What was measured

On a faster laptop than in section 2 (16 threads, 15 GB of memory), in Chrome without a window. Both columns come from this one.

| | Before | Now |
|---|---|---|
| New pictures for 90 quick moves of the playhead through a 60 fps recording | 19 | 90 |
| A file name shared by two projects | possible, one of 46,656 ids | one of about 10^14 |
| A graphics crash | the preview stayed dead until the page was reloaded | the picture comes back by itself. If it happens again within a minute, or for good, custom effects are switched off, because one of them may be the reason |

### Not built yet

- Safari has not been tested. Firefox passes the same browser checks, but it has nothing to record with.
- No npm package.

### Next

Watch three new people use it (the script is in [FIRST-USER-TEST.md](FIRST-USER-TEST.md)), Safari, then an npm package.

## Sources

OpenCut: [main repo](https://github.com/OpenCut-app/OpenCut), [classic](https://github.com/OpenCut-app/opencut-classic), issues [#914](https://github.com/OpenCut-app/OpenCut/issues/914), [#928](https://github.com/OpenCut-app/OpenCut/issues/928), [#929](https://github.com/OpenCut-app/OpenCut/issues/929). Agents: [Claude Code MCP](https://code.claude.com/docs/en/mcp), [Claude Code plugins](https://code.claude.com/docs/en/plugins-reference), [Codex MCP](https://developers.openai.com/codex/mcp). Browser: [Local Network Access](https://developer.chrome.com/blog/local-network-access), [WebGPU support](https://web.dev/blog/webgpu-supported-major-browsers), [WebCodecs guidance](https://developer.chrome.com/docs/web-platform/best-practices/webcodecs), [Mediabunny](https://mediabunny.dev/guide/introduction), [AAC encoder](https://mediabunny.dev/guide/extensions/aac-encoder). Others: [FreeCut](https://github.com/walterlow/freecut), [FableCut](https://github.com/ronak-create/FableCut), [MakeMyClip](https://github.com/MakeMyClip/editor), [Cutlass](https://github.com/1mrnewton/cutlass), [CutVoke](https://github.com/frankShan001/CutVoke), [Frontstage](https://github.com/x777/frontstage), [Cutline](https://github.com/Aepzie/cutline).
