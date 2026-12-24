import { linePush, type LinePushStats } from "../_shared/line-push.ts";
// supabase/functions/messenger-reply/index.ts
// หน้า "ตอบแชท" — แปลข้อความลูกค้าเป็นไทย + ส่งคำตอบกลับ (แปลไทย→ภาษาลูกค้า) ผ่าน Meta Send API
//   { action: "translate", id }            → คืนคำแปลไทยของข้อความลูกค้า + ตรวจภาษา/ประเทศ (เก็บลง DB)
//   { action: "send", id, text_th }        → แปลไทย→ภาษาลูกค้า แล้วส่งเข้า Messenger + ต่อ transcript
// ต้องมีสิทธิ์ pages_messaging และส่งได้ภายในกรอบ 24 ชม.หลังลูกค้าพิมพ์ล่าสุด (messaging_type=RESPONSE)

import { loadChatPageRules, canSeeChatPage, isPrivateTelegramPage, isReadOnlyChatPage, READ_ONLY_ERROR } from "../_shared/chat-pages.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getMetaMessagingContext } from "../_shared/meta.ts";
import { getMetaPages } from "../_shared/meta-pages.ts";
import { authorizeRequest } from "../_shared/permissions.ts";
import { getLineConfig, lineApi } from "../_shared/line.ts";
import { START_LABEL, markTelegramRead, sendTelegramFile, sendTelegramText, telegramErrorTh, telegramTarget, type TelegramTarget } from "../_shared/telegram.ts";
import { readJsonBody } from "../_shared/security.ts";
import { MAX_TRANSCRIPT_ITEMS } from "../_shared/transcript-cap.ts";
import { claudeJson, claudeErrorText, ClaudeError, CLAUDE_TRANSLATE_MODEL } from "../_shared/claude.ts";
import { awardReplyPoints } from "../_shared/points.ts";
import { uploadMetaAttachment, forgetAttachment, dbAttachmentStore } from "../_shared/meta-attachment.ts";

const GRAPH_VERSION = "v22.0"; // v19 หมดอายุแล้ว (sunset ต้นปี 2026)
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

async function fetchJson(url: string, init?: RequestInit, timeoutMs = 12_000) {
  const r = await fetch(url, { ...init, signal: init?.signal || AbortSignal.timeout(timeoutMs) });
  return await r.json().catch(() => ({}));
}

// คำขอที่ "ส่งของถึงลูกค้า" (ข้อความ/รูป/ตอบคอมเมนต์) — เดิมใช้เพดาน 12 วิเท่ากับคำขออ่านข้อมูล
// แต่ Meta ตอบการส่งช้ากว่านั้นได้ (โดยเฉพาะรูป) แอดมินเห็น "Signal timed out." (14 ธ.ค. 69) ทั้งที่ Meta อาจส่งไปแล้ว
// ถ้ากดส่งซ้ำลูกค้าจะได้สองรอบ → ให้เวลา 30 วิ และถ้ายังหมดเวลา บอกตรง ๆ ว่าอาจส่งไปแล้ว
// ห้ามลองยิงซ้ำเองหลังหมดเวลา — ไม่รู้ว่ารอบแรกถึงลูกค้าหรือยัง
const SEND_TIMEOUT_MS = 30_000;
const SLOW_SEND_HINT = "Meta ตอบช้าเกิน 30 วินาที — ข้อความ/รูปนี้อาจถึงลูกค้าแล้ว รอประมาณ 1 นาทีให้แชทซิงก์ แล้วเช็คในห้องแชทก่อนกดส่งซ้ำ";
async function postSend(url: string, body: unknown) {
  try {
    return await fetchJson(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, SEND_TIMEOUT_MS);
  } catch (e) {
    if ((e as Error)?.name === "TimeoutError") throw new Error(SLOW_SEND_HINT);
    throw e;
  }
}

// แอป Meta ที่ยังไม่ผ่าน App Review (Standard Access ของ pages_messaging) ส่งข้อความได้เฉพาะบัญชี
// ที่มี role ในแอป (แอดมิน/ผู้พัฒนา/ผู้ทดสอบ) — Meta คืน code 10 เหมือนกรณี "เกิน 24 ชม." เป๊ะ
// ถ้าไม่แยกออก ข้อความ error จะโทษกรอบเวลาแทน ทั้งที่ตอบลูกค้าทั่วไปไม่ได้เลยสักคน
const APP_REVIEW_HINT = "แอป Meta ยังเป็น Standard Access — ส่งข้อความได้เฉพาะบัญชีที่มี role ในแอป (แอดมิน/ผู้พัฒนา/ผู้ทดสอบ) "
  + "ต้องยื่น App Review ขอ Advanced Access ของ pages_messaging ก่อนถึงจะตอบลูกค้าทั่วไปได้ · แชท LINE ไม่เกี่ยวกับข้อจำกัดนี้";
const isAppReviewBlock = (...errs: any[]) => errs.some((e) => {
  const text = `${e?.message || ""} ${e?.error_user_msg || ""} ${e?.error_user_title || ""}`;
  return /pages_messaging/i.test(text) && /(ผู้ทดสอบ|ผู้พัฒนา|testers|developers)/i.test(text);
});

// code 100 / subcode 2018276 = แอปที่ออก token ยังไม่ได้รับอนุมัติฟีเจอร์ Human Agent
// เจอเฉพาะตอนตอบนอกกรอบ 24 ชม. — คนละเรื่องกับ Standard Access ที่กันตามผู้รับ
// ต้องแยกข้อความให้ชัด ไม่งั้นแอดมินจะคิดว่าตอบลูกค้าไม่ได้เลยทั้งที่ในกรอบ 24 ชม.ตอบได้ปกติ
const HUMAN_AGENT_HINT = "ตอบไม่ได้เพราะเกินกรอบ 24 ชั่วโมงนับจากข้อความล่าสุดของลูกค้า "
  + "และแอปที่ออก token ตอบแชทยังไม่ได้รับอนุมัติฟีเจอร์ Human Agent (ที่ขยายเป็น 7 วัน) "
  + "· ในกรอบ 24 ชม. ตอบได้ปกติ · ถ้าจะตามลูกค้าเก่า ต้องรอเขาทักมาใหม่ หรือขอฟีเจอร์ Human Agent กับ Meta";
const isHumanAgentNotApproved = (...errs: any[]) => errs.some((e) =>
  Number(e?.error_subcode) === 2018276 || /HUMAN_AGENT/i.test(String(e?.message || ""))
);
// subcode 2018278 = Meta บอกเองว่าเลยกรอบ 24 ชม. — เชื่อ Meta มากกว่าการคำนวณจาก transcript
// (ห้องที่ประวัติขาเข้าไม่ครบ จะคำนวณว่ายังอยู่ในกรอบทั้งที่จริงเลยไปแล้ว)
const isOutsideWindow = (...errs: any[]) => errs.some((e) =>
  Number(e?.error_subcode) === 2018278 || /ช่วงเวลาที่อนุญาต|outside of allowed window/i.test(String(e?.message || ""))
);

// ส่งเข้า Messenger: ลอง RESPONSE ก่อน (กรอบ 24 ชม.) ถ้า Meta ปฏิเสธ → retry ด้วย Human Agent tag (ขยายเป็น 7 วัน)
// message = object ของ Send API (เช่น { text } หรือ { attachment })
async function sendMessage(pageId: string, pageTok: string, psid: string, message: any, version: string, preferHumanAgent = false, extra: Record<string, unknown> = {}) {
  const url = `https://graph.facebook.com/${version}/${pageId}/messages?access_token=${pageTok}`;
  const post = (body: any) => postSend(url, body);
  // รู้อยู่แล้วว่าเกิน 24 ชม. → ส่ง HUMAN_AGENT ตรง ไม่เสียเวลายิง RESPONSE ที่ Meta ต้องปฏิเสธก่อน
  let res = preferHumanAgent
    ? await post({ recipient: { id: psid }, messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT", message, ...extra })
    : await post({ recipient: { id: psid }, messaging_type: "RESPONSE", message, ...extra });
  if (preferHumanAgent && !res?.error) return { ...res, _delivery_mode: "human_agent" };
  // Meta อาจคืน code 10, 200 หรือ subcode อื่นเมื่อเกิน 24 ชม. จึงลอง HUMAN_AGENT ทุกครั้งที่ RESPONSE ถูกปฏิเสธ
  if (res?.error) {
    const firstErr = res.error;   // error ของการยิงครั้งแรก (RESPONSE ถ้าอยู่ในกรอบ)
    const retry = preferHumanAgent ? res : await post({ recipient: { id: psid }, messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT", message, ...extra });
    if (!retry?.error) return { ...retry, _delivery_mode: "human_agent" };
    // ยัง error → วินิจฉัยตามบริบทจริง (อยู่ในกรอบ 24 ชม.หรือไม่) พร้อม code/subcode
    const code = Number(retry.error.code);
    const subcode = retry.error.error_subcode ? Number(retry.error.error_subcode) : null;
    const metaMsg = retry.error.error_user_msg || firstErr?.error_user_msg || "";
    console.warn("[messenger send failed]", JSON.stringify({ preferHumanAgent, firstErr, retryErr: retry.error }));
    // ติดสิทธิ์ระดับแอป ไม่ใช่ระดับห้องแชท — บอกให้ตรงสาเหตุ ไม่งั้นแอดมินจะไล่แก้ผิดทาง
    if (isAppReviewBlock(firstErr, retry.error)) throw new Error(APP_REVIEW_HINT);
    // เลยกรอบ 24 ชม.จริง + แท็ก Human Agent ไม่ได้รับอนุมัติ = บอกสาเหตุนี้ตรง ๆ
    const outside = preferHumanAgent || isOutsideWindow(firstErr);
    if (outside && isHumanAgentNotApproved(firstErr, retry.error)) throw new Error(HUMAN_AGENT_HINT);
    // ยังอยู่ในกรอบ 24 ชม.แต่ส่งไม่ได้ = ไม่ใช่เรื่องหมดเวลา — อ่านสาเหตุจาก error ของ RESPONSE
    // (ไม่ใช่ของ retry ซึ่งอาจล้มเพราะแท็กไม่อนุมัติ ซึ่งคนละเรื่องกับที่แอดมินต้องแก้)
    if (!outside) {
      const firstMsg = firstErr?.error_user_msg || firstErr?.message || metaMsg;
      const firstCode = Number(firstErr?.code ?? code);
      const firstSub = firstErr?.error_subcode ? Number(firstErr.error_subcode) : null;
      throw new Error(`ส่งไม่สำเร็จ (ยังอยู่ในกรอบ 24 ชม.): ${firstMsg || "Meta ปฏิเสธการส่ง"} — สาเหตุที่พบบ่อย: ลูกค้าบล็อกเพจ/ปิดรับข้อความ, บัญชีลูกค้าถูกจำกัด, หรือลิงก์/เนื้อหาถูกบล็อก (code ${firstCode}${firstSub ? `, subcode ${firstSub}` : ""})`);
    }
    if (code === 10 || code === 200 || code === 613 || code === 551) {
      throw new Error(`Meta ไม่อนุญาตให้ส่งนอกกรอบ 24 ชม.ด้วย HUMAN_AGENT — อาจเกิน 7 วันหรือแอปยังไม่ได้รับสิทธิ์ Human Agent (code ${code}${subcode ? `, subcode ${subcode}` : ""})`);
    }
    throw new Error(`${metaMsg || retry.error.message || "ส่งข้อความไม่สำเร็จ"}${subcode ? ` (code ${code}, subcode ${subcode})` : ` (code ${code})`}`);
  }
  return { ...res, _delivery_mode: "response" };
}

// Facebook Login flow ใช้ Page access token และส่งผ่าน /{PAGE_ID}/messages;
// recipient เป็น IGSID แล้ว Meta จะ route ไปยัง Instagram ที่เชื่อมกับเพจเอง
async function sendInstagramMessage(pageId: string, pageTok: string, igsid: string, message: any, extra: Record<string, unknown> = {}) {
  const res = await postSend(`${GRAPH_BASE}/${pageId}/messages?access_token=${pageTok}`,
    { recipient: { id: igsid }, messaging_type: "RESPONSE", message, ...extra });
  if (res?.error) {
    if (isAppReviewBlock(res.error)) throw new Error(APP_REVIEW_HINT);
    throw new Error(res.error.error_user_msg || res.error.message || "ส่ง Instagram DM ไม่สำเร็จ");
  }
  return { ...res, _delivery_mode: "instagram" };
}

// ปลุกทุกอุปกรณ์ให้ล้าง notification/จุดแดงหลังมีคนอ่านหรือตอบจากเครื่องใดเครื่องหนึ่ง
// งานหลังส่งที่แอดมินไม่ต้องรอ (ล้างสถานะยังไม่อ่านของแถวซ้ำ ฯลฯ) — ให้ทำต่อหลังตอบหน้าเว็บแล้ว
// พลาดก็แค่ log ห้ามทำให้การส่งดูเหมือนล้ม
// รูปตัวอย่างวิดีโอของ LINE — ต้องเป็น https และอยู่ในที่เก็บไฟล์ของเราเอง (กันส่งลิงก์แปลกจาก body ไปให้ลูกค้า)
function lineVideoPreview(raw: unknown): string {
  const u = String(raw || "");
  if (!/^https:\/\/[^/]+\/storage\/v1\/object\/public\/chat-media\//.test(u)) throw new Error("ส่งวิดีโอเข้า LINE ต้องมีรูปตัวอย่าง — รีเฟรชหน้าแล้วลองส่งใหม่");
  return u;
}

function inBackground(task: Promise<unknown>, label: string) {
  const safe = task.catch((e) => console.warn(`[background ${label}]`, String((e as Error)?.message || e)));
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(safe);
  return safe;
}

async function syncPushState(conversationId: string) {
  try {
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const sb = Deno.env.get("SUPABASE_URL") || "";
    if (!serviceKey || !sb) return;
    const task = fetch(`${sb}/functions/v1/send-push`, {
      method: "POST",
      headers: { "content-type": "application/json", Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify({ action: "sync_state", conversation_id: conversationId }),
    }).catch(() => null);
    // การล้าง notification/badge ทุกอุปกรณ์อาจใช้เวลาหลายวินาที ห้ามขวาง response การส่งแชท
    // Supabase Edge Runtime จะคง task นี้ไว้หลังส่ง HTTP response กลับหน้าเว็บแล้ว
    const runtime = (globalThis as any).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(task);
  } catch (_e) { /* การ sync badge พลาดต้องไม่ทำให้การตอบแชทล้ม */ }
}

// สถานะอ่านเป็นสถานะกลางของเพจ ไม่ใช่ต่อผู้ใช้ในแอป
// ข้อมูลเก่าบางชุดมีมากกว่าหนึ่งแถวต่อ page + PSID จึงต้องล้างทุกแถวของห้องเดียวกันพร้อมกัน
async function clearRelatedUnread(admin: any, row: any, nowIso: string, answered = false): Promise<string[]> {
  const state = { unread: false, read_at: nowIso, updated_at: nowIso, ...(answered ? { awaiting_reply: false } : {}) };
  // การ์ดกันเขียนเปล่า: แตะเฉพาะแถวที่ "ยังไม่อ่าน/ยังรอตอบ" จริง ๆ — ไม่งั้นเขียนทับซ้ำทุกครั้งที่ mark_seen/echo
  // ปั่น WAL ให้ Realtime โดยไม่จำเป็น (เป็นตัวกิน memory/CPU อันดับ 1) และทำให้ตารางบวม
  const guard = (q: any) => answered ? q.or("unread.eq.true,awaiting_reply.eq.true") : q.eq("unread", true);
  if (!row?.page_id || !row?.psid || row?.source === "comment") {
    const { data } = await guard(admin.from("chat_customers").update(state).eq("id", row.id)).select("id");
    return (data ?? []).map((r: any) => String(r.id));
  }
  let query = admin.from("chat_customers")
    .update(state)
    .eq("page_id", row.page_id).eq("psid", row.psid);
  query = row.source === "instagram"
    ? query.eq("source", "instagram")
    : row.source === "line"
      ? query.eq("source", "line")
    : query.not("id", "like", "fbc_%").or("source.is.null,source.neq.comment");
  const { data } = await guard(query).select("id");
  return (data ?? []).map((r: any) => String(r.id));
}

// เรียก Claude คืน JSON (ย้ายจาก OpenAI 10 ธ.ค. 69 — ดู _shared/claude.ts)
// งานในไฟล์นี้ไม่เท่ากันเรื่องความสำคัญ จึงแยกระดับ effort:
//   translate / summarize = อ่านให้แอดมินเข้าใจ (ภายใน) -> "low" เร็วและถูก เพราะยิงบ่อยสุด
//   reply = ข้อความที่ "ลูกค้าได้รับจริง" -> "medium" เพราะแปลผิดคือเสียลูกค้า
// โมเดล: แปลภาษา (translate + reply) = Haiku (CLAUDE_TRANSLATE_MODEL) · สรุปแชท = CLAUDE_MODEL
// พารามิเตอร์ตัวแรกเก็บไว้ให้ตัวเรียกเดิมไม่ต้องแก้ แต่ไม่ได้ใช้แล้ว
async function openaiJson(
  _model: string,
  sys: string,
  user: string,
  opts: { effort?: "low" | "medium" | "high"; maxTokens?: number; model?: string } = {}
): Promise<any> {
  try {
    return await claudeJson({ system: sys, user, model: opts.model, effort: opts.effort ?? "medium", maxTokens: Math.max(opts.maxTokens ?? 0, 8000) });
  } catch (e) {
    // คำตอบอ่านไม่ออก → ทำเหมือนเดิมคือคืน {} ให้ตัวเรียกใช้ค่าสำรอง · error จริง (คีย์/เครดิต) โยนต่อเป็นข้อความไทย
    if (e instanceof ClaudeError && e.status === 200 && e.message !== "AI_TRUNCATED") return {};
    throw new Error(claudeErrorText(e));
  }
}

// ลูกค้าไทยไหม — นับสัดส่วนตัวอักษรไทย (ไม่ต้องเรียก AI)
// ข้อความสั้นมาก ("ea", "ok") AI ตอบว่า Unknown — ห้ามเก็บทับภาษาที่รู้อยู่แล้ว และห้ามใช้เป็นภาษาปลายทาง
const knownLang = (v: unknown): string | null => {
  const s = String(v ?? "").trim();
  return s && !/^(unknown|undetermined|n\/?a|none|ไม่ทราบ|ไม่ระบุ)/i.test(s) ? s : null;
};
function isMostlyThai(s: string): boolean {
  const thai = (s.match(/[฀-๿]/g) || []).length;
  const letters = (s.match(/\p{L}/gu) || []).length;
  return letters > 0 && thai / letters > 0.5;
}

// อักษรลาวอยู่คนละ Unicode block กับไทย จึงตรวจได้แม่นกว่าการเดาจากชื่อ/ประเทศเดิมของแชท
// ใช้ค่าจากข้อความล่าสุดเพื่อแก้กรณี cache คำแปล hit แล้วไม่ได้เรียก AI ตรวจภาษาอีกรอบ
function isMostlyLao(s: string): boolean {
  const lao = (s.match(/[\u0E80-\u0EFF]/g) || []).length;
  const letters = (s.match(/\p{L}/gu) || []).length;
  return letters > 0 && lao / letters > 0.35;
}

// จุดเริ่ม "รอบรอตอบ" = ข้อความแรกของลูกค้าหลังการตอบครั้งล่าสุดของเพจ (คืน null ถ้าไม่ได้อยู่ในสถานะรอ)
function waitingStartAt(transcript: any[]): string | null {
  if (!Array.isArray(transcript) || !transcript.length) return null;
  if (transcript[transcript.length - 1]?.w !== "u") return null; // ข้อความท้ายไม่ใช่ของลูกค้า = ไม่ได้รออยู่ (เป็นการส่งตาม)
  let start: string | null = null;
  for (let i = transcript.length - 1; i >= 0; i--) {
    const m = transcript[i];
    if (m?.w === "p") break;
    if (m?.w === "u" && m?.at) start = m.at;
  }
  return start;
}
// บันทึกสถิติการตอบ + แต้มโบนัส (fire-and-forget — พังก็ไม่กระทบการส่ง)
// round_key รูปแบบเดียวกับ rebuild-reply-stats (id|เวลาเริ่มรอบ) — เดิมไม่ใส่คีย์ แถวเลยซ้ำกับที่ cron สร้าง
// แต้มคิดจากสมุด point_events เท่านั้น (reply_stats เป็นสถิติอย่างเดียว)
async function recordReplyStat(admin: any, row: any, by: string, transcript: any[], nowIso: string, opts: { points?: boolean; via?: string } = {}) {
  try {
    const msgAt = waitingStartAt(transcript);
    if (!msgAt) return; // ไม่ใช่การตอบรอบรอ (เช่นพิมพ์ตามหลายข้อความ) — ไม่นับซ้ำ
    const msgMs = new Date(msgAt).getTime();
    await admin.from("reply_stats").upsert({
      round_key: `${row.id}|${msgMs}`,
      email: by || null, page_id: row.page_id ?? null, page_name: row.page_name ?? null,
      conversation_id: row.id, customer_name: row.customer_name ?? null,
      msg_at: msgAt, replied_at: nowIso,
      response_ms: Math.max(0, new Date(nowIso).getTime() - msgMs),
    }, { onConflict: "round_key", ignoreDuplicates: true });
    if (opts.points && by) {
      await awardReplyPoints(admin, {
        staffEmail: by, conversationId: row.id, pageId: row.page_id ?? null, pageName: row.page_name ?? null,
        customerName: row.customer_name ?? null, source: row.source ?? null, msgAt, replyAt: nowIso, via: opts.via ?? null,
      });
    }
  } catch (_e) { /* เงียบไว้ */ }
}

// hash ข้อความ (ไว้ทำ cache คำแปล — ข้อความเดิม = ใช้คำแปลเดิม ไม่ต้องแปลซ้ำ)
function hashText(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

// PWA/แท็บเก่าบางเครื่องอาจยังส่ง preview รุ่นเดิมที่ฝัง "↪ [รูปภาพ]" ไว้ใน approved_text
// กรองที่ server อีกชั้น เพื่อไม่ให้ข้อความเทียมนี้หลุดไปหาลูกค้า แม้ client ยังไม่ได้ refresh
function stripLegacyMediaReplyPrefix(value: string): string {
  return String(value || "").replace(/^↪\s*\[(?:รูปภาพ|วิดีโอ|เสียง|ไฟล์แนบ|สติกเกอร์)\]\s*\r?\n/i, "").trim();
}

// ทางถอยเมื่อทำ native reply ไม่ได้ (mid เก่า/ถูกลบ, ตอบใต้คอมเมนต์) — ส่งบริบทเป็นข้อความย่อแทน
// จำกัดเฉพาะส่วนอ้างอิงไม่เกิน 320 ตัวอักษร และไม่สร้างข้อความ [รูปภาพ] เทียม
function composeCustomerReplyText(replyText: string, replyToText: string, replyToImg: string): string {
  const answer = String(replyText || "").trim();
  const quote = String(replyToText || "").replace(/\s+/g, " ").trim();
  const isMedia = !!replyToImg || /^\[(?:รูปภาพ|วิดีโอ|เสียง|ไฟล์แนบ|สติกเกอร์)\]$/i.test(quote);
  if (!quote || isMedia) return answer;
  const prefix = "↩︎ “";
  const suffix = "”\n\n";
  const available = Math.min(320, 2000 - answer.length - prefix.length - suffix.length);
  if (available < 20) return answer;
  const excerpt = quote.length <= available ? quote : `${quote.slice(0, available - 1)}…`;
  return `${prefix}${excerpt}${suffix}${answer}`;
}

// Send API ทำ native reply ได้แล้ว โดย reply_to ต้องอยู่ "ระดับบนสุด" ของ body คู่กับ recipient/message
// ห้ามใส่ใน message เพราะ Meta ตอบ (#100) Invalid keys "reply_to" were found in param "message".
// ลูกค้าจะเห็นข้อความที่เราอ้างถึงลอยอยู่เหนือคำตอบ และกดเพื่อเลื่อนไปดูต้นฉบับได้ เหมือน quote ของ LINE
//
// mid ที่เก่าเกินไปหรือถูกลบแล้ว Meta จะปฏิเสธทั้งคำขอ ห้ามให้คำตอบหลุดหาย
// จึงถอยไปส่งแบบเดิม (ไม่มี reply_to แต่เติมข้อความอ้างอิงในเนื้อหา) ให้คำตอบถึงลูกค้าเสมอ
async function sendWithNativeReply(
  send: (message: any, extra: Record<string, unknown>) => Promise<any>,
  nativeText: string,
  quotedText: string,
  mid: string
) {
  if (!mid) {
    const res = await send({ text: quotedText }, {});
    return { ...res, _delivered_text: quotedText, _reply_mode: "text_quote" };
  }
  try {
    const res = await send({ text: nativeText }, { reply_to: { mid } });
    return { ...res, _delivered_text: nativeText, _reply_mode: "native" };
  } catch (e) {
    console.warn("[native reply ถูกปฏิเสธ ถอยไปใช้ข้อความอ้างอิง]", e instanceof Error ? e.message : e);
    const res = await send({ text: quotedText }, {});
    return { ...res, _delivered_text: quotedText, _reply_mode: "text_quote_fallback" };
  }
}

// คลังความรู้ต้องไม่เก็บข้อมูลระบุตัวลูกค้าที่หลุดมากับบทสนทนา
function redactKnowledgeText(value: string): string {
  return String(value || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[อีเมล]")
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, "[เบอร์/เลขบัญชี]")
    .replace(/https?:\/\/\S+/gi, "[ลิงก์]")
    .trim();
}

// prompt แปลข้อความลูกค้า → ไทย (โทน "คนเทรดทอง/ฟอเร็กซ์")
const TRANSLATE_SYS = `คุณคือล่ามของเพจธุรกิจ "เทรดทอง/ฟอเร็กซ์" แปลข้อความลูกค้าเป็น "ภาษาไทยแบบคนเทรดทองคุยกันจริง"
- แปลเอาความหมาย ไม่แปลตรงตัว อ่านลื่น เป็นภาษาพูด/แชท สุภาพเป็นกันเอง
- ใช้ศัพท์สายเทรดให้เป็นธรรมชาติเมื่อตรงบริบท (ทองคำ/XAUUSD, ลอต, จุด/pip, TP/SL, พอร์ต, มาร์จิน, รีเบต/คืนค่าคอม, โบรกเกอร์)
- ห้ามทับศัพท์คำทั่วไป (Halo/Hello→สวัสดี, iklan→โฆษณา, bot→บอท) คงชื่อแบรนด์/ลิงก์/ตัวเลข/โค้ดไว้ตามเดิม
- ถ้าเป็นคำถาม แปลเป็นประโยคคำถามไทยธรรมชาติ (ลงท้าย ไหม/หรือเปล่า/คะ/ครับ ตามบริบท)
พร้อมตรวจภาษา/ประเทศลูกค้า (เอเชียตะวันออกเฉียงใต้: ลาว เวียดนาม มาเลเซีย ฟิลิปปินส์ อินโดนีเซีย ไทย)
- ต้องแปลทุกข้อความในรายการ รวมข้อความภาษาลาวและข้อความที่ผสมอักษรลาวกับอังกฤษ ห้ามข้ามรายการ
อินพุตเป็นรายการข้อความ แต่ละอันมี i (คีย์) กับ t (ข้อความ) — ต้องส่ง i กลับให้ตรงเดิม
ตอบ JSON เท่านั้น: {"lang":"ชื่อภาษา (เช่น Lao, Vietnamese, Bahasa Indonesia, Tagalog, Bahasa Malaysia, Thai, English)","country":"ประเทศ(ภาษาไทย)","items":[{"i":"<คีย์เดิม>","th":"คำแปลไทยที่เป็นธรรมชาติ"}]}`;

// prompt สรุปบทสนทนา — กดเองจากปุ่มในหน้าตอบแชท ไม่ auto
const SUMMARIZE_SYS = `คุณคือแอดมินเพจ "เทรดทอง/ฟอเร็กซ์" สรุปบทสนทนากับลูกค้าให้เพื่อนแอดมินอ่านต่อได้เร็ว
- สรุปเป็นภาษาไทย กระชับ 3-5 ประโยค ครอบคลุม: ลูกค้าสนใจอะไร/ถามอะไร, สถานะล่าสุดของการคุย (รอลูกค้าตอบ/รอแอดมินตอบ/ปิดจบแล้ว), ข้อมูลสำคัญที่หลุดมา (เช่น เบอร์/Trade ID/งบที่พูดถึง) ถ้ามี
- ห้ามเดาข้อมูลที่ไม่มีในบทสนทนา ถ้าไม่มีข้อมูลด้านไหนให้ข้ามไปเลย ไม่ต้องเขียนว่า "ไม่มีข้อมูล"
ตอบ JSON เท่านั้น: {"summary":"ข้อความสรุป"}`;

// prompt แปลคำตอบแอดมิน (ไทย) → ภาษาลูกค้า โดยอิงภาษาจาก "ข้อความล่าสุดของลูกค้า"
const REPLY_SYS = `คุณคือแอดมินเพจ "เทรดทอง/ฟอเร็กซ์"
งาน: แปล admin_reply_th (คำตอบภาษาไทยของแอดมิน) เป็นภาษา known_lang ที่ระบบบันทึกไว้
- ให้ฟังเหมือนเทรดเดอร์เจ้าของภาษาพิมพ์เอง สุภาพเป็นกันเอง ใช้ศัพท์สายเทรดทอง/ฟอเร็กซ์ให้เป็นธรรมชาติ
- คงอิโมจิ ลิงก์ โค้ดพาร์ทเนอร์ ชื่อแบรนด์ ตัวเลข ไว้ตามเดิมเป๊ะ
- ถ้ามี known_lang ต้องใช้ภาษานั้นเสมอ ห้ามตรวจหรือเปลี่ยนภาษาจาก customer_last_message
- ใช้ customer_last_message เพื่อตรวจภาษาเฉพาะเมื่อ known_lang ว่างเท่านั้น; ถ้าไม่มีทั้งคู่ใช้ English
- ตอบเฉพาะข้อความที่จะส่งให้ลูกค้า ห้ามมีคำอธิบายอื่น
ตอบ JSON: {"lang":"ภาษาที่แปลไป","text":"คำแปล"}`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "content-type": "application/json" } });
  try {
    const body = await readJsonBody(req, 1024 * 1024);
    const action = String(body?.action || "");
    const auth = await authorizeRequest(req, { tab: ["inbox", "chat", "feed"] });
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    // คนตอบ = บัญชีที่ล็อกอินจริง (จาก token) ห้ามเชื่อ body.by ที่หน้าเว็บส่งมา — ใช้คิดแต้มโบนัส
    const actor = auth.permission?.email || "";

    // ---------- ดึง "ข้อความตอบกลับที่บันทึกไว้" (Saved Replies) ของเพจ ----------
    if (action === "saved_replies") {
      const pageId = body?.page_id ? String(body.page_id) : null;
      if (!pageId) throw new Error("ต้องส่ง page_id");
      // สิทธิ์ตอบแชทไม่ผูกกับเพจ — ใครเข้าหน้าตอบแชทได้ ก็ตอบได้ทุกเพจและทุก LINE OA
      const meta = await getMetaMessagingContext();
      if (!meta.token) throw new Error("ยังไม่ได้ตั้งค่า Meta access token");
      const pd = await getMetaPages(GRAPH_BASE, meta.token, { mustIncludePageId: pageId, cacheKey: meta.cacheKey });
      const pageTok = (pd?.data ?? []).find((p: any) => p.id === pageId)?.access_token;
      if (!pageTok) throw new Error("ไม่พบ access token ของเพจนี้ (เช็คสิทธิ์ pages_messaging)");
      let r = await fetchJson(`https://graph.facebook.com/${GRAPH_VERSION}/${pageId}/saved_message_responses?fields=id,title,message,image,is_enabled&limit=200&access_token=${pageTok}`);
      if (r?.error) r = await fetchJson(`https://graph.facebook.com/${GRAPH_VERSION}/${pageId}/saved_message_responses?fields=id,title,message&limit=200&access_token=${pageTok}`);
      if (r?.error) return json({ ok: false, error: r.error.message || "ดึงข้อความตอบกลับไม่ได้ (เพจอาจไม่รองรับ/ไม่มีสิทธิ์)" });
      const replies = (r?.data ?? []).map((x: any) => ({ id: x.id, title: x.title ?? null, message: x.message ?? "", image: x.image ?? null, enabled: x.is_enabled !== false })).filter((x: any) => x.message || x.title);
      return json({ ok: true, replies });
    }

    const id = body?.id ? String(body.id) : null;
    if (!id) throw new Error("ต้องส่ง id ของบทสนทนา");

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    // ส่ง LINE ช้า (> 3 วิ) หรือไม่สำเร็จ → จดลง activity_log ไว้ดูย้อนหลัง (ไม่มีทางอื่นเห็น log ฝั่ง edge)
    // ดูได้ด้วย: select created_at, email, event, detail from activity_log where event like 'line_push_%'
    const pushLine = async (token: string, to: string, messages: unknown[], retryKey?: string) => {
      let stats: LinePushStats | null = null;
      try {
        return await linePush(token, to, messages, retryKey, (s) => { stats = s; });
      } finally {
        const st = stats as LinePushStats | null;
        if (st && (!st.ok || st.ms > 3000)) {
          try {
            await admin.from("activity_log").insert({ email: actor || null, event: st.ok ? "line_push_slow" : "line_push_failed", detail: { id: String(body?.id || ""), ...st } });
          } catch { /* จดไม่ได้ไม่กระทบการส่ง */ }
        }
      }
    };
    // โมเดล AI เลือกใน _shared/claude.ts แล้ว (ตั้งแต่ย้ายไป Claude 10 ธ.ค. 69) — เดิมอ่าน settings ทุกคำขอเพื่อเลือกโมเดล OpenAI
    // ซึ่งไม่ได้ใช้แล้ว ตัดออกให้การส่งไม่ต้องรอฐานข้อมูลอีกรอบ (14 ธ.ค. 69)
    const model = "";

    // อ่านแชท + กติกาเพจพร้อมกัน (สองคำขอไม่ขึ้นต่อกัน) แทนการรอทีละอัน
    const [{ data: row }, pageRules] = await Promise.all([
      admin.from("chat_customers").select("id, page_id, page_name, psid, transcript, cust_lang, country, customer_name, profile_pic, unread, source, last_user_text, last_message_at, comment_post_id, comment_permalink, entry_ad_id, comment_ad_name, comment_from_id").eq("id", id).maybeSingle(),
      loadChatPageRules(admin),
    ]);
    if (!row) throw new Error("ไม่พบบทสนทนา");
    // สิทธิ์ตอบแชทไม่ผูกกับเพจ — ใครเข้าหน้าตอบแชทได้ ก็ตอบได้ทุกเพจและทุก LINE OA
    // ยกเว้นเพจที่จำกัดคนเห็น (chat_viewers) และเพจดูอย่างเดียว (chat_read_only) — ดู _shared/chat-pages.ts
    if (!canSeeChatPage(pageRules, row.page_id, auth.permission?.email ?? null)) return json({ ok: false, error: "ไม่มีสิทธิ์ดูแชทเพจนี้" }, 403);
    if (isReadOnlyChatPage(pageRules, row.page_id) && !["translate", "summarize", "profile"].includes(action)) {
      return json({ ok: false, error: READ_ONLY_ERROR }, 403);
    }
    const transcript = Array.isArray(row.transcript) ? row.transcript : [];
    // แชท Telegram ที่จำกัดคนเห็น ไม่จดลงสถิติ/คลังคำถามที่ทั้งทีมอ่านได้
    const privateChat = isPrivateTelegramPage(pageRules, row.page_id);
    const sendTelegram = async (replyTo: string, send: (t: TelegramTarget) => Promise<string>) => {
      try { return { message_id: await send(await telegramTarget(admin, row, replyTo)), _delivery_mode: "telegram" }; }
      catch (e) { throw new Error(telegramErrorTh(e)); }
    };

    // The browser may have lost our HTTP response after the transcript was saved.
    const retryKey = row.source === "line" && typeof body.line_retry_key === "string" ? body.line_retry_key : null;
    if (retryKey && (action === "send" || action === "send_attachment")) {
      const prior = transcript.find((m: any) => m.w === "p" && m.line_retry_key === retryKey && m.by === actor);
      if (prior) return json({ ok: true, message_id: prior.mid, sent_text: prior.t, img: prior.img || null,
        lang: prior.sent_lang || row.cust_lang || "Thai", quote_token: prior.quote_token || null, via: "line", delivery_mode: "line_push",
        reply_to_mid: prior.reply_to_mid, reply_to_at: prior.reply_to_at, reply_to_text: prior.reply_to_text, reply_to_img: prior.reply_to_img });
    }

    // ---------- แปลข้อความลูกค้าเป็นไทย + ตรวจภาษา/ประเทศ ----------
    if (action === "translate") {
      // แปลทั้งสองฝั่ง: ฝั่งลูกค้า (เข้าใจว่าลูกค้าพูดอะไร) + ฝั่งเพจ (ย้อนดูว่าแอดมินตอบอะไรไป)
      // ข้อความฝั่งเพจที่ส่งจากแอปเรามี th (ต้นฉบับไทย) ติดมาอยู่แล้ว → ข้ามไปเลย ไม่ต้องเสียโทเคนแปล
      const allMsgs = transcript
        .map((m: any, i: number) => ({ i, w: m.w, t: String(m.t || ""), th: typeof m.th === "string" ? m.th : null }))
        .filter((m: any) => m.t.trim())
        .map((m: any) => ({ ...m, h: hashText(m.t) }));
      const userMsgs = allMsgs.filter((m: any) => m.w === "u" && m.t !== START_LABEL);
      if (!allMsgs.length) return json({ ok: true, translations: {}, lang: row.cust_lang || null, country: row.country || null });

      // ตรวจภาษา "รายข้อความ": ข้อความไทยไม่แปล, ที่มี th ติดมาแล้วก็ไม่แปล (ประหยัดโทเคน)
      const needTranslate = allMsgs.filter((m: any) => !m.th && !isMostlyThai(m.t));

      // ดึงคำแปลที่เคยแปลไว้จาก cache — cache ใช้ hash ของ "ตัวข้อความ" จึงใช้ร่วมกันได้ทั้งสองฝั่ง
      const hashes = [...new Set(needTranslate.map((m: any) => m.h))];
      const cacheMap: Record<string, string> = {};
      if (hashes.length) {
        const { data: cachedRows } = await admin.from("chat_translations").select("hash, th").in("hash", hashes);
        // แคชเก่าบางรายการเคยเก็บภาษาปลายทางซ้ำไว้ในช่อง th ทำให้ใต้ธงไทยยังเป็นภาษาต่างประเทศ
        // รับเฉพาะค่าที่เป็นภาษาไทยจริง รายการเสียจะกลายเป็น miss และถูก AI แปล/เขียนทับใหม่
        for (const c of cachedRows ?? []) {
          const translated = String(c?.th || "").trim();
          if (translated && isMostlyThai(translated)) cacheMap[c.hash] = translated;
        }
      }

      let lang = knownLang(row.cust_lang), country = row.country || null;
      const misses = needTranslate.filter((m: any) => !(m.h in cacheMap));
      if (misses.length) {
        // แปลเฉพาะข้อความใหม่ (ตัดซ้ำด้วย hash) — ส่ง hash เป็นคีย์ให้ AI คืนกลับ
        // แบ่งเป็นชุดย่อยเพื่อไม่ให้ JSON ถูกตัดเมื่อ transcript ยาว ซึ่งเดิมทำให้คำแปลทั้งแชทหาย
        const uniq = [...new Map(misses.map((m: any) => [m.h, m])).values()];
        const batches: any[][] = [];
        let batch: any[] = [], chars = 0;
        for (const m of uniq) {
          const size = m.t.length;
          if (batch.length && (batch.length >= 10 || chars + size > 3500)) {
            batches.push(batch); batch = []; chars = 0;
          }
          batch.push(m); chars += size;
        }
        if (batch.length) batches.push(batch);
        for (const part of batches) {
          // แปลให้แอดมินอ่าน (ภายใน) — low พอ และนี่คือตัวที่เรียกบ่อยสุดในระบบ
          const out = await openaiJson(model, TRANSLATE_SYS, JSON.stringify({ messages: part.map((m: any) => ({ i: m.h, t: m.t })) }), { effort: "low", model: CLAUDE_TRANSLATE_MODEL });
          for (const it of (out?.items || [])) { const k = String(it?.i ?? ""); if (k) cacheMap[k] = String(it.th || ""); }
          // ภาษา/ประเทศ = ของ "ลูกค้า" เท่านั้น — batch หลังสุดที่มีข้อความลูกค้าจะตรงกับข้อความล่าสุดกว่า
          if (part.some((m: any) => m.w === "u")) {
            lang = knownLang(out?.lang) || lang;
            country = out?.country ? String(out.country) : country;
          }
        }
        const toStore = uniq.map((m: any) => ({ hash: m.h, th: cacheMap[m.h] || "", lang })).filter((x: any) => x.th);
        if (toStore.length) await admin.from("chat_translations").upsert(toStore, { onConflict: "hash" });
      }

      // แมป "hash ของข้อความ" → คำแปล (ไม่ใช้ index เพราะ transcript ฝั่งหน้าเว็บ/DB ยาวไม่เท่ากัน index เลื่อน แปลผิดข้อความ)
      // frontend จะ hash ตัวข้อความเองแล้ว lookup — ตรงตัวเสมอ ไม่ขึ้นกับตำแหน่ง
      const translations: Record<string, string> = {};
      for (const m of allMsgs) {
        if (m.th) { translations[m.h] = m.th; continue; }
        if (!isMostlyThai(m.t) && cacheMap[m.h]) translations[m.h] = cacheMap[m.h];
      }
      // ภาษาที่แสดง = ภาษาของ "ข้อความล่าสุด" ของลูกค้า
      // Lao/Thai ตรวจจากตัวอักษรโดยตรง เพื่อไม่ให้ภาษาเก่าค้างเมื่อคำแปลทั้งหมดมาจาก cache
      const latest = userMsgs[userMsgs.length - 1];
      const latestIsThai = !!latest && isMostlyThai(latest.t);
      const latestIsLao = !!latest && isMostlyLao(latest.t);
      const dispLang = latestIsThai ? "Thai" : latestIsLao ? "Lao" : (lang || null);
      const dispCountry = latestIsThai ? (row.country || "ไทย") : latestIsLao ? "ลาว" : country;
      await admin.from("chat_customers").update({ cust_lang: dispLang, country: dispCountry, updated_at: new Date().toISOString() }).eq("id", id);
      return json({ ok: true, translations, lang: dispLang, country: dispCountry, translated: misses.length });
    }

    // ---------- สรุปบทสนทนา (กดเอง จากปุ่มในหน้าตอบแชท) ----------
    if (action === "summarize") {
      if (!transcript.length) throw new Error("ยังไม่มีข้อความในบทสนทนานี้");
      // ส่งเฉพาะ 60 ข้อความล่าสุดพอ กันพร้อมท์ยาวเกินกับแชทเก่าที่คุยมานาน
      const recent = transcript.slice(-60).map((m: any) => ({
        who: m.w === "u" ? "ลูกค้า" : "แอดมิน",
        text: String(m.th || m.t || (m.img ? "[รูปภาพ/ไฟล์แนบ]" : "")).trim(),
      })).filter((m: any) => m.text);
      if (!recent.length) throw new Error("ไม่มีข้อความตัวอักษรให้สรุป");
      // สรุปบทสนทนาให้แอดมินอ่าน (ภายใน) — low + จำกัด token เพราะสรุปแค่ 3-5 ประโยค
      const out = await openaiJson(model, SUMMARIZE_SYS, JSON.stringify({
        customer_name: row.customer_name || null,
        messages: recent,
      }), { effort: "low", maxTokens: 1200 });
      const summary = String(out?.summary || "").trim();
      if (!summary) throw new Error("สรุปไม่สำเร็จ ลองใหม่อีกครั้ง");
      const nowIso = new Date().toISOString();
      await admin.from("chat_customers").update({ ai_summary: summary, ai_summary_at: nowIso }).eq("id", id);
      return json({ ok: true, summary, summarized_at: nowIso });
    }

    // ---------- แปลคำตอบไทย → ภาษาลูกค้า แล้วส่งเข้า Messenger ----------
    if (action === "preview" || action === "send") {
      const textTh = String(body?.text_th || "").trim();
      if (!textTh) throw new Error("ยังไม่มีข้อความจะส่ง");
      const isInstagramComment = id.startsWith("igc_");
      const isComment = id.startsWith("fbc_") || isInstagramComment || row.source === "comment";
      const commentReplyMode = isComment && body?.comment_reply_mode === "private" ? "private" : "public";
      // คอมเมนต์ที่ยังไม่เคยเข้า Messenger = ยังไม่มี PSID จริง — จะส่งผ่าน Private Reply แทน (ไม่ต้องมี PSID)
      if (!row.psid && !isComment) throw new Error("บทสนทนานี้ไม่มี PSID ส่งไม่ได้");

      // ภาษาปลายทางต้องตรงกับค่าที่แสดงบนหัวแชท (cust_lang) — ห้ามตรวจใหม่จากข้อความล่าสุดแล้วขัดกัน
      // force_lang = แอดมินเลือกเอง มีลำดับสูงสุด; ถ้ายังไม่มี cust_lang จริง ๆ จึงค่อย fallback ตรวจข้อความล่าสุด
      const forceLang = body?.force_lang ? String(body.force_lang).trim() : null;
      const detectedLang = knownLang(row.cust_lang);
      const lastUser = [...transcript].reverse().find((m: any) => m.w === "u");
      // ลูกค้า Telegram กดแค่ START ยังไม่ได้พิมพ์ → อังกฤษ ตามข้อความต้อนรับของบอท
      const targetLang = forceLang || detectedLang || (lastUser?.t === START_LABEL ? "English" : null);
      const lastUserText = lastUser ? String(lastUser.t || "") : "";
      // เก็บบริบทการตอบกลับไว้ใน transcript ของแอป แยกจากข้อความที่ส่งจริง
      // เพราะ Meta Send API ไม่รองรับการสร้าง native inline reply และข้อความมีเพดาน 2,000 ตัวอักษร
      const replyToText = String(body?.reply_to_text ?? body?.reply_to ?? "").trim();
      const replyToMid = String(body?.reply_to_mid || "").trim();
      const replyToImg = String(body?.reply_to_img || "").trim();
      const replyToAt = String(body?.reply_to_at || "").trim();
      const replyToQuoteToken = String(body?.reply_to_quote_token || "").trim();
      const approvedText = action === "send" && body?.approved_text ? String(body.approved_text).trim() : "";
      let replyText: string, lang: string;
      if (approvedText) {
        replyText = stripLegacyMediaReplyPrefix(approvedText);
        if (!replyText) throw new Error("ยังไม่มีข้อความจะส่ง");
        lang = body?.approved_lang ? String(body.approved_lang) : (targetLang || "Thai");
      } else if (targetLang === "Thai" || (!targetLang && (row.source === "line" || isMostlyThai(lastUserText)))) {
        // LINE OA แปลได้เหมือนช่องทางอื่นแล้ว (10 ธ.ค. 69) — แปลเมื่อแอดมินเลือกภาษาเอง หรือหัวแชทตรวจได้ว่าไม่ใช่ไทย
        // แต่ LINE ที่ยังไม่รู้ภาษา (ไม่มี cust_lang) = ส่งไทยเสมอ ห้ามเดาจากสัดส่วนอักษรของข้อความล่าสุด
        // เพราะลูกค้า LINE เกือบทั้งหมดเป็นคนไทย ข้อความที่มีเลข/อีเมล/คำอังกฤษปนจะหลุด isMostlyThai แล้วโดนแปลผิด
        // ภาษาที่บันทึกไว้เป็นไทย (หรือยังไม่มีค่าและข้อความล่าสุดเป็นไทย) → ส่งไทยตรง ๆ
        replyText = textTh; lang = "Thai";
      } else {
        // เมื่อมีภาษาบนหัวแชท ส่งข้อความล่าสุดเป็นค่าว่างเพื่อไม่ให้ AI ตรวจใหม่แล้วเลือกคนละภาษา
        // ตั้งใจ "ไม่ลด" effort ที่นี่ — นี่คือข้อความที่ลูกค้าได้รับจริง แปลเพี้ยนคือเสียลูกค้า
        // (translate/summarize ที่เป็นงานภายในถูกลดเป็น low ไปแล้ว)
        const tr = await openaiJson(model, REPLY_SYS, JSON.stringify({
          customer_last_message: targetLang ? "" : lastUserText,
          known_lang: targetLang,
          admin_reply_th: textTh,
        }), { model: CLAUDE_TRANSLATE_MODEL });
        replyText = tr?.text ? String(tr.text) : textTh;
        lang = targetLang || (tr?.lang ? String(tr.lang) : "English");
      }
      // แอดมินเลือกภาษาเอง → จำไว้ที่บทสนทนา (อัปเดต cust_lang ให้ป้าย/รอบถัดไปตรง)
      if (forceLang) { try { await admin.from("chat_customers").update({ cust_lang: forceLang, updated_at: new Date().toISOString() }).eq("id", id); } catch { /* ไม่กระทบการส่ง */ } }
      // Preview แปลอย่างเดียว ยังไม่แตะ Meta/DB ผู้ใช้แก้ข้อความปลายทางและกดอนุมัติก่อนส่งจริง
      if (action === "preview") return json({ ok: true, preview_text: replyText, lang, source_text: textTh });

      // ช่องทางที่ทำ native quote ได้ ลูกค้าเห็นต้นฉบับที่เราอ้างถึงอยู่แล้ว จึงไม่ต้องเติมข้อความอ้างอิงซ้ำในเนื้อหา
      //   LINE                  -> quoteToken
      //   Messenger / Instagram -> message.reply_to.mid
      //   Telegram              -> reply_parameters.message_id
      const quotedText = composeCustomerReplyText(replyText, replyToText, replyToImg);
      const lineNative = row.source === "line" && !!replyToQuoteToken;
      // ตอบใต้คอมเมนต์ใช้ native reply ไม่ได้ — mid ที่ถืออยู่เป็น comment id ไม่ใช่ message id
      const metaNativeMid = !isComment && replyToMid ? replyToMid : "";
      const telegramNative = row.source === "telegram" && !!replyToMid;
      const outText = lineNative || telegramNative ? replyText : quotedText;

      // ส่งจริง
      let send: any, gotPsid: string | null = row.psid || null;
      if (row.source === "line") {
        const cfg = await getLineConfig();
        if (!cfg.accessToken) throw new Error("ยังไม่ได้ตั้งค่า LINE Channel access token");
        send = await pushLine(cfg.accessToken, row.psid, [{ type: "text", text: outText, ...(replyToQuoteToken ? { quoteToken: replyToQuoteToken } : {}) }], body.line_retry_key);
        send = { ...send, message_id: send?.sentMessages?.[0]?.id || null, quote_token: send?.sentMessages?.[0]?.quoteToken || null, _delivery_mode: "line_push" };
      } else if (row.source === "telegram") {
        send = await sendTelegram(replyToMid, (t) => sendTelegramText(t, outText));
      } else {
        // ช่องทาง Meta เท่านั้นจึงต้องดึง Page access token
        const meta = await getMetaMessagingContext();
        const pagesData = await getMetaPages(GRAPH_BASE, meta.token, {
          mustIncludePageId: row.page_id,
          mustIncludeInstagramForPageId: row.source === "instagram" || isInstagramComment ? row.page_id : undefined,
          cacheKey: meta.cacheKey,
        });
        const pageTok = (pagesData?.data ?? []).find((p: any) => p.id === row.page_id)?.access_token;
        const metaPage = (pagesData?.data ?? []).find((p: any) => p.id === row.page_id);
        const instagramId = row.source === "instagram" ? String(metaPage?.instagram_business_account?.id || "") : "";
        if (!pageTok) throw new Error("ไม่พบ access token ของเพจนี้ (เช็คสิทธิ์ pages_messaging)");
        if (row.source === "instagram" && !instagramId) throw new Error("ไม่พบบัญชี Instagram Business ที่เชื่อมกับเพจนี้");
        if (isInstagramComment && commentReplyMode === "public") {
        // Instagram comment moderation uses /{ig-comment-id}/replies.
        const commentId = id.replace(/^igc_/, "");
        const cr = await postSend(`${GRAPH_BASE}/${commentId}/replies?access_token=${pageTok}`, { message: outText });
        if (cr?.error) throw new Error(cr.error.error_user_msg || cr.error.message || "ตอบใต้คอมเมนต์ Instagram ไม่สำเร็จ (ตรวจสิทธิ์ instagram_manage_comments)");
        send = { message_id: cr?.id || null };
      } else if (isComment && commentReplyMode === "public") {
        // ตอบใต้คอมเมนต์โดยตรงเหมือน Facebook Page (ต้องมี pages_manage_engagement)
        // แท็ก @[user_id] นำหน้าเพื่อให้ขึ้นชื่อผู้คอมเมนต์เป็น mention สีน้ำเงิน เหมือนตอบผ่านเพจเองโดยตรง
        const commentId = id.replace(/^fbc_/, "");
        const tagged = row.comment_from_id ? `@[${row.comment_from_id}] ${outText}` : outText;
        const cr = await postSend(`${GRAPH_BASE}/${commentId}/comments?access_token=${pageTok}`, { message: tagged });
        if (cr?.error) throw new Error(cr.error.error_user_msg || cr.error.message || "ตอบใต้คอมเมนต์ไม่สำเร็จ (ตรวจสิทธิ์ pages_manage_engagement)");
        send = { message_id: cr?.id || null };
      } else if (!row.psid && isComment) {
        // Facebook Page Private Reply ต้องส่งผ่าน Send API โดยใช้ recipient.comment_id
        // (endpoint /{comment-id}/private_replies ใช้ไม่ได้กับ Facebook Page comment รูปแบบนี้)
        const commentId = id.replace(/^fbc_/, "");
        const pr = await postSend(`${GRAPH_BASE}/${row.page_id}/messages?access_token=${pageTok}`, {
          recipient: { comment_id: commentId },
          messaging_type: "RESPONSE",
          message: { text: outText },
        });
        if (pr?.error) throw new Error(pr.error.error_user_msg || pr.error.message || "ส่งข้อความส่วนตัว (private reply) ไม่สำเร็จ — คอมเมนต์อาจเก่าเกินกรอบเวลา หรือเคยตอบไปแล้ว");
        send = { message_id: pr?.id || pr?.message_id || null };
        gotPsid = pr?.recipient_id ? String(pr.recipient_id) : null;
        } else if (row.source === "instagram") {
          send = await sendWithNativeReply(
            (message, extra) => sendInstagramMessage(row.page_id, pageTok, row.psid, message, extra),
            replyText, quotedText, metaNativeMid
          );
        } else {
          // ส่งผ่าน Send API (RESPONSE ก่อน, เกิน 24 ชม.ค่อย fallback Human Agent)
          const lastCustomerAt = [...transcript].reverse().find((m: any) => m?.w === "u" && m?.at)?.at;
          const outsideResponseWindow = !!lastCustomerAt && Date.now() - new Date(lastCustomerAt).getTime() > 23.9 * 60 * 60 * 1000;
          send = await sendWithNativeReply(
            (message, extra) => sendMessage(row.page_id, pageTok, row.psid, message, GRAPH_VERSION, outsideResponseWindow, extra),
            replyText, quotedText, metaNativeMid
          );
        }
      }

      // ต่อ transcript ฝั่งเพจ + ปลดธง "ยังไม่ได้ตอบ"
      const nowIso = new Date().toISOString();
      // สถิติการตอบ: บันทึกก่อน append (transcript ตอนนี้คือสภาพ "กำลังรอ")
      const via = row.source === "line" || row.source === "telegram" ? row.source : isInstagramComment ? "instagram_comment_public" : isComment ? (commentReplyMode === "public" ? "comment_public" : "private_reply") : row.source === "instagram" ? "instagram" : "messenger";
      const statTask = privateChat ? Promise.resolve() : recordReplyStat(admin, row, actor, transcript, nowIso, { points: true, via });
      const statRuntime = (globalThis as any).EdgeRuntime;
      if (statRuntime?.waitUntil) statRuntime.waitUntil(statTask);
      const replyItem = {
        ...(retryKey ? { line_retry_key: retryKey, sent_lang: lang } : {}),
        w: "p", t: replyText, at: nowIso, by: actor, mid: send?.message_id || null, via,
        ...(replyToText ? { reply_to_text: replyToText.slice(0, 10_000) } : {}),
        ...(replyToMid ? { reply_to_mid: replyToMid } : {}),
        ...(replyToImg ? { reply_to_img: replyToImg } : {}),
        ...(replyToAt ? { reply_to_at: replyToAt } : {}),
        ...(send?.quote_token ? { quote_token: send.quote_token } : {}),
        ...(replyText !== textTh ? { th: textTh } : {}),
      };
      const newTranscript = [...transcript, replyItem];
      const updSend: Record<string, unknown> = { transcript: newTranscript, awaiting_reply: false, unread: false, read_at: nowIso, cust_lang: lang, last_reply_text: String(replyText || "").slice(0, 300), last_reply_by: actor, last_reply_at: nowIso, last_message_at: nowIso, updated_at: nowIso };
      let conversationId = id;
      let mergedIntoExisting = false;

      if (isComment && commentReplyMode === "private" && gotPsid) {
        // Meta คืน PSID หลัง Private Reply: ถ้าคนนี้เคยแชทกับเพจแล้ว ให้ต่อเข้าแชทเดิมแทนการสร้างห้องซ้ำ
        const { data: oldRows } = await admin.from("chat_customers")
          .select("id, transcript")
          .eq("page_id", row.page_id).eq("psid", gotPsid).neq("id", id)
          .not("id", "like", "fbc_%").or("source.is.null,source.neq.comment")
          .order("last_message_at", { ascending: false }).limit(1);
        const old = oldRows?.[0];
        if (old) {
          const oldTranscript = Array.isArray(old.transcript) ? old.transcript : [];
          const commentId = id.replace(/^fbc_/, "");
          const hasContext = oldTranscript.some((m: any) => m?.comment_id === commentId);
          const commentItem = {
            w: "u", t: `💬 คอมเมนต์: ${String(row.last_user_text || "").slice(0, 500)}`,
            at: row.last_message_at || nowIso, via: "comment", comment_id: commentId,
          };
          const mergedTranscript = [...oldTranscript, ...(hasContext ? [] : [commentItem]), replyItem].slice(-MAX_TRANSCRIPT_ITEMS);
          await admin.from("chat_customers").update({
            transcript: mergedTranscript,
            last_user_text: row.last_user_text || null,
            last_reply_text: replyText,
            last_reply_by: actor,
            last_reply_at: nowIso,
            last_message_at: nowIso,
            awaiting_reply: false, unread: false, updated_at: nowIso,
          }).eq("id", old.id);
          // เก็บคอมเมนต์ไว้ในแท็บความคิดเห็น แต่ไม่ promote เป็นห้องใหม่และไม่ผูก PSID ซ้ำ
          await admin.from("chat_customers").update({
            transcript: newTranscript, awaiting_reply: false, unread: false,
            comment_promoted_to_inbox: false, updated_at: nowIso,
          }).eq("id", id);
          conversationId = old.id;
          mergedIntoExisting = true;
        }
      }

      if (!mergedIntoExisting) {
        // ต่อ transcript ที่ฝั่งฐานข้อมูล (transcript || item) ไม่ใช่เขียนทับทั้งอาร์เรย์จากที่อ่านมา
        //
        // เดิมสองแอดมินที่กดส่งพร้อมกันจะอ่าน transcript สภาพเดียวกัน แล้วคนเขียนทีหลัง
        // ทับข้อความของคนแรกหายไป (ยืนยันจากข้อมูลจริง: ข้อความที่หายกลับมาทาง echo
        // ของ Meta โดยไม่มีชื่อคนตอบ จึงขึ้นว่า "ตอบจากเพจ")
        const { error: appendErr } = await admin.rpc("app_append_page_messages", {
          p_id: id,
          p_items: [replyItem],
          p_reply_text: String(replyText || "").slice(0, 300),
          p_reply_by: actor,
          p_at: nowIso,
          p_lang: lang || null,
        });
        // ถ้า RPC ล้ม (เช่นยังไม่ได้ apply migration) ถอยไปใช้วิธีเดิม ดีกว่าตอบแล้วไม่ถูกบันทึก
        if (appendErr) await admin.from("chat_customers").update(updSend).eq("id", id);
        // คอลัมน์ที่ RPC ไม่ได้แตะ — อัปเดตแยกเฉพาะตอนที่มีค่าจริง
        const extra: Record<string, unknown> = {};
        if (gotPsid && !row.psid) extra.psid = gotPsid;     // ไม่มีแชทเดิม → ใช้แถวนี้เป็นห้อง Messenger ใหม่
        if (isComment && commentReplyMode === "private") extra.comment_promoted_to_inbox = true;
        if (Object.keys(extra).length) {
          await admin.from("chat_customers").update({ ...extra, updated_at: nowIso }).eq("id", id);
        }
      }
      // สร้างคู่คำถาม/คำตอบเป็น candidate เท่านั้น (ยังค้นไม่เจอจนกว่าแอดมินอนุมัติ)
      // เก็บเฉพาะช่วงคำถามล่าสุด ไม่คัดลอกประวัติทั้งห้อง และตัด PII ก่อนบันทึก
      const recentQuestions: string[] = [];
      for (let i = transcript.length - 1; i >= 0 && recentQuestions.length < 3; i--) {
        const m = transcript[i];
        if (m?.w === "p") break;
        if (m?.w === "u" && String(m?.t || "").trim()) recentQuestions.unshift(String(m.t));
      }
      const knowledgeQuestion = redactKnowledgeText(recentQuestions.join("\n"));
      const knowledgeAnswer = redactKnowledgeText(textTh);
      if (!privateChat && knowledgeQuestion.length >= 3 && knowledgeAnswer.length >= 4) {
        const sourceKey = `${conversationId}:${send?.message_id || hashText(`${nowIso}|${knowledgeQuestion}|${knowledgeAnswer}`)}`;
        const saveCandidate = admin.from("knowledge_qa").upsert({
          source_key: sourceKey, page_id: row.page_id, source: row.source || "messenger",
          source_chat_id: conversationId, question: knowledgeQuestion, answer: knowledgeAnswer,
          language: lang || row.cust_lang || null, status: "pending", created_by: actor || null,
          updated_at: nowIso,
        }, { onConflict: "source_key", ignoreDuplicates: true });
        if (statRuntime?.waitUntil) statRuntime.waitUntil(saveCandidate); else await saveCandidate;
      }
      // แถวนี้ถูกตั้ง unread/awaiting_reply = false ไปแล้วตอนบันทึกข้อความ · ที่เหลือคือแถวซ้ำของลูกค้าคนเดียวกัน ไม่ต้องรอ
      if (!isComment) inBackground(clearRelatedUnread(admin, { ...row, id: conversationId, psid: gotPsid || row.psid }, nowIso, true), "clear unread");
      await syncPushState(conversationId);
      return json({ ok: true, sent_text: replyText, delivered_text: send?._delivered_text || outText, reply_mode: send?._reply_mode || null, lang, message_id: send?.message_id || null, quote_token: send?.quote_token || null, via, delivery_mode: send?._delivery_mode || null, conversation_id: conversationId, merged_into_existing: mergedIntoExisting, reply_to_text: replyToText || null, reply_to_mid: replyToMid || null, reply_to_img: replyToImg || null, reply_to_at: replyToAt || null });
    }

    // ---------- ดึงรูปโปรไฟล์ลูกค้า (เก็บไว้ใช้ในลิสต์) ----------
    if (action === "profile") {
      if (!row.psid) return json({ ok: true, profile_pic: row.profile_pic || null });
      // เฉพาะ IG เท่านั้น — FB ปิด User Profile API แล้ว (GET /{psid}?fields=profile_pic คืน error 100/33) ยิงไปก็เปล่า
      if (row.source !== "instagram") return json({ ok: true, profile_pic: row.profile_pic || null });
      const meta = await getMetaMessagingContext();
      const pd = await getMetaPages(GRAPH_BASE, meta.token, {
        mustIncludePageId: row.page_id,
        mustIncludeInstagramForPageId: row.source === "instagram" ? row.page_id : undefined,
        cacheKey: meta.cacheKey,
      });
      const pageTok = (pd?.data ?? []).find((p: any) => p.id === row.page_id)?.access_token;
      if (!pageTok) return json({ ok: true, profile_pic: row.profile_pic || null });
      const prof = await fetchJson(`https://graph.facebook.com/${GRAPH_VERSION}/${row.psid}?fields=name,username,profile_pic&access_token=${pageTok}`);
      const pic = prof?.profile_pic || null;
      const upd: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (pic) upd.profile_pic = pic;
      if (prof?.name && !row.customer_name) upd.customer_name = prof.name;
      await admin.from("chat_customers").update(upd).eq("id", id);
      return json({ ok: true, profile_pic: pic, name: prof?.name || null });
    }

    // ---------- ส่งไฟล์/รูปภาพ/วิดีโอเข้า Messenger/IG/LINE/Telegram (รับเป็น URL ที่อัปโหลดไว้แล้ว) ----------
    if (action === "send_attachment") {
      if (!row.psid) throw new Error("บทสนทนานี้ไม่มี PSID ส่งไม่ได้");
      const url = String(body?.url || "");
      const type = ["image", "video", "audio", "file"].includes(String(body?.type)) ? String(body.type) : "file";
      const filename = String(body?.filename || "");
      if (!url) throw new Error("ไม่มีไฟล์");
      let send: any;
      if (row.source === "line") {
        if (!['image', 'video', 'audio'].includes(type)) throw new Error("LINE OA รองรับการส่งรูป วิดีโอ และเสียงจากแอปนี้ แต่ยังไม่รองรับไฟล์ทั่วไป");
        const cfg = await getLineConfig();
        if (!cfg.accessToken) throw new Error("ยังไม่ได้ตั้งค่า LINE Channel access token");
        const lineMessage = type === "image"
          ? { type: "image", originalContentUrl: url, previewImageUrl: url }
          : type === "video"
            // LINE ต้องการรูปตัวอย่าง (JPEG/PNG https) แยกจากไฟล์วิดีโอ — หน้าเว็บทำจากเฟรมแรกแล้วส่ง preview_url มา
            ? { type: "video", originalContentUrl: url, previewImageUrl: lineVideoPreview(body?.preview_url) }
            : { type: "audio", originalContentUrl: url, duration: Number(body?.duration || 1000) };
        send = await pushLine(cfg.accessToken, row.psid, [lineMessage], body.line_retry_key);
        send = { ...send, message_id: send?.sentMessages?.[0]?.id || null };
      } else if (row.source === "telegram") {
        send = await sendTelegram("", (t) => sendTelegramFile(t, { type, url, filename }, `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/`));
      } else {
        const meta = await getMetaMessagingContext();
        const pd = await getMetaPages(GRAPH_BASE, meta.token, {
          mustIncludePageId: row.page_id,
          mustIncludeInstagramForPageId: row.source === "instagram" ? row.page_id : undefined,
          cacheKey: meta.cacheKey,
        });
        const metaPage = (pd?.data ?? []).find((p: any) => p.id === row.page_id);
        const pageTok = metaPage?.access_token;
        if (!pageTok) throw new Error("ไม่พบ access token ของเพจนี้");
        if (row.source === "instagram" && !metaPage?.instagram_business_account?.id) throw new Error("ไม่พบบัญชี Instagram Business ที่เชื่อมกับเพจนี้");
        const urlAttachment = { attachment: { type, payload: { url, is_reusable: false } } };
        if (row.source === "instagram") {
          send = await sendInstagramMessage(row.page_id, pageTok, row.psid, urlAttachment);
        } else {
          // Messenger: อัปไฟล์ขึ้น Meta เองก่อน (ดู _shared/meta-attachment.ts) — กันรูปไปถึงลูกค้าครึ่งเดียวเป็นสีเทา
          const attachmentStore = dbAttachmentStore(admin);
          const upload = async () => {
            try { return await uploadMetaAttachment({ pageId: row.page_id, pageTok, url, type, filename, graphBase: GRAPH_BASE, store: attachmentStore }); }
            catch (e1) {
              const m1 = String((e1 as Error)?.message || e1);
              // ลองซ้ำเฉพาะ "โหลดไม่ครบ" (มักเป็นชั่วคราวและเร็ว) — หมดเวลา/Meta ปฏิเสธ ลองซ้ำก็รอนานเท่าเดิมอีกรอบ
              // (เดิมลองซ้ำทุกกรณี รอได้ถึง ~3 นาทีจนเกินเวลาของ function → ขึ้น "Signal timed out.")
              if (!/ไม่ครบ|ไม่สมบูรณ์/.test(m1)) throw e1;
              console.warn("[attachment upload retry]", m1);
              return await uploadMetaAttachment({ pageId: row.page_id, pageTok, url, type, filename, graphBase: GRAPH_BASE, store: attachmentStore });
            }
          };
          let up: Awaited<ReturnType<typeof uploadMetaAttachment>> | null = null;
          try { up = await upload(); }
          catch (e) {
            const m = String((e as Error)?.message || e);
            // ไฟล์ต้นทางไม่ครบสองรอบติด = ห้ามส่ง URL ให้ Meta ไปดึงเอง (จะได้รูปเสียแบบเดิม) — ให้แอดมินกดใหม่
            if (/ไม่ครบ|ไม่สมบูรณ์/.test(m)) throw new Error(`ส่งรูปไม่สำเร็จ: ${m} — กดส่งใหม่อีกครั้ง`);
            // อัปขึ้น Meta ไม่ได้ด้วยเหตุอื่น (สิทธิ์/Meta ขัดข้อง) → ส่งแบบ URL เดิม การส่งต้องไม่พังเพราะทางใหม่
            console.warn("[attachment upload failed → send by url]", m);
          }
          const idAttachment = (id: string) => ({ attachment: { type, payload: { attachment_id: id } } });
          try {
            send = await sendMessage(row.page_id, pageTok, row.psid, up ? idAttachment(up.attachment_id) : urlAttachment, GRAPH_VERSION);
          } catch (e) {
            // หมดเวลา = ไม่รู้ว่าถึงลูกค้าหรือยัง ห้ามส่งซ้ำ · ลองใหม่เฉพาะ attachment_id ที่จำไว้ถูก Meta ปฏิเสธ
            if (!up?.cached || String((e as Error)?.message) === SLOW_SEND_HINT) throw e;
            // attachment_id ที่จำไว้อาจใช้ไม่ได้แล้ว — ลืมแล้วอัปใหม่หนึ่งรอบ
            await forgetAttachment(row.page_id, url, attachmentStore);
            up = await upload();
            send = await sendMessage(row.page_id, pageTok, row.psid, idAttachment(up.attachment_id), GRAPH_VERSION);
          }
          send = { ...send, _upload_mode: up ? (up.cached ? "attachment_id_cached" : "attachment_id") : "url" };
        }
      }
      const nowIso = new Date().toISOString();
      const label = type === "image" ? "[รูปภาพ]" : type === "video" ? "[วิดีโอ]" : type === "audio" ? "[เสียง]" : `[ไฟล์: ${filename || "attachment"}]`;
      // ส่งรูป/ไฟล์ก็นับเป็นคำตอบของรอบนั้น (ได้แต้มรอบละครั้งอยู่แล้ว ส่งรัว ๆ ก็ไม่ได้เพิ่ม)
      // ถ้าไม่นับ คนที่ตอบด้วยรูปก่อนแล้วค่อยพิมพ์จะเสียแต้มทั้งรอบ เพราะรูปปิดรอบไปแล้ว
      const statTask = privateChat ? Promise.resolve() : recordReplyStat(admin, row, actor, transcript, nowIso, { points: true, via: "attachment" }); // ก่อน append
      const statRuntime = (globalThis as any).EdgeRuntime;
      if (statRuntime?.waitUntil) statRuntime.waitUntil(statTask); else await statTask;
      const item: Record<string, unknown> = { ...(retryKey ? { line_retry_key: retryKey } : {}), w: "p", t: label, at: nowIso, by: actor, mid: send?.message_id || null, via: ["line", "instagram", "telegram"].includes(row.source) ? row.source : "messenger" };
      if (type === "image" || type === "video") item.img = url;   // เก็บ URL ไว้แสดงรูปในแชท
      // ต่อท้าย transcript ที่ฝั่งฐานข้อมูล (เหมือนส่งข้อความ) แทนส่งทั้งก้อนกลับไปเขียนทับ — เร็วกว่าและไม่ทับข้อความที่เข้ามาระหว่างส่ง
      const { error: appendErr } = await admin.rpc("app_append_page_messages", {
        p_id: id, p_items: [item], p_reply_text: label, p_reply_by: actor, p_at: nowIso, p_lang: null,
      });
      if (appendErr) {
        const newTr = [...transcript, item];
        await admin.from("chat_customers").update({ transcript: newTr, awaiting_reply: false, unread: false, read_at: nowIso, last_reply_text: label, last_reply_by: actor, last_reply_at: nowIso, last_message_at: nowIso, updated_at: nowIso }).eq("id", id);
      }
      inBackground(clearRelatedUnread(admin, row, nowIso, true), "clear unread");
      await syncPushState(id);
      return json({ ok: true, type, img: (type === "image" || type === "video") ? url : null, message_id: send?.message_id || null, upload_mode: send?._upload_mode || null });
    }

    // ---------- แจ้ง Meta ว่าเพจ "อ่านแล้ว" (mark_seen) — ให้สถานะตรงกับกล่องข้อความเพจ ----------
    if (action === "mark_seen") {
      // read_at = เวลาอ่านในแอป — sync/read_status จะไม่ทับกลับเป็น unread ถ้าไม่มีข้อความใหม่กว่านี้
      const nowIso = new Date().toISOString();
      const clearedIds = await clearRelatedUnread(admin, row, nowIso);
      // แถวที่เคยถูกล้าง unread จากเส้นทางอื่น (echo ของเพจ / รอบ sync) จะไม่มี read_at
      // ซึ่งทำให้ read_status/sync มองว่า "ยังไม่รู้ว่าอ่านหรือยัง" แล้วดันกลับมาเป็นยังไม่อ่าน
      // เปิดอ่านในแอปคือหลักฐานการอ่านที่แน่นอนที่สุด → ประทับเวลาอ่านให้ทุกครั้ง
      if (!clearedIds.length) {
        await admin.from("chat_customers").update({ read_at: nowIso, updated_at: nowIso }).eq("id", id).is("read_at", null);
      }
      if (row.source === "line") {
        const lastReadToken = [...transcript].reverse().find((m: any) => m?.w === "u" && m?.mark_as_read_token)?.mark_as_read_token;
        if (lastReadToken) {
          try {
            const cfg = await getLineConfig();
            if (cfg.accessToken) await lineApi("/v2/bot/chat/markAsRead", cfg.accessToken, {
              method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ markAsReadToken: lastReadToken }),
            });
          } catch (_e) { /* อ่านในแอปสำเร็จแม้ LINE mark-as-read ชั่วคราวล้ม */ }
        }
      }
      if (row.source === "telegram" && (row.unread || body?.was_unread === true)) {
        const lastMid = [...transcript].reverse().find((m: any) => m?.w === "u" && m?.mid)?.mid;
        if (lastMid) inBackground(markTelegramRead(admin, row, lastMid), "telegram read");
      }
      // was_unread = หน้าเว็บเพิ่งเขียน unread=false ลงฐานข้อมูลเองก่อนเรียกมา (กันจุดแดงเด้งกลับตอน poll)
      // ถ้าเช็คแค่ row.unread จะกลายเป็นไม่เคยแจ้ง Meta เลย ทำให้กล่องข้อความเพจยังขึ้นว่ายังไม่อ่าน
      if ((row.unread || body?.was_unread === true) && row.psid && row.source !== "line" && row.source !== "telegram") {
        const meta = await getMetaMessagingContext();
        const pd = await getMetaPages(GRAPH_BASE, meta.token, { mustIncludePageId: row.page_id, cacheKey: meta.cacheKey });
        const pageTok = (pd?.data ?? []).find((p: any) => p.id === row.page_id)?.access_token;
        if (pageTok) {
          await fetchJson(`${GRAPH_BASE}/${row.page_id}/messages?access_token=${pageTok}`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ recipient: { id: row.psid }, sender_action: "mark_seen" }),
          });
        }
      }
      await syncPushState(id);
      return json({ ok: true, cleared: clearedIds.length });
    }

    throw new Error("action ไม่ถูกต้อง (translate | preview | send | send_attachment | profile | saved_replies | mark_seen | summarize)");
  } catch (err) {
    return json({ ok: false, error: String(err instanceof Error ? err.message : err) }, 200);
  }
});
