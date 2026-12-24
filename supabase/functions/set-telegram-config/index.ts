// supabase/functions/set-telegram-config/index.ts
// เชื่อมบอท Telegram เข้ากล่องแชท (owner เท่านั้น) — ตั้งค่า › Telegram
//   status                → สถานะบอท + บัญชีที่เชื่อมบอทไว้ (ไม่คืนโทเค็น)
//   save { bot_token }    → ตรวจโทเค็น เก็บลง app_secrets แล้วตั้ง webhook ให้เอง
//   approve { owner_id }  → อนุญาตให้แชทของบัญชีที่เชื่อมบอทไว้เข้าเว็บ (ใครรู้ชื่อบอทก็เชื่อมบัญชีตัวเองได้ จึงต้องให้ owner กดก่อน)
//   revoke { owner_id }   → เลิกรับแชทของบัญชีนั้น · disconnect → เลิกใช้บอท (แชทเก่ายังอยู่)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authorizeRequest } from "../_shared/permissions.ts";
import { refreshConnections } from "../_shared/telegram-ingest.ts";
import { botIdOf, cleanText, getTelegramConfig, telegramCall, TelegramError, telegramErrorTh, telegramPageId, TELEGRAM_UPDATES } from "../_shared/telegram.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "content-type": "application/json" } });
const must = async (query: any) => { const { data, error } = await query; if (error) throw error; return data; };

// ข้อความกลางของ code 0 พูดถึงการส่งหาลูกค้า ใช้ในหน้าตั้งค่าไม่ได้
const settingsErrorTh = (e: unknown) => e instanceof TelegramError && e.code === 0 ? "Telegram ไม่ตอบกลับ ยังไม่แน่ใจว่าสำเร็จหรือไม่ — รอสักครู่แล้วลองอีกครั้ง" : telegramErrorTh(e);

const saveSecrets = (admin: any, token: string, secret: string) => {
  const updated_at = new Date().toISOString();
  return must(admin.from("app_secrets").upsert([
    { key: "telegram_bot_token", value: token, updated_at },
    { key: "telegram_webhook_secret", value: secret, updated_at },
  ]));
};

// เปิดรับแชทของช่องทางนี้ · viewers = เห็นเฉพาะคนในรายชื่อ (ตั้งใหม่ทุกครั้งที่กดอนุญาต) · null = ทุกคน และไม่ทับที่ owner จำกัดไว้แล้ว
async function openPage(admin: any, ownerId: string, name: string, viewers: string[] | null) {
  const page_id = telegramPageId(ownerId);
  const patch = { page_name: `Telegram ${name}`.trim(), sync_enabled: true, updated_at: new Date().toISOString(), ...(viewers ? { chat_viewers: viewers } : {}) };
  const updated = await must(admin.from("page_lead_config").update(patch).eq("page_id", page_id).select("page_id"));
  if (!updated.length) await must(admin.from("page_lead_config").insert({ page_id, ...patch }));
  return !updated.length;   // true = เพิ่งเปิดครั้งแรก
}

// ฟอร์มให้สิทธิ์อินดิเคเตอร์ในแชทโชว์เฉพาะสคริปต์ของแบรนด์ที่ผูกเพจไว้ → ผูกบอทใหม่ให้เอง
// เปลี่ยนบอท = ตามแบรนด์ของบอทเก่า · บอทแรก = แบรนด์ที่มีอยู่แบรนด์เดียว (หลายแบรนด์เดาไม่ได้ ให้ owner ติ๊กเอง)
async function linkBrand(admin: any, page: string, oldPage: string) {
  const brands: any[] = await must(admin.from("tv_brands").select("id, pages").eq("active", true));
  const pagesOf = (b: any) => (Array.isArray(b.pages) ? b.pages.map(String) : []);
  const old = brands.filter((b) => pagesOf(b).includes(oldPage));
  for (const b of old.length ? old : brands.length === 1 ? brands : []) {
    if (!pagesOf(b).includes(page)) await must(admin.from("tv_brands").update({ pages: [...pagesOf(b), page], updated_at: new Date().toISOString() }).eq("id", b.id));
  }
}

async function status(admin: any) {
  const cfg = await getTelegramConfig(admin);
  if (!cfg.token) return { ok: true, configured: false, accounts: [] };
  const [me, hook, rows, pages] = await Promise.all([
    telegramCall(cfg.token, "getMe").catch((e) => ({ error: settingsErrorTh(e) })),
    telegramCall(cfg.token, "getWebhookInfo").catch(() => null),
    must(admin.from("telegram_accounts").select("owner_id, name, username, is_enabled, rights, approved_at, updated_at").eq("is_bot", false).order("updated_at", { ascending: false }).limit(50)),
    must(admin.from("page_lead_config").select("page_id, sync_enabled, chat_viewers").like("page_id", "telegram:%")),
  ]);
  const pageOf = (id: string) => pages.find((p: any) => p.page_id === telegramPageId(id));
  const webhookUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/telegram-webhook`;
  // last_error_date ค้างไว้แม้หายแล้ว — นับเฉพาะที่เพิ่งเกิดในชั่วโมงนี้
  const recentError = Date.now() / 1000 - Number(hook?.last_error_date || 0) < 3600;
  const botPage = pageOf(botIdOf(cfg.token));
  return {
    ok: true, configured: true,
    valid: !me.error, error: me.error || null,
    bot: me.error ? null : { name: me.first_name, username: me.username, can_connect: me.can_connect_to_business === true },
    receiving: hook?.url === webhookUrl && botPage?.sync_enabled === true,
    webhook_error: recentError ? String(hook.last_error_message || "") : null,
    pending: Number(hook?.pending_update_count) || 0,
    team_sees: !!botPage && !Array.isArray(botPage.chat_viewers),
    accounts: rows.map((a: any) => ({
      owner_id: a.owner_id, name: a.name, username: a.username, connected: a.is_enabled,
      can_reply: a.rights?.can_reply === true, approved: !!a.approved_at && pageOf(a.owner_id)?.sync_enabled === true,
    })),
  };
}

async function save(admin: any, token: string, email: string) {
  if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) throw new Error("โทเค็นไม่ถูกรูปแบบ — คัดลอกจาก @BotFather มาทั้งบรรทัด หน้าตาแบบ 123456789:AAE…");
  const me = await telegramCall(token, "getMe");
  const old = await getTelegramConfig(admin);
  const newBot = !!old.token && botIdOf(old.token) !== String(me.id);
  // รหัสใหม่ทุกครั้ง: ตัวรับข้อความที่ยังจำโทเค็นเก่าอยู่จะเห็นว่ารหัสไม่ตรงแล้วอ่านใหม่ทันที
  const secret = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");

  const now = new Date().toISOString();
  const name = cleanText(me.first_name).trim() || String(me.username || "bot");
  // แชทที่ทักบอทเป็นช่องทางของธุรกิจเหมือน LINE OA → ทีมแชททุกคนเห็น (จำกัดคนได้ที่ ตั้งค่า › สิทธิ์ผู้ใช้)
  const firstTime = await openPage(admin, String(me.id), name, null);
  await must(admin.from("telegram_accounts").upsert({
    owner_id: String(me.id), is_bot: true, name, username: me.username || null, is_enabled: true, approved_at: now, approved_by: email, updated_at: now,
  }, { onConflict: "owner_id" }));

  await saveSecrets(admin, token, secret);
  const setWebhook = () => telegramCall(token, "setWebhook", {
    url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/telegram-webhook`, secret_token: secret,
    allowed_updates: TELEGRAM_UPDATES, max_connections: 1,   // ทีละข้อความ ให้ลำดับในแชทถูกต้อง
  });
  let unsure: unknown = null;   // Telegram ไม่ตอบ: อาจตั้งสำเร็จแล้ว จึงทำส่วนที่เหลือให้ครบก่อนค่อยแจ้ง
  try {
    await setWebhook().catch((e) => { if (e instanceof TelegramError && e.code === 0) return setWebhook(); throw e; });
  } catch (e) {
    // ถูกปฏิเสธแน่ ๆ = Telegram ยังใช้รหัสเดิม → คืนค่าเดิม ไม่งั้นแชทที่เข้าอยู่จะหยุด
    if (!(e instanceof TelegramError && e.code === 0)) {
      if (old.token && e instanceof TelegramError) await saveSecrets(admin, old.token, old.webhookSecret);
      throw e;
    }
    unsure = e;
  }
  if (newBot) {
    await telegramCall(old.token, "deleteWebhook").catch(() => { /* โทเค็นเก่าอาจถูกยกเลิกไปแล้ว */ });
    // ข้อความต้อนรับ/ตอบอัตโนมัติผูกกับบอทตัวเก่า → ย้ายมาใช้กับตัวใหม่
    await must(admin.from("saved_replies").update({ page_id: telegramPageId(me.id) }).eq("page_id", telegramPageId(botIdOf(old.token))));
  }
  await refreshConnections(admin, token);
  // เฉพาะครั้งแรกของบอทตัวนี้ — owner เอาออกจากแบรนด์เองแล้วใส่โทเค็นใหม่ ต้องไม่กลับมา
  if (firstTime) await linkBrand(admin, telegramPageId(me.id), telegramPageId(botIdOf(old.token || "")));
  if (unsure) throw unsure;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const auth = await authorizeRequest(req, { owner: true });
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    const email = auth.permission!.email;
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    if (action === "status") return json(await status(admin));

    const ownerId = String(body.owner_id || "");
    const now = new Date().toISOString();
    if (action === "save") {
      await save(admin, String(body.bot_token || "").trim(), email);
    } else if (action === "approve") {
      const account = await must(admin.from("telegram_accounts").select("name, username").eq("owner_id", ownerId).eq("is_bot", false).maybeSingle());
      if (!account) throw new Error("ไม่พบบัญชีนี้");
      // บัญชีของคนจริงอาจมีแชทส่วนตัว → เริ่มจากเห็นเฉพาะ owner ที่กดอนุญาต
      await openPage(admin, ownerId, account.name || account.username || ownerId, [email]);
      await must(admin.from("telegram_accounts").update({ approved_at: now, approved_by: email, updated_at: now }).eq("owner_id", ownerId));
    } else if (action === "revoke") {
      await must(admin.from("telegram_accounts").update({ approved_at: null, updated_at: now }).eq("owner_id", ownerId).eq("is_bot", false));
      await must(admin.from("page_lead_config").update({ sync_enabled: false, updated_at: now }).eq("page_id", telegramPageId(ownerId)));
    } else if (action === "disconnect") {
      const { token } = await getTelegramConfig(admin);
      if (token) await telegramCall(token, "deleteWebhook").catch(() => { /* ลบรหัสฝั่งเราแล้ว ข้อความที่ยังส่งมาจะถูกปฏิเสธเอง */ });
      await must(admin.from("app_secrets").delete().in("key", ["telegram_bot_token", "telegram_webhook_secret"]));
    } else throw new Error("action ไม่ถูกต้อง");
    await admin.from("activity_log").insert({ email, event: `telegram.${action}`, detail: ownerId ? { owner_id: ownerId } : {} });
    return json(await status(admin));
  } catch (error) {
    console.error("[telegram] set-config", settingsErrorTh(error));
    const message = error instanceof Error ? settingsErrorTh(error) : (error as any)?.message || "ทำรายการไม่สำเร็จ";
    return json({ ok: false, error: message });
  }
});
