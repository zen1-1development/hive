# Lets a real Hive update itself, in a temp folder and from a pretend GitHub on this PC. No shortcuts, nothing outside that folder.
#   test-update.ps1 -Exe "this version's Hive Setup.exe" -Next "a newer Hive Setup.exe"
# -Hold stops before the update and keeps Hive open until the file named in the output is deleted, to try it in a window.
# Not at the same time as test-setup.ps1: Setup only opens once.
param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string]$Next, [int]$Port = 48290, [switch]$Hold)
$ErrorActionPreference = 'Stop'
$S = [IO.Path]::GetFullPath((Join-Path $env:TEMP ('hive-try-' + [guid]::NewGuid().ToString('N').Substring(0, 8))))
if (-not $env:TEMP -or $S -notmatch '^[A-Za-z]:\\.+\\hive-try-[0-9a-f]{8}$') { throw 'There is no temp folder to work in, so nothing was started.' }
$U = "$S\Jane Doe"; $T = "$U\Hive"; $fails = 0; $web = $null
New-Item -ItemType Directory $U | Out-Null
$from = (Get-Item $Exe).VersionInfo.FileVersion -replace '\.0$'; $to = (Get-Item $Next).VersionInfo.FileVersion -replace '\.0$'
if ([version]$to -le [version]$from) { throw "$to is not newer than $from" }
function Check($name, $ok) { if ($ok) { "ok    $name" } else { "FAIL  $name"; $script:fails++ } }
function Run($file, $arguments) {
  $i = New-Object Diagnostics.ProcessStartInfo $file, $arguments
  $i.UseShellExecute = $false; $i.WorkingDirectory = $env:WINDIR; $i.CreateNoWindow = $true
  $e = $i.EnvironmentVariables; $e.Clear()
  foreach ($k in 'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'TEMP', 'TMP', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'PATHEXT') { $e[$k] = [Environment]::GetEnvironmentVariable($k) }
  $e['PATH'] = "$env:WINDIR\System32;$env:WINDIR"; $e['ProgramFiles'] = "$S\nothing"
  $e['USERPROFILE'] = $U; $e['APPDATA'] = "$U\AppData\Roaming"; $e['LOCALAPPDATA'] = "$U\AppData\Local"
  $e['HIVE_USER'] = $U; $e['HIVE_STAY'] = '1'; $e['HIVE_DRY'] = '1'; $e['HIVE_PORT'] = "$Port"; $e['HIVE_UPDATE_FROM'] = "http://127.0.0.1:$($Port + 1)/latest"
  $p = [Diagnostics.Process]::Start($i); [void]$p.WaitForExit(90000); $p
}
function Ask($path, $post) {
  try { if ($post) { Invoke-RestMethod "http://127.0.0.1:$Port/api/$path" -Method Post -Body '{}' -ContentType 'application/json' -Headers @{ 'x-hive' = '1' } -TimeoutSec 20 } else { Invoke-RestMethod "http://127.0.0.1:$Port/api/$path" -TimeoutSec 5 } } catch { $null }
}
function Until($what, $seconds = 60) { for ($i = 0; $i -lt $seconds * 4; $i++) { $v = & $what; if ($v) { return $v }; Start-Sleep -Milliseconds 250 } }
function Hash($dir) { @(Get-ChildItem $dir -Recurse -File -Force | Sort-Object FullName | ForEach-Object { $_.FullName + (Get-FileHash -LiteralPath $_.FullName).Hash }) -join "`n" }

try {
  [IO.File]::WriteAllText("$S\web.js", @'
const [, , file, port, version] = process.argv, fs = require('fs'), b = fs.readFileSync(file), base = `http://127.0.0.1:${port}/`;
const digest = 'sha256:' + require('crypto').createHash('sha256').update(b).digest('hex');
require('http').createServer((q, r) => {
  if (q.url === '/latest') return r.end(JSON.stringify({ tag_name: 'v' + version, body: 'New in this version:\n\n- A **first** thing that is new\n- And a second one', assets: [{ name: 'Hive-Setup.exe', size: b.length, digest, state: 'uploaded', browser_download_url: base + 'Hive-Setup.exe' }] }));
  let at = 0; const next = () => { if (at >= b.length) return r.end(); r.write(b.subarray(at, at += 1 << 20)); setTimeout(next, 60); }; next(); // about as fast as a normal connection
}).listen(Number(port), '127.0.0.1');
'@)
  $web = Start-Process "$env:ProgramFiles\nodejs\node.exe" "`"$S\web.js`" `"$Next`" $($Port + 1) $to" -PassThru -WindowStyle Hidden
  $p = Run $Exe "--target `"$T`" --quiet --no-shortcuts --no-open"
  Check "Hive $from is installed" ($p.ExitCode -eq 0)
  [void](Run "$T\Hive.exe" '--no-window')
  $a = Ask 'ping'; Check 'and runs' ($a.version -eq $from)
  $u = Until { $x = Ask 'update'; if ($x.found) { $x } }
  Check "it finds $to by itself, and installs nothing" ($u.found.version -eq $to -and -not $u.step -and (Ask 'ping').pid -eq $a.pid)
  New-Item -ItemType Directory "$T\library\Docs" -Force | Out-Null; [IO.File]::WriteAllText("$T\library\Docs\a.md", 'mine'); [IO.File]::WriteAllText("$T\data\mine.txt", 'mine')
  $memory = Hash "$T\memory"

  if ($Hold) {
    $flag = "$S\delete me to go on"; [IO.File]::WriteAllText($flag, ''); "HOLD http://127.0.0.1:$Port/ until this file is gone: $flag"
    while (Test-Path $flag) { Start-Sleep -Milliseconds 500 }
  } else {
    # A file of Hive that another program holds: the update fails, and the old Hive has to come back and say so.
    $lock = [IO.File]::Open("$T\app\server.js", 'Open', 'Read', 'Read')
    [void](Ask 'update/start' $true)
    $x = Until { $y = Ask 'update'; $q = Ask 'ping'; if ($q -and $q.pid -ne $a.pid -and $y -and $y.error -and -not $y.step) { $y } } 90
    $lock.Dispose()
    $b = Ask 'ping'
    Check 'an update that fails: the old Hive is back and says so' ($x -and $b.version -eq $from -and $b.pid -ne $a.pid -and $x.found.version -eq $to -and $x.error)
    "      it says: $($x.error)"
    [void](Ask 'update/start' $true)
    $c = Until { $q = Ask 'ping'; if ($q.version -eq $to) { $q } } 90
    Check "then it updates itself to $to" ($c -and $c.pid -ne $b.pid -and -not (Get-Process -Id $b.pid -ErrorAction SilentlyContinue))
    $y = Ask 'update'; Check 'the new one knows' ($y.done -eq $to -and -not $y.error -and -not $y.found)
    Check 'memory, library and data are untouched' ((Hash "$T\memory") -eq $memory -and (Get-Content "$T\library\Docs\a.md") -eq 'mine' -and (Get-Content "$T\data\mine.txt") -eq 'mine')
    Check 'the setup to share is the new one' ((Get-FileHash "$T\share\Hive Setup.exe").Hash -eq (Get-FileHash $Next).Hash)
    Check 'the download is cleaned up' ([bool](Until { -not (Test-Path "$T\data\update") } 40))
    Check 'no leftovers' (-not (Test-Path "$T\setup-*"))
  }
} catch { "FAIL  stopped: $_ $($_.ScriptStackTrace)"; $fails++ }
finally {
  if ($web -and -not $web.HasExited) { $web.Kill() }
  foreach ($i in 1..3) { Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { "$($_.CommandLine)".IndexOf("$S\", [StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep 1 }
  if ($fails -and (Test-Path "$T\data\update.log")) { '--- log'; Get-Content "$T\data\update.log" }
  Remove-Item $S -Recurse -Force -ErrorAction SilentlyContinue
}
"$fails failed"
if ($fails) { exit 1 }
