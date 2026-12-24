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
