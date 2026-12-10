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
