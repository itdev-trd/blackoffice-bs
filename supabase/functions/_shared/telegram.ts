// Telegram ในหน้าตอบแชท (24 ธ.ค. 69) — ตัวช่วยที่ telegram-webhook / set-telegram-config / messenger-reply ใช้ร่วมกัน
//
// ใช้บอทตัวเดียว รับแชทได้ 2 ทาง (แอดมินเป็นคนตอบทั้งคู่ บอทไม่ได้ตอบเอง):
//   1) ลูกค้าทักบอทโดยตรง — เหมือน LINE OA ตอบได้ตลอดจนกว่าลูกค้าจะบล็อก
//   2) ลูกค้าทักบัญชี Telegram ของคนจริง แล้วเจ้าของเชื่อมบอทไว้กับบัญชีนั้น (แอป Telegram > Settings > Chat Automation)
//      บอทตอบ "ในนามบัญชีนั้น" ได้เฉพาะแชทที่ลูกค้าทักมาภายใน 24 ชั่วโมง · ประวัติก่อนเชื่อมดึงไม่ได้
// เอกสาร: https://core.telegram.org/bots/api#businessconnection
//
// ห้าม import จาก esm.sh ในไฟล์นี้ — tests/telegram.test.mjs เรียกตรง ๆ ด้วย node (ส่ง admin เข้ามาแทน)

const API = "https://api.telegram.org";
export const TELEGRAM_TEXT_MAX = 4096;
export const TELEGRAM_BUCKET = "telegram-media";
export const TELEGRAM_UPDATES = ["message", "edited_message", "business_connection", "business_message", "edited_business_message"];
const DOWNLOAD_MAX = 20 * 1024 * 1024;   // Telegram ให้บอทโหลดไฟล์ได้ไม่เกิน 20 MB
const PHOTO_MAX = 10 * 1024 * 1024;      // ส่งเป็น "รูป" ได้ไม่เกิน 10 MB ใหญ่กว่านี้ส่งเป็นไฟล์แทน

export const telegramPageId = (ownerId: unknown) => `telegram:${ownerId}`;
export const START_LABEL = "[ลูกค้ากดเริ่มแชท]";   // แทน /start ในหน้าแชท — ไม่ใช่ภาษาของลูกค้า ห้ามเอาไปเดาภาษา
export const telegramRoomId = (ownerId: unknown, chatId: unknown) => `tg_${ownerId}_${chatId}`;
export const botIdOf = (token: string) => token.split(":")[0];   // โทเค็นบอท = "<เลขบอท>:<รหัส>"
export const isTelegramPage = (pageId: unknown) => String(pageId ?? "").startsWith("telegram:");

// ---------------------------------------------------------------- ตั้งค่า
export type TelegramConfig = { token: string; webhookSecret: string };

export async function getTelegramConfig(admin: any): Promise<TelegramConfig> {
  const { data, error } = await admin.from("app_secrets").select("key,value").in("key", ["telegram_bot_token", "telegram_webhook_secret"]);
  if (error) throw error;
  const values = new Map((data || []).map((r: any) => [String(r.key), String(r.value || "")]));
  return { token: String(values.get("telegram_bot_token") || ""), webhookSecret: String(values.get("telegram_webhook_secret") || "") };
}

// เทียบรหัสลับแบบใช้เวลาเท่ากันทุกครั้ง (กันเดารหัสจากเวลาที่ตอบ)
export function safeEqual(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------- เรียก Telegram
// code 0 = ไม่ได้คำตอบกลับ (เน็ตหลุด/หมดเวลา) จึงไม่รู้ว่าคำสั่งสำเร็จไปแล้วหรือยัง
export class TelegramError extends Error {
  code: number;
  retryAfter: number;
  constructor(code: number, description: string, retryAfter = 0) {
    super(description);
    this.name = "TelegramError";
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export async function telegramCall(token: string, method: string, payload: Record<string, unknown> | FormData = {}, timeoutMs = 15_000): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${API}/bot${token}/${method}`, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      ...(payload instanceof FormData ? { body: payload } : { headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }),
    });
  } catch (_) {
    // ห้ามส่งต่อข้อความ error ของ fetch — มี URL ที่มีโทเค็นบอทติดมาด้วย
    throw new TelegramError(0, "no response");
  }
  const data = await res.json().catch(() => null);
  if (!data) throw new TelegramError(res.ok ? 0 : res.status, `HTTP ${res.status}`);
  if (!data.ok) throw new TelegramError(Number(data.error_code) || res.status, String(data.description || `HTTP ${res.status}`), Number(data.parameters?.retry_after) || 0);
  return data.result;
}

const RECONNECT = "เปิดแอป Telegram > Settings > Chat Automation แล้วเชื่อมบอทใหม่";
export function telegramErrorTh(error: unknown): string {
  if (!(error instanceof TelegramError)) return error instanceof Error ? error.message : String(error);
  const d = error.message;
  if (error.code === 0) return "Telegram ไม่ตอบกลับ ยังไม่รู้ว่าส่งถึงลูกค้าหรือยัง — ถ้ากดส่งซ้ำ ลูกค้าอาจได้รับสองครั้ง";
  if (error.code === 401 || error.code === 404) return "โทเค็นบอท Telegram ใช้ไม่ได้แล้ว — ให้ owner ใส่ใหม่ที่ ตั้งค่า › Telegram";
  if (error.code === 429) return `ส่งถี่เกินไป Telegram ให้รอ ${error.retryAfter || 30} วินาทีแล้วส่งใหม่`;
  if (error.code >= 500) return "ระบบของ Telegram ขัดข้องชั่วคราว ลองส่งใหม่อีกครั้ง";
  if (/PEER_USAGE_MISSING/i.test(d)) return "ลูกค้าไม่ได้ทักมาเกิน 24 ชั่วโมง Telegram จึงไม่ให้ตอบผ่านเว็บ — ตอบจากแอป Telegram ได้ตามปกติ";
  if (/PEER_INVALID/i.test(d)) return "แชทนี้ไม่ได้อยู่ในรายชื่อที่ให้บอทดูแล — เพิ่มได้ที่แอป Telegram > Settings > Chat Automation";
  if (/CONNECTION_(INVALID|NOT_ALLOWED)|business connection/i.test(d)) return `บัญชี Telegram หลุดการเชื่อมต่อกับบอท — ${RECONNECT}`;
  if (/YOU_BLOCKED_USER/i.test(d)) return "บัญชี Telegram ของเราบล็อกลูกค้าคนนี้ไว้ — ปลดบล็อกในแอป Telegram ก่อน";
  if (/USER_IS_BLOCKED|blocked by the user/i.test(d)) return "ลูกค้าบล็อกบัญชีนี้ไว้ ส่งข้อความไม่ได้";
  if (/chat not found|initiate conversation/i.test(d)) return "ลูกค้ายังไม่ได้เริ่มแชทกับบอทนี้ หรือลบแชทไปแล้ว — ต้องให้ลูกค้าทักเข้ามาก่อน";
  if (/replied not found|REPLY_MESSAGE_ID_INVALID/i.test(d)) return "ข้อความที่อ้างถึงถูกลบไปแล้ว — ยกเลิกการอ้างข้อความแล้วส่งใหม่";
  if (/deactivated/i.test(d)) return "บัญชี Telegram ของลูกค้าถูกลบไปแล้ว ส่งข้อความไม่ได้";
  if (/PREMIUM_REQUIRED|PAYMENT_REQUIRED/i.test(d)) return "ลูกค้าตั้งค่าไม่รับข้อความจากคนทั่วไป ส่งไม่ได้";
  if (/TOO_LONG|too long/i.test(d)) return `ข้อความยาวเกินที่ Telegram รับได้ (${TELEGRAM_TEXT_MAX.toLocaleString("en-US")} ตัวอักษร) แบ่งส่งเป็นหลายข้อความ`;
  if (/ACCESS_FORBIDDEN|\brights?\b/i.test(d)) return "บอทยังไม่ได้รับสิทธิ์ตอบข้อความ — เปิดสิทธิ์ตอบข้อความให้บอทที่แอป Telegram > Settings > Chat Automation";
  return `Telegram: ${d}`;
}

// ---------------------------------------------------------------- อ่านข้อความที่เข้ามา
// ตัดตัวอักษรที่ Postgres เก็บเป็น jsonb ไม่ได้ (NUL และครึ่งอีโมจิ) — เจอตัวเดียวทั้งข้อความจะบันทึกไม่ลง
export const cleanText = (value: unknown) => String(value ?? "")
  .replace(/\u0000/g, "")
  .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");

export function telegramName(user: any): string {
  const name = cleanText([user?.first_name, user?.last_name].filter(Boolean).join(" ")).trim();
  const username = user?.username ? `@${cleanText(user.username)}` : "";
  if (name && username) return `${name} (${username})`;
  return name || username || "ลูกค้า Telegram";
}

// ข้อความจัดรูปแบบ (rich message) → ตัวหนังสือล้วน
const inlineText = (t: any): string => typeof t === "string" ? t
  : Array.isArray(t) ? t.map(inlineText).join("")
  : t && typeof t === "object" ? inlineText(t.text ?? t.alternative_text ?? t.expression ?? t.button?.text ?? "") : "";
const RICH_MEDIA: Record<string, string> = { photo: "[รูปภาพ]", video: "[วิดีโอ]", animation: "[วิดีโอ]", audio: "[เสียง]", voice_note: "[เสียง]", document: "[ไฟล์]" };
const blockText = (b: any): string => [
  RICH_MEDIA[String(b?.type || "")] || "",
  inlineText(b?.summary),
  inlineText(b?.text ?? b?.expression),
  ...(b?.blocks || []).map(blockText),
  ...(b?.items || []).map((i: any) => `${i?.label || "•"} ${(i?.blocks || []).map(blockText).join("\n")}`),
  ...(b?.cells || []).map((row: any) => (row || []).map((c: any) => inlineText(c?.text)).join(" | ")),
  ...(b?.buttons || []).map((x: any) => inlineText(x?.text)),
  inlineText(b?.caption),
  inlineText(b?.credit),
].filter((x) => String(x || "").trim()).join("\n");

// uid = รหัสไฟล์ถาวรของ Telegram ใช้ตั้งชื่อไฟล์ที่เก็บ และดูว่าข้อความที่แก้ไขเปลี่ยนรูปหรือเปล่า
export type TelegramMedia = { fileId: string; uid: string; size: number; name?: string };
export type TelegramContent = { text: string; caption: string; media: TelegramMedia | null; sticker: boolean };

const fileOf = (f: any): TelegramMedia | null => f?.file_id && f?.file_unique_id
  ? { fileId: String(f.file_id), uid: String(f.file_unique_id), size: Number(f.file_size) || 0, ...(f.file_name ? { name: cleanText(f.file_name).slice(0, 150) } : {}) } : null;

// เหตุการณ์ในห้อง ไม่ใช่ข้อความที่ลูกค้าส่ง (ปักหมุด เปลี่ยนพื้นหลัง ตั้งเวลาลบ ฯลฯ) — ไม่ต้องแจ้งแอดมิน
const SERVICE_FIELDS = ["pinned_message", "message_auto_delete_timer_changed", "chat_background_set", "connected_website",
  "write_access_allowed", "checklist_tasks_done", "checklist_tasks_added", "proximity_alert_triggered", "boost_added",
  "paid_messages_waived", "paid_message_price_changed", "users_shared", "chat_shared", "managed_bot_created",
  "poll_option_added", "poll_option_deleted", "new_chat_title", "new_chat_photo", "delete_chat_photo"];

export function telegramContent(m: any): TelegramContent | null {
  const make = (text: string, media: TelegramMedia | null = null, sticker = false): TelegramContent =>
    ({ text: cleanText(text), caption: cleanText(m?.caption), media, sticker });
  if (m?.text) return make(String(m.text));
  if (m?.rich_message) return make(blockText({ blocks: m.rich_message.blocks }) || "[ข้อความ]");
  if (Array.isArray(m?.photo) && m.photo.length) return make("[รูปภาพ]", fileOf(m.photo[m.photo.length - 1]));   // ตัวท้าย = ใหญ่สุด
  if (m?.sticker) {
    // สติกเกอร์ขยับได้ (.tgs/.webm) แสดงในเว็บตรง ๆ ไม่ได้ ใช้ภาพนิ่งแทน
    const moving = m.sticker.is_animated || m.sticker.is_video;
    return make("[สติกเกอร์]", fileOf(moving ? m.sticker.thumbnail : m.sticker), true);
  }
  // animation (GIF) ต้องเช็คก่อน document และ venue ก่อน location — Telegram ใส่มาทั้งคู่
  if (m?.video || m?.video_note || m?.animation) return make("[วิดีโอ]", fileOf(m.video || m.video_note || m.animation));
  if (m?.voice || m?.audio) return make("[เสียง]", fileOf(m.voice || m.audio));
  if (m?.document) {
    const mime = String(m.document.mime_type || "");
    if (/^image\/(jpeg|png|webp|gif)$/.test(mime)) return make("[รูปภาพ]", fileOf(m.document));
    if (/^video\/(mp4|quicktime|webm)$/.test(mime)) return make("[วิดีโอ]", fileOf(m.document));
    return make(`[ไฟล์: ${m.document.file_name || "ไม่มีชื่อ"}]`, fileOf(m.document));
  }
  if (m?.venue) return make(`[ตำแหน่ง: ${[m.venue.title, m.venue.address].filter(Boolean).join(" · ")}]`);
  if (m?.location) return make(`[ตำแหน่ง: ${m.location.latitude}, ${m.location.longitude}]`);
  if (m?.contact) return make(`[รายชื่อติดต่อ: ${[m.contact.first_name, m.contact.last_name, m.contact.phone_number].filter(Boolean).join(" ")}]`);
  if (m?.poll) return make(`[โพล: ${m.poll.question || ""}]`);
  if (m?.checklist) return make(`[รายการสิ่งที่ต้องทำ: ${m.checklist.title || ""}]`);
  if (m?.dice) return make(`[${m.dice.emoji || "🎲"} ${m.dice.value ?? ""}]`);
  if (SERVICE_FIELDS.some((k) => m?.[k] !== undefined)) return null;
  return make("[ข้อความแบบที่เว็บยังเปิดไม่ได้]");
}

// ข้อความย่อในรายการแชทและในแจ้งเตือน
export const telegramPreview = (c: TelegramContent) => c.caption ? `${c.text} ${c.caption}` : c.text;

// บัญชีระบบของ Telegram — 777000 ส่งรหัสเข้าสู่ระบบ, 489000 (Verification Codes) ส่งรหัสของบริการอื่น
// ห้ามเก็บเข้าเว็บเด็ดขาด ใครเห็นรหัสก็เข้าบัญชีได้
const SYSTEM_CHATS = new Set(["777000", "489000", "42777"]);

export type TelegramRoute = { w: "u" | "p"; auto: boolean; chatId: string };

// ข้อความนี้ของใคร · null = ไม่เก็บ · ownerId = เลขบัญชีเจ้าของ หรือเลขบอทถ้าลูกค้าทักบอทโดยตรง
export function telegramRoute(m: any, ownerId: string, edited = false): TelegramRoute | null {
  const chatId = String(m?.chat?.id ?? "");
  const fromId = String(m?.from?.id ?? "");
  if (m?.chat?.type !== "private" || !chatId || chatId === ownerId || SYSTEM_CHATS.has(chatId)) return null;   // chatId = ownerId คือ Saved Messages
  if (!(Number(m.message_id) > 0)) return null;
  if (fromId === ownerId) {
    // ส่งจากเว็บเรา messenger-reply บันทึกไปแล้วพร้อมชื่อแอดมิน (ยกเว้นตอนถูกแก้ไข ต้องตามไปแก้ข้อความที่เก็บไว้)
    if (m.sender_business_bot && !edited) return null;
    return { w: "p", auto: m.is_from_offline === true, chatId };
  }
  if (fromId === chatId && m.from.is_bot !== true) return { w: "u", auto: false, chatId };
  return null;
}

// ข้อความ Telegram → รายการใน transcript · สื่อที่มีคำบรรยายแยกเป็น 2 รายการ (หน้าแชทวาดรูปหรือข้อความได้ทีละอย่าง)
export const captionMid = (mid: string) => `${mid}:c`;
export function telegramItems(m: any, route: TelegramRoute, c: TelegramContent, saved: { url: string; mime: string } | null) {
  const mid = String(m.message_id);
  const base = {
    w: route.w, at: new Date(Number(m.date) * 1000).toISOString(), via: "telegram",
    ...(route.auto ? { auto_reply: "telegram", by: "ตอบอัตโนมัติ (Telegram)" } : {}),
  };
  const quoted = m.reply_to_message;
  const quote = quoted ? telegramContent(quoted) : null;
  const main = {
    ...base, t: c.text, mid,
    ...(c.sticker ? { sticker: true } : {}),
    ...(c.media ? { tg_file: c.media.uid } : {}),
    ...(!saved ? {}
      : /^(image|video)\//.test(saved.mime) ? { img: saved.url, img_source: "telegram", ...(saved.mime.startsWith("video/") ? { media_kind: "video", media_mime: saved.mime } : {}) }
      : { file_url: saved.url, file_mime: saved.mime }),
    // โหลดไฟล์มาเก็บไม่ได้ — หน้าแชทบอกแอดมินให้ขอลูกค้าส่งใหม่ (บอทไม่มีแอปให้เปิดดูเอง)
    ...(c.media && !saved ? { file_missing: c.media.size > DOWNLOAD_MAX ? "too_big" : "failed" } : {}),
    ...(quote ? { reply_to_mid: String(quoted.message_id), reply_to_text: cleanText(m.quote?.text) || telegramPreview(quote) } : {}),
  };
  return c.caption ? [main, { ...base, t: c.caption, mid: captionMid(mid) }] : [main];
}

// ข้อความถูกแก้ไขใน Telegram → รายการที่ต้องเขียนทับ
// null = ไม่มีอะไรที่เห็นเปลี่ยน (Telegram แจ้ง "แก้ไข" มาทั้งที่ข้อความเดิมก็มี เช่นตอนพรีวิวลิงก์โหลดเสร็จ)
export function mergeTelegramEdit(olds: any[], news: any[], editedAt: string) {
  let changed = olds.length !== news.length;
  const items = news.map((n) => {
    const old = olds.find((o) => o.mid === n.mid);
    const newText = !old || String(old.t ?? "").trim() !== n.t.trim();
    const newFile = !!old?.tg_file && !!n.tg_file && old.tg_file !== n.tg_file;
    if (newText || newFile || (n.img && !old.img) || (n.file_url && !old.file_url)) changed = true;
    const keep = { ...old };
    if (newText) delete keep.th;   // คำแปลเดิมไม่ตรงกับข้อความใหม่แล้ว
    if (newFile) for (const k of ["img", "media_kind", "media_mime", "file_url", "file_mime"]) delete keep[k];
    const next: any = { ...n };
    if (keep.img || keep.file_url) delete next.file_missing;   // ไฟล์เดิมยังอยู่ ไม่ได้โหลดใหม่
    if (n.img || n.file_url) delete keep.file_missing;
    return { ...keep, ...next, at: old?.at ?? n.at, ...(old?.by ? { by: old.by } : {}), ...(newText || newFile || olds.length > news.length ? { edited_at: editedAt } : {}) };
  });
  return changed ? items : null;
}

// ---------------------------------------------------------------- รูป/วิดีโอ
const ascii = (b: Uint8Array, from: number, len: number) => String.fromCharCode(...b.subarray(from, from + len));

// ดูชนิดจากตัวไฟล์จริง ไม่เชื่อชนิดที่ผู้ส่งบอกมา · null = ไม่ใช่รูป/วิดีโอที่เบราว์เซอร์เปิดได้
export function sniffMedia(b: Uint8Array): { mime: string; ext: string } | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return { mime: "image/png", ext: "png" };
  if (ascii(b, 0, 4) === "GIF8") return { mime: "image/gif", ext: "gif" };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return { mime: "image/webp", ext: "webp" };
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { mime: "video/webm", ext: "webm" };
  if (ascii(b, 4, 4) === "ftyp") {
    const brand = ascii(b, 8, 4);
    if (/^(hei|hev|mif|msf|avi|M4A|M4B)/.test(brand)) return null;   // HEIC/AVIF และไฟล์เสียง ไม่ใช่วิดีโอ
    return brand.startsWith("qt") ? { mime: "video/quicktime", ext: "mov" } : { mime: "video/mp4", ext: "mp4" };
  }
  return null;
}

// ไฟล์อื่นที่ลูกค้าส่ง: เปิดในเบราว์เซอร์ได้เฉพาะ PDF กับเสียง ที่เหลือ (รวมไฟล์เว็บ/สคริปต์) บังคับดาวน์โหลดอย่างเดียว
export function sniffFile(b: Uint8Array, name = ""): { mime: string; ext: string } {
  const media = sniffMedia(b);
  if (media) return media;
  if (ascii(b, 0, 5) === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  if (ascii(b, 0, 4) === "OggS") return { mime: "audio/ogg", ext: "ogg" };
  if (ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && [0xfb, 0xf3, 0xf2].includes(b[1]))) return { mime: "audio/mpeg", ext: "mp3" };
  if (ascii(b, 4, 4) === "ftyp" && /^M4[AB]/.test(ascii(b, 8, 3))) return { mime: "audio/mp4", ext: "m4a" };
  return { mime: "application/octet-stream", ext: /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() || "bin" };
}

async function hmacHex(secret: string, text: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)))].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// ลิงก์ไฟล์ของ Telegram มีโทเค็นบอทอยู่ในตัวและหมดอายุ — ต้องโหลดมาเก็บเอง
// ชื่อไฟล์เดาไม่ได้ (HMAC) และ bucket ไม่เปิดให้ไล่ดูรายชื่อไฟล์ จึงเปิดได้เฉพาะคนที่ได้ลิงก์จากห้องแชท
// roomId อยู่ในชื่อไฟล์ด้วย: ลบห้องหนึ่งแล้วลบไฟล์ของห้องนั้นได้ โดยไม่กระทบไฟล์เดียวกันในห้องอื่น
export async function saveTelegramMedia(admin: any, cfg: TelegramConfig, media: TelegramMedia, roomId: string): Promise<{ url: string; mime: string } | null> {
  if (media.size > DOWNLOAD_MAX) return null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const file = await telegramCall(cfg.token, "getFile", { file_id: media.fileId });
      const res = await fetch(`${API}/file/bot${cfg.token}/${file.file_path}`, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new TelegramError(res.status, "download");
      if (Number(res.headers.get("content-length") || 0) > DOWNLOAD_MAX) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!bytes.byteLength || bytes.byteLength > DOWNLOAD_MAX) return null;
      const kind = sniffFile(bytes, media.name);
      const path = `${await hmacHex(cfg.webhookSecret, `${roomId}:${media.uid}`)}.${kind.ext}`;
      const bucket = admin.storage.from(TELEGRAM_BUCKET);
      const up = await bucket.upload(path, bytes, { contentType: kind.mime, upsert: true, cacheControl: "31536000" });
      if (up.error) throw new Error("upload");
      const url = bucket.getPublicUrl(path).data.publicUrl;
      return { url: kind.mime === "application/octet-stream" ? `${url}?download=${encodeURIComponent(media.name || `file.${kind.ext}`)}` : url, mime: kind.mime };
    } catch (e) {
      // โหลดไฟล์พลาดต้องไม่ทำให้ข้อความหาย — เหลือเป็นป้าย [รูปภาพ] · ไม่พิมพ์ข้อความ error เต็มเพราะอาจมีโทเค็น
      console.warn("[telegram media] error", e instanceof TelegramError ? `${e.code} ${e.message}` : (e as any)?.name);
      if (e instanceof TelegramError && e.code >= 400 && e.code < 500) return null;   // ถูกปฏิเสธ ลองซ้ำก็เหมือนเดิม
    }
  }
  return null;
}

// ---------------------------------------------------------------- ส่งข้อความ
// connectionId ว่าง = ลูกค้าทักบอทโดยตรง ส่งในนามบอทเอง
export type TelegramTarget = { token: string; connectionId: string | null; chatId: string; replyTo?: unknown; menu?: unknown; noPreview?: boolean };   // menu = ปุ่มใต้ช่องพิมพ์ (เฉพาะแชทกับบอท) · noPreview = ไม่โชว์กล่องตัวอย่างลิงก์

// ห้องแชทนี้ต้องส่งผ่านบัญชีไหน · ส่งไม่ได้ = โยนข้อความไทยที่บอกวิธีแก้
export async function telegramTarget(admin: any, row: { page_id: unknown; psid: unknown }, replyTo?: unknown): Promise<TelegramTarget> {
  const ownerId = String(row.page_id ?? "").replace(/^telegram:/, "");
  const [cfg, { data: account, error }] = await Promise.all([
    getTelegramConfig(admin),
    admin.from("telegram_accounts").select("is_bot, connection_id, is_enabled, rights, approved_at").eq("owner_id", ownerId).maybeSingle(),
  ]);
  if (error) throw new Error("อ่านการตั้งค่า Telegram ไม่ได้ ลองส่งใหม่อีกครั้ง");
  if (!cfg.token) throw new Error("ยังไม่ได้เชื่อม Telegram — ให้ owner ใส่โทเค็นบอทที่ ตั้งค่า › Telegram");
  if (!account?.approved_at) throw new Error("บัญชี Telegram นี้ยังไม่ได้รับอนุญาต — ให้ owner กดอนุญาตที่ ตั้งค่า › Telegram");
  const base = { token: cfg.token, chatId: String(row.psid), replyTo };
  if (account.is_bot) {
    if (botIdOf(cfg.token) !== ownerId) throw new Error("ลูกค้าคนนี้ทักบอทตัวเก่าที่ไม่ได้ใช้แล้ว ส่งจากบอทตัวใหม่ไม่ได้จนกว่าลูกค้าจะทักบอทใหม่");
    return { ...base, connectionId: null };
  }
  if (!account.is_enabled || !account.connection_id) throw new Error(`บัญชี Telegram หลุดการเชื่อมต่อกับบอท — ${RECONNECT}`);
  if (account.rights?.can_reply !== true) throw new TelegramError(400, "BOT_ACCESS_FORBIDDEN");
  return { ...base, connectionId: String(account.connection_id) };
}

const targetFields = (t: TelegramTarget) => {
  const quoted = Number.parseInt(String(t.replyTo ?? ""), 10);   // mid ของคำบรรยายคือ "123:c" → 123
  return { ...(t.menu ? { reply_markup: t.menu } : {}), ...(t.connectionId ? { business_connection_id: t.connectionId } : {}), chat_id: t.chatId, ...(quoted > 0 ? { reply_parameters: { message_id: quoted, ...(t.connectionId ? {} : { allow_sending_without_reply: true }) } } : {}) };   // ในนามบัญชี Telegram ไม่ให้ใช้ allow_sending_without_reply
};

// ให้ลูกค้าเห็นว่าอ่านแล้ว — ทำได้เฉพาะบัญชีที่เชื่อมบอทไว้ ลูกค้าที่ทักบอทโดยตรง Telegram ไม่มีคำสั่งนี้
export async function markTelegramRead(admin: any, row: { page_id: unknown; psid: unknown }, mid: unknown): Promise<void> {
  const t = await telegramTarget(admin, row);
  if (t.connectionId) await telegramCall(t.token, "readBusinessMessage", { business_connection_id: t.connectionId, chat_id: t.chatId, message_id: Number.parseInt(String(mid), 10) });
}

export async function sendTelegramText(target: TelegramTarget, text: string, timeoutMs = 30_000): Promise<string> {
  if ([...text].length > TELEGRAM_TEXT_MAX) throw new TelegramError(400, "MESSAGE_TOO_LONG");
  const sent = await telegramCall(target.token, "sendMessage", { ...targetFields(target), text, ...(target.noPreview ? { link_preview_options: { is_disabled: true } } : {}) }, timeoutMs);
  return String(sent.message_id);
}

// รูป/วิดีโอ/ไฟล์ — ไฟล์ใน storage ของเราโหลดแล้วอัปขึ้นตรง ๆ (ส่งเป็นลิงก์จำกัดรูปแค่ 5 MB) · ลิงก์ภายนอกให้ Telegram ไปโหลดเอง
// ห้ามให้เซิร์ฟเวอร์เราเปิดลิงก์ภายนอกเอง (กันถูกหลอกให้เปิดที่อยู่ภายในระบบ)
export async function sendTelegramFile(target: TelegramTarget, file: { type: string; url: string; filename?: string }, storageBase: string): Promise<string> {
  const post = async (method: string, field: string, value: string | Blob, name = "") => {
    const fields = targetFields(target);
    if (typeof value === "string") return String((await telegramCall(target.token, method, { ...fields, [field]: value }, 60_000)).message_id);
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === "string" ? v : JSON.stringify(v));
    if (field === "video") form.append("supports_streaming", "true");
    form.append(field, value, name);
    return String((await telegramCall(target.token, method, form, 90_000)).message_id);
  };
  if (!storageBase || !file.url.startsWith(storageBase)) {
    const [method, field] = file.type === "image" ? ["sendPhoto", "photo"] : file.type === "video" ? ["sendVideo", "video"] : ["sendDocument", "document"];
    return await post(method, field, file.url);
  }
  const res = await fetch(file.url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`เปิดไฟล์ที่จะส่งไม่ได้ (HTTP ${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const kind = sniffMedia(bytes);
  const blob = new Blob([bytes], { type: kind?.mime || res.headers.get("content-type") || "application/octet-stream" });
  const name = file.filename || decodeURIComponent(new URL(file.url).pathname.split("/").pop() || "file");
  if (kind && /^image\/(jpeg|png|webp)$/.test(kind.mime) && bytes.byteLength <= PHOTO_MAX) {
    try { return await post("sendPhoto", "photo", blob, name); }
    catch (e) {
      // รูปยาว/ใหญ่ผิดสัดส่วน Telegram ไม่รับเป็นรูป → ส่งเป็นไฟล์แทน · ถูกปฏิเสธชัดเจนแล้วจึงไม่มีทางส่งซ้ำ
      if (!(e instanceof TelegramError && e.code === 400 && /PHOTO|IMAGE/i.test(e.message))) throw e;
    }
  }
  if (kind?.mime === "image/gif") return await post("sendAnimation", "animation", blob, name);
  if (kind?.mime === "video/mp4") return await post("sendVideo", "video", blob, name);
  return await post("sendDocument", "document", blob, name);
}
