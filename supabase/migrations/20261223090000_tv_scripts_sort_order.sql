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
