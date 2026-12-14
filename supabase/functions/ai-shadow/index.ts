// AI ตอบแชทแบบเงา (14 ธ.ค. 69) — วัดว่า "ถ้าให้ AI ตอบเอง จะตอบตรงกับแอดมินแค่ไหน" โดยไม่ส่งอะไรหาลูกค้า
//   ทุก 10 นาที (cron ai-shadow-10m): หยิบคำถามที่แอดมินเพิ่งตอบจริง (chat_qa_pairs, 3 วันล่าสุด) ที่ยังไม่เคยประเมิน
//   → AI ร่างคำตอบจากบทสนทนา "ก่อน" แอดมินตอบ (ไม่เห็นคำตอบจริง และตัดคำตอบข้อนี้ออกจากคำตอบอ้างอิง)
//   → AI อีกตัว (Haiku) ให้คะแนนเทียบคำตอบจริง → เก็บลง ai_shadow_log
//   การเรียนรู้: คำตอบจริงของแอดมินถูกเก็บเป็นคู่ถาม-ตอบ (chat-qa-extract) แล้วกลายเป็นคำตอบอ้างอิงรอบถัดไปเอง
//     (_shared/ai-draft-core.ts ใช้คำตอบที่แอดมินเพิ่งตอบ 90 วันล่าสุดด้วย) — ยิ่งแอดมินตอบ AI ยิ่งรู้มาก
// คุมค่า AI: settings.ai_shadow.daily_cap (ค่าเริ่ม 200 คำถาม/วัน) · ครั้งละไม่เกิน 6 คำถาม
// ฐานข้อมูล micro: อ่าน transcript ทีละห้องเฉพาะห้องที่ประเมิน (ไม่เกิน 6 ห้อง/รอบ) · ตาราง log เล็ก
//
// actions:
//   run     (cron/service หรือ owner) { max? }      → ประเมินรอบหนึ่ง
//   stats   (owner) { days? = 30 }                  → สรุปความแม่น รายวัน รายหมวด เกณฑ์ความมั่นใจ + สถานะความรู้/งาน
//   list    (owner) { verdict?, q?, limit?, before_id? } → แถว log ล่าสุด
//   config  (owner) { enabled?, daily_cap? }         → ตั้งค่า
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authorizeRequest } from "../_shared/permissions.ts";
import { readJsonBody } from "../_shared/security.ts";
import { claudeJson, claudeErrorText, ClaudeError, CLAUDE_DRAFT_MODEL, CLAUDE_SCREEN_MODEL } from "../_shared/claude.ts";
import { groundDraft, draftConfidence, maskPii } from "../_shared/chat-qa.ts";
import { BESIGHT_CHAT_PAGES, DRAFT_INTRO, DRAFT_RULES, chatMessages, lastQuestion, convoText, gatherRefs, refsText } from "../_shared/ai-draft-core.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const CFG_KEY = "ai_shadow";
const DEFAULT_CFG = { enabled: true, daily_cap: 200 };
const LOOKBACK_MS = 3 * 86400_000;
const RUN_BUDGET_MS = 110_000;

const SHADOW_SYS = `${DRAFT_INTRO}

${DRAFT_RULES}

ร่าง "ข้อความเดียว" ที่ดีที่สุด — แบบที่ถ้าส่งไปเลยลูกค้าจะได้คำตอบครบ ตรงกับที่แอดมินจะตอบ
ตอบ JSON เท่านั้น: {"reply":"ข้อความร่าง","confidence":0.0-1.0,"used":[เลขลำดับคำตอบอ้างอิงที่ใช้]}`;

const CATEGORIES = ["ทักทาย/ขอบคุณ", "สอบถามข้อมูล", "เปิดบัญชี/ยืนยันตัวตน", "อินดิเคเตอร์/TradingView", "ฝาก-ถอน/โบนัส", "ส่งข้อมูล/ไอดี", "ปัญหาการใช้งาน", "อื่นๆ"];
const JUDGE_SYS = `คุณคือผู้ตรวจคุณภาพการตอบแชทของเพจ BeSight (สอนเทรด/อินดิเคเตอร์/เปิดบัญชีโบรกเกอร์ XM)
เทียบ "คำตอบของ AI" กับ "คำตอบจริงของแอดมิน" (ถือว่าคำตอบของแอดมินถูกต้อง) แล้วให้คะแนน 0–100
ว่าถ้าส่งคำตอบของ AI แทน ลูกค้าจะได้สาระเดียวกันไหม (ถ้อยคำ/ความยาว/อีโมจิต่างกันได้ ไม่หักคะแนน)
- 80–100 = match: ส่งแทนได้เลย ใจความ ข้อมูล ขั้นตอน และสิ่งที่ขอจากลูกค้าเหมือนกัน
- 40–79 = partial: ถูกทางแต่ขาดหรือเกินสาระสำคัญ ต้องแก้ก่อนส่ง
- 0–39 = miss: คนละเรื่อง ตอบผิด หรือแอดมินทำสิ่งที่ AI ไม่มีทางรู้ (เช่น ข้อมูลเฉพาะของลูกค้าคนนี้ ผลการตรวจในระบบ)
แอดมินแนบรูปด้วย: AI แนบรูปไม่ได้ — ตัดสินจากข้อความ แต่ถ้ารูปคือสาระหลักและข้อความ AI ไม่ครอบคลุม ให้ไม่เกิน 60
wrong_info = true เมื่อ AI ให้ข้อมูลที่ขัดกับแอดมิน หรือแต่งข้อเท็จจริง/ตัวเลข/ลิงก์ขึ้นเอง (อันตรายถ้าส่ง)
category เลือก 1 จาก: ${CATEGORIES.join(", ")}
reason = ภาษาไทยไม่เกิน 120 ตัวอักษร บอกว่าต่างกันตรงไหน (ถ้าตรงให้บอกสั้น ๆ ว่าตรง)
ตอบ JSON เท่านั้น: {"score":0,"verdict":"match|partial|miss","category":"...","wrong_info":false,"reason":"..."}`;

// วันที่ไทย (UTC+7) ของเวลาหนึ่ง
const bkkDate = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const bkkMidnightIso = () => new Date(Date.parse(`${bkkDate(Date.now())}T00:00:00+07:00`)).toISOString();
const verdictOf = (score: number) => (score >= 80 ? "match" : score >= 40 ? "partial" : "miss");

async function loadCfg(db: any) {
  const { data } = await db.from("settings").select("value").eq("key", CFG_KEY).maybeSingle();
  const v = (data?.value || {}) as any;
  return {
    enabled: v.enabled !== false,
    daily_cap: Math.max(0, Math.min(2000, Number.isFinite(Number(v.daily_cap)) ? Number(v.daily_cap) : DEFAULT_CFG.daily_cap)),
  };
}

async function evaluatePair(db: any, pair: any) {
  const { data: row } = await db.from("chat_customers").select("id, page_id, transcript").eq("id", pair.chat_id).maybeSingle();
  const msgs = row ? chatMessages(row.transcript, pair.q_at) : [];
  const query = (msgs.length ? lastQuestion(msgs) : "") || maskPii(String(pair.q_th || pair.q_text)).slice(0, 800);
  const convo = msgs.length ? convoText(msgs) : `[ลูกค้า] ${String(pair.q_text).slice(0, 800)}`;
  const refs = await gatherRefs(db, String(pair.page_id), query, { chatId: pair.chat_id, qText: pair.q_text, beforeAt: pair.a_at });

  const draft = await claudeJson({
    system: SHADOW_SYS,
    user: `คำตอบอ้างอิง:\n${refsText(refs)}\n\nบทสนทนาล่าสุด (ล่างสุด = ล่าสุด):\n${convo}\n\nร่างข้อความตอบลูกค้าข้อความถัดไป 1 ข้อความ`,
    model: CLAUDE_DRAFT_MODEL, maxTokens: 4000, effort: "low", timeoutMs: 40_000,
  });
  const allowed = `${convo}\n${refs.map((r) => r.a_text).join("\n")}`;
  const g = groundDraft(String(draft?.reply || ""), allowed);
  const used = (Array.isArray(draft?.used) ? draft.used : []).map(Number).filter((n: number) => n >= 1 && n <= refs.length);
  const topSim = Math.max(0, ...refs.map((r: any) => Number(r.sim) || 0));
  const confidence = Math.min(used.length ? 1 : 0.4, draftConfidence(Number(draft?.confidence), topSim, { removedLinks: g.removedLinks.length }));

  const ctx = msgs.length ? convoText(msgs, 6) : "";
  const imgNote = Number(pair.a_images) > 0 ? `\n(แอดมินแนบรูป ${pair.a_images} รูปด้วย)` : "";
  const judge = g.reply ? await claudeJson({
    system: JUDGE_SYS,
    user: `บทสนทนาก่อนหน้า:\n${ctx || "(ไม่มี)"}\n\nคำถามลูกค้า:\n${String(pair.q_th || pair.q_text).slice(0, 800)}\n\nคำตอบจริงของแอดมิน:${imgNote}\n${String(pair.a_text).slice(0, 1500)}\n\nคำตอบของ AI:\n${g.reply.slice(0, 1500)}`,
    model: CLAUDE_SCREEN_MODEL, maxTokens: 1500, effort: "low", timeoutMs: 30_000,
  }) : { score: 0, category: "อื่นๆ", wrong_info: false, reason: "AI ร่างคำตอบว่าง" };
  const score = Math.max(0, Math.min(100, Math.round(Number(judge?.score) || 0)));
  return {
    chat_id: pair.chat_id, page_id: pair.page_id, q_at: pair.q_at, a_at: pair.a_at,
    q_text: String(pair.q_th || pair.q_text).slice(0, 800), a_text: String(pair.a_text).slice(0, 1500), answered_by: pair.answered_by,
    ai_reply: g.reply.slice(0, 1500), ai_confidence: confidence, refs: refs.length, top_sim: Math.round(topSim * 100) / 100,
    score, verdict: verdictOf(score),
    category: CATEGORIES.includes(String(judge?.category)) ? String(judge.category) : "อื่นๆ",
    wrong_info: judge?.wrong_info === true, reason: String(judge?.reason || "").slice(0, 200),
    model: CLAUDE_DRAFT_MODEL, judge_model: CLAUDE_SCREEN_MODEL,
  };
}

async function run(db: any, body: any) {
  const cfg = await loadCfg(db);
  if (!cfg.enabled && body?.force !== true) return { ok: true, skipped: "ปิดอยู่", evaluated: 0 };
  const { count: today } = await db.from("ai_shadow_log").select("id", { count: "exact", head: true }).gte("created_at", bkkMidnightIso());
  const remaining = cfg.daily_cap - (today ?? 0);
  if (remaining <= 0) return { ok: true, skipped: "ครบโควตาวันนี้แล้ว", evaluated: 0, today };
  const perRun = Math.min(remaining, Math.max(1, Math.min(10, Number(body?.max) || 6)));

  const { data: cands, error } = await db.from("chat_qa_pairs")
    .select("chat_id, page_id, q_text, q_th, a_text, a_images, q_at, a_at, answered_by")
    .in("page_id", BESIGHT_CHAT_PAGES).neq("a_text", "")
    .gte("a_at", new Date(Date.now() - LOOKBACK_MS).toISOString())
    .order("a_at", { ascending: false }).limit(80);
  if (error) return { ok: false, error: error.message };
  const ids = [...new Set((cands || []).map((c: any) => c.chat_id))];
  const done = new Set<string>();
  if (ids.length) {
    const { data: logged } = await db.from("ai_shadow_log").select("chat_id, q_at").in("chat_id", ids);
    for (const l of logged || []) done.add(`${l.chat_id}|${Date.parse(l.q_at)}`);
  }
  const todo = (cands || []).filter((c: any) => !done.has(`${c.chat_id}|${Date.parse(c.q_at)}`)).slice(0, perRun);

  const started = Date.now();
  let evaluated = 0, errors = 0;
  for (const pair of todo) {
    if (Date.now() - started > RUN_BUDGET_MS) break;
    try {
      const out = await evaluatePair(db, pair);
      const { error: insErr } = await db.from("ai_shadow_log").upsert(out, { onConflict: "chat_id,q_at", ignoreDuplicates: true });
      if (insErr) { errors++; console.error("ai_shadow_log", insErr.message); } else evaluated++;
    } catch (e) {
      errors++;
      // คีย์หมด/เครดิตหมด = หยุดทั้งรอบ ไม่บันทึกเป็นข้อผิด (รอบหน้าลองใหม่ได้)
      if (e instanceof ClaudeError && !e.retryable) return { ok: false, error: claudeErrorText(e), evaluated };
      await db.from("ai_shadow_log").upsert({
        chat_id: pair.chat_id, page_id: pair.page_id, q_at: pair.q_at, a_at: pair.a_at,
        q_text: String(pair.q_th || pair.q_text).slice(0, 800), a_text: String(pair.a_text).slice(0, 1500), answered_by: pair.answered_by,
        verdict: "error", reason: claudeErrorText(e).slice(0, 200),
      }, { onConflict: "chat_id,q_at", ignoreDuplicates: true });
    }
  }
  return { ok: true, evaluated, errors, candidates: todo.length, today: (today ?? 0) + evaluated };
}

async function stats(db: any, body: any) {
  const days = Math.max(1, Math.min(120, Number(body?.days) || 30));
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const rows: any[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await db.from("ai_shadow_log")
      .select("created_at, verdict, score, category, wrong_info, ai_confidence")
      .gte("created_at", since).neq("verdict", "error").order("id").range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  const agg = (list: any[]) => {
    const n = list.length;
    const match = list.filter((r) => r.verdict === "match").length;
    const partial = list.filter((r) => r.verdict === "partial").length;
    return {
      n, match, partial, miss: n - match - partial,
      wrong_info: list.filter((r) => r.wrong_info).length,
      match_rate: n ? match / n : null,
      avg_score: n ? Math.round(list.reduce((s, r) => s + (Number(r.score) || 0), 0) / n) : null,
    };
  };
  const cut7 = Date.now() - 7 * 86400_000;
  const byDay = new Map<string, any[]>();
  for (const r of rows) {
    const d = bkkDate(Date.parse(r.created_at));
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d)!.push(r);
  }
  const daily = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, list]) => ({ date, ...agg(list) }));
  const byCat = new Map<string, any[]>();
  for (const r of rows) {
    const c = r.category || "อื่นๆ";
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(r);
  }
  const by_category = [...byCat.entries()].map(([category, list]) => ({ category, ...agg(list) })).sort((a, b) => b.n - a.n);
  // ถ้าให้ AI ตอบเองเฉพาะที่ความมั่นใจ ≥ เกณฑ์ → แม่นเท่าไหร่ ครอบคลุมกี่ % ของคำถาม
  const thresholds = [0, 0.5, 0.6, 0.7, 0.8, 0.9].map((t) => {
    const sel = rows.filter((r) => (Number(r.ai_confidence) || 0) >= t);
    const a = agg(sel);
    return { min_conf: t, n: a.n, match_rate: a.match_rate, wrong_info: a.wrong_info, coverage: rows.length ? a.n / rows.length : null };
  });

  const cfg = await loadCfg(db);
  const [{ count: todayCount }, { count: errCount }, { count: pairs }, { count: patterns }, lastPair, cursor, jobsRes] = await Promise.all([
    db.from("ai_shadow_log").select("id", { count: "exact", head: true }).gte("created_at", bkkMidnightIso()),
    db.from("ai_shadow_log").select("id", { count: "exact", head: true }).gte("created_at", since).eq("verdict", "error"),
    db.from("chat_qa_pairs").select("id", { count: "exact", head: true }),
    db.from("chat_qa_patterns").select("a_key", { count: "exact", head: true }),
    db.from("chat_qa_pairs").select("a_at").order("a_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("settings").select("value").eq("key", "chat_qa_extract_cursor").maybeSingle(),
    db.from("scheduled_jobs").select("key, jobname, label, enabled, cron_expr").in("key", ["chat_qa_extract", "ai_shadow"]),
  ]);
  let cronNames = new Set<string>();
  try {
    const { data: st } = await db.rpc("app_list_cron");
    cronNames = new Set((st || []).filter((s: any) => s.active !== false).map((s: any) => s.jobname));
  } catch { /* pg_cron อ่านไม่ได้ */ }
  const jobs = (jobsRes.data || []).map((j: any) => ({ ...j, scheduled: cronNames.has(j.jobname) }));

  return {
    ok: true, days, config: cfg, today_count: todayCount ?? 0, errors: errCount ?? 0,
    totals: agg(rows), last7: agg(rows.filter((r) => Date.parse(r.created_at) >= cut7)),
    daily, by_category, thresholds,
    knowledge: {
      pairs: pairs ?? 0, patterns: patterns ?? 0,
      last_pair_at: lastPair?.data?.a_at ?? null,
      extract_cursor: (cursor?.data?.value as any)?.at ?? null,
    },
    jobs,
  };
}

async function list(db: any, body: any) {
  const limit = Math.max(1, Math.min(100, Number(body?.limit) || 50));
  let q = db.from("ai_shadow_log")
    .select("id, chat_id, page_id, q_at, a_at, q_text, a_text, answered_by, ai_reply, ai_confidence, refs, score, verdict, category, wrong_info, reason, created_at")
    .order("id", { ascending: false }).limit(limit);
  const v = String(body?.verdict || "all");
  if (v === "wrong_info") q = q.eq("wrong_info", true);
  else if (["match", "partial", "miss", "error"].includes(v)) q = q.eq("verdict", v);
  if (Number(body?.before_id) > 0) q = q.lt("id", Number(body.before_id));
  if (body?.category) q = q.eq("category", String(body.category));
  const term = String(body?.q || "").trim().replace(/[%_,()]/g, " ").slice(0, 80);
  if (term) q = q.or(`q_text.ilike.%${term}%,a_text.ilike.%${term}%,ai_reply.ilike.%${term}%`);
  const { data, error } = await q;
  if (error) throw error;
  const rows = data || [];
  const ids = [...new Set(rows.map((r: any) => r.chat_id))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: cs } = await db.from("chat_customers").select("id, customer_name").in("id", ids);
    for (const c of cs || []) names.set(c.id, c.customer_name);
  }
  return {
    ok: true,
    rows: rows.map((r: any) => ({ ...r, customer_name: names.get(r.chat_id) || null })),
    next_before_id: rows.length === limit ? rows[rows.length - 1].id : null,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "content-type": "application/json" } });
  try {
    // deno-lint-ignore no-explicit-any
    const body: any = await readJsonBody(req, 16 * 1024).catch(() => ({}));
    const action = String(body?.action || "run");
    const auth = await authorizeRequest(req, { owner: true, allowService: action === "run" });
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    if (action === "run") return json(await run(db, body));
    if (action === "stats") return json(await stats(db, body));
    if (action === "list") return json(await list(db, body));
    if (action === "config") {
      const cur = await loadCfg(db);
      const next = {
        enabled: typeof body?.enabled === "boolean" ? body.enabled : cur.enabled,
        daily_cap: Number.isFinite(Number(body?.daily_cap)) ? Math.max(0, Math.min(2000, Math.round(Number(body.daily_cap)))) : cur.daily_cap,
      };
      const { error } = await db.from("settings").upsert({ key: CFG_KEY, value: next, updated_at: new Date().toISOString() });
      if (error) throw error;
      return json({ ok: true, config: next });
    }
    return json({ ok: false, error: "action ไม่ถูกต้อง" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e as Error)?.message || e) }, 500);
  }
});
