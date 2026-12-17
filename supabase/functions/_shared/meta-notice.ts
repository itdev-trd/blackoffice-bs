// ข้อความระบบที่ Meta ใส่ลงห้องแชทในนามเพจ ตอนเราตั้งระยะข้อมูลลูกค้า/ติดป้ายผ่าน API
// เช่น `ตั้งระยะข้อมูลลูกค้าเป็น "มีคุณสมบัติ" แล้ว` · `เพิ่มป้ายอัตโนมัติแล้ว: …`
// ไม่ใช่คำตอบของแอดมิน — ห้ามนับเป็น "ตอบแล้ว" และห้ามเอามาบังข้อความลูกค้าบนรายการแชท
// (owner 17 ธ.ค. 69: ลูกค้าทัก 09:57:33 → Meta ใส่ข้อความนี้ 09:57:37 → ห้องดูเหมือนตอบแล้ว ไม่มีใครเปิด ค้างแดงข้ามวัน)

const NOTICE_PATTERNS = [
  /^\s*ตั้งระยะข้อมูลลูกค้าเป็น\s*["“]/,
  /^\s*เพิ่มป้ายอัตโนมัติแล้ว\s*:/,
];

export function isMetaSystemNotice(text: unknown): boolean {
  const s = String(text || "");
  return NOTICE_PATTERNS.some((re) => re.test(s));
}

type Msg = { w?: string; t?: string };

/** ข้อความล่าสุดที่ไม่ใช่ข้อความระบบของ Meta (items เรียงเก่า → ใหม่) */
export function lastRealMessage<T extends Msg>(items: T[] | null | undefined): T | null {
  if (!Array.isArray(items)) return null;
  for (let i = items.length - 1; i >= 0; i--) {
    const m = items[i];
    if (m?.w === "p" && isMetaSystemNotice(m.t)) continue;
    return m ?? null;
  }
  return null;
}
