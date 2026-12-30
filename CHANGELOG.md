# Changes

<!-- Each line names the pull request it describes, as "(#6)": at a release, the release lane reads the version's
section and counts a change it doesn't name as missing (it doesn't count .github/ or this file). A change readers
don't need, such as one to the tests alone, is named instead in a hidden comment in that section that says
"covers: #12". -->

## Unreleased

<!-- covers: #9, #13 -->

## 0.5.0

- In tmux, a block that reads as a command gets a run mark: `▶ run` in the fullscreen layout, `/clip run a3f9` in the
  ordinary one. It opens the block in a pane beside the session, which shows it and runs it only on Enter. (#11)
- The copy button and `/clip` copy through Claude Code's own copy, not `xclip`, so they also work where there is no X11,
  such as a session on another machine over SSH. Where no clipboard is reached, they say why. (#11)

## 0.4.0

- A block fenced ` ```undo ` gets no copy mark, in either layout, and `/clip` never hands it out: a mark reads as
  "run this now", and an undo line is the way back, not a step. (#6)

## 0.3.0

- Every mark shows a short code beside it (`/clip a3f9`), and `/clip <code>` copies that block: the way in tmux, where
  the mouse mode takes the click before the terminal can open a link. (#1)

## 0.2.0

- The first public version.
- One copy mark under every closed code block of a reply: `⧉ copy` in the fullscreen layout (a plain click), and
  `⧉ ctrl+click` in the ordinary layout (a link the terminal opens, copied by a desktop handler).
- The mark reads `✓ copied!` for two seconds after a copy.
- `/clip` copies the newest block, `/clip 2` the one before, and `/clip setup` puts the desktop handler in place.
