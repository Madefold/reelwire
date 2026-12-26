# Contributing

Use Node.js 24. Install Chrome and FFmpeg for the browser checks. Run development and test commands in separate terminals.

```bash
npm ci
npm run dev     # editor on http://localhost:5173, bridge on 4717
npm run check   # types, unit tests, production build
npm run e2e     # the editor in a real Chrome; add names to run only some
```

Start with [docs/EXTENDING.md](docs/EXTENDING.md). [docs/PROPOSAL.md](docs/PROPOSAL.md) explains why things are built this way.

Rules that keep the editor fast and predictable:

1. Every change to a project goes through an operation in `src/core/ops.ts`.
2. `src/core` imports nothing from the browser, React or Node.
3. No video frame reaches the main thread, and nothing loads a whole file into memory.
4. The bridge keeps no project data, listens on this computer only, and never overwrites a file unless told to.
5. Preview and export use the same drawing and mixing code.

A bug fix comes with a test that fails without it: in `test` when plain code is enough, in `e2e` when it takes a browser.

For a bug, include the browser, the operating system and, if you can, a short clip that shows it.
