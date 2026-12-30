#!/bin/sh
# Tries install.sh on macOS or Linux, in a temporary home with a space in its name: install, start, update, uninstall. No window opens.
#   sh build/test-install.sh             with the Node of this computer
#   sh build/test-install.sh --own-node  gets Node from nodejs.org, as for somebody who has none
set -u
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
dir=$(mktemp -d "${TMPDIR:-/tmp}/hive-install-XXXXXX") || exit 1
person="$dir/Jane Doe"
hive="$person/Hive"
fails=0
mkdir "$person"
HIVE_USER=$person HOME=$person HIVE_DRY=1 HIVE_STAY=1 HIVE_PORT=48590
export HIVE_USER HOME HIVE_DRY HIVE_STAY HIVE_PORT
unset XDG_DATA_HOME

engine_pid() { sed -n 's/.*"pid": *\([0-9]*\).*/\1/p' "$hive/data/running.json" 2>/dev/null; }
end() { p=$(engine_pid); [ -z "$p" ] || kill "$p" 2>/dev/null; rm -rf "$dir"; }
trap end EXIT
check() { what=$1; shift; if "$@"; then echo "ok    $what"; else echo "FAIL  $what"; fails=$((fails + 1)); fi; }
not() { ! "$@"; }
port() { sed -n 's/.*"port": *\([0-9]*\).*/\1/p' "$hive/data/running.json"; }
answers() { curl -fsS --max-time 5 "http://127.0.0.1:$(port)/api/ping" 2>/dev/null | grep -q '"app":"hive"'; }

node "$here/pack.js" --out "$dir/pack" || exit 1
tar -xzf "$dir/pack/hive-app.tar.gz" -C "$dir/pack" || exit 1
sh "$dir/pack/hive/install.sh" --target "$hive" --no-open "$@"
check 'installed' test $? -eq 0
if [ "$(uname -s)" = Darwin ]; then entry="$person/Applications/Hive.app/Contents/MacOS/Hive"; icon="$person/Applications/Hive.app/Contents/Resources/Hive.icns"; else entry="$person/.local/share/applications/hive.desktop"; icon="$hive/app/public/img/icon-512.png"; fi
check 'a starter' test -f "$entry"
check 'with an icon' test -f "$icon"
if [ "$(uname -s)" = Darwin ]; then check 'a good Info.plist' plutil -lint "$person/Applications/Hive.app/Contents/Info.plist"; fi
if [ "${1:-}" = --own-node ]; then check 'a Node of its own' test -x "$hive/runtime/node"; fi
"$hive/hive" --no-window
check 'the engine answers' answers
echo mine > "$hive/memory/mine.md"
before=$(engine_pid)
sh "$dir/pack/hive/install.sh" --target "$hive" --quiet --no-open --log "$dir/log"
check 'updated' test $? -eq 0
check 'a new engine answers' answers
check 'with another process' test "$before" != "$(engine_pid)"
after=$(engine_pid)
sh "$hive/install.sh" --uninstall
check 'removed' test $? -eq 0
check 'the engine stopped' not kill -0 "$after"
check 'the app is gone' test ! -e "$hive/app"
check 'the starter is gone' test ! -e "$entry"
check 'the memory is still there' test -f "$hive/memory/mine.md"
echo "$fails failed"
[ "$fails" -eq 0 ]
