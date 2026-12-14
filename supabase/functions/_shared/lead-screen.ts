// คัดกรองลูกค้าจากแชทว่าสนใจแค่ไหน (14 ธ.ค. 69) — แยกจากป้าย/ระยะ/ป้าย Meta โดยสิ้นเชิง
// เก็บใน chat_customers.lead_interest (+ reason/at/msg_at) เขียนโดย edge function chat-lead-screen เท่านั้น
// ไฟล์นี้เป็นตรรกะล้วน (ไม่แตะฐานข้อมูล/AI) เพื่อให้เทสต์ได้

export const LEAD_LEVELS = ["hot", "warm", "unclear", "cold"] as const;
export type LeadLevel = typeof LEAD_LEVELS[number];

// AI อาจตอบเป็นคำไทย/อังกฤษอื่น — แปลงให้เหลือ 4 ค่าเสมอ · อ่านไม่ออก = unclear (ไม่เดาว่าสนใจ)
export function normalizeLevel(v: unknown): LeadLevel {
  const s = String(v ?? "").trim().toLowerCase();
  if ((LEAD_LEVELS as readonly string[]).includes(s)) return s as LeadLevel;
  if (/hot|สนใจมาก|ร้อน/.test(s)) return "hot";
  if (/cold|not.?interested|ไม่สนใจ|spam|สแปม/.test(s)) return "cold";
  if (/warm|interested|สนใจ/.test(s)) return "warm";
  return "unclear";
}

// เวลาข้อความล่าสุดของ "ลูกค้า" — ใช้ตัดสินว่าต้องประเมินใหม่ไหม (แอดมินตอบอย่างเดียวไม่ต้องเสียค่า AI)
export function lastCustomerAt(transcript: unknown): string | null {
  if (!Array.isArray(transcript)) return null;
  for (let i = transcript.length - 1; i >= 0; i--) {
    const m = transcript[i] as any;
    if (m?.w === "u" && m?.at) return String(m.at);
  }
  return null;
}

// ต้องให้ AI อ่านใหม่ไหม: มีข้อความลูกค้าใหม่กว่าที่ประเมินไว้
export function needsScreening(customerAt: string | null, screenedMsgAt: string | null | undefined): boolean {
  if (!customerAt) return false;
  if (!screenedMsgAt) return true;
  return Date.parse(customerAt) > Date.parse(screenedMsgAt);
}

// บทสนทนาย่อสำหรับส่ง AI: 30 ข้อความล่าสุด ข้อความละไม่เกิน 300 ตัวอักษร (คุมค่า AI และเวลา)
// ข้อความแอดมินที่ส่งจากแอปมีต้นฉบับไทย (th) — ใช้อันนั้นจะได้อ่านง่าย · ข้อความลูกค้าใช้ตัวจริง
export function conversationForScreening(transcript: unknown, max = 30): { who: string; text: string }[] {
  if (!Array.isArray(transcript)) return [];
  return transcript.slice(-max).map((m: any) => {
    const raw = m?.w === "p" && typeof m?.th === "string" && m.th ? m.th : m?.t;
    let text = String(raw ?? "").trim();
    if (!text && m?.img) text = m?.sticker ? "[สติกเกอร์]" : "[รูปภาพ]";
    if (m?.auto_reply) text = `(ตอบอัตโนมัติ) ${text}`;
    return { who: m?.w === "u" ? "ลูกค้า" : "แอดมิน", text: text.slice(0, 300) };
  }).filter((m) => m.text);
}

export const LEAD_SCREEN_SYS = `คุณคือหัวหน้าทีมขายของเพจ BeSight (อินดิเคเตอร์/สัญญาณเทรดทองคำ XAUUSD, ชวนเปิดบัญชีเทรด XM/Exness ผ่าน IB ของ BeSight)
อ่านบทสนทนาแต่ละห้อง แล้วประเมินว่า "ลูกค้าคนนี้สนใจซื้อ/สมัคร/เปิดบัญชีแค่ไหน" จากสิ่งที่ลูกค้าพูดเท่านั้น
ระดับ (ตอบเป็นคำภาษาอังกฤษตัวเล็กตามนี้เท่านั้น):
- hot = สนใจมาก พร้อมทำต่อ: ถามวิธีสมัคร/ราคา/ขั้นตอนเปิดบัญชี, ส่งข้อมูลบัญชี/ไอดีเทรด/อีเมล, บอกว่าเปิดบัญชีแล้วหรือจะเปิด, ขอรับอินดิเคเตอร์
- warm = สนใจ แต่ยังไม่ลงมือ: ถามรายละเอียดทั่วไป ถามว่าคืออะไร ใช้ยังไง ยังลังเล/ขอคิดก่อน
- unclear = ยังบอกไม่ได้: ทักแค่ข้อความจากโฆษณาหรือสวัสดีแล้วเงียบ, ข้อมูลน้อยเกินไป
- cold = ไม่สนใจ: ปฏิเสธ ไม่เอา ทักผิด สแปม ขายของ หาเรื่อง ขอยกเลิก หรือสนใจเรื่องที่เราไม่ได้ทำ
กติกา: อย่าเดาเกินข้อความ · ข้อความแอดมิน/ตอบอัตโนมัติใช้เป็นบริบทเท่านั้น ไม่ใช่ความสนใจของลูกค้า · ลูกค้าพูดภาษาอะไรก็ได้
reason = เหตุผลภาษาไทยสั้น ๆ ไม่เกิน 80 ตัวอักษร อ้างสิ่งที่ลูกค้าพูด
อินพุตเป็นรายการห้อง แต่ละห้องมี k (คีย์) กับ messages — ต้องส่ง k กลับให้ตรงเดิม
ตอบ JSON เท่านั้น: {"items":[{"k":"<คีย์เดิม>","level":"hot|warm|unclear|cold","reason":"..."}]}`;

// อ่านผลจาก AI → map ตามคีย์ · คีย์ที่ไม่รู้จักทิ้ง · ไม่มีผลของห้องไหน = ไม่บันทึกห้องนั้น (รอบหน้าค่อยลองใหม่)
export function parseScreenResult(out: any, keys: string[]): Map<string, { level: LeadLevel; reason: string }> {
  const known = new Set(keys);
  const res = new Map<string, { level: LeadLevel; reason: string }>();
  for (const it of Array.isArray(out?.items) ? out.items : []) {
    const k = String(it?.k ?? "");
    if (!known.has(k)) continue;
    res.set(k, { level: normalizeLevel(it?.level), reason: String(it?.reason ?? "").trim().slice(0, 160) });
  }
  return res;
}
