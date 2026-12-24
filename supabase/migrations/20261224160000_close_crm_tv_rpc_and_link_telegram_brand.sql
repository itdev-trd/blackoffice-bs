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
