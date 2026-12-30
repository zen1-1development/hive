# Installs or updates Hive from this source folder. Replaces only <Target>\app and Hive.exe.
# Your memory (<Target>\memory) and settings (<Target>\data) are never touched.
# -Target is the whole path of the folder. Without it Hive goes to its usual place, but never with -NoShortcut or HIVE_DRY:
# those are for tests, and a slip in a test must not end up in the Hive you use.
[CmdletBinding(PositionalBinding = $false)]
param([ValidateNotNullOrEmpty()][string]$Target, [switch]$NoShortcut)
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'app'
function Get-HiveTarget($given, $dry) {
  if (-not $given.ContainsKey('Target')) {
    if ($dry -or $given.ContainsKey('NoShortcut')) { throw 'Say which folder with -Target. Tests never use the usual one. Nothing was changed.' }
    return "$env:USERPROFILE\Hive"
  }
  $to = [string]$given['Target']
  if ($to -notmatch '^([A-Za-z]:[\\/]|\\\\[^\\/]+\\[^\\/]+)[^:*?"<>|]*$') { throw "-Target needs a whole path, such as C:\Games\Hive. Nothing was changed. This is not one: $to" }
  $to = [IO.Path]::GetFullPath($to).TrimEnd('\')
  if ($to.Length -lt 4) { throw 'Pick a folder for Hive, not a whole drive.' }
  $to
}
$Target = Get-HiveTarget $PSBoundParameters $env:HIVE_DRY
if (-not (Test-Path "$source\server.js")) { throw "Hive's source is missing: $source" }
if ("$source\".StartsWith("$Target\", 'OrdinalIgnoreCase') -or "$Target\".StartsWith("$source\", 'OrdinalIgnoreCase')) { throw 'Install Hive outside its source folder.' }
# Other apps have a folder called app too, so all three have to be right. Hive 1 has them as well.
function Test-HiveApp([string]$dir) {
  (Test-Path "$dir\launch.js" -PathType Leaf) -and (Test-Path "$dir\server.js" -PathType Leaf) -and (Test-Path "$dir\package.json" -PathType Leaf) -and [IO.File]::ReadAllText("$dir\package.json") -match '"name"\s*:\s*"hive"'
}
# A Hive that lost some files: its memory is there, and a piece of its app with something in it that only Hive has.
function Test-HiveDamaged([string]$dir) {
  if (-not (Test-Path "$dir\memory\_topics.json" -PathType Leaf)) { return $false }
  $pieces = @{ 'launch.js' = 'Started by Hive.exe'; 'server.js' = 'Hive is running at'; 'package.json' = '"name": "hive"'; 'lib\agents.js' = '<!-- hive:memory:start -->'; 'lib\store.js' = 'HIVE_HOME'; 'lib\memory.js' = '<!-- hive:skill -->' }
  foreach ($p in $pieces.Keys) { if ((Test-Path "$dir\app\$p" -PathType Leaf) -and [IO.File]::ReadAllText("$dir\app\$p").Contains($pieces[$p])) { return $true } }
  $false
}
$isHive = (Test-HiveDamaged $Target) -or (Test-HiveApp "$Target\app") -or (Test-HiveApp "$Target\app-old") -or (Test-HiveApp "$Target\setup-old\app")
# The memory of a Hive that was removed is fine too, as long as nothing stands where Hive goes.
$isFree = (Test-Path "$Target\memory\_topics.json") -and -not ('app', 'app-old', 'app-new', 'runtime', 'Hive.exe' | Where-Object { Test-Path "$Target\$_" })
if ((Test-Path $Target) -and (Get-ChildItem $Target -Force | Select-Object -First 1) -and -not ($isHive -or $isFree)) {
  throw "$Target already holds something that isn't Hive. Pick another folder with -Target."
}
New-Item -ItemType Directory -Force $Target | Out-Null

# Copy next to the old version first, so a failed copy never leaves Hive half installed.
$new = "$Target\app-new"
if (Test-Path $new) { Remove-Item $new -Recurse -Force }
New-Item -ItemType Directory $new | Out-Null
Get-ChildItem $source -Force | Where-Object { $_.Name -ne 'test' } | Copy-Item -Destination $new -Recurse -Force

# If this Hive is open, stop its engine for the swap. running.json can be old, and any program can answer on its port, so the engine has to show
# that it can read the key of this folder (app\lib\door.js). One that doesn't know that answer, up to 2.1, has to be Node, started with this folder's app.
function Test-HiveEngine([string]$dir, $r) {
  $number = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($number)
  $ask = [BitConverter]::ToString($number).Replace('-', '').ToLowerInvariant()
  $says = Invoke-RestMethod "http://127.0.0.1:$([int]$r.port)/api/ping?ask=$ask" -TimeoutSec 3
  if ($says.app -ne 'hive') { return $false }
  if ($says.proof -and (Test-Path "$dir\data\door.txt")) {
    $h = New-Object Security.Cryptography.HMACSHA256 (, [Text.Encoding]::UTF8.GetBytes([IO.File]::ReadAllText("$dir\data\door.txt").Trim()))
    $want = [BitConverter]::ToString($h.ComputeHash([Text.Encoding]::UTF8.GetBytes("engine:${ask}:$([int]$r.port):$([int]$r.pid):$($says.version)"))).Replace('-', '').ToLowerInvariant()
    if ($want -ceq $says.proof) { return $true } # the number was made for this one question, so comparing in the usual way tells nothing
  }
  $line = (Get-CimInstance Win32_Process -Filter "Name = 'node.exe' AND ProcessId = $([int]$r.pid)").CommandLine
  [bool]($line -and $line.IndexOf("$dir\app\server.js", [StringComparison]::OrdinalIgnoreCase) -ge 0)
}
$wasRunning = $false
try {
  $r = Get-Content "$Target\data\running.json" -Raw -ErrorAction Stop | ConvertFrom-Json
  if ($r) {
    if (Test-HiveEngine $Target $r) { $engine = Get-Process -Id $r.pid -ErrorAction Stop; $wasRunning = $true; Stop-Process -Id $r.pid -Force; [void]$engine.WaitForExit(5000) }
  }
} catch { }

$oldApp = "$Target\app-old"
if (Test-Path $oldApp) { Remove-Item $oldApp -Recurse -Force }
if (Test-Path "$Target\app") { Rename-Item "$Target\app" 'app-old' }
try { Rename-Item $new 'app' } catch { if (Test-Path $oldApp) { Rename-Item $oldApp 'app' }; throw }
if (Test-Path $oldApp) { Remove-Item $oldApp -Recurse -Force -ErrorAction SilentlyContinue }

$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw 'The Windows C# compiler was not found, so Hive.exe could not be made.' }
$version = (Get-Content "$source\package.json" -Raw | ConvertFrom-Json).version
$stamp = Join-Path $env:TEMP "hive-version-$PID.cs"
"[assembly: System.Reflection.AssemblyTitle(`"Hive`")][assembly: System.Reflection.AssemblyProduct(`"Hive`")][assembly: System.Reflection.AssemblyVersion(`"$version.0`")]" | Set-Content $stamp -Encoding utf8
& $csc /nologo /target:winexe /optimize+ /platform:x64 /reference:System.Windows.Forms.dll "/win32icon:$Target\app\public\img\hive.ico" "/out:$Target\Hive.exe" "$PSScriptRoot\Hive.cs" $stamp
$failed = $LASTEXITCODE
Remove-Item $stamp -Force
if ($failed) { throw 'Hive.exe could not be made.' }

# Hive.exe uses the Node in <Target>\runtime when it is there, and the installed Node otherwise.
if (-not (Test-Path "$Target\runtime\node.exe") -and -not (Get-Command node.exe -ErrorAction SilentlyContinue) -and -not (Test-Path "$env:ProgramFiles\nodejs\node.exe")) {
  Write-Warning 'Node.js was not found on this PC. Use Hive Setup.exe instead: it brings its own.'
}

# The setup file for other people, when it has been built with setup.ps1. The Share page shows it.
$setup = Join-Path $root 'dist\Hive Setup.exe'
if (Test-Path $setup) {
  New-Item -ItemType Directory -Force "$Target\share" | Out-Null
  Copy-Item $setup "$Target\share\Hive Setup.exe" -Force
  "Setup file to share: $Target\share\Hive Setup.exe"
}

if (-not $NoShortcut) {
  $shell = New-Object -ComObject WScript.Shell
  foreach ($folder in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
    $link = $shell.CreateShortcut("$folder\Hive.lnk")
    $link.TargetPath = "$Target\Hive.exe"
    $link.WorkingDirectory = $Target
    $link.IconLocation = "$Target\Hive.exe,0"
    $link.Description = 'AI agent teams for Roblox'
    $link.Save()
    "Shortcut: $folder\Hive.lnk"
  }
}
# An open Hive window reconnects by itself once the engine is back.
# (Start-Process -Wait would also wait for the engine itself, which keeps running.)
if ($wasRunning) { [void](Start-Process "$Target\Hive.exe" '--no-window' -PassThru).WaitForExit(15000) }
"Hive is installed in $Target"
