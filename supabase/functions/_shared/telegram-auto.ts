// บอท Telegram ตอบอัตโนมัติแบบ LINE OA (24 ธ.ค. 69)
// ข้อความมาจาก "ข้อความบันทึกไว้" ที่เลือกเพจเป็นบอทนี้และใส่คำเรียก (saved_replies.line_triggers) — แอดมินแก้เองได้ที่หน้าตั้งค่า
//   /start      = ข้อความต้อนรับตอนลูกค้ากด START พร้อมปุ่มเมนูใต้ช่องพิมพ์
//   คำอื่น      = ลูกค้ากดปุ่มหรือพิมพ์ตรงคำ · คำแรกของแต่ละข้อความใช้เป็นชื่อปุ่ม เรียงตามลำดับในหน้าตั้งค่า
// ต่างจาก LINE: LINE ส่งเอง ระบบแค่จดไว้ให้เห็น · Telegram ระบบเราเป็นคนส่งจริง
// ใช้เฉพาะแชทที่ลูกค้าทักบอทโดยตรง ไม่ตอบแทนบัญชีส่วนตัว
import { sendTelegramFile, sendTelegramText, TelegramError, type TelegramTarget } from "./telegram.ts";

export type TelegramAuto = { token: string; pageId: string; pageName: string; roomId: string; chatId: string; name: string; text: string; firstTime: boolean };

export const isStart = (text: string) => /^\/start\b/i.test(text);
// เทียบคำแบบไม่สนตัวพิมพ์ ช่องว่าง อีโมจิ และเครื่องหมาย — ลูกค้าพิมพ์ "Free indicators!" ก็ตรงกับปุ่ม "📊 Free indicators"
const norm = (v: unknown) => isStart(String(v ?? "")) ? "/start" : String(v ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
const triggersOf = (r: any): string[] => (Array.isArray(r?.line_triggers) ? r.line_triggers.map(String) : []);

// ลำดับและเครื่องหมายเดียวกับข้อความอัตโนมัติของ LINE: "---" แยกบับเบิล · [รูป N] วางรูป · ไม่มี [รูป N] = รูปแรก → ข้อความ → รูปที่เหลือ
export function autoBubbles(rule: any, name: string): { img?: string; t?: string }[] {
  const imgs: string[] = Array.isArray(rule.image_urls) && rule.image_urls.length ? rule.image_urls : rule.image_url ? [rule.image_url] : [];
  const texts = String(rule.message || "").replace(/\{(ชื่อผู้ใช้|name)\}/g, () => name || "there").split(/\n\s*---\s*\n/).map((b) => b.trim()).filter(Boolean);
  const token = /^\[(?:รูป|image)\s*(\d+)\]$/i;
  if (!texts.some((b) => token.test(b))) return [...imgs.slice(0, 1).map((img) => ({ img })), ...texts.map((t) => ({ t })), ...imgs.slice(1).map((img) => ({ img }))];
  const used = new Set<number>();
  const seq = texts.flatMap((b) => {
    const m = token.exec(b);
    if (!m) return [{ t: b }];
    used.add(Number(m[1]) - 1);
    return imgs[Number(m[1]) - 1] ? [{ img: imgs[Number(m[1]) - 1] }] : [];
  });
  return [...seq, ...imgs.filter((_, n) => !used.has(n)).map((img) => ({ img }))];
}

export function menuKeyboard(rules: any[]) {
  const labels = rules.filter((r) => !triggersOf(r).some(isStart)).map((r) => triggersOf(r)[0]).filter(Boolean);
  if (!labels.length) return null;
  const rows: { text: string }[][] = [];
  labels.forEach((text, i) => { if (i % 2 === 0) rows.push([]); rows[rows.length - 1].push({ text }); });
  return { keyboard: rows, resize_keyboard: true, is_persistent: true };
}

// คืนจำนวนข้อความที่ส่งถึงลูกค้า · 0 = ไม่มีข้อความที่ตรงคำ หรือส่งไม่สำเร็จ
export async function sendTelegramAuto(admin: any, a: TelegramAuto, storageBase: string): Promise<number> {
  const { data, error } = await admin.from("saved_replies").select("id, message, image_url, image_urls, line_triggers").eq("page_id", a.pageId).order("sort").order("created_at");
  if (error) throw error;
  const rules = (data || []).filter((r: any) => triggersOf(r).length);
  const key = norm(a.text);
  const rule = key && rules.find((r: any) => triggersOf(r).some((t) => norm(t) === key));
  if (!rule) return 0;
  const target: TelegramTarget = { token: a.token, connectionId: null, chatId: a.chatId, noPreview: true, ...(triggersOf(rule).some(isStart) ? { menu: menuKeyboard(rules) } : {}) };
  const items: any[] = [];
  try {
    for (const b of autoBubbles(rule, a.name)) {
      const mid = b.img ? await sendTelegramFile(target, { type: "image", url: b.img }, storageBase) : await sendTelegramText(target, String(b.t));
      items.push({
        w: "p", t: b.img ? "[รูปภาพ]" : b.t, ...(b.img ? { img: b.img } : {}), at: new Date().toISOString(), mid,
        via: "telegram", by: "ตอบอัตโนมัติ (Telegram)", auto_reply: "telegram", saved_reply_id: rule.id,
      });
    }
  } catch (e) {
    console.warn("[telegram auto] ส่งไม่ครบ", e instanceof TelegramError ? `${e.code} ${e.message}` : (e as any)?.name);
  }
  if (!items.length) return 0;
  const saved = await admin.rpc("app_telegram_ingest", {
    p_id: a.roomId, p_page_id: a.pageId, p_page_name: a.pageName, p_psid: a.chatId, p_customer_name: a.name, p_items: items,
    p_preview: "", p_at: items[items.length - 1].at, p_from_customer: false, p_auto: true, p_quiet: false,
  });
  if (saved.error) console.error("[telegram auto] บันทึกลงแชทไม่สำเร็จ", saved.error.message);
  return items.length;
}

// กด START เฉย ๆ แล้วบอทต้อนรับไปแล้ว = ยังไม่มีอะไรให้แอดมินตอบ → ไม่เด้งแจ้งเตือน ไม่ค้าง "รอตอบ" (ส่งไม่สำเร็จ = แจ้งตามปกติ)
// คำอื่น แจ้งแอดมินทันทีเหมือน LINE ไม่รอบอทส่งเสร็จ
export async function autoReplyAndNotify(admin: any, a: TelegramAuto, storageBase: string, notify: () => void): Promise<void> {
  const start = isStart(a.text);
  if (!start) notify();
  const sent = await sendTelegramAuto(admin, a, storageBase).catch((e) => { console.error("[telegram auto]", e?.message || e); return 0; });
  if (!start) return;
  if (!sent) return notify();
  // เฉพาะห้องใหม่ที่ยังไม่ได้พิมพ์อะไร — ลูกค้าเก่าที่มีคำถามค้างอยู่ต้องไม่ถูกล้าง
  if (a.firstTime) await admin.from("chat_customers").update({ awaiting_reply: false, unread: false }).eq("id", a.roomId).eq("user_message_count", 1);
}
