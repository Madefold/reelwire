# Reelwire

Edit video in your browser. Delete words to cut footage, turn interviews into captioned shorts, or record your screen. Your media stays on your device. No account or watermark.

[Open Reelwire](https://reelwire.royalpinto007.com/) · [Quick start](#quick-start) · [Connect Claude Code or Codex](#connect-claude-code-or-codex) · [Architecture](#architecture) · [Contributing](CONTRIBUTING.md)

[![Reelwire · Cut video by editing the text. In your browser. On your device.](public/reelwire.png)](docs/editor.png)

**Edit by hand or with an agent.** Claude Code and Codex work on the same timeline you see. Review the result and undo an agent’s changes in one step. Speech recognition and face detection run locally. An agent is optional.

## What you can do

- **Cut by deleting words.** Script turns speech into text. Delete, move or correct words, and the video follows. Clean up finds long pauses, filler words and sentences that were said twice.
- **Add captions** in 100 languages, or in Hinglish. They light up with the voice, and can be saved as an SRT file.
- **Make shorts.** Finds the parts of a long video that stand on their own, and makes tall videos of them with captions.
- **Turn wide into tall.** The picture follows whoever talks. A button shows what TikTok, Reels and Shorts cover with their own buttons.
- **Record** the screen, the camera, both, or only a voice.
- **Make it sound good.** Equal loudness, less noise, and music that steps back while somebody speaks.
- **Add titles, effects, transitions and keyframes.** Your own fonts work too, and your own effects are one small shader each.
- **Review** what is easily missed before you share the video, and repair it with one press.
- **Export** MP4, WebM, GIF, MP3, WAV or a still picture.
- **Keep your projects safe** with backups in one file.

It works without a connection after the first visit, can be installed as an app, and fits on phones and tablets. **Help** in the top bar explains each of these in three steps.

## Quick start

Use Node.js 24 and Chrome or Edge. Firefox supports editing and export, but not recording.

```bash
git clone https://github.com/Madefold/reelwire.git
cd reelwire
npm ci
npm start
```

`npm start` builds the editor the first time, and again when the code has changed.

Open the address it prints (default `http://localhost:4717`). Drop a video onto the window, or press **Open the sample**.

Keep that terminal open while you edit. If an agent session already started Reelwire, `npm start` opens the editor and takes over when that session ends.

To develop with hot reload:

```bash
npm run dev
```

Open `http://localhost:5173`. The bridge runs on `http://localhost:4717` and accepts connections from the Vite dev server.

## Connect Claude Code or Codex

Press the agent button in the top bar, or **Connect Claude Code or Codex** on the start screen, and Reelwire adds itself. Or run:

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

**Save pack** in Effects puts every effect, transition and background your agent made into one JSON file. **Import pack** loads it into another project.

## What agents can do

| Tool | Purpose |
|---|---|
| `open_editor` | Opens Reelwire in your browser and waits for it to connect |
| `get_project` | Reads media, tracks, clips, ids, times and settings |
| `projects` | Lists, opens, starts and copies projects. No tool deletes one |
| `list_files` | Lists video, audio, picture and subtitle files in a local folder |
| `import_media` | Streams local files into the browser library without holding them in memory |
| `edit` | Applies a batch of timeline operations as one undo step, or none of them |
| `look` | Returns a labelled sheet of rendered frames, so that the agent sees its work |
| `listen` | Finds silence and measures loudness in the finished mix |
| `transcribe` | Speech to text on the device, with word times and captions if wanted |
| `script` | Cuts, moves and corrects by quoting words, and cleans up pauses and fillers |
| `shorts` | Makes tall videos from the good parts of a long one |
| `follow_faces` | Fills the frame and keeps whoever talks in it |
| `review` | Finds what is easily missed, repairs it, and shortens the video to a length |
| `catalog` | Lists effects, transitions, backgrounds, animations, text styles and fonts |
| `create_effect` | Compiles a GLSL ES 3.00 effect, transition or background and adds it |
| `show` | Moves the playhead, selects clips, or starts playback |
| `history` | Lists the latest changes, undoes and redoes |
| `export_video` | Saves MP4, WebM, GIF, MP3 or WAV straight to disk |
| `wait` | Waits for a running job, such as an export |

## Good to know

### Speech

Speech is written down on your device with Whisper. The language is found by itself, and nothing is sent anywhere. The first time takes a download: 80 MB for English, 250 MB for other languages, 135 MB for Hinglish. After that it works without a connection. Names are often misheard; correct them in **Script** or **Captions**, and the word highlight stays in step.

### Add another video

Move the orange line to the desired time and press **Add video** beside **Split**. Choose **Insert at orange line** to interrupt the current shot and resume it afterward, **Add to end** to continue the main track, or **Overlay at orange line** to play both clips together. Choose a file from your device or a video that is already in Media.

Insert moves only the main track. Separate music, titles and captions keep their original timing. An overlay brings its sound along, so turn it down in **Adjust** if needed.

### Review a video before you share it

Open **Review**. It lists gaps, clips of a few frames, empty bars, missing files, text under the buttons of the apps, captions that go by too fast, voices that are too quiet, and music that is too loud or stops suddenly. Press a time to go there. **Fix** repairs one thing, **Fix all** the rest, and one undo takes it back.

**Length** shortens the pauses until the video is as long as you want. Open **Choose the pauses** to hear each cut before it is made, or to keep a pause. The cuts go through all tracks except music, which plays on.

### Animate a mask or mosaic

1. Select a visual clip, open **Effects**, and choose **Shape mask** to show a layer underneath, or **Spot mosaic** to blur out a region.
2. In **Adjust**, set the size, angle and feather. Turn on **Rectangle** for straight sides.
3. Move the orange line over the clip and press the diamonds next to **Centre x** and **Centre y**. Move on, then change the two values. The effect moves from one place to the other.

Every slider of an effect can be animated like this.

## Architecture

- **`src/core/`** is the project model in plain TypeScript: timeline operations on whole frames, undo, captions, the script, shorts, the review, framing and the registry of shaders. It uses nothing from the browser.
- **`src/engine/`** runs in a Web Worker: decoding and encoding with WebCodecs (through Mediabunny), drawing with WebGL2, a streaming audio mixer, noise removal, and export in pieces to the disk. Preview and export share the same renderer and mixer, and no frame is read back to the main thread.
- **`src/ui/`** is React and plain CSS, one folder for each part of the screen. Its state lives outside React and is read with `useSyncExternalStore`. Speech, faces and the recorder have workers of their own.
- **`src/bridge/`** becomes one Node file without dependencies (`dist/bridge/cli.js`). It speaks MCP over stdio and WebSocket to the open browser tab, and serves the editor, local media and finished exports.
- **`src/shared/`** holds the tool definitions and the messages that bridge and editor exchange.

The open browser tab is the source of truth, and the bridge holds no project data. Projects are kept in IndexedDB, and imported media in the browser's own file system (OPFS).

To add effects, agent jobs, operations or tools, see [`docs/EXTENDING.md`](docs/EXTENDING.md). To work on the code, see [`CONTRIBUTING.md`](CONTRIBUTING.md).

See [`docs/PROPOSAL.md`](docs/PROPOSAL.md) for the OpenCut research, the measurements and the roadmap.

## Checks

```bash
npm run check             # types, unit tests, production build
npm run e2e               # every browser check, about four minutes
npm run e2e -- --quick    # the ones that also run on GitHub
npm run e2e -- text mcp   # only these
```

The browser checks need Chrome and ffmpeg. They make their own test videos, and keep what they printed in `e2e/out`. Set `REELWIRE_TEST_GPU=none` on a computer without a graphics chip, and `REELWIRE_TEST_BROWSER=firefox` to run them in Firefox.

Three more are started by name: `bench` measures speed, `audit` takes pictures and checks accessibility, and `live-agents` needs a Claude Code or Codex that is signed in, and uses it.

## Android

Build from the repository root with Node.js, JDK 17, Android SDK 37 and build tools 37.0.0. Set `ANDROID_HOME` to your Android SDK directory.

```sh
npm ci
npm run build
node --test android/export.test.mjs
cd android
./gradlew assembleDebug lintDebug --max-workers=1 --no-daemon
```

The Android project packages the static editor with the app. Rebuild the web files after changing the editor. Install `android/build/outputs/apk/debug/Studio-debug.apk` on Android 9 or newer with an up-to-date Android System WebView. Available recording and export formats depend on device codecs. Keep the editor open during exports. Choose a destination in the system picker and tap Share after saving. Android app data and browser storage are separate.

The Android editor uses the device file picker for exports and backups.
Back closes the current menu, dialog or editing panel before offering to exit.
Desktop agents and screen capture are available in supported desktop browsers.
See the [Android privacy policy](https://reelwire.royalpinto007.com/android-privacy) or [browser privacy policy](public/privacy.html).

The web version uses a static promotional link. The Android version uses Google test IDs in debug builds. A skipped age check or an age under 18 keeps ads off. When Google UMP allows requests, adults can see a banner while browsing projects or after saving. Watching an optional rewarded ad after saving pauses banners for an hour on this device. Open Privacy to change consent where applicable. Projects are never passed to the ad SDK.

Before distributing your own build, replace the application ID and ad identifiers in `android/studio.properties`, configure your consent messages and privacy disclosures, and sign the release bundle with your own upload key. Keep signing material outside the repository.

Caption models require an initial download.
Run `npm run e2e -- --lanes 1 android small offline projects real-workflow` for a serial browser check.
The Android browser check runs the app’s document-start script with simulated WebView message ports.
Use a debug build on Android to verify the system picker, Back, permissions, consent and test ads.

### Website

Run `npm run build` and publish only `dist/web` at the root of the website.
For Cloudflare, copy the build to a staging directory and add the rewrite there.

```sh
stage=$(mktemp -d)
cp -R dist/web/. "$stage/"
cp hosting/cloudflare/_redirects "$stage/"
```

Publish `$stage` as the static assets directory. The rewrite serves the canonical
`/privacy.html` URL directly. Keep the rule out of the editor build because
Cloudflare consumes `_redirects` and the offline cache needs every listed file.

Keep the existing Cloudflare routes for `/android-privacy` and `/app-ads.txt` in place.
Keep the cross-origin isolation headers on the editor and serve `sw.js` with revalidation enabled.
After publishing, check the editor, Help’s privacy link, both Android routes and an offline reload.

## License

MIT. The parts of other projects, with their terms, are listed in `licences.txt`. Every build writes it for the editor and for the bridge, and **Help** leads to it.
