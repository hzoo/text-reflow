# fold-radius: the scrubbable fold

**Law:** folding is one number, not a mode. r = sentences of context kept around each match (0 … 10, then ∞). The state is the sentence `sentences with [term] ± [r]`, which stays in one place at the top. The term is a text field. Drag r left or right, or press `[` `]`. The sentence you are reading never moves.
**Sources:** Victor, *Ladder of Abstraction* (moving between levels) and *Magic Ink* (settings written as a sentence, scrubbable numbers); Dynamicland (every sentence has a fixed address on the strip).
**Keys:** `j` `k` sentence, `n` `N` match, `/` term, `1` `2` `3` text, wheel scroll (it settles on the nearest sentence). Click the strip to go there. Hovering a run in the text lights its place on the strip, and hovering the strip lights the run in the text. Use `?demo=1`, `?manual=1&frame=N`, `?text=&term=&r=&at=`.

**What it computes:** paragraphs are split on blank lines. A heading is a paragraph of ≤10 words with no lowercase letters, or one that starts with `Chapter N`. A sentence ends at `.!?` (closing quotes allowed) when the next token starts with a capital, except after an abbreviation list (Mr., Mrs., St., …) or a single initial. A word matches if it equals the term or the term + s/es, ignoring case. Two passes give each sentence its distance d to the nearest match. Weight is w = smoothstep(clamp(r+1−d)).
**Layout:** the whole book is laid out once, with greedy breaking at 680px and `measureText` once per distinct word. That layout is never reflowed. Folding only changes how tall each line is (LH × the largest w on the line). The squash looks like paper folding away. A dropped sentence that shares a line with a kept one leaves a real blank in that line: the holes are literal. Each run of collapsed lines becomes a 36px gap holding a rule. The rule's length is `680·ln(1+skipped)/ln(1+S)`. Contexts that overlap merge on their own. The right-hand strip is the whole book drawn as one bar. It inks kept words per pixel row, marks matches in the accent colour, and shows the viewport bracket and a focus tick.

**Frame script time** (headless Chrome, 1440×900@2x, my own timer around update+render):
Darwin "selection" (375 matching sentences / 4722): scrubbing r 0→∞→0 over 241 frames gives median **0.5 ms**, p95 0.9 ms and a 4.4 ms max (the first frame). Darwin "species" (1053 matches): median 0.5, max 1.5. `[` `]` animations median 0.5, max 1.2. j/k median 0.3 ms. Wheel median 0.3 ms. It does O(S+L) work only while r is changing and allocates nothing per frame.

**Does the sentence make sense alone?** I read 15 evenly spaced matches per text by eye at r=0/1/2 (Y = makes sense, P = partial: a dangling pronoun or connective, N = no):
| text | r=0 Y/P/N | r=1 | r=2 |
|---|---|---|---|
| Emerson "nature" | 9/5/1 | 13/2/0 | 15/0/0 |
| Darwin "selection" | 9/5/1 | 13/2/0 | 14/1/0 |
| Austen "pride" | 4/10/1 | 7/8/0 | 9/6/0 |
| all 45 | 49% | 73% | 84% |

In the essays, ±1 is the knee: it resolves the "In like manner…", "It must have…" and "Consequently…" openers. In the novel, ±2 still leaves 6/15 unclear, because "his pride" means Darcy and his name sits further back than two sentences. Radius cannot fix that; a name would. The cost of context: r=1 keeps 19% of the sentences in Emerson and Darwin (2.7× r=0) and r=2 keeps 27–29%. In Darwin 2 of 15 matches were contents or index entries, which make sense at no radius.

**Works:** continuous r feels physical. The focus is pinned exactly (shot-4 and shot-5 put the focus line at the same y for r=1 and r=∞). The log rules read as distance without any numbers. The strip makes "where am I in the book" free.
**Doesn't:** a kept sentence starting mid-line sits indented by its hole, which is honest but odd at r=0. Squashed lines overlap their neighbours for a moment mid-scrub. Austen's front-matter preface counts as matches. Headings fold like any other sentence, so at r=0 you lose chapter names (the strip partly makes up for this).
**Verdict:** real, not a gimmick, for exposition. This should replace a two-state gather with a default of r=1, and the strip earns its place outright. For fiction it would need one more computed rule before it pays off: extend a run backward to the nearest sentence that names the pronoun's antecedent (the last capitalised name). Until then ±2 is only a partial fix.
