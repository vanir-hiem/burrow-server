# Installs, updates with the dashboard's own button, crashes and removes the real installer. For CI: run it on a computer
# you can throw away.   try-installer.ps1 <Burrow-Server-Setup-x.y.z.exe>
param([Parameter(Mandatory)][string]$Installer)
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path $Installer).Path; $dir = "$env:LOCALAPPDATA\Programs\Burrow Server"; $archive = "$env:USERPROFILE\burrow-archive"; $url = 'http://127.0.0.1:8420'
function Check($ok, $what) { if ($ok) { "ok    $what" } else { "FAIL  $what"; if (Test-Path "$dir\server.log") { Get-Content "$dir\server.log" }; exit 1 } }
function Health { try { (Invoke-RestMethod "$url/api/health" -TimeoutSec 2).ok } catch { $false } }
function Wait-For($test, $seconds) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { if (& $test) { return $true }; Start-Sleep 1 }; $false }
function Server { Get-CimInstance Win32_Process -Filter "Name='Burrow Server.exe'" | Where-Object { $_.CommandLine -match 'burrow-server\.js.* start' } }
$env:TRY_INSTALLER = $exe; $env:NODE_OPTIONS = "--require $((Resolve-Path "$PSScriptRoot\pretend-release.js").Path -replace '\\', '/')"

(Start-Process $exe /S -PassThru).WaitForExit()
Check (Wait-For { Health } 40) 'installed and running, with no Node needed'
Check (-not (Get-Process 'Burrow Server' | Where-Object MainWindowHandle -ne 0)) 'no window'
Check (Test-Path "$archive\settings.json") 'made the archive folder'
Check (Test-Path "$([Environment]::GetFolderPath('Startup'))\Burrow Server.lnk") 'starts at sign-in'
Check (@(Server).Count -eq 1) 'one server'
Start-Process "$([Environment]::GetFolderPath('Desktop'))\Burrow Server.lnk"; Start-Sleep 5
Check (@(Server).Count -eq 1) 'the desktop icon does not start a second one'
Remove-Item "$([Environment]::GetFolderPath('Desktop'))\Burrow Server.lnk"
& "$dir\burrow-server.cmd" add-ia texas 'collection:prelinger AND texas' --include texas
Check ((Get-Content "$archive\settings.json" -Raw) -match 'prelinger') 'the commands reach the same archive'

$old = (Server).ProcessId
$token = [regex]::Match((Invoke-WebRequest $url -UseBasicParsing).Content, 'burrow-token" content="([^"]+)').Groups[1].Value
$r = Invoke-RestMethod "$url/api/update/install" -Method Post -ContentType 'application/json' -Body '{}' -Headers @{ Origin = $url; 'X-Burrow-Token' = $token }
Check $r.ok "the Update button: $($r.msg)"
Check (Wait-For { (Health) -and (Server) -and (Server).ProcessId -ne $old } 60) 'the new copy came back by itself'
Check (-not (Test-Path "$([Environment]::GetFolderPath('Desktop'))\Burrow Server.lnk")) 'the update did not put the desktop icon back'
Check (Test-Path "$dir\updates\*.exe") 'its installer is still there at first'
Check (Wait-For { -not (Test-Path "$dir\updates") } 50) 'and is deleted after the start'
Check ((Get-Content "$archive\settings.json" -Raw) -match 'prelinger') 'the archive is the same'

Stop-Process -Id (Server).ProcessId -Force
Check (Wait-For { Health } 90) 'runs again after a crash'

Set-Content "$archive\keep.txt" 'mine'
Start-Process "$dir\Uninstall Burrow Server.exe" /S -Wait
Check (Wait-For { -not (Test-Path $dir) } 30) 'uninstalled: the program folder is gone'
Check (-not (Get-Process 'Burrow Server' -ErrorAction SilentlyContinue)) 'and stopped'
Check ((Test-Path "$archive\keep.txt") -and (Test-Path "$archive\catalog.db")) 'the archive stays'
