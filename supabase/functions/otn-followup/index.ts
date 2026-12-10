// supabase/functions/otn-followup/index.ts
// ระบบติดตามลูกค้าหมดอายุผ่าน Messenger One-Time Notification (OTN) + AI วิเคราะห์ความรู้สึก
//
//   { action: "status" }                         -> ค่าตั้ง + ตัวเลขสรุป + รายการติดตามล่าสุด + ลูกค้าหมดอายุที่ยังไม่มี token
//   { action: "save_config", config }            -> (owner) ตั้งค่า otn_config
//   { action: "request_optin", id }              -> ส่งการ์ด "แจ้งเตือนฉัน" เข้าแชท id (ต้องอยู่ในกรอบ 24 ชม. และตอบลูกค้าแล้ว)
//   { action: "create", id }                     -> สร้างข้อความติดตามเองให้แชท id ที่มี token (AI ร่าง ยังไม่ส่ง)
//   { action: "draft", followup_id }             -> ให้ AI ร่างข้อความติดตามใหม่
//   { action: "send", followup_id, text? }       -> ส่งข้อความติดตามด้วย token (แก้ข้อความก่อนส่งได้)
//   { action: "skip", followup_id }              -> ไม่ส่งรายการนี้ (token ยังเก็บไว้ใช้รอบอื่นได้)
//   { action: "analyze", followup_id }           -> ให้ AI สรุปความรู้สึกจากคำตอบลูกค้าใหม่
//   { action: "run", dry_run? }                  -> งานประจำ (cron ทุกชั่วโมง): หมดอายุ token · ขอสิทธิ์อัตโนมัติ ·
//                                                   ร่าง/ส่งข้อความติดตาม · วิเคราะห์คำตอบ
//
// ขอบเขต: เฉพาะเพจ Messenger ที่ตอบแชทจากแอปได้ (ไม่ใช่ LINE/IG/คอมเมนต์ และไม่ใช่เพจดูอย่างเดียวเช่น Jr 1Shot)
// ส่งข้อความติดตามได้เฉพาะลูกค้าที่กดยินยอมไว้แล้ว (มี token) — Meta ไม่ให้ทักหาลูกค้าที่เงียบเกิน 24 ชม.ด้วยวิธีอื่น
// DB micro: อ่าน transcript ทีละห้องเฉพาะห้องที่จะทำงานด้วยเท่านั้น ไม่สแกนทั้งตาราง

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authorizeRequest, hasFullData, isOwner } from "../_shared/permissions.ts";
import { readJsonBody } from "../_shared/security.ts";
import { loadChatPageRules, canSeeChatPage, isReadOnlyChatPage, READ_ONLY_ERROR, type ChatPageRules } from "../_shared/chat-pages.ts";
import { getMetaMessagingContext } from "../_shared/meta.ts";
import { getMetaPages } from "../_shared/meta-pages.ts";
import { getOpenAIKey, openAIErrorText } from "../_shared/openai.ts";
import { isSystemText, maskPii, groundDraft } from "../_shared/chat-qa.ts";
import {
  OTN_TOPIC, buildOptinMessage, normalizeOtnConfig, insideResponseWindow, readyForAutoOptin, canRequestAgain,
  followupCycleKey, bangkokDate, inSendHours, expiryWindow, pickExpiredMembers, repliesAfter, normalizeSentiment,
  cleanFollowupText, type OtnConfig,
} from "../_shared/otn.ts";

const GRAPH_BASE = "https://graph.facebook.com/v22.0";
const MODEL = "gpt-4.1-mini";
const OPENAI_TIMEOUT_MS = 25_000;
const SYSTEM_SENDER = "ระบบติดตาม (OTN)";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const APP_REVIEW_HINT = "แอป Meta ยังเป็น Standard Access — ส่งข้อความหาลูกค้าทั่วไปไม่ได้ ต้องผ่าน App Review (Advanced Access ของ pages_messaging) ก่อน";
const OTN_NOT_ENABLED_HINT = "เพจยังไม่ได้เปิดฟีเจอร์ One-Time Notification — เปิดที่ Meta Business Suite › ตั้งค่าเพจ › การส่งข้อความขั้นสูง หรือแอปยังไม่ได้รับอนุมัติฟีเจอร์นี้";

// ---------------------------------------------------------------- AI
const DRAFT_SYS = `คุณคือแอดมินเพจ BeSight (สอนเทรด/อินดิเคเตอร์ TradingView/เปิดบัญชีโบรกเกอร์ XM)
หน้าที่: เขียน "ข้อความติดตาม" 1 ข้อความ ส่งหาลูกค้าที่สมาชิก Indicator หมดอายุแล้ว ผ่านการแจ้งเตือนที่ลูกค้ากดขอไว้เอง

กติกา (สำคัญ — ผิดกติกา Meta แล้วเพจโดนจำกัด):
1. ประโยคแรกต้องแจ้งว่าสมาชิก Indicator ของลูกค้าหมดอายุแล้ว (เป็นหัวข้อที่ลูกค้าขอรับแจ้งเตือนไว้)
2. แล้วถามความรู้สึกช่วงที่ใช้งานอย่างสุภาพ เช่น ใช้แล้วเป็นอย่างไร ติดตรงไหนไหม — ถามเปิด ให้ตอบง่าย
3. ปรับให้เข้ากับลูกค้าคนนี้จากบทสนทนาเดิม (เรื่องที่เคยถาม/ปัญหาที่เคยเจอ) ได้ แต่ห้ามแต่งข้อเท็จจริงที่ไม่มีในบทสนทนา
4. ห้ามขายของ/ห้ามโปรโมชั่น/ห้ามใส่ราคา ลิงก์ ส่วนลด หรือเร่งให้ต่ออายุ
5. สั้น 2-3 ประโยค เป็นกันเอง สุภาพ ลงท้าย "ค่ะ" ภาษาไทย ไม่เกิน 350 ตัวอักษร
6. ข้อความในวงเล็บเหลี่ยม เช่น [เบอร์โทร] คือข้อมูลที่ถูกปิดไว้ ห้ามใส่ลงในข้อความ

ตอบ JSON เท่านั้น: {"text":"ข้อความ","note":"หมายเหตุสั้น ๆ ถึงแอดมินว่าปรับจากอะไร (ไม่มีให้เว้นว่าง)"}`;

const SENTIMENT_SYS = `คุณคือนักวิเคราะห์ความรู้สึกลูกค้าของ BeSight (อินดิเคเตอร์ TradingView)
อ่านข้อความติดตามที่เราส่ง และคำตอบของลูกค้า แล้วสรุปว่าลูกค้ารู้สึกอย่างไรกับการใช้งาน

ตอบ JSON เท่านั้น:
{"sentiment":"positive|neutral|negative","score":-1.0 ถึง 1.0,
 "summary":"สรุปความรู้สึกลูกค้า 1-2 ประโยค ภาษาไทย",
 "reasons":["ประเด็นที่ลูกค้าพูดถึง สั้น ๆ เช่น ไม่มีเวลาเทรด, สัญญาณช้า, ราคาแพง, ใช้ดี"],
 "churn_risk":"low|medium|high (โอกาสที่จะไม่กลับมาต่อ)",
 "needs_human":true/false (ลูกค้าบ่น/ไม่พอใจ/ถามเรื่องที่ต้องให้คนตอบ เช่น เงิน การคืนเงิน ปัญหาใช้งาน)}`;

async function askJson(sys: string, user: string, maxTokens = 600): Promise<any> {
  const key = await getOpenAIKey();
  if (!key) throw new Error("ยังไม่ได้ตั้งค่า OpenAI API key ในหน้าตั้งค่า");
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1200 * attempt));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), OPENAI_TIMEOUT_MS);
    let resp: Response;
    try {
      resp = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: MODEL, temperature: 0.3, max_tokens: maxTokens, response_format: { type: "json_object" },
          messages: [{ role: "system", content: sys }, { role: "user", content: user }],
        }),
        signal: ctl.signal,
      });
    } catch (e) {
      lastErr = (e as Error)?.name === "AbortError" ? "OpenAI ตอบช้าเกินไป" : String(e);
      continue;
    } finally { clearTimeout(timer); }
    if (!resp.ok) {
      lastErr = openAIErrorText(resp.status, await resp.text());
      if (resp.status === 429 || resp.status >= 500) continue;
      throw new Error(lastErr);
    }
    const out = await resp.json().catch(() => null);
    try { return JSON.parse(out?.choices?.[0]?.message?.content || "{}"); } catch { lastErr = "AI ตอบกลับไม่ใช่รูปแบบที่อ่านได้"; }
  }
  throw new Error(lastErr || "AI ไม่ตอบ");
}

const conversationText = (transcript: unknown, limit = 30) =>
  (Array.isArray(transcript) ? transcript : [])
    .filter((m: any) => m && (m.w === "u" || m.w === "p") && !m.pending && String(m.t || "").trim() && !isSystemText(m.t))
    .sort((a: any, b: any) => Date.parse(a.at) - Date.parse(b.at))
    .slice(-limit)
    .map((m: any) => `[${m.w === "u" ? "ลูกค้า" : "แอดมิน"}] ${maskPii(String(m.w === "u" && m.th ? m.th : m.t)).slice(0, 400)}`)
    .join("\n");

async function draftFollowup(row: { customer_name?: string | null; transcript?: unknown }, expiration: string | null) {
  const convo = conversationText(row.transcript);
  const expTh = expiration ? new Date(expiration).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric" }) : "ไม่ทราบวัน";
  const p = await askJson(DRAFT_SYS, `ชื่อลูกค้า: ${row.customer_name || "ไม่ทราบ"}\nสมาชิก Indicator หมดอายุ: ${expTh}\n\nบทสนทนาเดิม (ล่างสุด = ล่าสุด):\n${convo || "(ไม่มีบทสนทนาเดิม)"}\n\nเขียนข้อความติดตาม`);
  // ตัดลิงก์ที่ AI ใส่มาเองออก (ไม่อนุญาตลิงก์ในข้อความติดตามเลย) · ข้อมูลที่ปิดไว้ → ___
  const grounded = groundDraft(String(p?.text || ""), "");
  const text = cleanFollowupText(grounded.reply);
  if (!text) throw new Error("AI ร่างข้อความไม่สำเร็จ ลองใหม่อีกครั้ง");
  const notes = [String(p?.note || "").trim()];
  if (grounded.removedLinks.length) notes.push("ตัดลิงก์ที่ AI ใส่มาออก");
  if (grounded.blanks) notes.push("มีช่อง ___ ให้เติมก่อนส่ง");
  return { text, note: notes.filter(Boolean).join(" · ").slice(0, 300), blanks: grounded.blanks > 0 };
}

async function analyzeReplies(sentText: string, replies: string[]) {
  const p = await askJson(SENTIMENT_SYS, `ข้อความที่เราส่ง:\n${maskPii(sentText).slice(0, 600)}\n\nคำตอบของลูกค้า:\n${replies.map((r) => `- ${maskPii(r).slice(0, 500)}`).join("\n")}`, 500);
  return normalizeSentiment(p);
}

// ---------------------------------------------------------------- Meta
async function pageAccessToken(pageId: string): Promise<string> {
  const meta = await getMetaMessagingContext();
  const pages = await getMetaPages(GRAPH_BASE, meta.token, { mustIncludePageId: pageId, cacheKey: meta.cacheKey });
  const tok = (pages?.data ?? []).find((p: any) => String(p.id) === String(pageId))?.access_token;
  if (!tok) throw new Error("ไม่พบ access token ของเพจนี้ (เช็คสิทธิ์ pages_messaging ของ token ตอบแชท)");
  return tok;
}

function metaError(err: any): string {
  const text = `${err?.message || ""} ${err?.error_user_msg || ""}`;
  if (/pages_messaging/i.test(text) && /(testers|developers|ผู้ทดสอบ|ผู้พัฒนา)/i.test(text)) return APP_REVIEW_HINT;
  if (/one.?time.?notif|notification/i.test(text) && /(not|permission|enable)/i.test(text)) return `${OTN_NOT_ENABLED_HINT} (${String(err?.message || "").slice(0, 120)})`;
  return String(err?.error_user_msg || err?.message || "Meta ปฏิเสธการส่ง").slice(0, 300);
}

// token ใช้ไม่ได้แล้ว (ใช้ไปแล้ว/หมดอายุ/ลูกค้าบล็อก) — ต้องเลิกใช้ token นี้ ไม่งั้นรอบหน้าจะยิงซ้ำ
const isDeadTokenError = (err: any) => {
  const text = String(err?.message || "");
  return /one_time_notif_token|token.*(used|expired|invalid)/i.test(text) || [551, 2018108, 1545041].includes(Number(err?.error_subcode)) || Number(err?.code) === 551;
};

async function postMessage(pageId: string, body: Record<string, unknown>) {
  const tok = await pageAccessToken(pageId);
  const r = await fetch(`${GRAPH_BASE}/${pageId}/messages?access_token=${encodeURIComponent(tok)}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return await r.json().catch(() => ({}));
}

// ---------------------------------------------------------------- data
async function loadConfig(db: any): Promise<OtnConfig> {
  const { data } = await db.from("settings").select("value").eq("key", "otn_config").maybeSingle();
  return normalizeOtnConfig(data?.value);
}

// แชท Messenger ที่ระบบนี้ทำงานด้วยได้
const isMessengerChat = (r: any, rules: ChatPageRules) =>
  !!r?.psid && !String(r.page_id || "").startsWith("line:") && !String(r.id || "").startsWith("fbc_") && !String(r.id || "").startsWith("igc_")
  && r.source !== "instagram" && r.source !== "comment" && !r.blocked_at && !isReadOnlyChatPage(rules, r.page_id);

async function appendPageItem(db: any, chatId: string, item: Record<string, unknown>, at: string) {
  const { error } = await db.rpc("app_append_page_messages", {
    p_id: chatId, p_items: [item], p_reply_text: String(item.t || "").slice(0, 300), p_reply_by: String(item.by || SYSTEM_SENDER), p_at: at, p_lang: null,
  });
  if (error) console.warn("[otn append transcript failed]", error.message);
}

// ลูกค้าที่หมดอายุในช่วงที่ต้องตาม + แชท Messenger ของเขา + token (ถ้ามี) + เคยตามรอบนี้แล้วหรือยัง
async function findExpiredCandidates(db: any, cfg: OtnConfig, rules: ChatPageRules, email: string | null) {
  const win = expiryWindow(cfg);
  const { data: expRows } = await db.from("tv_access").select("username")
    .gte("expiration", win.from).lte("expiration", win.to).limit(2000);
  const names = [...new Set((expRows ?? []).map((r: any) => String(r.username || "").trim()).filter(Boolean))] as string[];
  if (!names.length) return [];
  const { data: allRows } = await db.from("tv_access").select("username, expiration, status").in("username", names).limit(5000);
  const members = pickExpiredMembers(allRows ?? [], win);
  if (!members.length) return [];
  const variants = [...new Set(names.flatMap((n) => [n, n.toLowerCase()]))];
  const { data: chats } = await db.from("chat_customers")
    .select("id, page_id, psid, source, customer_name, username, blocked_at, last_message_at")
    .in("username", variants).not("psid", "is", null).limit(2000);
  const byUser = new Map<string, any>();
  for (const c of chats ?? []) {
    if (!isMessengerChat(c, rules) || !canSeeChatPage(rules, c.page_id, email)) continue;
    const u = String(c.username || "").trim().toLowerCase();
    const cur = byUser.get(u);
    if (!cur || Date.parse(c.last_message_at || 0) > Date.parse(cur.last_message_at || 0)) byUser.set(u, c);
  }
  const pairs = members.map((m) => ({ member: m, chat: byUser.get(m.username) })).filter((p) => p.chat);
  if (!pairs.length) return [];
  const psids = [...new Set(pairs.map((p) => String(p.chat.psid)))];
  const chatIds = pairs.map((p) => String(p.chat.id));
  const [{ data: toks }, { data: done }] = await Promise.all([
    db.from("otn_tokens").select("id, page_id, psid, opted_in_at, token_expires_at").eq("status", "active").in("psid", psids),
    db.from("otn_followups").select("chat_id, cycle_key, status").in("chat_id", chatIds),
  ]);
  const now = Date.now();
  return pairs.map(({ member, chat }) => {
    // ใช้ token ที่ใกล้หมดอายุก่อน (เก่าสุด) — token ที่เหลือยังใช้รอบหน้าได้
    const token = (toks ?? [])
      .filter((t: any) => String(t.psid) === String(chat.psid) && String(t.page_id) === String(chat.page_id) && (!t.token_expires_at || Date.parse(t.token_expires_at) > now))
      .sort((a: any, b: any) => Date.parse(a.opted_in_at) - Date.parse(b.opted_in_at))[0] || null;
    const cycle = followupCycleKey(member.expiration);
    const existing = (done ?? []).find((d: any) => String(d.chat_id) === String(chat.id) && d.cycle_key === cycle) || null;
    return { chat, member, token, cycle, existing };
  });
}

async function loadFollowup(db: any, id: unknown) {
  const { data } = await db.from("otn_followups").select("*").eq("id", Number(id)).maybeSingle();
  return data;
}

// ส่งข้อความติดตามด้วย token — คืนแถวที่อัปเดตแล้ว (ไม่ throw ถ้า Meta ปฏิเสธ จะบันทึกเป็น failed)
async function sendFollowup(db: any, f: any, text: string, by: string) {
  const nowIso = new Date().toISOString();
  if (!f.otn_token_id) throw new Error("รายการนี้ไม่มี token ของลูกค้า — ต้องให้ลูกค้ากดรับแจ้งเตือนก่อน");
  const { data: tok } = await db.from("otn_tokens").select("id, token, status, token_expires_at").eq("id", f.otn_token_id).maybeSingle();
  if (!tok || tok.status !== "active" || (tok.token_expires_at && Date.parse(tok.token_expires_at) <= Date.now())) {
    await db.from("otn_followups").update({ status: "failed", error: "token ใช้ไปแล้วหรือหมดอายุ", updated_at: nowIso }).eq("id", f.id);
    throw new Error("token ของลูกค้าคนนี้ใช้ไปแล้วหรือหมดอายุ");
  }
  if (/___/.test(text)) throw new Error("ยังมีช่อง ___ ที่ต้องเติมก่อนส่ง");
  // จองสิทธิ์ใช้ token ก่อนยิง (กันสองคน/สองรอบ cron ยิง token เดียวกันพร้อมกัน)
  const { data: claimed } = await db.from("otn_tokens").update({ status: "used", used_at: nowIso })
    .eq("id", tok.id).eq("status", "active").select("id");
  if (!claimed?.length) throw new Error("token นี้กำลังถูกใช้ส่งอยู่แล้ว");
  const res = await postMessage(f.page_id, { recipient: { one_time_notif_token: tok.token }, message: { text } });
  if (res?.error) {
    const dead = isDeadTokenError(res.error);
    // Meta ปฏิเสธเพราะเหตุอื่น (สิทธิ์แอป/ฟีเจอร์ยังไม่เปิด) → คืน token ไว้ใช้ใหม่ได้
    await db.from("otn_tokens").update(dead ? { status: "expired" } : { status: "active", used_at: null }).eq("id", tok.id);
    const msg = metaError(res.error);
    await db.from("otn_followups").update({ status: "failed", error: msg, sent_text: text, updated_at: nowIso }).eq("id", f.id);
    return { ok: false, error: msg };
  }
  const mid = res?.message_id ? String(res.message_id) : null;
  await db.from("otn_followups").update({
    status: "sent", sent_text: text, sent_at: nowIso, sent_by: by, message_id: mid, error: null, updated_at: nowIso,
  }).eq("id", f.id);
  await appendPageItem(db, f.chat_id, { w: "p", t: text, at: nowIso, by: by === "auto" ? SYSTEM_SENDER : by, mid, via: "messenger", otn: "followup" }, nowIso);
  return { ok: true, message_id: mid };
}

async function requestOptin(db: any, chat: any, cfg: OtnConfig, by: string) {
  const nowIso = new Date().toISOString();
  const res = await postMessage(chat.page_id, { recipient: { id: chat.psid }, messaging_type: "RESPONSE", message: buildOptinMessage(cfg.request_title, OTN_TOPIC) });
  const err = res?.error ? metaError(res.error) : null;
  const mid = res?.message_id ? String(res.message_id) : null;
  await db.from("otn_requests").insert({ page_id: chat.page_id, psid: chat.psid, chat_id: chat.id, title: cfg.request_title, requested_by: by, message_id: mid, error: err });
  if (err) return { ok: false, error: err };
  await appendPageItem(db, chat.id, { w: "p", t: `🔔 ขอรับแจ้งเตือน: ${cfg.request_title}`, at: nowIso, by: by === "auto" ? SYSTEM_SENDER : by, mid, via: "messenger", otn: "request" }, nowIso);
  return { ok: true, message_id: mid };
}

async function analyzeFollowup(db: any, f: any) {
  const { data: chat } = await db.from("chat_customers").select("transcript").eq("id", f.chat_id).maybeSingle();
  const replies = repliesAfter(chat?.transcript, f.sent_at);
  if (!replies.length) return { ok: true, replied: false };
  const s = await analyzeReplies(String(f.sent_text || ""), replies);
  const replyText = replies.join("\n").slice(0, 1000);
  const nowIso = new Date().toISOString();
  const firstReplyAt = (Array.isArray(chat?.transcript) ? chat.transcript : [])
    .filter((m: any) => m?.w === "u" && Date.parse(m.at) > Date.parse(f.sent_at)).map((m: any) => m.at).sort()[0] || nowIso;
  await db.from("otn_followups").update({
    status: "replied", reply_text: replyText, replied_at: f.replied_at || firstReplyAt, ...s, analyzed_at: nowIso, updated_at: nowIso,
  }).eq("id", f.id);
  return { ok: true, replied: true, ...s };
}

// ---------------------------------------------------------------- handler
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (b: unknown, s = 200) =>
    new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "content-type": "application/json" } });

  try {
    const body = await readJsonBody(req, 32 * 1024);
    const action = String(body?.action || "status");
    const auth = await authorizeRequest(req, action === "run"
      ? { allowService: true, admin: true }
      : { tab: ["inbox", "chat", "customerdb"] });
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    const email = auth.permission?.email ?? null;
    const actor = email || "auto";
    // ส่งข้อความหาลูกค้า/สร้างงานใช้ได้เฉพาะบทบาทที่ทำงานลูกค้าได้เต็มที่ (ไม่ใช่ analyze_only)
    const canAct = auth.isService || (auth.permission && hasFullData(auth.permission));

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const cfg = await loadConfig(db);
    const rules = await loadChatPageRules(db);

    // ---------- สรุป ----------
    if (action === "status") {
      const [followRes, tokCount, reqCount, candidates] = await Promise.all([
        db.from("otn_followups")
          .select("id, chat_id, page_id, customer_name, username, expiration, status, draft_text, ai_note, sent_text, sent_at, sent_by, error, reply_text, replied_at, sentiment, sentiment_score, feeling_summary, reasons, churn_risk, needs_human, created_at")
          .order("created_at", { ascending: false }).limit(200),
        db.from("otn_tokens").select("id", { count: "exact", head: true }).eq("status", "active"),
        db.from("otn_requests").select("id", { count: "exact", head: true }).gte("requested_at", new Date(Date.now() - 30 * 86400000).toISOString()),
        findExpiredCandidates(db, cfg, rules, email).catch(() => []),
      ]);
      const followups = (followRes.data ?? []).filter((f: any) => canSeeChatPage(rules, f.page_id, email));
      const count = (fn: (f: any) => boolean) => followups.filter(fn).length;
      const replied = followups.filter((f: any) => f.status === "replied");
      // ลูกค้าหมดอายุที่ "ตามไม่ได้" เพราะไม่มี token — ให้แอดมินรู้ว่าต้องไปตามทางอื่น (LINE/รอทักมา)
      const noToken = candidates.filter((c: any) => !c.token && !c.existing).map((c: any) => ({
        chat_id: c.chat.id, customer_name: c.chat.customer_name, username: c.member.username, expiration: c.member.expiration,
      })).slice(0, 100);
      return json({
        ok: true, config: cfg, can_edit_config: !!auth.permission && isOwner(auth.permission), can_act: !!canAct,
        counts: {
          active_tokens: tokCount.count ?? 0,
          requests_30d: reqCount.count ?? 0,
          draft: count((f) => f.status === "draft"),
          sent: count((f) => f.status === "sent"),
          replied: replied.length,
          failed: count((f) => f.status === "failed"),
          positive: replied.filter((f: any) => f.sentiment === "positive").length,
          neutral: replied.filter((f: any) => f.sentiment === "neutral").length,
          negative: replied.filter((f: any) => f.sentiment === "negative").length,
          needs_human: count((f) => f.needs_human),
          expired_no_token: noToken.length,
        },
        followups,
        expired_no_token: noToken,
      });
    }

    // ---------- ตั้งค่า ----------
    if (action === "save_config") {
      if (!auth.permission || !isOwner(auth.permission)) return json({ ok: false, error: "เฉพาะเจ้าของระบบ (owner) ตั้งค่าได้" }, 403);
      const next = normalizeOtnConfig({ ...cfg, ...(body?.config && typeof body.config === "object" ? body.config : {}) });
      const { error } = await db.from("settings").upsert({ key: "otn_config", value: next, updated_at: new Date().toISOString() });
      if (error) return json({ ok: false, error: error.message }, 500);
      return json({ ok: true, config: next });
    }

    if (!canAct) return json({ ok: false, error: "บทบาทนี้ส่งข้อความหาลูกค้าไม่ได้" }, 403);

    // ---------- ส่งการ์ดขอสิทธิ์เอง ----------
    if (action === "request_optin") {
      const id = String(body?.id || "");
      const { data: chat } = await db.from("chat_customers")
        .select("id, page_id, psid, source, blocked_at, awaiting_reply, transcript").eq("id", id).maybeSingle();
      if (!chat) return json({ ok: false, error: "ไม่พบแชทนี้" }, 404);
      if (!canSeeChatPage(rules, chat.page_id, email)) return json({ ok: false, error: "ไม่มีสิทธิ์ดูแชทเพจนี้" }, 403);
      if (isReadOnlyChatPage(rules, chat.page_id)) return json({ ok: false, error: READ_ONLY_ERROR }, 403);
      if (!isMessengerChat(chat, rules)) return json({ ok: false, error: "ใช้ได้เฉพาะแชท Messenger (LINE/IG/คอมเมนต์ ไม่รองรับ OTN)" }, 400);
      if (chat.awaiting_reply) return json({ ok: false, error: "ลูกค้ายังรอคำตอบอยู่ — ตอบลูกค้าก่อน แล้วค่อยส่งการ์ดรับแจ้งเตือนท้ายบทสนทนา" }, 400);
      if (!insideResponseWindow(chat.transcript)) return json({ ok: false, error: "เลยกรอบ 24 ชม.นับจากข้อความล่าสุดของลูกค้าแล้ว — ส่งการ์ดได้เมื่อลูกค้าทักมาใหม่" }, 400);
      const { data: active } = await db.from("otn_tokens").select("id").eq("page_id", chat.page_id).eq("psid", chat.psid).eq("status", "active").limit(1);
      if (active?.length) return json({ ok: false, error: "ลูกค้าคนนี้กดรับแจ้งเตือนไว้แล้ว (มี token ที่ยังใช้ได้)" }, 400);
      const r = await requestOptin(db, chat, cfg, actor);
      return json(r, r.ok ? 200 : 400);
    }

    // ---------- สร้างข้อความติดตามเอง ----------
    if (action === "create") {
      const id = String(body?.id || "");
      const { data: chat } = await db.from("chat_customers")
        .select("id, page_id, psid, source, blocked_at, customer_name, username, transcript").eq("id", id).maybeSingle();
      if (!chat) return json({ ok: false, error: "ไม่พบแชทนี้" }, 404);
      if (!canSeeChatPage(rules, chat.page_id, email)) return json({ ok: false, error: "ไม่มีสิทธิ์ดูแชทเพจนี้" }, 403);
      if (!isMessengerChat(chat, rules)) return json({ ok: false, error: "ใช้ได้เฉพาะแชท Messenger ของเพจที่ตอบจากแอปได้" }, 400);
      const { data: tok } = await db.from("otn_tokens").select("id").eq("page_id", chat.page_id).eq("psid", chat.psid).eq("status", "active")
        .order("opted_in_at", { ascending: true }).limit(1).maybeSingle();
      if (!tok) return json({ ok: false, error: "ลูกค้าคนนี้ยังไม่ได้กดรับแจ้งเตือน (ไม่มี token)" }, 400);
      let expiration: string | null = null;
      if (chat.username) {
        // ไม่ใช้ ilike — username TradingView มี "_" ซึ่งเป็น wildcard ของ ilike จะไปเจอคนอื่น
        const u = String(chat.username).trim();
        const { data: tv } = await db.from("tv_access").select("expiration").in("username", [...new Set([u, u.toLowerCase()])]).not("expiration", "is", null)
          .order("expiration", { ascending: false }).limit(1).maybeSingle();
        expiration = tv?.expiration ?? null;
      }
      const d = await draftFollowup(chat, expiration);
      const { data: row, error } = await db.from("otn_followups").insert({
        chat_id: chat.id, page_id: chat.page_id, psid: chat.psid, customer_name: chat.customer_name, username: chat.username,
        expiration, cycle_key: `manual-${bangkokDate(new Date().toISOString())}`, otn_token_id: tok.id,
        status: "draft", draft_text: d.text, ai_note: d.note, ai_model: MODEL,
      }).select("*").maybeSingle();
      if (error) return json({ ok: false, error: /duplicate|unique/i.test(error.message) ? "วันนี้สร้างข้อความติดตามให้ลูกค้าคนนี้ไปแล้ว" : error.message }, 400);
      return json({ ok: true, followup: row });
    }

    // ---------- จัดการรายการติดตาม ----------
    if (["draft", "send", "skip", "analyze"].includes(action)) {
      const f = await loadFollowup(db, body?.followup_id);
      if (!f) return json({ ok: false, error: "ไม่พบรายการติดตามนี้" }, 404);
      if (!canSeeChatPage(rules, f.page_id, email)) return json({ ok: false, error: "ไม่มีสิทธิ์ดูแชทเพจนี้" }, 403);
      if (isReadOnlyChatPage(rules, f.page_id)) return json({ ok: false, error: READ_ONLY_ERROR }, 403);
      const nowIso = new Date().toISOString();

      if (action === "draft") {
        if (!["draft", "failed"].includes(f.status)) return json({ ok: false, error: "ร่างใหม่ได้เฉพาะรายการที่ยังไม่ได้ส่ง" }, 400);
        const { data: chat } = await db.from("chat_customers").select("customer_name, transcript").eq("id", f.chat_id).maybeSingle();
        const d = await draftFollowup(chat || {}, f.expiration);
        await db.from("otn_followups").update({ status: "draft", draft_text: d.text, ai_note: d.note, error: null, updated_at: nowIso }).eq("id", f.id);
        return json({ ok: true, draft_text: d.text, ai_note: d.note });
      }
      if (action === "send") {
        if (!["draft", "failed"].includes(f.status)) return json({ ok: false, error: "รายการนี้ส่งไปแล้ว" }, 400);
        const text = cleanFollowupText(body?.text ?? f.draft_text);
        if (!text) return json({ ok: false, error: "ยังไม่มีข้อความ" }, 400);
        const r = await sendFollowup(db, f, text, actor);
        return json(r, r.ok ? 200 : 400);
      }
      if (action === "skip") {
        if (!["draft", "failed"].includes(f.status)) return json({ ok: false, error: "รายการนี้ส่งไปแล้ว" }, 400);
        // ไม่ผูก token ไว้กับรายการที่ข้าม — token ยังใช้กับรอบอื่นได้
        await db.from("otn_followups").update({ status: "skipped", otn_token_id: null, updated_at: nowIso }).eq("id", f.id);
        return json({ ok: true });
      }
      if (action === "analyze") {
        if (!f.sent_at) return json({ ok: false, error: "ยังไม่ได้ส่งข้อความติดตาม" }, 400);
        const r = await analyzeFollowup(db, f);
        return json(r.replied ? r : { ok: false, error: "ลูกค้ายังไม่ได้ตอบกลับ" }, r.replied ? 200 : 400);
      }
    }

    // ---------- งานประจำ ----------
    if (action === "run") {
      const dryRun = body?.dry_run === true;
      const out: Record<string, unknown> = { dry_run: dryRun, mode: cfg.mode };
      const nowIso = new Date().toISOString();
      if (!cfg.enabled) return json({ ok: true, skipped: "ปิดใช้งานอยู่ (otn_config.enabled = false)" });
      let budget = cfg.max_per_run;   // จำกัดงานที่เรียก AI/Meta ต่อรอบ

      // 1) token ที่หมดอายุ
      if (!dryRun) {
        const { data: exp } = await db.from("otn_tokens").update({ status: "expired" })
          .eq("status", "active").lt("token_expires_at", nowIso).select("id");
        out.tokens_expired = exp?.length ?? 0;
      }

      // 2) ส่งการ์ดขอสิทธิ์ท้ายบทสนทนา — เฉพาะสมาชิก Indicator ที่ยังใช้งานอยู่ (มีวันหมดอายุ) และยังไม่มี token
      if (cfg.auto_request && inSendHours(cfg)) {
        const { data: recent } = await db.from("chat_customers")
          .select("id, page_id, psid, source, username, blocked_at")
          .gte("last_message_at", new Date(Date.now() - 24 * 3600 * 1000).toISOString())
          .eq("awaiting_reply", false).not("username", "is", null).not("psid", "is", null).limit(300);
        const chats = (recent ?? []).filter((c: any) => isMessengerChat(c, rules));
        const names = [...new Set(chats.map((c: any) => String(c.username).trim()).filter(Boolean))];
        let requested = 0, checked = 0;
        if (names.length) {
          const { data: tv } = await db.from("tv_access").select("username, expiration")
            .in("username", [...new Set(names.flatMap((n) => [n, n.toLowerCase()]))]).eq("status", "active").gt("expiration", nowIso);
          const memberSet = new Set((tv ?? []).map((t: any) => String(t.username).trim().toLowerCase()));
          const members = chats.filter((c: any) => memberSet.has(String(c.username).trim().toLowerCase()));
          const psids = members.map((c: any) => String(c.psid));
          const [{ data: toks }, { data: reqs }] = psids.length ? await Promise.all([
            db.from("otn_tokens").select("page_id, psid").eq("status", "active").in("psid", psids),
            db.from("otn_requests").select("page_id, psid, requested_at").in("psid", psids)
              .gte("requested_at", new Date(Date.now() - cfg.request_cooldown_days * 86400000).toISOString()),
          ]) : [{ data: [] }, { data: [] }];
          for (const c of members) {
            if (budget <= 0) break;
            const hasActiveToken = (toks ?? []).some((t: any) => t.page_id === c.page_id && t.psid === c.psid);
            const last = (reqs ?? []).filter((r: any) => r.page_id === c.page_id && r.psid === c.psid).map((r: any) => r.requested_at).sort().pop() || null;
            if (!canRequestAgain({ hasActiveToken, lastRequestedAt: last, cooldownDays: cfg.request_cooldown_days })) continue;
            // อ่าน transcript เฉพาะห้องที่ผ่านเงื่อนไขอื่นแล้ว (ทีละห้อง)
            const { data: full } = await db.from("chat_customers").select("id, page_id, psid, awaiting_reply, transcript").eq("id", c.id).maybeSingle();
            checked++;
            if (!full || !readyForAutoOptin({ transcript: full.transcript, awaitingReply: full.awaiting_reply })) continue;
            budget--;
            if (dryRun) { requested++; continue; }
            const r = await requestOptin(db, full, cfg, "auto");
            if (r.ok) requested++;
            else { out.request_error = r.error; if (r.error === APP_REVIEW_HINT) break; }
          }
        }
        out.optin_checked = checked;
        out.optin_requested = requested;
      }

      // 3) ลูกค้าหมดอายุที่มี token → AI ร่างข้อความติดตาม
      const candidates = await findExpiredCandidates(db, cfg, rules, null);
      out.expired_candidates = candidates.length;
      out.expired_without_token = candidates.filter((c: any) => !c.token).length;
      let drafted = 0;
      for (const c of candidates) {
        if (budget <= 0) break;
        if (!c.token || c.existing) continue;
        budget--;
        if (dryRun) { drafted++; continue; }
        const { data: chat } = await db.from("chat_customers").select("customer_name, transcript").eq("id", c.chat.id).maybeSingle();
        try {
          const d = await draftFollowup(chat || {}, c.member.expiration);
          const { error } = await db.from("otn_followups").insert({
            chat_id: c.chat.id, page_id: c.chat.page_id, psid: c.chat.psid, customer_name: c.chat.customer_name,
            username: c.member.username, expiration: c.member.expiration, cycle_key: c.cycle, otn_token_id: c.token.id,
            status: "draft", draft_text: d.text, ai_note: d.note, ai_model: MODEL,
          });
          if (!error) drafted++;
        } catch (e) { out.draft_error = String((e as Error)?.message || e); break; }
      }
      out.drafted = drafted;

      // 4) โหมดอัตโนมัติ: ส่งร่างที่พร้อม (ในช่วงเวลาที่ตั้งไว้ · ร่างที่มีช่อง ___ ไม่ส่งเอง รอแอดมิน)
      if (cfg.mode === "auto" && inSendHours(cfg)) {
        const { data: drafts } = await db.from("otn_followups").select("*").eq("status", "draft")
          .not("otn_token_id", "is", null).order("created_at").limit(cfg.max_per_run);
        let sent = 0, failed = 0;
        for (const f of drafts ?? []) {
          if (isReadOnlyChatPage(rules, f.page_id)) continue;
          const text = cleanFollowupText(f.draft_text);
          if (!text || /___/.test(text)) continue;
          if (dryRun) { sent++; continue; }
          try {
            const r = await sendFollowup(db, f, text, "auto");
            if (r.ok) sent++; else { failed++; out.send_error = r.error; if (r.error === APP_REVIEW_HINT) break; }
          } catch (e) { failed++; out.send_error = String((e as Error)?.message || e); }
        }
        out.sent = sent;
        out.send_failed = failed;
      }

      // 5) วิเคราะห์ความรู้สึกจากคำตอบลูกค้า (ส่งไปแล้วไม่เกิน 14 วัน)
      const { data: waiting } = await db.from("otn_followups").select("*").eq("status", "sent")
        .gte("sent_at", new Date(Date.now() - 14 * 86400000).toISOString()).order("sent_at").limit(20);
      let analyzed = 0;
      for (const f of waiting ?? []) {
        if (dryRun) break;
        try { const r = await analyzeFollowup(db, f); if (r.replied) analyzed++; }
        catch (e) { out.analyze_error = String((e as Error)?.message || e); break; }
      }
      out.analyzed = analyzed;

      if (!dryRun) await db.from("settings").upsert({ key: "otn_followup_last_run", value: { at: nowIso, ...out }, updated_at: nowIso });
      return json({ ok: true, ...out });
    }

    return json({ ok: false, error: `ไม่รู้จัก action "${action}"` }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e as Error)?.message || e) }, 500);
  }
});
