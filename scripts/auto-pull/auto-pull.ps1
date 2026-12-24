# ดึงงานล่าสุดจาก GitHub ลงเครื่องนี้อัตโนมัติ (Windows · เรียกจาก Task Scheduler)
#
# ปลอดภัยไว้ก่อน:
#   - ดึงเฉพาะตอนอยู่บน branch main
#   - ใช้ --ff-only: ถ้าเครื่องนี้มี commit ที่ยังไม่ push (ประวัติแยกกัน) จะไม่ merge ให้ แค่จด log
#   - ถ้ามีไฟล์ที่ยังไม่ commit ชนกับของใหม่ git จะไม่ทับให้ แค่จด log
#   - ข้ามรอบนี้ถ้ากำลัง merge/rebase ค้างอยู่
# log: .git\auto-pull.log (จดเฉพาะตอนได้ของใหม่หรือมีปัญหา)

$ErrorActionPreference = 'Continue'
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$gitDir = Join-Path $repo '.git'
$log = Join-Path $gitDir 'auto-pull.log'

function Write-PullLog([string]$msg) {
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $msg" | Out-File -FilePath $log -Append -Encoding utf8
}

$branch = (& git -C $repo symbolic-ref --short -q HEAD 2>$null | Out-String).Trim()
if ($branch -ne 'main') { exit 0 }

foreach ($busy in 'MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'index.lock') {
  if (Test-Path (Join-Path $gitDir $busy)) { Write-PullLog "ข้าม: มี $busy ค้างอยู่"; exit 0 }
}

$before = (& git -C $repo rev-parse HEAD 2>$null | Out-String).Trim()
$out = (& git -C $repo pull --ff-only --quiet origin main 2>&1 | Out-String).Trim()
$code = $LASTEXITCODE
$after = (& git -C $repo rev-parse HEAD 2>$null | Out-String).Trim()

if ($code -ne 0) {
  Write-PullLog "pull ไม่สำเร็จ (exit $code): $out"
  exit $code
}
if ($before -ne $after) {
  $commits = (& git -C $repo log --oneline "$before..$after" 2>$null | Out-String).Trim()
  Write-PullLog "อัปเดต $($before.Substring(0,7)) -> $($after.Substring(0,7))`n$commits"
  $lockChanged = & git -C $repo diff --name-only $before $after -- package-lock.json 2>$null
  if ($lockChanged) { Write-PullLog 'package-lock.json เปลี่ยน — รัน npm install ด้วย' }
}
exit 0
