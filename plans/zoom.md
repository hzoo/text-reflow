# Zoom

Zoom is a camera move. Line breaks stay as they are and the laid-out page scales around the focused sentence, which stays in the middle of the screen. Font size (`+` / `-`) is the other thing: it re-wraps.

## Built (2026-12-10)

- Pinch on a trackpad (ctrl+wheel in Chrome and Firefox, gesture events in Safari) zooms continuously. `z` toggles between reading size and the furthest overview.
- Above 7px of on-screen text, words are drawn as words. Between 7px and 5px they fade into bars. Below 5px each line is one bar; headings are heavier bars and the focused sentence keeps full ink (or the highlight colour).
- While zoomed out, a click moves the focus to the nearest sentence. Stepping with the keys still works and the page slides under the pinned focus.
- The furthest zoom stops where a line would be thinner than 1.5px, or where the whole document fits, whichever comes first.

Measured in headless Chrome at 1440×900, 8k and 100k words: frames during a pinch stayed under 2.5ms.

## Not built

1. **Columns.** One 680px column zoomed far out is a thin strip, and a book does not fit on screen. Folding the overview into side-by-side columns would show a whole book at once. This changes where words sit, so it needs its own animated transition. The natural split is by heading: each chapter or section becomes its own column (a card), laid side by side, and zooming in on one returns to the single reading column. A document with no headings would fold at a fixed height instead.
2. **Whole lines as one string.** Between 5px and 7px every word is still drawn separately. Drawing settled lines as single strings is about 4× cheaper and only matters on very wide or very tall screens.
3. **Readable skeleton.** Keep headings and each paragraph's first sentence legible in the overview while the rest becomes bars.
4. **Touch pinch.** Two fingers on the canvas currently scrub sentences; pinch on a touch screen is not wired.
5. **Progress rail.** A thin position line at the screen edge that doubles as a scrub handle for the overview.

## Where it lives

`engine.ts`: `zoom` / `animZoom`, `pivotY`, `minZoom`, `setZoom`, `sentenceAt`, `drawLineBars`, and the transform in `frame`. `engine-render.ts` culls against `viewTop` / `viewBottom` so the visible range grows as the camera pulls back.

## Renderer note

Canvas 2D holds 60fps for everything above because at most a few thousand words are legible at once and the rest are bars. A GPU renderer (WebGPU, glyphs as instanced quads from an atlas) becomes worth building when the plane holds many documents and images at once with free panning in both directions, or more than about 10,000 legible words in motion. The layout would not change: it already produces a position per word, which is what an instance buffer wants.
