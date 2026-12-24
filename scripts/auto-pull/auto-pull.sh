#!/bin/bash
# ดึงงานล่าสุดจาก GitHub ลงเครื่องนี้อัตโนมัติ (Mac · เรียกจาก cron)
#
# ปลอดภัยไว้ก่อน:
#   - ดึงเฉพาะตอนอยู่บน branch main
#   - ใช้ --ff-only: ถ้าเครื่องนี้มี commit ที่ยังไม่ push (ประวัติแยกกัน) จะไม่ merge ให้ แค่จด log
#   - ถ้ามีไฟล์ที่ยังไม่ commit ชนกับของใหม่ git จะไม่ทับให้ แค่จด log
#   - ข้ามรอบนี้ถ้ากำลัง merge/rebase ค้างอยู่
# log: .git/auto-pull.log (จดเฉพาะตอนได้ของใหม่หรือมีปัญหา)

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
export GIT_TERMINAL_PROMPT=0

REPO="$(cd "$(dirname "$0")/../.." && pwd)" || exit 1
GIT_DIR_PATH="$REPO/.git"
LOG="$GIT_DIR_PATH/auto-pull.log"

log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$LOG"; }

cd "$REPO" || exit 1

branch="$(git symbolic-ref --short -q HEAD)"
[ "$branch" = "main" ] || exit 0

for busy in MERGE_HEAD rebase-merge rebase-apply index.lock; do
  if [ -e "$GIT_DIR_PATH/$busy" ]; then log "ข้าม: มี $busy ค้างอยู่"; exit 0; fi
done

before="$(git rev-parse HEAD)"
out="$(git pull --ff-only --quiet origin main 2>&1)"
code=$?
after="$(git rev-parse HEAD)"

if [ $code -ne 0 ]; then
  log "pull ไม่สำเร็จ (exit $code): $out"
  exit $code
fi

if [ "$before" != "$after" ]; then
  log "อัปเดต ${before:0:7} -> ${after:0:7}
$(git log --oneline "$before..$after")"
  if git diff --name-only "$before" "$after" -- package-lock.json | grep -q .; then
    log "package-lock.json เปลี่ยน — รัน npm install ด้วย"
  fi
fi
exit 0
