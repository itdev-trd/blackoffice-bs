-- ระบบติดตามลูกค้าหมดอายุผ่าน Messenger One-Time Notification (OTN) — 9 ธ.ค. 69
--
-- ขั้นตอน
--   1) ลูกค้า Messenger ที่เป็นสมาชิก Indicator (tv_access ผูกด้วย chat_customers.username) คุยกับเพจอยู่ในกรอบ 24 ชม.
--      → ระบบ/แอดมินส่งการ์ด "รับแจ้งเตือนเมื่อสมาชิกหมดอายุ" (template one_time_notif_req)  → จดใน otn_requests
--   2) ลูกค้ากด "แจ้งเตือนฉัน" → Meta ส่ง webhook messaging_optins พร้อม one_time_notif_token → เก็บใน otn_tokens
--   3) สมาชิกหมดอายุ → cron (edge function otn-followup action run) ให้ AI อ่านแชทเดิมของลูกค้าคนนั้น
--      ร่างข้อความติดตาม → ส่งด้วย token (ใช้ได้ 1 ครั้ง) หรือรอแอดมินกดส่ง (ตาม otn_config.mode)  → otn_followups
--   4) ลูกค้าตอบกลับ → cron ให้ AI สรุปความรู้สึก (sentiment) เก็บลง otn_followups
--
-- ข้อจำกัดจาก Meta: ต้องใช้แอปที่ได้ Advanced Access ของ pages_messaging (ผ่าน App Review) และเพจต้องเปิดฟีเจอร์ OTN
-- DB micro: ทุกตารางเล็ก · ไม่มี trigger/index บน chat_customers.transcript · edge function อ่าน transcript ทีละห้องเท่านั้น

-- ---------- token ที่ลูกค้ากดยินยอม (1 token = ส่งได้ 1 ข้อความ) ----------
create table if not exists public.otn_tokens (
  id bigint generated always as identity primary key,
  page_id text not null,
  psid text not null,
  chat_id text,                              -- chat_customers.id ตอนที่รับ token (ถ้าหาเจอ)
  token text not null unique,
  topic text,                                -- payload ที่ส่งไปกับการ์ด (เช่น expiry_followup)
  status text not null default 'active',     -- active | used | expired
  opted_in_at timestamptz not null default now(),
  token_expires_at timestamptz,              -- Meta: token ใช้ได้ประมาณ 1 ปี (ตั้ง 360 วันกันเผื่อ)
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint otn_tokens_status_check check (status in ('active', 'used', 'expired'))
);
create index if not exists otn_tokens_active_idx on public.otn_tokens (page_id, psid) where status = 'active';

-- ---------- ประวัติการส่งการ์ดขอสิทธิ์ (กันขอถี่เกิน) ----------
create table if not exists public.otn_requests (
  id bigint generated always as identity primary key,
  page_id text not null,
  psid text not null,
  chat_id text,
  title text,
  requested_by text,                         -- อีเมลแอดมิน หรือ 'auto'
  message_id text,
  error text,
  requested_at timestamptz not null default now()
);
create index if not exists otn_requests_psid_idx on public.otn_requests (page_id, psid, requested_at desc);

-- ---------- ข้อความติดตาม + ผลความรู้สึกของลูกค้า ----------
create table if not exists public.otn_followups (
  id bigint generated always as identity primary key,
  chat_id text not null,
  page_id text not null,
  psid text not null,
  customer_name text,
  username text,                             -- TradingView username
  expiration timestamptz,                    -- วันหมดอายุที่ทำให้เกิดการติดตามรอบนี้
  cycle_key text not null,                   -- กันติดตามซ้ำรอบเดียวกัน: วันหมดอายุ (YYYY-MM-DD) หรือ manual-...
  otn_token_id bigint references public.otn_tokens(id) on delete set null,
  status text not null default 'draft',      -- draft | sent | failed | skipped | replied
  draft_text text,
  ai_note text,
  ai_model text,
  sent_text text,
  sent_at timestamptz,
  sent_by text,                              -- อีเมลแอดมิน หรือ 'auto'
  message_id text,
  error text,
  reply_text text,                           -- ข้อความที่ลูกค้าตอบกลับ (ตัดสั้น)
  replied_at timestamptz,
  sentiment text,                            -- positive | neutral | negative
  sentiment_score numeric,                   -- -1..1
  feeling_summary text,                      -- AI สรุปว่าลูกค้ารู้สึกอย่างไร
  reasons text[],                            -- เหตุผล/ประเด็นที่ลูกค้าพูดถึง
  churn_risk text,                           -- low | medium | high (โอกาสไม่กลับมาต่อ)
  needs_human boolean not null default false,
  analyzed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint otn_followups_status_check check (status in ('draft', 'sent', 'failed', 'skipped', 'replied')),
  constraint otn_followups_sentiment_check check (sentiment is null or sentiment in ('positive', 'neutral', 'negative')),
  constraint otn_followups_churn_check check (churn_risk is null or churn_risk in ('low', 'medium', 'high')),
  unique (chat_id, cycle_key)
);
create index if not exists otn_followups_status_idx on public.otn_followups (status, created_at desc);
-- token หนึ่งตัวผูกได้กับการติดตามเดียว (กันส่งซ้ำด้วย token เดิม)
create unique index if not exists otn_followups_token_uidx on public.otn_followups (otn_token_id) where otn_token_id is not null;

-- ---------- RLS: อ่านได้ตามสิทธิ์แท็บลูกค้า + เพจที่มองเห็น · เขียนผ่าน edge function (service role) เท่านั้น ----------
alter table public.otn_tokens enable row level security;
alter table public.otn_requests enable row level security;
alter table public.otn_followups enable row level security;

drop policy if exists "read otn_tokens" on public.otn_tokens;
create policy "read otn_tokens" on public.otn_tokens for select to authenticated
using (not (page_id = any ((select public.app_hidden_chat_pages())::text[])) and app_has_any_tab(array['inbox','chat','customerdb']));

drop policy if exists "read otn_requests" on public.otn_requests;
create policy "read otn_requests" on public.otn_requests for select to authenticated
using (not (page_id = any ((select public.app_hidden_chat_pages())::text[])) and app_has_any_tab(array['inbox','chat','customerdb']));

drop policy if exists "read otn_followups" on public.otn_followups;
create policy "read otn_followups" on public.otn_followups for select to authenticated
using (not (page_id = any ((select public.app_hidden_chat_pages())::text[])) and app_has_any_tab(array['inbox','chat','customerdb']));

-- ---------- ค่าเริ่มต้น: ปิดไว้ก่อน (owner เปิดเองในหน้า ศูนย์จัดการลูกค้า › ติดตาม OTN) ----------
insert into public.settings (key, value, updated_at)
values ('otn_config', jsonb_build_object(
  'enabled', false,             -- เปิดระบบ (ขอสิทธิ์อัตโนมัติ + ร่าง/ส่งข้อความติดตาม)
  'mode', 'review',             -- review = AI ร่าง รอแอดมินกดส่ง · auto = AI ร่างแล้วส่งเองทันที
  'auto_request', true,         -- ส่งการ์ดขอสิทธิ์อัตโนมัติท้ายบทสนทนา
  'request_title', 'แจ้งเตือนฉันเมื่อสมาชิก Indicator ใกล้หมดอายุ',
  'request_cooldown_days', 30,  -- ลูกค้าไม่กด → ไม่ขอซ้ำภายในกี่วัน
  'days_after_expiry', 0,       -- ส่งข้อความติดตามหลังหมดอายุกี่วัน (0 = วันที่หมด)
  'lookback_days', 14,          -- หมดอายุมาเกินกี่วันแล้วไม่ตามแล้ว
  'send_start_hour', 9,         -- ส่งเฉพาะช่วงเวลาไทย
  'send_end_hour', 20,
  'max_per_run', 20
), now())
on conflict (key) do nothing;

-- ---------- งานประจำ (ลงทะเบียนให้เปิด/ปิด/เปลี่ยนเวลาได้จากหน้าตั้งค่า เหมือนงานอื่น) ----------
-- ตัว cron จริงสร้างผ่าน edge function manage-cron (action "save" key "otn_followup")
insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled, body_json)
values (
  'otn_followup', 'otn-followup-hourly', 'ติดตามลูกค้าหมดอายุ (OTN)',
  'ทุกชั่วโมง: ส่งการ์ดขอรับแจ้งเตือนท้ายบทสนทนา · ร่าง/ส่งข้อความติดตามสมาชิกที่หมดอายุด้วย OTN token · ให้ AI สรุปความรู้สึกจากคำตอบลูกค้า (ทำงานเมื่อเปิด otn_config.enabled)',
  'otn-followup', '15 * * * *', false, '{"action":"run"}'
)
on conflict (key) do update set
  jobname = excluded.jobname, label = excluded.label, description = excluded.description,
  function_name = excluded.function_name, body_json = excluded.body_json, updated_at = now();

-- เช็ค: select status, count(*) from public.otn_tokens group by 1;
--       select status, sentiment, count(*) from public.otn_followups group by 1, 2;
