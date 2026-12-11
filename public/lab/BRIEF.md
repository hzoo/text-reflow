# Lab brief: one experiment per folder

You are building ONE standalone experiment for a reading tool. It lives in its own folder `public/lab/<slug>/` and must not touch anything outside that folder (no edits to `src/`, no git commands, no package changes, no other lab folders). Other agents are building sibling experiments at the same time.

## The tool these experiments are for

A browser reader that draws long prose (essays to 400k-word books) on a 2D canvas with its own line breaking. The sentence being read stays in the middle of the screen and the rest of the text moves around it. Zooming out turns words into thin bars, then folds the book into side-by-side columns: a map of the whole text. Search matches are marked on the map. A "gather" folds the book down to only the sentences that match a term, in book order, and unfolds again. Hovering the map shows that sentence as readable text in a fixed place.

## The owner's five laws (judge every decision against these)

1. The text is canonical. The form is a transposition, not a skin. If motion fails, the text still stands whole.
2. One behavioural law per experiment, never a style filter.
3. Hold the stage still so the beat can move: strict spatial constancy, zero layout shift. Whatever the reader is looking at does not jump.
4. Structure precedes motion, and friction is a feature. If everything animates, nothing lands.
5. Mechanise the guardrails, never the judgment. Use only what can be computed from the text itself: no AI model, no hand markup, no network calls at runtime.

Also: minimal chrome, almost no UI text, light and dark both legible (follow `prefers-color-scheme`), everything animated smoothly (aim for under 4ms of script per frame; no per-frame allocation in hot loops), keyboard first.

## What to build

- `public/lab/<slug>/index.html`: a self-contained page. Plain HTML + one ES module script (`main.js`), Canvas 2D, no build step, no dependencies, no CDN. It must work when served statically at `/lab/<slug>/`.
- Text: load with `fetch('../texts/<name>.txt')`. Available (public domain, headers already stripped): `emerson-essays.txt` (74k words, essays with chapter titles in caps), `darwin-origin.txt` (155k words, science, chapters), `austen-pride.txt` (127k words, novel, dialogue). Paragraphs are separated by blank lines; lines inside a paragraph are hard-wrapped and must be joined with spaces. Support `?text=emerson-essays|darwin-origin|austen-pride` and default to the one that suits your idea; keys `1` `2` `3` switch text.
- Do your own tokenising (words, sentences, paragraphs, chapter headings by a simple rule you state), measuring (`measureText` once per distinct word, cached) and greedy line breaking. Use a serif reading face from the system stack (`"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif`), about 20px, measure about 680px, centred.
- Draw only what is visible. Handle `devicePixelRatio` (cap at 2) and window resize.
- A tiny legend in a corner (one or two short lines, 11px, low contrast) saying what the keys or gestures are. No other text chrome.
- Support `?demo=1`: plays a short scripted sequence of the interaction with no input, so it can be filmed, and `?frame=N` or similar if that helps you take deterministic screenshots.

## Evidence you must produce (in your folder)

- `shot-1.png` … `shot-4.png` (or more): real screenshots from headless Chrome at 1440×900, device scale 2, showing the idea at its key moments, on at least two of the three texts. There are working examples of driving headless Chrome over the DevTools protocol with Bun at `/private/tmp/claude-501/s/958370633495/scratchpad/cdp-thread.ts` (read it for the pattern: spawn Chrome with `--headless=new --remote-debugging-port=0` and a unique `--user-data-dir` inside YOUR OWN scratch folder, connect to the page websocket, `Page.captureScreenshot`, dispatch keys and mouse events, read frame timings). Write your own script under `/private/tmp/claude-501/s/958370633495/scratchpad/lab-<slug>/` — do not edit existing scripts. Serve `public/` yourself with `Bun.serve` on port 0 from inside that script. Kill only the Chrome you started and delete your `chrome-profile-*` folder when done.
- `demo.mp4` or `demo.gif` if you can (ffmpeg is at `/opt/homebrew/bin/ffmpeg`): 4–8 seconds of the interaction built from a screenshot sequence of `?demo=1`. Keep it under 3 MB. Skip it if it fights you, and say so.
- LOOK at your own screenshots (read the PNGs) and fix what is ugly or wrong before you finish. At least two rounds of look-and-fix.
- Measure script time per frame during the main interaction and report median and worst.
- `README.md`, at most 25 lines: what the one law is, how to use it, which source idea it came from, what data it computes from the text and how, the measured frame times, what works, what does not, and your honest verdict: is this real or a gimmick, and what would have to be true for it to earn a place in the real tool. Include the numbers that back the verdict (for example how often it fires, false-positive counts on real passages you checked by eye).

## Reporting back

Reply with at most 200 words: the folder, what you built, the verdict with its numbers, frame times, and anything unfinished. Do not paste code.
