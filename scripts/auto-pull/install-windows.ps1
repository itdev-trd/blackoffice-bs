# ตั้ง Task Scheduler ให้รัน auto-pull.ps1 ทุก 10 นาที (รันซ้ำได้ จะทับของเดิม)
#   ติดตั้ง:  powershell -ExecutionPolicy Bypass -File scripts\auto-pull\install-windows.ps1
#   ถอดออก:  Unregister-ScheduledTask -TaskName 'BlackOffice auto-pull' -Confirm:$false

$taskName = 'BlackOffice auto-pull'
$script = Join-Path $PSScriptRoot 'auto-pull.ps1'

# conhost --headless = รันแบบไม่มีหน้าต่างเด้งขึ้นมาทุก 10 นาที
$action = New-ScheduledTaskAction -Execute 'conhost.exe' `
  -Argument "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 10)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
  -Description 'git pull --ff-only ของโปรเจกต์ BlackOffice ทุก 10 นาที' -Force | Out-Null

Write-Output "ตั้ง '$taskName' แล้ว — รันทุก 10 นาที · log อยู่ที่ .git\auto-pull.log"
