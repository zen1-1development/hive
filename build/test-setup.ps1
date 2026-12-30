# Tries Hive Setup.exe and install.ps1 in a temp folder: no shortcuts, nothing outside that folder, and no Node on the path for Setup.
# Build first: setup.ps1 -Out "some folder", then test-setup.ps1 -Exe "some folder\Hive Setup.exe". Takes about a minute; -Only options, setup, safety or script runs one part. Never run setup and safety at the same time: Setup only opens once.
# It never starts Setup or install.ps1 unless their folder is spelled out in full and lies inside this run's own temp folder.
param([Parameter(Mandatory)][string]$Exe, [string]$Build, [ValidateSet('all', 'options', 'setup', 'safety', 'script')][string]$Only = 'all', [int]$Port = 48210)
$ErrorActionPreference = 'Stop'
if (-not $Build) { $Build = $PSScriptRoot } # not a default above: Windows PowerShell leaves it empty there with -File
$S = Join-Path $env:TEMP ('hive-try-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$U = "$S\Jane Doe"; $T = "$U\Hive"; $log = "$S\setup.log"; $node = "$env:ProgramFiles\nodejs\node.exe"
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
if (-not $env:TEMP -or $tempRoot.Length -lt 4 -or -not [IO.Path]::GetFullPath($S).StartsWith("$tempRoot\", [StringComparison]::OrdinalIgnoreCase)) { throw 'There is no temp folder to work in, so nothing was started.' }
$S = [IO.Path]::GetFullPath($S)
function Assert-Inside([string]$to) {
  if (-not $to -or $to -match '["*?<>|]' -or $to -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($to) -ne $to -or -not $to.StartsWith("$S\", [StringComparison]::OrdinalIgnoreCase)) { throw "Not started: '$to' is not a whole path inside $S" }
}
New-Item -ItemType Directory $U | Out-Null
$fails = 0; $mine = @()
function Check($name, $ok) { if ($ok) { "ok    $name" } else { "FAIL  $name"; $script:fails++ } }
function Run($file, $arguments, $to, [switch]$WithPath) {
  Assert-Inside $to
  # Hive.exe only knows its own folder. Everything else has to name the folder first.
  $names = if ($file -eq "$to\Hive.exe") { $true } else { $arguments -match ('(^| )--?target "' + [regex]::Escape($to) + '"( |$)') }
  if (-not $names) { throw "Not started: no target in $file $arguments" }
  $i = New-Object Diagnostics.ProcessStartInfo $file, $arguments
  $i.UseShellExecute = $false; $i.WorkingDirectory = $env:WINDIR; $i.CreateNoWindow = $true
  $e = $i.EnvironmentVariables
  if (-not $WithPath) {
    $e.Clear()
    foreach ($k in 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'TEMP', 'TMP', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'PATHEXT') { $e[$k] = [Environment]::GetEnvironmentVariable($k) }
    $e['PATH'] = "$env:WINDIR\System32;$env:WINDIR"; $e['ProgramFiles'] = "$S\nothing"
  }
  $e['USERPROFILE'] = $U; $e['APPDATA'] = "$U\AppData\Roaming"; $e['LOCALAPPDATA'] = "$U\AppData\Local"
  $e['HIVE_USER'] = $U; $e['HIVE_STAY'] = '1'; $e['HIVE_DRY'] = '1'; $e['HIVE_PORT'] = "$Port"
  $p = [Diagnostics.Process]::Start($i); [void]$p.WaitForExit(90000); $p
}
function Setup($to, $more = '') { Run $Exe "--target `"$to`" --quiet --no-shortcuts --no-open --log `"$log`" $more" $to }
function Script($to, $more = '') { Run powershell.exe "-NoProfile -ExecutionPolicy Bypass -File `"$Build\install.ps1`" -Target `"$to`" -NoShortcut $more" $to -WithPath }
function Ping($home2 = $T) { try { $r = Get-Content "$home2\data\running.json" -Raw | ConvertFrom-Json; $a = Invoke-RestMethod "http://127.0.0.1:$($r.port)/api/ping" -TimeoutSec 3; if ($a.app -eq 'hive' -and (-not $a.pid -or $a.pid -eq $r.pid)) { $r } } catch { $null } }
# A new engine needs a moment, and longer on a busy PC. Its number has to be the one in running.json, or the old file is still there.
function Soon($home2 = $T) { foreach ($i in 1..40) { $r = Ping $home2; if ($r) { return $r }; Start-Sleep -Milliseconds 400 } }
function Alive($id) { [bool](Get-Process -Id $id -ErrorAction SilentlyContinue) }
function Hash($dir) { @(Get-ChildItem $dir -Recurse -File -Force | Sort-Object FullName | ForEach-Object { $_.FullName + (Get-FileHash -LiteralPath $_.FullName).Hash }) -join "`n" }
function Put($file, $text) { New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null; [IO.File]::WriteAllText($file, $text) }
function Begin($js, $arguments) { $p = Start-Process $node "`"$js`" $arguments" -PassThru -WindowStyle Hidden; $script:mine += $p; $p }
# A small Hive 1: the three files that make it Hive, and an engine that answers a ping without saying its number.
function New-Old($dir) {
  Put "$dir\app\package.json" '{ "name": "hive", "version": "1.0.0" }'; Put "$dir\app\launch.js" '//'; Put "$dir\memory\VFX\mine.md" 'mine'
  Put "$dir\app\server.js" "const s = require('http').createServer((q, r) => r.end('{`"app`":`"hive`",`"version`":`"1.0.0`"}')).listen(0, '127.0.0.1', () => { require('fs').mkdirSync(__dirname + '/../data', { recursive: true }); require('fs').writeFileSync(__dirname + '/../data/running.json', JSON.stringify({ port: s.address().port, pid: process.pid })); });"
}

function Test-Setup {
  $p = Setup $T
  Check 'first install works' ($p.ExitCode -eq 0 -and (Test-Path "$T\Hive.exe") -and (Test-Path "$T\runtime\node.exe") -and (Test-Path "$T\runtime\LICENSE.txt"))
  Check 'copy of the setup to share' ((Get-FileHash "$T\share\Hive Setup.exe").Hash -eq (Get-FileHash $Exe).Hash)
  Check 'no leftovers, no test or build folder' (-not (Test-Path "$T\setup-*") -and -not (Test-Path "$T\app\test") -and -not (Test-Path "$T\app\build"))
  $p = Run "$T\Hive.exe" '--no-window' $T; $r = Ping
  Check 'Hive starts without Node on the PC' ($p.ExitCode -eq 0 -and $r)
  Check 'it runs on the Node it brought' ((Get-Process -Id $r.pid).Path -eq "$T\runtime\node.exe")
  $st = Invoke-RestMethod "http://127.0.0.1:$($r.port)/api/state"
  Check 'starter notes and setup button' ($st.notes.Count -gt 20 -and $st.share.setup)
  Add-Content (Get-ChildItem "$T\memory\My style\*.md" | Select-Object -First 1).FullName 'mine'; Put "$T\data\chats.txt" 'keep me'
Put "$T\library\Docs\a.md" 'mine'; Put "$T\library\Docs\.files\a.pdf" 'mine'; Put "$T\thumbnails\one.png" 'mine'; Put "$T\backups\mine.zip" 'mine'
function Mine { @("$T\library\Docs\a.md", "$T\library\Docs\.files\a.pdf", "$T\thumbnails\one.png", "$T\backups\mine.zip" | Where-Object { Test-Path $_ }).Count }
  $before = Hash "$T\memory"

  Put "$T\app\old-file.js" 'old'
  $p = Setup $T; $n = Soon
  Check 'update while running: old engine gone, new one up' ($p.ExitCode -eq 0 -and $n -and $n.pid -ne $r.pid -and -not (Alive $r.pid))
  Check 'old files are gone' (-not (Test-Path "$T\app\old-file.js"))
  Check 'memory and data untouched' ((Mine) -eq 4 -and (Hash "$T\memory") -eq $before -and (Get-Content "$T\data\chats.txt") -eq 'keep me')

  Stop-Process -Id $n.pid -Force; Start-Sleep 1
  New-Item -ItemType Directory "$T\setup-old" | Out-Null; Move-Item "$T\app" "$T\setup-old\app"
  $p = Setup $T
  Check 'repairs an update that was cut off' ($p.ExitCode -eq 0 -and (Test-Path "$T\app\server.js") -and -not (Test-Path "$T\setup-old"))
  $hold = [IO.File]::Open("$T\app\server.js", 'Open', 'Read', 'None'); $p = Setup $T; $hold.Dispose()
  Check 'a locked file: fails, and the old Hive still works' ($p.ExitCode -eq 1 -and (Test-Path "$T\app\server.js") -and (Test-Path "$T\runtime\node.exe") -and (Test-Path "$T\Hive.exe") -and -not (Test-Path "$T\setup-new"))

  [void](Run "$T\Hive.exe" '--no-window' $T); $r = Ping
  foreach ($f in 'connections.json', 'connections-unreadable-1735500000000.json', 'door.txt') { Put "$T\data\$f" '[]' }
  Put "$T\share\My team.hive" 'mine'; Put "$T\runtime\notes.txt" 'mine'
  # Hive's window is open, and so is another browser with a folder that starts the same.
  $edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
  $own, $other = "$T\data\window", "$T\data\window2" | ForEach-Object { Start-Process $edge "--headless=new --no-first-run --disable-extensions `"--user-data-dir=$_`" about:blank" -PassThru }
  Put "$T\data\plan-runs\x\mcp.json" '{}'
  Start-Sleep 3; $both = (Alive $own.Id) -and (Alive $other.Id)
  [void](Run "$T\share\Hive Setup.exe" "--uninstall --target `"$T`" --quiet --no-shortcuts --log `"$log`"" $T)
  for ($i = 0; $i -lt 40 -and (Test-Path "$T\app"); $i++) { Start-Sleep -Milliseconds 500 }; Start-Sleep 1
  Check 'uninstall closes only the window of this Hive' ($both -and -not (Alive $own.Id) -and (Alive $other.Id))
  Check 'uninstall takes the folder of the window and of open runs' (-not (Test-Path "$T\data\window") -and -not (Test-Path "$T\data\plan-runs"))
  if (Alive $other.Id) { taskkill /PID $other.Id /T /F | Out-Null }
  foreach ($i in 1..10) { try { Remove-Item "$T\data\window2" -Recurse -Force -ErrorAction Stop; break } catch { Start-Sleep -Milliseconds 500 } }
  Check 'uninstall from its own copy keeps memory' ((Mine) -eq 4 -and -not (Test-Path "$T\app") -and -not (Test-Path "$T\runtime\node.exe") -and -not (Test-Path "$T\Hive.exe") -and (Hash "$T\memory") -eq $before -and (Test-Path "$T\data\chats.txt") -and -not (Alive $r.pid))
  Check 'uninstall takes every list of keys' (-not (Test-Path "$T\data\connections*") -and -not (Test-Path "$T\data\door.txt"))
  Check 'uninstall leaves files that are not from Hive' ((Test-Path "$T\share\My team.hive") -and (Test-Path "$T\runtime\notes.txt") -and -not (Test-Path "$T\share\Hive Setup.exe"))
  Remove-Item "$T\runtime", "$T\share" -Recurse -Force -ErrorAction SilentlyContinue
  $p = Setup $T
  Check 'installs again over kept memory' ($p.ExitCode -eq 0 -and (Hash "$T\memory") -eq $before)
  Put "$T\games\Tower Run\.claude\agents\mine.md" 'mine'; New-Item -ItemType Directory "$T\games\Empty" -Force | Out-Null
  [void](Setup $T '--uninstall --delete-memory')
  Check 'uninstall with memory leaves only the backups and the agents of games' (((Get-ChildItem $T -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($T.Length) } | Sort-Object) -join '|') -eq '\backups\mine.zip|\games\Tower Run\.claude\agents\mine.md' -and -not (Test-Path "$T\games\Empty"))
}

# What Setup and install.ps1 make of their options is asked without starting them: a wrong answer would write to the real folder.
function Test-Options {
  foreach ($x in '', 'Hive', '.\Hive', "$env:USERPROFILE\Hive", "$S\..\Hive", "$S\a`" --quiet", $S) { $no = $false; try { Assert-Inside $x } catch { $no = $true }; Check "this test refuses the folder '$x'" $no }
  $no = $false; try { [void](Run $Exe '--quiet --target' $T) } catch { $no = $true }; Check 'this test refuses to start Setup without a folder' $no

  $was = $env:HIVE_DRY
  $read = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($Exe)).GetType('Setup').GetMethod('Options', [Reflection.BindingFlags]'NonPublic, Static')
  function Answer([string[]]$a) { $read.Invoke($null, (, $a)) }
  if (-not $read) { Check 'Setup checks its options first' $false } else {
    $env:HIVE_DRY = ''
    foreach ($line in @(, @('--target')), @(, @('--target', '')), @(, @('--target', '--quiet')), @(, @('--quiet', '--target')), @(, @('--uninstall', '--target')), @(, @('--target', 'Hive')), @(, @('--target', 'C:Hive')), @(, @('--target', 'C:\a" --quiet')), @(, @('--target', 'C:\a', '--target', 'C:\b')),
      @(, @('--bogus')), @(, @('C:\a')), @(, @('--target', 'C:\Jane', 'Doe\Hive')), @(, @('--quiet')), @(, @('--no-open')), @(, @('--no-shortcuts')), @(, @('--log', 'C:\a.txt')), @(, @('--uninstall', '--quiet')), @(, @('--log')), @(, @('--delete-memory'))) {
      $a = $line[0]; Check "Setup refuses: $($a -join ' ')" ([bool](Answer $a))
    }
    foreach ($line in @(, @('--target', 'C:\Jane Doe\Hive', '--quiet', '--no-open')), @(, @('--uninstall')), @(, @('--uninstall', '--delete-memory', '--target', '\\nas\x\Hive'))) { $a = $line[0]; Check "Setup takes: $($a -join ' ')" (-not (Answer $a)) }
    Check 'Setup opened by hand may use the usual folder' (-not (Answer ([string[]]@())))
    $env:HIVE_DRY = '1'; Check 'but not with HIVE_DRY' ([bool](Answer ([string[]]@()))); Check 'and not when removing' ([bool](Answer @('--uninstall')))
    $env:HIVE_DRY = $was
  }
  $ast = [Management.Automation.Language.Parser]::ParseFile("$Build\install.ps1", [ref]$null, [ref]$null)
  $fn = $ast.Find({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-HiveTarget' }, $true)
  if (-not $fn) { Check 'install.ps1 checks its options first' $false } else {
    . ([scriptblock]::Create($fn.Extent.Text))
    foreach ($case in @(@{}, '1'), @(@{ NoShortcut = $true }, ''), @(@{ Target = 'Hive' }, ''), @(@{ Target = 'C:Hive' }, ''), @(@{ Target = '-NoShortcut' }, ''), @(@{ Target = 'C:\a" -NoShortcut' }, ''), @(@{ Target = 'C:\' }, '')) {
      $no = $false; try { [void](Get-HiveTarget $case[0] $case[1]) } catch { $no = $true }; Check "install.ps1 refuses: $(($case[0].GetEnumerator() | ForEach-Object { "-$($_.Key) $($_.Value)" }) -join ' ') $(if ($case[1]) { 'with HIVE_DRY' })" $no
    }
    Check 'install.ps1 without options uses the usual folder' ((Get-HiveTarget @{} '') -eq "$env:USERPROFILE\Hive")
  }
  # Started for real, always with a folder in this run's temp folder in front.
  foreach ($more in '--bogus', 'left over', '--target', '--log', '--delete-memory') { $x = "$S\wrong"; $p = Setup $x $more; Check "Setup stops at: $more" ($p.ExitCode -eq 3 -and -not (Test-Path $x)) }
  foreach ($more in '-Bogus', 'left over', '-Target') { $x = "$S\wrong 2"; $p = Script $x $more; Check "install.ps1 stops at: $more" ($p.ExitCode -ne 0 -and -not (Test-Path $x)) }
}

function Test-Damaged($dir) {
  Put "$dir\memory\_topics.json" '{}'
  Remove-Item "$dir\app\launch.js", "$dir\app\package.json" -Force
}
function Test-Safety {
  # A Hive that lost files, and a removal that is stopped by a program
  $w = "$S\broken"; [void](Setup $w); Test-Damaged $w
  $p = Setup $w; Check 'repairs a damaged Hive' ($p.ExitCode -eq 0 -and (Test-Path "$w\app\launch.js") -and (Test-Path "$w\app\package.json"))
  foreach ($f in 'lib\store.js', 'server.js') {
    $hold = [IO.File]::Open("$w\app\$f", 'Open', 'Read', 'None'); $p = Setup $w '--uninstall'; $hold.Dispose()
    Check "a removal stopped by $f can be done again" ($p.ExitCode -eq 1 -and (Test-Path "$w\app\launch.js") -and (Test-Path "$w\app\server.js") -and (Test-Path "$w\app\package.json") -and (Test-Path "$w\share\Hive Setup.exe"))
  }
  $p = Setup $w '--uninstall'; Check 'and then it works' ($p.ExitCode -eq 0 -and -not (Test-Path "$w\app") -and -not (Test-Path "$w\share") -and (Test-Path "$w\memory\_topics.json"))
  [void](Setup $w); Test-Damaged $w
  $p = Setup $w '--uninstall'; Check 'removes a damaged Hive and keeps its memory' ($p.ExitCode -eq 0 -and -not (Test-Path "$w\app") -and -not (Test-Path "$w\Hive.exe") -and (Test-Path "$w\memory\_topics.json"))

  # Folders of someone else that look a little like Hive
  $a = "$S\others\a"; Put "$a\app\package.json" '{ "name": "hive" }'; Put "$a\app\main.py" 'x'; Put "$a\share\photo.txt" 'x'; Put "$a\runtime\x.txt" 'x'
  $b = "$S\others\b"; Put "$b\memory\_topics.json" '{}'; Put "$b\app\server.js" 'x'; Put "$b\app\launch.js" 'x'; Put "$b\share\photo.txt" 'x'
  $c = "$S\others\c"; Put "$c\Hive.exe" 'x'
  $d = "$S\others\d"; Put "$d\setup-old\photo.txt" 'x'
  $before = Hash "$S\others"
  foreach ($x in $a, $b, $c, $d) {
    $p = Setup $x; $q = Setup $x '--uninstall --delete-memory'
    Check "leaves someone else's folder alone: $(Split-Path $x -Leaf)" ($p.ExitCode -eq 1 -and $q.ExitCode -eq 1)
  }
  Check 'and every file in it' ((Hash "$S\others") -eq $before)

  $old = "$S\Hive 1"; New-Old $old; $engine = Begin "$old\app\server.js" ''; Start-Sleep 1
  $p = Setup $old; $n = Soon $old
  Check 'updates Hive 1 while it runs' ($p.ExitCode -eq 0 -and $engine.HasExited -and $n -and (Test-Path "$old\app\lib") -and (Get-Content "$old\memory\VFX\mine.md") -eq 'mine')
  if ($n) { Stop-Process -Id $n.pid -Force; Start-Sleep 1 }
  Test-Stranger $old ${function:Setup}
}
# running.json from days ago: its number now belongs to another program, while a Hive answers on that port.
function Test-Stranger($dir, $install) {
  Put "$S\stranger.js" 'setInterval(() => {}, 1000)'
  Put "$S\ping.js" "const [, , file, stranger, says] = process.argv; const s = require('http').createServer((q, r) => r.end(JSON.stringify({ app: 'hive', version: '1.0.0', ...(says && { pid: process.pid }) }))).listen(0, '127.0.0.1', () => require('fs').writeFileSync(file, JSON.stringify({ port: s.address().port, pid: Number(stranger) })));"
  foreach ($says in 'yes', '') {
    $stranger = Begin "$S\stranger.js" ''
    New-Item -ItemType Directory -Force "$dir\data" | Out-Null
    $ping = Begin "$S\ping.js" "`"$dir\data\running.json`" $($stranger.Id) $says"; Start-Sleep 1
    $p = & $install $dir
    Check "an old number stops nobody else ($(if ($says) { 'new' } else { 'Hive 1' }))" ($p.ExitCode -eq 0 -and -not $stranger.HasExited -and -not $ping.HasExited)
    foreach ($x in $stranger, $ping) { if (-not $x.HasExited) { $x.Kill(); $x.WaitForExit() } }
  }
}

function Test-Script {
  $w = "$S\broken 2"; [void](Script $w); Test-Damaged $w
  $p = Script $w; Check 'install.ps1 repairs a damaged Hive' ($p.ExitCode -eq 0 -and (Test-Path "$w\app\launch.js") -and (Test-Path "$w\app\package.json"))
  $a = "$S\others 2\a"; Put "$a\app\server.js" 'x'; Put "$a\app\package.json" '{ "name": "shop" }'
  $b = "$S\others 2\b"; Put "$b\memory\_topics.json" '{}'; Put "$b\app\main.py" 'x'
  $before = Hash "$S\others 2"
  foreach ($x in $a, $b) { $p = Script $x; Check "install.ps1 leaves someone else's folder alone: $(Split-Path $x -Leaf)" ($p.ExitCode -ne 0) }
  Check 'and every file in it' ((Hash "$S\others 2") -eq $before)
  $old = "$S\Hive 1 too"; New-Old $old; $engine = Begin "$old\app\server.js" ''; Start-Sleep 1
  $p = Script $old; $n = Soon $old
  Check 'install.ps1 updates Hive 1 while it runs' ($p.ExitCode -eq 0 -and $engine.HasExited -and $n -and (Test-Path "$old\app\lib") -and (Get-Content "$old\memory\VFX\mine.md") -eq 'mine')
  $p = Script $old; $m = Soon $old
  Check 'and this Hive as well' ($p.ExitCode -eq 0 -and $n -and $m -and $m.pid -ne $n.pid -and -not (Alive $n.pid))
  if ($m) { Stop-Process -Id $m.pid -Force; Start-Sleep 1 }
  Test-Stranger $old ${function:Script}
}

try {
  if ($Only -in 'all', 'options') { Test-Options }
  if ($Only -in 'all', 'setup') { Test-Setup }
  if ($Only -in 'all', 'safety') { Test-Safety }
  if ($Only -in 'all', 'script') { Test-Script }
} catch { "FAIL  stopped: $_ $($_.ScriptStackTrace)"; $fails++ }
finally {
  foreach ($p in $mine) { if (-not $p.HasExited) { $p.Kill() } }
  # Engines started by this test run from its own folder, or on a server.js in it. One may still be starting.
  foreach ($i in 1..3) { Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { "$($_.CommandLine)".IndexOf("$S\", [StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep 1 }
  if ($fails -and (Test-Path $log)) { '--- log'; Get-Content $log }
  Remove-Item $S -Recurse -Force -ErrorAction SilentlyContinue
}
"$fails failed"
if ($fails) { exit 1 }
