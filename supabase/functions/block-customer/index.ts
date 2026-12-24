// supabase/functions/block-customer/index.ts
// บล็อก/ปลดบล็อกแชทลูกค้า (สแปม) — ตั้ง blocked_at ผ่าน service role (client แก้เองไม่ได้ตาม RLS)
// body: { id: string, block: boolean, reason?: string, spam?: true }
//   spam = แอดมินเลือกสถานะ "สแปม" (14 ธ.ค. 69) → ตั้ง lead_interest = 'spam' ด้วย · ปลดบล็อกแล้วสถานะสแปมถูกล้าง
// บล็อก/ปลดบล็อกในเพจ Facebook ด้วย (Graph API /{page}/blocked) — ลูกค้าส่งข้อความหาเพจไม่ได้อีกจนกว่าจะปลด
//   Instagram / LINE ไม่มีคำสั่งบล็อกให้ใช้ → บล็อกเฉพาะในระบบเรา · เพจดูอย่างเดียว (Jr 1Shot) ไม่แตะ Meta
//   บล็อกใน Meta ไม่สำเร็จ ≠ ล้มทั้งคำขอ — ในระบบยังบล็อก แล้วบอกเหตุผลกลับไป (meta.error)
import { loadChatPageRules, canSeeChatPage, isReadOnlyChatPage } from "../_shared/chat-pages.ts";
import { getMetaMessagingContext } from "../_shared/meta.ts";
import { getMetaPages } from "../_shared/meta-pages.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authorizeRequest } from "../_shared/permissions.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const GRAPH_BASE = "https://graph.facebook.com/v22.0";

// บล็อก/ปลดบล็อก PSID ในเพจ Facebook — คืน { ok, skipped?, error? }
async function metaBlock(row: { page_id: string; psid: string | null; source: string | null }, block: boolean, readOnly: boolean) {
  if (row.source === "line") return { ok: false, skipped: "LINE ไม่มีคำสั่งบล็อกจากภายนอก — บล็อกเฉพาะในระบบนี้ (บล็อกใน LINE OA Manager เองได้)" };
  if (row.source === "telegram") return { ok: false, skipped: "บล็อกเฉพาะในระบบนี้ — ถ้าต้องการบล็อกในแอป Telegram ให้ทำจากบัญชีนั้นเอง" };
  if (row.source === "instagram") return { ok: false, skipped: "Instagram ไม่มีคำสั่งบล็อกผ่าน API — บล็อกเฉพาะในระบบนี้" };
  if (readOnly) return { ok: false, skipped: "เพจดูอย่างเดียว — ไม่บล็อกในเพจ" };
  if (!row.psid || !/^\d+$/.test(String(row.psid))) return { ok: false, skipped: "ไม่มีรหัสลูกค้า (PSID) ของเพจ" };
  try {
    const meta = await getMetaMessagingContext();
    const pd = await getMetaPages(GRAPH_BASE, meta.token, { mustIncludePageId: row.page_id, cacheKey: meta.cacheKey });
    const pageTok = (pd?.data ?? []).find((p: any) => p.id === row.page_id)?.access_token;
    if (!pageTok) return { ok: false, error: "ไม่พบ access token ของเพจนี้" };
    const form = new URLSearchParams({ access_token: pageTok, psid: block ? JSON.stringify([String(row.psid)]) : String(row.psid) });
    const r = await fetch(`${GRAPH_BASE}/${row.page_id}/blocked`, {
      method: block ? "POST" : "DELETE", body: form, signal: AbortSignal.timeout(15_000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return { ok: false, error: j?.error?.message || `Meta ตอบ ${r.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e) };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "content-type": "application/json" } });
  try {
    const auth = await authorizeRequest(req, { tab: ["inbox", "chat"] });
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await req.json().catch(() => ({}));
    const id = String(body?.id || "").trim();
    const block = body?.block !== false;   // ค่าเริ่มต้น = บล็อก
    const spam = body?.spam === true;
    const reason = body?.reason ? String(body.reason).slice(0, 300) : spam ? "สแปม" : null;
    if (!id) return json({ ok: false, error: "ไม่มีรหัสแชท" }, 400);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // สิทธิ์ตอบแชทไม่ผูกกับเพจ — ใครเข้าหน้าตอบแชทได้ ก็ตอบได้ทุกเพจและทุก LINE OA
    const { data: row } = await admin.from("chat_customers").select("id, page_id, psid, source, lead_interest").eq("id", id).maybeSingle();
    if (!row) return json({ ok: false, error: "ไม่พบแชทนี้" }, 404);
    const rules = await loadChatPageRules(admin);
    if (!canSeeChatPage(rules, row.page_id, auth.permission?.email ?? null)) return json({ ok: false, error: "ไม่มีสิทธิ์ดูแชทเพจนี้" }, 403);

    const nowIso = new Date().toISOString();
    const who = auth.permission?.email || "unknown";
    const patch: Record<string, unknown> = block
      ? { blocked_at: nowIso, blocked_by: who, blocked_reason: reason, unread: false, awaiting_reply: false, updated_at: nowIso }
      : { blocked_at: null, blocked_by: null, blocked_reason: null, updated_at: nowIso };
    if (block && spam) Object.assign(patch, { lead_interest: "spam", lead_interest_reason: null, lead_interest_at: nowIso, lead_interest_by: who });
    if (!block && row.lead_interest === "spam") Object.assign(patch, { lead_interest: null, lead_interest_at: null, lead_interest_by: null });
    const { error } = await admin.from("chat_customers").update(patch).eq("id", id);
    if (error) throw error;

    const meta = await metaBlock(row as any, block, isReadOnlyChatPage(rules, row.page_id));
    if (meta.error) console.warn("[block-customer meta]", id, meta.error);
    const out: Record<string, unknown> = { ok: true, id, blocked: block, meta };
    for (const k of ["lead_interest", "lead_interest_at", "lead_interest_by"]) if (k in patch) out[k] = patch[k];
    return json(out);
  } catch (err) {
    return json({ ok: false, error: String(err instanceof Error ? err.message : err) }, 500);
  }
});
