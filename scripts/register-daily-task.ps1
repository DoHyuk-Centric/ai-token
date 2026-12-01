# 매일 정해진 시간에 AI 사용량을 자동으로 집계하도록 Windows 작업 스케줄러에 등록한다.
# 기본으로 수집 뒤 공개 사이트도 다시 만들어 올린다(--publish). 올리지 않으려면 -NoPublish.
# 사용법: powershell -ExecutionPolicy Bypass -File scripts\register-daily-task.ps1 [-Time "21:00"] [-NoPublish]
param(
    [string]$Time = "21:00",
    [string]$TaskName = "AI Usage Tracker",
    [switch]$NoPublish
)

$projectRoot = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node).Source
$script = Join-Path $projectRoot "src\track.mjs"
$publishArg = if ($NoPublish) { "" } else { " --publish" }

$action = New-ScheduledTaskAction -Execute $node -Argument "--disable-warning=ExperimentalWarning `"$script`"$publishArg" -WorkingDirectory $projectRoot
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
$publishText = if ($NoPublish) { "" } else { ", 공개 사이트도 갱신" }
Write-Output "등록 완료: 매일 $Time 에 '$TaskName' 실행$publishText (컴퓨터가 꺼져 있었으면 다음에 켜질 때 실행)"
