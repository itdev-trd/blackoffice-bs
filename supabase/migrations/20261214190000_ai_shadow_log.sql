-- AI ตอบแชทแบบเงา (14 ธ.ค. 69) — AI ร่างคำตอบเงียบ ๆ ทุกคำถามที่แอดมินตอบจริง แล้วให้ AI อีกตัวให้คะแนนว่าตรงกับที่แอดมินตอบไหม
--   ไม่ส่งอะไรหาลูกค้า · ใช้วัดความแม่นยำก่อนคิดให้ AI ตอบเอง · เติมโดย edge function ai-shadow (cron ทุก 10 นาที)
--   ตารางเล็ก (แถวละคำถาม) ไม่แตะ chat_customers.transcript · อ่านผ่าน edge function (owner) เท่านั้น
create table if not exists public.ai_shadow_log (
  id bigserial primary key,
  chat_id text not null,
  page_id text,
  q_at timestamptz not null,
  a_at timestamptz,
  q_text text not null,
  a_text text not null default '',
  answered_by text,
  ai_reply text not null default '',
  ai_confidence real,
  refs int not null default 0,
  top_sim real,
  score smallint,
  verdict text not null check (verdict in ('match', 'partial', 'miss', 'error')),
  category text,
  wrong_info boolean not null default false,
  reason text,
  model text,
  judge_model text,
  created_at timestamptz not null default now(),
  unique (chat_id, q_at)
);
create index if not exists ai_shadow_log_created on public.ai_shadow_log (created_at desc);

alter table public.ai_shadow_log enable row level security;
-- ไม่มี policy = ผู้ใช้หน้าเว็บอ่านตรงไม่ได้ · edge function (service role) เช็ค owner เอง

-- ค่าตั้งต้น: เปิด · วันละไม่เกิน 200 คำถาม (คุมค่า AI)
insert into public.settings (key, value, updated_at)
values ('ai_shadow', '{"enabled": true, "daily_cap": 200}'::jsonb, now())
on conflict (key) do nothing;

insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled, body_json)
values (
  'ai_shadow', 'ai-shadow-10m', 'AI ตอบแชทแบบเงา (วัดความแม่น)',
  'ทุก 10 นาที: ให้ AI ร่างคำตอบคำถามที่แอดมินตอบไปแล้ว เทียบกับคำตอบจริง แล้วเก็บคะแนนลง ai_shadow_log (ไม่ส่งหาลูกค้า)',
  'ai-shadow', '5-59/10 * * * *', true, '{"action":"run"}'
)
on conflict (key) do update set
  jobname = excluded.jobname, label = excluded.label, description = excluded.description,
  function_name = excluded.function_name, body_json = excluded.body_json, updated_at = now();
-- ตัว cron จริงสร้างผ่าน manage-cron (action "save") — หน้า "AI ตอบแชท" มีปุ่มเปิดให้ owner
