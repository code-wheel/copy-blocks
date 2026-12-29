#!/bin/bash
# desktop/run-block with a real shell, and its pane in a tmux server of its own (skipped where there is no tmux):
#   bash tests/run-block.sh
set -u
R=$(cd "$(dirname "$0")/.." && pwd)/desktop/run-block; D=$(mktemp -d); S=copy-blocks-test-$$; bad=0
trap 'tmux -L "$S" kill-server 2>/dev/null; rm -rf "$D"' EXIT
ok() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: wanted [$3], got [$2]"; bad=1; fi; }
reads() { if printf '%s' "$1" | (cd "$D" && HOME=$D bash "$R" --check); then echo yes; else echo no; fi; }

mkdir "$D/bin"; printf '#!/bin/sh\n' > "$D/bin/tool"; chmod 755 "$D/bin/tool"
while IFS='|' read -r want text; do ok "reads as a command ($want): $text" "$(reads "$(printf %b "$text")")" "$want"; done <<'T'
yes|echo hello
yes|! echo hello
yes|# say hello\necho hello
yes|A=1 B=2 echo hello
yes|A=1\necho "$A"
yes|cd / && ls
yes|(cd / && ls)
yes|for i in 1 2; do echo $i; done
yes|~/bin/tool now
no|~/bin/missing now
no|approve 162 12b6: yes, publish it
no|I've read it
no|Request 12: a release
no|{\n  "a": 1\n}
no|[\n  "a"\n]
no|.\n├── src
no|echo "never closed
no|# only a comment
no|
T
printf 'touch %s/ran\n$(touch %s/ran)' "$D" "$D" | bash "$R" --check; ok "a check runs nothing" "$(ls "$D")" bin

command -v tmux > /dev/null || { echo "skip the pane: no tmux here"; exit $bad; }
screen() { tmux -L "$S" capture-pane -p -t "$1"; }
wait_for() { for _ in $(seq 50); do screen "$1" | grep -qF -- "$2" && return; sleep 0.1; done; echo "FAIL never on the screen: $2"; screen "$1"; bad=1; }
pane() { tmux -L "$S" new-window -d -P -F '#{pane_id}' -t "$S" -c "$D" bash "$R" "$1"; }
HOME=$D SHELL=/bin/sh tmux -L "$S" -f /dev/null new-session -d -s "$S" -x 100 -y 30 'sleep 60'

printf '! echo "it is $((40 + 2))" > %s/ran; (exit 3)' "$D" > "$D/one"; p=$(pane "$D/one")
wait_for "$p" 'Enter runs it'; ok "the block is shown without its !" "$(screen "$p" | grep -c '^echo "it is')" 1
sleep 0.3; ok "nothing runs before Enter" "$(ls "$D")" "$(printf 'bin\none')"
tmux -L "$S" send-keys -t "$p" Enter; wait_for "$p" 'it ended with exit code 3'
ok "Enter runs it" "$(cat "$D/ran")" "it is 42"; rm "$D/ran"

p=$(pane "$D/one"); wait_for "$p" 'Enter runs it'; tmux -L "$S" send-keys -t "$p" n Enter; sleep 0.5
ok "anything else closes the pane" "$(tmux -L "$S" list-panes -a -F '#{pane_id}' | grep -c "^$p$")" 0
ok "and runs nothing" "$(ls "$D")" "$(printf 'bin\none')"

p=$(pane "$D/one"); tmux -L "$S" send-keys -t "$p" Enter; wait_for "$p" 'Enter runs it'; sleep 0.5
ok "an Enter from before the block was shown runs nothing" "$(ls "$D")" "$(printf 'bin\none')"

printf 'echo safe\033[2K\r\xe2\x80\xaeevil é' > "$D/two"; p=$(pane "$D/two"); wait_for "$p" 'Enter runs it'
ok "what would hide text is shown" "$(screen "$p" | grep '^echo safe')" 'echo safe<?>[2K<?><?>evil é'

printf 'sleep 30' > "$D/three"; p=$(pane "$D/three"); wait_for "$p" 'Enter runs it'
tmux -L "$S" send-keys -t "$p" Enter; sleep 1; tmux -L "$S" send-keys -t "$p" C-c; wait_for "$p" 'it ended with exit code 130'
exit $bad
