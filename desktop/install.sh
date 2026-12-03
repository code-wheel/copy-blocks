#!/bin/bash
# Lets a Ctrl+click on the copy-blocks mod's "⧉ copy" link copy the block in Claude Code's ordinary (classic) layout,
# where the terminal, not Claude Code, opens links. The link points at a *.copyblock file the mod writes; this teaches
# the desktop that such a file is opened by `copy-block`, which puts its text on the clipboard. User-level only:
#   ~/.local/bin/copy-block, ~/.local/share/mime/packages/copy-blocks.xml, ~/.local/share/applications/copy-block.desktop
#   bash install.sh            put them in place (again: the same)
#   bash install.sh --remove   take them out
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd); B=$HOME/.local/bin; M=$HOME/.local/share/mime; A=$HOME/.local/share/applications; T=application/x-claude-copy-block
if [ "${1:-}" = --remove ]; then
  rm -f "$B/copy-block" "$M/packages/copy-blocks.xml" "$A/copy-block.desktop"
  update-mime-database "$M" > /dev/null 2>&1 || true; update-desktop-database "$A" > /dev/null 2>&1 || true
  echo "copy-blocks: the handler is taken out"; exit 0
fi
mkdir -p "$B" "$M/packages" "$A"
install -m 755 "$H/copy-block" "$B/copy-block"
cat > "$M/packages/copy-blocks.xml" <<X
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="$T">
    <comment>A code block to copy (the copy-blocks mod)</comment>
    <glob pattern="*.copyblock" weight="80"/>
  </mime-type>
</mime-info>
X
cat > "$A/copy-block.desktop" <<X
[Desktop Entry]
Type=Application
Name=Copy block
Comment=Copies a code block of a Claude Code reply to the clipboard
Exec=$B/copy-block %f
MimeType=$T;
NoDisplay=true
Terminal=false
X
update-mime-database "$M" > /dev/null
update-desktop-database "$A" > /dev/null 2>&1 || true
xdg-mime default copy-block.desktop "$T"
echo "copy-blocks: a *.copyblock file opens with $(xdg-mime query default "$T")"
