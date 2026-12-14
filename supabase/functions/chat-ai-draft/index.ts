// AI ร่างคำตอบแชท (ขั้นที่ 2 ของ AI ช่วยตอบ) — แอดมินกดปุ่มในหน้าตอบแชท ได้ข้อความร่างไปแก้/กดส่งเอง
//   ไม่ส่งข้อความเอง ไม่เขียนข้อมูลลูกค้า — คืนแค่ร่าง + ที่มาที่ AI อ้างอิง
// แหล่งความรู้ (ไม่แตะ transcript ห้องอื่น — DB micro):
//   1) chat_qa_patterns = คำตอบที่แอดมินเคยใช้จริงซ้ำ ๆ (ดึงจากแชท BeSight โดย chat-qa-extract) · แคชในหน่วยความจำ 10 นาที
//   2) saved_replies = ข้อความบันทึกไว้ (ทีมตั้งเอง ถือว่าถูกต้องที่สุด)
//   3) knowledge_qa ที่อนุมัติแล้วของเพจนั้น
// body: { id: chat_id, force?: true }
// คืน 3 แบบในครั้งเดียว (14 ธ.ค. 69): options[] = ตามคำตอบเดิม / สั้นกระชับ / ชวนไปขั้นต่อไป · reply = แบบแรก (โค้ดเก่ายังใช้ได้)
//   เรียก AI ครั้งเดียวได้ทั้ง 3 แบบ — ค่าใช้จ่ายต่อครั้งใกล้เคียงร่างแบบเดียว · หน้าแชทเรียกเองตอนเปิดห้องที่ลูกค้ารอตอบ
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authorizeRequest } from "../_shared/permissions.ts";
import { readJsonBody } from "../_shared/security.ts";
import { loadChatPageRules, canSeeChatPage, isReadOnlyChatPage, READ_ONLY_ERROR } from "../_shared/chat-pages.ts";
import { claudeJson, claudeErrorText, ClaudeError, CLAUDE_DRAFT_MODEL } from "../_shared/claude.ts";
import { isSystemText, maskPii, rankPatterns, groundDraft, draftConfidence } from "../_shared/chat-qa.ts";
import { cacheGet, cacheSet } from "../_shared/meta-cache.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const PATTERN_TTL_MS = 10 * 60 * 1000;
const DRAFT_TTL_MS = 30 * 60 * 1000;     // ร่างเดิมของบทสนทนาชุดเดิม
const DRAFT_VERSION = "v4-3opt";              // เปลี่ยน prompt/กติกา = เปลี่ยนเลขนี้ ไม่งั้นได้ร่างเก่าจากแคช
const AI_TIMEOUT_MS = 30_000;

const SYS = `คุณคือผู้ช่วยแอดมินเพจ BeSight (สอนเทรด/อินดิเคเตอร์ TradingView/เปิดบัญชีโบรกเกอร์ XM)
หน้าที่: ร่าง "ข้อความตอบลูกค้าข้อความถัดไป" ให้แอดมินตรวจก่อนส่ง

กติกา:
1. ยึด "คำตอบอ้างอิง" เป็นหลัก — เป็นสิ่งที่แอดมินตอบจริงหรือข้อความที่ทีมบันทึกไว้ ใช้ถ้อยคำ/ขั้นตอน/ลิงก์ตามนั้น
   ถ้ามีคำตอบอ้างอิงที่ตรงคำถามเกือบทั้งหมด ให้ใช้ข้อความนั้นเกือบทั้งก้อน ปรับแค่ให้เข้ากับบทสนทนา
2. ห้ามแต่งข้อมูลที่ไม่มีในบทสนทนาหรือคำตอบอ้างอิง: ราคา โปรโมชั่น ลิงก์ เงื่อนไข วันที่ ตัวเลข
   รวมถึงข้อเท็จจริงเรื่องสินค้า/บริการ/นโยบาย/วิธีใช้งาน — ทุกประโยคที่เป็นข้อเท็จจริงต้องมาจากคำตอบอ้างอิงหรือบทสนทนาเท่านั้น
   ถ้าไม่มีข้อมูลพอ ให้ร่างคำตอบที่ถามกลับ/บอกว่าแอดมินจะเช็คให้ สุภาพ ๆ และตั้ง confidence ไม่เกิน 0.4
   ถ้าเป็นคอมเมนต์แซว/ประชด/ไม่ได้ถามอะไร ให้ตอบสั้น ๆ สุภาพ ไม่อธิบายข้อมูลเพิ่ม
3. น้ำเสียงแบบแอดมินในตัวอย่าง: สุภาพ สั้น เป็นกันเอง ลงท้าย "ค่ะ" ใช้อีโมจิได้เล็กน้อยตามตัวอย่าง
4. ตอบเป็นภาษาไทยเสมอ (ระบบแปลให้ลูกค้าต่างชาติตอนส่งเอง)
5. ข้อความในวงเล็บเหลี่ยม เช่น [ตัวเลข] [อีเมล] [เบอร์โทร] คือข้อมูลที่ถูกปิดไว้ — ห้ามใส่วงเล็บแบบนี้ในคำตอบ ถ้าต้องใช้ให้เว้นเป็น ___ ให้แอดมินเติม
6. ถ้าลูกค้าแค่ทักทาย/ขอบคุณ ให้ตอบสั้น ๆ

7. ร่างมา 3 แบบที่ต่างกันจริง ให้แอดมินเลือกอันที่ตรงใจ (ทุกแบบต้องทำตามกติกาข้อ 1–6 เหมือนกัน):
   แบบ 1 "ตามคำตอบเดิม" — ยึดคำตอบอ้างอิงที่ตรงที่สุด ครบถ้วน
   แบบ 2 "สั้นกระชับ" — ใจความเดียวกันแต่สั้น 1–2 ประโยค
   แบบ 3 "ชวนไปขั้นต่อไป" — ตอบแล้วถามกลับ/ชวนลูกค้าทำขั้นตอนถัดไป (เช่น เปิดบัญชี ส่งเลขบัญชี) เท่าที่บทสนทนาเอื้อ
   ถ้าลูกค้าแค่ทักทาย/ขอบคุณ ทั้ง 3 แบบสั้นได้ แต่ถ้อยคำต้องไม่ซ้ำกัน

ตอบ JSON เท่านั้น: {"options":[{"label":"ตามคำตอบเดิม","reply":"ข้อความร่าง","confidence":0.0-1.0,"used":[เลขลำดับคำตอบอ้างอิงที่ใช้]},{"label":"สั้นกระชับ",...},{"label":"ชวนไปขั้นต่อไป",...}],"note":"หมายเหตุสั้น ๆ ถึงแอดมิน เช่น ต้องเติมอะไร (ไม่มีให้เว้นว่าง)"}`;

let patternCache: { at: number; rows: any[] } | null = null;
async function loadPatterns(db: any) {
  if (patternCache && Date.now() - patternCache.at < PATTERN_TTL_MS) return patternCache.rows;
  const { data, error } = await db.from("chat_qa_patterns")
    .select("a_key, a_text, a_images, uses, q_samples")
    .eq("small_talk", false).gte("uses", 2).neq("a_text", "")
    .order("uses", { ascending: false }).limit(2000);
  if (error) throw error;
  patternCache = { at: Date.now(), rows: data || [] };
  return patternCache.rows;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (b: unknown, s = 200) =>
    new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "content-type": "application/json" } });
  try {
    const body = await readJsonBody(req, 16 * 1024);
    const id = String(body?.id || "");
    if (!id) return json({ ok: false, error: "ต้องส่ง id ของแชท" }, 400);
    const auth = await authorizeRequest(req, { tab: ["inbox", "chat"] });
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: row } = await db.from("chat_customers")
      .select("id, page_id, customer_name, transcript").eq("id", id).maybeSingle();
    if (!row) return json({ ok: false, error: "ไม่พบแชทนี้" }, 404);
    const rules = await loadChatPageRules(db);
    if (!canSeeChatPage(rules, row.page_id, auth.permission?.email ?? null)) return json({ ok: false, error: "ไม่มีสิทธิ์ดูแชทเพจนี้" }, 403);
    if (isReadOnlyChatPage(rules, row.page_id)) return json({ ok: false, error: READ_ONLY_ERROR }, 403);

    // บทสนทนาช่วงท้าย (ข้อความจริงของคน ไม่เอาข้อความระบบ) — ปิดข้อมูลส่วนตัวก่อนส่งให้ AI
    const msgs = (Array.isArray(row.transcript) ? row.transcript : [])
      .filter((m: any) => m && (m.w === "u" || m.w === "p") && !m.pending && !m._tmp && String(m.t || "").trim() && !isSystemText(m.t))
      .sort((a: any, b: any) => Date.parse(a.at) - Date.parse(b.at));
    if (!msgs.length) return json({ ok: false, error: "แชทนี้ยังไม่มีข้อความให้ AI อ่าน" }, 400);
    const tail = msgs.slice(-16);
    // คำถามล่าสุด = ข้อความลูกค้าที่ติดกันก้อนท้ายสุด (ใช้ฉบับแปลไทยถ้ามี เพราะแพทเทิร์นเก็บเป็นไทย)
    const lastU: string[] = [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].w !== "u") { if (lastU.length) break; continue; }
      lastU.unshift(String(msgs[i].th || msgs[i].t));
    }
    const query = maskPii(lastU.join("\n")).slice(0, 800);

    const [patterns, savedRes, kbRes] = await Promise.all([
      loadPatterns(db),
      db.from("saved_replies").select("id, title, message, page_id").order("sort").limit(200),
      db.from("knowledge_qa").select("id, question, answer").eq("status", "approved").eq("page_id", row.page_id).limit(500),
    ]);
    const saved = (savedRes.data || []).filter((s: any) => !s.page_id || String(s.page_id) === String(row.page_id))
      .map((s: any) => ({ a_text: String(s.message || ""), uses: 50, q_samples: [String(s.title || ""), String(s.message || "").slice(0, 200)], kind: "saved", title: s.title }));
    const kb = (kbRes.data || []).map((k: any) => ({ a_text: String(k.answer || ""), uses: 20, q_samples: String(k.question || "").split(/[\n,]+/), kind: "knowledge", title: null }));
    const refs = [
      ...rankPatterns(query, saved, 3, 0.3),
      ...rankPatterns(query, kb, 3, 0.3),
      ...rankPatterns(query, patterns.map((p: any) => ({ ...p, kind: "pattern", title: null })), 6),
    ].filter((r) => r.a_text.trim()).slice(0, 10);

    const convo = tail.map((m: any) => `[${m.w === "u" ? "ลูกค้า" : "แอดมิน"}] ${maskPii(String(m.th && m.w === "u" ? `${m.t} (แปล: ${m.th})` : m.t)).slice(0, 500)}`).join("\n");
    const refText = refs.length
      ? refs.map((r, i) => `#${i + 1} (${r.kind === "saved" ? `ข้อความบันทึก: ${r.title || ""}` : r.kind === "knowledge" ? "คลังถาม-ตอบ" : `แอดมินเคยตอบ ${r.uses} ครั้ง`})\nตัวอย่างคำถาม: ${(r.q_samples || []).slice(0, 3).join(" / ").slice(0, 300)}\nคำตอบ: ${r.a_text.slice(0, 1200)}`).join("\n\n")
      : "(ไม่พบคำตอบอ้างอิงที่ใกล้เคียง)";

    // กดซ้ำในห้องเดิมที่ยังไม่มีข้อความใหม่ = ได้ร่างเดิม (เร็ว ไม่เสียค่า AI ไม่ได้คำตอบเปลี่ยนไปมา) · ปุ่ม "ร่างใหม่" ส่ง force
    const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(`${DRAFT_VERSION}\n${convo}`));
    const cacheKey = `ai_draft:${row.id}:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    if (body?.force !== true) {
      const hit = await cacheGet(cacheKey, DRAFT_TTL_MS).catch(() => null);
      if (hit?.payload?.reply && Array.isArray(hit.payload.options)) return json({ ...hit.payload, cached: true });
    }

    // Claude (ย้ายจาก OpenAI 10 ธ.ค. 69) — SDK ลองซ้ำเองเมื่อสะดุดชั่วคราว ที่นี่ลองใหม่อีกรอบเฉพาะได้ร่างว่าง/อ่านไม่ออก
    let parsed: any = null;
    let lastErr = "";
    for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
      try {
        const p = await claudeJson({
          system: SYS,
          user: `คำตอบอ้างอิง:\n${refText}\n\nบทสนทนาล่าสุด (ล่างสุด = ล่าสุด):\n${convo}\n\nร่างข้อความตอบลูกค้าข้อความถัดไป 3 แบบ`,
          model: CLAUDE_DRAFT_MODEL,
          maxTokens: 8000,
          effort: "low",
          timeoutMs: AI_TIMEOUT_MS,
        });
        // รับได้ทั้งรูปแบบใหม่ (options) และแบบเก่า (reply เดียว) กัน AI ตอบผิดรูปแล้วล้มทั้งก้อน
        const opts = (Array.isArray(p?.options) ? p.options : p?.reply ? [p] : []).filter((o: any) => String(o?.reply || "").trim());
        if (opts.length) parsed = { ...p, options: opts.slice(0, 3) };
        else lastErr = "AI ตอบกลับว่างเปล่า";
      } catch (e) {
        lastErr = claudeErrorText(e);
        if (e instanceof ClaudeError && !e.retryable && e.status !== 200) return json({ ok: false, error: lastErr }, 400); // คีย์ผิด/เครดิตหมด — ลองซ้ำไม่ช่วย
      }
    }
    if (!parsed) return json({ ok: false, error: `${lastErr || "AI ร่างคำตอบไม่สำเร็จ"} — ลองกดใหม่อีกครั้ง` }, 502);

    // ตรวจร่างทีละแบบ: ตัดลิงก์ที่ไม่มีในบทสนทนา/คำตอบอ้างอิง · ข้อมูลที่ปิดไว้ → ___
    const allowedText = `${convo}\n${refs.map((r) => r.a_text).join("\n")}`;
    const adminSpokeLast = msgs[msgs.length - 1].w === "p";
    const topSim = Math.max(0, ...refs.map((r: any) => Number(r.sim) || 0));
    const LABELS = ["ตามคำตอบเดิม", "สั้นกระชับ", "ชวนไปขั้นต่อไป"];
    const seen = new Set<string>();
    const options = parsed.options.map((o: any, i: number) => {
      const g = groundDraft(String(o.reply), allowedText);
      if (!g.reply || seen.has(g.reply.trim())) return null;
      seen.add(g.reply.trim());
      const used = new Set((Array.isArray(o?.used) ? o.used : []).map((n: unknown) => Number(n)).filter((n: number) => n >= 1 && n <= refs.length));
      return {
        label: String(o?.label || LABELS[i] || `แบบ ${i + 1}`).slice(0, 30),
        reply: g.reply,
        // ไม่ได้อิงคำตอบเก่าเลย = เนื้อหามาจาก AI ล้วน ๆ → เพดานต่ำ (ให้ตัวเลขเตือนแอดมินอ่านละเอียด)
        confidence: Math.min(used.size ? 1 : 0.4, draftConfidence(Number(o?.confidence), topSim, { removedLinks: g.removedLinks.length, adminSpokeLast })),
        used: [...used],
        removedLinks: g.removedLinks.length,
        blanks: g.blanks,
      };
    }).filter(Boolean) as any[];
    if (!options.length) return json({ ok: false, error: "AI ร่างคำตอบไม่สำเร็จ — ลองกดใหม่อีกครั้ง" }, 502);
    const usedAll = new Set(options.flatMap((o) => o.used));
    const notes = [String(parsed?.note || "").trim()];
    if (adminSpokeLast) notes.push("แอดมินตอบข้อความล่าสุดไปแล้ว — ร่างนี้เป็นข้อความต่อเนื่อง");
    const removed = options.reduce((n, o) => n + o.removedLinks, 0);
    if (removed) notes.push(`ตัดลิงก์ที่ AI ใส่มาเองออก ${removed} ลิงก์ (ไม่เคยมีในแชท/คำตอบเดิม) — ถ้าต้องใช้ลิงก์ให้ใส่เอง`);
    if (options.some((o) => o.blanks)) notes.push("มีช่อง ___ ให้เติมข้อมูลเอง");
    if (!refs.length) notes.push("ไม่พบคำตอบเก่าที่ใกล้เคียง — ตรวจเนื้อหาให้ดีก่อนส่ง");
    else if (!usedAll.size) notes.push("AI ไม่ได้ใช้คำตอบเก่าอ้างอิง — อ่านเนื้อหาให้ดีก่อนส่ง");
    const result = {
      ok: true,
      reply: options[0].reply,
      confidence: options[0].confidence,
      options: options.map(({ label, reply, confidence }) => ({ label, reply, confidence })),
      note: notes.filter(Boolean).join(" · ").slice(0, 400),
      model: CLAUDE_DRAFT_MODEL,
      sources: refs.map((r, i) => ({ n: i + 1, kind: r.kind, title: r.title, uses: r.kind === "pattern" ? r.uses : null, used: usedAll.has(i + 1), text: r.a_text.slice(0, 160) })),
    };
    cacheSet(cacheKey, row.id, "ai_draft", "-", result).catch(() => {});
    return json(result);
  } catch (e) {
    return json({ ok: false, error: String((e as Error)?.message || e) }, 500);
  }
});
