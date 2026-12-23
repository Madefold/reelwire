# Reelwire

Open-source video editor that runs in your browser, built so external AI coding agents like **Claude Code** and **OpenAI Codex** can drive the same timeline you see—live, with full undo.

No AI is built inside the editor. Your own agent connects over MCP, looks at real rendered frames, listens for silence, edits in atomic batches, writes custom GLSL effects or transitions when needed, and leaves every change as one labelled undo step.

**Try it now: https://mohitrai6236.github.io/reelwire/** (Chrome or Edge). Your videos stay on your device.

## Add another video

Move the orange line to the desired time and click **Add video** beside **Split**. Choose **Insert at orange line** to interrupt the current shot and resume it afterward, **Add to end** to continue the main track, or **Overlay at orange line** to play both clips together. Choose a file from your device or click a video already in Media.

Insert moves only the main track. Separate music, titles and captions keep their original timing. Overlay includes both clips’ audio, so turn down the new clip’s volume in **Adjust** if needed.

## Review an edit before delivery

Open **Review** in the right panel. **Find pauses** measures the mixed audio locally. Enter the desired final length in seconds, or leave it blank for the shortest proposed edit. Reelwire distributes the reduction across interior pauses, keeps breathing room on both sides and avoids text, transitions and clip boundaries. If there is too little quiet time, the panel shows the closest achievable runtime.

Click a timestamp to inspect the original, or pause playback and use **Hear** to audition the edited join without changing the timeline. Uncheck any pauses you want to keep. Applying the proposal cuts **all tracks**, including music and overlays, in one undo step. Quiet audio can still contain important action. Continuous music can mask pauses.

**Timeline checks** flags gaps and very short shots on the main track. With captions, it also links repeated lines for comparison and estimates reading speed. **Extend rushed captions** only lengthens lines that have enough room before the next caption and the project end. Review any intentional repeats and stylized cuts yourself.

## Animate a mask or mosaic

1. Select a visual clip, open **Effects**, and choose **Shape mask** to reveal a layer underneath or **Spot mosaic** to pixelate a region.
2. In **Adjust → Effects**, set the radii, angle and feather. Turn on **Rectangle** for straight sides.
3. Move the playhead over the clip. Click the diamonds next to **Centre x** and **Centre y**, move forward, then change the two values. Reelwire animates between positions. Add more points to follow a subject manually.

Every numeric effect control supports keyframes, including the intensity of **Split tone** and **Lens split**. For a cut between adjacent clips, try **Light leak**, **Spin zoom** or **Staggered strips** under **Transitions**.

## Quick start

The website is enough for editing by hand. To edit with Claude Code or Codex, run Reelwire on your computer. That needs Node.js 20 or newer and Chrome or Edge.

```bash
git clone https://github.com/mohitrai6236/reelwire.git
cd reelwire
npm install
npm start
```

The first start builds the editor. After you change or update the code, run `npm run build`.

Open the address it prints (default `http://localhost:4717`). Drop a video onto the window, or click **Open the sample**.

Keep that terminal open while you edit. If an agent session already started Reelwire, `npm start` opens the editor and takes over when that session ends.

To develop with hot reload:

```bash
npm run dev
```

Open `http://localhost:5173`. The bridge runs on `http://localhost:4717` and accepts connections from the Vite dev server.

## Use agents on the website

The website can also use the Claude Code or Codex on your computer. Start Reelwire with the address of the site:

```bash
npm start -- --site https://mohitrai6236.github.io/reelwire/
```

Then click **Connect Claude Code or Codex** on the website, click **Connect to this computer**, and choose **Allow** if Chrome asks. Only do this for a site you trust. The permission covers every page under `mohitrai6236.github.io`, and ends when you press Ctrl+C.

## Host your own copy

`npm run build` puts a plain website in `dist/web`. Any static host works, at any address. A public fork of this repository publishes itself to GitHub Pages once you choose **GitHub Actions** under Settings, Pages. From a private one, `npm run publish:site` sends only the finished website to a separate public repository.

## Connect Claude Code or Codex

Click the agent status badge in the top bar (or **Connect Claude Code or Codex** on the start screen) for one-click setup, or run:

```bash
# Claude Code
claude mcp add --scope user reelwire -- node /path/to/reelwire/dist/bridge/cli.js mcp

# OpenAI Codex
codex mcp add reelwire -- node /path/to/reelwire/dist/bridge/cli.js mcp
```

You can also load the Claude Code plugin straight from this repo:

```bash
claude --plugin-dir /path/to/reelwire/plugin
```

Agents can also be prompted straight from the **Agent** side panel inside the editor. That runs your locally installed `claude` or `codex` CLI with access to the Reelwire MCP tools only.

If the model named in your Codex settings is not available to your account, Reelwire picks the first one that is. Your settings are not changed.

Custom GLSL effects, transitions, and generators created by agents can be exported as JSON (`Save custom effects` / `Save custom transitions`) and loaded into other projects with **Import pack**.

## What agents can do

| Tool | Purpose |
|---|---|
| `open_editor` | Opens Reelwire in your browser and waits for it to connect |
| `get_project` | Reads media, tracks, clips, ids, times, and settings |
| `list_files` | Lists video, audio, image, and subtitle files in a local folder |
| `import_media` | Streams local files into the browser library without buffering them in RAM |
| `edit` | Applies a batch of timeline operations atomically as one undo step |
| `look` | Returns a labelled contact sheet of rendered frames so the agent can inspect its work |
| `listen` | Detects silence and measures loudness in the mixed audio track |
| `transcribe` | Runs on-device speech-to-text with word timestamps (optional caption track) |
| `catalog` | Lists built-in and custom effects, transitions, generators, animations, text styles, and fonts |
| `create_effect` | Compiles and registers a custom GLSL ES 3.00 effect, transition, or generator |
| `show` | Moves the playhead, selects clips, or toggles playback |
| `history` | Lists history entries or undoes/redoes steps |
| `export_video` | Exports MP4 (H.264 + AAC) or WebM (VP9/VP8 + Opus) straight to disk |
| `wait` | Waits for a running transcription or export job |

## Architecture

- **`src/core/`** — Pure TypeScript project model, integer-frame timeline operations, undo history, caption parsing, and shader registry. No DOM or browser dependencies.
- **`src/engine/`** — Web Worker running WebCodecs (via Mediabunny), WebGL2 compositing, a streaming audio mixer, and chunked export to OPFS. Preview and export share the same renderer and mixer; no frame is read back to the main thread.
- **`src/ui/`** — React + plain CSS interface reading state outside React via `useSyncExternalStore`.
- **`src/bridge/`** — Single-file, zero-dependency Node bridge (`dist/bridge/cli.js`) speaking MCP over stdio and WebSocket to the open browser tab, serving the editor, local media, and export uploads.
- **`src/shared/`** — Tool definitions and wire protocol shared by bridge and editor.

The open browser tab is the source of truth; the bridge holds no project state. Projects persist in IndexedDB and imported media lives in the browser's Origin Private File System (OPFS).

To add effects, agent jobs, operations or tools, see [`docs/EXTENDING.md`](docs/EXTENDING.md). To work on the code, see [`CONTRIBUTING.md`](CONTRIBUTING.md).

See [`docs/PROPOSAL.md`](docs/PROPOSAL.md) for the OpenCut research, benchmark findings, and roadmap.

## Captions

Speech is recognised on your computer with Whisper. **Quick** downloads about 80 MB once and suits clear English. **Better** downloads about 250 MB, is slower, and is chosen by itself for other languages. Names are often misheard; correct them in the Captions tab, and the word highlight stays in step.

## Checks

```bash
npm run check   # typecheck + unit tests + production build
node e2e/verify.mjs                      # bridge security, editing, export
node e2e/mcp.mjs                         # every agent tool
node e2e/features.mjs talk.mp4           # mouse, keyboard and menus, on a video with speech
node e2e/exports.mjs film.mp4            # exports whole videos and checks pictures, length and sound
node e2e/hosted.mjs talk.mp4             # a first visit to a hosted copy; add an address to test a live one
```

The `e2e` scripts need Playwright, Chrome and ffmpeg. Set `PLAYWRIGHT` to its module path if it is not installed in this project.

## License

MIT
