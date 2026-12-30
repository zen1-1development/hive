'use strict';
/* Everything that differs between Windows, macOS and Linux, in one place. Every function takes the platform as its last argument, so the tests can
   try all three on one PC. A plan({ file, args, ... }) says what would be started, and go(plan) starts it.
   Programs are found by looking for their file. Nothing is started just to find out whether it is there. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn, execFile, execFileSync } = require('child_process');

// Only a dry run can pretend to be another system.
const OS = (process.env.HIVE_DRY && process.env.HIVE_PLATFORM) || process.platform;
const kind = (p = OS) => (p === 'win32' ? 'windows' : p === 'darwin' ? 'mac' : 'linux');
const NAMES = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };
const FILES = { windows: 'File Explorer', mac: 'Finder', linux: 'your file manager' };
// For the page and for messages.
const about = (p = OS) => ({ os: kind(p), name: NAMES[kind(p)], files: FILES[kind(p)], key: kind(p) === 'mac' ? 'Cmd' : 'Ctrl' });
const NAME = NAMES[kind()], MANAGER = FILES[kind()], EDITOR = kind() === 'windows' ? 'Notepad' : 'a text editor';

const has = (f) => { try { fs.accessSync(f); return !fs.statSync(f).isDirectory(); } catch { return false; } };
const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
// A program of Windows itself, with its whole path. A bare name is also looked for in the current folder.
const tool = (name) => path.win32.join(process.env.SystemRoot || 'C:\\Windows', name === 'explorer.exe' ? '' : 'System32', name);
const quoted = (s) => `'${String(s).replace(/'/g, "'\\''")}'`; // one word for sh, whatever is in it

// An app that was started from an icon gets a short PATH on macOS and on some Linux desktops, so the usual folders are looked in too.
const MORE = { windows: [], mac: ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'], linux: ['/usr/local/bin', '/usr/bin', '/bin', '/snap/bin'] };
function folders(p = OS) {
  const windows = kind(p) === 'windows';
  const dirs = String(process.env.PATH || process.env.Path || '').split(path.delimiter).map((d) => d.replace(/^"|"$/g, '')).filter((d) => path.isAbsolute(d));
  return windows ? dirs : [...new Set([...dirs, ...MORE[kind(p)]])];
}
// The whole path of the first of these programs that is there, or ''.
function which(names, p = OS, look = has) {
  const dirs = folders(p);
  for (const n of [].concat(names)) for (const d of dirs) { const f = (kind(p) === 'windows' ? path : path.posix).join(d, n); if (look(f)) return f; }
  return '';
}

/* ---------- starting something the person sees ---------- */
const quiet = (plan, failed) => {
  const child = spawn(plan.file, plan.args, { detached: true, stdio: 'ignore', ...plan.options });
  child.on('error', failed || (() => {}));
  child.unref();
  return child;
};
function go(plan, failed) {
  if (!plan) { failed?.(new Error('nothing to start')); return null; }
  if (!plan.or) return quiet(plan, failed);
  // A second way, for when the first program is not there or says no.
  let over = false;
  const other = () => { if (!over) { over = true; go(plan.or, failed); } };
  const child = quiet(plan, other);
  child.on('exit', (code) => { if (code) other(); });
  return child;
}

// Shows a file in its folder, or opens a folder. how 'edit': opens it in a plain editor. Nothing is started that the file itself holds.
function show(file, how, p = OS) {
  const dir = isDir(file);
  if (kind(p) === 'windows') {
    if (how === 'edit') return { file: tool('notepad.exe'), args: [file] };
    return { file: tool('explorer.exe'), args: [dir ? `"${file}"` : `/select,"${file}"`], options: { windowsVerbatimArguments: true } };
  }
  if (kind(p) === 'mac') return { file: '/usr/bin/open', args: how === 'edit' ? ['-t', file] : dir ? [file] : ['-R', file] };
  const plain = (f) => ({ file: which('xdg-open', p) || 'xdg-open', args: [f] });
  if (how === 'edit' || dir) return plain(file);
  // Marks the file in the file manager. One that does not know this gets the folder instead. A comma would split the address in two.
  const address = pathToFileURL(file).href.replace(/,/g, '%2C');
  return { file: which('dbus-send', p) || 'dbus-send', args: ['--session', '--print-reply', '--reply-timeout=4000', '--dest=org.freedesktop.FileManager1', '--type=method_call', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1.ShowItems', `array:string:${address}`, 'string:'], or: plain(path.dirname(file)) };
}
const reveal = (file, how) => { if (!process.env.HIVE_DRY) go(show(file, how)); };

// A web page in the person's own browser.
function page(url, p = OS) {
  if (kind(p) === 'windows') return { file: tool('rundll32.exe'), args: ['url.dll,FileProtocolHandler', url] };
  return kind(p) === 'mac' ? { file: '/usr/bin/open', args: [url] } : { file: which('xdg-open', p) || 'xdg-open', args: [url] };
}

/* ---------- the window of Hive ---------- */
const APPS = [['Microsoft Edge', 'Microsoft Edge'], ['Google Chrome', 'Google Chrome'], ['Chromium', 'Chromium'], ['Brave Browser', 'Brave Browser']];
const LINUX = ['microsoft-edge', 'microsoft-edge-stable', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser', 'brave'];
function browser(p = OS, look = fs.existsSync) {
  if (kind(p) === 'windows') {
    const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
    for (const b of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']) for (const base of bases) { const exe = path.join(base, b); if (look(exe)) return exe; }
    return '';
  }
  if (kind(p) === 'mac') {
    for (const [app, exe] of APPS) for (const base of ['/Applications', path.posix.join(os.homedir(), 'Applications')]) { const f = `${base}/${app}.app/Contents/MacOS/${exe}`; if (look(f)) return f; }
    return '';
  }
  return which(LINUX, p, look);
}
// Hive's window: a browser without its bars and with a folder of its own. Without such a browser, the person's usual one. The graphics card stays in use.
function appWindow(url, folder, p = OS, look) {
  const exe = browser(p, look);
  if (!exe) return kind(p) === 'windows' ? { file: tool('explorer.exe'), args: [url] } : page(url, p);
  // Without these, Edge signs the window in by itself and copies your extensions and passwords into Hive's folder.
  const apart = ['--disable-sync', '--disable-extensions', '--disable-features=msImplicitSignin'];
  // Linux: the name that joins the window to its icon (hive.desktop), and no question for the password of the keyring, because Hive's window saves no passwords.
  const own = kind(p) === 'linux' ? ['--class=hive', '--password-store=basic'] : [];
  return { file: exe, args: [`--app=${url}`, `--user-data-dir=${folder}`, ...apart, '--no-first-run', '--no-default-browser-check', '--window-size=1320,860', ...own] };
}

/* ---------- a terminal with a program in it ----------
   exe: the program, args: plain words, dir: the folder it starts in, env: what Windows hands on. On macOS and Linux a new terminal starts with the
   person's own settings and not with ours, so a small script takes the keys out there: drop and keep are patterns for sh. */
const KEYS = 'ANTHROPIC_*|CLAUDE*|XAI_*|GROK_*|OPENAI_*|HIVE_*|PORT|NODE_OPTIONS|NODE_CHANNEL_*|AWS_BEARER_TOKEN*|VERTEX_*|CLOUD_ML_*|MCP_*|MAX_MCP_*|ENABLE_TOOL_SEARCH|*API_KEY|*APIKEY|*ACCESS_KEY|*AUTH_TOKEN|*API_TOKEN|*ACCESS_TOKEN|*SECRET|*SECRET_KEY';
const script = ({ title, dir, exe, args }) => `#!/bin/sh
# Made by Hive for one terminal window. It removes itself.
rm -f -- "$0"
# A key in the environment would be used instead of the plan and would cost money.
for v in $(env | sed -n 's/^\\([A-Za-z_][A-Za-z0-9_]*\\)=.*/\\1/p'); do
  case "$v" in CLAUDE_CONFIG_DIR|GROK_HOME) ;; ${KEYS}) unset "$v" ;; esac
done
PATH="$HOME/.local/bin:$HOME/.grok/bin:$PATH:/opt/homebrew/bin:/usr/local/bin"; export PATH
printf '\\033]0;%s\\007' ${quoted(title)}
cd ${quoted(dir)} || exit 1
${[exe, ...args].map(quoted).join(' ')}
exec "\${SHELL:-/bin/sh}"
`;
// How each terminal takes the program to run.
const TERMINALS = [['x-terminal-emulator', '-e'], ['ptyxis', '--'], ['gnome-terminal', '--'], ['kgx', '--'], ['konsole', '-e'], ['xfce4-terminal', '-x'], ['mate-terminal', '-x'], ['kitty'], ['alacritty', '-e'], ['foot'], ['xterm', '-e']];
function terminal(o, p = OS, look) {
  if (kind(p) === 'windows') {
    // The folder is a game, and anything can lie in it. So exe has its whole path, and the window does not look for programs in that folder.
    if (!path.win32.isAbsolute(o.exe)) throw new Error('a terminal needs the whole path of a program');
    const cmd = tool('cmd.exe'), run = `""${o.exe}" ${o.args.map((a) => (/^[\w.-]+$/.test(a) ? a : `"${a}"`)).join(' ')}"`;
    return { file: cmd, args: ['/d', '/c', `start "${o.title}" /D "${o.dir}" "${cmd}" /k ${run}`], options: { windowsVerbatimArguments: true, windowsHide: true, env: { ...o.env, NoDefaultCurrentDirectoryInExePath: '1' } } };
  }
  const text = script(o);
  if (kind(p) === 'mac') return { file: '/usr/bin/open', args: ['-a', 'Terminal'], text };
  for (const [name, ...args] of TERMINALS) { const f = which(name, p, look); if (f) return { file: f, args, text }; }
  return null;
}
// Opens it. room: a folder of Hive for the small script. False when there is no terminal Hive knows.
function openTerminal(o, room) {
  const plan = terminal(o);
  if (!plan) return false;
  if (plan.text) {
    fs.mkdirSync(room, { recursive: true });
    for (const f of fs.readdirSync(room)) if (/^open-[0-9a-f]+\.command$/.test(f)) try { if (Date.now() - fs.statSync(path.join(room, f)).mtimeMs > 6e5) fs.rmSync(path.join(room, f)); } catch { /* in use */ } // one that never opened
    const f = path.join(room, `open-${require('crypto').randomBytes(6).toString('hex')}.command`);
    fs.writeFileSync(f, plan.text, { mode: 0o700 });
    plan.args.push(f);
  }
  go(plan);
  return true;
}

/* ---------- programs that run ---------- */
// Where Claude Code and Grok put themselves, before the PATH is looked at.
function homes(app, p = OS) {
  const home = os.homedir(), bin = path.join(home, '.local', 'bin');
  if (kind(p) !== 'windows') return app === 'claude' ? [bin] : [path.join(home, '.grok', 'bin'), bin];
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  return app === 'claude' ? [bin, path.join(local, 'Microsoft', 'WinGet', 'Links'), path.join(roaming, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin')] : [path.join(home, '.grok', 'bin'), bin];
}
// The line that installs one, from its own docs.
const LINES = { claude: ['irm https://claude.ai/install.ps1 | iex', 'curl -fsSL https://claude.ai/install.sh | bash'], grok: ['irm https://x.ai/cli/unified/install.ps1 | iex', 'curl -fsSL https://x.ai/cli/unified/install.sh | bash'] };
const installLine = (app, p = OS) => LINES[app][kind(p) === 'windows' ? 0 : 1];
const exe = (name, p = OS) => name + (kind(p) === 'windows' ? '.exe' : '');
// These two go by the real system, because a test that pretends to be another one still has real programs to end.
// A program that can be ended together with what it started: on macOS and Linux it leads a group of its own.
const group = () => (process.platform === 'win32' ? {} : { detached: true });
// Ends this one program and what it started, and nothing else. now: before Hive itself is gone.
function endTree(child, now) {
  if (!child?.pid || child.exitCode !== null || child.signalCode) return;
  if (process.platform !== 'win32') { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } return; }
  const args = ['/PID', String(child.pid), '/T', '/F'];
  if (now) try { execFileSync(tool('taskkill.exe'), args, { windowsHide: true, stdio: 'ignore', timeout: 4000 }); } catch { /* it left by itself */ }
  else execFile(tool('taskkill.exe'), args, { windowsHide: true }, (e) => { if (e) child.kill(); });
}

/* ---------- Roblox Studio ----------
   https://create.roblox.com/docs/studio/mcp: the MCP server is started with mcp.bat on Windows and with StudioMCP inside the app on macOS. There is no Studio for Linux. */
function studioServer(p = OS, look = has) {
  if (kind(p) === 'windows') { const bat = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Roblox', 'mcp.bat'); return { there: () => look(bat), file: process.env.ComSpec || tool('cmd.exe'), args: ['/d', '/s', '/c', `""${bat}""`], options: { windowsVerbatimArguments: true } }; }
  if (kind(p) === 'mac') {
    const places = ['/Applications', path.posix.join(os.homedir(), 'Applications')].map((b) => `${b}/RobloxStudio.app/Contents/MacOS/StudioMCP`), at = () => places.find((f) => look(f));
    return { there: () => !!at(), get file() { return at() || places[0]; }, args: [], options: {} };
  }
  return { there: () => false, never: true, file: '', args: [], options: {} };
}
// Is the window of Studio open? Only asked right after somebody pressed Check, or while an agent works in Studio.
function studioOpen(p = OS, run = execFile) {
  return new Promise((ok) => {
    if (kind(p) === 'windows') return run(tool('tasklist.exe'), ['/FI', 'IMAGENAME eq RobloxStudioBeta.exe', '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 5000 }, (_e, out) => ok(/RobloxStudioBeta\.exe/i.test(out || '')));
    if (kind(p) === 'mac') return run('/usr/bin/pgrep', ['-x', 'RobloxStudio'], { timeout: 5000 }, (e, out) => ok(!e && /\d/.test(out || '')));
    return ok(false);
  });
}

/* ---------- folders ---------- */
// Folders where programs keep their own things. A project in there was never one of the person's games.
function programFolders(user, p = OS) { return kind(p) === 'windows' ? [path.join(user, 'AppData')] : kind(p) === 'mac' ? [path.join(user, 'Library')] : ['.config', '.cache', '.local'].map((d) => path.join(user, d)); }
// Only this account may look inside. On Windows the folder of the account sees to that already.
function closeOff(dir, p = OS) { if (kind(p) !== 'windows') try { fs.chmodSync(dir, 0o700); } catch { /* a disk without rights */ } }

/* fs.watch, the cheapest way each system has. Windows and macOS watch a whole tree with one handle. On Linux Node would put a watcher on every
   single file, so there it is one for each folder. change(name) gets the path inside dir, or null. Gives back { close }. */
function watch(dir, recursive, change, p = OS) {
  if (!recursive || kind(p) !== 'linux') {
    const w = fs.watch(dir, { recursive: !!recursive }, (_e, f) => change(f === null || f === undefined ? null : String(f)));
    w.on('error', () => {});
    return w;
  }
  const on = new Map();
  let closed = false;
  const drop = (d) => { for (const [k, w] of on) if (k === d || k.startsWith(d + path.sep)) { on.delete(k); w.close(); } };
  const add = (d, fresh) => {
    if (closed || on.has(d) || on.size >= 4000) return;
    let w;
    try {
      w = fs.watch(d, (_e, f) => {
        const full = f ? path.join(d, String(f)) : d;
        if (f && !path.basename(full).startsWith('.') && isDir(full)) add(full, true); else if (on.has(full) && full !== d) drop(full);
        change(f ? path.relative(dir, full) : null);
      });
    } catch (e) { if (d === dir) throw e; return; }
    w.on('error', () => drop(d));
    on.set(d, w);
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { /* gone again */ }
    for (const x of list) { if (x.isDirectory() && !x.name.startsWith('.')) add(path.join(d, x.name), fresh); else if (fresh) change(path.relative(dir, path.join(d, x.name))); } // what came before the watcher was there
  };
  add(dir, false);
  return { close: () => { closed = true; for (const w of on.values()) w.close(); on.clear(); }, get size() { return on.size; } };
}

module.exports = { OS, NAME, MANAGER, EDITOR, kind, about, which, folders, go, show, reveal, page, browser, appWindow, terminal, openTerminal, homes, installLine, exe, group, endTree, studioServer, studioOpen, programFolders, closeOff, watch, quoted, tool };
