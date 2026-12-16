// ห้องแชทที่ Facebook สร้างให้เองเมื่อมีคนคอมเมนต์โพสต์
// ("Facebook created this chat because X commented on your post…" / "Facebook สร้างแชทนี้ขึ้นเนื่องจาก…" / "Facebook tạo đoạn chat này vì…")
// ข้อความแรกเป็นประกาศของระบบที่มีลิงก์ไปที่คอมเมนต์ (…comment_id=…) แล้วตามด้วยข้อความคอมเมนต์
//
// owner สั่ง (15–16 ธ.ค. 69) ห้ามดึงคอมเมนต์เข้าแชท → ห้องแบบนี้ที่ "เพจยังไม่เคยตอบ" = คอมเมนต์ ไม่ใช่แชท
// - แอดมินตอบไปแล้ว (มีข้อความฝั่งเพจ) → เป็นแชทจริง เก็บตามปกติ
// - ลูกค้าทักเข้ามาเองทีหลัง (ห่างจากประกาศเกิน 10 นาที) → เป็นแชทจริง เก็บตามปกติ

type Msg = { w?: string; t?: string; at?: string | null };

const NOTICE_START = /^\s*Facebook\b/i;
const NOTICE_LINK = /facebook\.com\/[^\s)]*comment_id=/i;
const FOLLOW_WINDOW_MS = 10 * 60 * 1000;   // ข้อความคอมเมนต์ตามประกาศมาในไม่กี่วินาที

export function isCommentNotice(text: unknown): boolean {
  const s = String(text || "");
  return NOTICE_START.test(s) && NOTICE_LINK.test(s);
}

/** items เรียงเก่า → ใหม่ */
export function isCommentOnlyThread(items: Msg[] | null | undefined): boolean {
  if (!Array.isArray(items) || !items.length) return false;
  const first = items[0];
  if (first?.w !== "u" || !isCommentNotice(first.t)) return false;
  let noticeAt = NaN;
  for (const m of items) {
    if (m?.w === "p") return false;
    if (isCommentNotice(m?.t)) { noticeAt = Date.parse(String(m?.at || "")); continue; }
    const at = Date.parse(String(m?.at || ""));
    // เวลาไม่ครบ → ตัดสินไม่ได้ ถือว่าเป็นคอมเมนต์ต่อ (ทั้งห้องยังไม่มีใครตอบ)
    if (Number.isFinite(at) && Number.isFinite(noticeAt) && at - noticeAt > FOLLOW_WINDOW_MS) return false;
  }
  return true;
}
