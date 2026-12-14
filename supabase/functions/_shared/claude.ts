import Anthropic from "npm:@anthropic-ai/sdk@1.18.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// ตัวเรียก Claude (Anthropic) กลางของทั้งระบบ — งาน AI ข้อความทุกตัวเรียกผ่านไฟล์นี้ (10 ธ.ค. 69 ย้ายจาก OpenAI)
// ยกเว้นการสร้างภาพใน generate-ad-content ที่ยังใช้ OpenAI เพราะ Claude สร้างภาพไม่ได้
//
// คีย์: ตาราง app_secrets (key = anthropic_api_key) ก่อน แล้วค่อย secret ANTHROPIC_API_KEY ของ Supabase
// โมเดล: CLAUDE_MODEL (secret) ถ้าไม่ตั้ง = claude-opus-5-5
//   Opus 5.5 คิดก่อนตอบเสมอ (ปิดไม่ได้) — คุมความลึก/ความเร็ว/ค่าใช้จ่ายด้วย effort แทน
//   งานถี่ ๆ (แปล/สรุป/คัดข้อมูล) ใช้ "low" · งานที่ลูกค้าเห็นหรือวิเคราะห์ลึกใช้ "medium" ขึ้นไป

export const CLAUDE_MODEL = Deno.env.get("CLAUDE_MODEL") || "claude-opus-5-5";
// งานแปลภาษา (ยิงบ่อยสุดในระบบ) ใช้ Haiku พอ — Danai สั่ง 10 ธ.ค. 69 · เปลี่ยนได้ด้วย secret CLAUDE_TRANSLATE_MODEL
export const CLAUDE_TRANSLATE_MODEL = Deno.env.get("CLAUDE_TRANSLATE_MODEL") || "claude-haiku-5-5";
// ปุ่ม "AI ร่างคำตอบ" ในหน้าตอบแชทใช้ Sonnet พอ — Danai สั่ง 10 ธ.ค. 69 · เปลี่ยนได้ด้วย secret CLAUDE_DRAFT_MODEL
export const CLAUDE_DRAFT_MODEL = Deno.env.get("CLAUDE_DRAFT_MODEL") || "claude-sonnet-5-5";
// ระบบติดตาม OTN (ร่างข้อความติดตาม + วิเคราะห์ความรู้สึก) ใช้ Sonnet — Danai สั่ง 10 ธ.ค. 69 · secret CLAUDE_OTN_MODEL
export const CLAUDE_OTN_MODEL = Deno.env.get("CLAUDE_OTN_MODEL") || "claude-sonnet-5-5";
// คัดกรองความสนใจลูกค้าจากแชท (cron ทุก 10 นาที) ใช้ Haiku — Danai เลือก 14 ธ.ค. 69 · secret CLAUDE_SCREEN_MODEL
export const CLAUDE_SCREEN_MODEL = Deno.env.get("CLAUDE_SCREEN_MODEL") || "claude-haiku-5-5";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

let cachedKey: { v: string; at: number } | null = null;

export async function getAnthropicKey(): Promise<string> {
  if (cachedKey && Date.now() - cachedKey.at < 60_000) return cachedKey.v;
  let v = "";
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data } = await admin.from("app_secrets").select("value").eq("key", "anthropic_api_key").maybeSingle();
    v = String(data?.value || "").trim();
  } catch { /* อ่านตารางไม่ได้ → ใช้ env */ }
  v = v || Deno.env.get("ANTHROPIC_API_KEY") || "";
  cachedKey = { v, at: Date.now() };
  return v;
}

// error ที่ผู้ใช้อ่านรู้เรื่อง · retryable = ลองใหม่ภายหลังอาจหาย (SDK ลองซ้ำให้แล้ว 2 รอบ)
export class ClaudeError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status = 0, retryable = false) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

function toClaudeError(e: unknown): ClaudeError {
  if (e instanceof ClaudeError) return e;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    // 12 ธ.ค. 69 คีย์หมดอายุ (ตั้งวันหมดอายุไว้ใน Console) แต่ข้อความเดิมไม่บอกสาเหตุ เลยต้องไล่หานาน
    // → แนบเหตุผลจาก Anthropic มาด้วย และชี้ให้ไปดูสถานะคีย์ใน Console ก่อน
    // deno-lint-ignore no-explicit-any
    const why = String((e as any)?.error?.error?.message || "").slice(0, 120);
    const head = /expire/i.test(why) ? "คีย์ Claude (Anthropic) หมดอายุแล้ว" : `คีย์ Claude (Anthropic) ใช้ไม่ได้ (${e.status}${why ? `: ${why}` : ""})`;
    return new ClaudeError(`${head} — ดูสถานะคีย์ที่ platform.claude.com/keys (Expired/ถูกปิด?) แล้วใส่คีย์ใหม่ที่ secret ANTHROPIC_API_KEY ของ Supabase`, e.status, false);
  }
  if (e instanceof Anthropic.RateLimitError) return new ClaudeError("Claude ถูกเรียกถี่เกินไป ลองใหม่อีกครั้งในไม่กี่วินาที", 429, true);
  if (e instanceof Anthropic.BadRequestError) {
    const msg = String(e.message || "");
    if (/credit|billing|balance/i.test(msg)) {
      return new ClaudeError("เครดิต Claude หมด — เจ้าของระบบต้องเติมเครดิตที่ platform.claude.com → Billing", 400, false);
    }
    return new ClaudeError(`Claude ตอบ 400: ${msg.slice(0, 200)}`, 400, false);
  }
  if (e instanceof Anthropic.APIConnectionTimeoutError) return new ClaudeError("Claude ตอบช้าเกินไป ลองใหม่อีกครั้ง", 504, true);
  if (e instanceof Anthropic.APIConnectionError) return new ClaudeError("ต่อ Claude ไม่ได้ชั่วคราว ลองใหม่อีกครั้ง", 503, true);
  if (e instanceof Anthropic.APIError) {
    const st = Number(e.status || 0);
    return new ClaudeError(st >= 500 ? "Claude ขัดข้องชั่วคราว ลองใหม่อีกครั้ง" : `Claude ตอบ ${st}: ${String(e.message).slice(0, 200)}`, st, st >= 500);
  }
  return new ClaudeError(String((e as Error)?.message || e), 0, false);
}

export function claudeErrorText(e: unknown): string {
  return toClaudeError(e).message;
}

export type ClaudeOpts = {
  system: string;
  user: string | Anthropic.Beta.BetaContentBlockParam[];
  model?: string;       // ไม่ใส่ = CLAUDE_MODEL
  maxTokens?: number;   // รวมช่วงคิดด้วย — อย่าตั้งต่ำ ไม่งั้นคำตอบโดนตัด
  effort?: Effort;
  timeoutMs?: number;
};

export async function claudeText(opts: ClaudeOpts): Promise<string> {
  const apiKey = await getAnthropicKey();
  if (!apiKey) throw new ClaudeError("ยังไม่ได้ตั้งคีย์ Claude (ANTHROPIC_API_KEY)", 0, false);
  const client = new Anthropic({ apiKey, timeout: opts.timeoutMs ?? 120_000, maxRetries: 2 });
  let msg: Anthropic.Beta.BetaMessage;
  try {
    msg = await client.beta.messages.create({
      model: opts.model || CLAUDE_MODEL,
      max_tokens: opts.maxTokens ?? 16000,
      system: opts.system,
      messages: [{ role: "user", content: opts.user }],
      output_config: { effort: opts.effort ?? "medium" },
      // ถ้าตัวกรองความปลอดภัยปฏิเสธ ให้ API ส่งต่อไปโมเดลสำรองเองในคำขอเดียว
      betas: ["server-side-fallback-2026-07-01"],
      // deno-lint-ignore no-explicit-any
      ...({ fallbacks: "default" } as any),
    });
  } catch (e) {
    throw toClaudeError(e);
  }
  if (msg.stop_reason === "refusal") throw new ClaudeError("Claude ปฏิเสธคำขอนี้", 200, false);
  const text = msg.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (msg.stop_reason === "max_tokens") throw new ClaudeError("AI_TRUNCATED", 200, false);
  return text;
}

// หา JSON ในคำตอบ — Claude อาจครอบด้วย ```json หรือมีคำนำหน้า
export function extractJsonText(text: string): any {
  const t = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(t); } catch { /* ลองหาเฉพาะก้อน */ }
  const objStart = t.indexOf("{"), arrStart = t.indexOf("[");
  const start = objStart < 0 ? arrStart : arrStart < 0 ? objStart : Math.min(objStart, arrStart);
  if (start >= 0) {
    const close = t[start] === "{" ? "}" : "]";
    const end = t.lastIndexOf(close);
    if (end > start) {
      try { return JSON.parse(t.slice(start, end + 1)); } catch { /* ตกไปข้างล่าง */ }
    }
  }
  throw new ClaudeError("AI ตอบกลับไม่ใช่ JSON ที่อ่านได้: " + t.slice(0, 200), 200, true);
}

const JSON_RULE = "\n\nตอบเป็น JSON ล้วน ๆ ก้อนเดียว ห้ามมีข้อความอื่นหรือ ``` ครอบ";

export async function claudeJson(opts: ClaudeOpts): Promise<any> {
  const text = await claudeText({ ...opts, system: opts.system + JSON_RULE });
  return extractJsonText(text);
}

// เช็คสุขภาพ: คีย์ใช้ได้ + มีเครดิต (ตรวจเครดิตได้ทางเดียวคือเรียกจริง) — คำขอเล็กที่สุด ไม่สนว่าตอบครบไหม
export async function claudePing(): Promise<{ ok: boolean; retryable: boolean; detail: string }> {
  const apiKey = await getAnthropicKey();
  if (!apiKey) return { ok: false, retryable: false, detail: "ยังไม่ได้ตั้งคีย์ Claude (ANTHROPIC_API_KEY)" };
  const client = new Anthropic({ apiKey, timeout: 20_000, maxRetries: 0 });
  try {
    await client.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 16,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: "ok" }],
    });
    return { ok: true, retryable: false, detail: `ใช้งานได้ มีเครดิต (${CLAUDE_MODEL})` };
  } catch (e) {
    const ce = toClaudeError(e);
    return { ok: false, retryable: ce.retryable, detail: ce.message };
  }
}
