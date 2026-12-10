// ตรรกะล้วนของระบบติดตามลูกค้าด้วย Messenger One-Time Notification (OTN)
// แยกจาก edge function ให้เทสต์ได้ (tests/otn.test.mjs) — ห้าม import อะไรที่ต้องใช้ Deno/เครือข่าย

export const OTN_TOPIC = "expiry_followup";
export const OTN_TITLE_MAX = 65;                 // Meta จำกัดหัวข้อการ์ด one_time_notif_req ไว้ 65 ตัวอักษร
export const OTN_TOKEN_TTL_DAYS = 360;           // Meta: token ใช้ได้ราว 1 ปี — ตั้งสั้นกว่านิดหน่อยกันส่งแล้วโดนปฏิเสธ
export const RESPONSE_WINDOW_MS = 24 * 3600 * 1000;
export const MAX_FOLLOWUP_CHARS = 600;
const DAY_MS = 86400000;

export type OtnConfig = {
  enabled: boolean;
  mode: "review" | "auto";
  auto_request: boolean;
  request_title: string;
  request_cooldown_days: number;
  days_after_expiry: number;
  lookback_days: number;
  send_start_hour: number;
  send_end_hour: number;
  max_per_run: number;
};

export const OTN_DEFAULTS: OtnConfig = {
  enabled: false,
  mode: "review",
  auto_request: true,
  request_title: "แจ้งเตือนฉันเมื่อสมาชิก Indicator ใกล้หมดอายุ",
  request_cooldown_days: 30,
  days_after_expiry: 0,
  lookback_days: 14,
  send_start_hour: 9,
  send_end_hour: 20,
  max_per_run: 20,
};

const clampInt = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};

// ค่าที่มาจากหน้าเว็บ/ฐานข้อมูล → ค่าที่ปลอดภัย (กันตั้งค่าแปลก ๆ เช่น ส่งตีสาม หรือ 0 วันคูลดาวน์)
export function normalizeOtnConfig(raw: unknown): OtnConfig {
  const v = (raw && typeof raw === "object") ? raw as Record<string, unknown> : {};
  const start = clampInt(v.send_start_hour, 0, 23, OTN_DEFAULTS.send_start_hour);
  const end = clampInt(v.send_end_hour, 1, 24, OTN_DEFAULTS.send_end_hour);
  const title = String(v.request_title ?? "").trim() || OTN_DEFAULTS.request_title;
  return {
    enabled: v.enabled === true,
    mode: v.mode === "auto" ? "auto" : "review",
    auto_request: v.auto_request !== false,
    request_title: [...title].slice(0, OTN_TITLE_MAX).join(""),
    request_cooldown_days: clampInt(v.request_cooldown_days, 1, 365, OTN_DEFAULTS.request_cooldown_days),
    days_after_expiry: clampInt(v.days_after_expiry, 0, 30, OTN_DEFAULTS.days_after_expiry),
    lookback_days: clampInt(v.lookback_days, 1, 90, OTN_DEFAULTS.lookback_days),
    send_start_hour: start,
    send_end_hour: end > start ? end : Math.min(24, start + 1),
    max_per_run: clampInt(v.max_per_run, 1, 50, OTN_DEFAULTS.max_per_run),
  };
}

// การ์ดขอสิทธิ์ (Send API message) — ต้องส่งในกรอบ 24 ชม. ด้วย messaging_type RESPONSE
export function buildOptinMessage(title: string, payload = OTN_TOPIC) {
  return {
    attachment: {
      type: "template",
      payload: {
        template_type: "one_time_notif_req",
        title: [...String(title || OTN_DEFAULTS.request_title)].slice(0, OTN_TITLE_MAX).join(""),
        payload,
      },
    },
  };
}

// อ่าน webhook event ของการกด "แจ้งเตือนฉัน" — คืน null ถ้าไม่ใช่ OTN
//   { sender:{id}, recipient:{id}, timestamp, optin:{ type:"one_time_notif_req", payload, one_time_notif_token } }
export function parseOtnOptin(ev: any): { psid: string; token: string; topic: string | null; at: string } | null {
  const o = ev?.optin;
  if (!o || o.type !== "one_time_notif_req") return null;
  const token = String(o.one_time_notif_token || "").trim();
  const psid = String(ev?.sender?.id || "").trim();
  if (!token || !psid) return null;
  const ts = Number(ev?.timestamp);
  const at = Number.isFinite(ts) && ts > 0 ? new Date(ts < 1e12 ? ts * 1000 : ts).toISOString() : new Date().toISOString();
  return { psid, token, topic: o.payload ? String(o.payload) : null, at };
}

export const tokenExpiresAt = (optedInAt: string) =>
  new Date(new Date(optedInAt).getTime() + OTN_TOKEN_TTL_DAYS * DAY_MS).toISOString();

// เวลาข้อความล่าสุดของลูกค้า (ไม่นับข้อความระบบ/ข้อความที่ยังส่งไม่สำเร็จ)
export function lastCustomerAt(transcript: unknown): string | null {
  let best = 0;
  for (const m of Array.isArray(transcript) ? transcript : []) {
    if (!m || (m as any).w !== "u") continue;
    const t = Date.parse((m as any).at);
    if (Number.isFinite(t) && t > best) best = t;
  }
  return best ? new Date(best).toISOString() : null;
}

export const insideResponseWindow = (transcript: unknown, now = Date.now()) => {
  const last = lastCustomerAt(transcript);
  return !!last && now - Date.parse(last) < RESPONSE_WINDOW_MS - 5 * 60 * 1000;   // เผื่อ 5 นาที
};

// ส่งการ์ดขอสิทธิ์อัตโนมัติเมื่อ "จบบทสนทนาแล้ว": แอดมินตอบข้อความล่าสุดแล้ว เงียบมาอย่างน้อย quietMin นาที
// และยังอยู่ในกรอบ 24 ชม.ของข้อความลูกค้า · ห้องที่ลูกค้ายังรอคำตอบอยู่ไม่แทรกการ์ด
export function readyForAutoOptin(o: { transcript: unknown; awaitingReply: boolean; now?: number; quietMin?: number }): boolean {
  const now = o.now ?? Date.now();
  if (o.awaitingReply) return false;
  const tr = Array.isArray(o.transcript) ? o.transcript : [];
  const last = tr.filter((m: any) => m && (m.w === "u" || m.w === "p") && Number.isFinite(Date.parse(m.at)))
    .sort((a: any, b: any) => Date.parse(a.at) - Date.parse(b.at)).pop() as any;
  if (!last || last.w !== "p") return false;
  if (now - Date.parse(last.at) < (o.quietMin ?? 30) * 60 * 1000) return false;
  return insideResponseWindow(tr, now);
}

// ขอซ้ำได้ไหม: ไม่มี token ที่ยังใช้ได้ และไม่ได้ขอไปภายใน cooldown
export function canRequestAgain(o: { hasActiveToken: boolean; lastRequestedAt: string | null; cooldownDays: number; now?: number }): boolean {
  if (o.hasActiveToken) return false;
  if (!o.lastRequestedAt) return true;
  return (o.now ?? Date.now()) - Date.parse(o.lastRequestedAt) >= o.cooldownDays * DAY_MS;
}

// วันที่ (เวลาไทย) ใช้เป็นกุญแจกันติดตามซ้ำในรอบหมดอายุเดียวกัน
export function bangkokDate(iso: string): string {
  return new Date(Date.parse(iso) + 7 * 3600 * 1000).toISOString().slice(0, 10);
}
export const followupCycleKey = (expiration: string) => `exp-${bangkokDate(expiration)}`;

export function bangkokHour(now = Date.now()): number {
  return new Date(now + 7 * 3600 * 1000).getUTCHours();
}
export const inSendHours = (cfg: Pick<OtnConfig, "send_start_hour" | "send_end_hour">, now = Date.now()) => {
  const h = bangkokHour(now);
  return h >= cfg.send_start_hour && h < cfg.send_end_hour;
};

// ช่วงวันหมดอายุที่ต้องตาม: หมดมาแล้ว days_after_expiry วัน แต่ไม่เกิน lookback_days วัน
export function expiryWindow(cfg: Pick<OtnConfig, "days_after_expiry" | "lookback_days">, now = Date.now()) {
  const to = new Date(now - cfg.days_after_expiry * DAY_MS).toISOString();
  const from = new Date(now - Math.max(cfg.lookback_days, cfg.days_after_expiry + 1) * DAY_MS).toISOString();
  return { from, to };
}

// สมาชิกคนเดียวมีได้หลายสคริปต์ (tv_access ต่อ username×pine_id) — ใช้วันหมดอายุล่าสุดของคนนั้น
// และข้ามคนที่ยังมีสคริปต์อื่นใช้งานอยู่ (ต่ออายุแล้ว/ยังไม่หมด) ไม่งั้นจะไปถามความรู้สึกคนที่ยังเป็นลูกค้าอยู่
export function pickExpiredMembers(rows: { username: string; expiration: string | null; status: string }[], window: { from: string; to: string }, now = Date.now()) {
  const byUser = new Map<string, { latest: string | null; stillActive: boolean }>();
  for (const r of rows) {
    const u = String(r.username || "").trim().toLowerCase();
    if (!u) continue;
    const cur = byUser.get(u) || { latest: null, stillActive: false };
    if (!r.expiration) { if (r.status === "active") cur.stillActive = true; byUser.set(u, cur); continue; }   // ตลอดชีพ
    const exp = Date.parse(r.expiration);
    if (r.status === "active" && exp > now) cur.stillActive = true;
    if (!cur.latest || exp > Date.parse(cur.latest)) cur.latest = r.expiration;
    byUser.set(u, cur);
  }
  const out: { username: string; expiration: string }[] = [];
  for (const [username, v] of byUser) {
    if (v.stillActive || !v.latest) continue;
    // เทียบเป็นตัวเลข — ค่าจาก Postgres เป็นรูปแบบ "+00:00" เทียบสตริงกับ ISO "Z" ไม่ได้
    const exp = Date.parse(v.latest);
    if (exp >= Date.parse(window.from) && exp <= Date.parse(window.to)) out.push({ username, expiration: v.latest });
  }
  return out;
}

// ข้อความลูกค้าหลังจากเราส่งข้อความติดตาม (ใช้วิเคราะห์ความรู้สึก)
export function repliesAfter(transcript: unknown, sinceIso: string): string[] {
  const since = Date.parse(sinceIso);
  return (Array.isArray(transcript) ? transcript : [])
    .filter((m: any) => m && m.w === "u" && Date.parse(m.at) > since && String(m.t || "").trim())
    .sort((a: any, b: any) => Date.parse(a.at) - Date.parse(b.at))
    .map((m: any) => String(m.th || m.t).trim());
}

// ผลวิเคราะห์จาก AI → ค่าที่เก็บลงตารางได้ (กัน AI ตอบนอกรูปแบบ)
export function normalizeSentiment(p: any) {
  const sentiment = ["positive", "neutral", "negative"].includes(p?.sentiment) ? p.sentiment : "neutral";
  let score = Number(p?.score);
  if (!Number.isFinite(score)) score = sentiment === "positive" ? 0.6 : sentiment === "negative" ? -0.6 : 0;
  score = Math.max(-1, Math.min(1, Math.round(score * 100) / 100));
  const churn = ["low", "medium", "high"].includes(p?.churn_risk) ? p.churn_risk : (sentiment === "negative" ? "high" : "medium");
  const reasons = (Array.isArray(p?.reasons) ? p.reasons : []).map((r: unknown) => String(r).trim()).filter(Boolean).slice(0, 6).map((r: string) => r.slice(0, 120));
  return {
    sentiment,
    sentiment_score: score,
    feeling_summary: String(p?.summary || "").trim().slice(0, 500) || null,
    reasons,
    churn_risk: churn,
    needs_human: p?.needs_human === true || sentiment === "negative",
  };
}

// ข้อความติดตามจาก AI → ตัดให้ปลอดภัยก่อนส่ง (ความยาว/ช่องว่าง/ลิงก์ที่ AI แต่งเอง ตัดใน edge function ด้วย groundDraft)
export function cleanFollowupText(text: unknown): string {
  const t = String(text ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  return [...t].slice(0, MAX_FOLLOWUP_CHARS).join("");
}
