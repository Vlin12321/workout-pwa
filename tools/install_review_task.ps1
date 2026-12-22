# Register Windows scheduled task "workout-pwa-ai-review": runs tools/ai_review.py daily at 23:50,
# then re-checks every 30 minutes until 03:50 (second session of the day, retry after quota/network errors).
# If the PC was off at 23:50 it runs once the PC is back on. It exits without calling Claude when there is no new session.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\install_review_task.ps1 [-Status] [-Remove]
param([switch]$Status, [switch]$Remove)

$Name = "workout-pwa-ai-review"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Pyw = "C:\Users\user\AppData\Local\Programs\Python\Python313\pythonw.exe"

if ($Status) { Get-ScheduledTask -TaskName $Name | Get-ScheduledTaskInfo | Select-Object TaskName, LastRunTime, LastTaskResult, NextRunTime; exit }
if ($Remove) { Unregister-ScheduledTask -TaskName $Name -Confirm:$false; exit }

$action = New-ScheduledTaskAction -Execute $Pyw -Argument "`"$Root\tools\ai_review.py`"" -WorkingDirectory $Root
$t1 = New-ScheduledTaskTrigger -Daily -At "23:50"
$t1.Repetition = (New-ScheduledTaskTrigger -Once -At "23:50" -RepetitionInterval (New-TimeSpan -Minutes 30) -RepetitionDuration (New-TimeSpan -Hours 4)).Repetition
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $Name -Action $action -Trigger $t1 -Settings $settings -Description "workout-pwa: AI review of new sessions (Firestore -> claude -p -> reviews + Telegram)" -Force | Out-Null
Get-ScheduledTask -TaskName $Name | Get-ScheduledTaskInfo | Select-Object TaskName, NextRunTime
