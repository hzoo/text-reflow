# echo table
**Law:** when neighbouring clauses (or short neighbouring sentences) repeat the same run of words, set them as rows with that run in one column. Everywhere else the prose stays plain. No bold, no boxes, no ditto marks. The layout is fixed for each document. Sources: the owner's hand-cut Lewis "exploded view", Funk's gospel parallels, colometry.
**Keys:** `j`/`k` step sentence · `t` tables on/off (each word travels between its plain and table position) · `n`/`p` next/previous table · `1 2 3` switch text · `?audit=1` lists every table · `?demo=1` scripted run · `?vt=1` virtual clock for frame capture · `?s=N` start sentence.
**Detector** (`detect.js`, once at load over the whole book, 30–95 ms). Sentences end at `.!?` (plus closing quotes) before a capital, excluding Mr./Mrs. etc. Headings are paragraphs with no lowercase letters and at most 10 words. Clauses break after a word ending `, ; : — --` and before `and/or/but/nor` (not inside "two or three"); a leading conjunction is ignored when matching. Rows are adjacent clauses of one sentence, or adjacent sentences of at most 16 words. A group grows while every row shares one identical lowercased run of 1–5 words. Kinds: anaphora (each row starts with it), epistrophe (each row ends with it), lead (rows 2..n start with it, row 1 is a long lead-in: "…to embody / every faculty, / every thought, / every emotion") and internal.
**Guards:** a run of only function words needs ≥2 words and ≥3 rows. Rows have at most 22 words, with at most 4 words before the run. Internal runs must mix a function word with a content word ("rare under", "at the close of the"). "the + noun" needs 3 rows. No run directly after this/these/the/such, which kills coreference such as "species… these species". Proper-name-only runs and index lines are rejected.
**Layout:** text before the table flows as usual. Row prefixes are right-aligned to the column; a lead table hangs its column where the run falls on the lead-in line. Long rows wrap with a hanging indent, and a new line starts after the table. The camera pins the focus sentence's centre at every step and through the whole toggle.

**Judged by eye, 40 tables per text, evenly spaced** (illuminating / harmless / trivial-or-wrong):

| | first thresholds | final | tables per 10k words, first → final |
|---|---|---|---|
| Emerson | 28/10/2 | 32/7/1 | 27.4 → 27.0 |
| Darwin | 18/12/10 (25% wrong) | 29/9/2 | 14.2 → 12.2 |
| Austen | 30/9/1 | 28/11/1 | 8.3 → 7.9 |

At the final thresholds 2.5–5% are trivial or wrong. Caveats: I tuned on Darwin's first sample, the final samples overlap the earlier ones, and one reader did all the judging.

**Frame cost** (headless Chrome, frames that drew, repeated n/t/j): median 0.2–0.3 ms, worst 1.0 ms, on all three texts. No per-frame allocation.
**Works:** series and anaphora light up. "Our property is / our laws are / our cultivated classes are | timid"; "Your mother / and I | will never see you again"; Darwin's bones "in the | arm of the monkey / fore leg of the horse / wing of the bat". Tables fire once every 370–1250 words, so the page stays prose, and the toggle proves it is the same text.
**Does not work:** turning tables on reflows the rest of the paragraph after a table. Words that change line cross over each other; they dim while moving, but it is still the busiest moment. About 25% of tables are merely harmless ("I cannot… / I cannot…"). Splitting on "and" still cuts coordinated adjectives ("yellow / and white varieties"). The coreference guard also drops real chiasmus ("the characters do not give the genus, but the genus gives the characters").
**Verdict: real, not a gimmick, for rhetoric:** essays, speeches, sermons, dialogue. There it is rare and right more than 95% of the time, and its best form (the lead-in series) is pure colometry. For expository science it is mostly harmless filler, so default it off there, or keep only anaphora/lead tables with 3 or more rows. To earn a place in the real reader: tables always on (the toggle is a proof tool), no re-layout when focus moves, and the coreference and function-word guards kept.
