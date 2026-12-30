# Makes dist\Hive Setup.exe: one file for people who have nothing installed.
# It holds the app, Hive.exe and Node with its licence. Uses only what Windows already has, plus the Node on this PC.
param([string]$Out = (Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'), [string]$Node = "$env:ProgramFiles\nodejs\node.exe", [string[]]$NotInside = @())
$ErrorActionPreference = 'Stop'

$source = Join-Path (Split-Path -Parent $PSScriptRoot) 'app'
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$icon = "$source\public\img\hive.ico"
foreach ($f in "$source\server.js", $csc, $Node, $icon, "$PSScriptRoot\node-LICENSE.txt") { if (-not (Test-Path $f)) { throw "Missing: $f" } }
if ((& $Node -p 'process.arch') -ne 'x64') { throw 'Use the 64-bit (x64) Node, so the setup works on every PC.' }
$version = (Get-Content "$source\package.json" -Raw | ConvertFrom-Json).version
$Out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out).TrimEnd('\')
New-Item -ItemType Directory -Force $Out | Out-Null

$work = Join-Path $env:TEMP ('hive-setup-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $work | Out-Null
try {
  # Only kinds of files Hive uses, and never tests, logs or anything a person left behind.
  $keep = '.js', '.css', '.html', '.json', '.md', '.png', '.webp', '.svg', '.ico', '.woff2', '.txt', '.webmanifest'
  $files = Get-ChildItem $source -Recurse -File -Force | Where-Object { $_.FullName.Substring($source.Length + 1) -notmatch '^(test|build|data|node_modules)\\|(^|\\)\.' }
  $odd = $files | Where-Object { $keep -notcontains $_.Extension.ToLower() }
  if ($odd) { throw "These files don't belong in the app: $($odd.FullName -join ', ')" }

  # Words that must not be in a file for strangers: this PC's account and folders, and any you pass with -NotInside 'My Game', 'me@mail.com'.
  $words = @($env:USERNAME, $env:USERPROFILE, $env:COMPUTERNAME) + $NotInside
  $words = $words | Where-Object { $_ -and $_.Length -gt 3 }
  foreach ($f in $files | Where-Object { $_.Extension -notmatch 'png|webp|ico|woff2' }) {
    $text = [IO.File]::ReadAllText($f.FullName)
    foreach ($w in $words) { if ($text.IndexOf($w, [StringComparison]::OrdinalIgnoreCase) -ge 0) { throw "Something personal is in $($f.FullName): $w" } }
  }

  "[assembly: System.Reflection.AssemblyTitle(`"Hive`")][assembly: System.Reflection.AssemblyProduct(`"Hive`")][assembly: System.Reflection.AssemblyVersion(`"$version.0`")][assembly: System.Reflection.AssemblyFileVersion(`"$version.0`")]" | Set-Content "$work\version.cs" -Encoding utf8
  & $csc /nologo /target:winexe /optimize+ /debug- /platform:x64 /reference:System.Windows.Forms.dll "/win32icon:$icon" "/out:$work\Hive.exe" "$PSScriptRoot\Hive.cs" "$work\version.cs"
  if ($LASTEXITCODE) { throw 'Hive.exe could not be made.' }

  Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
  $stamp = [DateTimeOffset]::new([DateTime]::UtcNow.Date, [TimeSpan]::Zero)
  $zip = [IO.Compression.ZipFile]::Open("$work\payload.zip", 'Create')
  function Add-ToZip([string]$file, [string]$name) {
    $e = $zip.CreateEntry($name.Replace('\', '/'), [IO.Compression.CompressionLevel]::Optimal)
    $e.LastWriteTime = $stamp
    $to = $e.Open(); $from = [IO.File]::OpenRead($file)
    try { $from.CopyTo($to) } finally { $from.Dispose(); $to.Dispose() }
  }
  try {
    foreach ($f in $files) { Add-ToZip $f.FullName ('app\' + $f.FullName.Substring($source.Length + 1)) }
    Add-ToZip "$work\Hive.exe" 'Hive.exe'
    Add-ToZip $Node 'runtime\node.exe'
    Add-ToZip "$PSScriptRoot\node-LICENSE.txt" 'runtime\LICENSE.txt'
  } finally { $zip.Dispose() }

  & $csc /nologo /target:winexe /optimize+ /debug- /platform:x64 /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.IO.Compression.dll /reference:System.Management.dll `
    "/win32icon:$icon" "/win32manifest:$PSScriptRoot\Setup.manifest" "/resource:$work\payload.zip,payload.zip" "/resource:$source\public\img\mark.png,mark.png" "/out:$work\setup.exe" "$PSScriptRoot\Setup.cs" "$work\version.cs"
  if ($LASTEXITCODE) { throw 'Hive Setup.exe could not be made.' }
  Move-Item "$work\setup.exe" "$Out\Hive Setup.exe" -Force
} finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }

$made = Get-Item "$Out\Hive Setup.exe"
"Made $($made.FullName) ($([math]::Round($made.Length / 1MB, 1)) MB, version $version)"
