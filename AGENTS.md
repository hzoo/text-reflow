# Project Theory

This program is like a camera rig for prose.

- Desktop canvas mode is the tracking shot: the sentence being read stays in the middle of the screen and everything else shifts around it, so the eyes never travel beyond the current sentence. While you scroll by hand the text follows your fingers, and the sentence nearest the middle becomes the one being read and settles there when you stop.
- Mobile lite mode is the poster compositor: each page maximizes text size to fill the viewport without clipping.

## Real Problem

Make long-form text legible, navigable, and expressive across devices without interface anxiety.

## Organizing Principle

Sentence semantics drive layout and navigation.
Rendering strategy adapts to device constraints:

- Desktop: animated canvas reflow with anchored focus.
- Mobile lite: minimal motion, fit-to-viewport typography.

Reading chrome stays subordinate to the text.
The focused unit should feel physically anchored while surrounding text adapts.

## Hard Constraints

- Focus sentence must remain deterministic during navigation.
- Desktop reflow changes should preserve the focused sentence as the visual anchor.
- Every desktop action animates smoothly at 60fps, including font, width, and zoom changes; nothing snaps or hitches.
- When the window is wider than the reading column, the text that has scrolled out of sight continues in dimmer columns to the left (before) and right (after); the focused sentence's column stays in the middle and the sentence stays pinned.
- Zooming out adds columns while words are readable; once the text has become a map, the map may centre itself, moving only with the zoom level, and zooming back in returns the sentence to the middle. All of it stays at 60fps.
- Mobile must prioritize speed, legibility, and viewport efficiency over animation flourish.
- Mobile controls should stay minimal and should not compete with the reading surface.
- Layout/runtime decisions should reduce per-frame work and avoid unnecessary allocations.
