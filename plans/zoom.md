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

## Chapter columns: plan (2026-12-11)

From a planning pass and a performance audit. Numbers marked measured come from the real engine run in bun with a counting fake canvas; canvas raster time is not included.

**Shape.** Columns exist only in the zoomed-out view. Words keep one set of targets and never re-layout. The text is cut into pieces (contiguous word ranges), each piece gets a slot (column x, top y), and each piece is drawn at `fold × (slot − anchor)`, where `fold` is a pure function of the zoom level. The focused piece's offset is zero, so the focused sentence cannot move during a pinch.

**What a column is.** The shallowest heading level with at least two headings. Column height is solved so the map matches the window's shape. A section taller than that splits at a paragraph boundary into continuation columns; short consecutive sections stack in one column. Text with no headings folds at the same height. One row of columns only; bigger books overflow sideways and slide under the focus.

**Fold order.** Starts only once words are already bars (5px). First half moves pieces sideways into a staircase, second half raises their tops into line, so pieces never cross.

**Prerequisite: a line table.** Layout emits per-row typed arrays (first word, left x, right x, kind). Bars, hit-testing and search marks in the map read from it. Today each bar is its own `fillRect` with two state sets: 545 per frame now, but 13,173 per frame and 3.0ms of script with a whole 150k-word text visible, 68,820 and 23ms at 800k (measured). Draw as three batched paths (body, heading, focus).

**Stages.**
0. Spike: draw a 150k-word text's line table as a static 31-column map and pinch it. Pass: p95 under 4ms at 1440×900, pixel ratio 2. This is the riskiest assumption.
1. Shared sections function (used by the outline and the engine), line table, piece packing; unit tests.
2. The fold, strict pin, `minZoom`, `z`, click to jump. Check: focused sentence drifts at most 0.5px across a full pinch.
3. Search marks, position mark, column labels at a fixed 12px, hide the margin outline while folded.
4. Anchor glide on jumps, left/right as previous/next column, zoom-scaled wheel.

**Open choices.**
- Strict pin (the focus stays mid-screen, so with focus in the first column half the screen is empty) or let the map centre itself at the far end. The second needs a change to the Project Theory.
- Split long chapters to fit the window height, or one chapter per column with uneven lengths.
- Labels above each column, rotated along the edge, or on hover only.

**Deferred.** Free 2D panning, columns at reading size, touch pinch, a second row of columns, a bitmap cache per piece (only if stage 0 fails), gliding a re-wrap while folded.

**Other measured costs worth knowing.** A font size not seen before re-measures every distinct word (23,314 calls at 150k). One layout action is four passes over all words: 6–8ms at 150k, 31–38ms at 800k. Turning Auto on runs seven full layouts: 46ms at 150k, 243ms at 800k. Word objects are about 360 bytes each (54MB at 150k); moving the hot numbers to typed arrays is 2–10× faster per loop but only matters past 150k or once every word is visible.

**Built 2026-12-11.** Stages 0, 2 and most of 3: columns cut at headings (or paragraphs when a section is too tall), the zoom-driven fold (sideways first, then up, with the map centring during the second half), click to jump, search marks, a position tick, heading labels above columns wide enough to hold them, and the margin outline and title hidden while zoomed out. The map may shrink to 0.75px per line where the single column stops at 1.5px.

Measured in headless Chrome at 1440×900, pixel ratio 2: 150k words in 40 columns, zooming out p95 3.0ms and max 12.5ms of script per frame, stepping in the map p95 2.5ms. The stage 0 spike drew 13k bars in p95 2.7ms and 70k in 5.2ms with frames holding 16.7ms.

Not built: the line table (bars are still one `fillRect` per line read from Word objects), left/right as previous/next column, zoom-scaled wheel, a hover label for narrow columns, and a re-wrap glide while folded.

**Added later on 2026-12-11.** Columns open outward from the focused one, each travelling straight to its slot and dimming in flight. Cuts fall at a heading only when the column is at least 85% full, otherwise at a paragraph, and continued columns are labelled "… heading". In the map, left/right move a column at the same height, up/down move a paragraph, the wheel moves the position by on-screen distance, and the focused and hovered columns show their full heading. Below 1.1px per line the map draws one block per paragraph and may shrink to 0.3px per line: 400k words in 62 columns measured p95 1.1ms of script per frame zooming out (one 18.7ms frame) and 1.0ms stepping.

Still not built: the line table for bar drawing, a re-wrap glide while folded, touch pinch. Search marks now draw from a sorted hit list (400k words, searching while fully zoomed out: p95 4.2ms per frame).

A font size change no longer measures text: each distinct word is measured once at 100px and scaled, which Chrome reproduces exactly. What remains is the full re-wrap itself, about 20ms at 150k words and 35ms at 400k, one frame per change.
