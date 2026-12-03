# Registers three Windows scheduled tasks for the daily loop. Run once, from this folder:
#   powershell -ExecutionPolicy Bypass -File scripts\schedule.ps1
# Remove later with: Unregister-ScheduledTask -TaskName "AnythingClub*" -Confirm:$false
param(
  [string]$PhaseATime = "02:00",   # script waiting for you in the morning
  [string]$MeasureTime = "09:30"
)
$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node).Source
$cli = Join-Path $root "src\cli.js"

function Register-Ace($name, $arguments, $trigger) {
  $action = New-ScheduledTaskAction -Execute $node -Argument "`"$cli`" $arguments" -WorkingDirectory $root
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 1 -RestartInterval (New-TimeSpan -Minutes 10) -ExecutionTimeLimit (New-TimeSpan -Hours 72)
  Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Host "registered $name"
}

# Phase A nightly (unattended): trends -> idea -> script -> hook -> read sheet
Register-Ace "AnythingClub Phase A" "new" (New-ScheduledTaskTrigger -Daily -At $PhaseATime)
# Watcher at logon: Phase B runs as soon as vo.wav lands in a run folder
Register-Ace "AnythingClub Watcher" "watch" (New-ScheduledTaskTrigger -AtLogOn)
# Measurement job: 24h and 7d windows
Register-Ace "AnythingClub Measure" "measure" (New-ScheduledTaskTrigger -Daily -At $MeasureTime)
