// supabase/functions/telegram-webhook/index.ts
// รับข้อความที่ลูกค้าทักบอท หรือทักบัญชี Telegram ที่เชื่อมบอทไว้ → chat_customers เหมือน LINE OA
// ตั้ง webhook ให้อัตโนมัติจาก set-telegram-config ตอน owner ใส่โทเค็นบอทที่ ตั้งค่า › Telegram
// ตรวจตัวจริงด้วย header X-Telegram-Bot-Api-Secret-Token เอง (config.toml ตั้ง verify_jwt = false เพราะ Telegram ไม่มี JWT)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { readJsonBody } from "../_shared/security.ts";
import { getTelegramConfig, safeEqual, type TelegramConfig } from "../_shared/telegram.ts";
import { autoReplyAndNotify, type TelegramAuto } from "../_shared/telegram-auto.ts";
import { handleTelegramUpdate, RetryLater, type TelegramNotice } from "../_shared/telegram-ingest.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// จำรหัสลับไว้ในหน่วยความจำ ไม่ต้องถามฐานข้อมูลทุกข้อความ
// รหัสไม่ตรง = อาจเพิ่งเปลี่ยนบอท ให้อ่านใหม่ได้ไม่เกิน 1 ครั้งต่อ 5 วิ (คนยิงมั่วเข้ามาจึงทำให้ฐานข้อมูลทำงานหนักไม่ได้)
let cached: { cfg: TelegramConfig; at: number } | null = null;
async function verifiedConfig(given: string): Promise<TelegramConfig | null> {
  const fresh = (ms: number) => cached !== null && Date.now() - cached.at < ms;
  if (!fresh(60_000) || (!fresh(5_000) && !safeEqual(given, cached!.cfg.webhookSecret))) cached = { cfg: await getTelegramConfig(admin), at: Date.now() };
  const cfg = cached!.cfg;
  return cfg.token && safeEqual(given, cfg.webhookSecret) ? cfg : null;
}

// แจ้งเตือนและตอบอัตโนมัติทำเบื้องหลัง — ตอบ Telegram ให้เร็ว ข้อความถัดไปจะได้ไม่รอ
const background = (task: Promise<unknown>) => (globalThis as any).EdgeRuntime?.waitUntil?.(task);
function notify(notice: TelegramNotice, auto?: TelegramAuto) {
  if (auto) background(autoReplyAndNotify(admin, auto, `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/`, () => push(notice)));
  else push(notice);
}
function push(notice: TelegramNotice) {
  background(fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-push`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
    body: JSON.stringify({ action: "notify_new", ...notice }),
  }).then((r) => r.body?.cancel()).catch(() => { /* แจ้งเตือนพลาดต้องไม่ทำให้ข้อความหาย */ }));
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const given = req.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!given) return new Response("unauthorized", { status: 401 });
  let cfg: TelegramConfig | null;
  try { cfg = await verifiedConfig(given); }
  catch (error) {
    console.error("[telegram] อ่านการตั้งค่าไม่ได้", error);
    return new Response("retry", { status: 503 });
  }
  if (!cfg) return new Response("unauthorized", { status: 401 });
  try {
    const update = await readJsonBody<any>(req, 1024 * 1024);
    const result = await handleTelegramUpdate(admin, cfg, update, notify);
    console.log("[telegram]", update?.update_id, result);
    return new Response("ok");
  } catch (error) {
    console.error("[telegram] webhook", error);
    // 500 = Telegram จะส่งข้อความเดิมมาใหม่ · อย่างอื่นตอบ 200 เพราะส่งซ้ำก็พังเหมือนเดิมและขวางข้อความถัดไป
    return error instanceof RetryLater ? new Response("retry", { status: 500 }) : new Response("ok");
  }
});
