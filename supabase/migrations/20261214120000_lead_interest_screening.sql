-- คัดกรองลูกค้าว่าสนใจแค่ไหน (14 ธ.ค. 69) — แยกจากป้าย (tags) / ระยะ (stage) / ป้าย Meta โดยสิ้นเชิง ไม่ส่งไป Meta
-- AI (Claude Haiku) อ่านแชท BeSight + LINE OA ที่ลูกค้าพิมพ์มาใหม่ ทุก 10 นาที ผ่าน edge function chat-lead-screen
-- คอลัมน์เป็นค่าสั้น ๆ ไม่มี index/trigger ใดแตะ transcript (ฐานข้อมูล micro — ดู docs/RUNBOOK-ฐานข้อมูลล่ม.md)

alter table public.chat_customers
  add column if not exists lead_interest text
    check (lead_interest in ('hot', 'warm', 'unclear', 'cold')),
  add column if not exists lead_interest_reason text,
  add column if not exists lead_interest_at timestamptz,       -- ประเมินเมื่อไร
  add column if not exists lead_interest_msg_at timestamptz,   -- ข้อความลูกค้าล่าสุดที่ประเมินไปแล้ว (มีใหม่กว่านี้ = ประเมินใหม่)
  add column if not exists lead_interest_by text;              -- 'ai' หรืออีเมลแอดมินที่ตั้งเอง (ตั้งเองแล้ว AI ไม่ทับ)

-- กรองในหน้าตอบแชท: เฉพาะแถวที่ประเมินแล้ว (index เล็ก ไม่แตะ transcript)
create index if not exists chat_customers_lead_interest_idx
  on public.chat_customers (lead_interest, last_message_at desc)
  where lead_interest is not null;

-- เขียนได้เฉพาะ edge function (service role) — ไม่ grant update ให้ authenticated

-- ให้หน้าเว็บเห็นการเปลี่ยนระดับทันที: เพิ่ม lead_interest ในรายการคอลัมน์ที่ปลุก chat_live (เทียบค่าเล็ก ๆ เท่านั้น)
drop trigger if exists chat_live_upd on public.chat_customers;
create trigger chat_live_upd after update on public.chat_customers
  for each row when (
    (old.last_message_at, old.last_reply_at, old.last_user_text, old.last_reply_text, old.unread, old.awaiting_reply,
     old.cust_read_at, old.blocked_at, old.not_interested_at, old.stage, old.stage_manual, old.tags,
     old.customer_name, old.profile_pic, old.country, old.purge_at, old.page_id, old.source, old.lead_interest)
    is distinct from
    (new.last_message_at, new.last_reply_at, new.last_user_text, new.last_reply_text, new.unread, new.awaiting_reply,
     new.cust_read_at, new.blocked_at, new.not_interested_at, new.stage, new.stage_manual, new.tags,
     new.customer_name, new.profile_pic, new.country, new.purge_at, new.page_id, new.source, new.lead_interest)
  )
  execute function public.chat_live_touch();

insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled, body_json)
values (
  'chat_lead_screen', 'chat-lead-screen-10m', 'คัดกรองความสนใจลูกค้า (AI)',
  'ทุก 10 นาที: AI อ่านแชท BeSight/LINE ที่ลูกค้าพิมพ์มาใหม่ แล้วให้ระดับ สนใจมาก/สนใจ/ยังไม่ชัด/ไม่สนใจ (แยกจากป้าย ไม่ส่งไป Meta)',
  'chat-lead-screen', '*/10 * * * *', true, '{}'
)
on conflict (key) do update set
  jobname = excluded.jobname, label = excluded.label, description = excluded.description,
  function_name = excluded.function_name, body_json = excluded.body_json, updated_at = now();
-- ตัว cron จริงสร้างผ่าน manage-cron (action "save" key "chat_lead_screen")
