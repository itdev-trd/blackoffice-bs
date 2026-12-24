// ⚠️ เปลี่ยน 14 ธ.ค. 69 (Danai): สถานะลูกค้าให้แอดมินเลือกเอง 4 แบบ เปิดบัญชี/สนใจ/ไม่สนใจ/สแปม — ปิด AI คัดกรองแล้ว
//   ใช้ได้แค่ action "set" { id, level: opened|interested|not_interested|null } · สแปม = block-customer { spam: true } (บล็อกด้วย)
//   action "screen" และ cron ตอบว่าปิดแล้ว (cron chat-lead-screen-10m ปิดใน migration 20261214150000)
// ---- ของเดิม ----
// คัดกรองลูกค้าจากแชทว่าสนใจแค่ไหน (14 ธ.ค. 69) — hot/warm/unclear/cold แยกจากป้าย/ระยะ/ป้าย Meta (ไม่ส่งไป Meta)
//
// ไม่ใส่ action (cron ทุก 10 นาที scheduled_jobs chat_lead_screen · หรือ admin เรียกเอง)
//   อ่านแชทที่ last_message_at ขยับหลังตัวชี้ settings.lead_screen_cursor ทีละ 20 ห้อง
//   ประเมินเฉพาะห้องที่ลูกค้าพิมพ์มาใหม่หลังเปิดระบบ (Danai เลือก "เฉพาะแชทใหม่ต่อจากนี้") และใหม่กว่าที่ประเมินไว้
//   body: { max_chats?: number (ค่าเริ่ม 80), stats?: true }
// action "screen" { id } — แอดมินกด "ให้ AI ประเมิน" ห้องเดียว (ใช้กับแชทเก่าได้)
// action "set" { id, level: hot|warm|unclear|cold|null } — แอดมินตั้งเอง (AI ไม่ทับจนกว่าจะล้างเป็น null)
//
// ขอบเขต: เพจ BeSight + LINE OA BeSight เท่านั้น (CLAUDE.md) · ไม่เอาคอมเมนต์ · ข้ามแชทที่บล็อกไว้
// ฐานข้อมูล micro: อ่าน transcript ทีละไม่กี่ห้อง เว้นจังหวะ ไม่สแกนทั้งตาราง
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authorizeRequest } from "../_shared/permissions.ts";
import { loadChatPageRules, canSeeChatPage } from "../_shared/chat-pages.ts";
import { claudeJson, claudeErrorText, CLAUDE_SCREEN_MODEL } from "../_shared/claude.ts";
import {
  LEAD_LEVELS, LEAD_SCREEN_SYS, conversationForScreening, lastCustomerAt, needsScreening, parseScreenResult,
  type LeadLevel,
} from "../_shared/lead-screen.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const PAGES = ["438134449376109", "line:U548349abdb0b1b38b650bbbf3f64a78d"];
const CURSOR_KEY = "lead_screen_cursor";
const BATCH = 20;      // ห้องต่อการอ่านฐานข้อมูล 1 ครั้ง
const AI_CHUNK = 10;   // ห้องต่อการเรียก AI 1 ครั้ง
const AI_DISABLED = true;   // ปิด AI คัดกรอง (14 ธ.ค. 69) — แอดมินเลือกสถานะเอง
const STATUS_LEVELS = ["opened", "interested", "not_interested"] as const;   // สแปมไปทาง block-customer

type Row = {
  id: string; page_id: string; last_message_at: string; transcript: unknown;
  lead_interest: string | null; lead_interest_msg_at: string | null; lead_interest_by: string | null;
};
const ROW_COLS = "id, page_id, last_message_at, transcript, lead_interest, lead_interest_msg_at, lead_interest_by";

// ส่งหลายห้องให้ AI ครั้งเดียว · คืนผลตามลำดับห้อง (ห้องที่ AI ข้าม = null)
async function screenRooms(rows: Row[]): Promise<({ level: LeadLevel; reason: string } | null)[]> {
  const rooms = rows.map((r, i) => ({ k: String(i + 1), messages: conversationForScreening(r.transcript) }));
  const out = await claudeJson({
    system: LEAD_SCREEN_SYS,
    user: JSON.stringify({ rooms }),
    model: CLAUDE_SCREEN_MODEL,
    effort: "low",
    maxTokens: 4000,
    timeoutMs: 60_000,
  });
  const res = parseScreenResult(out, rooms.map((r) => r.k));
  return rooms.map((r) => res.get(r.k) ?? null);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "content-type": "application/json" } });
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // ---- แอดมินในหน้าตอบแชท: ประเมินห้องเดียว / ตั้งเอง ----
    if (action === "screen" && AI_DISABLED) return json({ ok: false, error: "ปิด AI คัดกรองแล้ว — เลือกสถานะลูกค้าเอง" }, 410);
    if (action === "screen" || action === "set") {
      const auth = await authorizeRequest(req, { tab: ["inbox", "chat", "feed"] });
      if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
      const id = String(body?.id || "");
      if (!id) return json({ ok: false, error: "ต้องระบุ id" }, 400);
      const [{ data: row, error }, rules] = await Promise.all([
        db.from("chat_customers").select(action === "screen" ? ROW_COLS : "id, page_id").eq("id", id).maybeSingle(),
        loadChatPageRules(db),
      ]);
      if (error) return json({ ok: false, error: error.message }, 500);
      if (!row) return json({ ok: false, error: "ไม่พบแชทนี้" }, 404);
      const email = auth.permission?.email ?? null;
      if (!canSeeChatPage(rules, (row as any).page_id, email)) return json({ ok: false, error: "ไม่มีสิทธิ์ดูแชทเพจนี้" }, 403);
      const pageId = String((row as any).page_id);
      // Telegram ตั้งสถานะเองได้ แต่ไม่ส่งแชทให้ AI อ่าน (อาจเป็นบัญชีส่วนตัว)
      if (!PAGES.includes(pageId) && !(action === "set" && pageId.startsWith("telegram:"))) return json({ ok: false, error: "ตั้งสถานะได้เฉพาะแชท BeSight / LINE OA BeSight / Telegram" }, 400);
      const nowIso = new Date().toISOString();

      if (action === "set") {
        const lv = body?.level == null || body?.level === "" ? null : String(body.level);
        if (lv === "spam") return json({ ok: false, error: "สแปมต้องเลือกผ่านการบล็อก (block-customer)" }, 400);
        if (lv !== null && !(STATUS_LEVELS as readonly string[]).includes(lv)) return json({ ok: false, error: "สถานะไม่ถูกต้อง" }, 400);
        const patch = lv === null
          ? { lead_interest: null, lead_interest_reason: null, lead_interest_at: null, lead_interest_msg_at: null, lead_interest_by: null }
          : { lead_interest: lv, lead_interest_reason: null, lead_interest_at: nowIso, lead_interest_by: email || "admin" };
        const { error: upErr } = await db.from("chat_customers").update(patch).eq("id", id);
        if (upErr) return json({ ok: false, error: upErr.message }, 500);
        return json({ ok: true, ...patch });
      }

      const r = row as unknown as Row;
      if (!lastCustomerAt(r.transcript)) return json({ ok: false, error: "ยังไม่มีข้อความจากลูกค้าในแชทนี้" }, 400);
      let result;
      try { [result] = await screenRooms([r]); }
      catch (e) { return json({ ok: false, error: claudeErrorText(e) }, 502); }
      if (!result) return json({ ok: false, error: "AI ไม่ได้ให้ผลของแชทนี้ ลองใหม่อีกครั้ง" }, 502);
      const patch = {
        lead_interest: result.level, lead_interest_reason: result.reason, lead_interest_at: nowIso,
        lead_interest_msg_at: lastCustomerAt(r.transcript), lead_interest_by: "ai",
      };
      const { error: upErr } = await db.from("chat_customers").update(patch).eq("id", id);
      if (upErr) return json({ ok: false, error: upErr.message }, 500);
      return json({ ok: true, ...patch });
    }

    // ---- cron / admin: ประเมินแชทใหม่เป็นชุด ----
    const auth = await authorizeRequest(req, { admin: true, allowService: true });
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    if (AI_DISABLED && body?.stats !== true) return json({ ok: true, disabled: true, note: "ปิด AI คัดกรองแล้ว (14 ธ.ค. 69)" });

    const { data: cur } = await db.from("settings").select("value").eq("key", CURSOR_KEY).maybeSingle();
    const nowIso = new Date().toISOString();
    // รอบแรกสุด: ตั้งจุดเริ่ม = ตอนนี้ (ไม่ย้อนประเมินแชทเก่าทั้งฐาน)
    const since = String((cur?.value as any)?.since || nowIso);
    let cursor = String((cur?.value as any)?.at || nowIso);
    const saveCursor = (at: string) =>
      db.from("settings").upsert({ key: CURSOR_KEY, value: { at, since, updated: new Date().toISOString() }, updated_at: new Date().toISOString() });
    if (!cur) await saveCursor(cursor);

    if (body?.stats === true) {
      const counts: Record<string, number> = {};
      for (const lv of [...STATUS_LEVELS, "spam"]) {
        const { count } = await db.from("chat_customers").select("id", { count: "exact", head: true }).eq("lead_interest", lv).in("page_id", PAGES);
        counts[lv] = count ?? 0;
      }
      return json({ ok: true, since, cursor, counts });
    }

    const maxChats = Math.min(300, Math.max(1, Number(body?.max_chats) || 80));
    const started = Date.now();
    let read = 0, screened = 0, skipped = 0;
    let stopError: string | null = null;
    while (read < maxChats && Date.now() - started < 90_000) {
      const { data: rows, error } = await db.from("chat_customers")
        .select(ROW_COLS)
        .in("page_id", PAGES).not("id", "like", "fbc_%").or("source.is.null,source.neq.comment")
        .is("blocked_at", null)
        .gt("last_message_at", cursor).order("last_message_at", { ascending: true }).limit(BATCH);
      if (error) return json({ ok: false, error: error.message, read, screened });
      if (!rows?.length) break;
      const todo = (rows as unknown as Row[]).filter((r) => {
        if (r.lead_interest_by && r.lead_interest_by !== "ai") return false;   // แอดมินตั้งเอง — ไม่ทับ
        const at = lastCustomerAt(r.transcript);
        if (!at || Date.parse(at) <= Date.parse(since)) return false;          // ลูกค้ายังไม่พิมพ์มาหลังเปิดระบบ
        return needsScreening(at, r.lead_interest_msg_at);
      });
      skipped += rows.length - todo.length;
      for (let i = 0; i < todo.length && !stopError; i += AI_CHUNK) {
        const chunk = todo.slice(i, i + AI_CHUNK);
        let results;
        try { results = await screenRooms(chunk); }
        catch (e) { stopError = claudeErrorText(e); break; }
        const at = new Date().toISOString();
        for (let j = 0; j < chunk.length; j++) {
          const res = results[j];
          if (!res) continue;   // AI ข้ามห้องนี้ — ลูกค้าพิมพ์ครั้งหน้าค่อยลองใหม่ (หรือกดประเมินเอง)
          const { error: upErr } = await db.from("chat_customers").update({
            lead_interest: res.level, lead_interest_reason: res.reason, lead_interest_at: at,
            lead_interest_msg_at: lastCustomerAt(chunk[j].transcript), lead_interest_by: "ai",
          }).eq("id", chunk[j].id);
          if (upErr) console.error("lead_interest update", chunk[j].id, upErr.message);
          else screened++;
        }
      }
      // AI ล่ม: ไม่ขยับตัวชี้ รอบหน้าอ่านชุดเดิมซ้ำ (ห้องที่ประเมินแล้วจะถูกข้ามเพราะ msg_at ตรงกัน)
      if (stopError) break;
      read += rows.length;
      cursor = String(rows[rows.length - 1].last_message_at);
      await saveCursor(cursor);
      if (rows.length < BATCH) break;
      await new Promise((r) => setTimeout(r, 300));   // เว้นจังหวะให้ฐานข้อมูล
    }
    if (stopError) console.error("chat-lead-screen AI", stopError);
    return json({ ok: !stopError, read, screened, skipped, cursor, since, ...(stopError ? { error: stopError } : {}) });
  } catch (e) {
    return json({ ok: false, error: String(e instanceof Error ? e.message : e) }, 500);
  }
});
