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
