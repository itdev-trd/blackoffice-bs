-- ============================================================
-- AdFlow OS — consolidated Supabase SQL (ไฟล์นี้ถูกสร้างอัตโนมัติ ห้ามแก้ด้วยมือ)
-- ============================================================
-- สร้างด้วย: npm run build:sql  (scripts/build-supabase-all.mjs)
-- ต้นทาง: supabase/legacy/01-consolidated-legacy.sql
--         -> supabase/migrations/*.sql (เรียงตาม timestamp)
--         -> supabase/legacy/99-utilities.sql
--
-- ใช้ตอนตั้งโปรเจกต์ Supabase ใหม่: เปิด SQL Editor แล้วรันทั้งไฟล์ตามลำดับที่จัดไว้
-- ส่วน UTILITY ท้ายไฟล์เป็นสคริปต์ไว้เรียกใช้เองเป็นครั้ง ๆ ไม่ต้องรันตอนติดตั้ง
--
-- ถ้าฐานข้อมูลตั้งไว้แล้ว ให้ใช้ `supabase db push` กับ supabase/migrations/ ตามปกติ
-- ไฟล์นี้มีไว้สำหรับเครื่อง/โปรเจกต์ที่เริ่มจากศูนย์เท่านั้น
-- ============================================================

-- ======================================================================
-- FILE: supabase-schema.sql
-- ======================================================================

-- ============================================================
-- AI Ads Automation — Supabase schema (รันครั้งแรกครั้งเดียว)
-- ไปที่ Supabase Dashboard → SQL Editor → New query → วางทั้งไฟล์ → Run
-- ============================================================

create extension if not exists "pgcrypto";

-- ---------- profiles (สิทธิ์จริงอ่านจาก user_permissions; ผู้ใช้ใหม่เริ่มแบบจำกัดสิทธิ์) ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'analyze_only',
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles: user sees own row"
  on public.profiles for select
  using (auth.uid() = id);

-- สร้างแถว profiles อัตโนมัติทุกครั้งที่มีการสมัคร/เพิ่มผู้ใช้ใหม่ใน Supabase Auth
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, role) values (new.id, 'analyze_only');
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- settings (key-value เดียว ใช้เก็บค่าปรับแต่งระบบทั้งหมด) ----------
create table if not exists public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.settings enable row level security;

create policy "settings: authenticated can read"
  on public.settings for select
  to authenticated using (true);

create policy "settings: authenticated can write"
  on public.settings for all
  to authenticated using (true) with check (true);

-- ค่าเริ่มต้น (แก้ทีหลังได้จากหน้า "ตั้งค่า" ในเว็บแอป)
insert into public.settings (key, value) values
  ('campaign_defaults', jsonb_build_object(
    'daily_budget_thb', 300,
    'audience_id', '',
    'age_min', 22,
    'age_max', 55,
    'page_id', '',
    'pixel_id', '',
    'ad_account_id', '',
    'landing_url', ''
  )),
  ('optimization_thresholds', jsonb_build_object(
    'target_cpa_thb', 150,
    'min_spend_before_judging_thb', 200,
    'underperform_multiplier', 1.5,
    'outperform_multiplier', 0.7,
    'scale_up_pct', 20,
    'monitor_interval_minutes', 180
  )),
  ('brand_voice', jsonb_build_object(
    'brand_voice', 'เป็นกันเอง น่าเชื่อถือ ไม่โอเวอร์ ไม่การันตีกำไร',
    'target_audience_desc', 'นักเทรด forex/gold มือใหม่-กลาง อายุ 22-45 สนใจ passive income'
  ))
on conflict (key) do nothing;

-- ---------- ad_content (ตารางหลัก แทน Google Sheet เดิม) ----------
create table if not exists public.ad_content (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  product text,
  headline text,
  primary_text text,
  description text,
  cta text,
  image_prompt text,
  image_hash text,
  image_url text,
  status text not null default 'pending_approval',
  -- pending_approval | approved | rejected | active | paused_auto | paused_manual
  campaign_id text,
  adset_id text,
  ad_id text,
  daily_budget_thb integer,
  scale_suggested boolean not null default false,
  suggested_budget_thb integer,
  notes text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz
);

alter table public.ad_content enable row level security;

create policy "ad_content: authenticated full access"
  on public.ad_content for all
  to authenticated using (true) with check (true);

-- ---------- metrics_log (ประวัติผลลัพธ์ทุกรอบที่ monitor-ads เช็ค) ----------
create table if not exists public.metrics_log (
  id bigserial primary key,
  checked_at timestamptz not null default now(),
  ad_content_id uuid references public.ad_content(id) on delete cascade,
  spend numeric,
  leads numeric,
  cpa numeric,
  verdict text
);

alter table public.metrics_log enable row level security;

create policy "metrics_log: authenticated full access"
  on public.metrics_log for all
  to authenticated using (true) with check (true);

create index if not exists idx_metrics_log_ad_content_id on public.metrics_log(ad_content_id);
create index if not exists idx_ad_content_status on public.ad_content(status);

-- ---------- Storage bucket สำหรับรูปโฆษณาที่ AI สร้าง ----------
insert into storage.buckets (id, name, public)
values ('ad-creatives', 'ad-creatives', true)
on conflict (id) do nothing;

create policy "ad-creatives: public read"
  on storage.objects for select
  using (bucket_id = 'ad-creatives');

create policy "ad-creatives: authenticated upload"
  on storage.objects for insert
  to authenticated with check (bucket_id = 'ad-creatives');

create policy "ad-creatives: service role full access"
  on storage.objects for all
  to service_role using (bucket_id = 'ad-creatives');

-- ======================================================================
-- FILE: supabase-migration-account-opened.sql
-- ======================================================================

-- ป้าย "ลูกค้าเปิดบัญชีใหม่" — ประทับเวลาเมื่อแอดมินกดส่งป้ายนี้ไป Meta สำเร็จ
-- ใช้ตอนสร้างตาราง "สรุปรายวัน" ใน PDF แดชบอร์ดรายแอด (นับจำนวนเปิดบัญชีต่อวันต่อแอด)
alter table public.chat_customers
  add column if not exists account_opened_at timestamptz;

-- ช่วยให้ query "นับเปิดบัญชีต่อแอดต่อวัน" เร็ว (กรอง entry_ad_id + ไม่ว่าง)
create index if not exists chat_customers_account_opened_idx
  on public.chat_customers (entry_ad_id, account_opened_at)
  where account_opened_at is not null;

-- ======================================================================
-- FILE: supabase-migration-activity-log.sql
-- ======================================================================

-- บันทึกกิจกรรมการใช้งาน (audit log): ใครเข้าใช้ เมื่อไหร่ ทำอะไร จากที่ไหน device อะไร
create table if not exists public.activity_log (
  id bigint generated always as identity primary key,
  email text,
  event text not null,           -- login / logout / pull_report / open_dashboard / ai_analyze ...
  detail jsonb,                  -- รายละเอียดเพิ่ม เช่น ชื่อแคมเปญ/แอดที่เปิด
  ip text,
  location text,                 -- เมือง, ประเทศ (จาก IP)
  user_agent text,
  device text,                   -- สรุปอุปกรณ์/เบราว์เซอร์
  created_at timestamptz not null default now()
);

create index if not exists activity_log_created_idx on public.activity_log (created_at desc);
create index if not exists activity_log_email_idx on public.activity_log (email);

-- ล็อกให้เขียน/อ่านผ่าน edge function (service role) เท่านั้น — ไม่เปิด policy ให้ client เข้าตรง
alter table public.activity_log enable row level security;

-- ======================================================================
-- FILE: supabase-migration-ad-archive.sql
-- ======================================================================

-- ซ่อนแอดออกจากรายการหน้า "แคมเปญ" และ "วิเคราะห์" โดยไม่ลบข้อมูล
-- ทำไมไม่ลบทิ้ง: metrics_log ผูกกับ ad_content แบบ on delete cascade
-- ถ้าลบแถวแอด ประวัติผลทั้งหมดของแอดนั้น (หลักร้อยรายการ) จะหายตามไปด้วยและกู้คืนไม่ได้
-- ใช้ธง archived_at แทน = หน้าเว็บไม่แสดง แต่ข้อมูล/ประวัติยังอยู่ครบ กดกู้คืนได้ตลอด
alter table public.ad_content add column if not exists archived_at timestamptz;

comment on column public.ad_content.archived_at is 'เวลาที่ถูกซ่อนออกจากรายการ (null = แสดงปกติ) — ข้อมูลและ metrics_log ยังอยู่ครบ';

-- index บางส่วน: ดึงเฉพาะรายการที่ยังไม่ถูกซ่อนได้เร็ว
create index if not exists ad_content_active_idx on public.ad_content (created_at desc) where archived_at is null;

-- ======================================================================
-- FILE: supabase-migration-ad-config-snapshots.sql
-- ======================================================================

-- เก็บ snapshot การตั้งค่าโฆษณา (targeting/creative/งบ) เป็นเวอร์ชัน เพื่อดูย้อนหลัง/เทียบ diff
-- บันทึกเฉพาะเมื่อค่าเปลี่ยน (เทียบ hash) เพื่อประหยัดพื้นที่
create table if not exists public.ad_config_snapshots (
  id bigint generated always as identity primary key,
  node_id text not null,
  node_level text not null,          -- campaign / adset / ad
  account_id text,
  hash text not null,
  config jsonb not null,             -- ค่าที่ตั้งไว้ (targeting/creative/งบ ฯลฯ)
  summary text,                      -- สรุปสั้นๆ อ่านง่าย
  captured_at timestamptz not null default now()
);
create index if not exists ad_config_snapshots_node_idx on public.ad_config_snapshots (node_id, captured_at desc);

alter table public.ad_config_snapshots enable row level security;
drop policy if exists "read ad_config_snapshots" on public.ad_config_snapshots;
create policy "read ad_config_snapshots" on public.ad_config_snapshots for select using (auth.role() = 'authenticated');
-- insert ทำผ่าน service role (ฟังก์ชัน snapshot-config) เท่านั้น

-- ======================================================================
-- FILE: supabase-migration-ad-insights-cache.sql
-- ======================================================================

-- Cache ผลแดชบอร์ด ads (ad-insights) ใช้ร่วมกันทุก user — ใครดึงแล้วคนอื่นเปิดได้เลย ไม่ยิง Meta ซ้ำ
-- key = "{level}:{node_id}:{range_key}" · เก็บ payload ทั้งก้อน + เวลาที่ดึง
create table if not exists public.ad_insights_cache (
  cache_key text primary key,
  node_id text not null,
  level text not null,
  range_key text not null,
  payload jsonb not null,
  fetched_at timestamptz not null default now()
);
create index if not exists ad_insights_cache_fetched_idx on public.ad_insights_cache (fetched_at);
create index if not exists ad_insights_cache_node_idx on public.ad_insights_cache (node_id);

-- อ่าน/เขียนผ่าน edge function (service role) เท่านั้น
alter table public.ad_insights_cache enable row level security;

-- ตั้งค่า TTL cache (นาที) เก็บใน settings.insights_cache_ttl_min (ว่าง = ใช้ค่าเริ่มต้นในโค้ด 360 นาที)
-- ตั้งค่าช่วงเวลาที่ให้ cron ดึงล่วงหน้าใน settings.insights_prefetch (ทำใน Phase ถัดไป)

-- ======================================================================
-- FILE: supabase-migration-ai-attempts.sql
-- ======================================================================

-- ตัวนับความพยายามของ AI ต่อแชท — กันแชทที่โมเดลตอบไม่ได้ (JSON เพี้ยน/id หาย) ค้างหัวคิววนยิงซ้ำไม่จบ
-- job classify/verify จะข้ามแถวที่ลองเกิน 5 ครั้ง และตัวนับรีเซ็ตเป็น 0 อัตโนมัติเมื่อเนื้อหาแชทเปลี่ยน
-- ** ต้องรันไฟล์นี้ก่อน deploy sync-conversations / meta-webhook เวอร์ชันใหม่ **
alter table public.chat_customers add column if not exists ai_attempts int not null default 0;
alter table public.chat_customers add column if not exists verify_attempts int not null default 0;

-- ======================================================================
-- FILE: supabase-migration-alert-per-user.sql
-- ======================================================================

-- ตั้งค่าแจ้งเตือน "แชทค้างอ่าน" แบบรายผู้ใช้ — แอดมินคุมทั้งหมด ผู้ใช้ปรับเองไม่ได้
-- เดิม: เกณฑ์นาที + เพจที่เตือน เก็บใน localStorage ของแต่ละเครื่อง (ผู้ใช้เปลี่ยน/ปิดเองได้ และหายเมื่อล้างแคช)
-- ใหม่: เก็บใน user_permissions ให้แอดมินกำหนดรายคน เพราะแต่ละคนดูแลคนละเพจ
alter table public.user_permissions add column if not exists alert_minutes int not null default 3;         -- ค้างอ่านเกินกี่นาทีถึงเตือน
alter table public.user_permissions add column if not exists alert_pages jsonb not null default '[]'::jsonb; -- page_id ที่ให้เตือน (ว่าง = ทุกเพจที่ผู้ใช้เข้าถึงได้)
alter table public.user_permissions add column if not exists alert_sound boolean not null default true;     -- เสียงเตือน

comment on column public.user_permissions.alert_minutes is 'แจ้งเตือนเมื่อแชทค้างอ่านเกินกี่นาที (แอดมินตั้งให้)';
comment on column public.user_permissions.alert_pages is 'เพจที่ผู้ใช้คนนี้จะได้รับแจ้งเตือน — ว่าง = ทุกเพจที่เข้าถึงได้';

-- ======================================================================
-- FILE: supabase-migration-app-secrets.sql
-- ======================================================================

-- ============================================================
-- Migration: เก็บ META_ACCESS_TOKEN ในฐานข้อมูล เพื่อให้ตั้ง/ต่ออายุได้จากหน้าเว็บแอป
-- ตารางนี้ "ฝั่งเว็บ (authenticated) อ่าน/เขียนตรงไม่ได้" — มีแต่ service role (Edge Functions) เท่านั้น
-- การตั้งค่า token ต้องผ่าน Edge Function `set-meta-token` เท่านั้น (กัน token หลุดไปฝั่ง client)
-- รันใน Supabase Dashboard → SQL Editor → วางทั้งไฟล์ → Run
-- ============================================================

create table if not exists public.app_secrets (
  key text primary key,
  value text,
  updated_at timestamptz not null default now()
);

alter table public.app_secrets enable row level security;
-- ไม่สร้าง policy ใดๆ ให้ anon/authenticated => เข้าถึงตรงไม่ได้เลย
-- service role (Edge Functions) bypass RLS อยู่แล้ว จึงอ่าน/เขียนได้ฝ่ายเดียว

-- ======================================================================
-- FILE: supabase-migration-brand-assets.sql
-- ======================================================================

-- ============================================================
-- Migration: เพิ่ม storage bucket สำหรับโลโก้/ป้ายริบบิ้นแบรนด์
-- รันหลังจาก supabase-schema.sql และ supabase-migration-split-copy-image.sql แล้ว
-- ไปที่ Supabase Dashboard → SQL Editor → New query → วางทั้งไฟล์ → Run
-- ============================================================

-- ---------- Storage bucket สำหรับโลโก้/ริบบิ้นที่แอดมินอัปโหลดเอง ----------
insert into storage.buckets (id, name, public)
values ('brand-assets', 'brand-assets', true)
on conflict (id) do nothing;

create policy "brand-assets: public read"
  on storage.objects for select
  using (bucket_id = 'brand-assets');

create policy "brand-assets: authenticated upload"
  on storage.objects for insert
  to authenticated with check (bucket_id = 'brand-assets');

create policy "brand-assets: authenticated update"
  on storage.objects for update
  to authenticated using (bucket_id = 'brand-assets');

create policy "brand-assets: authenticated delete"
  on storage.objects for delete
  to authenticated using (bucket_id = 'brand-assets');

create policy "brand-assets: service role full access"
  on storage.objects for all
  to service_role using (bucket_id = 'brand-assets');

-- ---------- settings: เพิ่มคีย์ brand_assets (โลโก้/ริบบิ้น + ตำแหน่งที่จะวาง) ----------
insert into public.settings (key, value) values
  ('brand_assets', jsonb_build_object(
    'logo_url', '',
    'logo_position', 'bottom-right',
    -- 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'bottom-center' | 'top-center'
    'logo_scale_pct', 15,
    -- ขนาดโลโก้เทียบกับความกว้างภาพ (%)
    'ribbon_url', '',
    'ribbon_position', 'top-left',
    'ribbon_scale_pct', 25,
    'placement_notes', ''
    -- คำอธิบายเพิ่มเติมเป็นข้อความอิสระ เช่น "อยากให้โลโก้อยู่มุมขวาล่างเสมอ ห่างขอบนิดหน่อย"
  ))
on conflict (key) do nothing;

-- ======================================================================
-- FILE: supabase-migration-chat-ai-jobs.sql
-- ======================================================================

-- แยกงาน AI ออกจากการซิงก์:
--   ปุ่มซิงก์  = ดึงข้อมูลลูกค้าอย่างเดียว (กฎฟรี + แท็กแอดมิน) ไม่ใช้ AI
--   ปุ่ม AI เล็ก = จัดสถานะลูกค้าที่ยัง ≠ สร้างคอนเวอร์ชั่น และเนื้อหาแชทอัปเดต  → มาร์ค "โดย AI"
--   ปุ่ม AI ใหญ่ = ตรวจซ้ำลูกค้าสถานะ สร้างคอนเวอร์ชั่น + มีคุณสมบัติ            → มาร์ค "AI ✓"
alter table public.chat_customers add column if not exists content_hash text;                          -- hash เนื้อหาแชทล่าสุด (ไว้เทียบว่ามีอัปเดตไหม)
alter table public.chat_customers add column if not exists needs_ai boolean not null default true;      -- ต้องให้ AI ตัวเล็กจัดสถานะ (มีข้อมูลอัปเดต)
alter table public.chat_customers add column if not exists needs_verify boolean not null default false; -- ต้องให้ AI ตัวใหญ่ตรวจซ้ำ

-- index บางส่วน (เฉพาะแถวที่ต้องทำงาน) — ให้ปุ่ม AI ดึง candidate ได้เร็ว
create index if not exists chat_customers_needs_ai_idx on public.chat_customers (last_message_at desc) where needs_ai;
create index if not exists chat_customers_needs_verify_idx on public.chat_customers (last_message_at desc) where needs_verify;

-- ======================================================================
-- FILE: supabase-migration-chat-ai.sql
-- ======================================================================

-- ฟิลด์สำหรับการจัดสถานะด้วย AI (ไฮบริด: กฎ + AI เฉพาะเคสก้ำกึ่ง)
alter table public.chat_customers add column if not exists ai_hash text;        -- hash เนื้อแชทที่ AI จัดล่าสุด (กันยิงซ้ำ)
alter table public.chat_customers add column if not exists ai_reason text;      -- เหตุผลสั้นๆ จาก AI
alter table public.chat_customers add column if not exists classified_by text;  -- 'rule' | 'ai'

-- เลือกได้ว่าเพจไหนใช้ AI (เมื่อเปิด AI แบบ global แล้ว)
alter table public.page_lead_config add column if not exists use_ai boolean not null default true;

-- ค่า AI ใน settings.chat_sync_config (เพิ่ม key ย่อย): ai_enabled, ai_model, ai_mode, ai_max_per_run
-- ตัวอย่าง (ไม่บังคับรัน):
-- update public.settings set value = value || '{"ai_enabled":false,"ai_model":"gpt-4o-mini","ai_mode":"ambiguous","ai_max_per_run":150}'::jsonb where key='chat_sync_config';

-- ======================================================================
-- FILE: supabase-migration-chat-alert-user.sql
-- ======================================================================

-- สิทธิ์รับแจ้งเตือน "แชทค้างอ่าน" ต่อผู้ใช้ (admin เปิด/ปิดให้แต่ละคนได้จากหน้าจัดการสิทธิ์)
alter table public.user_permissions add column if not exists chat_alert boolean not null default true;
-- เด้งเตือน "ทุกข้อความใหม่" ทันที (เหมือน Messenger) — admin เปิด/ปิดต่อผู้ใช้
alter table public.user_permissions add column if not exists alert_new boolean not null default true;

-- ======================================================================
-- FILE: supabase-migration-chat-block.sql
-- ======================================================================

-- ระบบบล็อก/สแปมแชท (chat_customers)
-- แชทที่ถูกบล็อก = ซ่อนจากลิสต์ + ข้อความใหม่ไม่เด้ง/ไม่แจ้งเตือน (แต่ยังเก็บประวัติไว้)
-- ตั้ง/ปลดผ่าน edge function "block-customer" (service role) หรือ sync spam-folder poll
alter table public.chat_customers add column if not exists blocked_at timestamptz;      -- เวลาที่ถูกบล็อก (null = ปกติ)
alter table public.chat_customers add column if not exists blocked_by text;             -- ใครบล็อก (อีเมลพนักงาน) หรือ "spam-folder" (จากเพจ)
alter table public.chat_customers add column if not exists blocked_reason text;          -- เหตุผล (ไม่บังคับ)

-- index บางส่วน: ดึงรายการที่ถูกบล็อกได้เร็ว (หน้า "ดูที่บล็อกไว้")
create index if not exists chat_customers_blocked_idx on public.chat_customers (last_message_at desc) where blocked_at is not null;

-- หมายเหตุ: การตั้ง/ปลด blocked_at ทำผ่าน service role (edge function) เท่านั้น
-- client (authenticated) อ่าน blocked_at ได้ (ใช้กรองลิสต์) แต่แก้ไม่ได้ (ไม่อยู่ใน grant update ของ chat-rls-columns)

-- ======================================================================
-- FILE: supabase-migration-chat-comments.sql
-- ======================================================================

-- คอมเมนต์ใต้โฆษณา/โพสต์ — เก็บเป็น "บทสนทนา" ในกล่องแชทเดียวกัน (source = 'comment')
-- id ของแถวใช้รูปแบบ  fbc_<comment_id>  เพื่อไม่ชนกับ conversation id ของ Messenger
alter table public.chat_customers
  add column if not exists comment_post_id  text,   -- post id ของโพสต์/แอดที่ถูกคอมเมนต์
  add column if not exists comment_permalink text,   -- ลิงก์เปิดดูคอมเมนต์/โพสต์บน Facebook
  add column if not exists comment_ad_name  text;    -- ชื่อแอด (ถ้ารู้จากตอนดึงย้อนหลัง)

-- ช่วยกรอง/แสดงเฉพาะคอมเมนต์ได้เร็ว
create index if not exists chat_customers_source_idx on public.chat_customers (source);

-- ======================================================================
-- FILE: supabase-migration-chat-customers.sql
-- ======================================================================

-- ลูกค้าจากแชท Messenger + ระยะสถานะ (lead lifecycle) ที่ระบบติดให้อัตโนมัติ
-- stage: new (มาใหม่) / qualified (มีคุณสมบัติ) / converted (สร้างคอนเวอร์ชั่นแล้ว) / ghost (แชทผี)
create table if not exists public.chat_customers (
  id text primary key,                 -- conversation id จาก Meta
  page_id text,
  page_name text,
  psid text,                           -- page-scoped user id
  customer_name text,
  message_count int not null default 0,       -- ข้อความรวมทั้งสองฝั่ง
  user_message_count int not null default 0,  -- ข้อความจากลูกค้า
  phone text,                          -- เบอร์ที่พบในข้อความลูกค้า (ถ้ามี)
  province text,                       -- จังหวัดที่พบในข้อความลูกค้า (ถ้ามี)
  last_user_text text,                 -- ข้อความล่าสุดของลูกค้า (ตัดสั้น)
  last_message_at timestamptz,
  stage text not null default 'new',   -- สถานะที่ใช้จริง (manual override ถ้ามี ไม่งั้นใช้ auto)
  stage_auto text not null default 'new',
  stage_manual text,                   -- ถ้าแอดมินตั้งเอง จะทับ auto
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chat_customers_stage_idx on public.chat_customers (stage);
create index if not exists chat_customers_last_msg_idx on public.chat_customers (last_message_at desc);

alter table public.chat_customers enable row level security;

-- ทีมงานที่ล็อกอินอ่านได้ และแก้สถานะเองได้ (manual) ; insert/ลบทำผ่าน service role (ฟังก์ชันซิงก์) เท่านั้น
drop policy if exists "read chat_customers" on public.chat_customers;
create policy "read chat_customers" on public.chat_customers for select using (auth.role() = 'authenticated');
drop policy if exists "update chat_customers" on public.chat_customers;
create policy "update chat_customers" on public.chat_customers for update using (auth.role() = 'authenticated');

-- ======================================================================
-- FILE: supabase-migration-chat-detail.sql
-- ======================================================================

-- ฟิลด์เพิ่มสำหรับหน้า "ฐานข้อมูลลูกค้า":
--   email      = อีเมลที่พบในข้อความลูกค้า (ถ้ามี)
--   transcript = บทสนทนาที่ดึงมา (ทั้งสองฝั่ง) ไว้กดดูรายคนว่าดึงอะไรมาวิเคราะห์
--                รูปแบบ: [{ "w": "u"|"p", "t": "ข้อความ", "at": "timestamp" }, ...]  (u = ลูกค้า, p = เพจ)
alter table public.chat_customers add column if not exists email text;
alter table public.chat_customers add column if not exists transcript jsonb;

-- หมายเหตุ: source / entry_ad_id (แหล่งที่มา/แอดตัวไหน) มีคอลัมน์อยู่แล้วจาก migration ก่อนหน้า
-- แต่การรู้ว่ามาจาก "แอดตัวไหน" ต้องรับค่า ad_id จาก Messenger referral webhook (แยกต่างหาก)

-- ======================================================================
-- FILE: supabase-migration-chat-inbox.sql
-- ======================================================================

-- หน้า "ตอบแชท" (Inbox สไตล์ Messenger + แปลอัตโนมัติ)
alter table public.chat_customers add column if not exists awaiting_reply boolean not null default false; -- ข้อความล่าสุดมาจากลูกค้า (เรายังไม่ได้ตอบ)
alter table public.chat_customers add column if not exists cust_lang text;    -- ภาษาลูกค้าที่ตรวจได้ (เช่น Vietnamese, Bahasa Indonesia, Tagalog)
alter table public.chat_customers add column if not exists country text;      -- ประเทศที่คาดว่าลูกค้าอยู่ (เดาจากภาษา/บริบท)

-- index: ลิสต์ "ยังไม่ได้ตอบ" เรียงตามเวลาล่าสุด
create index if not exists chat_customers_awaiting_idx on public.chat_customers (last_message_at desc) where awaiting_reply;

-- ======================================================================
-- FILE: supabase-migration-chat-leadconfig.sql
-- ======================================================================

-- เพิ่มฟิลด์ให้ chat_customers + ตั้งค่าข้อมูลที่ต้องการต่อเพจ (page_lead_config)

alter table public.chat_customers add column if not exists source text;          -- organic / ad / unknown
alter table public.chat_customers add column if not exists entry_ad_id text;      -- แอดที่ทักเข้ามา (ถ้ารู้)
alter table public.chat_customers add column if not exists trade_id text;         -- ไอดีเทรด MT4/MT5
alter table public.chat_customers add column if not exists username text;         -- username TradingView

-- ตั้งค่ารายเพจ: ต้องได้ข้อมูลอะไรถึงนับเป็น "สร้างคอนเวอร์ชั่นแล้ว" (ได้อย่างน้อย 1 อย่าง)
--   required_fields = อาเรย์ของ: "phone" | "trade_id" | "username"
create table if not exists public.page_lead_config (
  page_id text primary key,
  page_name text,
  required_fields jsonb not null default '["phone","trade_id","username"]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.page_lead_config enable row level security;
drop policy if exists "read page_lead_config" on public.page_lead_config;
create policy "read page_lead_config" on public.page_lead_config for select using (auth.role() = 'authenticated');
drop policy if exists "write page_lead_config" on public.page_lead_config;
create policy "write page_lead_config" on public.page_lead_config for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ======================================================================
-- FILE: supabase-migration-chat-media.sql
-- ======================================================================

-- ที่เก็บรูป/ไฟล์ที่แอดมินส่งในหน้า "ตอบแชท" (public เพื่อให้ Meta ดึงไปส่ง + แสดงในแชทได้)
insert into storage.buckets (id, name, public) values ('chat-media', 'chat-media', true)
  on conflict (id) do update set public = true;

-- อัปโหลดได้เฉพาะผู้ล็อกอิน, อ่าน (ดูรูป) ได้สาธารณะ
drop policy if exists "chat-media upload" on storage.objects;
create policy "chat-media upload" on storage.objects for insert to authenticated with check (bucket_id = 'chat-media');
drop policy if exists "chat-media read" on storage.objects;
create policy "chat-media read" on storage.objects for select using (bucket_id = 'chat-media');

-- ======================================================================
-- FILE: supabase-migration-chat-profilepic.sql
-- ======================================================================

-- รูปโปรไฟล์ลูกค้า (Messenger) — ดึงจาก User Profile API แล้วเก็บไว้ ไม่ต้องดึงซ้ำทุกครั้ง
alter table public.chat_customers add column if not exists profile_pic text;

-- ======================================================================
-- FILE: supabase-migration-chat-referrals-multi.sql
-- ======================================================================

-- ให้เก็บ referral ได้ "หลายแอดต่อลูกค้า" (เดิม PK = page_id+psid เก็บได้อันเดียว)
alter table public.chat_referrals drop constraint if exists chat_referrals_pkey;
-- unique ต่อ (เพจ, ลูกค้า, แอด) — ลูกค้าที่ทักจากหลายแอดจะเก็บครบทุกตัว
create unique index if not exists chat_referrals_uniq on public.chat_referrals (page_id, psid, ad_id);
create index if not exists chat_referrals_lookup_idx on public.chat_referrals (page_id, psid);

-- ======================================================================
-- FILE: supabase-migration-chat-referrals.sql
-- ======================================================================

-- เก็บ referral จาก Messenger webhook (ลูกค้ามาจากแอด/ลิงก์ไหน) ต่อ (page_id, psid)
-- webhook มักมาก่อนที่ sync จะดึงบทสนทนาเข้ามา จึงพักไว้ที่นี่ แล้ว sync ค่อย join เติม source/entry_ad_id
create table if not exists public.chat_referrals (
  page_id text not null,
  psid text not null,
  ad_id text,                 -- แอด Click-to-Messenger (ถ้ามาจากแอด)
  ref text,                   -- ค่า ref ในลิงก์ m.me?ref=
  source text,                -- ADS / SHORTLINK / CUSTOMER_CHAT_PLUGIN / ...
  ads_context jsonb,          -- ข้อมูลแอดเพิ่มเติม (ชื่อแอด/รูป) ถ้ามี
  received_at timestamptz not null default now(),
  primary key (page_id, psid)
);

alter table public.chat_referrals enable row level security;
drop policy if exists "read chat_referrals" on public.chat_referrals;
create policy "read chat_referrals" on public.chat_referrals for select using (auth.role() = 'authenticated');
-- insert/update ทำผ่าน service role (webhook) เท่านั้น — ไม่ต้องมี policy

-- ======================================================================
-- FILE: supabase-migration-chat-reply-meta.sql
-- ======================================================================

-- ข้อมูลเพิ่มสำหรับหน้าตอบแชท
-- 1) ข้อความ/ชื่อ/เวลา ของ "การตอบล่าสุดฝั่งเพจ" — ไว้โชว์บนป้ายชื่อทางซ้าย (เดิมโชว์แต่ข้อความลูกค้า)
alter table public.chat_customers add column if not exists last_reply_text text;   -- ข้อความล่าสุดที่แอดมินตอบ
alter table public.chat_customers add column if not exists last_reply_by text;     -- ชื่อแอดมินที่ตอบ (ถ้ารู้)
alter table public.chat_customers add column if not exists last_reply_at timestamptz;

-- 2) เวลาที่ "ลูกค้าเปิดอ่าน" ข้อความของเราล่าสุด — จาก webhook field message_reads
alter table public.chat_customers add column if not exists cust_read_at timestamptz;

comment on column public.chat_customers.last_reply_text is 'ข้อความล่าสุดฝั่งเพจ — โชว์บนป้ายชื่อซ้ายเมื่อแอดมินตอบทีหลังลูกค้า';
comment on column public.chat_customers.cust_read_at is 'เวลาที่ลูกค้าเปิดอ่านข้อความเราล่าสุด (message_reads watermark)';

-- ======================================================================
-- FILE: supabase-migration-chat-rls-columns.sql
-- ======================================================================

-- จำกัดคอลัมน์ที่ผู้ใช้ (authenticated) แก้ได้ใน chat_customers
-- เดิม policy เปิด update ทุกคอลัมน์ — ผู้ใช้ role analyze_only ก็แก้ needs_ai/ai_verified/meta_push_status ฯลฯ ได้ผ่าน supabase-js ตรงๆ
-- หน้าเว็บใช้จริงแค่: แก้สถานะเอง + แก้ข้อมูลติดต่อ inline + ธงยังไม่อ่าน
revoke update on public.chat_customers from authenticated;
revoke update on public.chat_customers from anon;
grant update (stage, stage_manual, phone, trade_id, username, email, unread, updated_at)
  on public.chat_customers to authenticated;
-- หมายเหตุ: edge functions ใช้ service role จึงไม่กระทบ

-- ======================================================================
-- FILE: supabase-migration-chat-sync-config.sql
-- ======================================================================

-- เลือกได้ว่าเพจไหนจะซิงก์ (default ซิงก์)
alter table public.page_lead_config add column if not exists sync_enabled boolean not null default true;

-- ค่าตั้งค่าการซิงก์ (จำนวนคิว/จำนวนข้อความ/คีย์เวิร์ด converted/ความเข้มการจับไอดีเทรด)
-- เก็บใน settings เดิม key = 'chat_sync_config' (ไม่ต้องสร้างตารางใหม่)
insert into public.settings (key, value)
values ('chat_sync_config', '{"per_page":200,"messages":30,"strict_trade_id":true,"keywords":["เปิดบัญชีแล้ว","เปิดบัญชีเรียบร้อย","สมัครแล้ว","สมัครเรียบร้อย","เทรดแล้ว","โอนแล้ว","ฝากแล้ว","ยืนยันแล้ว","จ่ายแล้ว","ชำระแล้ว"]}'::jsonb)
on conflict (key) do nothing;

-- ======================================================================
-- FILE: supabase-migration-chat-sync-cron.sql
-- ======================================================================

-- ตั้งเวลาให้ sync-conversations ดึงแชทเข้ามาอัตโนมัติทุก 30 นาที
-- ทำหลัง deploy edge function "sync-conversations" และเปิด pg_cron + pg_net แล้ว
select cron.unschedule(jobid) from cron.job where jobname = 'chat-sync-every-30min';

select cron.schedule(
  'chat-sync-every-30min',
  '*/30 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/sync-conversations',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{}'::jsonb
  );
  $$
);

-- ถ้า project ยังไม่ได้ตั้ง Vault ให้ใช้แบบระบุค่าตรงแทน (แก้ 2 ค่าให้ตรงโปรเจกต์):
-- select cron.schedule('chat-sync-every-30min','*/30 * * * *', $$
--   select net.http_post(
--     url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/sync-conversations',
--     headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer YOUR-SERVICE-ROLE-KEY'),
--     body := '{}'::jsonb);
-- $$);

-- ======================================================================
-- FILE: supabase-migration-chat-translations.sql
-- ======================================================================

-- cache คำแปล (หน้าตอบแชท) — แปลข้อความเดิมครั้งเดียว จำไว้ ไม่แปลซ้ำทุกครั้งที่เปิดแชท (ประหยัดโทเคน)
-- คีย์ด้วย hash ของข้อความต้นฉบับ → ข้อความเดิม (แม้คนละลูกค้า) ใช้คำแปลเดิมได้เลย
create table if not exists public.chat_translations (
  hash text primary key,
  th text not null,
  lang text,
  created_at timestamptz not null default now()
);
alter table public.chat_translations enable row level security;
-- เขียน/อ่านผ่าน service role (edge function) เท่านั้น — ฝั่ง client ไม่ต้องแตะ

-- ======================================================================
-- FILE: supabase-migration-chat-unread.sql
-- ======================================================================

-- จุดแดง = "ยังไม่อ่าน" (มีข้อความใหม่ที่แอดมินยังไม่เปิดอ่าน) แทน "ยังไม่ตอบ"
alter table public.chat_customers add column if not exists unread boolean not null default false;
-- ตั้งค่าเริ่มต้น: ที่ยังไม่ได้ตอบอยู่ตอนนี้ ให้ถือว่ายังไม่อ่านไปก่อน
update public.chat_customers set unread = true where awaiting_reply = true and unread = false;
create index if not exists chat_customers_unread_idx on public.chat_customers (last_message_at desc) where unread;

-- ======================================================================
-- FILE: supabase-migration-chat-verify.sql
-- ======================================================================

-- Two-stage AI: โมเดลใหญ่ตรวจซ้ำคอนเวอร์ชั่น แล้ว "แช่แข็ง" ไม่ส่ง AI อีกเพื่อประหยัดโทเคน
alter table public.chat_customers add column if not exists verify_hash text;                       -- hash เนื้อแชทตอนโมเดลใหญ่ตรวจล่าสุด
alter table public.chat_customers add column if not exists ai_verified boolean not null default false; -- true = โมเดลใหญ่ยืนยัน converted จริง → รอบถัดไปไม่ส่ง AI อีก

-- ======================================================================
-- FILE: supabase-migration-comment-realtime.sql
-- ======================================================================

-- Metadata for real-time comments that can be attached to more than one ad.
alter table public.chat_customers
  add column if not exists comment_ad_ids jsonb not null default '[]'::jsonb,
  add column if not exists comment_ad_names jsonb not null default '[]'::jsonb,
  add column if not exists comment_is_ad boolean not null default false,
  add column if not exists comment_promoted_to_inbox boolean not null default false;

update public.chat_customers
set comment_is_ad = true
where source = 'comment' and entry_ad_id is not null and comment_is_ad = false;

create index if not exists chat_customers_realtime_comments_page_idx
  on public.chat_customers (page_id, last_message_at desc)
  where source = 'comment';

-- ======================================================================
-- FILE: supabase-migration-cron.sql
-- ======================================================================

-- ============================================================
-- ตั้งเวลาให้ monitor-ads ทำงานอัตโนมัติ (pg_cron + pg_net)
-- ทำหลังจาก deploy edge function "monitor-ads" เสร็จแล้วเท่านั้น
-- ไปที่ Database → Extensions → เปิดใช้งาน pg_cron และ pg_net ก่อน (ข้ามได้ถ้าเคยเปิดไว้แล้ว)
-- แล้วค่อยรันไฟล์นี้ใน SQL Editor
-- ============================================================

-- ยกเลิก cron job เดิมของฟังก์ชันนี้ก่อน (ถ้ามี) กันซ้ำซ้อนตอนรันไฟล์นี้ใหม่
select cron.unschedule(jobid)
from cron.job
where jobname = 'ai-ads-monitor-every-15min';

-- รันทุก 15 นาที — ตัวฟังก์ชัน monitor-ads เองจะเช็คเวลาที่เหมาะสมอีกที
-- (ปรับความถี่การ "ตัดสินใจ" จริงได้จากหน้าตั้งค่าในเว็บแอป โดยไม่ต้องมาแก้ cron นี้ซ้ำ
--  เพราะฟังก์ชันจะเทียบเวลาล่าสุดที่เช็คแต่ละแอดกับ monitor_interval_minutes เอง)
select cron.schedule(
  'ai-ads-monitor-every-15min',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/monitor-ads',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{}'::jsonb
  );
  $$
);

-- หมายเหตุ: วิธีข้างบนอ้างอิง Supabase Vault ซึ่งบางโปรเจกต์อาจยังไม่ได้ตั้งค่า
-- ถ้ารันแล้ว error เรื่อง vault.decrypted_secrets ไม่มีข้อมูล ให้ใช้วิธีง่ายกว่านี้แทน (แก้ 2 ค่าให้ตรงโปรเจกต์คุณ
-- แล้วรันแทนคำสั่ง cron.schedule ด้านบน):
--
-- select cron.schedule(
--   'ai-ads-monitor-every-15min',
--   '*/15 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/monitor-ads',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer YOUR-SERVICE-ROLE-KEY'
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );
--
-- เช็คว่าตั้งสำเร็จ:
-- select * from cron.job;
-- ดู log การรันย้อนหลัง:
-- select * from cron.job_run_details order by start_time desc limit 20;

-- ======================================================================
-- FILE: supabase-migration-device-id.sql
-- ======================================================================

-- ระบุ "เครื่อง" ที่ใช้งาน (นับได้ว่าเมลเดียวกันล็อกอินพร้อมกันกี่เครื่อง)
alter table public.activity_log add column if not exists device_id text;
create index if not exists activity_log_recent_idx on public.activity_log (created_at desc, email, device_id);

-- ======================================================================
-- FILE: supabase-migration-disable-monitor-cron.sql
-- ======================================================================

-- ปิด cron ตรวจโฆษณาอัตโนมัติ (monitor-ads) ทิ้งถาวร
-- เหตุผล: ตัวฟังก์ชัน monitor-ads ใส่ kill-switch no-op ไว้แล้ว (settings.monitor_ads_enabled)
--         แต่ cron ยังยิงทุก 15 นาทีตลอด 24 ชม. (96 ครั้ง/วัน) เข้าไปเจอ no-op แล้วออก = เปลือง edge invocation ฟรีๆ
-- ผลของสคริปต์นี้: ลบ job ออกจาก pg_cron + มาร์คปิดในตาราง scheduled_jobs (ถ้ามี)
-- เปิดกลับภายหลัง: รัน migration cron เดิมใหม่ (supabase-migration-cron.sql) แล้วตั้ง settings.monitor_ads_enabled=true

-- 1) ลบออกจาก pg_cron (กันชื่อซ้ำหลาย job)
select cron.unschedule(jobid) from cron.job where jobname = 'ai-ads-monitor-every-15min';

-- 2) มาร์คปิดในตารางคุมงาน (ไม่ให้ปุ่ม/หน้าตั้งค่าเผลอเปิดกลับ) — ข้ามเงียบถ้ายังไม่มีตารางนี้
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'scheduled_jobs') then
    update public.scheduled_jobs set enabled = false where jobname = 'ai-ads-monitor-every-15min';
  end if;
end $$;

-- ตรวจผล: ควรได้ 0 แถว = ไม่มี job นี้ใน cron แล้ว
select jobname, schedule, active from cron.job where jobname = 'ai-ads-monitor-every-15min';

-- ======================================================================
-- FILE: supabase-migration-entry-ad-name.sql
-- ======================================================================

-- เก็บ "ชื่อโฆษณา" ที่ resolve ได้จากหน้าตอบแชท (ad_id -> ad name ผ่าน Meta)
-- ใช้แสดงในคอลัมน์แหล่งที่มาของหน้าฐานข้อมูลลูกค้า (บรรทัดบน = ชื่อแอด, บรรทัดล่าง = ads id)
-- รันใน Supabase SQL Editor
alter table public.chat_customers add column if not exists entry_ad_name text;

-- เช็ค: select customer_name, entry_ad_id, entry_ad_name from public.chat_customers where entry_ad_id is not null limit 10;

-- ======================================================================
-- FILE: supabase-migration-ghost-protection.sql
-- ======================================================================

-- ============================================================
-- Migration: ป้องกัน "แชทผี" (ghost chats / ลีดขยะ)
-- รันหลัง supabase-schema.sql แล้ว: Supabase Dashboard → SQL Editor → New query → วางทั้งไฟล์ → Run
-- ============================================================

-- ---------- ad_content: คอลัมน์เก็บสถานะ/สัญญาณแชทผี ----------
alter table public.ad_content
  add column if not exists ghost_flagged boolean not null default false,
  -- ghost_flagged = ระบบสงสัยว่าเป็นแชทผี/ลีดขยะ รอแอดมินตัดสิน (โหมด alert ไม่หยุดเอง)
  add column if not exists ghost_reason text,
  add column if not exists ghost_checked_at timestamptz,
  add column if not exists conversations numeric,   -- จำนวนแชทที่เริ่ม (messaging conversations started)
  add column if not exists replies numeric,          -- จำนวนแชทที่มีการตอบกลับจริง (first reply)
  add column if not exists reply_rate numeric;        -- replies / conversations (ตัวชี้วัดแชทผี)

create index if not exists idx_ad_content_ghost on public.ad_content(ghost_flagged);

-- ---------- ค่าเริ่มต้นของฟีเจอร์ป้องกันแชทผี ----------
-- enabled: เปิด/ปิดทั้งฟีเจอร์
-- exclude_audience_network: ตอนลอนช์ให้ตัด Audience Network ออก (แหล่งแชทผี/มิสคลิกอันดับ 1)
-- min_conversations: ต้องมีแชทเริ่มอย่างน้อยกี่ครั้งก่อนถึงจะตัดสิน (กันตัวอย่างน้อยเกินไป)
-- min_reply_rate: ถ้าอัตราการตอบกลับต่ำกว่านี้ = สงสัยแชทผี
-- action: "alert" = แจ้งเตือนรออนุมัติ (ไม่หยุดเอง) | "auto_pause" = หยุดอัตโนมัติ
insert into public.settings (key, value) values
  ('ghost_protection', jsonb_build_object(
    'enabled', true,
    'exclude_audience_network', true,
    'min_conversations', 10,
    'min_reply_rate', 0.4,
    'action', 'alert'
  ))
on conflict (key) do nothing;

-- ======================================================================
-- FILE: supabase-migration-label-push-rework.sql
-- ======================================================================

-- ปรับตรรกะ "ติดป้ายสถานะบน Meta" + "AI ตรวจซ้ำ" (รันครั้งเดียวใน SQL editor)
-- ไม่มีคอลัมน์ใหม่ — แค่เคลียร์/ปรับข้อมูลเดิมให้เข้ากับตรรกะใหม่

-- 1) ล็อกสถานะระดับคอนเวอร์ชั่น: ไม่ต้องจัด/ตรวจซ้ำอีก (เคลียร์ธงที่ค้างจากตรรกะเก่า)
--    ทำให้ตัวเลข "รอตรวจซ้ำ" ไม่ค้างเพราะแถว converted เดิม
update public.chat_customers
   set needs_verify = false, needs_ai = false
 where stage in ('converted', 'account_opened')
   and (needs_verify is true or needs_ai is true);

-- 2) (ไม่บังคับ) ทำให้ลูกค้าที่ "สร้างคอนเวอร์ชั่น/เปิดบัญชี" อยู่แล้ว ส่งป้ายได้
--    ตรรกะใหม่ยิงป้ายเฉพาะ classified_by = 'ai-verify' หรือ ตั้งเอง (stage_manual)
--    ถ้าต้องการให้คอนเวอร์ชั่นเดิม (ที่ได้ข้อมูลครบ) ถือว่า "ยืนยันแล้ว" และส่งป้ายได้ทันที
--    ปลดคอมเมนต์บล็อกด้านล่างแล้วรัน:
-- update public.chat_customers
--    set classified_by = 'ai-verify'
--  where stage in ('converted', 'account_opened')
--    and stage_manual is null
--    and classified_by in ('ai', 'rule', 'pending')
--    and (phone is not null or trade_id is not null or username is not null);

-- ======================================================================
-- FILE: supabase-migration-label-push.sql
-- ======================================================================

-- จำว่าติดป้ายสถานะอะไรไปแล้วบ้างบน Meta — ใช้กับปุ่ม "ส่งสถานะไป Meta" (ติดป้ายทั้งหมด)
-- เดิมฟังก์ชันเลือกแถวแบบ limit เฉยๆ ไม่มีการจำ กดซ้ำ = ทำ 500 รายเดิมวนไปเรื่อยๆ ไม่มีวันครบ 4,000+ ราย
-- มีคอลัมน์นี้แล้ว: เลือกเฉพาะรายที่ "ป้ายบน Meta ยังไม่ตรงกับสถานะปัจจุบัน" → ทำต่อจากที่ค้างได้ และไม่ยิงซ้ำฟรี
alter table public.chat_customers add column if not exists label_push_stage text;        -- สถานะที่ติดป้ายไปล่าสุด
alter table public.chat_customers add column if not exists label_push_at timestamptz;    -- เวลาที่ติดป้ายล่าสุด
alter table public.chat_customers add column if not exists label_push_error text;        -- ข้อความ error ถ้าติดไม่สำเร็จ
-- ตัวนับความพยายาม — กันแถวที่ติดป้ายไม่สำเร็จซ้ำๆ วนกลับมาบล็อกคิวไม่จบ (รีเซ็ตเมื่อสำเร็จ)
alter table public.chat_customers add column if not exists label_push_attempts int not null default 0;

-- index บางส่วน: หาแถวที่ยังต้องติดป้ายได้เร็ว (ป้ายไม่ตรงสถานะ)
create index if not exists chat_customers_label_pending_idx
  on public.chat_customers (last_message_at desc)
  where psid is not null;

-- ======================================================================
-- FILE: supabase-migration-lead-push.sql
-- ======================================================================

-- ติดตามการส่งสถานะไป Meta (Conversion Leads) — กันส่งซ้ำ + retry เฉพาะที่ล้มเหลว
alter table public.chat_customers add column if not exists meta_push_status text;     -- 'success' | 'failed'
alter table public.chat_customers add column if not exists meta_push_stage  text;     -- สถานะที่ส่งไปครั้งล่าสุด
alter table public.chat_customers add column if not exists meta_push_error  text;     -- ข้อความ error ถ้าไม่สำเร็จ
alter table public.chat_customers add column if not exists meta_push_at     timestamptz;

create index if not exists chat_customers_push_idx on public.chat_customers (meta_push_status);

-- Dataset ID เก็บใน settings.chat_sync_config.meta_dataset_id (ตั้งในหน้าตั้งค่าการซิงก์แชท)

-- ======================================================================
-- FILE: supabase-migration-leaderboard-realtime.sql
-- ======================================================================

-- กระดานแต้ม (Leaderboard): ให้ reply_stats ส่ง realtime เพื่ออัปเดตอันดับสด
-- รันครั้งเดียวใน Supabase SQL editor
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reply_stats'
  ) then
    alter publication supabase_realtime add table public.reply_stats;
  end if;
end $$;

-- ค่าเริ่มต้นการตั้งค่า (เปิดให้ทุกคนเห็น, นับทุกเพจ) — แอดมินแก้ได้ที่หน้าตั้งค่า
insert into public.settings (key, value, updated_at)
values ('leaderboard', '{"enabled": true, "emails": [], "pages": []}'::jsonb, now())
on conflict (key) do nothing;

-- ======================================================================
-- FILE: supabase-migration-manual-lead-data.sql
-- ======================================================================

-- แอดมินป้อนข้อมูลลูกค้าเอง (ไอดีเทรด/username/เบอร์/อีเมล) จากหน้าตอบแชท
-- มาร์คว่า "ป้อนโดยแอดมิน" + ใครป้อน + เมื่อไหร่ · AI/sync/webhook ต้องไม่แก้ทับข้อมูลชุดนี้
alter table public.chat_customers add column if not exists manual_data boolean not null default false;  -- true = ข้อมูลติดต่อถูกแอดมินป้อนเอง (ล็อก ไม่ให้ AI แก้)
alter table public.chat_customers add column if not exists manual_data_by text;                          -- อีเมลแอดมินที่ป้อน
alter table public.chat_customers add column if not exists manual_data_at timestamptz;                   -- เวลาที่ป้อน

-- หมายเหตุ: การตั้ง manual_data/manual_data_by ทำผ่าน service role (edge function save-lead-fields) เท่านั้น
-- client อ่านได้ (โชว์ในหน้าฐานข้อมูล) แต่แก้ไม่ได้ (ไม่อยู่ใน grant update ของ chat-rls-columns) กันปลอมชื่อผู้ป้อน

-- ======================================================================
-- FILE: supabase-migration-page-dataset.sql
-- ======================================================================

-- Dataset ID ของ Conversion Leads "แยกตามเพจ"
-- เอกสาร Meta ระบุชัดว่า 1 เพจผูกได้กับ 1 ชุดข้อมูลเท่านั้น (one dataset per page)
-- ของเดิมเก็บ dataset เดียวรวมทุกเพจใน settings.chat_sync_config.meta_dataset_id ซึ่งผิดโครงสร้าง
-- เมื่อมีหลายเพจ: ส่ง event ของเพจ A เข้า dataset ของเพจ B → Meta ปฏิเสธ หรือระบุที่มาผิด
--
-- ดึงค่านี้อัตโนมัติได้จากปุ่ม "ดึง Dataset ของทุกเพจ" ในหน้าตั้งค่า (เรียก POST /{page_id}/dataset)
alter table public.page_lead_config add column if not exists dataset_id text;

-- เก็บผลการส่งไว้ดูย้อนหลังได้ว่าเพจไหนตั้งค่าครบแล้ว
comment on column public.page_lead_config.dataset_id is 'Dataset ID ของ Conversion Leads สำหรับเพจนี้ (1 เพจ = 1 dataset ตามข้อกำหนด Meta)';

-- ======================================================================
-- FILE: supabase-migration-page-logos.sql
-- ======================================================================

-- ================================================================
-- เก็บ "โลโก้เพจ" ไว้ในระบบเราเอง — ดึงจาก Meta ครั้งเดียว แล้วเก็บรูปลง Storage + URL ลง DB
-- หลังจากนั้นแอปใช้ URL จาก DB (Supabase Storage) ตลอด ไม่ต้องยิง Meta อีก (เสถียร ไม่หลุด)
-- รันใน Supabase SQL Editor
-- ================================================================

-- (1) คอลัมน์เก็บ URL โลโก้ + เวลาที่อัปเดตล่าสุด (ไว้เช็ครีเฟรชเป็นระยะ)
alter table public.page_lead_config add column if not exists picture_url text;
alter table public.page_lead_config add column if not exists picture_updated_at timestamptz;

-- (2) bucket เก็บไฟล์โลโก้เพจ (public = อ่านได้เลย ไม่ต้องเซ็นชื่อ URL)
insert into storage.buckets (id, name, public)
values ('page-logos', 'page-logos', true)
on conflict (id) do update set public = true;

-- หมายเหตุ: การเขียนไฟล์ทำผ่าน edge function (service role) ซึ่ง bypass RLS อยู่แล้ว
-- อ่านเป็น public เพราะ bucket public — ไม่ต้องตั้ง policy เพิ่ม

-- ======================================================================
-- FILE: supabase-migration-perms-nickname.sql
-- ======================================================================

-- เพิ่มชื่อเล่น/ชื่อจำง่ายให้แต่ละผู้ใช้ (ไว้กันสับสนว่าเมลไหนของใคร)
alter table public.user_permissions add column if not exists nickname text;

-- ======================================================================
-- FILE: supabase-migration-perms-settings.sql
-- ======================================================================

-- ขยายสิทธิ์เพิ่ม: เลือกหัวข้อย่อยในหน้า "ตั้งค่า" ที่เข้าถึงได้ต่อผู้ใช้
alter table public.user_permissions add column if not exists allowed_settings jsonb not null default '[]'::jsonb;  -- คีย์หัวข้อตั้งค่า เช่น ["chat","synccfg"] (ว่าง = ไม่มีหัวข้อ)

-- ======================================================================
-- FILE: supabase-migration-perms-tabs-pages.sql
-- ======================================================================

-- ขยายสิทธิ์: เลือกเมนูที่เข้าถึงได้ + เพจที่เข้าถึงได้ (ตอบแชท) ต่อผู้ใช้
alter table public.user_permissions add column if not exists allowed_tabs jsonb not null default '[]'::jsonb;   -- คีย์เมนู เช่น ["inbox","customerdb"]  (ว่าง = ไม่มีสิทธิ์)
alter table public.user_permissions add column if not exists allowed_pages jsonb not null default '[]'::jsonb;  -- page_id ที่เข้าถึงได้ (ว่าง = ไม่เห็นเพจ)

-- ======================================================================
-- FILE: supabase-migration-prefetch-cron.sql
-- ======================================================================

-- ตั้ง cron ให้ prefetch-insights ดึงรีพอร์ต ads ล่วงหน้ามา cache
-- ต้องเปิด pg_cron + pg_net และตั้ง Vault (project_url, service_role_key) ก่อน — เหมือน cron อื่นในระบบ
-- แก้ URL/KEY ให้ตรงโปรเจกต์ถ้าไม่ได้ใช้ Vault (ดูตัวอย่างใน supabase-migration-cron.sql)

-- 1) SEED ทุกวันตี 1 (เวลาไทย = 18:00 UTC ของวันก่อนหน้า) — สร้างคิวงานใหม่จากที่เลือกไว้
select cron.unschedule(jobid) from cron.job where jobname = 'insights-prefetch-seed';
select cron.schedule('insights-prefetch-seed', '0 18 * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/prefetch-insights',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
    body := '{"seed":true}'::jsonb
  );
$$);

-- 2) DRAIN ทุก 15 นาที — ทยอยดึงจากคิวทีละก้อน (เช็ค rate guard เอง ใกล้เต็มก็พัก)
select cron.unschedule(jobid) from cron.job where jobname = 'insights-prefetch-drain';
select cron.schedule('insights-prefetch-drain', '*/15 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/prefetch-insights',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
    body := '{}'::jsonb
  );
$$);

-- เช็ค: select jobname, schedule from cron.job;
-- ปิดชั่วคราว: select cron.unschedule('insights-prefetch-seed'); select cron.unschedule('insights-prefetch-drain');

-- ======================================================================
-- FILE: supabase-migration-push-dedupe.sql
-- ======================================================================

-- ================================================================
-- ลดจำนวน push_subscriptions ที่งอกซ้ำ/ตายค้าง (เช่น 37 แถวต่อ 1 เมล ทั้งที่มีไม่กี่เครื่อง)
-- สาเหตุ: ทุกครั้งที่ endpoint หมุน/ติดตั้งใหม่ = แถวใหม่ ส่วนแถวเก่าลบเฉพาะตอนยิงเจอ 410
-- แก้: (1) เพิ่ม device_id เพื่อผูก "1 เครื่อง = 1 แถว" ในอนาคต  (2) ลบแถวตายค้างทิ้งครั้งเดียว
-- รันใน Supabase SQL Editor
-- ================================================================

-- (1) เพิ่มคอลัมน์ device_id (แอปส่ง getDeviceId() มาตอน subscribe → server ลบ endpoint เก่าของเครื่องเดียวกันให้)
alter table public.push_subscriptions add column if not exists device_id text;
create index if not exists push_subs_email_device_idx on public.push_subscriptions (email, device_id);

-- ================================================================
-- ลำดับการทำให้ตัวเลขลดลงจริง (ทำตามนี้):
--   ขั้น 1) deploy send-push เวอร์ชันใหม่ + build/deploy หน้าเว็บ (โค้ดที่ส่ง device_id)
--   ขั้น 2) รัน (1) ด้านบน (เพิ่มคอลัมน์ device_id) — ทำก่อน
--   ขั้น 3) เปิดแอป 1 รอบ "บนทุกเครื่องจริง" ที่ยังใช้อยู่
--            → แถวปัจจุบันของแต่ละเครื่องจะได้ device_id ติดไว้ (แถวเก่าที่ตายยังเป็น NULL)
--   ขั้น 4) รัน (2) ด้านล่าง — ลบแถวเก่าทั้งหมดที่ device_id ยังว่าง (= ของตายที่สะสมมา)
-- ================================================================

-- (2) ล้างของตายค้าง: ลบแถวที่ยังไม่มี device_id (แถวเก่าก่อนอัปเดตนี้)
--     ⚠️ ต้องทำ "หลัง" เปิดแอปบนทุกเครื่องจริงแล้ว (ขั้น 3) ไม่งั้นเครื่องจริงที่ยังไม่เปิดจะโดนลบไปด้วย
--        (ถ้าโดนลบก็แค่ต้องเปิดแอปใหม่ 1 ครั้งให้ subscribe ใหม่)
delete from public.push_subscriptions where device_id is null;

-- ตรวจผล: เหลือกี่แถวต่อเมล (ควรใกล้เคียงจำนวนเครื่องจริง)
select email, count(*) as devices from public.push_subscriptions group by email order by devices desc;

-- ======================================================================
-- FILE: supabase-migration-push-notify-new.sql
-- ======================================================================

-- เปิด/ปิด "เตือนทุกข้อความใหม่ทันที" (เหมือน Messenger) ต่อเครื่อง/subscription
-- true = เด้งทุกครั้งที่ลูกค้าทัก ; false = เตือนเฉพาะแชทค้างเกินเกณฑ์ (cron)
alter table public.push_subscriptions add column if not exists notify_new boolean not null default true;

-- ======================================================================
-- FILE: supabase-migration-push-subscriptions.sql
-- ======================================================================

-- Web Push: เก็บ subscription ของแต่ละเครื่อง/เบราว์เซอร์ ผูกกับอีเมลผู้ใช้
-- 1 คนมีได้หลายเครื่อง (คอม + มือถือ) → คีย์ที่ endpoint (ไม่ซ้ำต่อ subscription)
create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  email text not null,                 -- ผู้ใช้ที่เป็นเจ้าของ subscription นี้
  endpoint text not null unique,       -- URL ของ push service (unique ต่อ subscription)
  p256dh text not null,                -- กุญแจเข้ารหัสของ subscription
  auth text not null,
  pages jsonb not null default '[]'::jsonb,  -- เพจที่เครื่องนี้อยากรับแจ้งเตือน (ว่าง = ตามสิทธิ์ผู้ใช้)
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,              -- ส่งสำเร็จล่าสุด (ไว้ดูว่ายัง active ไหม)
  updated_at timestamptz not null default now()
);
create index if not exists push_subs_email_idx on public.push_subscriptions (email);

-- อ่าน/เขียนผ่าน edge function (service role) เท่านั้น
alter table public.push_subscriptions enable row level security;

-- กันส่งแจ้งเตือนซ้ำ: จำว่าเคยส่งแชทค้างรายไหนไปแล้วเมื่อไหร่
create table if not exists public.push_sent_log (
  conversation_id text not null,
  endpoint text not null,
  sent_at timestamptz not null default now(),
  primary key (conversation_id, endpoint)
);
alter table public.push_sent_log enable row level security;

-- ลงทะเบียนงาน cron: เช็คแชทค้างแล้วส่ง push ทุก 2 นาที (เบามาก ไม่เรียก Meta/AI)
insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled)
values ('pushcheck', 'push-overdue-2min', 'ส่งแจ้งเตือนแชทค้าง (Push)',
        'เช็คแชทค้างอ่านเกินเกณฑ์ แล้วส่ง Web Push ไปเครื่องพนักงาน แม้ปิดแท็บแอปไปแล้ว',
        'send-push', '*/2 * * * *', true)
on conflict (key) do nothing;

-- ======================================================================
-- FILE: supabase-migration-read-at.sql
-- ======================================================================

-- เวลาที่แอดมิน "อ่านในแอป" ล่าสุด — ใช้กัน unread_count ของ Meta เขียนทับสถานะอ่านกลับ
-- กติกา: unread จะกลับมาเป็น true ได้ก็ต่อเมื่อมีข้อความใหม่กว่าเวลาที่อ่าน (last_message_at > read_at)
alter table public.chat_customers add column if not exists read_at timestamptz;

-- ======================================================================
-- FILE: supabase-migration-realtime-replica-identity.sql
-- ======================================================================

-- ================================================================
-- แก้: พนักงาน (analyze_only) ไม่ได้รับ event เรียลไทม์ตอน UPDATE แต่ admin ได้
-- สาเหตุ: RLS ของพนักงานต้องเช็ค page_id ของแถว แต่ REPLICA IDENTITY เป็น default (แค่ PK)
--   → ตอน UPDATE "แถวเก่า" ใน WAL ไม่มี page_id → Realtime เช็ค RLS ของพนักงานไม่ผ่าน → ไม่ส่ง event
--   admin ผ่านด้วย app_is_admin() (ไม่ต้องใช้ page_id) จึงยังได้เรียลไทม์ปกติ
-- วิธีแก้: ตั้ง REPLICA IDENTITY FULL ให้ WAL ใส่ทุกคอลัมน์ (รวม page_id) เวลาส่งการเปลี่ยนแปลง
-- ================================================================

alter table public.chat_customers replica identity full;

-- (ถ้าใช้เรียลไทม์กับตารางอื่นที่มี RLS อ้างอิงคอลัมน์ที่ไม่ใช่ PK ก็ควรตั้งเช่นกัน เช่น)
-- alter table public.reply_stats replica identity full;

-- ตรวจผล: relreplident ควรเป็น 'f' (full)  [d=default, f=full]
select relname, relreplident
from pg_class
where relname = 'chat_customers';

-- ======================================================================
-- FILE: supabase-migration-realtime.sql
-- ======================================================================

-- เปิด Realtime ให้ตาราง chat_customers → หน้า "ตอบแชท" เด้งทันทีเมื่อมีข้อความใหม่ (ไม่ต้อง poll)
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_customers'
  ) then
    alter publication supabase_realtime add table public.chat_customers;
  end if;
end $$;

-- ======================================================================
-- FILE: supabase-migration-reply-stats-closing.sql
-- ======================================================================

-- แยก "ลูกค้าปิดบทสนทนาเอง" ออกจาก "ยังไม่ตอบ"
-- ปัญหา: ลูกค้าพิมพ์ "ขอบคุณครับ" หรือกดไลก์เป็นข้อความสุดท้ายแล้วแอดมินไม่ตอบ (ซึ่งถูกต้องแล้ว)
--        ระบบเดิมนับเป็น "ยังไม่ตอบ" ค้างตลอดไป → ตัวเลขดูแย่เกินจริงและโทษพนักงานผิด
alter table public.reply_stats add column if not exists is_closing boolean not null default false;

comment on column public.reply_stats.is_closing is 'true = ข้อความสุดท้ายเป็นการปิดบทสนทนาของลูกค้าเอง (ขอบคุณ/ไลก์/สติกเกอร์) ไม่นับเป็นค้างตอบ';

-- คำที่ถือว่า "ปิดบทสนทนา" — แก้ได้ในหน้าสถิติการตอบแชท
-- ครอบคลุมไทย/อังกฤษ/ตากาล็อก/อินโดฯ ตามภาษาลูกค้าที่เพจรับจริง
update public.settings
set value = value || jsonb_build_object('closing_words', to_jsonb(array[
  'ขอบคุณ','ขอบคุณครับ','ขอบคุณค่ะ','ขอบใจ','ครับ','ค่ะ','คับ','จ้า','โอเค','ตกลง','รับทราบ','ได้ครับ','ได้ค่ะ','เข้าใจแล้ว','ไว้ติดต่อใหม่',
  'thank','thanks','thank you','tq','ok','okay','noted','got it','alright','sure',
  'salamat','sige','ok po','opo','thank you po','salamat po',
  'terima kasih','makasih','oke','baik','siap',
  'cảm ơn','ok ạ'
]::text[]))
where key = 'office_hours';

-- ======================================================================
-- FILE: supabase-migration-reply-stats-read.sql
-- ======================================================================

-- สถิติ "การอ่าน" เพิ่มจากสถิติ "การตอบ"
-- อ่านช้า = ลูกค้าทักแล้วกว่าจะมีคนเปิดอ่านใช้เวลานาน (คนละเรื่องกับตอบช้า — อ่านแล้วอาจยังไม่ตอบ)
-- ยังไม่อ่าน = ยังไม่มีใครเปิดดูเลย
alter table public.reply_stats add column if not exists read_at timestamptz;      -- เวลาที่เปิดอ่านรอบนี้ (null = ยังไม่อ่าน/ไม่ทราบ)
alter table public.reply_stats add column if not exists is_unread boolean not null default false;  -- รอบล่าสุดที่ยังไม่ถูกอ่าน

comment on column public.reply_stats.read_at is 'เวลาที่เปิดอ่านข้อความรอบนี้ — จับคู่จาก chat_customers.read_at ที่ตกอยู่ในช่วงของรอบนี้';
comment on column public.reply_stats.is_unread is 'true = รอบล่าสุดของแชทที่ยังไม่มีใครเปิดอ่าน (สถานะปัจจุบัน)';

-- ======================================================================
-- FILE: supabase-migration-reply-stats-v2.sql
-- ======================================================================

-- สถิติการตอบแชท v2 — คำนวณจาก "บทสนทนาจริง" แทนการบันทึกเฉพาะตอนกดส่งในแอป
-- ปัญหาเดิม: บันทึกเฉพาะตอนแอดมินกดส่งผ่านเว็บแอป ถ้าพนักงานตอบจากกล่องข้อความเพจโดยตรง สถิติจะไม่ขึ้นเลย
-- แก้: มี job ไล่อ่าน transcript ใน chat_customers (ซึ่งมีทั้งข้อความลูกค้าและข้อความที่ตอบจากเพจผ่าน webhook echo)
--      แล้วสรุปเป็น "รอบการรอ" (ลูกค้าทัก → แอดมินตอบครั้งแรก) เก็บลงตารางนี้

-- 1) รอบที่ยัง "ไม่มีใครตอบ" ต้องเก็บได้ด้วย (ใช้นับจำนวนการแจ้งเตือนที่ค้าง)
alter table public.reply_stats alter column replied_at drop not null;

-- 2) คีย์กันซ้ำ — รันสรุปกี่รอบก็ไม่เกิดแถวซ้ำ (1 รอบการรอ = 1 แถว)
alter table public.reply_stats add column if not exists round_key text;
alter table public.reply_stats add column if not exists source text;        -- app | page | unanswered
alter table public.reply_stats add column if not exists replied_by text;    -- อีเมลคนตอบ (ถ้าตอบผ่านแอป) — ตอบจากเพจจะว่าง

-- เติมคีย์ให้แถวเดิมที่บันทึกไว้ตอนกดส่งในแอป (กันซ้ำกับรอบที่ job จะสรุปมาทีหลัง)
update public.reply_stats
set round_key = conversation_id || '|' || (extract(epoch from msg_at) * 1000)::bigint::text,
    source = coalesce(source, 'app'),
    replied_by = coalesce(replied_by, email)
where round_key is null and conversation_id is not null and msg_at is not null;

-- unique index ต้อง "ไม่มีเงื่อนไข where" — ไม่งั้น upsert (ON CONFLICT (round_key)) ใช้ไม่ได้
-- Postgres จะบอกว่า "there is no unique or exclusion constraint matching the ON CONFLICT specification"
-- (ค่า null ซ้ำกันได้อยู่แล้วใน unique index ปกติ แถวเก่าที่ยังไม่มี round_key จึงไม่มีปัญหา)
drop index if exists reply_stats_round_uk;
create unique index if not exists reply_stats_round_uk on public.reply_stats (round_key);
create index if not exists reply_stats_page_day_idx on public.reply_stats (page_id, msg_at desc);

comment on column public.reply_stats.round_key is 'conversation_id|epoch_ms ของข้อความลูกค้าที่เริ่มรอ — กันบันทึกซ้ำเมื่อรัน job สรุปหลายรอบ';
comment on column public.reply_stats.source is 'app = ตอบผ่านเว็บแอป, page = ตอบจากกล่องข้อความเพจ, unanswered = ยังไม่มีใครตอบ';

-- ลงทะเบียนงานอัตโนมัติ: สรุปสถิติจากบทสนทนาทุกชั่วโมง (ไม่เรียก Meta/AI จึงเบามาก)
-- เปิด/ปิดและปรับเวลาได้ที่ ตั้งค่า → งานอัตโนมัติ (ตั้งเวลา)
insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled)
values ('replystats', 'reply-stats-hourly', 'สรุปสถิติการตอบแชท',
        'อ่านบทสนทนาจริงแล้วสรุปเวลาตอบรายเพจ/รายวัน — ครอบคลุมทั้งที่ตอบผ่านแอปและที่ตอบจากกล่องข้อความเพจ',
        'rebuild-reply-stats', '5 * * * *', true)
on conflict (key) do nothing;

-- ======================================================================
-- FILE: supabase-migration-reply-stats.sql
-- ======================================================================

-- สถิติการตอบแชท: บันทึก 1 แถวต่อ "การตอบครั้งแรกของรอบรอ" (ลูกค้าทัก → แอดมินตอบ)
create table if not exists public.reply_stats (
  id bigint generated always as identity primary key,
  email text,                      -- แอดมินที่ตอบ (จากปุ่มส่งในแอป)
  page_id text,
  page_name text,
  conversation_id text,
  customer_name text,
  msg_at timestamptz,              -- เวลาข้อความลูกค้า (จุดเริ่มรอ)
  replied_at timestamptz not null, -- เวลาที่แอดมินตอบ
  response_ms bigint,              -- เวลารอจริงแบบดิบ (ms) — ตัวเลขตามเวลาทำการคำนวณตอนดูรายงาน
  created_at timestamptz not null default now()
);
create index if not exists reply_stats_time_idx on public.reply_stats (replied_at desc);
create index if not exists reply_stats_email_idx on public.reply_stats (email, page_id);

-- อ่าน/เขียนผ่าน edge function (service role) เท่านั้น
alter table public.reply_stats enable row level security;

-- ค่าเริ่มต้นเวลาทำการ (แก้ได้ในหน้า "สถิติการตอบแชท")
insert into public.settings (key, value)
values ('office_hours', '{"days":[1,2,3,4,5],"open":"09:00","close":"17:00","break_start":"12:00","break_end":"13:00","slow_min":5}'::jsonb)
on conflict (key) do nothing;

-- ======================================================================
-- FILE: supabase-migration-saved-replies.sql
-- ======================================================================

-- ข้อความบันทึกไว้ (canned replies) ที่ทำในแอปเราเอง — ใช้แทน Saved Replies ของ Meta ที่ปิด API แล้ว
create table if not exists public.saved_replies (
  id uuid primary key default gen_random_uuid(),
  page_id text,                          -- null = ใช้ได้ทุกเพจ
  title text,
  message text not null default '',
  image_url text,                        -- รูปแนบ (เก็บใน storage chat-media)
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.saved_replies enable row level security;
drop policy if exists "rw saved_replies" on public.saved_replies;
create policy "rw saved_replies" on public.saved_replies for all
  using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ======================================================================
-- FILE: supabase-migration-scheduled-jobs.sql
-- ======================================================================

-- จัดการงานอัตโนมัติ (cron) ผ่านแอปได้
-- ต้องเปิด extension pg_cron + pg_net ก่อน (ปกติเปิดไว้แล้วถ้าใช้ cron อยู่)

-- ตารางเก็บ "งาน" พร้อมชื่อ/คำอธิบายอ่านง่าย + ความถี่ + เปิด/ปิด
create table if not exists public.scheduled_jobs (
  key text primary key,          -- รหัสภายใน
  jobname text not null,          -- ชื่อ job ใน pg_cron
  label text not null,            -- ชื่อไทยอ่านง่าย
  description text,               -- อธิบายว่าใช้ทำอะไร
  function_name text not null,    -- edge function ที่จะเรียก
  cron_expr text not null default '0 */2 * * *',
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.scheduled_jobs enable row level security; -- อ่าน/เขียนผ่าน edge function (service role) เท่านั้น

insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled) values
  ('monitor',  'ai-ads-monitor-every-15min', 'ตรวจโฆษณาอัตโนมัติ', 'เช็คผลโฆษณาเป็นรอบ แล้ว auto-pause แอดที่ผลแย่/แชทผี ตามเกณฑ์ในหน้าตั้งค่า', 'monitor-ads', '*/30 * * * *', true),
  ('chatsync', 'chat-sync-every-30min',      'ดึงแชทลูกค้า',        'ดึงแชท Messenger เข้ามาอัปเดต + ติดสถานะลูกค้าอัตโนมัติ',                 'sync-conversations', '0 */2 * * *', true)
on conflict (key) do nothing;

-- ตั้ง/ยกเลิก cron job (SECURITY DEFINER เพื่อเข้าถึง schema cron ได้)
create or replace function public.app_set_cron(p_jobname text, p_schedule text, p_command text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, cron as $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = p_jobname; -- ลบของเดิมกันซ้ำ
  if p_enabled then
    perform cron.schedule(p_jobname, p_schedule, p_command);
  end if;
end; $$;

-- อ่านสถานะจริงจาก pg_cron + การรันล่าสุด
create or replace function public.app_list_cron()
returns table(jobname text, schedule text, active boolean, last_status text, last_run timestamptz)
language sql security definer set search_path = public, cron as $$
  select j.jobname, j.schedule, j.active,
    (select d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1),
    (select d.start_time from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1)
  from cron.job j;
$$;

grant execute on function public.app_set_cron(text, text, text, boolean) to service_role;
grant execute on function public.app_list_cron() to service_role;

-- ======================================================================
-- FILE: supabase-migration-split-copy-image.sql
-- ======================================================================

-- ============================================================
-- Migration: แยก copy กับรูปออกจากกัน + รองรับเลือกหลายคู่ตอนลอนช์
-- รันหลังจาก supabase-schema.sql แล้วเท่านั้น (ต้องมีตาราง ad_content เดิมอยู่ก่อน)
-- ไปที่ Supabase Dashboard → SQL Editor → New query → วางทั้งไฟล์ → Run
-- ============================================================

-- ---------- ad_copies (ข้อความโฆษณาแต่ละเวอร์ชัน — แยกจากรูปแล้ว) ----------
create table if not exists public.ad_copies (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  product text,
  headline text,
  primary_text text,
  description text,
  cta text,
  status text not null default 'pending_approval',
  -- pending_approval | used | rejected  (used = ถูกจับคู่ไปลอนช์แล้วอย่างน้อย 1 ครั้ง ยังใช้ซ้ำได้)
  ai_score numeric,
  ai_rationale text,
  scored_at timestamptz,
  generated_by_model text -- 'claude' | 'openai'
);

alter table public.ad_copies enable row level security;

create policy "ad_copies: authenticated full access"
  on public.ad_copies for all
  to authenticated using (true) with check (true);

create index if not exists idx_ad_copies_status on public.ad_copies(status);

-- ---------- ad_images (รูปโฆษณาแต่ละเวอร์ชัน — แยกจาก copy แล้ว) ----------
create table if not exists public.ad_images (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  image_prompt text,
  image_url text,
  status text not null default 'pending_approval',
  -- pending_approval | used | rejected
  ai_score numeric,
  ai_rationale text,
  scored_at timestamptz,
  generated_by_model text -- 'gpt-image-1' | 'gpt-image-2'
);

alter table public.ad_images enable row level security;

create policy "ad_images: authenticated full access"
  on public.ad_images for all
  to authenticated using (true) with check (true);

create index if not exists idx_ad_images_status on public.ad_images(status);

-- ---------- ad_content: เปลี่ยนบทบาทจาก "1 copy+1 รูปที่รออนุมัติ" เป็น "แคมเปญที่ถูกลอนช์จริงแล้ว" ----------
-- แถวใหม่ในตารางนี้จะถูกสร้างตอนกด "ยืนยันลอนช์" เท่านั้น (หลังจับคู่ copy+image เสร็จ)
-- คอลัมน์เดิม headline/primary_text/description/cta/image_url ยังคงอยู่ไว้เป็น "สำเนา ณ ตอนลอนช์"
-- (กัน AI ไปแก้/ลบ copy หรือ image ต้นทางทีหลังแล้วกระทบแคมเปญที่ยิงไปแล้ว)
alter table public.ad_content
  add column if not exists copy_id uuid references public.ad_copies(id),
  add column if not exists image_id uuid references public.ad_images(id),
  add column if not exists launch_group_id uuid,
  -- launch_group_id: กลุ่มของการกดลอนช์ครั้งเดียวกัน (แอดมินเลือกหลายคู่พร้อมกันได้)
  -- ใช้แยกว่าแถวไหนมาจากการกดปุ่มเดียวกัน เผื่อดูย้อนหลังหรือยกเลิกทั้งกลุ่ม
  add column if not exists launch_mode text;
  -- 'separate_campaigns' | 'single_campaign_multi_ad'

create index if not exists idx_ad_content_launch_group on public.ad_content(launch_group_id);

-- ---------- ai_pairing_suggestions (เก็บคำแนะนำการจับคู่ + โหมดแคมเปญจาก AI ไว้ตรวจสอบย้อนหลัง) ----------
create table if not exists public.ai_pairing_suggestions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  requested_by uuid references auth.users(id),
  input_copy_ids uuid[],
  input_image_ids uuid[],
  suggested_pairs jsonb, -- [{copy_id, image_id, reason}]
  suggested_mode text, -- 'separate_campaigns' | 'single_campaign_multi_ad'
  mode_rationale text,
  model_used text
);

alter table public.ai_pairing_suggestions enable row level security;

create policy "ai_pairing_suggestions: authenticated full access"
  on public.ai_pairing_suggestions for all
  to authenticated using (true) with check (true);

-- ---------- หมายเหตุการย้ายข้อมูลเดิม ----------
-- ถ้ามีแถวเก่าใน ad_content ที่ยังเป็น pending_approval (สร้างจากระบบเวอร์ชันก่อนแก้ครั้งนี้)
-- แถวเหล่านั้นจะไม่ถูกย้ายเข้า ad_copies/ad_images อัตโนมัติ เพราะโครงสร้างข้อมูลเปลี่ยนความหมายไปแล้ว
-- แนะนำให้ปฏิเสธ (reject) หรือจัดการแถว pending เดิมให้เสร็จก่อนอัปเดตเว็บแอปเป็นเวอร์ชันใหม่
-- แถวที่เคย active/paused_auto/paused_manual ไปแล้ว ไม่กระทบ ยังอยู่ครบและแสดงในแท็บ "แคมเปญ" ตามปกติ

-- ======================================================================
-- FILE: supabase-migration-trade-id-cache.sql
-- ======================================================================

-- cache ผลเช็คไอดีเทรด — ลดการยิง external (api.trdapi.com / ai.traderider.com) ซ้ำ
-- ผล "ผ่าน" เก็บถาวร (ไอดีที่ผ่านแล้วผ่านตลอด) · ผล "ไม่ผ่าน" ฝั่ง edge จะใช้ TTL สั้น (เผื่อลูกค้าเพิ่งสมัคร)
-- อ่าน/เขียนผ่าน edge function (service role) เท่านั้น
create table if not exists public.trade_id_cache (
  trade_id   text primary key,
  pass       boolean not null,
  via        text,
  platform   text,
  insertdate text,
  checked_at timestamptz not null default now()
);
alter table public.trade_id_cache enable row level security;

-- เช็ค: select * from public.trade_id_cache order by checked_at desc limit 20;

-- ======================================================================
-- FILE: supabase-migration-tv-brands.sql
-- ======================================================================

-- ============================================================
-- Multi-brand TradingView: หลายแบรนด์ = คุกกี้คนละตัว + pub (สคริปต์) คนละชุด
-- แบรนด์เก็บ metadata ที่นี่ · คุกกี้ (sessionid/sign) เก็บใน app_secrets (service role เท่านั้น)
-- รันใน Supabase SQL Editor (ต้องรัน tv-members + security-hardening มาก่อน)
-- ============================================================

create table if not exists public.tv_brands (
  id bigint generated always as identity primary key,
  name text not null,
  tv_base text,                                   -- ว่าง = https://www.tradingview.com
  pages jsonb not null default '[]'::jsonb,       -- page_id ของแชทที่โชว์ฟอร์มเพิ่ม TV ของแบรนด์นี้ (ว่าง = ไม่ผูกเพจ)
  show_in_manager boolean not null default true,  -- โชว์ในหน้าจัดการสมาชิก TV ไหม
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.tv_scripts add column if not exists brand_id bigint references public.tv_brands(id) on delete set null;
alter table public.tv_access  add column if not exists brand_id bigint;   -- โยงแบรนด์ (denormalized เพื่อ query/นับเร็ว)
create index if not exists tv_scripts_brand_idx on public.tv_scripts (brand_id);
create index if not exists tv_access_brand_idx  on public.tv_access (brand_id);

-- RLS: อ่านได้ถ้ามีสิทธิ์แท็บ tv_members ; เขียนทำผ่าน edge function (service role) เท่านั้น
alter table public.tv_brands enable row level security;
drop policy if exists "tv_brands read" on public.tv_brands;
create policy "tv_brands read" on public.tv_brands for select to authenticated using (public.app_has_tab('tv_members'));

-- Realtime (ให้ UI เห็นแบรนด์ที่เพิ่ม/แก้แบบสด)
alter table public.tv_brands replica identity full;
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='tv_brands') then
    alter publication supabase_realtime add table public.tv_brands;
  end if;
end $$;

-- ---- ยกของเดิมเป็น "แบรนด์เริ่มต้น" ----
-- สร้างแบรนด์เริ่มต้นถ้ายังไม่มีแบรนด์ใดเลย แล้ว backfill สคริปต์/สมาชิกเดิมเข้าไป
do $$
declare def_id bigint;
begin
  if not exists (select 1 from public.tv_brands) then
    insert into public.tv_brands (name, show_in_manager) values ('BeSight', true) returning id into def_id;
    update public.tv_scripts set brand_id = def_id where brand_id is null;
    update public.tv_access a set brand_id = def_id where brand_id is null;
  end if;
end $$;

-- เช็ค: select * from public.tv_brands;  select pine_id, name, brand_id from public.tv_scripts;

-- ======================================================================
-- FILE: supabase-migration-tv-editby.sql
-- ======================================================================

-- เก็บ "ใครแก้ไขล่าสุด + เมื่อไหร่" แยกจากคนเพิ่มเดิม (granted_by/granted_at ไม่โดนทับตอนแก้วัน)
-- รันใน Supabase SQL Editor
alter table public.tv_access add column if not exists edited_by text;        -- ชื่อเล่นคนแก้ไขล่าสุด
alter table public.tv_access add column if not exists edited_at timestamptz;  -- เวลาที่แก้ไขล่าสุด

-- เช็ค: select username, granted_by, granted_at, edited_by, edited_at from public.tv_access limit 5;

-- ======================================================================
-- FILE: supabase-migration-tv-email.sql
-- ======================================================================

-- เก็บอีเมลลูกค้าในตาราง tv_access (โชว์ในหน้าจัดการสมาชิก TV + ส่งมาจากหน้าตอบแชท)
-- รันใน Supabase SQL Editor
alter table public.tv_access add column if not exists email text;   -- อีเมลลูกค้า (ถ้ามี)

-- เช็ค: select username, email from public.tv_access limit 5;

-- ======================================================================
-- FILE: supabase-migration-tv-expire-cron.sql
-- ======================================================================

-- ตั้ง cron ถอนสิทธิ์ TradingView ที่หมดอายุอัตโนมัติ — วันละครั้ง เวลา 05:00 น. ไทย (= 22:00 UTC เพราะ pg_cron ใช้ UTC)
-- ทำงาน: เช็ค tv_access ที่ status=active + expiration เลยเวลาปัจจุบัน → สั่ง n8n ถอนสิทธิ์ TV → มาร์ค expired
-- ต้องเปิด pg_cron + pg_net และตั้ง Vault (project_url, service_role_key) + deploy edge "tradingview" + ตั้ง n8n webhook ในแอปก่อน

-- ลบ job เก่าทุกชื่อ กันซ้ำ
select cron.unschedule(jobid) from cron.job where jobname in ('tv-expire-daily','tv-expire-hourly','tv-expire-0500th');

select cron.schedule('tv-expire-0500th', '0 22 * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/tradingview',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
    body := '{"action":"expire"}'::jsonb
  );
$$);

-- เช็ค: select jobname, schedule from cron.job where jobname = 'tv-expire-0500th';   (schedule ควรเป็น 0 22 * * * = 05:00 ไทย)

-- ======================================================================
-- FILE: supabase-migration-tv-grantedby.sql
-- ======================================================================

-- เก็บ "ใครเป็นคนเพิ่มสิทธิ์ + เมื่อไหร่" ในตาราง tv_access
alter table public.tv_access add column if not exists granted_by text;   -- ชื่อเล่นแอดมินที่กดเพิ่ม (fallback = อีเมล)
alter table public.tv_access add column if not exists granted_at timestamptz;  -- เวลาที่กดเพิ่ม/ต่อสิทธิ์ล่าสุด

-- ======================================================================
-- FILE: supabase-migration-tv-ingest-token.sql
-- ======================================================================

-- token สำหรับรับคุกกี้อัตโนมัติจาก Chrome extension (ต่อแบรนด์)
-- extension ยิง POST { token, sessionid, sessionid_sign } มาที่ edge function → เก็บคุกกี้ให้แบรนด์นั้น
-- รันใน Supabase SQL Editor (ต้องรัน tv-brands มาก่อน)
create extension if not exists pgcrypto;
alter table public.tv_brands add column if not exists ingest_token text;

-- สร้าง token ให้แบรนด์ที่ยังไม่มี (สุ่มไม่ซ้ำ)
update public.tv_brands
set ingest_token = replace(gen_random_uuid()::text, '-', '')
where ingest_token is null;

-- กันซ้ำ
create unique index if not exists tv_brands_ingest_token_uk on public.tv_brands (ingest_token);

-- เช็ค: select id, name, ingest_token from public.tv_brands;

-- ======================================================================
-- FILE: supabase-migration-tv-members.sql
-- ======================================================================

-- ================================================================
-- ระบบจัดการสมาชิก TradingView (ให้สิทธิ์เข้า pine script + วันหมดอายุ)
-- รันใน Supabase SQL Editor  (ต้องรัน security-hardening ก่อนแล้ว เพราะใช้ app_has_tab/app_is_admin)
-- ================================================================

-- สคริปต์ (pine) ที่เราให้สิทธิ์ได้
create table if not exists public.tv_scripts (
  pine_id text primary key,               -- รูปแบบ TradingView เช่น PUB;75ee20d5bee6431c9bdef0282d58fdd3
  name text not null,                     -- ชื่อที่โชว์ เช่น BeSight ONE.STR Model Execution
  script_key text,                        -- ชื่อย่อภายใน เช่น script_a
  created_at timestamptz not null default now()
);

-- สิทธิ์การเข้าถึงต่อ (สมาชิก × สคริปต์)
create table if not exists public.tv_access (
  id bigint generated always as identity primary key,
  username text not null,                 -- TradingView username
  pine_id text not null references public.tv_scripts(pine_id) on delete cascade,
  display_name text,                      -- ชื่อเล่น/ชื่อจริง (ถ้ามี)
  expiration timestamptz,                 -- null = ตลอดชีพ
  lot text,                               -- ข้อมูลเสริม (เช่น lot ที่เทรด)
  trade_id text,                          -- เลข trade id (โยงกับลูกค้า)
  status text not null default 'active',  -- active | expired | error
  last_synced_at timestamptz,             -- ครั้งล่าสุดที่ sync/ยืนยันกับ TradingView
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (username, pine_id)
);
create index if not exists tv_access_username_idx on public.tv_access (username);
create index if not exists tv_access_expiration_idx on public.tv_access (expiration) where status = 'active';

-- RLS: อ่านได้ถ้ามีสิทธิ์แท็บ tv_members ; เขียนทำผ่าน edge function (service role) เท่านั้น
alter table public.tv_scripts enable row level security;
alter table public.tv_access  enable row level security;
drop policy if exists "tv_scripts read" on public.tv_scripts;
create policy "tv_scripts read" on public.tv_scripts for select to authenticated using (public.app_has_tab('tv_members'));
drop policy if exists "tv_access read" on public.tv_access;
create policy "tv_access read" on public.tv_access for select to authenticated using (public.app_has_tab('tv_members'));

-- เปิด Realtime ให้ tv_access (ฟีดสมาชิกสดในหน้า) — ต้องมี replica identity full ให้ RLS เช็คคอลัมน์ได้
alter table public.tv_access replica identity full;
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='tv_access') then
    alter publication supabase_realtime add table public.tv_access;
  end if;
end $$;

-- (ตัวอย่าง) ใส่สคริปต์แรกไว้เลย — แก้ pine_id/ชื่อให้ตรงของจริง หรือเพิ่มผ่านหน้าเว็บทีหลัง
insert into public.tv_scripts (pine_id, name, script_key)
values ('PUB;75ee20d5bee6431c9bdef0282d58fdd3', 'BeSight ONE.STR Model Execution', 'script_a')
on conflict (pine_id) do nothing;

-- ======================================================================
-- FILE: supabase-migration-tv-sync-cron.sql
-- ======================================================================

-- ซิงก์สิทธิ์ TradingView แบบ batch วันละครั้งเวลา 00:05 น. ตามเวลาไทย
-- 00:05 ไทย = 17:05 UTC ของวันก่อนหน้า (pg_cron ใช้ UTC)
-- ต้องรันหลังจากมีตาราง tv_access/tv_scripts และตั้ง Vault: project_url, service_role_key

select cron.unschedule(jobid)
from cron.job
where jobname in ('tv-sync-midnight-th', 'tv-sync-daily', 'tv-access-sync-midnight');

select cron.schedule('tv-sync-midnight-th', '5 17 * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/tradingview',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{"action":"sync"}'::jsonb
  );
$$);

-- ตรวจสอบงาน: select jobname, schedule, active from cron.job where jobname = 'tv-sync-midnight-th';

-- ======================================================================
-- FILE: supabase-migration-user-permissions.sql
-- ======================================================================

-- สิทธิ์การใช้งานต่อผู้ใช้ (role-based access)
--   role = 'admin'         -> เห็นทุกเมนู ทุกบัญชีโฆษณา (ต้องมีแถว explicit เท่านั้น)
--   role = 'analyze_only'  -> เห็นแค่หน้า "วิเคราะห์" และเห็นเฉพาะบัญชีใน allowed_ad_accounts
-- allowed_ad_accounts = อาเรย์ของ account_id (เฉพาะตัวเลข เช่น "759642435880672") ที่อนุญาตให้เห็น

create table if not exists public.user_permissions (
  email text primary key,
  role text not null default 'analyze_only' check (role in ('admin', 'analyze_only')),
  allowed_ad_accounts jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_permissions enable row level security;

-- ผู้ใช้อ่านสิทธิ์ของตัวเองได้ (ใช้ทั้งฝั่งเว็บและ edge function ที่รันในนามผู้ใช้)
drop policy if exists "read own permission" on public.user_permissions;
create policy "read own permission" on public.user_permissions
  for select to authenticated
  using (lower(auth.jwt() ->> 'email') = lower(email));

-- ตั้งเจ้าของระบบเป็น admin (ผู้ใช้อื่นที่ไม่มีแถวจะถูกปฏิเสธโดย security-hardening migration)
insert into public.user_permissions (email, role, allowed_ad_accounts)
values ('aphiwat@traderidermedia.com', 'admin', '[]'::jsonb)
on conflict (email) do update set role = 'admin', updated_at = now();

-- ตัวอย่างวิธีเพิ่มผู้ใช้แบบ "เห็นแค่หน้าวิเคราะห์ + เฉพาะบางบัญชี":
-- insert into public.user_permissions (email, role, allowed_ad_accounts)
-- values ('staff@example.com', 'analyze_only', '["759642435880672","609435807268597"]'::jsonb)
-- on conflict (email) do update set role = excluded.role, allowed_ad_accounts = excluded.allowed_ad_accounts, updated_at = now();

-- ======================================================================
-- FILE: supabase-migration-security-hardening.sql
-- ======================================================================

-- Security hardening: explicit permissions, fail-closed RLS, and scoped writes.
-- Run after all existing migrations.

-- Existing restricted users previously defaulted to Analyze when allowed_tabs was empty.
update public.user_permissions
set allowed_tabs = '["analyze"]'::jsonb, updated_at = now()
where role = 'analyze_only' and allowed_tabs = '[]'::jsonb;

-- Every Auth user must have an explicit permission row. New/missing users start denied.
insert into public.user_permissions (email, role, allowed_ad_accounts, allowed_tabs, allowed_pages, allowed_settings)
select lower(email), 'analyze_only', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
from auth.users
where email is not null
on conflict (email) do nothing;

alter table public.profiles alter column role set default 'analyze_only';
update public.profiles set role = 'analyze_only' where role is null;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, role)
  values (new.id, 'analyze_only')
  on conflict (id) do nothing;

  if new.email is not null then
    insert into public.user_permissions
      (email, role, allowed_ad_accounts, allowed_tabs, allowed_pages, allowed_settings)
    values
      (lower(new.email), 'analyze_only', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb)
    on conflict (email) do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.app_has_permission()
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1 from public.user_permissions p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and p.role in ('admin', 'analyze_only')
  );
$$;

create or replace function public.app_is_admin()
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1 from public.user_permissions p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and p.role = 'admin'
  );
$$;

create or replace function public.app_has_tab(required_tab text)
returns boolean
language sql
stable
set search_path = public
as $$
  select public.app_is_admin() or exists (
    select 1 from public.user_permissions p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and p.role = 'analyze_only'
      and p.allowed_tabs ? required_tab
  );
$$;

create or replace function public.app_has_any_tab(required_tabs text[])
returns boolean
language sql
stable
set search_path = public
as $$
  select public.app_is_admin() or exists (
    select 1 from public.user_permissions p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and p.role = 'analyze_only'
      and p.allowed_tabs ?| required_tabs
  );
$$;

create or replace function public.app_has_page(required_page text)
returns boolean
language sql
stable
set search_path = public
as $$
  select public.app_is_admin() or exists (
    select 1 from public.user_permissions p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and p.role = 'analyze_only'
      and required_page is not null
      and p.allowed_pages ? required_page
  );
$$;

create or replace function public.app_has_account(required_account text)
returns boolean
language sql
stable
set search_path = public
as $$
  select public.app_is_admin() or exists (
    select 1 from public.user_permissions p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and p.role = 'analyze_only'
      and replace(coalesce(required_account, ''), 'act_', '') <> ''
      and p.allowed_ad_accounts ? replace(required_account, 'act_', '')
  );
$$;

create or replace function public.app_has_setting(required_setting text)
returns boolean
language sql
stable
set search_path = public
as $$
  select public.app_is_admin() or exists (
    select 1 from public.user_permissions p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and p.role = 'analyze_only'
      and p.allowed_tabs ? 'settings'
      and p.allowed_settings ? required_setting
  );
$$;

create or replace function public.app_can_write_setting(setting_key text)
returns boolean
language sql
stable
set search_path = public
as $$
  select public.app_is_admin()
    or (setting_key = 'campaign_defaults' and public.app_has_setting('campaign'))
    or (setting_key = 'optimization_thresholds' and public.app_has_setting('decision'))
    or (setting_key in ('brand_voice', 'brand_assets') and public.app_has_setting('brand'))
    or (setting_key = 'ai_models' and public.app_has_setting('ai_models'))
    or (setting_key = 'ai_prompts' and public.app_has_setting('ai_prompts'))
    or (setting_key = 'ghost_protection' and public.app_has_setting('ghost'))
    or (setting_key = 'chat_sync_config' and public.app_has_setting('synccfg'))
    or (setting_key = 'office_hours' and public.app_has_setting('replystats'))
    or (setting_key = 'leaderboard' and public.app_has_setting('leaderboard'))
    or (setting_key = 'game_office' and public.app_has_setting('chat'))
    or setting_key = 'inbox_page_filter:' || coalesce(auth.jwt() ->> 'email', '');
$$;

-- Permission rows are readable only by their owner, case-insensitively.
drop policy if exists "read own permission" on public.user_permissions;
create policy "read own permission" on public.user_permissions
  for select to authenticated
  using (lower(auth.jwt() ->> 'email') = lower(email));

-- Settings: explicit users may read; writes are admin or mapped sub-setting only.
drop policy if exists "settings: authenticated can read" on public.settings;
drop policy if exists "settings: authenticated can write" on public.settings;
drop policy if exists "settings: permitted read" on public.settings;
drop policy if exists "settings: scoped write" on public.settings;
create policy "settings: permitted read" on public.settings
  for select to authenticated using (public.app_has_permission());
create policy "settings: scoped write" on public.settings
  for all to authenticated
  using (public.app_can_write_setting(key))
  with check (public.app_can_write_setting(key));

-- Ads data: restricted users may read for granted tabs; mutations require admin.
drop policy if exists "ad_content: authenticated full access" on public.ad_content;
drop policy if exists "ad_content: permitted read" on public.ad_content;
drop policy if exists "ad_content: admin write" on public.ad_content;
create policy "ad_content: permitted read" on public.ad_content
  for select to authenticated
  using (public.app_has_any_tab(array['overview','review','campaigns','analyze']));
create policy "ad_content: admin write" on public.ad_content
  for all to authenticated using (public.app_is_admin()) with check (public.app_is_admin());

drop policy if exists "metrics_log: authenticated full access" on public.metrics_log;
drop policy if exists "metrics_log: permitted read" on public.metrics_log;
drop policy if exists "metrics_log: admin write" on public.metrics_log;
create policy "metrics_log: permitted read" on public.metrics_log
  for select to authenticated
  using (public.app_has_any_tab(array['overview','campaigns','analyze']));
create policy "metrics_log: admin write" on public.metrics_log
  for all to authenticated using (public.app_is_admin()) with check (public.app_is_admin());

drop policy if exists "ad_copies: authenticated full access" on public.ad_copies;
drop policy if exists "ad_copies: permitted read" on public.ad_copies;
drop policy if exists "ad_copies: admin write" on public.ad_copies;
create policy "ad_copies: permitted read" on public.ad_copies
  for select to authenticated using (public.app_has_any_tab(array['overview','generate','review']));
create policy "ad_copies: admin write" on public.ad_copies
  for all to authenticated using (public.app_is_admin()) with check (public.app_is_admin());

drop policy if exists "ad_images: authenticated full access" on public.ad_images;
drop policy if exists "ad_images: permitted read" on public.ad_images;
drop policy if exists "ad_images: admin write" on public.ad_images;
create policy "ad_images: permitted read" on public.ad_images
  for select to authenticated using (public.app_has_any_tab(array['overview','generate','review']));
create policy "ad_images: admin write" on public.ad_images
  for all to authenticated using (public.app_is_admin()) with check (public.app_is_admin());

drop policy if exists "ai_pairing_suggestions: authenticated full access" on public.ai_pairing_suggestions;
drop policy if exists "ai_pairing_suggestions: permitted read" on public.ai_pairing_suggestions;
drop policy if exists "ai_pairing_suggestions: admin write" on public.ai_pairing_suggestions;
create policy "ai_pairing_suggestions: permitted read" on public.ai_pairing_suggestions
  for select to authenticated using (public.app_has_tab('review'));
create policy "ai_pairing_suggestions: admin write" on public.ai_pairing_suggestions
  for all to authenticated using (public.app_is_admin()) with check (public.app_is_admin());

-- Chat/customer data: both the tab and the page must be granted.
drop policy if exists "read chat_customers" on public.chat_customers;
drop policy if exists "update chat_customers" on public.chat_customers;
create policy "read chat_customers" on public.chat_customers
  for select to authenticated
  using (
    public.app_has_any_tab(array['inbox','chat','customerdb'])
    and public.app_has_page(page_id)
  );
create policy "update chat_customers" on public.chat_customers
  for update to authenticated
  using (
    public.app_has_any_tab(array['inbox','chat','customerdb'])
    and public.app_has_page(page_id)
  )
  with check (
    public.app_has_any_tab(array['inbox','chat','customerdb'])
    and public.app_has_page(page_id)
  );

drop policy if exists "read chat_referrals" on public.chat_referrals;
create policy "read chat_referrals" on public.chat_referrals
  for select to authenticated
  using (public.app_has_any_tab(array['inbox','chat']) and public.app_has_page(page_id));

drop policy if exists "read page_lead_config" on public.page_lead_config;
drop policy if exists "write page_lead_config" on public.page_lead_config;
create policy "read page_lead_config" on public.page_lead_config
  for select to authenticated
  using (
    public.app_has_page(page_id)
    and (
      public.app_has_any_tab(array['inbox','chat','customerdb'])
      or public.app_has_tab('settings')
    )
  );
create policy "write page_lead_config" on public.page_lead_config
  for all to authenticated
  using (
    public.app_has_page(page_id)
    and (public.app_has_setting('leadfields') or public.app_has_setting('synccfg'))
  )
  with check (
    public.app_has_page(page_id)
    and (public.app_has_setting('leadfields') or public.app_has_setting('synccfg'))
  );

drop policy if exists "rw saved_replies" on public.saved_replies;
create policy "rw saved_replies" on public.saved_replies
  for all to authenticated
  using (
    public.app_is_admin()
    or (
      public.app_has_setting('savedreplies')
      and (page_id is null or public.app_has_page(page_id))
    )
  )
  with check (
    public.app_is_admin()
    or (
      public.app_has_setting('savedreplies')
      and (page_id is null or public.app_has_page(page_id))
    )
  );

drop policy if exists "read ad_config_snapshots" on public.ad_config_snapshots;
create policy "read ad_config_snapshots" on public.ad_config_snapshots
  for select to authenticated
  using (
    public.app_has_any_tab(array['campaigns','analyze'])
    and public.app_has_account(account_id)
  );

-- Storage writes: no longer granted to every authenticated user.
drop policy if exists "brand-assets: authenticated upload" on storage.objects;
drop policy if exists "brand-assets: authenticated update" on storage.objects;
drop policy if exists "brand-assets: authenticated delete" on storage.objects;
create policy "brand-assets: scoped upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'brand-assets' and public.app_has_setting('brand'));
create policy "brand-assets: scoped update" on storage.objects
  for update to authenticated
  using (bucket_id = 'brand-assets' and public.app_has_setting('brand'))
  with check (bucket_id = 'brand-assets' and public.app_has_setting('brand'));
create policy "brand-assets: scoped delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'brand-assets' and public.app_has_setting('brand'));

-- AI creatives are uploaded only by the service-role Edge Function.
drop policy if exists "ad-creatives: authenticated upload" on storage.objects;

drop policy if exists "chat-media upload" on storage.objects;
create policy "chat-media upload" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'chat-media'
    and (
      (storage.foldername(name))[1] = 'saved' and public.app_has_setting('savedreplies')
      or public.app_has_page((storage.foldername(name))[1])
    )
  );

-- Ensure table grants do not accidentally restore unrestricted writes.
revoke insert, delete on public.chat_customers from authenticated;
revoke insert, update, delete on public.metrics_log from authenticated;
grant select on public.settings, public.ad_content, public.metrics_log, public.ad_copies, public.ad_images,
  public.ai_pairing_suggestions, public.chat_customers, public.chat_referrals, public.page_lead_config,
  public.saved_replies, public.ad_config_snapshots to authenticated;
grant insert, update, delete on public.settings, public.ad_content, public.ad_copies, public.ad_images,
  public.ai_pairing_suggestions, public.page_lead_config, public.saved_replies to authenticated;
grant update (stage, stage_manual, phone, trade_id, username, email, unread, updated_at)
  on public.chat_customers to authenticated;

-- ============================================================
-- MIGRATIONS ที่ Supabase CLI ดูแล (supabase/migrations/) — รันต่อจากส่วนบน
-- ============================================================

-- ======================================================================
-- FILE: supabase/migrations/20260807200000_knowledge_base.sql
-- ======================================================================

-- คลังคู่คำถาม/คำตอบที่ผ่านการคัดกรอง ไม่คัดลอกประวัติแชทดิบทั้งห้อง
create extension if not exists pg_trgm with schema extensions;

create table if not exists public.knowledge_qa (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique,
  page_id text not null,
  source text,
  source_chat_id text,
  question text not null,
  answer text not null,
  language text,
  tags text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'archived')),
  created_by text,
  reviewed_by text,
  reviewed_at timestamptz,
  use_count integer not null default 0,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists knowledge_qa_status_page_idx on public.knowledge_qa (status, page_id, updated_at desc);
create index if not exists knowledge_qa_question_trgm_idx on public.knowledge_qa using gin (question extensions.gin_trgm_ops);
create index if not exists knowledge_qa_answer_trgm_idx on public.knowledge_qa using gin (answer extensions.gin_trgm_ops);

alter table public.knowledge_qa enable row level security;
revoke all on public.knowledge_qa from anon, authenticated;

create or replace function public.increment_knowledge_use(target_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.knowledge_qa
  set use_count = use_count + 1, last_used_at = now(), updated_at = now()
  where id = target_id and status = 'approved';
$$;
revoke all on function public.increment_knowledge_use(uuid) from public, anon, authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20260813183500_customer_report_cache.sql
-- ======================================================================

create table if not exists public.customer_report_cache (
  cache_key text primary key,
  page_id text not null,
  date_filter text not null,
  date_from text,
  date_to text,
  rows jsonb not null default '[]'::jsonb,
  total bigint not null default 0,
  refreshed_at timestamptz not null default now(),
  refreshed_by text
);

create index if not exists customer_report_cache_page_idx
  on public.customer_report_cache (page_id, refreshed_at desc);

alter table public.customer_report_cache enable row level security;
revoke all on table public.customer_report_cache from anon, authenticated;

comment on table public.customer_report_cache is
  'Shared customer database report snapshots. Access is only through the authorized customer-report Edge Function.';

-- ======================================================================
-- FILE: supabase/migrations/20260813190000_first_customer_message_of_latest_day.sql
-- ======================================================================

-- Customer database time = first customer message on the latest customer chat day (Bangkok time).
-- Messages from the Page/admin never affect this value.
alter table public.chat_customers
  add column if not exists first_customer_message_at timestamptz;

create or replace function public.first_customer_message_of_latest_day(payload jsonb)
returns timestamptz
language plpgsql
stable
as $$
declare
  item jsonb;
  message_at timestamptz;
  message_day date;
  latest_day date := null;
  first_at timestamptz := null;
begin
  if payload is null or jsonb_typeof(payload) <> 'array' then return null; end if;
  for item in select value from jsonb_array_elements(payload)
  loop
    if item->>'w' <> 'u' or nullif(item->>'at', '') is null then continue; end if;
    begin
      message_at := (item->>'at')::timestamptz;
    exception when others then
      continue;
    end;
    message_day := (message_at at time zone 'Asia/Bangkok')::date;
    if latest_day is null or message_day > latest_day then
      latest_day := message_day;
      first_at := message_at;
    elsif message_day = latest_day and (first_at is null or message_at < first_at) then
      first_at := message_at;
    end if;
  end loop;
  return first_at;
end;
$$;

create or replace function public.set_first_customer_message_at()
returns trigger
language plpgsql
as $$
declare
  candidate timestamptz;
  candidate_day date;
  previous_day date;
begin
  candidate := public.first_customer_message_of_latest_day(new.transcript);
  if tg_op = 'UPDATE' then
    if old.first_customer_message_at is not null then
      if candidate is null then
        new.first_customer_message_at := old.first_customer_message_at;
        return new;
      end if;
      candidate_day := (candidate at time zone 'Asia/Bangkok')::date;
      previous_day := (old.first_customer_message_at at time zone 'Asia/Bangkok')::date;
      if previous_day > candidate_day then
        new.first_customer_message_at := old.first_customer_message_at;
      elsif previous_day = candidate_day then
        new.first_customer_message_at := least(old.first_customer_message_at, candidate);
      else
        new.first_customer_message_at := candidate;
      end if;
    else
      new.first_customer_message_at := candidate;
    end if;
  else
    new.first_customer_message_at := candidate;
  end if;
  return new;
end;
$$;

drop trigger if exists chat_customers_first_customer_message_at on public.chat_customers;
create trigger chat_customers_first_customer_message_at
before insert or update of transcript on public.chat_customers
for each row execute function public.set_first_customer_message_at();

update public.chat_customers
set first_customer_message_at = public.first_customer_message_of_latest_day(transcript)
where first_customer_message_at is distinct from public.first_customer_message_of_latest_day(transcript);

create index if not exists chat_customers_page_first_customer_message_at_idx
  on public.chat_customers (page_id, first_customer_message_at desc);

delete from public.customer_report_cache;

-- ======================================================================
-- FILE: supabase/migrations/20260813204500_cache_chat_rls_permissions.sql
-- ======================================================================

-- Preserve the existing inbox authorization rules while evaluating the
-- current user's permission row once per statement instead of once per chat.

create or replace function public.app_allowed_pages()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce((
    select p.allowed_pages
    from public.user_permissions p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and p.role = 'analyze_only'
    limit 1
  ), '[]'::jsonb)
$$;

revoke all on function public.app_allowed_pages() from public;
grant execute on function public.app_allowed_pages() to authenticated;

drop policy if exists "read chat_customers" on public.chat_customers;
create policy "read chat_customers" on public.chat_customers
  for select to authenticated
  using (
    (select public.app_is_admin())
    or (
      (select public.app_has_any_tab(array['inbox','chat','customerdb']))
      and (select public.app_allowed_pages()) ? page_id
    )
  );

drop policy if exists "update chat_customers" on public.chat_customers;
create policy "update chat_customers" on public.chat_customers
  for update to authenticated
  using (
    (select public.app_is_admin())
    or (
      (select public.app_has_any_tab(array['inbox','chat','customerdb']))
      and (select public.app_allowed_pages()) ? page_id
    )
  )
  with check (
    (select public.app_is_admin())
    or (
      (select public.app_has_any_tab(array['inbox','chat','customerdb']))
      and (select public.app_allowed_pages()) ? page_id
    )
  );

-- ======================================================================
-- FILE: supabase/migrations/20260822120000_tv_access_last_granted_at.sql
-- ======================================================================

alter table public.tv_access
  add column if not exists last_granted_at timestamptz;

-- ผลการตรวจสิทธิ์ล่าสุดบน TradingView (กดตรวจจากหน้าจัดการสมาชิก)
alter table public.tv_access
  add column if not exists tv_access_verified boolean,
  add column if not exists tv_verified_at timestamptz,
  add column if not exists tv_verify_error text;

update public.tv_access
-- แถวเดิมอาจเคยถูกกดให้สิทธิ์ซ้ำก่อนมีคอลัมน์นี้ โดยเวลาล่าสุดถูกเก็บใน edited_at/updated_at
set last_granted_at = greatest(granted_at, edited_at, updated_at, created_at)
where last_granted_at is null;

create index if not exists idx_tv_access_last_granted_at
  on public.tv_access (last_granted_at desc);

-- ======================================================================
-- FILE: supabase/migrations/20260823000000_tv_sync_midnight.sql
-- ======================================================================

-- TradingView access reconciliation: once daily at 00:05 Asia/Bangkok (17:05 UTC).
-- Requires pg_cron + pg_net and Vault secrets project_url/service_role_key.
select cron.unschedule(jobid)
from cron.job
where jobname in ('tv-sync-midnight-th', 'tv-sync-daily', 'tv-access-sync-midnight');

select cron.schedule('tv-sync-midnight-th', '5 17 * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/tradingview',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
    ),
    body := '{"action":"sync"}'::jsonb
  );
$$);

-- ======================================================================
-- FILE: supabase/migrations/20260823010000_tv_sync_schedule_settings.sql
-- ======================================================================

-- ให้การซิงก์สมาชิก TradingView แสดงและตั้งเวลาได้จากหน้า งานอัตโนมัติ
insert into public.scheduled_jobs
  (key, jobname, label, description, function_name, cron_expr, enabled)
values
  ('tv_sync', 'tv-sync-midnight-th', 'ซิงก์สมาชิก TradingView',
   'ดึงรายชื่อสมาชิกจาก TradingView มาเทียบกับฐานข้อมูลและอัปเดตสถานะ/วันหมดอายุ',
   'tradingview', '5 17 * * *', true)
on conflict (key) do update set
  jobname = excluded.jobname,
  label = excluded.label,
  description = excluded.description,
  function_name = excluded.function_name,
  updated_at = now();

-- ยืนยันค่าเริ่มต้นหลัง migration โดยไม่ลบตารางหรือข้อมูลสมาชิก
select public.app_set_cron(
  'tv-sync-midnight-th',
  '5 17 * * *',
  $$select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/tradingview',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
    body := '{"action":"sync"}'::jsonb
  );$$,
  true
);

-- ======================================================================
-- FILE: supabase/migrations/20260823012000_tv_external_snapshot.sql
-- ======================================================================

-- รายชื่อที่อ่านจาก TradingView โดยตรงต้องแยกจาก tv_access
-- tv_access = ประวัติสมาชิกที่ติดต่อ/ได้รับสิทธิ์ผ่านแอป
-- tv_external_members = snapshot ล่าสุดจาก TradingView ใช้ตรวจสอบ/ทำรายงานภายนอก
create table if not exists public.tv_external_members (
  id bigint generated always as identity primary key,
  username text not null,
  pine_id text not null references public.tv_scripts(pine_id) on delete cascade,
  brand_id bigint references public.tv_brands(id) on delete set null,
  expiration timestamptz,
  status text not null default 'active',
  synced_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (username, pine_id)
);
create index if not exists tv_external_members_brand_idx on public.tv_external_members (brand_id);
create index if not exists tv_external_members_synced_idx on public.tv_external_members (synced_at desc);
alter table public.tv_external_members enable row level security;
drop policy if exists "tv external members read" on public.tv_external_members;
create policy "tv external members read" on public.tv_external_members
  for select to authenticated using (public.app_has_tab('tv_members'));

-- ======================================================================
-- FILE: supabase/migrations/20260823013000_tv_granted_at.sql
-- ======================================================================

-- วันที่ TradingView ระบุว่าเพิ่มสิทธิ์ให้ผู้ใช้ (ถ้าปลายทางส่งฟิลด์ created มา)
-- แยกจากวันที่แอดมินติดต่อ/บันทึกสมาชิกในแอป เพื่อไม่ทำให้ประวัติ tv_access เปลี่ยนความหมาย
alter table public.tv_external_members
  add column if not exists tv_granted_at timestamptz;

alter table public.tv_access
  add column if not exists tv_granted_at timestamptz;

create index if not exists idx_tv_access_tv_granted_at
  on public.tv_access (tv_granted_at desc);

create index if not exists idx_tv_external_members_tv_granted_at
  on public.tv_external_members (tv_granted_at desc);

-- ======================================================================
-- FILE: supabase/migrations/20260823020000_disable_tv_sync.sql
-- ======================================================================

-- ยกเลิกการซิงก์รายชื่อสมาชิก TradingView อัตโนมัติ
-- คง snapshot และประวัติสมาชิกเดิมไว้ แต่หยุด cron และซ่อนงานนี้จากหน้าตั้งค่า

select public.app_set_cron(
  'tv-sync-midnight-th',
  '5 17 * * *',
  'select 1;',
  false
);

update public.scheduled_jobs
set enabled = false,
    updated_at = now()
where key = 'tv_sync';

-- ======================================================================
-- FILE: supabase/migrations/20260825090000_ad_content_brand_id.sql
-- ======================================================================

-- Keep approval assets separated by the CI brand that was selected when they were generated.
-- Existing rows remain valid and are shown as "ไม่ระบุแบรนด์" until manually classified.
alter table if exists public.ad_copies
  add column if not exists brand_id text;

alter table if exists public.ad_images
  add column if not exists brand_id text;

create index if not exists ad_copies_brand_id_idx on public.ad_copies (brand_id);
create index if not exists ad_images_brand_id_idx on public.ad_images (brand_id);

-- ======================================================================
-- FILE: supabase/migrations/20260825120000_security_hardening_v2.sql
-- ======================================================================

-- Security hardening v2
-- Apply after the existing permission/RLS hardening migration.
-- Only server-owned tables are changed here; browser-facing tables keep their
-- existing scoped policies so this migration does not cause a broad outage.

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'app_secrets',
    'scheduled_jobs',
    'activity_log',
    'push_sent_log',
    'chat_translations',
    'ad_insights_cache',
    'trade_id_cache'
  ] loop
    if to_regclass('public.' || table_name) is not null then
      execute format('alter table public.%I enable row level security', table_name);
      execute format('revoke all on table public.%I from anon, authenticated', table_name);
    end if;
  end loop;
end $$;

-- ======================================================================
-- FILE: supabase/migrations/20260828100000_saved_replies_brand_scope.sql
-- ======================================================================

-- Scope canned replies by brand in addition to page.
alter table public.saved_replies add column if not exists brand_id bigint references public.tv_brands(id) on delete set null;
create index if not exists saved_replies_brand_page_idx on public.saved_replies (brand_id, page_id, sort, created_at);

-- ======================================================================
-- FILE: supabase/migrations/20260831093335_add_chat_customer_tags.sql
-- ======================================================================

-- แท็กที่แอดมินกำหนดเอง แยกจาก stage ซึ่งเป็นสถานะระบบ
alter table public.chat_customers
  add column if not exists tags text[] not null default '{}';

create index if not exists chat_customers_tags_gin_idx
  on public.chat_customers using gin (tags);

-- อนุญาตให้ผู้ใช้ที่ล็อกอินแก้เฉพาะแท็กได้ (ยังไม่เปิดสิทธิ์คอลัมน์อื่นเพิ่ม)
grant update (tags) on public.chat_customers to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20260904120000_tv_access_contact_channel.sql
-- ======================================================================

-- ช่องทางที่ลูกค้าติดต่อเข้ามา เก็บตอนแอดมินกดเพิ่มสิทธิ์ TV (แอดมินเลือกเอง ไม่ได้เดาจาก source ของแชท)
-- ค่าเป็น key ตายตัว ฝั่งหน้าจอค่อยแปลงเป็นป้าย (FB / LINE / IG / ...) จะได้เปลี่ยนคำเรียกได้โดยไม่ต้องแก้ข้อมูลเก่า
alter table public.tv_access add column if not exists contact_channel text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tv_access_contact_channel_check') then
    alter table public.tv_access
      add constraint tv_access_contact_channel_check
      check (contact_channel is null or contact_channel in ('facebook', 'line', 'instagram', 'telegram', 'tiktok', 'youtube'));
  end if;
end $$;

-- เช็ค: select username, contact_channel from public.tv_access limit 5;

-- ======================================================================
-- FILE: supabase/migrations/20260904123000_tv_access_member_type.sql
-- ======================================================================

-- ประเภทสมาชิก แบ่งตามที่มาของสิทธิ์ (ฟรี / จ่ายเงิน / โปรโมชั่น) — แอดมินเลือกตอนเพิ่มสิทธิ์ TV
-- เก็บเป็น key เหมือน contact_channel เพื่อให้เปลี่ยนคำเรียกบนหน้าจอได้โดยไม่ต้องแก้ข้อมูลเก่า
alter table public.tv_access add column if not exists member_type text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tv_access_member_type_check') then
    alter table public.tv_access
      add constraint tv_access_member_type_check
      check (member_type is null or member_type in ('free', 'paid', 'promotion'));
  end if;
end $$;

-- เช็ค: select username, member_type, contact_channel from public.tv_access limit 5;

-- ======================================================================
-- FILE: supabase/migrations/20260904140000_line_chats_for_all_inbox_users.sql
-- ======================================================================

-- LINE OA ไม่ได้ผูกกับเพจ Facebook — page_id ของแชท LINE คือ 'line:<userId>' ซึ่งไม่มีวันอยู่ใน
-- allowed_pages ของใครเลย (ลิสต์นั้นมีแต่เพจ Meta) ผลคือมีแต่แอดมินที่เห็นแชท LINE
-- ส่วนคนที่ถูกจำกัดเพจจะไม่เห็นเลยแม้จะมีสิทธิ์แท็บตอบแชท
--
-- เปลี่ยนเป็น: ใครมีสิทธิ์แท็บ inbox/chat/customerdb ก็เห็นและตอบแชท LINE ได้ทุกคน
-- แชท Messenger/Instagram ยังจำกัดรายเพจเหมือนเดิม ไม่แตะ

drop policy if exists "read chat_customers" on public.chat_customers;
create policy "read chat_customers" on public.chat_customers
  for select to authenticated
  using (
    (select app_is_admin())
    or (
      (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text]))
      and ((select app_allowed_pages()) ? page_id or page_id like 'line:%')
    )
  );

drop policy if exists "update chat_customers" on public.chat_customers;
create policy "update chat_customers" on public.chat_customers
  for update to authenticated
  using (
    (select app_is_admin())
    or (
      (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text]))
      and ((select app_allowed_pages()) ? page_id or page_id like 'line:%')
    )
  )
  with check (
    (select app_is_admin())
    or (
      (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text]))
      and ((select app_allowed_pages()) ? page_id or page_id like 'line:%')
    )
  );

-- เช็ค: select policyname, qual from pg_policies where tablename = 'chat_customers';

-- ======================================================================
-- FILE: supabase/migrations/20260904160000_overview_counts_tv_soon3.sql
-- ======================================================================

-- เพิ่มตัวนับ "สิทธิ์ TradingView ใกล้หมดใน 3 วัน" ในหน้าภาพรวม
-- ของเดิมมีแค่ 7 วัน ซึ่งกว้างเกินกว่าจะใช้ตัดสินใจว่าต้องรีบติดต่อใครวันนี้
-- หมายเหตุ: คนที่เหลือ <= 3 วัน จะถูกนับใน tvSoon (7 วัน) ด้วย — เป็นช่วงซ้อนกันโดยตั้งใจ
--           ตัวเลข 3 วันคือ "กลุ่มเร่งด่วน" ที่เป็นส่วนหนึ่งของ 7 วัน ไม่ใช่คนละกลุ่ม
create or replace function public.overview_counts()
 returns json
 language sql
 stable
 set search_path to 'public'
as $function$
  select json_build_object(
    'customers',  (select count(*) from chat_customers where blocked_at is null),
    'unanswered', (select count(*) from chat_customers where blocked_at is null and awaiting_reply),
    'fresh7',     (select count(*) from chat_customers where first_customer_message_at >= now() - interval '7 days'),
    'tvAll',      (select count(*) from tv_external_members),
    'tvSoon',     (select count(*) from tv_external_members
                    where expiration >= now() and expiration <= now() + interval '7 days'),
    'tvSoon3',    (select count(*) from tv_external_members
                    where expiration >= now() and expiration <= now() + interval '3 days'),
    'tvExpired',  (select count(*) from tv_external_members where expiration < now())
  );
$function$;

-- เช็ค: select public.overview_counts();

-- ======================================================================
-- FILE: supabase/migrations/20260904170000_overview_counts_tv_soon_split.sql
-- ======================================================================

-- แยกช่วงไม่ให้ซ้ำกัน: tvSoon3 = เหลือ <= 3 วัน (เร่งด่วน) · tvSoon = เหลือ 4-7 วัน
-- ก่อนหน้านี้ tvSoon นับตั้งแต่ 0-7 วัน ทำให้คนกลุ่มเร่งด่วนถูกนับซ้ำในสองการ์ด
-- อ่านตัวเลขแล้วสับสนว่าตกลงต้องรีบติดต่อกี่คน
create or replace function public.overview_counts()
 returns json
 language sql
 stable
 set search_path to 'public'
as $function$
  select json_build_object(
    'customers',  (select count(*) from chat_customers where blocked_at is null),
    'unanswered', (select count(*) from chat_customers where blocked_at is null and awaiting_reply),
    'fresh7',     (select count(*) from chat_customers where first_customer_message_at >= now() - interval '7 days'),
    'tvAll',      (select count(*) from tv_external_members),
    'tvSoon',     (select count(*) from tv_external_members
                    where expiration > now() + interval '3 days'
                      and expiration <= now() + interval '7 days'),
    'tvSoon3',    (select count(*) from tv_external_members
                    where expiration >= now() and expiration <= now() + interval '3 days'),
    'tvExpired',  (select count(*) from tv_external_members where expiration < now())
  );
$function$;

-- เช็ค: select public.overview_counts();  -- tvSoon3 + tvSoon ต้องไม่มีคนซ้ำกันแล้ว

-- ======================================================================
-- FILE: supabase/migrations/20260904180000_inbox_read_at_grant.sql
-- ======================================================================

-- หน้าตอบแชทต้องเขียน read_at เองตอนแอดมินเปิดอ่าน (ไม่รอ edge function ที่ต้องคุยกับ Meta/LINE ก่อน)
-- ไม่งั้น poll ลิสต์ทุก 10 วิ ที่ยิงออกไปก่อนการเขียนจะทับจุดแดงกลับมา
--
-- read_at ยังเป็นหลักฐาน "อ่านในแอปแล้ว" ที่รอบ sync/read_status ใช้กันไม่ให้ unread_count ของ Meta
-- (ซึ่งค้าง > 0 ตลอดถ้าไม่มีใครเปิดอ่านในกล่องข้อความเพจ) ดันสถานะกลับมาเป็นยังไม่อ่าน
-- เดิมไม่อยู่ใน grant update ทำให้คำสั่งอัปเดตจากหน้าเว็บล้มทั้งคำสั่ง (unread ก็ไม่ถูกล้างด้วย)
grant update (read_at) on public.chat_customers to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20260904190000_chat_recent_sync_job.sql
-- ======================================================================

-- ดึงแชทล่าสุดถี่ ๆ แยกจาก "ซิงก์แชทรายวัน"
--
-- Meta ส่ง webhook ข้อความของลูกค้าทั่วไปเข้ามาไม่ได้จนกว่าแอปจะได้ Advanced Access ของ pages_messaging
-- (settings.meta_webhook_last_event ค้างเป็นวัน ทั้งที่เพจ subscribe ครบ) แชทใหม่จึงเข้าระบบได้ทางเดียว
-- คือ "ดึงเอง" — ถ้ามีแต่ cron ทุก 15 นาที กล่องตอบแชทจะช้ากว่ากล่องข้อความเพจหลายนาที
-- และการแจ้งเตือน "แชทค้างอ่านเกิน 3 นาที" ก็เตือนจากข้อมูลที่ล้าสมัย
--
-- job "recent" = 1 คำขอ/เพจ (25 ห้องที่ขยับล่าสุด) และเขียนเฉพาะห้องที่มีข้อความใหม่จริง
-- ต่างจากซิงก์เต็มที่กวาดได้ถึง 300 ห้องและเขียนทุกแถวที่กวาดเจอ
alter table public.scheduled_jobs add column if not exists body_json text not null default '{}';

-- งานที่ต้องส่ง body เฉพาะทางต้องเก็บ body ไว้กับงาน ไม่ใช่ hardcode ใน manage-cron
-- (เดิม manage-cron เขียน body '{}' ให้ทุกงานยกเว้น tv_sync ถ้าแอดมินแก้ความถี่งานนี้จาก UI
--  งานจะกลายเป็นซิงก์เต็มทุก 2 นาทีทันที)
update public.scheduled_jobs set body_json = '{"action":"sync"}' where key = 'tv_sync' and body_json = '{}';

insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled, body_json)
values (
  'chat_recent', 'chat-recent-2min', 'ดึงแชทล่าสุด (ทุก 2 นาที)',
  'ดึงเฉพาะห้องแชทที่ขยับล่าสุดของแต่ละเพจ (คำขอเดียว/เพจ) ให้แชทใหม่เข้าระบบไม่เกิน ~2 นาที แม้ไม่มีใครเปิดแอป · หน้าตอบแชทเรียกงานเดียวกันนี้ทุก ~30 วิ ตอนมีคนใช้งาน',
  'sync-conversations', '*/2 * * * *', true, '{"job":"recent"}'
)
on conflict (key) do nothing;

-- ======================================================================
-- FILE: supabase/migrations/20260904200000_chat_all_pages_for_inbox_users.sql
-- ======================================================================

-- สิทธิ์ตอบแชท = สิทธิ์ระดับ "แท็บ" ไม่ผูกกับเพจอีกต่อไป
--
-- ของเดิมผูกกับ user_permissions.allowed_pages ซึ่งพังใช้งานจริง 2 แบบ:
--   1) LINE OA ใช้ page_id 'line:<userId>' ที่ไม่มีวันอยู่ในลิสต์นั้น (ลิสต์มีแต่เพจ Meta)
--      รอบก่อนแก้ RLS ให้ LINE ผ่านแล้ว แต่ edge function ยังเช็ค allowed_pages อยู่
--      พนักงานจึงกดตอบ/พรีวิวแชท LINE ไม่ได้ ขึ้น "ไม่มีสิทธิ์เข้าถึงเพจนี้"
--   2) เพิ่มเพจใหม่ทีไร ทุกคนตอบเพจนั้นไม่ได้จนแอดมินไปติ๊กให้รายคน
--
-- ใหม่: ใครมีสิทธิ์แท็บ inbox/chat/customerdb เห็นและตอบแชทได้ทุกเพจและทุก LINE OA
-- (allowed_pages ยังใช้คุมงานโฆษณา/ตั้งค่าระดับเพจตามเดิม — เมนูข้อความ, dataset, ป้ายกำกับแบบ bulk)
drop policy if exists "read chat_customers" on public.chat_customers;
create policy "read chat_customers" on public.chat_customers
  for select to authenticated
  using (
    (select app_is_admin())
    or (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text]))
  );

drop policy if exists "update chat_customers" on public.chat_customers;
create policy "update chat_customers" on public.chat_customers
  for update to authenticated
  using (
    (select app_is_admin())
    or (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text]))
  )
  with check (
    (select app_is_admin())
    or (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text]))
  );

-- เช็ค: select policyname, qual from pg_policies where tablename = 'chat_customers';

-- ======================================================================
-- FILE: supabase/migrations/20260906190000_instagram_sync_cron.sql
-- ======================================================================

-- ตั้งเวลาให้ดึงแชท Instagram เองทุก 10 นาที
--
-- เดิม sync-instagram-recent ถูกเรียกจากหน้าเว็บเท่านั้น (ทุก 10 นาทีตอนมีคนเปิดแท็บตอบแชท)
-- ไม่มีใครเปิดแอป = IG ไม่ถูกดึงเลย ต่างจาก Messenger ที่มี cron chat-recent-2min คอยดึงให้
-- ตอนนี้ฟังก์ชันรับคำขอจาก service role ได้แล้ว (allowService) และไม่เสียคำขอที่ Meta ปฏิเสธซ้ำ ๆ
-- (จำ heavy_blocked ต่อเพจ) จึงเอามาตั้ง cron ได้อย่างปลอดภัย · ตัวฟังก์ชันมี cooldown 10 นาทีของตัวเองอีกชั้น
insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled, body_json)
values (
  'ig_sync', 'ig-sync-10min', 'ดึงแชท Instagram (ทุก 10 นาที)',
  'ดึงห้องแชท Instagram ล่าสุดของทุกเพจที่ผูก IG ไว้ · ถ้า Meta ไม่ยอมให้ขอเป็นชุด (แอปยังไม่มี Advanced Access) จะไล่เก็บทีละห้องแทน',
  'sync-instagram-recent', '*/10 * * * *', true, '{}'
)
on conflict (key) do nothing;

-- ======================================================================
-- FILE: supabase/migrations/20260906200000_feed_tab_access.sql
-- ======================================================================

-- แท็บ "ฟีด" (ตอบคอมเมนต์) อ่าน/เขียนตาราง chat_customers ชุดเดียวกับกล่องตอบแชท
-- (คอมเมนต์เก็บเป็นแถว id ขึ้นต้น fbc_/igc_) จึงต้องนับ 'feed' เป็นแท็บที่มีสิทธิ์ด้วย
-- ไม่งั้นพนักงานที่ได้สิทธิ์เฉพาะหน้าฟีดจะเปิดหน้าได้แต่ไม่เห็นคอมเมนต์สักอัน
drop policy if exists "read chat_customers" on public.chat_customers;
create policy "read chat_customers" on public.chat_customers
  for select to authenticated
  using (
    (select app_is_admin())
    or (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text, 'feed'::text]))
  );

drop policy if exists "update chat_customers" on public.chat_customers;
create policy "update chat_customers" on public.chat_customers
  for update to authenticated
  using (
    (select app_is_admin())
    or (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text, 'feed'::text]))
  )
  with check (
    (select app_is_admin())
    or (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text, 'feed'::text]))
  );

-- ======================================================================
-- FILE: supabase/migrations/20260907030000_ad_chats_tab_access.sql
-- ======================================================================

-- หน้า "แอดไหนได้ลูกค้า" (ad_chats) อ่านตาราง chat_customers ชุดเดียวกับกล่องตอบแชท
-- (นับที่มาจาก entry_ad_id / comment_ad_ids) จึงต้องนับเป็นแท็บที่มีสิทธิ์อ่านด้วย
drop policy if exists "read chat_customers" on public.chat_customers;
create policy "read chat_customers" on public.chat_customers
  for select to authenticated
  using (
    (select app_is_admin())
    or (select app_has_any_tab(array['inbox'::text, 'chat'::text, 'customerdb'::text, 'feed'::text, 'ad_chats'::text]))
  );

-- ======================================================================
-- FILE: supabase/migrations/20260907040000_ad_chat_stats_rpc.sql
-- ======================================================================

-- รวมยอด "แอดไหนได้ลูกค้า" ให้ฝั่งฐานข้อมูล
--
-- ทำเป็น RPC เพราะ PostgREST คืนได้สูงสุด 1,000 แถวต่อคำขอ ถ้าให้หน้าเว็บดึงแถวมานับเอง
-- ยอดจะเพี้ยนทันทีที่ข้อมูลเกินพัน (ตอนนี้คอมเมนต์ที่ map แอดได้มี ~1.5 พันแถว)
--
-- security invoker = ใช้สิทธิ์ของคนที่เรียก → RLS ของ chat_customers ยังคุมอยู่เหมือนเดิม
-- ห้องหนึ่งนับให้แอดตัวเดียว (DM ใช้ entry_ad_id ก่อน ไม่มีจึงใช้ comment_ad_ids ตัวแรก)
-- ไม่งั้นคอมเมนต์ที่ map ได้หลายแอดจะทำให้ยอดรวมเกินจริง
create or replace function public.app_ad_chat_stats(p_days integer default 30)
returns table (
  ad_id text,
  ad_name text,
  chats bigint,
  dm bigint,
  comments bigint,
  opened bigint,
  waiting bigint,
  last_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select
      case when c.entry_ad_id is not null then c.entry_ad_id
           else nullif(c.comment_ad_ids->>0, '') end as ad_id,
      case when c.entry_ad_id is not null then c.entry_ad_name
           else nullif(c.comment_ad_names->>0, '') end as ad_name,
      (c.entry_ad_id is not null) as is_dm,
      (c.stage = 'account_opened') as is_opened,
      (c.awaiting_reply is not false) as is_waiting,
      c.last_message_at
    from public.chat_customers c
    where c.blocked_at is null
      and (p_days is null or c.created_at >= now() - make_interval(days => p_days))
  )
  select
    b.ad_id,
    max(b.ad_name) as ad_name,
    count(*) as chats,
    count(*) filter (where b.is_dm) as dm,
    count(*) filter (where not b.is_dm) as comments,
    count(*) filter (where b.is_opened) as opened,
    count(*) filter (where b.is_waiting) as waiting,
    max(b.last_message_at) as last_at
  from base b
  where b.ad_id is not null
  group by b.ad_id
  order by count(*) desc, count(*) filter (where b.is_opened) desc;
$$;

revoke all on function public.app_ad_chat_stats(integer) from public;
grant execute on function public.app_ad_chat_stats(integer) to authenticated;

-- ยอดรวมของช่วงเวลา (ทั้งหมด / รู้ที่มา / เปิดบัญชี) — คำนวณคู่กันในคำขอเดียว
create or replace function public.app_ad_chat_totals(p_days integer default 30)
returns table (total bigint, with_ad bigint, opened bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select
    count(*) as total,
    count(*) filter (where c.entry_ad_id is not null or nullif(c.comment_ad_ids->>0, '') is not null) as with_ad,
    count(*) filter (where c.stage = 'account_opened') as opened
  from public.chat_customers c
  where c.blocked_at is null
    and (p_days is null or c.created_at >= now() - make_interval(days => p_days));
$$;

revoke all on function public.app_ad_chat_totals(integer) from public;
grant execute on function public.app_ad_chat_totals(integer) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20260907050000_feed_mark_handled_grant.sql
-- ======================================================================

-- หน้าฟีดต้องปิดงานคอมเมนต์เองได้ (คอมเมนต์ที่ไม่ต้องตอบ เช่น อีโมจิ/สแปม)
-- awaiting_reply เป็นธง workflow ของแอปเอง ไม่ใช่ข้อมูลจาก Meta จึงให้หน้าเว็บเขียนได้
-- (คอลัมน์อื่นที่กระทบข้อมูลลูกค้ายังล็อกไว้เหมือนเดิม — ดู grant ชุดหลักใน chat-rls-columns)
grant update (awaiting_reply) on public.chat_customers to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20260907060000_ad_chat_old_new.sql
-- ======================================================================

-- แยก "ลูกค้าเก่า / ลูกค้าใหม่" ในหน้า "แอดไหนได้ลูกค้า" + เปิดให้กดดูรายชื่อคนที่ทักมาได้
--
-- ปัญหาที่แก้: บางแอด (เช่น "โฆษณา ทุนเทรด 1") คนที่ทักเข้ามาคือลูกค้าที่คุยกับเพจอยู่แล้ว
-- แต่ระบบนับรวมเป็นผลงานของแอดนั้นเหมือนลูกค้าใหม่ ทำให้อ่านยอดผิดว่าแอดหาคนใหม่ได้เท่าไร
--
-- เกณฑ์ตัดสิน (เรียงตามลำดับ ข้อไหนเข้าก่อนใช้ข้อนั้น) — จงใจให้ "เวลา" เป็นตัวตัดสิน
-- ไม่ใช่เนื้อความ เพราะเวลาตรวจย้อนหลังได้และไม่ต้องเรียก AI:
--   1. แท็กที่แอดมินกดเอง (🔁 ลูกค้าเก่า / 🆕 ลูกค้าใหม่) — ชนะทุกข้อ คนที่คุยเองรู้ดีที่สุด
--   2. เปิดบัญชีไปก่อนจะกดแอดนี้ (account_opened_at < เวลากดแอด) = ลูกค้าเก่าแน่นอน
--   3. เคยคุยกับเพจมาก่อนกดแอดนานกว่า p_gap_minutes = ลูกค้าเก่า
--   4. นอกนั้น = ลูกค้าใหม่ (ทักครั้งแรกพร้อมกับการกดแอด)
--
-- ทำไมต้องมีช่วงผ่อนผัน (p_gap_minutes เริ่มต้น 30 นาที): event referral จาก Meta
-- มาช้ากว่าข้อความแรกได้จริง เคยวัดได้ถึง 19 นาที ถ้าไม่ผ่อนผันลูกค้าใหม่จะถูกนับเป็นเก่า
--
-- แถวที่มาจากคอมเมนต์ไม่มีเวลากดแอด (Meta ไม่ได้ส่งมา) จึงตอบว่า "ไม่ทราบ" (null)
-- ไม่เดาให้เป็นใหม่ เพราะยอดที่เดาแล้วดูเนียนอันตรายกว่ายอดที่บอกว่าไม่รู้

-- ฐานร่วมของทั้งสามฟังก์ชัน — จัดประเภทที่เดียว ไม่ให้ตัวเลขในตารางกับในรายชื่อไม่ตรงกัน
create or replace function public.app_ad_chat_rooms(
  p_days integer default 30,
  p_gap_minutes integer default 30
)
returns table (
  id text,
  ad_id text,
  ad_name text,
  is_dm boolean,
  customer_name text,
  page_name text,
  profile_pic text,
  source text,
  stage text,
  is_opened boolean,
  is_waiting boolean,
  is_returning boolean,
  why text,
  first_contact timestamptz,
  click_at timestamptz,
  msgs integer,
  user_msgs integer,
  trade_id text,
  username text,
  last_message_at timestamptz,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select
      c.id,
      case when c.entry_ad_id is not null then c.entry_ad_id
           else nullif(c.comment_ad_ids->>0, '') end as ad_id,
      case when c.entry_ad_id is not null then c.entry_ad_name
           else nullif(c.comment_ad_names->>0, '') end as ad_name,
      (c.entry_ad_id is not null) as is_dm,
      c.customer_name, c.page_name, c.profile_pic, c.source, c.stage,
      (c.stage = 'account_opened') as is_opened,
      (c.awaiting_reply is not false) as is_waiting,
      c.tags,
      c.account_opened_at,
      c.message_count as msgs,
      c.user_message_count as user_msgs,
      c.trade_id, c.username,
      c.last_message_at,
      c.created_at,
      -- "เคยคุยกันครั้งแรกเมื่อไร" — เอาเวลาที่เก่าสุดที่เรารู้ ทั้งจากคอลัมน์และจากบทสนทนา
      -- (created_at ก็นับ เพราะห้องถูกสร้างตอนที่ระบบเห็นบทสนทนานี้ครั้งแรก)
      least(
        coalesce(c.first_customer_message_at, c.created_at),
        c.created_at,
        coalesce((select min((m->>'at')::timestamptz)
                  from jsonb_array_elements(coalesce(c.transcript, '[]'::jsonb)) m
                  where m->>'w' = 'u'), c.created_at)
      ) as first_contact,
      -- เวลากดแอด = referral ครั้งแรกของแอดที่ห้องนี้ถูกนับให้
      (select min(r.received_at) from public.chat_referrals r
        where r.page_id = c.page_id and r.psid = c.psid and r.ad_id = c.entry_ad_id) as click_at
    from public.chat_customers c
    where c.blocked_at is null
      and (p_days is null or c.created_at >= now() - make_interval(days => p_days))
  ),
  judged as (
    select b.*,
      case
        when b.tags @> array['🔁 ลูกค้าเก่า'] then true
        when b.tags @> array['🆕 ลูกค้าใหม่'] then false
        when b.click_at is not null and b.account_opened_at is not null
             and b.account_opened_at < b.click_at then true
        when b.click_at is not null
             and b.first_contact < b.click_at - make_interval(mins => coalesce(p_gap_minutes, 30)) then true
        when b.click_at is not null then false
        when b.account_opened_at is not null then true
        else null
      end as is_returning
    from base b
  )
  select
    j.id, j.ad_id, j.ad_name, j.is_dm, j.customer_name, j.page_name, j.profile_pic, j.source, j.stage,
    j.is_opened, j.is_waiting, j.is_returning,
    case
      when j.tags @> array['🔁 ลูกค้าเก่า'] or j.tags @> array['🆕 ลูกค้าใหม่'] then 'แอดมินระบุเองด้วยแท็กในห้องแชท'
      when j.is_returning and j.click_at is not null and j.account_opened_at is not null
           and j.account_opened_at < j.click_at then 'เปิดบัญชีไปก่อนจะกดแอดนี้'
      when j.is_returning and j.click_at is not null then
        'เคยคุยกับเพจก่อนกดแอด ' ||
        case when extract(epoch from (j.click_at - j.first_contact)) >= 86400
             then round(extract(epoch from (j.click_at - j.first_contact)) / 86400) || ' วัน'
             when extract(epoch from (j.click_at - j.first_contact)) >= 3600
             then round(extract(epoch from (j.click_at - j.first_contact)) / 3600) || ' ชม.'
             else round(extract(epoch from (j.click_at - j.first_contact)) / 60) || ' นาที' end
      when j.is_returning then 'เปิดบัญชีไปแล้ว แต่ไม่รู้เวลากดแอด'
      when j.is_returning is false then 'ทักครั้งแรกพร้อมกับการกดแอดนี้'
      else 'มาจากคอมเมนต์ — Meta ไม่ส่งเวลากดแอดมา จึงบอกไม่ได้'
    end as why,
    j.first_contact, j.click_at, j.msgs, j.user_msgs, j.trade_id, j.username,
    j.last_message_at, j.created_at
  from judged j
  where j.ad_id is not null;
$$;

revoke all on function public.app_ad_chat_rooms(integer, integer) from public;
grant execute on function public.app_ad_chat_rooms(integer, integer) to authenticated;

-- ตารางรวมยอดต่อแอด — เพิ่มคอลัมน์ เก่า/ใหม่/ไม่ทราบ และแยกยอดเปิดบัญชีของลูกค้าใหม่
drop function if exists public.app_ad_chat_stats(integer);
create or replace function public.app_ad_chat_stats(
  p_days integer default 30,
  p_gap_minutes integer default 30
)
returns table (
  ad_id text,
  ad_name text,
  chats bigint,
  dm bigint,
  comments bigint,
  new_cust bigint,
  old_cust bigint,
  unknown_cust bigint,
  opened bigint,
  opened_new bigint,
  waiting bigint,
  last_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    r.ad_id,
    max(r.ad_name) as ad_name,
    count(*) as chats,
    count(*) filter (where r.is_dm) as dm,
    count(*) filter (where not r.is_dm) as comments,
    count(*) filter (where r.is_returning is false) as new_cust,
    count(*) filter (where r.is_returning) as old_cust,
    count(*) filter (where r.is_returning is null) as unknown_cust,
    count(*) filter (where r.is_opened) as opened,
    count(*) filter (where r.is_opened and r.is_returning is false) as opened_new,
    count(*) filter (where r.is_waiting) as waiting,
    max(r.last_message_at) as last_at
  from public.app_ad_chat_rooms(p_days, p_gap_minutes) r
  group by r.ad_id
  order by count(*) desc, count(*) filter (where r.is_opened) desc;
$$;

revoke all on function public.app_ad_chat_stats(integer, integer) from public;
grant execute on function public.app_ad_chat_stats(integer, integer) to authenticated;

-- ยอดรวมของช่วงเวลา — เพิ่ม เก่า/ใหม่ ของฝั่งที่รู้ที่มาจากแอด
drop function if exists public.app_ad_chat_totals(integer);
create or replace function public.app_ad_chat_totals(
  p_days integer default 30,
  p_gap_minutes integer default 30
)
returns table (
  total bigint,
  with_ad bigint,
  opened bigint,
  ad_new bigint,
  ad_old bigint,
  ad_unknown bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  -- เรียก app_ad_chat_rooms ครั้งเดียวแล้วนับจากผลชุดเดียวกัน (มันสแกนบทสนทนาทุกห้อง เรียกซ้ำ = ช้าฟรี)
  with rooms as (
    select r.is_returning from public.app_ad_chat_rooms(p_days, p_gap_minutes) r
  ),
  everyone as (
    select
      count(*) as total,
      count(*) filter (where c.stage = 'account_opened') as opened
    from public.chat_customers c
    where c.blocked_at is null
      and (p_days is null or c.created_at >= now() - make_interval(days => p_days))
  )
  select
    e.total,
    (select count(*) from rooms) as with_ad,
    e.opened,
    (select count(*) from rooms where is_returning is false) as ad_new,
    (select count(*) from rooms where is_returning) as ad_old,
    (select count(*) from rooms where is_returning is null) as ad_unknown
  from everyone e;
$$;

revoke all on function public.app_ad_chat_totals(integer, integer) from public;
grant execute on function public.app_ad_chat_totals(integer, integer) to authenticated;

-- รายชื่อคนที่ทักมาจากแอดหนึ่ง ๆ (กดที่แถวในตารางแล้วเปิดดู)
create or replace function public.app_ad_chat_people(
  p_ad_id text,
  p_days integer default 30,
  p_gap_minutes integer default 30
)
returns table (
  id text,
  customer_name text,
  page_name text,
  profile_pic text,
  source text,
  is_dm boolean,
  stage text,
  is_opened boolean,
  is_waiting boolean,
  is_returning boolean,
  why text,
  first_contact timestamptz,
  click_at timestamptz,
  msgs integer,
  user_msgs integer,
  trade_id text,
  username text,
  last_message_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    r.id, r.customer_name, r.page_name, r.profile_pic, r.source, r.is_dm, r.stage,
    r.is_opened, r.is_waiting, r.is_returning, r.why,
    r.first_contact, r.click_at, r.msgs, r.user_msgs, r.trade_id, r.username, r.last_message_at
  from public.app_ad_chat_rooms(p_days, p_gap_minutes) r
  where r.ad_id = p_ad_id
  order by r.last_message_at desc nulls last;
$$;

revoke all on function public.app_ad_chat_people(text, integer, integer) from public;
grant execute on function public.app_ad_chat_people(text, integer, integer) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20260907070000_ad_chat_first_click.sql
-- ======================================================================

-- เก็บ "เวลากดแอดครั้งแรก" ไว้ให้ได้ — ตัวตัดสินลูกค้าเก่า/ใหม่ต้องใช้ค่านี้
--
-- ปัญหา: chat_referrals ถูก upsert ด้วยคีย์ (page_id, psid, ad_id) และเขียน received_at ทับทุกครั้ง
-- ลูกค้าที่กดแอดเดิมซ้ำอีกรอบ จะทำให้เวลากดแอด "ขยับไปข้างหน้า" เรื่อย ๆ
-- แล้วลูกค้าใหม่คนนั้นจะถูกจัดเป็น "ลูกค้าเก่า" เพราะดูเหมือนคุยกับเพจก่อนกดแอดหลายชั่วโมง
-- (เจอกับ Nitima Phuangthong: กดแอด 00:46 พร้อมทักครั้งแรก แล้วกดซ้ำ 03:17 → กลายเป็นเก่า)
--
-- แก้ที่ต้นเหตุ: เพิ่มคอลัมน์เวลาครั้งแรกกับตัวนับจำนวนครั้ง แล้วให้ trigger ปกป้องไว้
-- ทำเป็น trigger ไม่ใช่แก้ในฟังก์ชัน edge เพราะ PostgREST upsert เขียนทับทุกคอลัมน์ที่ส่งมา
-- และจะได้คุ้มครองไม่ว่าใครเขียนเข้ามาทางไหน
alter table public.chat_referrals
  add column if not exists first_received_at timestamptz,
  add column if not exists click_count integer not null default 1;

update public.chat_referrals set first_received_at = received_at where first_received_at is null;

create or replace function public.chat_referrals_keep_first_click()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.first_received_at := coalesce(new.first_received_at, new.received_at, now());
    new.click_count := coalesce(new.click_count, 1);
  else
    -- ห้ามให้การกดซ้ำเขียนทับเวลาครั้งแรก — แต่ถ้ามีคน "ส่งค่าใหม่มาตรง ๆ" ให้เคารพค่านั้น
    -- (upsert จาก webhook ไม่ได้ส่งคอลัมน์นี้มา ค่าที่เข้ามาจึงเท่ากับค่าเดิมเสมอ → เข้าทาง else)
    -- ถ้าล็อกตายจะซ่อมข้อมูลที่เพี้ยนไปแล้วไม่ได้เลย
    new.first_received_at := case
      when new.first_received_at is not null
           and new.first_received_at is distinct from old.first_received_at then new.first_received_at
      else coalesce(old.first_received_at, old.received_at, new.received_at)
    end;
    -- นับเพิ่มเฉพาะตอนที่เวลาขยับจริง (= กดแอดใหม่) ไม่ใช่ตอนแก้ ads_context เฉย ๆ
    new.click_count := case
      when new.click_count is distinct from old.click_count then new.click_count
      else coalesce(old.click_count, 1)
        + case when new.received_at > coalesce(old.received_at, new.received_at) then 1 else 0 end
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists chat_referrals_keep_first_click on public.chat_referrals;
create trigger chat_referrals_keep_first_click
  before insert or update on public.chat_referrals
  for each row execute function public.chat_referrals_keep_first_click();

-- ให้ตัวจัดประเภทใช้เวลากดแอด "ครั้งแรก" และบอกจำนวนครั้งที่กดด้วย
-- (ต้อง drop ก่อน เพราะเพิ่มคอลัมน์ clicks ในผลลัพธ์ = เปลี่ยน return type)
drop function if exists public.app_ad_chat_rooms(integer, integer);
create function public.app_ad_chat_rooms(
  p_days integer default 30,
  p_gap_minutes integer default 30
)
returns table (
  id text,
  ad_id text,
  ad_name text,
  is_dm boolean,
  customer_name text,
  page_name text,
  profile_pic text,
  source text,
  stage text,
  is_opened boolean,
  is_waiting boolean,
  is_returning boolean,
  why text,
  first_contact timestamptz,
  click_at timestamptz,
  clicks integer,
  msgs integer,
  user_msgs integer,
  trade_id text,
  username text,
  last_message_at timestamptz,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with base as (
    select
      c.id,
      case when c.entry_ad_id is not null then c.entry_ad_id
           else nullif(c.comment_ad_ids->>0, '') end as ad_id,
      case when c.entry_ad_id is not null then c.entry_ad_name
           else nullif(c.comment_ad_names->>0, '') end as ad_name,
      (c.entry_ad_id is not null) as is_dm,
      c.customer_name, c.page_name, c.profile_pic, c.source, c.stage,
      (c.stage = 'account_opened') as is_opened,
      (c.awaiting_reply is not false) as is_waiting,
      c.tags,
      c.account_opened_at,
      c.message_count as msgs,
      c.user_message_count as user_msgs,
      c.trade_id, c.username,
      c.last_message_at,
      c.created_at,
      -- "เคยคุยกันครั้งแรกเมื่อไร" — เอาเวลาที่เก่าสุดที่เรารู้ ทั้งจากคอลัมน์และจากบทสนทนา
      -- (created_at ก็นับ เพราะห้องถูกสร้างตอนที่ระบบเห็นบทสนทนานี้ครั้งแรก)
      least(
        coalesce(c.first_customer_message_at, c.created_at),
        c.created_at,
        coalesce((select min((m->>'at')::timestamptz)
                  from jsonb_array_elements(coalesce(c.transcript, '[]'::jsonb)) m
                  where m->>'w' = 'u'), c.created_at)
      ) as first_contact,
      -- เวลากดแอด = การกดครั้งแรกของแอดที่ห้องนี้ถูกนับให้ (ห้ามใช้ received_at เพราะการกดซ้ำเขียนทับ)
      (select min(coalesce(r.first_received_at, r.received_at)) from public.chat_referrals r
        where r.page_id = c.page_id and r.psid = c.psid and r.ad_id = c.entry_ad_id) as click_at,
      (select max(r.click_count) from public.chat_referrals r
        where r.page_id = c.page_id and r.psid = c.psid and r.ad_id = c.entry_ad_id) as clicks
    from public.chat_customers c
    where c.blocked_at is null
      and (p_days is null or c.created_at >= now() - make_interval(days => p_days))
  ),
  judged as (
    select b.*,
      case
        when b.tags @> array['🔁 ลูกค้าเก่า'] then true
        when b.tags @> array['🆕 ลูกค้าใหม่'] then false
        when b.click_at is not null and b.account_opened_at is not null
             and b.account_opened_at < b.click_at then true
        when b.click_at is not null
             and b.first_contact < b.click_at - make_interval(mins => coalesce(p_gap_minutes, 30)) then true
        when b.click_at is not null then false
        when b.account_opened_at is not null then true
        else null
      end as is_returning
    from base b
  )
  select
    j.id, j.ad_id, j.ad_name, j.is_dm, j.customer_name, j.page_name, j.profile_pic, j.source, j.stage,
    j.is_opened, j.is_waiting, j.is_returning,
    case
      when j.tags @> array['🔁 ลูกค้าเก่า'] or j.tags @> array['🆕 ลูกค้าใหม่'] then 'แอดมินระบุเองด้วยแท็กในห้องแชท'
      when j.is_returning and j.click_at is not null and j.account_opened_at is not null
           and j.account_opened_at < j.click_at then 'เปิดบัญชีไปก่อนจะกดแอดนี้'
      when j.is_returning and j.click_at is not null then
        'เคยคุยกับเพจก่อนกดแอด ' ||
        case when extract(epoch from (j.click_at - j.first_contact)) >= 86400
             then round(extract(epoch from (j.click_at - j.first_contact)) / 86400) || ' วัน'
             when extract(epoch from (j.click_at - j.first_contact)) >= 3600
             then round(extract(epoch from (j.click_at - j.first_contact)) / 3600) || ' ชม.'
             else round(extract(epoch from (j.click_at - j.first_contact)) / 60) || ' นาที' end
      when j.is_returning then 'เปิดบัญชีไปแล้ว แต่ไม่รู้เวลากดแอด'
      when j.is_returning is false then 'ทักครั้งแรกพร้อมกับการกดแอดนี้'
      else 'มาจากคอมเมนต์ — Meta ไม่ส่งเวลากดแอดมา จึงบอกไม่ได้'
    end as why,
    j.first_contact, j.click_at, coalesce(j.clicks, 1) as clicks, j.msgs, j.user_msgs, j.trade_id, j.username,
    j.last_message_at, j.created_at
  from judged j
  where j.ad_id is not null;
$$;

revoke all on function public.app_ad_chat_rooms(integer, integer) from public;
grant execute on function public.app_ad_chat_rooms(integer, integer) to authenticated;

-- รายชื่อคนที่ทักมาจากแอดหนึ่ง ๆ — เพิ่มจำนวนครั้งที่กดแอด
drop function if exists public.app_ad_chat_people(text, integer, integer);
create function public.app_ad_chat_people(
  p_ad_id text,
  p_days integer default 30,
  p_gap_minutes integer default 30
)
returns table (
  id text,
  customer_name text,
  page_name text,
  profile_pic text,
  source text,
  is_dm boolean,
  stage text,
  is_opened boolean,
  is_waiting boolean,
  is_returning boolean,
  why text,
  first_contact timestamptz,
  click_at timestamptz,
  clicks integer,
  msgs integer,
  user_msgs integer,
  trade_id text,
  username text,
  last_message_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    r.id, r.customer_name, r.page_name, r.profile_pic, r.source, r.is_dm, r.stage,
    r.is_opened, r.is_waiting, r.is_returning, r.why,
    r.first_contact, r.click_at, r.clicks, r.msgs, r.user_msgs, r.trade_id, r.username, r.last_message_at
  from public.app_ad_chat_rooms(p_days, p_gap_minutes) r
  where r.ad_id = p_ad_id
  order by r.last_message_at desc nulls last;
$$;

revoke all on function public.app_ad_chat_people(text, integer, integer) from public;
grant execute on function public.app_ad_chat_people(text, integer, integer) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20260907080000_reply_stats_round_key_unique.sql
-- ======================================================================

-- ซ่อม reply_stats ให้ rebuild-reply-stats บันทึกได้จริง
--
-- อาการ: เรียกฟังก์ชันแล้วได้
--   "บันทึก reply_stats ไม่สำเร็จ: there is no unique or exclusion constraint matching the ON CONFLICT specification"
-- (ไม่ใช่บั๊กที่เพิ่งเกิด — เจอตอนไล่ยิงทดสอบ edge function ทุกตัวหลัง redeploy)
--
-- สาเหตุ: ตารางในโปรเจกต์นี้เพี้ยนไปจากที่ supabase/legacy/01-consolidated-legacy.sql กำหนดไว้ 2 จุด
--   1) unique index ของ round_key ในฐานข้อมูลจริงเป็น partial index (... where round_key is not null)
--      Postgres ไม่ใช้ partial index มาอนุมาน ON CONFLICT (round_key) นอกจากคำสั่ง insert
--      จะเขียน where เดิมซ้ำมาด้วย ซึ่ง upsert ของ PostgREST/supabase-js เขียนไม่ได้ → พังทุกครั้ง
--   2) replied_at ยังเป็น not null ทั้งที่ฟังก์ชันต้องบันทึกรอบที่ "ยังไม่มีใครตอบ" (replied_at = null)
--      ถ้าแก้แต่ index จะไปพังต่อที่ not-null violation ทันที
--
-- เลือกแก้ที่ฐานข้อมูล ไม่ใช่เลี่ยง ON CONFLICT ในฟังก์ชัน เพราะ unique index ปกติคือตัวกัน
-- "1 รอบการรอ = 1 แถว" ตัวจริง ถ้าเปลี่ยนไปใช้ delete-then-insert จะยังเปิดช่องให้แถวซ้ำ
-- เวลามีสองคำขอทำงานพร้อมกัน และเสียการอัปเดตทับแบบ atomic ไปเปล่า ๆ
-- (unique index ปกติยอมให้ค่า null ซ้ำกันได้อยู่แล้ว แถวที่ไม่มี round_key จึงไม่ต้องกลัว)

alter table public.reply_stats alter column replied_at drop not null;

-- เติมคีย์ให้แถวเดิมที่ messenger-reply บันทึกไว้ตอนกดส่งในแอป (โปรเจกต์นี้ round_key ว่างทั้งตาราง)
-- ต้องเติมด้วยสูตรเดียวกับที่ rebuild-reply-stats คิด (conversation_id|epoch_ms ของข้อความที่เริ่มรอบ)
-- ไม่งั้น job จะสรุปรอบเดิมออกมาเป็นแถวใหม่ แล้วรีพอร์ตนับซ้ำ — และแถวคีย์ว่างจะค้างตลอด
-- เพราะตัวลบ "ซากรอบเก่า" ในฟังก์ชันข้ามแถวที่ไม่มี round_key
update public.reply_stats
set round_key = conversation_id || '|' || (extract(epoch from msg_at) * 1000)::bigint::text,
    source = coalesce(source, 'app'),
    replied_by = coalesce(replied_by, email)
where round_key is null and conversation_id is not null and msg_at is not null;

-- กันเหนียว: ถ้าการเติมคีย์ทำให้เกิดคีย์ซ้ำ (แถวเดิมบันทึกรอบเดียวกันไว้สองครั้ง)
-- ให้เหลือแถวใหม่สุดของคีย์นั้นไว้แถวเดียว ไม่งั้น create unique index จะล้มทั้ง migration
delete from public.reply_stats r
where r.round_key is not null
  and exists (
    select 1 from public.reply_stats k
    where k.round_key = r.round_key
      and (k.created_at, k.id) > (r.created_at, r.id)
  );

drop index if exists public.reply_stats_round_key_uidx;
create unique index if not exists reply_stats_round_uk on public.reply_stats (round_key);

-- index ที่ legacy กำหนดไว้แต่โปรเจกต์นี้ไม่มี — หน้ารีพอร์ตกรองด้วย (page_id, msg_at) เสมอ
create index if not exists reply_stats_page_day_idx on public.reply_stats (page_id, msg_at desc);

comment on column public.reply_stats.round_key is 'conversation_id|epoch_ms ของข้อความลูกค้าที่เริ่มรอ — กันบันทึกซ้ำเมื่อรัน job สรุปหลายรอบ';
comment on column public.reply_stats.source is 'app = ตอบผ่านเว็บแอป, page = ตอบจากกล่องข้อความเพจ, unanswered = ยังไม่มีใครตอบ, missed = ทักซ้ำหลังเงียบนาน, closed = ลูกค้าปิดบทสนทนาเอง';

-- ======================================================================
-- FILE: supabase/migrations/20260907080000_role_owner_admin_ads.sql
-- ======================================================================

-- เพิ่มบทบาท owner / ads และลดสิทธิ์การ "มองเห็น" ของ admin
--
-- โครงเดิมมีสองบทบาท: admin (เห็นทุกอย่าง) กับ analyze_only (เลือกเมนูเอง)
-- ของใหม่แยก "อำนาจกับข้อมูล" ออกจาก "เมนู/ตั้งค่าที่มองเห็น":
--   owner        — ทำได้ทุกอย่าง
--   ads (ยิงแอด) — เห็นทุกเมนู แต่ตั้งค่าเห็นแค่ข้อความบันทึกไว้
--   admin        — เห็นเมนูงานลูกค้า ตั้งค่าเห็นแค่ข้อความบันทึกไว้
--                  แต่ยังตอบแชททุกเพจ แก้ข้อมูลลูกค้า และให้สิทธิ์ TradingView ได้เต็มที่
--   analyze_only — เหมือนเดิม (เลือกเมนู/เพจ/บัญชี/หัวข้อตั้งค่าเองทีละอัน)
--
-- สำคัญ: app_is_admin() ยังเป็นจริงกับ owner/admin/ads เพราะ policy เขียนข้อมูลลูกค้าทั้งระบบ
-- อ้างฟังก์ชันนี้อยู่ ถ้าตัด admin ออกจากตัวนี้ แอดมินจะแก้ข้อมูลลูกค้าไม่ได้ทันที
-- ซึ่งขัดกับที่ต้องการ (แอดมินต้องทำงานลูกค้าได้เหมือนสิทธิ์สูงสุด)
-- ส่วนการจำกัด "เมนู/ตั้งค่า" ไปอยู่ที่ app_role_tabs() / app_has_setting() แทน

-- บทบาทที่ยอมรับ (กันค่าพิมพ์ผิดหลุดเข้ามาแล้วกลายเป็นไม่มีสิทธิ์อะไรเลยแบบเงียบ ๆ)
alter table public.user_permissions drop constraint if exists user_permissions_role_check;
alter table public.user_permissions
  add constraint user_permissions_role_check
  check (role in ('owner', 'ads', 'admin', 'analyze_only'));

create or replace function public.app_role()
returns text
language sql
stable
set search_path = public
as $$
  select p.role
  from public.user_permissions p
  where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1
$$;

revoke all on function public.app_role() from public;
grant execute on function public.app_role() to authenticated;

create or replace function public.app_is_owner()
returns boolean
language sql
stable
set search_path = public
as $$ select public.app_role() = 'owner' $$;

revoke all on function public.app_is_owner() from public;
grant execute on function public.app_is_owner() to authenticated;

-- "มีอำนาจกับข้อมูลเต็มที่" — ชื่อฟังก์ชันยังเป็น app_is_admin เพราะ policy ทั้งระบบเรียกชื่อนี้
create or replace function public.app_is_admin()
returns boolean
language sql
stable
set search_path = public
as $$ select public.app_role() in ('owner', 'admin', 'ads') $$;

-- เมนูที่บทบาทนั้นเห็น — null = เห็นทุกเมนู (ต้องตรงกับ lib/constants/roles.js)
create or replace function public.app_role_tabs()
returns jsonb
language sql
stable
set search_path = public
as $$
  select case public.app_role()
    when 'owner' then null
    when 'ads' then null
    when 'admin' then '["overview","inbox","ad_chats","feed","customerdb","customer_list","leaderboard","tv_members","settings"]'::jsonb
    else coalesce((
      select p.allowed_tabs from public.user_permissions p
      where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', '')) limit 1
    ), '[]'::jsonb)
  end
$$;

revoke all on function public.app_role_tabs() from public;
grant execute on function public.app_role_tabs() to authenticated;

-- เมนูนี้เข้าได้ไหม — owner/ads ได้ทุกเมนู, admin ตามลิสต์, analyze_only ตามที่มอบไว้
create or replace function public.app_has_any_tab(required_tabs text[])
returns boolean
language sql
stable
set search_path = public
as $$
  select case
    when public.app_role() is null then false
    when public.app_role_tabs() is null then true
    else public.app_role_tabs() ?| required_tabs
  end
$$;

-- หัวข้อตั้งค่านี้แก้ได้ไหม — owner ได้ทุกหัวข้อ, admin/ads ได้แค่ข้อความบันทึกไว้
create or replace function public.app_has_setting(required_setting text)
returns boolean
language sql
stable
set search_path = public
as $$
  select case public.app_role()
    when 'owner' then true
    when 'admin' then required_setting = 'savedreplies'
    when 'ads' then required_setting = 'savedreplies'
    when 'analyze_only' then exists(
      select 1 from public.user_permissions p
      where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
        and p.allowed_tabs ? 'settings'
        and p.allowed_settings ? required_setting)
    else false
  end
$$;

-- เพจที่จำกัดไว้ — ใช้กับ analyze_only เท่านั้นเหมือนเดิม
-- (owner/admin/ads ผ่านทาง app_is_admin() อยู่แล้ว จึงตอบเป็นลิสต์ว่างได้)
create or replace function public.app_allowed_pages()
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce((
    select p.allowed_pages
    from public.user_permissions p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and p.role = 'analyze_only'
    limit 1
  ), '[]'::jsonb)
$$;

-- บัญชีเจ้าของระบบต้องเป็น owner ไม่งั้นพอ admin ถูกลดสิทธิ์
-- จะเข้าหน้าตั้งค่า/สิทธิ์ผู้ใช้ไม่ได้อีกเลย (ล็อกตัวเองออกจากระบบของตัวเอง)
-- ที่เหลือคงเป็น admin ไว้ตามที่เจ้าของระบบเลือก แล้วปรับเป็นบทบาทอื่นได้เองในหน้าสิทธิ์ผู้ใช้
update public.user_permissions set role = 'owner'
where lower(email) = 'danaiwut077@gmail.com';

-- ======================================================================
-- FILE: supabase/migrations/20260907090000_atomic_transcript_append.sql
-- ======================================================================

-- ต่อข้อความเข้า transcript แบบ atomic — แก้ปัญหาแอดมินส่งพร้อมกันแล้วข้อความหาย
--
-- อาการที่เจอ: แอดมินสองคนกดส่งพร้อมกัน ข้อความของคนหนึ่งหายจากห้อง แล้วโผล่กลับมา
-- ทีหลังโดยขึ้นว่า "ตอบจากเพจ" แทนชื่อคนตอบ
--
-- สาเหตุ: ทั้ง messenger-reply และ meta-webhook ทำ read-modify-write กับคอลัมน์ transcript
-- (อ่านอาร์เรย์ทั้งก้อน → ต่อรายการใหม่ในโค้ด → เขียนทับทั้งก้อน)
-- สองคำขอที่ทำพร้อมกันจึงอ่านสภาพเดียวกัน แล้วคนเขียนทีหลังทับรายการของคนแรกหายไป
-- (ยืนยันจากข้อมูลจริง: ข้อความ "Fhhh" ในห้อง Danaiwut Jantanee ไม่มีทั้ง by และ via
--  = ไม่ใช่รายการที่แอปเขียน แต่เป็น echo จาก Meta ที่มาแทนของที่หายไป)
-- ส่วนที่ขึ้นว่า "ตอบจากเพจ" เพราะ echo ของ Meta ไม่มีตัวตนแอดมินมาด้วย
--
-- วิธีแก้: ให้ฐานข้อมูลเป็นคนต่ออาร์เรย์ (transcript || p_items) ในคำสั่ง update เดียว
-- Postgres ล็อกแถวระหว่าง update อยู่แล้ว การต่อของสองคำขอจึงลงครบทั้งคู่
--
-- อีกจุดที่แก้พร้อมกัน: last_reply_by จะไม่ถูกลบทิ้งเมื่อผู้เรียกไม่รู้ว่าใครตอบ
-- (echo จาก Meta ส่ง p_reply_by ว่างมา เดิมเขียนทับชื่อคนตอบเป็นค่าว่าง)
create or replace function public.app_append_page_messages(
  p_id text,
  p_items jsonb,
  p_reply_text text default null,
  p_reply_by text default null,
  p_at timestamptz default now(),
  p_lang text default null
)
returns jsonb
language sql
security invoker
set search_path = public
as $$
  update public.chat_customers c
  set transcript = coalesce(c.transcript, '[]'::jsonb) || coalesce(p_items, '[]'::jsonb),
      awaiting_reply = false,
      unread = false,
      read_at = p_at,
      last_reply_text = coalesce(left(nullif(p_reply_text, ''), 300), c.last_reply_text),
      -- ผู้เรียกที่ไม่รู้ชื่อคนตอบ (echo) ต้องไม่ลบชื่อที่บันทึกไว้แล้ว
      last_reply_by = coalesce(nullif(p_reply_by, ''), c.last_reply_by),
      last_reply_at = p_at,
      last_message_at = greatest(coalesce(c.last_message_at, p_at), p_at),
      cust_lang = coalesce(nullif(p_lang, ''), c.cust_lang),
      updated_at = p_at
  where c.id = p_id
  returning jsonb_build_object(
    'ok', true,
    'len', jsonb_array_length(c.transcript),
    'last_reply_by', c.last_reply_by
  );
$$;

revoke all on function public.app_append_page_messages(text, jsonb, text, text, timestamptz, text) from public;
grant execute on function public.app_append_page_messages(text, jsonb, text, text, timestamptz, text) to authenticated, service_role;

-- ======================================================================
-- FILE: supabase/migrations/20260907100000_normalize_customer_country.sql
-- ======================================================================

-- รวมชื่อประเทศให้เป็นค่ามาตรฐานเดียว (ดู lib/constants/countries.js)
--
-- ในฐานข้อมูลจริงมีทั้ง "ประเทศไทย" 768 แถว และ "ไทย" 108 แถว = ประเทศเดียวกัน
-- แต่ตัวกรองประเทศในกล่องแชทแยกเป็นสองกลุ่ม · และมีค่าที่แปลว่า "ยังไม่รู้" อีก 200+ แถว
-- ("ภาษาอังกฤษ (ยังระบุประเทศไม่ได้)", "ไม่สามารถระบุประเทศ") ซึ่งกลายเป็นกลุ่มขยะในตัวกรอง
--
-- ค่ามาตรฐาน = ชื่อสั้น ("ไทย") · ยังไม่รู้ = null (ให้ตัวตรวจประเทศเขียนทับได้ทีหลัง)
update public.chat_customers
set country = 'ไทย', updated_at = now()
where country in ('ประเทศไทย', 'Thailand', 'TH');

update public.chat_customers
set country = null, updated_at = now()
where country in ('', '-', 'ไม่ทราบ', 'ไม่พบประเทศ', 'ไม่พบข้อมูลประเทศ',
                  'ไม่สามารถระบุประเทศ', 'ไม่สามารถระบุประเทศได้',
                  'ภาษาอังกฤษ (ยังระบุประเทศไม่ได้)');

-- ======================================================================
-- FILE: supabase/migrations/20260907110000_mark_read_scope.sql
-- ======================================================================

-- ทำเครื่องหมาย "อ่านแล้ว" ทั้งขอบเขต ไม่ใช่แค่ห้องที่โหลดมาแล้ว
--
-- รอบก่อนผมทำปุ่มที่เคลียร์เฉพาะห้องใน list ที่หน้าเว็บโหลดไว้ ซึ่ง query จำกัด 200 ห้อง
-- ระบบมีลูกค้า 1,400+ คน ค้างอ่าน 145 ห้อง → กดแล้วจุดแดงบนแท็บไม่หาย เพราะตัวนับจุดแดง
-- นับจากฐานข้อมูลทั้งหมด ไม่ได้นับจาก list ที่โหลด (จึงดูเหมือนปุ่มใช้ไม่ได้)
--
-- ฟังก์ชันนี้อัปเดตทุกห้องที่เข้าเงื่อนไขจริงในฐานข้อมูล โดยขอบเขตต้องตรงกับตัวนับจุดแดง
-- security invoker = ยังอยู่ใต้ RLS/สิทธิ์คอลัมน์ของคนที่กดเหมือนการอัปเดตปกติ
create or replace function public.app_mark_read_scope(
  p_scope text default 'all',        -- all | messenger | line | instagram | comments
  p_page_ids text[] default null     -- null = ไม่จำกัดเพจ
)
returns integer
language sql
volatile
security invoker
set search_path = public
as $$
  with upd as (
    update public.chat_customers c
    set unread = false,
        read_at = now(),
        updated_at = now()
    where c.unread = true
      and c.blocked_at is null
      -- ห้อง LINE ไม่ได้ผูกกับเพจ Facebook จึงไม่ใช้ตัวกรองเพจกับมัน
      -- (ให้ตรงกับตัวนับจุดแดงของ LINE ที่ไม่กรองเพจเหมือนกัน ไม่งั้นกดแล้วอัปเดต 0 ห้อง)
      and (p_page_ids is null or cardinality(p_page_ids) = 0
           or c.source = 'line' or c.page_id = any(p_page_ids))
      and case p_scope
        when 'messenger' then c.id not like 'fbc_%'
          and (c.source is null or c.source not in ('comment', 'line', 'instagram'))
        when 'line' then c.source = 'line'
        when 'instagram' then c.source = 'instagram'
        when 'comments' then (c.source = 'comment' or c.id like 'fbc_%')
        else true
      end
    returning 1
  )
  select coalesce(count(*), 0)::int from upd;
$$;

revoke all on function public.app_mark_read_scope(text, text[]) from public;
grant execute on function public.app_mark_read_scope(text, text[]) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20260908060000_line_audience_groups.sql
-- ======================================================================

-- จดว่าแท็กไหนถูกอัปโหลดเป็น "กลุ่มผู้ชม" ของ LINE ไปแล้ว และมีใครอยู่ในกลุ่มนั้น
--
-- ทำไมต้องจดเอง: LINE ไม่มี API อ่านรายชื่อสมาชิกของกลุ่มผู้ชม
-- (มีแต่ audienceCount เป็นตัวเลขรวม) จึงเทียบไม่ได้ว่าใครอยู่ในกลุ่มแล้วบ้าง
-- ถ้าไม่จดไว้ ทางเดียวคือลบทั้งกลุ่มแล้วสร้างใหม่ทุกครั้งที่แท็กเปลี่ยน
-- ซึ่งทำให้ audienceGroupId เปลี่ยน และบรอดแคสต์ที่ตั้งไว้ใน LINE OA Manager พัง
--
-- มีตารางนี้แล้ว: เพิ่มคนใหม่ใช้ PUT /audienceGroup/upload (id เดิม ไม่พัง)
-- ต้องลบทั้งกลุ่มเฉพาะกรณีมีคนถูกถอดแท็กออก เพราะ LINE ไม่มี endpoint ลบสมาชิกทีละคน
create table if not exists public.line_audience_groups (
  tag text primary key,
  audience_group_id bigint not null,
  -- รายชื่อ LINE userId ที่เราอัปโหลดเข้ากลุ่มนี้ไปแล้ว
  member_psids text[] not null default '{}',
  -- LINE ให้กลุ่มอายุ 180 วัน ต้องสร้างใหม่ก่อนหมด ไม่งั้นกลุ่มหายไปเอง
  expire_at timestamptz,
  last_synced_at timestamptz not null default now(),
  last_error text,
  updated_at timestamptz not null default now()
);

comment on table public.line_audience_groups is
  'แท็กในระบบ → กลุ่มผู้ชมของ LINE (แท็กแชทของ LINE ไม่มี API จึงใช้กลุ่มผู้ชมแทน)';

alter table public.line_audience_groups enable row level security;

-- อ่านได้ทุกคนที่เข้าหน้าตอบแชทได้ (ไว้โชว์สถานะซิงก์) เขียนได้เฉพาะฝั่งเซิร์ฟเวอร์
drop policy if exists line_audience_groups_read on public.line_audience_groups;
create policy line_audience_groups_read on public.line_audience_groups
  for select to authenticated
  using (public.app_has_any_tab(array['inbox', 'chat']));

revoke all on public.line_audience_groups from anon, authenticated;
grant select on public.line_audience_groups to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20260909000000_comment_from_id.sql
-- ======================================================================

-- เก็บ Facebook user id ของผู้คอมเมนต์ (v.from.id จาก webhook) ไว้แท็ก @[user_id] ตอนตอบกลับ
-- ให้ข้อความที่ตอบผ่านเว็บมีชื่อผู้คอมเมนต์เป็น mention สีน้ำเงินเหมือนตอบผ่านเพจเองโดยตรง
alter table public.chat_customers
  add column if not exists comment_from_id text;

-- ======================================================================
-- FILE: supabase/migrations/20260911090000_crm_api_tradingview.sql
-- ======================================================================

-- เพิ่มช่องข้อมูล TradingView ให้ CRM API (supabase/functions/crm-customers)
--
-- ของเดิม (api_clients, crm_customers_page, crm_deleted_customers_page,
-- crm_rate_limit_hit, crm_deleted_customers, api_rate_limits) ถูก deploy ตรง
-- ไปที่ฐานข้อมูล/edge function โดยไม่มี migration ไฟล์อยู่ใน repo นี้มาก่อน
-- (เห็นตอนเช็ค `supabase migrations list` เทียบกับ git — migration ชื่อ
-- "crm_api" มีอยู่จริงในโปรเจกต์ แต่ไม่มีไฟล์ต้นทางในนี้เลย) ไฟล์นี้จึง "ต่อ" จาก
-- ของเดิมเท่านั้น ไม่แตะ/ไม่สร้างซ้ำของที่มีอยู่แล้ว — ใครดู diff ของไฟล์นี้แล้ว
-- งงว่า api_clients มาจากไหน ให้รู้ไว้ว่ามันมีอยู่ก่อนไฟล์นี้แล้ว
--
-- รูปแบบฟังก์ชัน/ทริกเกอร์ในไฟล์นี้ตั้งใจให้ตรงกับที่มีอยู่แล้ว
-- (ชื่อพารามิเตอร์ p_since/p_after_at/p_after_id/p_limit, ชื่อทริกเกอร์
-- <table>_touch_updated_at / <table>_log_delete) เพื่อให้อ่านคู่กันได้

-- ---------- 1. updated_at ขยับเองเสมอ ----------
-- incremental sync ของ CRM อิงคอลัมน์นี้ ถ้า write path ไหนลืมเซ็ต (เดิมเซ็ตมือ
-- กระจายอยู่หลายจุดในโค้ดแอป) แถวนั้นจะถูกข้ามถาวรและเงียบมาก จึงบังคับที่ trigger
create or replace function public.tv_access_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists tv_access_touch_updated_at on public.tv_access;
create trigger tv_access_touch_updated_at
  before update on public.tv_access
  for each row execute function public.tv_access_touch_updated_at();

-- id ต่อท้ายเป็นตัวตัดสินตอน updated_at เท่ากัน (bulk update ในงาน sync แตะหลายแถว
-- ใน transaction เดียว ได้เวลาเดียวกันเป๊ะ)
create index if not exists tv_access_updated_at_idx
  on public.tv_access (updated_at, id);

-- ---------- 2. tombstone ของสิทธิ์ที่ถูกลบ ----------
-- ลบสคริปต์ใน tv_scripts จะ cascade ลบ tv_access ของสคริปต์นั้นทั้งหมด ถ้าไม่บันทึกไว้
-- CRM จะยังโชว์ว่าลูกค้ามีสิทธิ์อินดี้ตัวที่ไม่มีอยู่แล้ว (incremental sync เห็นแต่
-- "แถวที่เปลี่ยน" ไม่เห็น "แถวที่หายไป")
create table if not exists public.crm_deleted_tv_access (
  id bigint primary key,
  username text,
  pine_id text,
  deleted_at timestamptz not null default now()
);

create index if not exists crm_deleted_tv_access_at_idx
  on public.crm_deleted_tv_access (deleted_at, id);

alter table public.crm_deleted_tv_access enable row level security;
-- ไม่มี policy ให้ anon/authenticated — อ่านได้ทาง service role (edge function) เท่านั้น

create or replace function public.tv_access_log_delete()
returns trigger
language plpgsql
as $$
begin
  insert into public.crm_deleted_tv_access (id, username, pine_id, deleted_at)
  values (old.id, old.username, old.pine_id, now())
  on conflict (id) do update
    set deleted_at = now(), username = excluded.username, pine_id = excluded.pine_id;
  return old;
end;
$$;

drop trigger if exists tv_access_log_delete on public.tv_access;
create trigger tv_access_log_delete
  after delete on public.tv_access
  for each row execute function public.tv_access_log_delete();

-- ---------- 3. คิวรีของ API: สิทธิ์ TradingView ----------
-- หนึ่งแถว = ลูกค้าหนึ่งคนต่ออินดี้หนึ่งตัว คนหนึ่งมีได้หลายแถว
-- คอลัมน์ที่ปล่อยออกล็อกไว้ที่ RETURNS TABLE นี้ที่เดียว — เพิ่มคอลัมน์ใน tv_access
-- เฉย ๆ ไม่รั่วออก API ต้องมาแก้ที่ฟังก์ชันนี้อย่างตั้งใจ
--
-- ที่ตั้งใจ "ไม่" ปล่อยออก: granted_by/edited_by/edited_at (อีเมลพนักงานที่ให้สิทธิ์
-- เป็น PII ของทีมเรา ไม่ใช่ของลูกค้า), last_error/tv_verify_error (debug ภายใน),
-- previous_expiration/new_expiration (ค่าชั่วคราวตอนต่ออายุ), last_synced_at
create or replace function public.crm_tradingview_page(
  p_since timestamptz default null,
  p_after_at timestamptz default null,
  p_after_id bigint default null,
  p_limit int default 200,
  p_username text default null,
  p_trade_id text default null,
  p_pine_id text default null,
  p_brand_id bigint default null,
  p_status text default null,
  p_id bigint default null
)
returns table (
  id bigint,
  username text,
  display_name text,
  email text,
  trade_id text,
  pine_id text,
  indicator_name text,
  script_key text,
  brand_id bigint,
  brand_name text,
  lot text,
  status text,
  membership_type text,
  member_type text,
  channel text,
  contact_channel text,
  granted_at timestamptz,
  last_granted_at timestamptz,
  tv_granted_at timestamptz,
  expiration timestamptz,
  tv_expiration timestamptz,
  tv_access_verified boolean,
  tv_verified_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select
    a.id, a.username, a.display_name, a.email, a.trade_id, a.pine_id,
    s.name, s.script_key, a.brand_id, b.name,
    a.lot, a.status, a.membership_type, a.member_type, a.channel, a.contact_channel,
    a.granted_at, a.last_granted_at, a.tv_granted_at,
    a.expiration, a.tv_expiration, a.tv_access_verified, a.tv_verified_at,
    a.created_at, a.updated_at
  from public.tv_access a
  left join public.tv_scripts s on s.pine_id = a.pine_id
  left join public.tv_brands b on b.id = a.brand_id
  where
    case
      when p_id is not null then a.id = p_id
      else
        (p_since is null or a.updated_at >= p_since)
        and (p_after_at is null or (a.updated_at, a.id) > (p_after_at, p_after_id))
        and (p_username is null or lower(a.username) = lower(p_username))
        and (p_trade_id is null or a.trade_id = p_trade_id)
        and (p_pine_id is null or a.pine_id = p_pine_id)
        and (p_brand_id is null or a.brand_id = p_brand_id)
        and (p_status is null or a.status = p_status)
    end
  order by a.updated_at asc, a.id asc
  limit case when p_id is not null then 1 else greatest(1, least(coalesce(p_limit, 200), 1000)) + 1 end;
$$;

-- ---------- 4. คิวรีของ API: สิทธิ์ที่ถูกลบ ----------
create or replace function public.crm_deleted_tv_page(
  p_since timestamptz default null,
  p_after_at timestamptz default null,
  p_after_id bigint default null,
  p_limit int default 200
)
returns table (
  id bigint,
  username text,
  pine_id text,
  deleted_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select d.id, d.username, d.pine_id, d.deleted_at
  from public.crm_deleted_tv_access d
  where (p_since is null or d.deleted_at >= p_since)
    and (p_after_at is null or (d.deleted_at, d.id) > (p_after_at, p_after_id))
  order by d.deleted_at asc, d.id asc
  limit greatest(1, least(coalesce(p_limit, 200), 1000)) + 1;
$$;

-- เรียกได้เฉพาะ service role (edge function) ไม่ให้กลายเป็นช่องอ่านข้อมูลจาก browser
revoke all on function public.crm_tradingview_page(timestamptz, timestamptz, bigint, int, text, text, text, bigint, text, bigint) from public;
revoke all on function public.crm_deleted_tv_page(timestamptz, timestamptz, bigint, int) from public;
grant execute on function public.crm_tradingview_page(timestamptz, timestamptz, bigint, int, text, text, text, bigint, text, bigint) to service_role;
grant execute on function public.crm_deleted_tv_page(timestamptz, timestamptz, bigint, int) to service_role;

-- ======================================================================
-- FILE: supabase/migrations/20260914032000_tv_indicator_members.sql
-- ======================================================================

-- หน้า "จัดการสมาชิก Indicator ของ <แบรนด์>" — ตารางสมาชิกแบบละเอียดต่อแบรนด์เดียว (เช่น BeSight)
-- เพิ่มคอลัมน์ที่หน้าจอนี้ต้องใช้แต่ tv_access ยังไม่มี + โควตา Lot ต่อเดือนของแบรนด์ + ตาราง cache ยอด Lot จริงจาก broker

alter table public.tv_access add column if not exists phone text;
alter table public.tv_access add column if not exists country text;
alter table public.tv_access add column if not exists telegram text;
comment on column public.tv_access.phone is 'เบอร์โทรลูกค้า — กรอกเองตอนเพิ่ม/แก้ไขสมาชิก (tv_access ไม่ได้ join กับ chat_customers)';
comment on column public.tv_access.country is 'ประเทศลูกค้า — กรอกเอง เหมือน phone';
comment on column public.tv_access.telegram is 'Telegram handle/ID ของลูกค้า — แยกจาก contact_channel ซึ่งเป็นแค่ช่องทางที่ติดต่อเข้ามา';

-- โควตา Lot ที่สมาชิกต้องเทรดให้ถึงต่อเดือน ตั้งค่าได้ต่อแบรนด์ (การ์ด "Lot ที่ต้องจ่าย/เดือน")
alter table public.tv_brands add column if not exists lot_quota_per_month numeric not null default 3;
comment on column public.tv_brands.lot_quota_per_month is 'โควตา lot ต่อเดือนที่สมาชิกต้องเทรดให้ถึง เพื่อ "ผ่านเกณฑ์" — แก้ได้จากหน้าจัดการสมาชิก';

-- แคชยอด lot จริงที่ดึงจาก broker (api.trdapi.com/webhook/check-lot) ต่อ trade_id ต่อช่วงเดือน
-- ไม่ดึงสดทุกครั้งที่เปิดหน้า เพราะ API คืนยอดของทุกบัญชีใต้ IB มาทีเดียว (พารามิเตอร์ tradeid ไม่กรอง)
-- แอดมินกด "ตรวจ Lot ทุกคน" เพื่อรีเฟรชค่าที่ตารางนี้แทน
create table if not exists public.tv_lot_usage (
  id bigint generated always as identity primary key,
  trade_id text not null,
  period_start date not null,
  period_end date not null,
  lots numeric not null default 0,
  campaign_name text,
  fetched_at timestamptz not null default now(),
  unique (trade_id, period_start, period_end)
);
comment on table public.tv_lot_usage is 'แคชยอด lot จริงต่อ trade_id ต่อช่วงเดือน ดึงจาก broker ผ่าน edge function tradingview action=refresh_lots';

alter table public.tv_lot_usage enable row level security;
drop policy if exists "tv_lot_usage read" on public.tv_lot_usage;
create policy "tv_lot_usage read" on public.tv_lot_usage for select to authenticated using (public.app_has_tab('tv_members'));
-- เขียนได้เฉพาะ service role (edge function เท่านั้น) — ไม่มี policy insert/update/delete ให้ authenticated

create index if not exists tv_lot_usage_period_idx on public.tv_lot_usage (period_start, period_end);

-- ======================================================================
-- FILE: supabase/migrations/20260914040000_crm_api_tradingview_contact_fields.sql
-- ======================================================================

-- เพิ่ม phone/country/telegram/แหล่งที่มา (member_type) ให้ CRM API /tradingview
-- คอลัมน์เหล่านี้เพิ่งเพิ่มใน tv_access (migration tv_indicator_members) แต่ยังไม่เคยปล่อยออก API
-- ต้อง drop ก่อน create เพราะเปลี่ยน RETURNS TABLE (เพิ่มคอลัมน์) ไม่ใช่แค่เปลี่ยน body

drop function if exists public.crm_tradingview_page(timestamptz, timestamptz, bigint, int, text, text, text, bigint, text, bigint);

create or replace function public.crm_tradingview_page(
  p_since timestamptz default null,
  p_after_at timestamptz default null,
  p_after_id bigint default null,
  p_limit int default 200,
  p_username text default null,
  p_trade_id text default null,
  p_pine_id text default null,
  p_brand_id bigint default null,
  p_status text default null,
  p_id bigint default null
)
returns table (
  id bigint,
  username text,
  display_name text,
  email text,
  phone text,
  country text,
  telegram text,
  trade_id text,
  pine_id text,
  indicator_name text,
  script_key text,
  brand_id bigint,
  brand_name text,
  lot text,
  status text,
  membership_type text,
  member_type text,
  channel text,
  contact_channel text,
  granted_at timestamptz,
  last_granted_at timestamptz,
  tv_granted_at timestamptz,
  expiration timestamptz,
  tv_expiration timestamptz,
  tv_access_verified boolean,
  tv_verified_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path to 'public'
as $$
  select
    a.id, a.username, a.display_name, a.email, a.phone, a.country, a.telegram, a.trade_id, a.pine_id,
    s.name, s.script_key, a.brand_id, b.name,
    a.lot, a.status, a.membership_type, a.member_type, a.channel, a.contact_channel,
    a.granted_at, a.last_granted_at, a.tv_granted_at,
    a.expiration, a.tv_expiration, a.tv_access_verified, a.tv_verified_at,
    a.created_at, a.updated_at
  from public.tv_access a
  left join public.tv_scripts s on s.pine_id = a.pine_id
  left join public.tv_brands b on b.id = a.brand_id
  where
    case
      when p_id is not null then a.id = p_id
      else
        (p_since is null or a.updated_at >= p_since)
        and (p_after_at is null or (a.updated_at, a.id) > (p_after_at, p_after_id))
        and (p_username is null or lower(a.username) = lower(p_username))
        and (p_trade_id is null or a.trade_id = p_trade_id)
        and (p_pine_id is null or a.pine_id = p_pine_id)
        and (p_brand_id is null or a.brand_id = p_brand_id)
        and (p_status is null or a.status = p_status)
    end
  order by a.updated_at asc, a.id asc
  limit case when p_id is not null then 1 else greatest(1, least(coalesce(p_limit, 200), 1000)) + 1 end;
$$;

revoke all on function public.crm_tradingview_page(timestamptz, timestamptz, bigint, int, text, text, text, bigint, text, bigint) from public;
grant execute on function public.crm_tradingview_page(timestamptz, timestamptz, bigint, int, text, text, text, bigint, text, bigint) to service_role;

-- ======================================================================
-- FILE: supabase/migrations/20260915100000_chat_customers_broker.sql
-- ======================================================================

-- เพิ่มป้ายกำกับ broker ให้ลูกค้าแต่ละคน (XM เป็นค่าเริ่มต้น/หลัก, Exness เป็นตัวเลือกรอง)
-- แค่ป้ายกำกับที่แอดมินเลือกเองในหน้าตอบแชท ไม่ได้เช็คจริงกับฝั่ง broker (ระบบเช็คไอดีเทรดตอนนี้
-- ผูกกับ XM เท่านั้น — ยังไม่มี endpoint เช็คของ Exness)
alter table public.chat_customers
  add column if not exists broker text not null default 'XM';

alter table public.chat_customers
  drop constraint if exists chat_customers_broker_check;
alter table public.chat_customers
  add constraint chat_customers_broker_check check (broker in ('XM', 'Exness'));

comment on column public.chat_customers.broker is 'broker ที่แอดมินระบุเอง (XM หลัก / Exness รอง) — ป้ายกำกับเท่านั้น ไม่ได้เช็คจริง';

-- ======================================================================
-- FILE: supabase/migrations/20260916090000_tv_access_broker.sql
-- ======================================================================

-- broker ของบัญชีเทรด (XM หลัก / Exness รอง) — ป้ายกำกับที่แอดมินเลือกเอง เหมือน chat_customers.broker
-- ค่าเก่าทั้งหมด (ก่อนมีคอลัมน์นี้) ถือว่าเป็น XM เพราะระบบผูกกับ XM มาตลอด
alter table public.tv_access
  add column if not exists broker text not null default 'XM';

alter table public.tv_access
  drop constraint if exists tv_access_broker_check;
alter table public.tv_access
  add constraint tv_access_broker_check check (broker in ('XM', 'Exness'));

comment on column public.tv_access.broker is 'broker ที่แอดมินระบุเอง (XM หลัก / Exness รอง) — ป้ายกำกับเท่านั้น ไม่ได้เช็คจริง';

-- ======================================================================
-- FILE: supabase/migrations/20260916100000_tv_access_plan_tiers.sql
-- ======================================================================

-- plan ของสมาชิก Indicator (เดิมช่อง member_type เก็บ free/paid/promotion ซึ่งไม่ได้ใช้จริง)
--   new     = ลูกค้าใหม่ อยู่ในช่วงทดลอง 1 เดือน
--   free    = ผ่านช่วงทดลองแล้ว ต่ออายุได้ถ้าเทรดครบโควตา
--   premium = เทรดครบโควตาติดกัน 3 รอบ (ตกโควตาเมื่อไหร่ลดกลับเป็น free)
alter table public.tv_access drop constraint if exists tv_access_member_type_check;

update public.tv_access
set member_type = 'new'
where member_type is null or member_type in ('paid', 'promotion');

alter table public.tv_access
  add constraint tv_access_member_type_check check (member_type in ('new', 'free', 'premium'));

alter table public.tv_access
  alter column member_type set default 'new';

-- จำนวนรอบที่เทรดครบโควตาติดต่อกัน — ใช้ตัดสินเลื่อนขั้นเป็น premium (ครบ 3 รอบ)
alter table public.tv_access
  add column if not exists qualify_streak integer not null default 0;

comment on column public.tv_access.member_type is 'plan: new (ทดลอง 1 เดือน) / free (ผ่านทดลองแล้ว) / premium (ครบโควตาติดกัน 3 รอบ)';
comment on column public.tv_access.qualify_streak is 'จำนวนรอบติดต่อกันที่เทรดครบโควตา — ครบ 3 เลื่อนเป็น premium, ตกโควตารีเซ็ตเป็น 0';

-- ======================================================================
-- FILE: supabase/migrations/20260918090000_tv_lot_usage_excluded.sql
-- ======================================================================

-- lot ที่ broker ไม่นับให้ (สัญลักษณ์ไม่เข้าเงื่อนไข rebate) — ดึงจาก webhook check-lot-symbol-not-in-list
-- เก็บไว้เพื่ออธิบายส่วนต่าง: ยอดในแอป BeSight/MT5 ของลูกค้า = lots + excluded_lots
-- ส่วน lots คือก้อนที่ใช้นับโควตา (check-lot หักก้อนที่ไม่นับออกให้แล้ว)
alter table public.tv_lot_usage add column if not exists excluded_lots numeric not null default 0;
comment on column public.tv_lot_usage.excluded_lots is 'lot ที่ไม่ถูกนับเพราะสัญลักษณ์ไม่เข้าเงื่อนไข (check-lot-symbol-not-in-list)';

-- ======================================================================
-- FILE: supabase/migrations/20260918120000_tv_access_renew.sql
-- ======================================================================

-- ต่ออายุสิทธิ์: แอดมินกดต่อเองจากหน้าแชทได้ และสถานะต้องขึ้นว่า "ต่ออายุ" ไม่ใช่ "ลูกค้าใหม่"
--   member_type = 'renew' → ป้าย Plan โชว์ "ต่ออายุ"
--   renewed_at / renew_count → รู้ว่าต่อครั้งล่าสุดเมื่อไหร่ และต่อมาแล้วกี่ครั้ง
alter table public.tv_access drop constraint if exists tv_access_member_type_check;
alter table public.tv_access
  add constraint tv_access_member_type_check check (member_type in ('new', 'free', 'premium', 'renew'));

alter table public.tv_access add column if not exists renewed_at timestamptz;
alter table public.tv_access add column if not exists renew_count integer not null default 0;

comment on column public.tv_access.member_type is 'plan: new (ทดลอง 1 เดือน) / free (ผ่านทดลองแล้ว) / premium (ครบโควตาติดกัน 3 รอบ) / renew (ต่ออายุแล้ว)';
comment on column public.tv_access.renewed_at is 'เวลาที่ต่ออายุครั้งล่าสุด (แอดมินกดปุ่มต่ออายุ)';
comment on column public.tv_access.renew_count is 'จำนวนครั้งที่ต่ออายุ';

-- ======================================================================
-- FILE: supabase/migrations/20260921090000_tv_access_lot_quota_override.sql
-- ======================================================================

-- โควตา Lot เฉพาะราย — ปกติใช้ค่ากลางของแบรนด์ (tv_brands.lot_quota_per_month)
-- แต่บางคนตกลงกันไว้คนละเลข (ดีลพิเศษ/ลูกค้าเก่า) จึงตั้งทับเป็นรายคนได้
-- null = ใช้ค่ากลางของแบรนด์ตามเดิม
alter table public.tv_access add column if not exists lot_quota_override numeric;
comment on column public.tv_access.lot_quota_override is 'โควตา Lot เฉพาะสมาชิกคนนี้ (null = ใช้ค่ากลางของแบรนด์)';

-- ======================================================================
-- FILE: supabase/migrations/20260923090000_chat_history_synced_count.sql
-- ======================================================================

-- จำว่าห้องไหนดึงประวัติย้อนหลังครบแล้ว (เท่ากับ message_count ณ ตอนนั้น)
-- ใช้โดย sync-conversations job backfill_history / backfill_transcript — มีข้อความใหม่ค่อยตรวจห้องนั้นใหม่
alter table public.chat_customers add column if not exists history_synced_count integer;

-- ======================================================================
-- FILE: supabase/migrations/20260924090000_chat_purged_tombstone.sql
-- ======================================================================

-- ห้องแชทที่ถูกลบถาวรตามที่แอดมินตั้งวันไว้ (chat-retention action run)
-- ต้องจำไว้ ไม่งั้นงานซิงก์ Messenger จะเห็นว่า "ยังไม่มีในฐานข้อมูล" แล้วดึงห้องกลับมาใหม่ทั้งห้อง
-- ถ้าลูกค้าทักมาใหม่หลังลบ (updated_time > last_message_at) ซิงก์จะสร้างห้องใหม่ตามปกติ
create table if not exists public.chat_purged (
  id text primary key,
  page_id text,
  psid text,
  source text,
  last_message_at timestamptz,
  purged_at timestamptz not null default now()
);
alter table public.chat_purged enable row level security;
-- ไม่มี policy = อ่าน/เขียนได้เฉพาะ service role (edge functions)

-- ======================================================================
-- FILE: supabase/migrations/20260925090000_admin_revoke_user_sessions.sql
-- ======================================================================

-- ใช้ตอน owner รีเซ็ตรหัสผ่านให้ผู้ใช้คนอื่น (manage-permissions reset_password)
-- เปลี่ยนรหัสอย่างเดียวไม่เตะเครื่องที่ล็อกอินค้างไว้ — ถ้ารีเซ็ตเพราะรหัสรั่ว คนที่ถือ session เดิมยังใช้ต่อได้
-- ลบ session ทั้งหมดของผู้ใช้ = refresh token ใช้ไม่ได้ (refresh_tokens ผูก session แบบ cascade)
-- access token ที่ออกไปแล้วยังใช้ได้จนหมดอายุ (ค่าเริ่มต้น 1 ชม.)
create or replace function public.admin_revoke_user_sessions(target uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare n integer;
begin
  delete from auth.sessions where user_id = target;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.admin_revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_user_sessions(uuid) to service_role;

-- ======================================================================
-- FILE: supabase/migrations/20260925100000_admin_cron_health.sql
-- ======================================================================

-- สรุปสถานะงานตั้งเวลา (pg_cron) ให้ system-health อ่าน — schema cron เรียกผ่าน PostgREST ตรงไม่ได้
-- หมายเหตุ: net.http_post ใน cron ถือว่า "สำเร็จ" ทันทีที่เข้าคิว ถ้า function ปลายทางตอบ error
-- จะไม่นับเป็น failed ที่นี่ — ข้อนี้จับได้แค่ SQL ของงานเองพัง (เช่น cron ถูกปิด/คำสั่งผิดรูป)
create or replace function public.admin_cron_health()
returns table (jobname text, schedule text, active boolean, last_status text, last_run timestamptz, failed_24h integer)
language sql
security definer
set search_path = ''
as $$
  select j.jobname::text, j.schedule::text, j.active,
         (select d.status::text from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1),
         (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid),
         (select count(*)::int from cron.job_run_details d where d.jobid = j.jobid and d.status = 'failed' and d.start_time > now() - interval '24 hours')
  from cron.job j
  order by j.jobname;
$$;
revoke all on function public.admin_cron_health() from public, anon, authenticated;
grant execute on function public.admin_cron_health() to service_role;

-- ======================================================================
-- FILE: supabase/migrations/20261006090000_saved_replies_line_triggers.sql
-- ======================================================================

-- คำที่ลูกค้าพิมพ์/กดเมนูใน LINE OA แล้ว LINE ตอบอัตโนมัติเอง (ตั้งใน LINE OA Manager)
-- LINE ไม่ส่งข้อความตอบอัตโนมัติพวกนั้นมาทาง webhook แอดมินจึงไม่เห็นว่าลูกค้าได้อะไรไปแล้ว
-- ใส่คำเดียวกับที่ตั้งใน LINE ไว้ที่ข้อความบันทึกไว้ → line-webhook บันทึกข้อความนั้นลงแชทให้เห็น (ไม่ส่งซ้ำให้ลูกค้า)
alter table public.saved_replies add column if not exists line_triggers text[] not null default '{}';

-- ======================================================================
-- FILE: supabase/migrations/20261007090000_search_chat_messages.sql
-- ======================================================================

-- ค้นหา "ข้อความในแชท" แบบ LINE OA Manager — พิมพ์คำแล้วหาว่าห้องไหนมีข้อความนี้ (ไม่ใช่แค่ชื่อ/ข้อความล่าสุด)
-- ข้อความเก็บอยู่ใน chat_customers.transcript (jsonb array)
-- 1) กรองทั้งห้องด้วย transcript::text (index trigram ช่วยกับตัวเลข/อังกฤษ เช่นเลขบัญชี ~0.1 วิ)
-- 2) เอาแค่ห้องที่เคลื่อนไหวล่าสุด p_limit ห้อง แล้วค่อยแตกรายข้อความนับจำนวน (คำไทยที่เจอเป็นพันห้อง ~0.5 วิ)
-- security invoker = ใช้ RLS ของผู้เรียก (คนที่ไม่มีสิทธิ์แท็บแชทจะค้นไม่เจออะไร)
create index if not exists chat_customers_transcript_trgm on public.chat_customers using gin ((transcript::text) extensions.gin_trgm_ops);

create or replace function public.search_chat_messages(p_q text, p_pages text[] default null, p_limit int default 50)
returns table (
  id text, customer_name text, page_id text, page_name text, source text, profile_pic text,
  last_message_at timestamptz, match_count int, match_text text, match_at text, match_who text
)
language sql stable security invoker set search_path = public, extensions
as $$
  with pat as (
    select '%' || replace(replace(replace(btrim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' as p
  ), cand as (
    select c.id, c.customer_name, c.page_id, c.page_name, c.source, c.profile_pic, c.last_message_at, c.transcript
    from pat, chat_customers c
    where length(btrim(coalesce(p_q, ''))) >= 2
      and (p_pages is null or c.page_id = any(p_pages))
      and c.transcript::text ilike pat.p
    order by c.last_message_at desc nulls last
    limit least(greatest(coalesce(p_limit, 50), 1), 100)
  ), hits as (
    select c.id, c.customer_name, c.page_id, c.page_name, c.source, c.profile_pic, c.last_message_at,
           m->>'t' as t, m->>'at' as at, m->>'w' as w
    from pat, cand c
    cross join lateral jsonb_array_elements(case when jsonb_typeof(c.transcript) = 'array' then c.transcript else '[]'::jsonb end) m
    where (m->>'t') ilike pat.p
  )
  select id, max(customer_name), max(page_id), max(page_name), max(source), max(profile_pic), max(last_message_at),
         count(*)::int,
         (array_agg(t order by at desc))[1], (array_agg(at order by at desc))[1], (array_agg(w order by at desc))[1]
  from hits
  group by id
  order by max(last_message_at) desc nulls last
$$;

grant execute on function public.search_chat_messages(text, text[], int) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261007100000_drop_chat_transcript_trgm.sql
-- ======================================================================

-- ถอด index trigram บน transcript::text (เพิ่มเมื่อเช้า 7 ต.ค. เพื่อค้นหาข้อความ)
-- ทุกครั้งที่แชทอัปเดต (ข้อความเข้า/ซิงก์/อ่านแล้ว) ต้องคำนวณ trigram ใหม่ของบทสนทนาทั้งห้อง
-- index ใหญ่ 51 MB บนฐานข้อมูล micro → เขียนช้า ทุกคำขอรอคิว เปิดแชทเกิน 12 วิจน timeout
-- ค้นหาข้อความยังใช้ได้ (search_chat_messages ไม่ได้ต้องการ index) แค่ช้ากว่าเดิมเล็กน้อย
drop index if exists public.chat_customers_transcript_trgm;

-- ======================================================================
-- FILE: supabase/migrations/20261007110000_chat_message_index.sql
-- ======================================================================

-- ดัชนีค้นหาข้อความแชท: 1 แถวต่อ 1 ข้อความ (แทนการไล่ transcript ทั้งก้อน)
--
-- ทำไม: ค้นใน chat_customers.transcript ต้องแตก jsonb ของทุกห้อง (~2.4 ms/ห้อง) → ผ่าน API 13 วิจน timeout
-- ส่วน index trigram บน transcript::text ทำให้ทุกการอัปเดตแชทคำนวณใหม่ทั้งห้อง เว็บช้าทั้งระบบ (ถอดไปแล้ว)
-- ตารางนี้เขียนเฉพาะข้อความใหม่ (สั้น) ตอน transcript เปลี่ยน → ค่าเขียนเล็ก ค้นเร็ว
-- และเก็บข้อความที่หลุดจาก transcript (เพดาน 1000 ข้อความ/ห้อง) ไว้ให้ค้นได้ต่อ

create table if not exists public.chat_message_index (
  chat_id text not null references public.chat_customers(id) on delete cascade,
  k text not null,             -- mid ของข้อความ (หรือ w|at ถ้าไม่มี) กันซ้ำ
  at text,                     -- เวลาตามที่อยู่ใน transcript (ใช้เลื่อนไปไฮไลต์ data-msg-at ตรงตัว)
  w text,                      -- u = ลูกค้า · p = เพจ/แอดมิน
  t text not null,
  primary key (chat_id, k)
);
-- index trigram บนข้อความเดี่ยว (สั้น) — ข้อความใหม่หนึ่งข้อความ = คำนวณแค่ข้อความนั้น ไม่ใช่ทั้งห้อง
create index if not exists chat_message_index_t_trgm on public.chat_message_index using gin (t extensions.gin_trgm_ops);
create index if not exists chat_message_index_chat on public.chat_message_index (chat_id);
alter table public.chat_message_index enable row level security;
drop policy if exists "read chat_message_index" on public.chat_message_index;
create policy "read chat_message_index" on public.chat_message_index for select
  using ((select app_is_admin()) or (select app_has_any_tab(array['inbox','chat','customerdb','feed','ad_chats'])));

-- เติมจากข้อความท้าย transcript 40 ตัว (ข้อความใหม่ต่อท้ายเสมอ) — ไม่ต้องอ่าน OLD มาเทียบ
create or replace function public.chat_message_index_sync()
returns trigger language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if jsonb_typeof(new.transcript) is distinct from 'array' then return null; end if;
  n := jsonb_array_length(new.transcript);
  insert into public.chat_message_index (chat_id, k, at, w, t)
  select new.id, coalesce(nullif(m->>'mid', ''), (m->>'w') || '|' || coalesce(m->>'at', '')), m->>'at', m->>'w', m->>'t'
  from jsonb_array_elements(new.transcript) with ordinality as e(m, i)
  where i > n - 40
    and coalesce(m->>'t', '') <> ''
    and (m->>'t') !~ '^\[(รูปภาพ|สติกเกอร์|วิดีโอ|เสียง)\]$'
  on conflict (chat_id, k) do nothing;
  return null;
end $$;

drop trigger if exists chat_message_index_ins on public.chat_customers;
create trigger chat_message_index_ins after insert on public.chat_customers
  for each row execute function public.chat_message_index_sync();
drop trigger if exists chat_message_index_upd on public.chat_customers;
create trigger chat_message_index_upd after update of transcript on public.chat_customers
  for each row when (old.transcript is distinct from new.transcript)
  execute function public.chat_message_index_sync();

-- เติมของเดิมทั้งหมดครั้งเดียว
insert into public.chat_message_index (chat_id, k, at, w, t)
select c.id, coalesce(nullif(m->>'mid', ''), (m->>'w') || '|' || coalesce(m->>'at', '')), m->>'at', m->>'w', m->>'t'
from public.chat_customers c
cross join lateral jsonb_array_elements(case when jsonb_typeof(c.transcript) = 'array' then c.transcript else '[]'::jsonb end) m
where coalesce(m->>'t', '') <> '' and (m->>'t') !~ '^\[(รูปภาพ|สติกเกอร์|วิดีโอ|เสียง)\]$'
on conflict (chat_id, k) do nothing;

-- ค้นจากตารางนี้แทน transcript · security invoker = RLS ของผู้เรียก
create or replace function public.search_chat_messages(p_q text, p_pages text[] default null, p_limit int default 50)
returns table (
  id text, customer_name text, page_id text, page_name text, source text, profile_pic text,
  last_message_at timestamptz, match_count int, match_text text, match_at text, match_who text
)
language sql stable security invoker set search_path = public
as $$
  with pat as (
    select '%' || replace(replace(replace(btrim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%' as p
  ), hits as (
    select i.chat_id, i.t, i.at, i.w
    from pat, chat_message_index i
    where length(btrim(coalesce(p_q, ''))) >= 2 and i.t ilike pat.p
  ), per_chat as (
    select chat_id, count(*)::int as n,
           (array_agg(t order by at desc))[1] as t, (array_agg(at order by at desc))[1] as at, (array_agg(w order by at desc))[1] as w
    from hits group by chat_id
  )
  select c.id, c.customer_name, c.page_id, c.page_name, c.source, c.profile_pic, c.last_message_at, p.n, p.t, p.at, p.w
  from per_chat p join chat_customers c on c.id = p.chat_id
  where (p_pages is null or c.page_id = any(p_pages))
  order by c.last_message_at desc nulls last
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
$$;
grant execute on function public.search_chat_messages(text, text[], int) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261008085000_drop_chat_message_search.sql
-- ======================================================================

-- เลิกฟีเจอร์ "ค้นหาข้อความในแชท" (7 ต.ค. 69) ตามที่ผู้ใช้สั่ง หลังฐานข้อมูล micro ล่มคืน 7→8 ต.ค.
-- trigger บน chat_customers ทำงานทุกครั้งที่ transcript เปลี่ยน (แตก jsonb + เขียนแถว + index trigram) = ภาระเพิ่มทุกข้อความ
drop trigger if exists chat_message_index_ins on public.chat_customers;
drop trigger if exists chat_message_index_upd on public.chat_customers;
drop function if exists public.chat_message_index_sync();
drop function if exists public.search_chat_messages(text, text[], int);
drop table if exists public.chat_message_index;

-- ======================================================================
-- FILE: supabase/migrations/20261008090000_realtime_chat_live.sql
-- ======================================================================

-- Realtime แบบเบา: ฟังตาราง chat_live (แถวละไม่กี่สิบไบต์) แทน chat_customers ทั้งแถว
--
-- ทำไม: คืน 7→8 ต.ค. 69 ฐานข้อมูล (compute micro) ล่มทั้งคืน connection เต็ม เว็บ 504/AbortError
-- Realtime (wal2json) ต้องถอด chat_customers ทั้งแถวรวม transcript (สูงสุด ~20 KB) ส่งทุกเครื่องทุกครั้งที่แชทเปลี่ยน
-- และ wal2json ไม่สน column list ของ publication จึงตัดคอลัมน์ไม่ได้ ต้องย้ายไปตารางเล็กแทน
-- หน้าเว็บได้สัญญาณจาก chat_live แล้วค่อยดึงแถวนั้นแถวเดียว

create table if not exists public.chat_live (
  id text primary key references public.chat_customers(id) on delete cascade,
  page_id text,
  source text,
  changed_at timestamptz not null default now()
);
alter table public.chat_live enable row level security;
drop policy if exists "read chat_live" on public.chat_live;
create policy "read chat_live" on public.chat_live for select
  using ((select app_is_admin()) or (select app_has_any_tab(array['inbox','chat','customerdb','feed','ad_chats'])));

create or replace function public.chat_live_touch()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.chat_live (id, page_id, source, changed_at)
  values (new.id, new.page_id, new.source, now())
  on conflict (id) do update set page_id = excluded.page_id, source = excluded.source, changed_at = excluded.changed_at;
  return null;
end $$;

drop trigger if exists chat_live_ins on public.chat_customers;
create trigger chat_live_ins after insert on public.chat_customers
  for each row execute function public.chat_live_touch();

-- ส่งสัญญาณเฉพาะเมื่อสิ่งที่เห็นในหน้าแชทเปลี่ยน (ซิงก์ที่แตะแค่ synced_at ไม่ต้องปลุกทุกเครื่อง)
drop trigger if exists chat_live_upd on public.chat_customers;
create trigger chat_live_upd after update on public.chat_customers
  for each row when (
    (old.last_message_at, old.last_reply_at, old.last_user_text, old.last_reply_text, old.unread, old.awaiting_reply,
     old.cust_read_at, old.blocked_at, old.not_interested_at, old.stage, old.stage_manual, old.tags,
     old.customer_name, old.profile_pic, old.country, old.purge_at, old.page_id, old.source)
    is distinct from
    (new.last_message_at, new.last_reply_at, new.last_user_text, new.last_reply_text, new.unread, new.awaiting_reply,
     new.cust_read_at, new.blocked_at, new.not_interested_at, new.stage, new.stage_manual, new.tags,
     new.customer_name, new.profile_pic, new.country, new.purge_at, new.page_id, new.source)
  )
  execute function public.chat_live_touch();

insert into public.chat_live (id, page_id, source, changed_at)
select id, page_id, source, coalesce(updated_at, now()) from public.chat_customers
on conflict (id) do nothing;

do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_customers') then
    alter publication supabase_realtime drop table public.chat_customers;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_live') then
    alter publication supabase_realtime add table public.chat_live;
  end if;
end $$;

-- ลดความถี่ cron ที่ปลุก edge function: webhook Meta กลับมาส่งปกติแล้ว ไม่ต้องถามทุกนาที
-- (backfill_history ทำครบแล้ว รอบส่วนใหญ่แค่ "skipped: done")
select cron.alter_job(job_id := 7, schedule := '*/2 * * * *');    -- chat-recent: ทุก 1 → 2 นาที
select cron.alter_job(job_id := 11, schedule := '*/10 * * * *');  -- chat-history-backfill: ทุก 2 → 10 นาที

-- ======================================================================
-- FILE: supabase/migrations/20261008110000_chat_live_delta.sql
-- ======================================================================

-- ตาข่ายกันพลาดของหน้าแชท: ถาม "มีห้องไหนเปลี่ยนตั้งแต่ changed_at ล่าสุด" จาก chat_live (แทนโหลดลิสต์ทั้งชุด)
create index if not exists chat_live_changed_at on public.chat_live (changed_at);

-- หน้าเว็บเลิกเรียก sync-conversations (recent) เองแล้ว → เหลือ cron ที่เดียว กลับไปถามทุกนาทีได้โดยภาระไม่คูณตามจำนวนเครื่อง
select cron.alter_job(job_id := 7, schedule := '* * * * *');

-- ======================================================================
-- FILE: supabase/migrations/20261008120000_db_guard.sql
-- ======================================================================

-- กันฐานข้อมูล (compute MICRO, max_connections 60) ล่มจาก connection ค้างพอกพูน
-- เหตุ 7→8 ต.ค. 69: งานค้างทับกันจน connection เต็มทั้งคืน ต้อง Restart project (ดู docs/RUNBOOK-ฐานข้อมูลล่ม.md)
-- ผู้ใช้อนุมัติ 8 ต.ค. 69 · คำสั่งแอปที่ช้าสุดตอนตั้งค่านี้ ~4 วิ เพดานด้านล่างจึงเผื่อไว้มาก

-- 1) เพดานเวลา: ฟังก์ชันหลังบ้าน (service_role) เดิมใช้ค่ากลาง 120 วิ → 30 วิ
--    ธุรกรรมที่เปิดค้างเฉย ๆ (idle in transaction) ปิดเองเมื่อเกิน 60 วิ
alter role service_role set statement_timeout = '30s';
alter role service_role set idle_in_transaction_session_timeout = '60s';
alter role authenticator set idle_in_transaction_session_timeout = '60s';
alter role authenticated set idle_in_transaction_session_timeout = '60s';

-- 2) ยามเฝ้าทุกนาที: ตัดงานของแอปที่ค้างเกิน 60 วิ แล้วจดไว้ (settings.db_guard_last)
--    แตะเฉพาะ role ของแอป ไม่ยุ่งกับ Realtime / replication / ระบบของ Supabase
--    จดเฉพาะตอนตัดจริง หรือ connection เกิน 45/60 (สัญญาณเตือนก่อนเต็ม)
create or replace function public.db_guard_sweep()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record;
  killed jsonb := '[]'::jsonb;
  total int; active int;
begin
  -- เลือกเป้าก่อน แล้วค่อยตัดทีละตัว — ห้ามใส่ pg_terminate_backend ไว้ใน WHERE
  -- (Postgres อาจเรียกก่อนเงื่อนไขอื่น = ตัดโปรเซสที่ไม่ได้ค้าง) · ตัวไหนตัดไม่ได้ (superuser) ข้ามไป
  for r in
    select a.pid, a.usename, a.state,
           round(extract(epoch from now() - coalesce(a.query_start, a.xact_start)))::int as secs,
           left(regexp_replace(a.query, '\s+', ' ', 'g'), 120) as q
    from pg_stat_activity a
    join pg_roles ro on ro.oid = a.usesysid and not ro.rolsuper
    where a.backend_type = 'client backend'
      and a.pid <> pg_backend_pid()
      and a.usename in ('authenticator', 'authenticated', 'anon', 'service_role')
      and ((a.state = 'active' and now() - a.query_start > interval '60 seconds')
        or (a.state like 'idle in transaction%' and now() - a.state_change > interval '60 seconds'))
  loop
    begin
      if pg_terminate_backend(r.pid) then
        killed := killed || jsonb_build_object('pid', r.pid, 'role', r.usename, 'state', r.state, 'secs', r.secs, 'q', r.q);
      end if;
    exception when others then null;
    end;
  end loop;
  select count(*), count(*) filter (where state = 'active') into total, active from pg_stat_activity;
  if jsonb_array_length(killed) > 0 or total > 45 then
    insert into public.settings (key, value, updated_at)
    values ('db_guard_last', jsonb_build_object('at', now(), 'connections', total, 'active', active, 'killed', killed), now())
    on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
  end if;
  return jsonb_build_object('connections', total, 'active', active, 'killed', jsonb_array_length(killed));
end $$;
revoke all on function public.db_guard_sweep() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'db-guard-1min';
select cron.schedule('db-guard-1min', '* * * * *', $$select public.db_guard_sweep()$$);

-- ======================================================================
-- FILE: supabase/migrations/20261008130000_chat_customer_address.sql
-- ======================================================================

-- ที่อยู่ลูกค้า (แอดมินกรอก/วางจากแชท) — แยกจากข้อมูลเทรด/สิทธิ์อินดิเคเตอร์
-- { name, phone, line1, subdistrict, district, province, postcode, note, updated_by, updated_at }
-- คอลัมน์ nullable ไม่มี default = เปลี่ยนแค่ metadata ไม่ rewrite ตาราง (ปลอดภัยกับ compute MICRO)
-- ไม่ทำ index — ไม่ได้ค้นด้วยที่อยู่ อ่านเฉพาะตอนเปิดแชท/รายงานลูกค้า
alter table public.chat_customers add column if not exists address jsonb;

-- ======================================================================
-- FILE: supabase/migrations/20261008135135_lightweight_chat_message_search.sql
-- ======================================================================

-- ค้นหาข้อความเก่าแบบ LINE โดยแยกข้อความเป็นแถวสั้น ๆ สำหรับค้นหา
--
-- เวอร์ชันก่อนหน้าถูกถอดเพราะ trigger แตก 40 ข้อความทุกครั้งที่ transcript เปลี่ยน
-- เวอร์ชันนี้เขียนเฉพาะส่วนที่ append ใหม่ (หรือท้ายสุดไม่เกิน 5 ข้อความเมื่อมีการ rewrite)
-- จึงไม่ต้องสแกน/ทำ trigram ใหม่ทั้งบทสนทนาในทุกข้อความเข้า

create table if not exists public.chat_message_search (
  chat_id text not null references public.chat_customers(id) on delete cascade,
  message_key text not null,
  sent_at text,
  sender text,
  body text not null,
  primary key (chat_id, message_key)
);

create index if not exists chat_message_search_body_trgm
  on public.chat_message_search using gin (body extensions.gin_trgm_ops);
create index if not exists chat_message_search_chat_id
  on public.chat_message_search (chat_id);

alter table public.chat_message_search enable row level security;
revoke all on public.chat_message_search from anon;
grant select on public.chat_message_search to authenticated;

drop policy if exists "read chat message search" on public.chat_message_search;
create policy "read chat message search"
  on public.chat_message_search for select to authenticated
  using ((select public.app_is_admin()) or (select public.app_has_any_tab(array['inbox','chat','customerdb','feed','ad_chats'])));

create or replace function public.sync_chat_message_search()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_count integer := 0;
  new_count integer := 0;
  first_new integer := 1;
begin
  if jsonb_typeof(new.transcript) is distinct from 'array' then
    return null;
  end if;

  new_count := jsonb_array_length(new.transcript);
  if tg_op = 'UPDATE' and jsonb_typeof(old.transcript) = 'array' then
    old_count := jsonb_array_length(old.transcript);
    -- append ปกติ: แตะเฉพาะข้อความที่เพิ่มมา · rewrite/capped transcript: เช็กเพียง 5 ข้อความท้าย
    first_new := case when new_count > old_count then old_count + 1 else greatest(1, new_count - 4) end;
  end if;

  insert into public.chat_message_search (chat_id, message_key, sent_at, sender, body)
  select new.id,
         coalesce(nullif(m->>'mid', ''), (m->>'w') || '|' || coalesce(m->>'at', '') || '|' || md5(coalesce(m->>'t', ''))),
         m->>'at', m->>'w', m->>'t'
  from jsonb_array_elements(new.transcript) with ordinality as item(m, position)
  where position >= first_new
    and coalesce(m->>'t', '') <> ''
    and (m->>'t') !~ '^\[(รูปภาพ|สติกเกอร์|วิดีโอ|เสียง)\]$'
  on conflict (chat_id, message_key) do update
    set sent_at = excluded.sent_at, sender = excluded.sender, body = excluded.body
    where public.chat_message_search.body is distinct from excluded.body;

  return null;
end;
$$;

revoke all on function public.sync_chat_message_search() from public, anon, authenticated;

drop trigger if exists chat_message_search_insert on public.chat_customers;
create trigger chat_message_search_insert
  after insert on public.chat_customers
  for each row execute function public.sync_chat_message_search();

drop trigger if exists chat_message_search_update on public.chat_customers;
create trigger chat_message_search_update
  after update of transcript on public.chat_customers
  for each row when (old.transcript is distinct from new.transcript)
  execute function public.sync_chat_message_search();

-- เติมประวัติเดิมครั้งเดียวตอน deploy; หลังจากนี้ trigger จะเติมเฉพาะ delta
insert into public.chat_message_search (chat_id, message_key, sent_at, sender, body)
select c.id,
       coalesce(nullif(m->>'mid', ''), (m->>'w') || '|' || coalesce(m->>'at', '') || '|' || md5(coalesce(m->>'t', ''))),
       m->>'at', m->>'w', m->>'t'
from public.chat_customers c
cross join lateral jsonb_array_elements(case when jsonb_typeof(c.transcript) = 'array' then c.transcript else '[]'::jsonb end) m
where coalesce(m->>'t', '') <> ''
  and (m->>'t') !~ '^\[(รูปภาพ|สติกเกอร์|วิดีโอ|เสียง)\]$'
on conflict (chat_id, message_key) do nothing;

create or replace function public.search_chat_messages(p_q text, p_pages text[] default null, p_limit integer default 50)
returns table (
  id text, customer_name text, page_id text, page_name text, source text, profile_pic text,
  last_message_at timestamptz, match_count integer, match_text text, match_at text, match_who text
)
language sql stable security invoker
set search_path = ''
set statement_timeout = '5s'
as $$
  with hits as (
    select i.chat_id, i.body, i.sent_at, i.sender
    from public.chat_message_search i
    where length(btrim(coalesce(p_q, ''))) >= 2
      and i.body ilike ('%' || replace(replace(replace(btrim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%') escape '\'
  ), per_chat as (
    select chat_id, count(*)::integer as n,
           (array_agg(body order by sent_at desc nulls last))[1] as body,
           (array_agg(sent_at order by sent_at desc nulls last))[1] as sent_at,
           (array_agg(sender order by sent_at desc nulls last))[1] as sender
    from hits group by chat_id
  )
  select c.id, c.customer_name, c.page_id, c.page_name, c.source, c.profile_pic,
         c.last_message_at, h.n, h.body, h.sent_at, h.sender
  from per_chat h
  join public.chat_customers c on c.id = h.chat_id
  where p_pages is null or c.page_id = any(p_pages) or c.page_id like 'line:%'
  order by c.last_message_at desc nulls last
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
$$;

revoke all on function public.search_chat_messages(text, text[], integer) from public, anon;
grant execute on function public.search_chat_messages(text, text[], integer) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261012025840_scope_analyze_only_chat_reads_to_allowed_pages.sql
-- ======================================================================

-- ช่องโหว่: นโยบาย RLS เดิมของ chat_customers/chat_live เช็กแค่สิทธิ์แท็บ ไม่เช็ก allowed_pages
-- บทบาท analyze_only (ใช้กับบัญชี reviewer ของ Meta ด้วย) จึงอ่านแชทของทุกเพจได้ผ่าน REST ตรงๆ
-- (ตัวกรองเพจเดิมอยู่แค่ฝั่ง JS หน้าเว็บ) ทั้งที่ owner/admin/ads เห็นทุกเพจอยู่แล้วผ่าน app_is_admin()
-- จึงจำกัดเฉพาะกรณีที่ไม่ใช่ admin-tier ให้ต้องอยู่ใน allowed_pages หรือเป็นห้อง LINE (ทุกคนที่มีสิทธิ์แท็บเห็น LINE ร่วมกันตามดีไซน์เดิม)

drop policy if exists "read chat_customers" on public.chat_customers;
create policy "read chat_customers" on public.chat_customers for select
using (
  app_is_admin()
  or (
    app_has_any_tab(array['inbox','chat','customerdb','feed','ad_chats'])
    and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(app_allowed_pages()))))
  )
);

drop policy if exists "update chat_customers" on public.chat_customers;
create policy "update chat_customers" on public.chat_customers for update
using (
  app_is_admin()
  or (
    app_has_any_tab(array['inbox','chat','customerdb','feed'])
    and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(app_allowed_pages()))))
  )
)
with check (
  app_is_admin()
  or (
    app_has_any_tab(array['inbox','chat','customerdb','feed'])
    and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(app_allowed_pages()))))
  )
);

drop policy if exists "read chat_live" on public.chat_live;
create policy "read chat_live" on public.chat_live for select
using (
  app_is_admin()
  or (
    app_has_any_tab(array['inbox','chat','customerdb','feed','ad_chats'])
    and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(app_allowed_pages()))))
  )
);

-- ======================================================================
-- FILE: supabase/migrations/20261012161935_realtime_tv_access.sql
-- ======================================================================

-- เปิด Realtime ให้ tv_access เพื่อให้หน้า "รายการสิทธิ์ TradingView" (TvMembersTab) และ
-- "สมาชิก Indicator" (BesightMembersTab) รีเฟรชอัตโนมัติเมื่อมีคนให้/ต่ออายุ/ถอนสิทธิ์จากเครื่องอื่น
--
-- ทำไม: โค้ดทั้งสองหน้า subscribe .channel(...).on("postgres_changes", { table: "tv_access" }, ...) ไว้แล้ว
-- แต่ tv_access ไม่เคยอยู่ใน publication supabase_realtime มาก่อน จึง subscribe เฉยๆ ไม่เคยทำงานจริง
-- (เจอจริง: ให้สิทธิ์สำเร็จในฐานข้อมูลแล้ว แต่อีกเครื่องที่เปิดหน้าค้างไว้ก่อนยังเห็น "0 สมาชิก" จนกว่าจะรีเฟรชเอง)
--
-- ต่างจากเคส chat_customers (7-8 ต.ค. 69 ฐานข้อมูลล่ม) ตรงที่ tv_access เป็นตารางเล็ก ไม่มีคอลัมน์
-- ข้อความยาวแบบ transcript และอัปเดตไม่บ่อย (เฉพาะตอนแอดมินให้/ถอน/ต่ออายุสิทธิ์) ความเสี่ยงต่ำกว่ามาก
do $$ begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tv_access'
  ) then
    alter publication supabase_realtime add table public.tv_access;
  end if;
end $$;

-- ======================================================================
-- FILE: supabase/migrations/20261013044823_points_ledger.sql
-- ======================================================================

-- สมุดแต้มโบนัส (append-only) — แทนการคิดแต้มสดจาก reply_stats ทุกครั้งที่เปิดหน้า
--
-- ทำไม: แต้มผูกกับโบนัสรายเดือนจริง แต่ระบบเดิม (1) เอาชื่อคนตอบจากเบราว์เซอร์ (2) นับรอบเดียวซ้ำได้
-- (3) แก้เวลาทำการ/วันหยุดแล้วแต้มย้อนหลังเปลี่ยน (4) ไม่มีหลักฐานต่อแต้ม
-- ตอนนี้แต้มทุกแต้มถูกบันทึกครั้งเดียวตอนทำงานจริง พร้อมหลักฐานและเวอร์ชันกติกา แก้/ลบไม่ได้
--
-- ไม่แตะ chat_customers เลย (ไม่มี trigger/index บน transcript — ดู docs/RUNBOOK-ฐานข้อมูลล่ม.md)
-- trigger ทั้งหมดอยู่บนตารางเล็กชุดนี้ และไม่เปิด Realtime

create table if not exists public.point_rules (
  version int primary key,
  rules jsonb not null,
  note text,
  created_at timestamptz not null default now(),
  created_by text
);

insert into public.point_rules (version, rules, note, created_by)
values (1, '{
  "off_table": {
    "workday": [[12,13,1,0.5],[17,20,2,1],[20,24,4,2],[0,5,8,6],[5,9,4,2]],
    "holiday": [[9,17,2,1],[17,20,4,2],[20,24,8,4],[0,5,16,12],[5,9,8,4]]
  },
  "office": [0.5, 0.25],
  "tv": {"grant": 3, "renew": 2, "revoke_void_days": 7},
  "caps": {"office_per_conv_day": 3, "off_per_conv_day": 5},
  "dispute_days": 3
}'::jsonb, 'กติกาเริ่มต้น: ตารางนอกเวลาเดิม + ในเวลา 0.5/0.25 + TV ใหม่ 3 / ต่ออายุ 2', 'system')
on conflict (version) do nothing;

create table if not exists public.point_periods (
  period text primary key check (period ~ '^\d{4}-\d{2}$'),
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_at timestamptz,
  closed_by text,
  close_note text,
  snapshot jsonb,
  snapshot_hash text,
  last_event_id bigint
);

create table if not exists public.point_events (
  id bigserial primary key,
  staff_email text not null,
  kind text not null check (kind in ('reply_offhours', 'reply_office', 'tv_grant', 'tv_renew', 'adjustment', 'reversal')),
  points numeric(8, 2) not null,
  occurred_at timestamptz not null,
  period text not null default '',
  idem_key text not null unique,
  rule_version int,
  conversation_id text,
  page_id text,
  tv_access_id bigint,
  reverses_event_id bigint unique references public.point_events(id),
  dispute_id bigint,
  evidence jsonb not null default '{}'::jsonb,
  note text,
  created_at timestamptz not null default now(),
  created_by text
);
create index if not exists point_events_period_staff_idx on public.point_events (period, staff_email);
create index if not exists point_events_conv_idx on public.point_events (conversation_id, occurred_at) where conversation_id is not null;
create index if not exists point_events_tv_idx on public.point_events (tv_access_id) where tv_access_id is not null;

create table if not exists public.point_disputes (
  id bigserial primary key,
  event_id bigint references public.point_events(id),
  period text not null,
  staff_email text not null,
  reason text not null,
  requested_points numeric(8, 2),
  status text not null default 'open' check (status in ('open', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  resolved_by text,
  resolved_at timestamptz,
  resolution_note text,
  adjustment_event_id bigint references public.point_events(id)
);
create index if not exists point_disputes_period_idx on public.point_disputes (period, status);

-- สมุดแต้มแก้/ลบไม่ได้ แม้แต่ service_role — จะหักแต้มต้องเพิ่มรายการ reversal ติดลบเท่านั้น
create or replace function public.point_events_block_change()
returns trigger language plpgsql as $$
begin
  raise exception 'point_events แก้ไข/ลบไม่ได้ — หักหรือปรับแต้มด้วยการเพิ่มรายการใหม่ (reversal/adjustment)';
end $$;
drop trigger if exists point_events_no_update on public.point_events;
create trigger point_events_no_update before update or delete on public.point_events
  for each row execute function public.point_events_block_change();
drop trigger if exists point_events_no_truncate on public.point_events;
create trigger point_events_no_truncate before truncate on public.point_events
  for each statement execute function public.point_events_block_change();

-- เดือนของแต้มคิดตามเวลาไทย · ถ้าเดือนนั้นปิดยอดไปแล้ว ย้ายไปลงเดือนที่เปิดอยู่ พร้อมบันทึกว่ามาช้า
create or replace function public.point_events_set_period()
returns trigger language plpgsql as $$
declare
  p text := to_char(new.occurred_at at time zone 'Asia/Bangkok', 'YYYY-MM');
  cur text := to_char(now() at time zone 'Asia/Bangkok', 'YYYY-MM');
begin
  if exists (select 1 from public.point_periods where period = p and status = 'closed') then
    if exists (select 1 from public.point_periods where period = cur and status = 'closed') then
      raise exception 'เดือน % ปิดยอดแล้ว บันทึกแต้มเพิ่มไม่ได้', cur;
    end if;
    new.evidence := coalesce(new.evidence, '{}'::jsonb) || jsonb_build_object('late_for', p);
    p := cur;
  end if;
  new.period := p;
  return new;
end $$;
drop trigger if exists point_events_period on public.point_events;
create trigger point_events_period before insert on public.point_events
  for each row execute function public.point_events_set_period();

-- เดือนที่ปิดแล้วเปิดกลับ/แก้ snapshot ไม่ได้
create or replace function public.point_periods_lock()
returns trigger language plpgsql as $$
begin
  if old.status = 'closed' then
    raise exception 'เดือน % ปิดยอดแล้ว แก้ไขไม่ได้', old.period;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists point_periods_lock on public.point_periods;
create trigger point_periods_lock before update or delete on public.point_periods
  for each row execute function public.point_periods_lock();

-- อ่าน/เขียนผ่าน edge function (service role) เท่านั้น
alter table public.point_rules enable row level security;
alter table public.point_periods enable row level security;
alter table public.point_events enable row level security;
alter table public.point_disputes enable row level security;
revoke all on public.point_rules, public.point_periods, public.point_events, public.point_disputes from anon, authenticated;

-- คนกดให้สิทธิ์ TV เก็บเป็นอีเมล (granted_by เดิมเป็นชื่อเล่น ซ้ำ/เปลี่ยนได้ ใช้ผูกแต้มไม่ได้)
alter table public.tv_access add column if not exists granted_by_email text;
alter table public.tv_access add column if not exists edited_by_email text;

-- ======================================================================
-- FILE: supabase/migrations/20261014062756_tv_lot_checks.sql
-- ======================================================================

-- ตรวจ Lot + ต่อ Indicator อัตโนมัติ (ย้ายจาก besight-dashboard-main แต่ใช้ tv_access ของระบบนี้)
--   tv_lot_checks   = ประวัติการตรวจทุกครั้ง (ยกเว้น dry-run) — แท็บ "ประวัติการตรวจ"
--   tv_lot_renewals = การต่ออายุอัตโนมัติต่อ 1 อินดิเคเตอร์ต่อ 1 รอบ — UNIQUE กันต่อซ้ำในรอบเดียวกัน
-- เขียนผ่าน edge function (service role) เท่านั้น · อ่านได้ถ้ามีแท็บ tv_members

create table if not exists public.tv_lot_checks (
  id bigint generated always as identity primary key,
  trade_id text not null,
  username text,                       -- สมาชิก (username TradingView) ที่ผูกกับ trade_id นี้ · null = ไม่พบในระบบ
  period text not null,                -- cycle | entitlement | month | custom
  date_from date not null,
  date_to date not null,
  trade_ids text[] not null default '{}',   -- ทุกบัญชีของสมาชิกที่นับรวม
  total_lots numeric not null default 0,
  excluded_lots numeric not null default 0,
  quota numeric,                       -- เกณฑ์ที่ใช้ตัดสิน (โควตาเฉพาะราย หรือของแบรนด์)
  qualified boolean,                   -- null = ไม่มีเกณฑ์ / ไม่พบสมาชิก
  auto_renew boolean not null default false,
  renewed int not null default 0,
  skipped text,                        -- เหตุผลที่ไม่ได้ต่ออายุ
  checked_by text,
  created_at timestamptz not null default now()
);
create index if not exists tv_lot_checks_trade_idx on public.tv_lot_checks (trade_id, created_at desc);
create index if not exists tv_lot_checks_created_idx on public.tv_lot_checks (created_at desc);

create table if not exists public.tv_lot_renewals (
  id bigint generated always as identity primary key,
  lot_check_id bigint references public.tv_lot_checks(id) on delete set null,
  username text not null,
  pine_id text not null,
  period_start date not null,
  period_end date not null,
  qualified_lots numeric not null,
  quota numeric not null,
  old_expiration timestamptz,
  new_expiration timestamptz,
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  error text,
  created_by text,
  created_at timestamptz not null default now(),
  unique (username, pine_id, period_start, period_end)
);

alter table public.tv_lot_checks enable row level security;
alter table public.tv_lot_renewals enable row level security;
create policy "tv_lot_checks read" on public.tv_lot_checks for select to authenticated using (public.app_has_tab('tv_members'));
create policy "tv_lot_renewals read" on public.tv_lot_renewals for select to authenticated using (public.app_has_tab('tv_members'));

-- ======================================================================
-- FILE: supabase/migrations/20261014063955_tv_lot_renew_cron.sql
-- ======================================================================

-- cron ต่อ Indicator อัตโนมัติเมื่อ Lot ถึงเกณฑ์ — ทุกคืน 03:00 ไทย (= 20:00 UTC)
-- ตั้งให้รันก่อน 05:00 ไทย (เวลาของงานถอนสิทธิ์ tv-expire-0500th ถ้าเปิดใช้) คนที่ผ่านเกณฑ์จะได้ต่อก่อนโดนถอน
-- หมายเหตุ 14 ต.ค. 69: งาน tv-expire-0500th ไม่มีอยู่ใน pg_cron จริง
-- เรียก edge function tradingview {"action":"lot_renew_cron"} ด้วย service role (ผลรอบล่าสุดเก็บใน settings.lot_renew_cron_last)
-- ลงทะเบียนใน scheduled_jobs ด้วย ให้เปิด/ปิด/เปลี่ยนเวลาได้จากหน้าตั้งค่า (manage-cron อ่าน body_json)

insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled, body_json)
values (
  'tv_lot_renew', 'tv-lot-renew-0300th', 'ต่อ Indicator ตาม Lot',
  'ทุกคืน: ตรวจ Lot รอบเดือนของสมาชิกที่ Indicator ใกล้หมด/เพิ่งหมด ผ่านเกณฑ์ = ต่ออายุ +1 เดือนบน TradingView (ต้องรันก่อนงานถอนสิทธิ์ 05:00)',
  'tradingview', '0 20 * * *', true, '{"action":"lot_renew_cron"}'
)
on conflict (key) do update set
  jobname = excluded.jobname, label = excluded.label, description = excluded.description,
  function_name = excluded.function_name, body_json = excluded.body_json, updated_at = now();

-- ตัว cron จริงสร้างผ่าน edge function manage-cron (action "save" key "tv_lot_renew") เหมือนงานอื่นทุกตัว
-- manage-cron ใส่ service key ให้เองฝั่งเซิร์ฟเวอร์ — โปรเจกต์นี้ไม่มี vault secret project_url/service_role_key

-- ======================================================================
-- FILE: supabase/migrations/20261019041057_chat_page_viewers.sql
-- ======================================================================

-- กำหนดว่า "ใครเห็นแชทเพจไหน" + เพจแบบดูอย่างเดียว (เพิ่ม 19 ต.ค. 69 สำหรับเพจ Jr 1Shot)
--   page_lead_config.chat_viewers   = อีเมลที่เห็นแชทเพจนี้ · null = ทุกคนที่มีสิทธิ์แชทตามเดิม
--     ใช้กับ "ทุกบทบาท" รวม owner/admin/ads (เดิม app_is_admin() เห็นทุกเพจ) — เพจที่จำกัดคนเห็นต้องเห็นเฉพาะที่ระบุจริง ๆ
--   page_lead_config.chat_read_only = ดึงมาไว้ดู/สรุปข้อมูลอย่างเดียว: ไม่ติดยังไม่อ่าน ไม่แจ้งเตือน ตอบไม่ได้
--     ไม่ส่งป้าย/สถานะกลับ Meta ไม่นับสถิติการตอบ/แต้ม (บังคับใน edge function)
-- ประสิทธิภาพ (DB micro): app_hidden_chat_pages() อ่านตารางเล็กครั้งเดียวต่อ query (เรียกผ่าน (select ...) = initplan)

alter table public.page_lead_config add column if not exists chat_viewers text[];
alter table public.page_lead_config add column if not exists chat_read_only boolean not null default false;

-- เพจที่ผู้ใช้ปัจจุบัน "มองไม่เห็น" (ว่าง = เห็นทุกเพจตามสิทธิ์เดิม)
create or replace function public.app_hidden_chat_pages()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p.page_id), '{}')
  from public.page_lead_config p
  where p.chat_viewers is not null
    and not (lower(coalesce(auth.jwt() ->> 'email', '')) = any (select lower(v) from unnest(p.chat_viewers) v));
$$;
grant execute on function public.app_hidden_chat_pages() to authenticated;

drop policy if exists "read chat_customers" on public.chat_customers;
create policy "read chat_customers" on public.chat_customers for select
using (
  not (page_id = any ((select public.app_hidden_chat_pages())::text[]))
  and (
    app_is_admin()
    or (
      app_has_any_tab(array['inbox','chat','customerdb','feed','ad_chats'])
      and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(app_allowed_pages()))))
    )
  )
);

drop policy if exists "update chat_customers" on public.chat_customers;
create policy "update chat_customers" on public.chat_customers for update
using (
  not (page_id = any ((select public.app_hidden_chat_pages())::text[]))
  and (
    app_is_admin()
    or (
      app_has_any_tab(array['inbox','chat','customerdb','feed'])
      and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(app_allowed_pages()))))
    )
  )
)
with check (
  not (page_id = any ((select public.app_hidden_chat_pages())::text[]))
  and (
    app_is_admin()
    or (
      app_has_any_tab(array['inbox','chat','customerdb','feed'])
      and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(app_allowed_pages()))))
    )
  )
);

drop policy if exists "read chat_live" on public.chat_live;
create policy "read chat_live" on public.chat_live for select
using (
  not (page_id = any ((select public.app_hidden_chat_pages())::text[]))
  and (
    app_is_admin()
    or (
      app_has_any_tab(array['inbox','chat','customerdb','feed','ad_chats'])
      and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(app_allowed_pages()))))
    )
  )
);

-- ค้นข้อความ: ตารางนี้ไม่มี page_id ต้องเช็คผ่านห้องแชท — ใช้ฟังก์ชัน security definer
-- (ถ้า subquery chat_customers ตรง ๆ จะโดน RLS ของ chat_customers กรองห้องที่ซ่อนออกไปก่อน → not exists เป็นจริง → รั่ว)
create or replace function public.app_chat_in_pages(p_chat_id text, p_pages text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.chat_customers c where c.id = p_chat_id and c.page_id = any (p_pages));
$$;
grant execute on function public.app_chat_in_pages(text, text[]) to authenticated;

drop policy if exists "read chat message search" on public.chat_message_search;
create policy "read chat message search"
  on public.chat_message_search for select to authenticated
  using (
    ((select public.app_is_admin()) or (select public.app_has_any_tab(array['inbox','chat','customerdb','feed','ad_chats'])))
    and (
      (select cardinality(public.app_hidden_chat_pages())) = 0
      or not public.app_chat_in_pages(chat_message_search.chat_id, (select public.app_hidden_chat_pages()))
    )
  );

-- Jr 1Shot: ดึงมาเพื่อสรุปข้อมูลอย่างเดียว เห็นเฉพาะ owner (danaiwut077) กับ tip
-- sync_enabled ยังไม่เปิดที่นี่ — เปิดหลัง deploy edge function ที่กันผลข้างเคียงแล้ว
update public.page_lead_config
set chat_viewers = array['danaiwut077@gmail.com', 'tip@gmail.com'], chat_read_only = true, updated_at = now()
where page_id = '1272538665947061';

-- ======================================================================
-- FILE: supabase/migrations/20261019071731_chat_ad_attribution_job.sql
-- ======================================================================

-- งานตั้งเวลา: หาแหล่งแอดของแชท Jr 1Shot ทุก 3 ชม. (เพจนี้ไม่มี referral จาก webhook)
-- ตัว cron จริงสร้างผ่าน manage-cron (action save key jr1shot_ad_attribution) เหมือนงานอื่น
insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled, body_json)
values (
  'jr1shot_ad_attribution', 'jr1shot-ad-attribution-3h', 'หาแหล่งแอดแชท Jr 1Shot',
  'ทุก 3 ชม.: แชท Jr 1Shot ที่ขึ้นต้น "ตอบกลับโฆษณา" จับคู่ข้อความทักทายกับแอด (ไม่ได้ = ระบุกลุ่มข้อความโฆษณา) เพราะเพจนี้ไม่มีข้อมูล referral จาก webhook',
  'chat-ad-attribution', '15 */3 * * *', true, '{"page_id":"1272538665947061","apply":true}'
)
on conflict (key) do update set jobname = excluded.jobname, label = excluded.label, description = excluded.description,
  function_name = excluded.function_name, cron_expr = excluded.cron_expr, body_json = excluded.body_json, updated_at = now();

-- ======================================================================
-- FILE: supabase/migrations/20261022091148_tv_auto_grant_by_lots.sql
-- ======================================================================

-- ให้สคริปต์ใหม่อัตโนมัติตาม lot (22 ต.ค. 69 — เริ่มจาก BeSight AMD Cycle)
-- auto_grant_min_lots = เกณฑ์ lot รวมใน auto_grant_lot_days วันล่าสุด (null = ปิด)
-- ตั้งได้ที่ ตั้งค่า › TradingView ต่อสคริปต์ · cron tradingview {"action":"lot_auto_grant_cron"} ทุก 30 นาที
alter table public.tv_scripts
  add column if not exists auto_grant_min_lots numeric,
  add column if not exists auto_grant_lot_days int not null default 30;

insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled, body_json)
values (
  'tv_lot_auto_grant', 'tv-lot-auto-grant-30m', 'ให้ Indicator ใหม่ตาม Lot',
  'ทุก 30 นาที: สคริปต์ที่ตั้งเกณฑ์ lot ไว้ — ลูกค้าที่มีสคริปต์อื่นของแบรนด์เดียวกัน + lot ถึงเกณฑ์ ได้สคริปต์นั้นอัตโนมัติ (หมดอายุพร้อมตัวเดิม)',
  'tradingview', '*/30 * * * *', true, '{"action":"lot_auto_grant_cron"}'
)
on conflict (key) do update set
  jobname = excluded.jobname, label = excluded.label, description = excluded.description,
  function_name = excluded.function_name, body_json = excluded.body_json, updated_at = now();
-- ตัว cron จริงสร้างผ่าน manage-cron (action "save" key "tv_lot_auto_grant")

-- ======================================================================
-- FILE: supabase/migrations/20261028042200_chat_qa_pairs.sql
-- ======================================================================

-- คลังคู่ "ลูกค้าถาม → แอดมินตอบ" จากแชท BeSight (FB/IG/LINE) — ขั้นแรกของ AI ช่วยร่างคำตอบ (28 ต.ค. 69)
-- เติมโดย edge function chat-qa-extract ทีละไม่กี่ห้อง (ฐานข้อมูล micro — ห้ามสแกน transcript ทั้งก้อน)
-- ข้อความถูกปิดบังอีเมล/เบอร์/ตัวเลขยาวแล้วก่อนเก็บ
create table if not exists public.chat_qa_pairs (
  id bigserial primary key,
  chat_id text not null,
  page_id text not null,
  source text,
  q_text text not null,
  q_th text,
  a_text text not null default '',
  a_images int not null default 0,
  q_at timestamptz not null,
  a_at timestamptz not null,
  response_sec int,
  answered_by text,
  context text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chat_id, q_at)
);
create index if not exists chat_qa_pairs_a_at on public.chat_qa_pairs (a_at desc);

alter table public.chat_qa_pairs enable row level security;
drop policy if exists chat_qa_pairs_admin_read on public.chat_qa_pairs;
create policy chat_qa_pairs_admin_read on public.chat_qa_pairs for select to authenticated using ((select public.app_is_admin()));

insert into public.scheduled_jobs (key, jobname, label, description, function_name, cron_expr, enabled, body_json)
values (
  'chat_qa_extract', 'chat-qa-extract-10m', 'ดึงคู่ถาม-ตอบจากแชท (AI)',
  'ทุก 10 นาที: อ่านแชท BeSight ที่มีข้อความใหม่ทีละไม่กี่ห้อง แล้วเก็บคู่ลูกค้าถาม→แอดมินตอบลง chat_qa_pairs (ปิดบังข้อมูลส่วนตัว)',
  'chat-qa-extract', '*/10 * * * *', true, '{}'
)
on conflict (key) do update set
  jobname = excluded.jobname, label = excluded.label, description = excluded.description,
  function_name = excluded.function_name, body_json = excluded.body_json, updated_at = now();
-- ตัว cron จริงสร้างผ่าน manage-cron (action "save" key "chat_qa_extract")

-- ======================================================================
-- FILE: supabase/migrations/20261028042538_chat_qa_patterns.sql
-- ======================================================================

-- รวบคู่ถาม-ตอบที่ซ้ำแพทเทิร์นเดิม (28 ต.ค. 69) — AI อ่านแพทเทิร์นไม่กี่ร้อยแถวแทนคู่ดิบหลายหมื่นแถว
--   a_key/q_key = กุญแจที่ normalize แล้ว (ตัดชื่อลูกค้า/เว้นวรรค/อีโมจิ) คำนวณใน _shared/chat-qa.ts
--   chat_qa_patterns = 1 แถวต่อ "คำตอบแบบเดียวกัน" + จำนวนครั้ง + ตัวอย่างคำถามที่ไม่ซ้ำกัน
--   สร้างใหม่ด้วย rebuild_chat_qa_patterns() หลัง chat-qa-extract เติมคู่ใหม่ (อ่านแค่ chat_qa_pairs ไม่แตะ transcript)
alter table public.chat_qa_pairs add column if not exists q_key text, add column if not exists a_key text;
create index if not exists chat_qa_pairs_a_key on public.chat_qa_pairs (a_key);

create table if not exists public.chat_qa_patterns (
  a_key text primary key,
  a_text text not null,
  a_images int not null default 0,
  uses int not null,
  chats int not null,
  q_samples text[] not null default '{}',
  q_variants int not null default 0,
  first_at timestamptz,
  last_at timestamptz,
  rebuilt_at timestamptz not null default now(),
  small_talk boolean not null default false
);
alter table public.chat_qa_patterns enable row level security;
drop policy if exists chat_qa_patterns_admin_read on public.chat_qa_patterns;
create policy chat_qa_patterns_admin_read on public.chat_qa_patterns for select to authenticated using ((select public.app_is_admin()));

create or replace function public.rebuild_chat_qa_patterns() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  -- where true: คำขอผ่าน PostgREST เปิด safeupdate ไว้ DELETE ไม่มี WHERE จะถูกปฏิเสธ
  delete from public.chat_qa_patterns where true;
  insert into public.chat_qa_patterns (a_key, a_text, a_images, uses, chats, q_samples, q_variants, first_at, last_at, rebuilt_at, small_talk)
  select p.a_key,
         (array_agg(p.a_text order by p.a_at desc))[1],
         max(p.a_images),
         count(*),
         count(distinct p.chat_id),
         (select coalesce(array_agg(x.q), '{}') from (
            select distinct on (q.q_key) coalesce(q.q_th, q.q_text) q
            from public.chat_qa_pairs q where q.a_key = p.a_key
            order by q.q_key, q.a_at desc limit 8) x),
         count(distinct p.q_key),
         min(p.a_at), max(p.a_at), now(),
         -- คำตอบสั้น ๆ ไม่มีเนื้อหา (สวัสดีค่ะ / ขอบคุณค่ะ / 🙏 / [สติกเกอร์]) — AI ไม่ต้องใช้เป็นตัวอย่าง
         length(regexp_replace((array_agg(p.a_text order by p.a_at desc))[1], '\[[^\]]*\]|[^[:alnum:]ก-๙]', '', 'g')) < 12
  from public.chat_qa_pairs p
  where p.a_key is not null
  group by p.a_key;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.rebuild_chat_qa_patterns() from public, anon, authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261029030000_chat_customers_rls_initplan.sql
-- ======================================================================

-- กฎสิทธิ์ chat_customers เรียก app_is_admin()/app_has_any_tab() ซ้ำทุกแถว (4k แถว ≈ 1 วินาที ต่อการโหลดรายการแชท)
-- ครอบด้วย (select ...) ให้ Postgres คำนวณครั้งเดียวต่อ query (InitPlan) — เงื่อนไขเหมือนเดิมทุกตัว
alter policy "read chat_customers" on public.chat_customers using (
  not (page_id = any ((select public.app_hidden_chat_pages())::text[]))
  and (
    (select public.app_is_admin())
    or (
      (select public.app_has_any_tab(array['inbox','chat','customerdb','feed','ad_chats']))
      and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(public.app_allowed_pages()))))
    )
  )
);

alter policy "update chat_customers" on public.chat_customers using (
  not (page_id = any ((select public.app_hidden_chat_pages())::text[]))
  and (
    (select public.app_is_admin())
    or (
      (select public.app_has_any_tab(array['inbox','chat','customerdb','feed']))
      and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(public.app_allowed_pages()))))
    )
  )
) with check (
  not (page_id = any ((select public.app_hidden_chat_pages())::text[]))
  and (
    (select public.app_is_admin())
    or (
      (select public.app_has_any_tab(array['inbox','chat','customerdb','feed']))
      and (page_id like 'line:%' or page_id = any (array(select jsonb_array_elements_text(public.app_allowed_pages()))))
    )
  )
);

-- ======================================================================
-- FILE: supabase/migrations/20261106030000_tv_campaign_grants.sql
-- ======================================================================

-- กิจกรรมแจกสิทธิ์ Indicator ให้คนทั่วไป (ไม่ต้องมีไอดีเทรด) — ตัวกิจกรรมอยู่ใน settings.tv_campaigns
-- ตารางนี้จดว่าใครได้สิทธิ์จากกิจกรรมไหน · คนเดิมได้ได้ครั้งเดียวต่อกิจกรรม (unique campaign + username)
create table if not exists public.tv_campaign_grants (
  id bigserial primary key,
  campaign_id text not null,
  campaign_name text,
  username text not null,
  pine_ids text[] not null default '{}',
  expiration timestamptz,
  chat_id text,
  customer_name text,
  granted_by text,
  granted_at timestamptz not null default now()
);
create unique index if not exists tv_campaign_grants_once on public.tv_campaign_grants (campaign_id, lower(username));
create index if not exists tv_campaign_grants_campaign on public.tv_campaign_grants (campaign_id, granted_at desc);

alter table public.tv_campaign_grants enable row level security;
drop policy if exists "tv_campaign_grants read" on public.tv_campaign_grants;
create policy "tv_campaign_grants read" on public.tv_campaign_grants for select to authenticated using ((select public.app_has_tab('tv_members')));
drop policy if exists "tv_campaign_grants insert" on public.tv_campaign_grants;
create policy "tv_campaign_grants insert" on public.tv_campaign_grants for insert to authenticated
  with check ((select public.app_has_tab('tv_members')) and granted_by = (select auth.jwt() ->> 'email'));

-- ======================================================================
-- FILE: supabase/migrations/20261202090000_tv_access_member_type_paid.sql
-- ======================================================================

-- ลูกค้าซื้ออินดิเคเตอร์ (ไม่ได้ต่อ IB ใต้เรา) — ระบุให้รู้ว่าใครซื้อ ซื้อรอบไหน และต่ออายุแล้วหรือยัง
-- เพื่อใช้ทำระบบอัตโนมัติ (เตือนใกล้หมด / ตามคนที่ยังไม่ต่อ) ในอนาคต
--   member_type   = 'paid'   → ป้าย Plan "ซื้อ" (ให้สิทธิ์จากหน้าแชทด้วยตัวเลือก "ไม่ต่อ IB (ซื้อ)")
--   billing_cycle = monthly / yearly / lifetime — รอบที่ลูกค้าซื้อ (ใช้กับ paid เท่านั้น)
--   ต่ออายุ: ใช้ renewed_at / renew_count เดิม · หมดอายุ: expiration เดิม (cron "expire" ถอนสิทธิ์ให้เอง → status = expired)
--   สมาชิกที่ไม่มีไอดีเทรดไม่ถูกต่ออายุอัตโนมัติจากยอด Lot อยู่แล้ว
alter table public.tv_access drop constraint if exists tv_access_member_type_check;
alter table public.tv_access
  add constraint tv_access_member_type_check check (member_type in ('new', 'free', 'premium', 'renew', 'paid'));

alter table public.tv_access add column if not exists billing_cycle text;
alter table public.tv_access drop constraint if exists tv_access_billing_cycle_check;
alter table public.tv_access
  add constraint tv_access_billing_cycle_check check (billing_cycle is null or billing_cycle in ('monthly', 'yearly', 'lifetime'));

comment on column public.tv_access.member_type is 'plan: new (ทดลอง 1 เดือน) / free (ผ่านทดลองแล้ว) / premium (ครบโควตาติดกัน 3 รอบ) / renew (ต่ออายุแล้ว) / paid (ซื้อ ไม่ต่อ IB)';
comment on column public.tv_access.billing_cycle is 'รอบที่ลูกค้าซื้อ (เฉพาะ member_type = paid): monthly / yearly / lifetime';

-- สถานะคนซื้อทีละสคริปต์ — ไว้ให้ระบบอัตโนมัติ/รายงานอ่านตรง ๆ ไม่ต้องคำนวณเอง
--   renewal_status: lifetime (ซื้อขาด) · active (ยังไม่หมด) · due_soon (หมดใน 3 วัน ยังไม่ต่อ)
--                   expired (หมดแล้ว ยังไม่ต่อ) · revoked (ถูกถอนสิทธิ์ก่อนหมดอายุ)
-- security_invoker = เคารพ RLS ของ tv_access (คนที่ไม่มีสิทธิ์ดูสมาชิกก็ดู view นี้ไม่ได้)
create or replace view public.tv_paid_members with (security_invoker = true) as
select
  a.id, a.username, a.display_name, a.pine_id, s.name as script_name, a.brand_id,
  a.billing_cycle, a.status, a.expiration,
  a.granted_at, a.granted_by_email, a.renewed_at, coalesce(a.renew_count, 0) as renew_count,
  a.contact_channel, a.email, a.phone, a.country, a.telegram,
  case
    when a.expiration is not null then ceil(extract(epoch from (a.expiration - now())) / 86400)::int
  end as days_left,
  case
    when a.status = 'revoked' and (a.expiration is null or a.expiration > now()) then 'revoked'
    when a.expiration is null then 'lifetime'
    when a.expiration <= now() then 'expired'
    when a.expiration <= now() + interval '3 days' then 'due_soon'
    else 'active'
  end as renewal_status
from public.tv_access a
left join public.tv_scripts s on s.pine_id = a.pine_id
where a.member_type = 'paid';

comment on view public.tv_paid_members is 'ลูกค้าซื้ออินดิเคเตอร์ (member_type = paid) + สถานะต่ออายุ: lifetime / active / due_soon (หมดใน 3 วัน) / expired / revoked';
grant select on public.tv_paid_members to authenticated, service_role;

-- ======================================================================
-- FILE: supabase/migrations/20261209090000_otn_followup.sql
-- ======================================================================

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

-- ======================================================================
-- FILE: supabase/migrations/20261214090000_meta_attachment_cache.sql
-- ======================================================================

-- จำรหัสไฟล์แนบที่อัปขึ้น Meta แล้ว (attachment_id แบบ is_reusable) — 14 ธ.ค. 69
--
-- ส่งรูปเข้า Messenger ต้องอัปขึ้น Meta ก่อนทุกครั้ง (กันรูปไปถึงลูกค้าเป็นสีเทา ดู _shared/meta-attachment.ts)
-- เดิมจำ id ไว้แค่ในหน่วยความจำของ function ซึ่งหายทุกครั้งที่ function เย็น → รูปคลังคำตอบ (เช่น "Verify")
-- ต้องโหลด + อัปใหม่เกือบทุกครั้ง ช้าหลายวินาที · ตารางนี้ทำให้ใช้ id เดิมได้ข้ามรอบ
--
-- เก็บเฉพาะรูปคลังคำตอบ (chat-media/saved/...) ที่ส่งซ้ำบ่อย — ไฟล์ที่แนบครั้งเดียวไม่เก็บ ตารางจึงเล็กมาก
-- DB micro: อ่าน/เขียนด้วย primary key ทีละแถว ไม่มี trigger ไม่อยู่ใน Realtime

create table if not exists public.meta_attachment_cache (
  page_id text not null,
  url text not null,
  attachment_id text not null,
  created_at timestamptz not null default now(),
  primary key (page_id, url)
);

-- ใช้เฉพาะ edge function (service role) — เปิด RLS ไม่มี policy = หน้าเว็บอ่าน/เขียนไม่ได้
alter table public.meta_attachment_cache enable row level security;
revoke all on public.meta_attachment_cache from anon, authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261214120000_lead_interest_screening.sql
-- ======================================================================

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

-- ======================================================================
-- FILE: supabase/migrations/20261214150000_lead_status_manual.sql
-- ======================================================================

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

-- ======================================================================
-- FILE: supabase/migrations/20261214190000_ai_shadow_log.sql
-- ======================================================================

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

-- ======================================================================
-- FILE: supabase/migrations/20261223090000_tv_scripts_sort_order.sql
-- ======================================================================

-- ลำดับสคริปต์ที่แอดมินจัดเอง (หน้าตั้งค่า TV ▲▼) — หน้าตอบแชท/สมาชิก/ฐานลูกค้าเรียงตามนี้
alter table public.tv_scripts add column if not exists sort_order integer;

-- ลำดับเริ่มต้นของ BeSight: Orca → PO3XM → ONE.SMC ใช้เป็นหลัก แล้วตามด้วยตัวอื่นตามวันที่เพิ่ม
update public.tv_scripts set sort_order = 1 where pine_id = 'PUB;341c1526463b46f198b3f2ee63d9bf4a' and sort_order is null;
update public.tv_scripts set sort_order = 2 where pine_id = 'PUB;174b2c1fbefb452b8e8e79447054e445' and sort_order is null;
update public.tv_scripts set sort_order = 3 where pine_id = 'PUB;ccb229496956422a9d7e9133925e74ed' and sort_order is null;
with rest as (
  select pine_id, 3 + row_number() over (partition by brand_id order by created_at) as n
  from public.tv_scripts where sort_order is null
)
update public.tv_scripts t set sort_order = rest.n from rest where t.pine_id = rest.pine_id;

-- ======================================================================
-- FILE: supabase/migrations/20261224090000_telegram_inbox.sql
-- ======================================================================

-- แชท Telegram ในหน้าตอบแชท (24 ธ.ค. 69)
-- ลูกค้าทักบอทของเราโดยตรง หรือทักบัญชี Telegram ที่เจ้าของเชื่อมบอทไว้ (แอป Telegram > Settings > Chat Automation)
-- → edge function telegram-webhook → เก็บใน chat_customers เหมือน LINE OA
--   source = 'telegram' · page_id = 'telegram:<เลขบอทหรือเลขบัญชี>' · id = 'tg_<เลขบอทหรือเลขบัญชี>_<เลขแชทลูกค้า>'
-- ใครเห็นแชทคุมด้วย page_lead_config.chat_viewers เหมือนเพจอื่น (อนุญาตบัญชีใหม่ = เห็นเฉพาะ owner ที่กดก่อน)
-- ผลต่อฐานข้อมูล (compute micro): ไม่มี index/trigger ใหม่บน chat_customers · เขียน 1 คำสั่งต่อ 1 ข้อความ เท่ากับ LINE

-- ---------- ช่องทางที่ลูกค้าทักได้ = ตัวบอทเอง + บัญชีที่เชื่อมบอทไว้ ----------
-- ใครรู้ชื่อบอทก็เชื่อมบัญชีตัวเองเข้ามาได้ → บัญชีใหม่รออนุญาตก่อนเสมอ (approved_at = null = ไม่เก็บข้อความ)
create table if not exists public.telegram_accounts (
  owner_id text primary key,                        -- เลขบัญชี Telegram (หรือเลขบอทถ้า is_bot)
  is_bot boolean not null default false,            -- true = ตัวบอทเอง อนุญาตให้ตั้งแต่ owner ใส่โทเค็น
  connection_id text unique,                        -- ใช้ส่งข้อความในนามบัญชีนี้ · เปลี่ยนทุกครั้งที่เชื่อมใหม่
  name text,
  username text,
  is_enabled boolean not null default true,         -- false = เจ้าของถอดบอทออกแล้ว
  rights jsonb not null default '{}'::jsonb,        -- สิทธิ์ที่เจ้าของให้บอท (can_reply, can_read_messages, …)
  approved_at timestamptz,
  approved_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- อ่าน/เขียนผ่าน edge function (service role) เท่านั้น — ไม่มี policy = ผู้ใช้ทั่วไปเข้าไม่ถึง
alter table public.telegram_accounts enable row level security;
revoke all on public.telegram_accounts from anon, authenticated;

-- ---------- เก็บข้อความใหม่ ----------
-- ทำในคำสั่งเดียว: ต่อท้ายจากค่าล่าสุดในแถว (ไม่อ่านออกไปแก้แล้วเขียนทับ) ข้อความที่แอดมินส่งพร้อมกันจึงไม่หาย
-- Telegram ส่งข้อความเดิมซ้ำได้ → มี mid นี้อยู่แล้วไม่ทำอะไร
create or replace function public.app_telegram_ingest(
  p_id text, p_page_id text, p_page_name text, p_psid text, p_customer_name text,
  p_items jsonb,               -- รูปที่มีคำบรรยาย = 2 รายการ
  p_preview text,
  p_at timestamptz,
  p_from_customer boolean,     -- false = เจ้าของบัญชีพิมพ์ตอบเองในแอป Telegram
  p_auto boolean,              -- true = ข้อความทักทาย/ไม่อยู่ ที่ Telegram ส่งให้เอง
  p_quiet boolean              -- true = เพจดูอย่างเดียว ไม่ติดยังไม่อ่าน ไม่แจ้งเตือน
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_same jsonb := jsonb_build_array(jsonb_build_object('mid', p_items->0->>'mid'));
  v_new boolean;
  v_blocked boolean;
begin
  if p_from_customer then
    insert into public.chat_customers as c (
      id, source, page_id, page_name, psid, customer_name, transcript, last_user_text, last_message_at,
      message_count, user_message_count, awaiting_reply, unread, needs_ai
    ) values (
      p_id, 'telegram', p_page_id, p_page_name, p_psid, p_customer_name, p_items, left(p_preview, 1000), p_at,
      jsonb_array_length(p_items), 1, not p_quiet, not p_quiet, false
    )
    on conflict (id) do update set
      page_name = excluded.page_name,
      customer_name = excluded.customer_name,
      -- 1000 = MAX_TRANSCRIPT_ITEMS (_shared/transcript-cap.ts)
      transcript = jsonb_path_query_array(coalesce(c.transcript, '[]'::jsonb) || excluded.transcript, '$[last - 999 to last]'),
      last_user_text = excluded.last_user_text,
      last_message_at = greatest(c.last_message_at, excluded.last_message_at),
      message_count = c.message_count + excluded.message_count,
      user_message_count = c.user_message_count + 1,
      -- ห้องที่บล็อกไว้: เก็บข้อความแต่ไม่เด้งกลับขึ้นมา
      awaiting_reply = excluded.awaiting_reply and c.blocked_at is null,
      unread = excluded.unread and c.blocked_at is null,
      synced_at = now(),
      updated_at = now()
    where not (coalesce(c.transcript, '[]'::jsonb) @> v_same)
    returning c.xmax = 0, c.blocked_at is not null into v_new, v_blocked;

    if not found then
      return jsonb_build_object('status', 'duplicate', 'notify', false);
    end if;
    return jsonb_build_object('status', case when v_new then 'inserted' else 'appended' end, 'notify', not p_quiet and not v_blocked);
  end if;

  -- เจ้าของตอบเองในแอป Telegram = ตอบแล้ว · ข้อความอัตโนมัติ และข้อความที่เก่ากว่าลูกค้าทักล่าสุด ไม่นับว่าตอบ
  update public.chat_customers c set
    transcript = jsonb_path_query_array(coalesce(c.transcript, '[]'::jsonb) || p_items, '$[last - 999 to last]'),
    message_count = c.message_count + jsonb_array_length(p_items),
    awaiting_reply = c.awaiting_reply and (p_auto or p_at < coalesce(c.last_message_at, p_at)),
    unread = c.unread and (p_auto or p_at < coalesce(c.last_message_at, p_at)),
    read_at = case when p_auto or p_at < coalesce(c.last_message_at, p_at) then c.read_at else now() end,
    last_reply_text = case when p_auto then c.last_reply_text else left(p_preview, 300) end,
    last_reply_by = case when p_auto then c.last_reply_by else 'ตอบจากแอป Telegram' end,
    last_reply_at = case when p_auto then c.last_reply_at else greatest(c.last_reply_at, p_at) end,
    last_message_at = greatest(c.last_message_at, p_at),
    synced_at = now(),
    updated_at = now()
  where c.id = p_id
    and not (coalesce(c.transcript, '[]'::jsonb) @> v_same);
  return jsonb_build_object('status', case when found then 'owner_appended' else 'duplicate' end, 'notify', false);
end;
$$;

-- ---------- ข้อความถูกแก้ไขใน Telegram ----------
-- เขียนทับที่ตำแหน่งเดิม ข้อความอื่นที่เข้ามาระหว่างนั้นไม่หาย
create or replace function public.app_telegram_edit(p_id text, p_mids text[], p_items jsonb, p_preview text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_pos bigint;
  v_last_user text;
  v_last_reply text;
begin
  select c.transcript into v_old from public.chat_customers c where c.id = p_id for update;
  if v_old is null then return false; end if;

  select min(e.ord) filter (where e.item->>'mid' = any (p_mids)),
         (array_agg(e.item->>'mid' order by e.ord desc) filter (where e.item->>'w' = 'u'))[1],
         (array_agg(e.item->>'mid' order by e.ord desc) filter (where e.item->>'w' = 'p'))[1]
    into v_pos, v_last_user, v_last_reply
  from jsonb_array_elements(v_old) with ordinality as e(item, ord);
  if v_pos is null then return false; end if;

  select jsonb_agg(x.item order by x.ord, x.sub) into v_new
  from (
    select e.item, e.ord, 0::bigint as sub
    from jsonb_array_elements(v_old) with ordinality as e(item, ord)
    where (e.item->>'mid' = any (p_mids)) is not true
    union all
    select n.item, v_pos, n.ord
    from jsonb_array_elements(p_items) with ordinality as n(item, ord)
  ) x;

  update public.chat_customers c set
    transcript = v_new,
    last_user_text = case when v_last_user = any (p_mids) then left(p_preview, 1000) else c.last_user_text end,
    last_reply_text = case when v_last_reply = any (p_mids) then left(p_preview, 300) else c.last_reply_text end,
    updated_at = now()
  where c.id = p_id;
  -- แก้ข้อความเก่าไม่เปลี่ยนคอลัมน์ที่ปลุก chat_live — ปลุกเองตรงนี้ ห้องที่เปิดค้างอยู่จะได้เห็นข้อความใหม่
  update public.chat_live l set changed_at = now() where l.id = p_id;
  return true;
end;
$$;

revoke all on function public.app_telegram_ingest(text, text, text, text, text, jsonb, text, timestamptz, boolean, boolean, boolean) from public, anon, authenticated;
revoke all on function public.app_telegram_edit(text, text[], jsonb, text) from public, anon, authenticated;
grant execute on function public.app_telegram_ingest(text, text, text, text, text, jsonb, text, timestamptz, boolean, boolean, boolean) to service_role;
grant execute on function public.app_telegram_edit(text, text[], jsonb, text) to service_role;

-- ---------- รูป/วิดีโอที่ลูกค้าส่ง ----------
-- เปิดดูด้วยลิงก์ได้ (หน้าแชทใช้ <img> ตรง ๆ เหมือน chat-media) แต่ไม่มี policy ให้ไล่ดูรายชื่อไฟล์ และชื่อไฟล์เดาไม่ได้
insert into storage.buckets (id, name, public)
values ('telegram-media', 'telegram-media', true)
on conflict (id) do nothing;

-- ---------- สิทธิ์มองเห็น ----------
-- เพจ Telegram ที่ไม่มีแถวใน page_lead_config (เช่นถูกลบ) = ไม่มีใครเห็น — เดิมไม่มีแถว = เห็นทุกคน ซึ่งแชทส่วนตัวยอมไม่ได้
create or replace function public.app_hidden_chat_pages()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(h.page_id), '{}')
  from (
    select p.page_id
    from public.page_lead_config p
    where p.chat_viewers is not null
      and not (lower(coalesce(auth.jwt() ->> 'email', '')) = any (select lower(v) from unnest(p.chat_viewers) v))
    union all
    select 'telegram:' || a.owner_id
    from public.telegram_accounts a
    where not exists (select 1 from public.page_lead_config p where p.page_id = 'telegram:' || a.owner_id)
  ) h;
$$;

-- ใครเห็นแชท Telegram แก้ได้ผ่าน edge function เท่านั้น (owner) — กันคนที่มีสิทธิ์แก้ page_lead_config จากหน้าเว็บเพิ่มชื่อตัวเอง
drop policy if exists "telegram pages insert by server" on public.page_lead_config;
create policy "telegram pages insert by server" on public.page_lead_config as restrictive for insert to authenticated
  with check (page_id not like 'telegram:%');
drop policy if exists "telegram pages update by server" on public.page_lead_config;
create policy "telegram pages update by server" on public.page_lead_config as restrictive for update to authenticated
  using (page_id not like 'telegram:%') with check (page_id not like 'telegram:%');
drop policy if exists "telegram pages delete by server" on public.page_lead_config;
create policy "telegram pages delete by server" on public.page_lead_config as restrictive for delete to authenticated
  using (page_id not like 'telegram:%');

-- ---------- ปุ่ม "อ่านแล้วทั้งหมด" ----------
-- แยก Telegram ออกจาก Messenger (มีจุดแดงของตัวเอง) และไม่ผูกกับตัวเลือกเพจ Facebook เหมือน LINE
create or replace function public.app_mark_read_scope(
  p_scope text default 'all',        -- all | messenger | line | telegram | instagram | comments
  p_page_ids text[] default null     -- null = ไม่จำกัดเพจ
)
returns integer
language sql
volatile
security invoker
set search_path = public
as $$
  with upd as (
    update public.chat_customers c
    set unread = false,
        read_at = now(),
        updated_at = now()
    where c.unread = true
      and c.blocked_at is null
      -- ห้อง LINE/Telegram ไม่ได้ผูกกับเพจ Facebook จึงไม่ใช้ตัวกรองเพจกับมัน
      -- (ให้ตรงกับตัวนับจุดแดงที่ไม่กรองเพจเหมือนกัน ไม่งั้นกดแล้วอัปเดต 0 ห้อง)
      and (p_page_ids is null or cardinality(p_page_ids) = 0
           or c.source in ('line', 'telegram') or c.page_id = any(p_page_ids))
      and case p_scope
        when 'messenger' then c.id not like 'fbc_%'
          and (c.source is null or c.source not in ('comment', 'line', 'telegram', 'instagram'))
        when 'line' then c.source = 'line'
        when 'telegram' then c.source = 'telegram'
        when 'instagram' then c.source = 'instagram'
        when 'comments' then (c.source = 'comment' or c.id like 'fbc_%')
        else true
      end
    returning 1
  )
  select coalesce(count(*), 0)::int from upd;
$$;

revoke all on function public.app_mark_read_scope(text, text[]) from public;
grant execute on function public.app_mark_read_scope(text, text[]) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261224160000_close_crm_tv_rpc_and_link_telegram_brand.sql
-- ======================================================================

-- 1) ปิดช่องโหว่ข้อมูลลูกค้า TradingView (24 ธ.ค. 69)
-- สองฟังก์ชันนี้เป็น security definer และคืนอีเมล/เบอร์/เลขบัญชีเทรด แต่ Supabase ให้สิทธิ์ anon + authenticated มาเองตอนสร้าง
-- (revoke จาก public อย่างเดียวไม่พอ) คนนอกที่มีกุญแจสาธารณะของเว็บจึงเรียกได้ — ผู้ใช้จริงมีแค่ edge function crm-customers (service role)
revoke all on function public.crm_tradingview_page(timestamptz, timestamptz, bigint, int, text, text, text, bigint, text, bigint) from public, anon, authenticated;
revoke all on function public.crm_deleted_tv_page(timestamptz, timestamptz, bigint, int) from public, anon, authenticated;
grant execute on function public.crm_tradingview_page(timestamptz, timestamptz, bigint, int, text, text, text, bigint, text, bigint) to service_role;
grant execute on function public.crm_deleted_tv_page(timestamptz, timestamptz, bigint, int) to service_role;

-- 2) ให้สิทธิ์อินดิเคเตอร์จากแชท Telegram ได้เหมือน LINE OA
-- ฟอร์มให้สิทธิ์โชว์เฉพาะสคริปต์ของแบรนด์ที่ผูกกับเพจของแชท (tv_brands.pages) → ผูกบอทที่เชื่อมไว้แล้วกับแบรนด์
-- ทำเฉพาะตอนมีแบรนด์เดียว (หลายแบรนด์เดาไม่ได้ ให้เลือกเองที่ ตั้งค่า) · บอทใหม่หลังจากนี้ set-telegram-config ผูกให้
update public.tv_brands b
set pages = coalesce(b.pages, '[]'::jsonb) || to_jsonb('telegram:' || a.owner_id), updated_at = now()
from public.telegram_accounts a
where a.is_bot and b.active
  and (select count(*) from public.tv_brands x where x.active) = 1
  and not coalesce(b.pages, '[]'::jsonb) ? ('telegram:' || a.owner_id);

-- ============================================================
-- UTILITY / DIAGNOSTIC / MAINTENANCE SCRIPTS (run ad hoc, not part of the migration order)
-- ============================================================

-- ======================================================================
-- FILE: cron-control.sql
-- ======================================================================

-- ============================================================
-- แผงคุมงานอัตโนมัติ (cron) — เปิด/ปิด/ตั้งเวลา เอง
-- รันใน Supabase → SQL Editor
-- สำคัญ: เวลาของ cron เป็น UTC (ไทย = UTC+7) เช่น 8 โมงเช้าไทย = "0 1 * * *"
-- ============================================================

-- 1) ดูงานทั้งหมดที่ตั้งไว้ (ชื่อ / ตาราง / เปิดอยู่ไหม)
select jobid, jobname, schedule, active from cron.job order by jobname;

-- 2) ดูประวัติการรันล่าสุด (succeeded/failed)
select jobname, status, start_time from cron.job_run_details order by start_time desc limit 20;

-- ============================================================
-- งานที่ 1: "ตรวจโฆษณาอัตโนมัติ" (monitor-ads)
--   เช็คผลโฆษณา + auto-pause แอดที่ผลแย่/แชทผี ตามเกณฑ์ในหน้าตั้งค่า
-- ============================================================
-- เปลี่ยนความถี่ (แก้ schedule แล้วรัน)
select cron.alter_job(
  (select jobid from cron.job where jobname = 'ai-ads-monitor-every-15min'),
  schedule => '*/30 * * * *'   -- ทุก 30 นาที (เดิม */15 = ทุก 15 นาที)
);
-- ปิดงานนี้ชั่วคราว:  select cron.alter_job((select jobid from cron.job where jobname='ai-ads-monitor-every-15min'), active => false);
-- เปิดกลับ:          select cron.alter_job((select jobid from cron.job where jobname='ai-ads-monitor-every-15min'), active => true);

-- ============================================================
-- งานที่ 2: "ดึงแชทลูกค้า" (sync-conversations)
--   ดึงแชท Messenger เข้ามาอัปเดต + ติดสถานะลูกค้า
--   ** ถ้าโดน rate limit บ่อย ให้ลดความถี่งานนี้ **
-- ============================================================
select cron.alter_job(
  (select jobid from cron.job where jobname = 'chat-sync-every-30min'),
  schedule => '0 */2 * * *'    -- ทุก 2 ชม. (เดิม */30 = ทุก 30 นาที)
);
-- ปิดงานนี้ชั่วคราว:  select cron.alter_job((select jobid from cron.job where jobname='chat-sync-every-30min'), active => false);
-- เปิดกลับ:          select cron.alter_job((select jobid from cron.job where jobname='chat-sync-every-30min'), active => true);

-- ============================================================
-- โพยความถี่ (schedule) ที่ใช้บ่อย — เวลา UTC
--   */15 * * * *   ทุก 15 นาที
--   */30 * * * *   ทุก 30 นาที
--   0 * * * *      ทุก 1 ชั่วโมง
--   0 */2 * * *    ทุก 2 ชั่วโมง
--   0 */6 * * *    ทุก 6 ชั่วโมง
--   0 1 * * *      ทุกวัน 08:00 น. (ไทย)   ← 1 UTC = 8 โมงไทย
--   0 13 * * *     ทุกวัน 20:00 น. (ไทย)
-- ============================================================

-- ======================================================================
-- FILE: supabase-clear-chat-customers.sql
-- ======================================================================

-- ============================================================
-- ล้างข้อมูลลูกค้าจากแชท "ทั้งหมด" ในตาราง chat_customers
-- ใช้เมื่อ: ต้องการเริ่มใหม่ทั้งหมด แล้วกดซิงก์ดึงข้อมูลเข้ามาใหม่
--
-- วิธีรัน: Supabase Dashboard > SQL Editor > วางแล้วกด Run
--
-- ⚠️ ลำดับที่ถูกต้อง (ให้ได้ข้อมูลใหม่ครบทุกฟิลด์):
--    1) รัน migration:  supabase-migration-chat-detail.sql  (เพิ่มคอลัมน์ email, transcript)
--    2) deploy ฟังก์ชัน: supabase functions deploy sync-conversations
--    3) รันสคริปต์นี้เพื่อล้างของเก่า
--    4) กด "ซิงก์เพจนี้" ในแอป เพื่อดึง + วิเคราะห์ใหม่
-- ============================================================

truncate table public.chat_customers;

-- ------------------------------------------------------------
-- ทางเลือก: ถ้า truncate ติดสิทธิ์/นโยบาย ให้ใช้ delete แทน
-- (where true = ลบทุกแถว)
-- ------------------------------------------------------------
-- delete from public.chat_customers where true;

-- ------------------------------------------------------------
-- ทางเลือก: ล้างเฉพาะบางเพจ (ใส่ page_id ที่ต้องการ)
-- ------------------------------------------------------------
-- delete from public.chat_customers where page_id = 'ใส่_PAGE_ID_ที่นี่';

-- ======================================================================
-- FILE: supabase-diagnose-db-load.sql
-- ======================================================================

-- ================================================================
-- วินิจฉัยภาระฐานข้อมูล (memory / slow queries) — รันใน Supabase SQL Editor
-- รันทีละบล็อก (ไฮไลต์แล้วกด Run) แล้วส่งผลลัพธ์ให้ผมดู จะได้ชี้จุดแก้ได้ตรง ไม่ต้องเดา
-- ต้องเปิด extension pg_stat_statements ก่อน (Supabase เปิดให้โดยดีฟอลต์)
-- ================================================================

-- (0) เปิด pg_stat_statements ถ้ายังไม่เปิด
create extension if not exists pg_stat_statements;

-- ----------------------------------------------------------------
-- (1) TOP 20 query ที่กินเวลารวมมากสุด = ตัวการหลักของ CPU/memory
--     ดู total_time_min (เวลารวมทั้งหมด), calls (ถูกเรียกกี่ครั้ง), mean_ms (เฉลี่ยต่อครั้ง)
-- ----------------------------------------------------------------
select
  round(total_exec_time::numeric / 1000 / 60, 2) as total_time_min,
  calls,
  round(mean_exec_time::numeric, 1)              as mean_ms,
  round(max_exec_time::numeric, 1)               as max_ms,
  rows,
  left(regexp_replace(query, '\s+', ' ', 'g'), 160) as query
from pg_stat_statements
order by total_exec_time desc
limit 20;

-- ----------------------------------------------------------------
-- (2) TOP 20 query ที่ "ช้าต่อครั้ง" มากสุด (mean สูง) — ตัวที่ควรใส่ index/แก้
-- ----------------------------------------------------------------
select
  round(mean_exec_time::numeric, 1)  as mean_ms,
  calls,
  round(total_exec_time::numeric / 1000 / 60, 2) as total_time_min,
  rows,
  left(regexp_replace(query, '\s+', ' ', 'g'), 160) as query
from pg_stat_statements
where calls > 5
order by mean_exec_time desc
limit 20;

-- ----------------------------------------------------------------
-- (3) TOP 20 query ที่ "ถูกเรียกบ่อยสุด" — ตัวที่ควรลดความถี่/ทำ cache
-- ----------------------------------------------------------------
select
  calls,
  round(total_exec_time::numeric / 1000 / 60, 2) as total_time_min,
  round(mean_exec_time::numeric, 1) as mean_ms,
  left(regexp_replace(query, '\s+', ' ', 'g'), 160) as query
from pg_stat_statements
order by calls desc
limit 20;

-- ----------------------------------------------------------------
-- (4) อัตราการ hit cache ของ Postgres — ถ้าต่ำกว่า ~0.99 = อ่านดิสก์เยอะ/RAM ไม่พอ
-- ----------------------------------------------------------------
select
  sum(heap_blks_hit)  as cache_hit,
  sum(heap_blks_read) as disk_read,
  round(sum(heap_blks_hit)::numeric / nullif(sum(heap_blks_hit) + sum(heap_blks_read), 0), 4) as hit_ratio
from pg_statio_user_tables;

-- ----------------------------------------------------------------
-- (5) ตารางใหญ่สุด + จำนวนแถว + ขนาด bloat (dead rows) — เผื่อ VACUUM ไม่ทัน
-- ----------------------------------------------------------------
select
  relname as table,
  n_live_tup as live_rows,
  n_dead_tup as dead_rows,
  pg_size_pretty(pg_total_relation_size(relid)) as total_size,
  last_autovacuum
from pg_stat_user_tables
order by pg_total_relation_size(relid) desc
limit 15;

-- ----------------------------------------------------------------
-- (6) index ที่ "ไม่เคยถูกใช้" (idx_scan = 0) — เปลืองพื้นที่/เขียนช้า ลบทิ้งได้
-- ----------------------------------------------------------------
select
  relname as table, indexrelname as index,
  idx_scan as times_used,
  pg_size_pretty(pg_relation_size(indexrelid)) as index_size
from pg_stat_user_indexes
where idx_scan = 0
order by pg_relation_size(indexrelid) desc
limit 20;

-- ======================================================================
-- FILE: supabase-diagnose-leaderboard.sql
-- ======================================================================

-- ============================================================
-- ตรวจว่าทำไมกระดานแต้มมีข้อมูลแค่ ~3 วันล่าสุด
-- รันทีละบล็อกใน Supabase SQL Editor แล้วดูผล
-- ============================================================

-- 1) reply_stats ย้อนหลังแค่ไหน + มีกี่แถว
select min(msg_at) as เก่าสุด, max(msg_at) as ใหม่สุด, count(*) as จำนวนแถว
from public.reply_stats;

-- 2) จำนวนรอบต่อวัน (30 วันล่าสุด) — ดูว่ามีข้อมูลก่อน 3 วันไหม และมาจากไหน (app/page/unanswered)
select (msg_at at time zone 'Asia/Bangkok')::date as วันที่,
       source, count(*) as จำนวน
from public.reply_stats
where msg_at >= now() - interval '30 days'
group by 1, 2
order by 1 desc, 2;

-- 3) cron 'rebuild-reply-stats' ถูก schedule จริงไหม + รันล่าสุดเมื่อไหร่/สำเร็จไหม
--    ถ้าไม่เห็นแถว 'reply-stats-hourly' = ยังไม่ถูกตั้งใน pg_cron (ต้นเหตุ)
select * from public.app_list_cron();

-- 4) สถานะการลงทะเบียนงานในแอป (ควร enabled = true)
select key, jobname, function_name, cron_expr, enabled
from public.scheduled_jobs where key = 'replystats';

-- 5) transcript ในแชทย้อนหลังได้แค่ไหน (แหล่งดิบของแต้ม)
--    ดูข้อความ "เก่าสุด" ที่ยังเก็บอยู่จริงในแต่ละแชท แล้วเอาค่าที่เก่าสุดรวม
select min((m->>'at')::timestamptz) as ข้อความเก่าสุดที่ยังเก็บอยู่,
       count(*) as จำนวนแชทที่มี_transcript
from public.chat_customers c
cross join lateral jsonb_array_elements(coalesce(c.transcript, '[]'::jsonb)) as m
where (m->>'at') is not null;

-- 6) แชทที่ยัง active ก่อน 3 วัน มีกี่ราย (ถ้ามีเยอะ แปลว่าข้อมูลดิบมี แต่ยังไม่ถูกสรุปเข้า reply_stats)
select
  count(*) filter (where last_message_at < now() - interval '3 days')  as แชทเก่ากว่า3วัน,
  count(*) filter (where last_message_at < now() - interval '7 days')  as แชทเก่ากว่า7วัน,
  count(*) as แชททั้งหมด
from public.chat_customers;

-- ======================================================================
-- FILE: supabase-diagnose-push-cron.sql
-- ======================================================================

-- ================================================================
-- วินิจฉัยว่า cron ส่งแจ้งเตือน (push-overdue-2min) รันจริงและสำเร็จไหม
-- รันใน Supabase SQL Editor แล้วส่งผลทั้ง 3 บล็อกมาให้ดู
-- ================================================================

-- (1) cron push ถูกตั้งใน pg_cron ไหม + ตารางเวลา + เปิดอยู่ไหม
select jobid, jobname, schedule, active
from cron.job
where jobname ilike '%push%' or jobname ilike '%overdue%';

-- (2) ผลรัน 20 ครั้งล่าสุดของ cron push — ดูว่า succeeded/failed + ข้อความ error
select j.jobname, r.status, r.start_time, r.end_time,
       left(coalesce(r.return_message, ''), 200) as message
from cron.job_run_details r
join cron.job j on j.jobid = r.jobid
where j.jobname ilike '%push%' or j.jobname ilike '%overdue%'
order by r.start_time desc
limit 20;

-- (3) Vault มีค่าที่ cron ต้องใช้ยิงเข้า edge function ไหม (ถ้าไม่มี = cron ยิงไม่ออก เงียบ)
select name, (decrypted_secret is not null) as has_value
from vault.decrypted_secrets
where name in ('project_url', 'service_role_key');

-- (4) แถม: subscription ของคุณยัง active ไหม (last_ok_at = ครั้งล่าสุดที่ push ส่งสำเร็จ)
select email, left(endpoint, 30) as endpoint, device_id, pages,
       to_char(updated_at, 'MM-DD HH24:MI') as updated, to_char(last_ok_at, 'MM-DD HH24:MI') as last_ok
from public.push_subscriptions
where email = 'aphiwat@traderidermedia.com'
order by updated_at desc;

-- ======================================================================
-- FILE: supabase-diagnose-staff-realtime.sql
-- ======================================================================

-- ================================================================
-- ทำไมพนักงาน (analyze_only) ไม่เห็นเรียลไทม์ แต่ admin เห็น
-- รันทีละบล็อกใน Supabase SQL Editor แล้วส่งผลมาให้ดู
-- ================================================================

-- (1) migration ปรับ RLS ให้เร็ว ถูก apply แล้วไหม? — ต้องเจอฟังก์ชัน app_allowed_pages
select proname
from pg_proc
where proname in ('app_allowed_pages', 'app_has_page', 'app_is_admin');

-- (2) policy อ่าน chat_customers ตอนนี้เป็นเวอร์ชันไหน (ควรมี app_allowed_pages = เวอร์ชันเร็ว)
select polname, pg_get_expr(polqual, polrelid) as using_expr
from pg_policy
where polrelid = 'public.chat_customers'::regclass and polcmd = 'r';

-- (3) chat_customers อยู่ใน publication ของ Realtime ไหม (ถ้าไม่มี = ไม่มีใครได้เรียลไทม์)
select schemaname, tablename
from pg_publication_tables
where pubname = 'supabase_realtime' and tablename = 'chat_customers';

-- (4) สิทธิ์ของพนักงานตั้งถูกไหม — allowed_tabs ต้องมี inbox/chat, allowed_pages ต้องมี page_id ที่เขาต้องเห็น
--     (role admin จะไม่ต้องมี allowed_pages เพราะลัดผ่าน)
select email, role,
       allowed_tabs,
       jsonb_array_length(coalesce(allowed_pages,'[]'::jsonb)) as page_count,
       allowed_pages
from public.user_permissions
where role <> 'admin'
order by email;

-- (5) เทียบ: page_id ที่มีแชทจริง (พนักงานต้องมี id พวกนี้ใน allowed_pages ถึงจะเห็น+เรียลไทม์)
select page_id, page_name, count(*) as chats
from public.chat_customers
group by page_id, page_name
order by chats desc
limit 20;

-- ======================================================================
-- FILE: supabase-maintenance-memory.sql
-- ======================================================================

-- ================================================================
-- ลดภาระ memory/CPU ของ Postgres — รันใน Supabase SQL Editor (รันทีละบล็อก)
-- อ้างอิงจากผล pg_stat_statements จริง: ตัวกินหลักคือ (1) Realtime ถอดรหัส WAL 2.46 ล้านครั้ง
--   จากการที่ chat_customers ถูก "อัปเดตซ้ำ" บ่อยมาก และ (2) list query ช้าเพราะตารางบวม (bloat)
-- ================================================================

-- ----------------------------------------------------------------
-- (1) คลาย bloat ของ chat_customers (อัปเดตวันละหลายหมื่นแถว → dead rows เยอะ → scan ช้า 0.2–4 วิ)
--     VACUUM ธรรมดา = ปลอดภัย ไม่ล็อกตาราง
-- ----------------------------------------------------------------
vacuum (analyze) public.chat_customers;

-- ----------------------------------------------------------------
-- (2) ตั้ง autovacuum ให้ "ไล่เก็บถี่ขึ้น" เฉพาะตารางที่อัปเดตหนัก — กัน bloat กลับมา
--     ค่าเดิม (scale_factor 0.2 = รอ dead ถึง 20% ของตารางก่อน vacuum) ช้าไปสำหรับตารางนี้
-- ----------------------------------------------------------------
alter table public.chat_customers set (
  autovacuum_vacuum_scale_factor = 0.05,   -- vacuum เมื่อ dead ~5% (ถี่ขึ้น)
  autovacuum_analyze_scale_factor = 0.05,
  autovacuum_vacuum_cost_delay = 2,
  fillfactor = 90                            -- เผื่อที่ให้ HOT update (ลดการสร้างแถวใหม่/บวม index)
);
-- fillfactor มีผลกับข้อมูลใหม่ทันที; ของเดิมจะค่อย ๆ ปรับเมื่อ vacuum/อัปเดต
-- ถ้าอยากบีบของเดิมทันที (ล็อกตารางสั้น ๆ ช่วง traffic น้อย): vacuum full public.chat_customers;

-- ----------------------------------------------------------------
-- (3) index ช่วย list query ฝั่งแชท (ตัวกรอง source แบบ OR ที่ทำให้ scan ช้า)
--     ครอบ "แชท Messenger ปกติ" (ไม่ใช่คอมเมนต์/ไลน์) เรียงตามข้อความล่าสุด
-- ----------------------------------------------------------------
-- ใช้ CONCURRENTLY = ไม่ล็อกการเขียนตอนสร้าง (แชทไม่สะดุดแม้แวบเดียว) — ต้องรันบรรทัดนี้เดี่ยว ๆ ไม่อยู่ใน transaction
create index concurrently if not exists chat_customers_inbox_msg_idx
  on public.chat_customers (last_message_at desc)
  where (source is null or (source <> 'comment' and source <> 'line')) and id not like 'fbc_%';

-- หมายเหตุ: "ไม่" ลดความถี่ cron ดึงแชท และ "ไม่" ลด polling ฝั่งแอป
--   เพราะ priority อันดับ 1 คือแชทสด/แจ้งเตือนไว/เรียลไทม์ที่สุดเสมอ
--   การลด memory ในไฟล์นี้เป็นแบบ "ไม่แตะความไว" ทั้งหมด (ตัด write ขยะ + คลาย bloat + index)

-- ----------------------------------------------------------------
-- (4) ตรวจผลหลังทำ: ดู dead rows ลดลง + index ใหม่ถูกใช้
-- ----------------------------------------------------------------
select relname, n_live_tup as live, n_dead_tup as dead, last_autovacuum
from pg_stat_user_tables where relname = 'chat_customers';

-- ======================================================================
-- FILE: supabase-reset-chat-customers.sql
-- ======================================================================

-- ============================================================
-- รีเซ็ตสถานะลูกค้าจากแชท "ทั้งหมด" ในตาราง chat_customers
-- ใช้เมื่อ: ต้องการล้างสถานะเดิมที่ติดผิด (เช่น false converted จากบั๊กสกัดเลข)
--          แล้วให้การซิงก์รอบถัดไปคำนวณใหม่ด้วยตรรกะที่แก้บั๊กแล้ว
--
-- วิธีรัน: Supabase Dashboard > SQL Editor > วางแล้วกด Run
--          (ตารางเปิด RLS แต่ SQL Editor รันด้วยสิทธิ์เจ้าของโปรเจกต์ ผ่านได้เลย)
--
-- ⚠️ ลำดับที่ถูกต้อง:
--    1) deploy edge function ที่แก้แล้วก่อน:  supabase functions deploy sync-conversations
--    2) รันสคริปต์นี้เพื่อล้างของเก่า
--    3) กด "ซิงก์เพจนี้" ในแอป ให้ระบบดึง + ประเมินสถานะใหม่
--    (ถ้ารีเซ็ตก่อน deploy ฟังก์ชันเก่าจะดึงข้อมูลผิดกลับมาอีก)
-- ============================================================

update public.chat_customers
set
  stage         = 'new',   -- สถานะที่ใช้จริง
  stage_auto    = 'new',   -- สถานะที่ระบบคำนวณ
  stage_manual  = null,    -- ⚠️ ล้างสถานะที่ "แอดมินตั้งเอง" ด้วย — อยากเก็บไว้ให้ลบบรรทัดนี้ทิ้ง
  phone         = null,    -- ล้างข้อมูลที่เคยจับได้ (ของปลอมจะหายไป, ของจริงจะถูกสกัดใหม่ตอนซิงก์)
  trade_id      = null,
  username      = null,
  province      = null,
  ai_hash       = null,    -- ล้าง hash เดิม บังคับให้ AI/กฎประเมินใหม่รอบหน้า
  ai_reason     = null,
  classified_by = null,
  updated_at    = now();

-- ------------------------------------------------------------
-- ทางเลือก: ถ้าไม่อยากรีเซ็ตทั้งหมด แต่ล้างเฉพาะที่ "ติด converted ผิด"
-- (auto-converted แต่ไม่มีเบอร์/ไอดี/username จริง) ให้ใช้อันนี้แทนด้านบน:
-- ------------------------------------------------------------
-- update public.chat_customers
-- set stage = 'new', stage_auto = 'new', ai_hash = null, ai_reason = null,
--     classified_by = null, updated_at = now()
-- where stage_auto = 'converted'
--   and coalesce(phone,'')    = ''
--   and coalesce(trade_id,'') = ''
--   and coalesce(username,'') = ''
--   and stage_manual is null;
