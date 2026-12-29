# copy-blocks

A copy mark under every code block in a Claude Code reply. When Claude gives you a command to run, click the mark and
the block is on your clipboard, as written. The mark reads `✓ copied!` for two seconds. In tmux, a block that is a
command also gets a run mark, which opens it in a pane beside you and waits for your Enter.

```
echo "a block Claude gave you"
                                                    ⧉ ctrl+click
```

- **Fullscreen layout** (`/tui fullscreen`): the mark is `⧉ copy`, a button. A plain click copies.
- **The ordinary layout:** the terminal, not Claude Code, gets the click there, so the mark is `⧉ ctrl+click`, a link
  your terminal opens on Ctrl+click. It points at a small file holding the block, and a desktop handler copies the
  file's text. Run `/clip setup` once to put the handler in place. Until then the mark reads `⧉ /clip a3f9`, its code.
- **Anywhere:** `/clip` copies the newest block, `/clip 2` the one before it, and `/clip a3f9` the block whose mark shows
  that code. That's the way in tmux, whose mouse mode takes the click before the terminal can open a link.
- **Run it, in tmux:** press `▶ run` in the fullscreen layout, or type the `/clip run a3f9` the mark shows in the ordinary
  one (`/clip run` alone takes the newest block). A pane opens beside the session, in its folder, showing the whole
  block. Enter there runs it, anything else closes the pane, and a shell is left in it after.
- **A block fenced ` ```undo `** gets no mark, and `/clip` skips it. It's the way back from a step, not a step to run,
  so nothing makes it one click from the clipboard.

## Install

At the prompt of a Claude Code session:

```
/plugin install copy-blocks --marketplace code-wheel/copy-blocks
```

Answer `y` to add the marketplace, then pick a scope. From a shell:

```
claude plugin install copy-blocks --marketplace code-wheel/copy-blocks
```

Then, for the ordinary layout, run `/clip setup` in a session. `/clip setup remove` takes the handler out.

## What it needs

- For the copy button and `/clip`: whatever Claude Code's own `/copy` works with. That is the machine's clipboard tool
  (`xclip`, `wl-copy`, `pbcopy`), or your terminal's clipboard sequence (OSC 52), which is how a copy reaches your screen
  from a session on another machine over SSH. A terminal that ignores the sequence doesn't say so: there the mark can
  read `✓ copied!` with nothing copied.
- For the run mark: tmux, and bash. It goes under a block with no language or a shell's (`bash`, `sh`, `shell`, `zsh`)
  when bash can parse it and its first word is a command on that machine.
- For Ctrl+click in the ordinary layout: a terminal that opens links (GNOME Terminal, and most VTE terminals, do) and a
  desktop that follows `xdg-mime`. `/clip setup` installs, for your user only: `~/.local/bin/copy-block`, a MIME type
  for `*.copyblock` files, and a hidden `copy-block.desktop` that opens them. That handler copies with `xclip`
  (`sudo apt install xclip`), so Ctrl+click needs Linux with X11, on the machine you sit at.
- Tried on Linux only, so far.

## How it works

- A `ui.render` hook on Claude Code's `CodeBlock` keeps each closed block as it is drawn and adds the mark under it.
- Fullscreen: the mark is a `Button`, and its press hands the block to Claude Code's `$.ui.copy`.
- The run mark opens `desktop/run-block` with `tmux split-window`. It is handed the block's file, never its text, shows a
  control or hidden character as `<?>`, and runs the block with `bash -ic` only after an Enter in that pane. Another
  plugin can't ask for the pane: `/clip run` answers only the person at the prompt.
- Ordinary layout: the block is written to `~/.cache/copy-blocks/<hash>.copyblock`, and the mark is a link to that file.
  Opening it runs `copy-block`, which copies the text and writes the file's name to `~/.cache/copy-blocks/last-click`.
  The mod looks at that file twice a second to turn the clicked block's mark into `✓ copied!`. Block files older than
  a week are removed when a session starts.

## Develop

```
claude plugin validate .
claude plugin test .
bash tests/run-block.sh
claude --plugin-dir .
```

Releases go through a release lane (`release.json`): the version is the one in `.claude-plugin/plugin.json`, and
each release is a `v<version>` tag on `main`, which is what an install or an update reads.

## License

MIT
