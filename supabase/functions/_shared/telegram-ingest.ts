// เก็บข้อความ Telegram ลง chat_customers — แยกจาก telegram-webhook/index.ts ให้ทดสอบด้วย node ได้ (tests/telegram.test.mjs)
//
// กติกาสำคัญ: ใครรู้ชื่อบอทก็เอาบอทเราไปเชื่อมบัญชีตัวเองได้ → เก็บเฉพาะบัญชีที่ owner กดอนุญาตแล้ว และเปิดดึงแชทอยู่
// (page_lead_config.sync_enabled) อ่านกติกาไม่ได้ = ไม่เก็บ
import {
  botIdOf, captionMid, cleanText, mergeTelegramEdit, saveTelegramMedia, telegramCall, telegramContent, TelegramError, telegramItems,
  START_LABEL, telegramName, telegramPageId, telegramPreview, telegramRoomId, telegramRoute, type TelegramConfig,
} from "./telegram.ts";
import type { TelegramAuto } from "./telegram-auto.ts";

// ฐานข้อมูล/เน็ตสะดุดชั่วคราว → ตอบ 500 ให้ Telegram ส่งข้อความเดิมมาใหม่ (Telegram เก็บไว้ให้ 24 ชม.)
export class RetryLater extends Error {}

async function db(query: any): Promise<any> {
  const { data, error } = await query;
  if (!error) return data;
  // 22xxx/23xxx = ตัวข้อมูลเองผิดรูป ส่งมาใหม่กี่รอบก็ไม่ผ่าน และจะขวางข้อความถัดไปทั้งคิว
  const message = `${error.code || ""} ${error.message || ""}`.trim();
  if (/^2[23]/.test(String(error.code || ""))) throw new Error(message);
  throw new RetryLater(message);
}

export type TelegramNotice = { conversation_id: string; page_id: string; page_name: string; customer_name: string; text: string };

// บันทึก/อัปเดตบัญชีที่เชื่อมบอท · approved_at ไม่อยู่ในแถวนี้ จึงไม่ถูกทับ (บัญชีใหม่ = รออนุญาต)
async function saveConnection(admin: any, bc: any) {
  const row = {
    owner_id: String(bc.user.id),
    connection_id: String(bc.id),   // เปลี่ยนทุกครั้งที่เจ้าของเชื่อมใหม่หรือแก้รายชื่อแชท
    name: cleanText([bc.user.first_name, bc.user.last_name].filter(Boolean).join(" ")).trim() || null,
    username: bc.user.username ? cleanText(bc.user.username) : null,
    is_enabled: bc.is_enabled !== false,
    rights: bc.rights ?? {},
    updated_at: new Date().toISOString(),
  };
  return await db(admin.from("telegram_accounts").upsert(row, { onConflict: "owner_id" }).select("owner_id, approved_at").maybeSingle());
}

async function findAccount(admin: any, cfg: TelegramConfig, connectionId: string) {
  const known = await db(admin.from("telegram_accounts").select("owner_id, approved_at").eq("connection_id", connectionId).maybeSingle());
  if (known) return known;
  // ข้อความมาถึงก่อนแจ้งเชื่อมต่อ หรือการแจ้งหาย → ถาม Telegram ว่าเป็นบัญชีไหน
  try { return await saveConnection(admin, await telegramCall(cfg.token, "getBusinessConnection", { business_connection_id: connectionId })); }
  catch (e) {
    if (e instanceof TelegramError && e.code >= 400 && e.code < 500 && e.code !== 429) return null;
    if (e instanceof TelegramError) throw new RetryLater(`getBusinessConnection ${e.code}`);
    throw e;
  }
}

// owner ใส่โทเค็นใหม่ → ถาม Telegram ว่าบัญชีที่เคยเชื่อมไว้ยังเชื่อมกับบอทตัวนี้อยู่ไหม (Telegram ไม่แจ้งซ้ำเอง)
export async function refreshConnections(admin: any, token: string) {
  const rows = await db(admin.from("telegram_accounts").select("owner_id, connection_id").eq("is_bot", false).limit(50));
  await Promise.all((rows || []).filter((r: any) => r.connection_id).map(async (r: any) => {
    try {
      const bc = await telegramCall(token, "getBusinessConnection", { business_connection_id: r.connection_id });
      if (bc?.user?.id) await saveConnection(admin, bc);
    } catch (e) {
      // ปฏิเสธ = หลุดแล้วหรือเป็นของบอทตัวอื่น · Telegram ไม่ตอบ = คงสถานะเดิมไว้
      if (e instanceof TelegramError && e.code >= 400 && e.code < 500 && e.code !== 429) await db(admin.from("telegram_accounts").update({ is_enabled: false }).eq("owner_id", r.owner_id));
      else if (!(e instanceof TelegramError)) throw e;
    }
  }));
}

// คืนผลเป็นคำสั้น ๆ ไว้ดูใน log และในเทสต์
export async function handleTelegramUpdate(admin: any, cfg: TelegramConfig, update: any, notify: (n: TelegramNotice, auto?: TelegramAuto) => void): Promise<string> {
  if (update?.business_connection?.user?.id) {
    await saveConnection(admin, update.business_connection);
    return "connection_saved";
  }
  const m = update?.message || update?.edited_message || update?.business_message || update?.edited_business_message;
  if (!m) return "ignored";
  const edited = !!(update.edited_message || update.edited_business_message);
  const direct = !!(update.message || update.edited_message);   // ลูกค้าทักบอทโดยตรง
  // เจ้าของบัญชีกด "จัดการบอท" จากห้องลูกค้า Telegram ส่งคำสั่งนี้เข้ามา ไม่ใช่ลูกค้าทัก
  if (direct && /^\/start bizChat/.test(String(m.text || ""))) return "skipped";
  if (!direct && !m.business_connection_id) return "ignored";

  const account = direct
    ? await db(admin.from("telegram_accounts").select("owner_id, approved_at").eq("owner_id", botIdOf(cfg.token)).eq("is_bot", true).maybeSingle())
    : await findAccount(admin, cfg, String(m.business_connection_id));
  if (!account?.approved_at) return "not_approved";
  const ownerId = String(account.owner_id);
  const pageId = telegramPageId(ownerId);
  const page = await db(admin.from("page_lead_config").select("page_name, sync_enabled, chat_read_only").eq("page_id", pageId).maybeSingle());
  if (page?.sync_enabled !== true) return "page_off";

  const route = telegramRoute(m, ownerId, edited);
  const content = route && telegramContent(m);
  if (!route || !content) return "skipped";
  if (direct && /^\/start\b/.test(content.text)) content.text = START_LABEL;
  const id = telegramRoomId(ownerId, route.chatId);
  const preview = telegramPreview(content);

  if (edited) {
    const mid = String(m.message_id);
    const mids = [mid, captionMid(mid)];
    const room = await db(admin.from("chat_customers").select("transcript").eq("id", id).maybeSingle());
    const olds = (Array.isArray(room?.transcript) ? room.transcript : []).filter((x: any) => mids.includes(String(x?.mid || "")));
    if (!olds.length) return "edit_unknown";
    // รูปเดิมไม่ต้องโหลดซ้ำ · รูปที่ส่งจากเว็บเราไม่มี tg_file แต่มีไฟล์อยู่แล้ว
    const main = olds.find((x: any) => x.mid === mid);
    const hasFile = (main?.img || main?.file_url) && (!main.tg_file || main.tg_file === content.media?.uid);
    const saved = content.media && !hasFile ? await saveTelegramMedia(admin, cfg, content.media, id) : null;
    const items = mergeTelegramEdit(olds, telegramItems(m, route, content, saved), new Date(Number(m.edit_date || m.date) * 1000).toISOString());
    if (!items) return "edit_unchanged";
    await db(admin.rpc("app_telegram_edit", { p_id: id, p_mids: mids, p_items: items, p_preview: preview }));
    return "edited";
  }

  // เจ้าของพิมพ์คุยกับใครในแอป Telegram ก็ได้ — เก็บเฉพาะห้องที่ลูกค้าเคยทักเข้ามาแล้ว ไม่เปิดห้องใหม่ให้แชทส่วนตัว
  if (route.w === "p" && !await db(admin.from("chat_customers").select("id").eq("id", id).maybeSingle())) return "no_room";

  const saved = content.media ? await saveTelegramMedia(admin, cfg, content.media, id) : null;
  const items = telegramItems(m, route, content, saved);
  const pageName = page.page_name || "Telegram";
  const customerName = telegramName(m.chat);
  const result = await db(admin.rpc("app_telegram_ingest", {
    p_id: id, p_page_id: pageId, p_page_name: pageName, p_psid: route.chatId, p_customer_name: customerName,
    p_items: items, p_preview: preview, p_at: items[0].at,
    p_from_customer: route.w === "u", p_auto: route.auto, p_quiet: page.chat_read_only === true,
  }));
  if (result?.notify === true) notify({ conversation_id: id, page_id: pageId, page_name: pageName, customer_name: customerName, text: preview },
    direct && m.text ? { token: cfg.token, pageId, pageName, roomId: id, chatId: route.chatId, name: cleanText(m.chat.first_name).trim(), text: String(m.text), firstTime: result.status === "inserted" } : undefined);
  return String(result?.status || "unknown");
}
