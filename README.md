# fp-bench

A small local test bench for [`@fingerprintjs/fingerprintjs`](https://github.com/fingerprintjs/fingerprintjs) (v5.3.0).

```bash
npm install
npm run dev      # http://localhost:5173
```

## What's on the page

| Section | What it shows |
|---|---|
| 01 Result | `visitorId`, confidence, load/get time, error count. Copy, or download as JSON |
| 02 Self-checks | 14 assertions against the public API (hash reproducible, order-independent, two agents agree, ...) |
| 03 Stability | Builds a fresh agent N times and reports which components changed |
| 04 Across visits | Keeps each run in localStorage and diffs against the previous one |
| 05 Components | All 42 sources. Untick rows to drop them and see the recomputed `hashComponents()` ID |
| 06 Timing | Per-source duration (hover a bar for details) |
| 07 Canvas | The two images the canvas source draws |
| 08 Raw output | `componentsToDebugString()`, ready for a bug report |

`monitoring: false` is set, so the library makes no network requests.

## Things worth trying

- Reload a few times. Section 04 should keep saying "same".
- Open the page in a private window and compare the ID with the normal window.
- Try another browser (Chrome vs Firefox vs Edge). Expect different IDs.
- Change the zoom level, move the window to another monitor, or toggle dark mode, then reload and see what changes in 04.
- Run Stability with 25 runs.
