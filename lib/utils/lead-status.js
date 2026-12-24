// ตั้งสถานะลูกค้า (เปิดบัญชี/สนใจ/ไม่สนใจ/สแปม) จากหน้าไหนก็ได้ — ใช้ในหน้าจัดการลูกค้า (14 ธ.ค. 69)
//   สแปม = block-customer { spam: true } → บล็อกในระบบ + ในเพจ Facebook
//   ออกจากสแปม/ห้องที่บล็อกไว้ = ปลดบล็อกก่อน (ทั้งสองที่) แล้วค่อยตั้งสถานะใหม่
//   สถานะอื่น = chat-lead-screen action "set" (กดสถานะเดิมซ้ำ = ล้าง)
// ตั้งได้เฉพาะแชท BeSight + LINE OA BeSight + Telegram (ฝั่ง server เช็คซ้ำ)
import { supabase } from "@/lib/supabase/client";
import { readFunctionErrorMessage } from "@/lib/utils/errors";
import { hasLeadStatus } from "@/lib/constants/chat-pages";

export const canSetLeadStatus = (row) => !!row && hasLeadStatus(row.page_id) && row.source !== "comment";

// สถานะที่แสดง — ห้องที่บล็อกไว้ถือเป็นสแปมเสมอ
export const leadStatusKey = (row) => (row?.blocked_at ? "spam" : row?.lead_interest || null);

async function invoke(fn, body) {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error || !data?.ok) return { ok: false, error: data?.error || (error ? await readFunctionErrorMessage(error) : "") || "ไม่สำเร็จ" };
  return { ok: true, data };
}

const metaNote = (meta, block) => {
  if (!meta) return "";
  if (meta.ok) return block ? "บล็อกในเพจ Facebook แล้ว" : "ปลดบล็อกในเพจ Facebook แล้ว";
  if (meta.error) return `${block ? "บล็อก" : "ปลดบล็อก"}ในเพจ Facebook ไม่สำเร็จ: ${meta.error}`;
  return meta.skipped || "";
};

// คืน { ok, patch, note?, error? } — patch ใช้อัปเดตแถวบนจอได้ทันที
export async function applyLeadStatus(row, key) {
  if (!canSetLeadStatus(row)) return { ok: false, error: "ตั้งสถานะได้เฉพาะแชท BeSight / LINE OA BeSight / Telegram" };
  const cur = leadStatusKey(row);
  if (key === "spam") {
    if (cur === "spam") return { ok: true, patch: {} };
    const r = await invoke("block-customer", { id: row.id, block: true, spam: true });
    if (!r.ok) return r;
    return {
      ok: true,
      patch: { blocked_at: new Date().toISOString(), lead_interest: "spam", lead_interest_by: r.data.lead_interest_by ?? null, awaiting_reply: false, unread: false },
      note: metaNote(r.data.meta, true),
    };
  }
  let patch = {};
  let note = "";
  if (row.blocked_at || cur === "spam") {
    const r = await invoke("block-customer", { id: row.id, block: false });
    if (!r.ok) return r;
    patch = { blocked_at: null, lead_interest: null };
    note = metaNote(r.data.meta, false);
  }
  const level = cur === key ? null : key;
  const r = await invoke("chat-lead-screen", { action: "set", id: row.id, level });
  if (!r.ok) return { ...r, patch };
  for (const k of ["lead_interest", "lead_interest_at", "lead_interest_by"]) if (k in r.data) patch[k] = r.data[k];
  return { ok: true, patch, note };
}
