#!/bin/bash
# ตั้ง cron ให้รัน auto-pull.sh ทุก 10 นาที (รันซ้ำได้ ไม่เพิ่มบรรทัดซ้ำ)
#   ติดตั้ง:  bash scripts/auto-pull/install-mac.sh
#   ถอดออก:  crontab -l | grep -v 'auto-pull/auto-pull.sh' | crontab -

SCRIPT="$(cd "$(dirname "$0")" && pwd)/auto-pull.sh"
LINE="*/10 * * * * /bin/bash \"$SCRIPT\" >/dev/null 2>&1"

{ crontab -l 2>/dev/null | grep -v 'auto-pull/auto-pull.sh'; echo "$LINE"; } | crontab -

echo "ตั้ง cron แล้ว — รันทุก 10 นาที · log อยู่ที่ .git/auto-pull.log"
crontab -l | grep 'auto-pull/auto-pull.sh'
