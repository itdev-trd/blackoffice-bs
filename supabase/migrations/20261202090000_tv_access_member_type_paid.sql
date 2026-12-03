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
