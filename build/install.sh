#!/bin/sh
# Hive for macOS and Linux: installs, updates and removes it. Never needs sudo, and changes nothing outside your own home folder.
#
#   sh install.sh                      put Hive in ~/Hive, or update the one that is there
#   sh ~/Hive/install.sh --uninstall   remove Hive, keep memory, chats and settings. Saved AI keys go
#   --target "folder"  --delete-memory  --quiet  --no-shortcuts  --no-open  --own-node  --log "file"
#
# With the app next to it (hive-app.tar.gz, or the source) it installs that one. Alone it gets the newest from GitHub and checks its digest.
# Everything is in functions, and the last line starts them, so a script that arrived only half does nothing.
main() {
  set -u
  umask 077
  T='' LOG='' QUIET='' SHORTCUTS=1 OPEN=1 REMOVE='' ALL='' OWN='' WORK='' LOCK='' TOLD=''
  PERSON=${HIVE_USER:-$HOME}
  while [ $# -gt 0 ]; do
    case "$1" in
      --target) [ $# -gt 1 ] || fail '--target needs a folder.'; T=$2; TOLD=1; shift ;;
      --log) [ $# -gt 1 ] || fail '--log needs a file.'; LOG=$2; shift ;;
      --quiet) QUIET=1 ;;
      --no-shortcuts) SHORTCUTS='' ;;
      --no-open) OPEN='' ;;
      --own-node) OWN=1 ;;
      --uninstall) REMOVE=1 ;;
      --delete-memory) ALL=1 ;;
      *) fail "Hive does not know $1. Nothing was changed." ;;
    esac
    shift
  done
  [ -z "$ALL" ] || [ -n "$REMOVE" ] || fail '--delete-memory only goes with --uninstall.'
  [ -z "${SUDO_USER:-}" ] || fail 'Run this without sudo. Hive belongs in your own home folder.'
  case "$(uname -s)" in Darwin) OS=darwin ;; Linux) OS=linux ;; *) fail 'This is for macOS and Linux. On Windows, use Hive Setup.exe.' ;; esac

  HERE=''
  if [ -f "$0" ] && [ "${0##*/}" = install.sh ]; then HERE=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd); fi
  if [ -z "$TOLD" ]; then
    # Tests never use the usual folder. Removing without a folder means the Hive this script lies in.
    if [ -n "$REMOVE" ] && [ -n "$HERE" ] && is_hive "$HERE/app" && [ -f "$HERE/hive" ]; then T=$HERE
    elif [ -n "${HIVE_DRY:-}" ]; then fail 'Say which folder with --target. Nothing was changed.'
    else T=$PERSON/Hive; fi
  fi
  while [ "${T%/}" != "$T" ]; do T=${T%/}; done
  case "$T" in /*) ;; *) fail "--target needs a whole path, such as $PERSON/Hive. Nothing was changed." ;; esac
  # Letters that mean something in a starter file.
  if printf '%s' "$T" | LC_ALL=C grep -q '["\\$`%]' || [ "$(printf '%s\n' "$T" | wc -l)" -ne 1 ]; then fail 'The folder of Hive cannot have quotes, $, %, backslashes or line breaks in its name.'; fi
  [ "$T" != "${PERSON%/}" ] || fail 'Pick a folder for Hive, not your whole home folder.'
  DATA=$T/data

  trap finish EXIT
  trap 'exit 1' INT TERM HUP
  if [ -n "$REMOVE" ]; then remove; else put; fi
}

say() {
  [ -n "$QUIET" ] || printf '%s\n' "$1"
  [ -z "$LOG" ] || printf '%s\n' "$1" >> "$LOG"
}
# The line that starts with FAILED: is what Hive shows after an update that did not work.
fail() {
  printf '%s\n' "$1" >&2
  [ -z "$LOG" ] || printf 'FAILED: %s\n' "$1" >> "$LOG"
  exit 1
}
finish() {
  [ -z "$WORK" ] || rm -rf "$WORK"
  [ -z "$LOCK" ] || rm -rf "$LOCK"
}
sq() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }

is_hive() { [ -f "$1/launch.js" ] && [ -f "$1/server.js" ] && [ -f "$1/package.json" ] && grep -Eq '"name"[[:space:]]*:[[:space:]]*"hive"' "$1/package.json"; }
version_of() { sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([0-9.]*\)".*/\1/p' "$1/package.json" | head -n 1; }

# Only one install at a time. A lock whose owner is gone does not count.
lock() {
  mkdir -p "$DATA" || fail "Hive cannot write in $T."
  if ! mkdir "$DATA/install.lock" 2>/dev/null; then
    other=$(cat "$DATA/install.lock/pid" 2>/dev/null)
    if [ -n "$other" ] && kill -0 "$other" 2>/dev/null; then printf '%s\n' 'Another install of Hive is still busy.' >&2; exit 2; fi
    rm -rf "$DATA/install.lock"
    mkdir "$DATA/install.lock" 2>/dev/null || exit 2
  fi
  LOCK=$DATA/install.lock
  echo $$ > "$LOCK/pid"
}

# ---------- Node ----------
good_node() {
  [ -n "$1" ] && [ -f "$1" ] && [ -x "$1" ] || return 1
  major=$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null) || return 1
  [ "$major" -ge 24 ] 2>/dev/null
}
find_node() {
  NODE=''
  if [ -n "$OWN" ]; then
    if good_node "$T/runtime/node"; then NODE=$T/runtime/node; fi
    return 0
  fi
  # The one that started the engine comes last: its path can hold a version number that is gone after the next update of Node.
  for n in "$T/runtime/node" "$(cat "$DATA/node.txt" 2>/dev/null)" "$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node "${HIVE_NODE:-}"; do
    if good_node "$n"; then NODE=$n; return 0; fi
  done
}
# get address file
get() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL --proto '=https' --retry 2 -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then wget -q -O "$2" "$1"
  else fail 'Hive needs curl or wget to download Node. Install one of them, or install Node 24 yourself.'; fi
}
sum_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1"
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 < "$1"
  else openssl dgst -sha256 -r < "$1"; fi | cut -d ' ' -f 1
}
# The official Node, checked against the list of nodejs.org. Only the program itself and its licence are kept, in Hive's own folder.
fetch_node() {
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) fail "Hive cannot get Node for this processor ($(uname -m)). Install Node 24 yourself, then try again." ;; esac
  for f in /lib/ld-musl-*; do if [ -e "$f" ]; then arch=$arch-musl; break; fi; done
  from=https://nodejs.org/dist/latest-v24.x
  say 'Getting Node from nodejs.org'
  get "$from/SHASUMS256.txt" "$WORK/sums" || fail 'nodejs.org did not answer. Check your internet connection and try again.'
  line=$(grep -E "^[0-9a-f]{64}  node-v24\.[0-9]+\.[0-9]+-$OS-$arch\.tar\.gz\$" "$WORK/sums" | head -n 1)
  [ -n "$line" ] || fail "nodejs.org has no Node 24 for $OS $arch. Install Node 24 yourself, then try again."
  want=${line%% *}
  name=${line##* }
  get "$from/$name" "$WORK/node.tar.gz" || fail 'The download of Node stopped. Check your internet connection and try again.'
  [ "$(sum_of "$WORK/node.tar.gz")" = "$want" ] || fail 'The download of Node is not what nodejs.org says it should be, so Hive did not use it. Try again.'
  part=${name%.tar.gz}
  tar -xzf "$WORK/node.tar.gz" -C "$WORK" "$part/bin/node" "$part/LICENSE" || fail 'Node could not be unpacked. Is the disk full?'
  chmod 755 "$WORK/$part/bin/node"
  good_node "$WORK/$part/bin/node" || fail 'Node does not run on this system. It needs macOS 13.5 or newer, or a Linux with glibc 2.28 or newer.'
  { mkdir -p "$T/runtime" && mv "$WORK/$part/bin/node" "$T/runtime/node" && mv "$WORK/$part/LICENSE" "$T/runtime/LICENSE.txt"; } || fail "Hive cannot write in $T."
  NODE=$T/runtime/node
}

# ---------- the engine ----------
# Prints "<process> <version>" of the engine of this folder when it runs. Another program can have its old number or port, or pretend to be Hive,
# so the engine has to show that it can read the key of this folder (app/lib/door.js).
engine() {
  [ -f "$DATA/running.json" ] || return 0
  "$NODE" -e '
    const fs = require("fs"), c = require("crypto");
    let r, key; try { r = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); key = fs.readFileSync(process.argv[2], "utf8").trim(); } catch { process.exit(); }
    const ask = c.randomBytes(32).toString("hex");
    if (key) require("http").get({ host: "127.0.0.1", port: r.port, path: "/api/ping?ask=" + ask, timeout: 3000 }, (s) => {
      let t = ""; s.on("data", (d) => { t += d; }).on("end", () => { try {
        const v = JSON.parse(t), want = c.createHmac("sha256", key).update(["engine", ask, r.port, v.pid, v.version].join(":")).digest(), got = Buffer.from(String(v.proof), "hex");
        if (Number.isInteger(v.pid) && got.length === want.length && c.timingSafeEqual(got, want)) console.log(v.pid + " " + v.version);
      } catch {} });
    }).on("timeout", function () { this.destroy(); }).on("error", () => {});
  ' "$DATA/running.json" "$DATA/door.txt" 2>/dev/null
}
stop_engine() {
  WAS=$(engine)
  [ -n "$WAS" ] || return 0
  p=${WAS%% *}
  kill "$p" 2>/dev/null
  for _ in 1 2 3 4 5; do
    kill -0 "$p" 2>/dev/null || return 0
    sleep 1
  done
  kill -9 "$p" 2>/dev/null
  sleep 1
}
start_engine() { "$T/hive" --no-window >/dev/null 2>&1; }

# ---------- install and update ----------
put() {
  old=''
  # The usual folder ~/Hive is the same as ~/hive on a Mac, and a copy of the source is often called hive.
  if is_source "$T"; then fail "$T holds the source code of Hive, so Hive cannot be installed there. Pick another folder with --target. Nothing was changed."; fi
  # An update that was cut off in the middle: the old app comes back first.
  if [ ! -d "$T/app" ] && is_hive "$T/app-old"; then mv "$T/app-old" "$T/app"; fi
  if is_hive "$T/app"; then old=1
  elif [ -d "$T" ] && [ -n "$(ls -A "$T" 2>/dev/null)" ]; then
    # The memory of a Hive that was removed is fine too.
    if [ ! -f "$T/memory/_topics.json" ] || [ -e "$T/app" ] || [ -e "$T/hive" ]; then fail "$T already holds something that is not Hive. Pick another folder with --target."; fi
  fi
  { mkdir -p "$T" && chmod 700 "$T"; } || fail "Hive cannot write in $T."
  lock
  WORK=$(mktemp -d "$T/.install-XXXXXX") || fail "Hive cannot write in $T."
  find_node
  [ -n "$NODE" ] || fetch_node

  FROM=''
  SELF=$HERE/install.sh
  if [ -n "$HERE" ] && [ "$(real "$HERE")" != "$(real "$T")" ]; then
    for d in "$HERE/app" "$HERE/../app"; do if is_hive "$d"; then FROM=$d; break; fi; done
  fi
  if [ -z "$FROM" ]; then
    say 'Getting the newest Hive from GitHub'
    "$NODE" -e '
      (async () => {
        const o = () => ({ headers: { "User-Agent": "Hive" }, signal: AbortSignal.timeout(120000) });
        const r = await (await fetch("https://api.github.com/repos/zen1-1development/hive/releases/latest", o())).json();
        const a = (r.assets || []).find((x) => x.name === "hive-app.tar.gz"), sha = /^sha256:([0-9a-f]{64})$/.exec(a?.digest || "")?.[1];
        if (!sha || !a.browser_download_url.startsWith("https://github.com/zen1-1development/hive/releases/download/")) throw 0;
        const b = Buffer.from(await (await fetch(a.browser_download_url, o())).arrayBuffer());
        if (require("crypto").createHash("sha256").update(b).digest("hex") !== sha) throw 0;
        require("fs").writeFileSync(process.argv[1], b);
      })().catch(() => { process.exitCode = 1; });
    ' "$WORK/hive.tar.gz" || fail 'Hive could not be downloaded from GitHub. Check your internet connection and try again.'
    tar -xzf "$WORK/hive.tar.gz" -C "$WORK" || fail 'Hive could not be unpacked. Is the disk full?'
    FROM=$WORK/hive/app
    SELF=$WORK/hive/install.sh
    is_hive "$FROM" || fail 'The download is not Hive.'
  fi
  VERSION=$(version_of "$FROM")

  # Copied next to the old version first, so a failed copy never leaves Hive half installed.
  say "Installing Hive $VERSION"
  rm -rf "$T/app-new"
  if ! cp -R "$FROM" "$T/app-new" || ! rm -rf "$T/app-new/test"; then rm -rf "$T/app-new"; fail 'The files of Hive could not be copied. Is the disk full?'; fi
  if ! "$NODE" --check "$T/app-new/server.js" 2>/dev/null; then rm -rf "$T/app-new"; fail 'This Hive is damaged. Get it again.'; fi
  if [ "$NODE" = "$T/runtime/node" ]; then rm -f "$DATA/node.txt"; else printf '%s\n' "$NODE" > "$DATA/node.txt"; fi
  { starter > "$WORK/hive.sh" && chmod 700 "$WORK/hive.sh" && mv "$WORK/hive.sh" "$T/hive"; } || fail "Hive cannot write in $T."
  { cp "$SELF" "$WORK/self" && chmod 700 "$WORK/self" && mv "$WORK/self" "$T/install.sh"; } || fail "Hive cannot write in $T."

  stop_engine
  rm -rf "$T/app-old"
  if [ -d "$T/app" ] && ! mv "$T/app" "$T/app-old"; then
    rm -rf "$T/app-new"
    [ -z "$WAS" ] || start_engine
    fail 'The old files of Hive could not be moved.'
  fi
  mv "$T/app-new" "$T/app" || back 'The new files of Hive could not be put in place.'
  if [ -n "$WAS" ]; then
    start_engine
    now=$(engine)
    [ "${now#* }" = "$VERSION" ] || back 'The new version did not start, so the old one is back.'
  fi
  rm -rf "$T/app-old"

  # When Hive updates itself, a starter that someone removed stays away.
  if [ -n "$SHORTCUTS" ]; then if [ -z "$old" ] || [ -z "$QUIET" ] || [ -e "$(entry)" ]; then shortcut; fi; fi
  say "Hive is installed in $T"
  if [ -n "$OPEN" ]; then "$T/hive"; elif [ -z "$WAS" ]; then say "Start it with: \"$T/hive\""; fi
  return 0
}
# Is it a copy of the source, or inside the one this script lies in? Links and capitals do not matter, because the real folders are compared.
is_source() {
  if [ -f "$1/build/install.sh" ] && [ -f "$1/app/server.js" ]; then return 0; fi
  [ -n "$HERE" ] && [ -f "$HERE/../app/server.js" ] && [ "${HERE##*/}" = build ] || return 1
  at=$1
  while [ ! -d "$at" ]; do at=$(dirname "$at"); done
  at=$(real "$at")
  while :; do
    if [ "$at" -ef "$HERE/.." ] 2>/dev/null || [ "$at" = "$(real "$HERE/..")" ]; then return 0; fi
    case "$at" in /|//|.|'') return 1 ;; esac
    at=$(dirname "$at")
  done
}
real() { (CDPATH='' cd -- "$1" 2>/dev/null && pwd -P); }
back() {
  was=$WAS
  stop_engine
  rm -rf "$T/app-new"
  if [ -d "$T/app-old" ]; then rm -rf "$T/app"; mv "$T/app-old" "$T/app"; fi
  [ -z "$was" ] || start_engine
  fail "$1"
}
starter() {
  cat <<'END'
#!/bin/sh
# Starts Hive. Made by install.sh. With --no-window only the engine starts.
dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd) || exit 1
tell() {
  echo "$1" >&2
  # Started from an icon there is no terminal to read it in.
  if [ ! -t 2 ] && [ -z "${HIVE_DRY:-}" ] && [ "${2:-}" != --no-window ]; then
    if [ -x /usr/bin/osascript ]; then /usr/bin/osascript -e 'on run a' -e 'display alert "Hive could not start" message (item 1 of a)' -e 'end run' "$1" >/dev/null 2>&1
    elif command -v zenity >/dev/null 2>&1; then zenity --error --title=Hive --no-markup --text="$1" 2>/dev/null
    elif command -v notify-send >/dev/null 2>&1; then notify-send Hive "$1"; fi
  fi
  exit 1
}
node=''
for n in "$dir/runtime/node" "$(cat "$dir/data/node.txt" 2>/dev/null)" "$(command -v node 2>/dev/null)" /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node; do
  if [ -n "$n" ] && [ -f "$n" ] && [ -x "$n" ]; then node=$n; break; fi
done
[ -n "$node" ] || tell "Node is gone from this computer. Run: sh \"$dir/install.sh\"" "${1:-}"
HIVE_HOME=$dir
export HIVE_HOME
"$node" "$dir/app/launch.js" "$@" || tell "Hive could not start. More about it is in $dir/data/engine.log. To repair it, run: sh \"$dir/install.sh\"" "${1:-}"
END
}

# ---------- the icon to start it with ----------
entry() { if [ "$OS" = darwin ]; then printf '%s' "$PERSON/Applications/Hive.app"; else printf '%s' "${XDG_DATA_HOME:-$PERSON/.local/share}/applications/hive.desktop"; fi; }
# Is it the one that starts this folder's Hive?
ours() { if [ "$OS" = darwin ]; then grep -Fq "$(sq "$T/hive")" "$1/Contents/MacOS/Hive" 2>/dev/null; else grep -Fq "\"$T/hive\"" "$1" 2>/dev/null; fi; }
shortcut() {
  e=$(entry)
  if [ -e "$e" ] && ! ours "$e" && ! grep -Fqs 'Made by install.sh of Hive' "$e" "$e/Contents/MacOS/Hive"; then say "There is another $e, so Hive left it alone."; return 0; fi
  mkdir -p "$(dirname "$e")" || return 0
  if [ "$OS" = darwin ]; then
    a=$WORK/Hive.app
    mkdir -p "$a/Contents/MacOS" "$a/Contents/Resources"
    printf '#!/bin/sh\n# Made by install.sh of Hive\nexec %s\n' "$(sq "$T/hive")" > "$a/Contents/MacOS/Hive"
    chmod 755 "$a/Contents/MacOS/Hive"
    /usr/bin/sips -s format icns "$T/app/public/img/icon-512.png" --out "$a/Contents/Resources/Hive.icns" >/dev/null 2>&1
    cat > "$a/Contents/Info.plist" <<END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Hive</string>
<key>CFBundleIdentifier</key><string>app.hivedev.hive</string>
<key>CFBundleExecutable</key><string>Hive</string>
<key>CFBundleIconFile</key><string>Hive</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$VERSION</string>
<key>LSUIElement</key><true/>
</dict></plist>
END
    rm -rf "$e"
    mv "$a" "$e"
  else
    cat > "$WORK/hive.desktop" <<END
[Desktop Entry]
# Made by install.sh of Hive
Type=Application
Name=Hive
Comment=AI agent teams for Roblox
Exec="$T/hive"
Icon=$T/app/public/img/icon-512.png
Terminal=false
Categories=Development;
StartupWMClass=hive
END
    mv "$WORK/hive.desktop" "$e"
  fi
  say "Starter: $e"
}

# ---------- remove ----------
remove() {
  if ! is_hive "$T/app" && ! is_hive "$T/app-old"; then fail "There is no Hive in $T. Nothing was changed."; fi
  lock
  find_node
  WAS=''
  [ -z "$NODE" ] || stop_engine
  e=$(entry)
  if [ -n "$SHORTCUTS" ] && ours "$e"; then rm -rf "$e"; fi
  # The master key in the keychain. Without it nobody can open the saved AI keys any more, also not from a copy.
  id=$(cat "$DATA/keychain.txt" 2>/dev/null)
  if [ -n "$id" ] && [ -z "${HIVE_DRY:-}" ]; then
    if [ "$OS" = darwin ]; then /usr/bin/security delete-generic-password -s Hive -a "$id" >/dev/null 2>&1
    elif command -v secret-tool >/dev/null 2>&1; then secret-tool clear app hive item "$id" 2>/dev/null; fi
  fi
  rm -rf "$T/app" "$T/app-old" "$T/app-new" "$T/runtime" "$T/hive" "$T/install.sh"
  for f in connections.json connections.json.hive-tmp keychain.txt door.txt ticket.json open.html sign-in.html running.json engine.log starting.lock node.txt window terminal update plan-runs; do rm -rf "${DATA:?}/$f"; done
  rm -f "$DATA"/connections-unreadable-*.json
  if [ -n "$ALL" ]; then
    rm -rf "$T/memory" "$T/library" "$T/thumbnails" "${DATA:?}"
    LOCK=''
    s=$PERSON/.claude/skills/hive-memory/SKILL.md
    if grep -Fqs '<!-- hive:skill -->' "$s" && grep -Fqs "\`$T/memory\`" "$s"; then rm -f "$s"; rmdir "$(dirname "$s")" 2>/dev/null; fi
    # Agents of a game made from a Studio place stay, like all agents. Only empty folders go.
    [ ! -d "$T/games" ] || { rmdir "$T"/games/* 2>/dev/null; rmdir "$T/games" 2>/dev/null || say "Agents of single games are still in $T/games"; }
    [ ! -d "$T/backups" ] || say "Your backups are still in $T/backups"
    rmdir "$T" 2>/dev/null
    say "Hive is gone. The agents you made stay in Claude's folders."
  else say "Hive is gone. Your memory, library, thumbnails, chats and settings are still in $T"; fi
  return 0
}

main "$@"
