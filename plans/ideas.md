# Ideas for reading modes

Collected 2026-12-10 from four points of view: a typographer, a poet/editorial designer, a motion designer, and a skeptical daily reader. None of this is built. Evidence ratings are the reviewers' recollection of the research, not checked sources.

## Agreed on by more than one reviewer

1. **Clause staircase.** The focused sentence breaks at `, ; : —` (and before a short list of conjunctions), one clause per line, stepping in after a comma and back after a semicolon. The surrounding text stays normally wrapped. This is the direct answer to "space as meaning". Evidence for comprehension: mixed, mostly helps weaker readers. Size: small to medium. Risk: the sentence changes height as it gains focus, so anchor its first line.
2. **One sentence per line, hanging.** Every sentence starts at the margin and its wrapped lines hang indented, so sentence length becomes a visible rhythm. A plain layout function next to `ladder`. Size: tiny. Documents get 20–40% taller.
3. **Depth-of-field dimming.** Instead of a flat 20% for everything unfocused: neighbours at about 55%, the next ring at 30%, the rest at 15%. Keeps a preview of what comes next. Size: tiny to small.
4. **Cross-fade the focus hand-off.** Today positions glide but the dim/bright change between sentences is a hard cut (`engine.ts`, the two alpha passes in `frame`). Fade the outgoing sentence over ~220ms and the incoming over ~120ms. This is the one remaining snap in the core loop. Size: small.
5. **Edge progress line.** A 2px line down the right edge with paragraph notches and a bead at the current position, nearly invisible until a paragraph changes. Replaces the always-on "12 / 340" pill and gives the zoomed-out view a scrub handle. Size: small.
6. **Auto-advance.** Space toggles stepping paced by each sentence's word count, slower at paragraph breaks; any key stops it. One variant moves a soft brightness crest through the focused sentence. Evidence: weak; must never be on by default. Size: small to medium.

## Single-reviewer ideas

7. **Breath marks.** Extra horizontal space after `, ; : —`, widest after the strongest mark. Stacks on any layout. Size: tiny.
8. **Litany columns.** A run of three or more short comma-separated items stacks vertically. Size: medium; false positives are the risk.
9. **Echo threads.** Words from the focused sentence that recur nearby stay lit in the dimmed surround. Size: small if alpha only.
10. **Mallarmé scatter.** Only the focused sentence explodes onto a diagonal, short clauses large, long ones small. Size: large; strains smoothness.
11. **Loose focus.** About 20% extra word spacing in the focused sentence only. Helps dyslexic and low-vision readers; nothing for typical adults. Size: medium.
12. **Argument-turn indents.** Sentences opening with But/However outdent; So/Therefore indent. Size: small.
13. **Voices step aside.** Quoted speech sits in an indented column so fiction reads like a script. Size: small.
14. **Clause-by-clause stepping.** A second key lights one clause at a time inside a long focused sentence. Size: medium.
15. **Trail and back.** Read sentences get a faint tint, plus one key to return to where you were after a jump. Size: small.
16. **Rhythm-matched pan.** Fast wheel bursts stiffen the camera so ten steps read as one scroll. Size: tiny.
17. **Paragraph landing beat.** Crossing a paragraph boundary opens the gap briefly and settles. Size: small.

## Advised against

- Bolded word-starts (Bionic-style): tests found no gain, and it fights real bold.
- One word at a time (Spritz-style): comprehension drops and it throws away the context this app keeps.
- Colour gradients across lines: they fix line-return errors that a pinned sentence already removes.
- Text-to-speech, streaks, words-per-minute stats, ambient sound.

## Settings menu, as it stands

- "Spread" and "Focus Style" both show the key `F`; only focus style uses it (`ControlPanel.tsx:121`, `179`).
- Four motion presets set three speeds to the same number, and "instant" is not instant (`signals.ts:44`).
- "Layout", "View", "Split", "Fit Unit", "Auto" and "History" do not say what they do. Suggested: Indent, Show (whole article / one paragraph), Fit, Library.
- Debug sits in the reader's menu.
- Width is in pixels, ranges 200–4000, and resets with every article.

## Not a mode

The skeptical reader's biggest gap: getting articles in and keeping them. Everything lives in one browser's storage and arrives by pasting. A daily reader needs one-click save, a queue that follows them across devices, and highlights that export.

## Navigation, space and input (second round, 2026-12-10)

Three more points of view: navigation and overview, spatial layout, and keyboard/trackpad input. None of this is built.

### Agreed on by more than one reviewer

18. **Search that lights the page.** `/` opens a one-line field at the bottom edge. Matching words keep full ink while the rest dims, and show as lit bars in the overview so a term's clusters are visible across the book. `n` and Shift+`n` step between matches; Enter keeps the place, Esc returns. Size: medium. Compute the match set once per query. Cmd+F currently opens browser find, which cannot see canvas text.
19. **Heading in the left margin.** The current section title sits faintly beside the focused sentence with parent headings above it; hovering fans out the full outline to click through. Size: small to medium. Needs words that can be drawn a second time outside the column. Nothing to show in documents without headings.
20. **Jump with a way back.** A stack of origins: any move of more than one step pushes where you were; Backspace goes back. Long jumps pull the camera out, travel and push in. Sharpens idea 15.
21. **No minimap.** All three rejected a code-editor minimap: the zoomed-out page already is one, and a permanent shrunken copy competes with the column.

### Single-reviewer ideas

22. **Click to focus at reading zoom.** Click a dimmed sentence and it glides to the middle; links keep priority. Size: tiny (`onClick` already has `sentenceAt`). Ship with idea 20 as its undo.
23. **Paragraph and heading keys.** `h`/`l` and left/right jump by paragraph (they duplicate `j`/`k` today); `[`/`]` jump by heading. Size: tiny for paragraphs, small for headings.
24. **Notes beside their sentence.** Footnote text and link targets for the focused sentence slide into the right margin level with it. Size: medium; the parser must keep notes attached to their sentence.
25. **Peek before you jump.** In the overview, hovering over bars shows that sentence readable in a margin card; click commits. Size: small.
26. **Hold `z` to peek.** Hold to pull back, release over a sentence to land there; a tap still toggles. Size: small.
27. **Heading list.** `g` opens a filterable list of headings; arrowing through it glides the page live behind it. Size: medium.
28. **Look-back split.** Jumping back to an earlier passage slides it into the right margin while your place stays centred; one key dismisses it. Size: medium.
29. **Paragraph ladder.** The first words of each paragraph in the current section, listed in the left margin, current one lit. Size: small to medium.
30. **Ticks on the edge line.** Search hits, heading notches and jump origins on the progress line of idea 5.
31. **Sticky heading crumb.** When the heading has scrolled off, its text sits faint at the top of the column. Size: tiny.
32. **Hover lift.** The sentence under a moving pointer rises to half ink and links get a hand cursor. Size: small.
33. **Zoom-scaled wheel.** In the overview the wheel moves a constant on-screen distance, not one sentence per notch. Size: tiny.

Ideas 19, 24, 29 and the heading parts of 20 share one prerequisite: a margin track of secondary words anchored to the focus row.

### Advised against

- A second column of readable prose in the margin, or the previous/next paragraph duplicated there.
- Enlarging the focused sentence over smaller surroundings: it re-wraps on every step.
- Legible newspaper columns at reading size: the column-end jump is the eye travel this app removes.
- Free panning, scrollbars, a results-list panel for search, vim counts and marks.

### Input problems found by reading the code (not run)

- Holding `z`, `f`, `v` or `r` repeats the action; there is no key-repeat guard (`useEngineInput.ts:83-87`).
- Esc does not leave the overview (`useEngineInput.ts:92`).
- A pinch over the open menu zooms the browser page (`useEngineInput.ts:100-103`).
- A touch tap in the overview likely both toggles the menu and moves focus (`useEngineInput.ts:172-175`).
- Links are clickable with no cursor change.
- `r`, `e`, `z`, `i`/`m` are shown nowhere; Home, End, PageUp, PageDown and Space are unbound.

## Built from this list (2026-12-10)

4 (focus cross-fade), 18 (search), 19 (margin heading, as a DOM element with the outline on hover), 20 (back stack on Backspace, without the camera pull-back), 22 (click to focus), 23 (paragraph and heading keys). Also: key-repeat guard, Esc leaves the overview, pinch over the menu, link cursor, a Keys tab in the menu.

Also built: 1 (clause staircase) as a toggle on `c`, off by default. It breaks after `, ; : —` when at least three words sit on each side, steps in after each break up to three steps, and returns to the margin after a semicolon. It does not yet break before conjunctions. Every focus step re-wraps the whole text: 0.2ms at 8k words and 2.5ms at 150k in Chrome.

Known and not fixed: a document whose headings carry running numbers ("## Section 1", "## Section 2") can be mistaken for Bible verses by `detectBibleVerses` and collapse into a few giant sentences. This predates the work above.
