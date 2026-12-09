<#
.SYNOPSIS
  Run burrow-server on Windows in the background: a scheduled task that starts it when you sign in and
  restarts it if it stops. Nothing else is installed.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\install-windows.ps1 -DataDir D:\Archive
  powershell -ExecutionPolicy Bypass -File deploy\install-windows.ps1 -Remove

.NOTES
  The task runs as you, only while you're signed in, so it can use your folders without a stored password.
  For a computer nobody signs in to, use the Docker setup (compose.yaml) or the Linux service instead.
  The log goes to <DataDir>\burrow-server.log.
#>
[CmdletBinding(SupportsShouldProcess)]
param(
  [string]$DataDir = (Join-Path $env:USERPROFILE 'burrow-archive'),
  [int]$Port = 8420,
  [string]$TaskName = 'burrow-server',
  [switch]$Remove
)
$ErrorActionPreference = 'Stop'

if ($Remove) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    if ($PSCmdlet.ShouldProcess($TaskName, 'Stop and remove the scheduled task')) {
      Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
      Write-Output "Removed the '$TaskName' task. Your archive in $DataDir is untouched."
    }
  } else { Write-Output "There is no '$TaskName' task." }
  return
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'Node.js 22.13 or newer is needed: https://nodejs.org' }
$major, $minor = ((& $node --version).TrimStart('v') -split '\.')[0..1] | ForEach-Object { [int]$_ }
if ($major -lt 22 -or ($major -eq 22 -and $minor -lt 13)) { throw "Node.js 22.13 or newer is needed (this is $(& $node --version))." }

$app = Split-Path -Parent $PSScriptRoot
$cli = Join-Path $app 'bin\burrow-server.js'
if (-not (Test-Path (Join-Path $DataDir 'settings.json'))) {
  throw "No archive in $DataDir yet. First run: node `"$cli`" --dir `"$DataDir`" init --contact <email or URL>"
}

# cmd.exe only to send the output to a log file; the task itself runs node.
$log = Join-Path $DataDir 'burrow-server.log'
$taskArgs = "/d /c `"`"$node`" `"$cli`" --dir `"$DataDir`" start --port $Port >> `"$log`" 2>&1`""
$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $taskArgs -WorkingDirectory $app
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

if ($PSCmdlet.ShouldProcess($TaskName, "Register a task that runs burrow-server on $DataDir when you sign in")) {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description 'burrow-server: a self-running archive of public footage' -Force | Out-Null
  Start-ScheduledTask -TaskName $TaskName
  Write-Output "burrow-server is running and will start whenever you sign in."
  Write-Output "Dashboard: http://127.0.0.1:$Port   Log: $log   Remove: deploy\install-windows.ps1 -Remove"
}
