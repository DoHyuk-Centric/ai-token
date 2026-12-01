# 작업 스케줄러에 등록한 AI 사용량 자동 집계를 해제한다.
param([string]$TaskName = "AI Usage Tracker")

Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Output "해제 완료: '$TaskName'"
