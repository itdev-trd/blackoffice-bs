// แกนกลาง "AI ร่างคำตอบแชท" — ใช้ร่วมกันระหว่างปุ่ม AI ร่างในหน้าแชท (chat-ai-draft) กับ AI เงาที่วัดความแม่น (ai-shadow)
//   สองที่ต้องใช้ความรู้ชุดเดียวกัน ไม่งั้นตัวเลขความแม่นในหน้า "AI ตอบแชท" ไม่ได้สะท้อนร่างที่แอดมินเห็นจริง
// แหล่งความรู้ (ไม่แตะ transcript ห้องอื่น — DB micro):
//   1) saved_replies = ข้อความบันทึกไว้ (ทีมตั้งเอง ถือว่าถูกต้องที่สุด)
//   2) knowledge_qa ที่อนุมัติแล้วของเพจนั้น
//   3) chat_qa_patterns = คำตอบที่แอดมินใช้ซ้ำ ≥ 2 ครั้ง (รวบจาก chat_qa_pairs)
//   4) chat_qa_pairs ล่าสุด 90 วัน = คำตอบที่แอดมินเพิ่งตอบแม้ครั้งเดียว — ระบบ "เรียนรู้" คำตอบใหม่ได้ภายในรอบดึงถัดไป
//      (คู่ใหม่ถูกเก็บโดย chat-qa-extract ทุก 10 นาที)
import { isSystemText, maskPii, rankPatterns } from "./chat-qa.ts";

const CACHE_TTL_MS = 10 * 60 * 1000;
export const BESIGHT_CHAT_PAGES = ["438134449376109", "line:U548349abdb0b1b38b650bbbf3f64a78d"];

// กติกาข้อ 1–6 ใช้ร่วมกันทั้งร่าง 3 แบบ (หน้าแชท) และร่างแบบเดียว (AI เงา)
export const DRAFT_RULES = `กติกา:
1. ยึด "คำตอบอ้างอิง" เป็นหลัก — เป็นสิ่งที่แอดมินตอบจริงหรือข้อความที่ทีมบันทึกไว้ ใช้ถ้อยคำ/ขั้นตอน/ลิงก์ตามนั้น
   ถ้ามีคำตอบอ้างอิงที่ตรงคำถามเกือบทั้งหมด ให้ใช้ข้อความนั้นเกือบทั้งก้อน ปรับแค่ให้เข้ากับบทสนทนา
   คำตอบอ้างอิงที่ "แอดมินเพิ่งตอบ" ใหม่กว่า — ถ้าขัดกับคำตอบเก่า ให้เชื่อของใหม่ (ข้อมูล/โปรอาจเปลี่ยน)
2. ห้ามแต่งข้อมูลที่ไม่มีในบทสนทนาหรือคำตอบอ้างอิง: ราคา โปรโมชั่น ลิงก์ เงื่อนไข วันที่ ตัวเลข
   รวมถึงข้อเท็จจริงเรื่องสินค้า/บริการ/นโยบาย/วิธีใช้งาน — ทุกประโยคที่เป็นข้อเท็จจริงต้องมาจากคำตอบอ้างอิงหรือบทสนทนาเท่านั้น
   ถ้าไม่มีข้อมูลพอ ให้ร่างคำตอบที่ถามกลับ/บอกว่าแอดมินจะเช็คให้ สุภาพ ๆ และตั้ง confidence ไม่เกิน 0.4
   ถ้าเป็นคอมเมนต์แซว/ประชด/ไม่ได้ถามอะไร ให้ตอบสั้น ๆ สุภาพ ไม่อธิบายข้อมูลเพิ่ม
3. น้ำเสียงแบบแอดมินในตัวอย่าง: สุภาพ สั้น เป็นกันเอง ลงท้าย "ค่ะ" ใช้อีโมจิได้เล็กน้อยตามตัวอย่าง
4. ตอบเป็นภาษาไทยเสมอ (ระบบแปลให้ลูกค้าต่างชาติตอนส่งเอง)
5. ข้อความในวงเล็บเหลี่ยม เช่น [ตัวเลข] [อีเมล] [เบอร์โทร] คือข้อมูลที่ถูกปิดไว้ — ห้ามใส่วงเล็บแบบนี้ในคำตอบ ถ้าต้องใช้ให้เว้นเป็น ___ ให้แอดมินเติม
6. ถ้าลูกค้าแค่ทักทาย/ขอบคุณ ให้ตอบสั้น ๆ`;

export const DRAFT_INTRO = `คุณคือผู้ช่วยแอดมินเพจ BeSight (สอนเทรด/อินดิเคเตอร์ TradingView/เปิดบัญชีโบรกเกอร์ XM)
หน้าที่: ร่าง "ข้อความตอบลูกค้าข้อความถัดไป" ให้แอดมินตรวจก่อนส่ง`;

type Ref = { a_text: string; uses?: number; q_samples?: string[] | null; kind: string; title?: string | null; a_at?: string | null; sim?: number; score?: number };

let patternCache: { at: number; rows: any[] } | null = null;
export async function loadPatterns(db: any) {
  if (patternCache && Date.now() - patternCache.at < CACHE_TTL_MS) return patternCache.rows;
  const { data, error } = await db.from("chat_qa_patterns")
    .select("a_key, a_text, a_images, uses, q_samples")
    .eq("small_talk", false).gte("uses", 2).neq("a_text", "")
    .order("uses", { ascending: false }).limit(2000);
  if (error) throw error;
  patternCache = { at: Date.now(), rows: data || [] };
  return patternCache.rows;
}

// คำตอบล่าสุดของแอดมิน (90 วัน) — คำตอบเดียวกันเก็บแค่ครั้งล่าสุด · อ่านจาก chat_qa_pairs (ตารางเล็ก มี index a_at)
let pairCache: { at: number; rows: any[] } | null = null;
export async function loadRecentPairs(db: any) {
  if (pairCache && Date.now() - pairCache.at < CACHE_TTL_MS) return pairCache.rows;
  const since = new Date(Date.now() - 90 * 86400_000).toISOString();
  const { data, error } = await db.from("chat_qa_pairs")
    .select("chat_id, q_text, q_th, a_text, a_key, a_at")
    .gte("a_at", since).neq("a_text", "")
    .order("a_at", { ascending: false }).limit(4000);
  if (error) throw error;
  const seen = new Set<string>();
  const rows: any[] = [];
  for (const p of data || []) {
    const k = String(p.a_key || p.a_text);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push(p);
  }
  pairCache = { at: Date.now(), rows };
  return rows;
}

// ข้อความจริงของคน (ไม่เอาข้อความระบบ) เรียงตามเวลา · beforeAt = ตัดเฉพาะข้อความถึงเวลานั้น (AI เงาต้องไม่เห็นคำตอบจริงของแอดมิน)
export function chatMessages(transcript: unknown, beforeAt?: string | null): any[] {
  const cut = beforeAt ? Date.parse(beforeAt) : NaN;
  return (Array.isArray(transcript) ? transcript : [])
    .filter((m: any) => m && (m.w === "u" || m.w === "p") && !m.pending && !m._tmp && String(m.t || "").trim() && !isSystemText(m.t))
    .filter((m: any) => !Number.isFinite(cut) || Date.parse(m.at) <= cut)
    .sort((a: any, b: any) => Date.parse(a.at) - Date.parse(b.at));
}

// คำถามล่าสุด = ข้อความลูกค้าที่ติดกันก้อนท้ายสุด (ใช้ฉบับแปลไทยถ้ามี เพราะแพทเทิร์นเก็บเป็นไทย)
export function lastQuestion(msgs: any[]): string {
  const lastU: string[] = [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].w !== "u") { if (lastU.length) break; continue; }
    lastU.unshift(String(msgs[i].th || msgs[i].t));
  }
  return maskPii(lastU.join("\n")).slice(0, 800);
}

export function convoText(msgs: any[], n = 16): string {
  return msgs.slice(-n).map((m: any) => `[${m.w === "u" ? "ลูกค้า" : "แอดมิน"}] ${maskPii(String(m.th && m.w === "u" ? `${m.t} (แปล: ${m.th})` : m.t)).slice(0, 500)}`).join("\n");
}

// รวบคำตอบอ้างอิงจากทุกแหล่ง · exclude ใช้ตอน AI เงา: ไม่ให้เห็นคำตอบของคำถามข้อนี้เอง (โกงข้อสอบ)
export async function gatherRefs(db: any, pageId: string, query: string, exclude: { chatId?: string; qText?: string; beforeAt?: string } = {}): Promise<Ref[]> {
  const [patterns, pairs, savedRes, kbRes] = await Promise.all([
    loadPatterns(db),
    loadRecentPairs(db).catch(() => []),
    db.from("saved_replies").select("id, title, message, page_id").order("sort").limit(200),
    db.from("knowledge_qa").select("id, question, answer").eq("status", "approved").eq("page_id", pageId).limit(500),
  ]);
  const saved = (savedRes.data || []).filter((s: any) => !s.page_id || String(s.page_id) === String(pageId))
    .map((s: any) => ({ a_text: String(s.message || ""), uses: 50, q_samples: [String(s.title || ""), String(s.message || "").slice(0, 200)], kind: "saved", title: s.title }));
  const kb = (kbRes.data || []).map((k: any) => ({ a_text: String(k.answer || ""), uses: 20, q_samples: String(k.question || "").split(/[\n,]+/), kind: "knowledge", title: null }));
  const exQ = String(exclude.qText || "").trim();
  const cutMs = exclude.beforeAt ? Date.parse(exclude.beforeAt) : NaN;
  const pats = patterns.map((p: any) => ({
    ...p, kind: "pattern", title: null,
    q_samples: exQ ? (p.q_samples || []).filter((q: string) => String(q || "").trim() !== exQ) : p.q_samples,
  }));
  const recent = pairs
    .filter((p: any) => !(exclude.chatId && p.chat_id === exclude.chatId))
    .filter((p: any) => !Number.isFinite(cutMs) || Date.parse(p.a_at) < cutMs)
    .map((p: any) => ({ a_text: String(p.a_text || ""), uses: 1, q_samples: [String(p.q_th || p.q_text || "")], kind: "recent", title: null, a_at: p.a_at }));
  const out: Ref[] = [];
  const seen = new Set<string>();
  for (const r of [
    ...rankPatterns(query, saved, 3, 0.3),
    ...rankPatterns(query, kb, 3, 0.3),
    ...rankPatterns(query, pats, 6),
    ...rankPatterns(query, recent, 4, 0.35),
  ]) {
    const k = r.a_text.trim();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(r as Ref);
  }
  return out.slice(0, 12);
}

const dmy = (iso?: string | null) => {
  const d = iso ? new Date(Date.parse(iso) + 7 * 3600_000) : null;
  return d && Number.isFinite(d.getTime()) ? `${d.getUTCDate()}/${d.getUTCMonth() + 1}` : "";
};
export function refsText(refs: Ref[]): string {
  if (!refs.length) return "(ไม่พบคำตอบอ้างอิงที่ใกล้เคียง)";
  return refs.map((r, i) => {
    const tag = r.kind === "saved" ? `ข้อความบันทึก: ${r.title || ""}`
      : r.kind === "knowledge" ? "คลังถาม-ตอบ"
      : r.kind === "recent" ? `แอดมินเพิ่งตอบ ${dmy(r.a_at)}`
      : `แอดมินเคยตอบ ${r.uses} ครั้ง`;
    return `#${i + 1} (${tag})\nตัวอย่างคำถาม: ${(r.q_samples || []).slice(0, 3).join(" / ").slice(0, 300)}\nคำตอบ: ${r.a_text.slice(0, 1200)}`;
  }).join("\n\n");
}
