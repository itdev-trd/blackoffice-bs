-- สถานะลูกค้า (lead_interest) แอดมินเลือกเองจาก 4 แบบ (14 ธ.ค. 69 — Danai สั่ง)
--   opened = เปิดบัญชี · interested = สนใจ · not_interested = ไม่สนใจ · spam = สแปม (บล็อกอัตโนมัติ ทั้งในระบบและในเพจ Meta)
-- ปิด AI คัดกรอง (chat-lead-screen) — ค่าเดิมของ AI แปลง: hot/warm → interested, cold → not_interested, unclear → ว่าง
-- คอลัมน์สั้น ๆ ไม่แตะ transcript (ฐานข้อมูล micro — docs/RUNBOOK-ฐานข้อมูลล่ม.md) · index เดิมใช้ต่อได้

alter table public.chat_customers drop constraint if exists chat_customers_lead_interest_check;

update public.chat_customers set lead_interest = case lead_interest
    when 'hot' then 'interested'
    when 'warm' then 'interested'
    when 'cold' then 'not_interested'
    else null end,
  lead_interest_reason = null
where lead_interest in ('hot', 'warm', 'cold', 'unclear');

alter table public.chat_customers add constraint chat_customers_lead_interest_check
  check (lead_interest in ('opened', 'interested', 'not_interested', 'spam'));

-- หยุด cron AI คัดกรอง + ซ่อนจากหน้าตั้งค่า (เก็บฟังก์ชันไว้ ใช้ action "set" ตั้งสถานะ)
select public.app_set_cron('chat-lead-screen-10m', '*/10 * * * *', 'select 1;', false);
update public.scheduled_jobs set enabled = false, updated_at = now() where key = 'chat_lead_screen';
