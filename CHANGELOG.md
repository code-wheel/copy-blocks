# Changes

## Unreleased

- A block fenced ` ```undo ` gets no copy mark, in either layout, and `/clip` never hands it out: a mark reads as
  "run this now", and an undo line is the way back, not a step.

## 0.3.0

- Every mark shows a short code beside it (`/clip a3f9`), and `/clip <code>` copies that block: the way in tmux, where
  the mouse mode takes the click before the terminal can open a link.

## 0.2.0

- The first public version.
- One copy mark under every closed code block of a reply: `⧉ copy` in the fullscreen layout (a plain click), and
  `⧉ ctrl+click` in the ordinary layout (a link the terminal opens, copied by a desktop handler).
- The mark reads `✓ copied!` for two seconds after a copy.
- `/clip` copies the newest block, `/clip 2` the one before, and `/clip setup` puts the desktop handler in place.
