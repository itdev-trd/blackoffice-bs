"use client";

import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Tv,
  RefreshCw,
  Upload,
  FileDown,
  Search,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  ArrowUpDown,
  X,
  Sparkles,
  MapPin,
  Copy,
  Pencil,
  MessageSquare,
  SlidersHorizontal,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { pushLeadStageToMeta, pushStageLabelToMeta } from "@/lib/utils/lead-stage";
import { beToCe, bangkokDate } from "@/lib/utils/date";
import { hasFullData } from "@/lib/constants/roles";
import { COUNTRIES, normalizeCountry } from "@/lib/constants/countries";
import { logActivity } from "@/lib/utils/activity";
import { isChatPage, isReadOnlyChatPage, BESIGHT_PAGE_ID, loadChatPageAccess } from "@/lib/constants/chat-pages";
const IG_OPTION = "besight:instagram";   // ค่าในตัวเลือกเพจของรีพอร์ต — ไม่ใช่ page_id จริง
import { lsGet, lsSet } from "@/lib/utils/storage";
import { readFunctionErrorMessage } from "@/lib/utils/errors";
import { CAMPAIGNS_KEY, campaignRunning, keepsLongerAccess } from "@/lib/tv/campaigns";
import { getCustomerDateRange } from "@/lib/customer-date-filter";
import Spinner from "@/components/shared/Spinner";
import { EmptyState, SearchInput, FilterPill, Dialog, Button } from "@/components/ui";
import { EditableCell } from "@/components/features/settings/SettingsTab";
import { CHAT_STAGES } from "@/lib/constants/settings";
import { LEAD_INTEREST, leadInterestOf } from "@/lib/constants/lead-interest";
import { applyLeadStatus, canSetLeadStatus, leadStatusKey } from "@/lib/utils/lead-status";
import { EMPTY_ADDRESS, ADDRESS_FIELDS, parseAddress, formatAddress, hasAddress, cleanAddress, isBangkok, shortArea } from "@/lib/customer-address";

// ชื่อช่องภาษาคน ใช้บอกแอดมินว่า AI ตอบช่องไหนเพี้ยน
const AI_FIELD_LABEL = { trade_id: "ไอดีเทรด", email: "อีเมล", tv_username: "User TradingView", phone: "เบอร์โทร" };

// ปุ่มลองใหม่ของการสแกน AI — ใช้ซ้ำทุกกรณีที่ AI ไม่ให้คำตอบที่เอาไปใช้ได้
// เหตุผลที่ต้องมี: เดิมพอ AI เพี้ยนหรือหาไม่เจอ หน้าจอขึ้นข้อความอธิบายลอย ๆ แล้วจบ
// แอดมินไม่รู้ว่าต้องทำอะไรต่อ (กดปุ่มสแกนซ้ำก็ต้องเลื่อนขึ้นไปหา)
function RetryAiButton({ onClick, label = "ลองใหม่อีกครั้ง" }) {
  return (
    <button type="button" onClick={onClick}
      className="inline-flex items-center gap-1 rounded-full border border-brand-400/60 px-2.5 py-1 text-[10.5px] font-semibold text-brand-600 hover:bg-[var(--surface)]">
      <Sparkles size={11} /> {label}
    </button>
  );
}
import {
  customerDatabaseReportCache,
  getCustomerDatabaseViewCache,
  setCustomerDatabaseViewCache,
} from "@/lib/customerdb-cache";

// คีย์จำ "เพจ + ช่วงเวลา" ที่ดึงรายงานล่าสุด เพื่อโหลดให้อัตโนมัติในรอบถัดไป
const LAST_REPORT_KEY = "ui.customerdb.lastReport";

// standalone = อยู่ในการ์ดของตัวเอง จึงไม่ต้องมีเส้นคั่นด้านบน
// (เส้นนั้นมีไว้ตอนถูกวางต่อท้ายพาเนลข้อมูลลูกค้าในหน้าตอบแชท ถ้าติดมาด้วยจะกลายเป็นเส้นลอยไร้ที่มา)
export function TradeIdChecker({ darkMode = false, standalone = false }) {
  const [tid, setTid] = useState("");
  const [broker, setBroker] = useState("xm");   // xm | exness
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const isEx = broker === "exness";
  async function check(force = false) {
    const id = tid.trim();
    if (!id || busy) return;
    setBusy(true); setRes(null);
    const { data, error } = await supabase.functions.invoke("verify-trade-id", { body: { trade_id: id, ...(isEx ? { broker: "exness" } : {}), ...(force ? { force: true } : {}) } });
    setBusy(false);
    if (error || !data?.ok) { setRes({ error: data?.error || error?.message || "เช็คไม่สำเร็จ — อาจยังไม่ได้ deploy ฟังก์ชัน verify-trade-id" }); return; }
    setRes(data);
    logActivity("check_trade_id", { trade_id: id, broker, pass: !!data.pass, via: data.via });
  }
  const exInfo = (r) => [r.account_type, r.country, r.reg_date && `สมัคร ${r.reg_date}`].filter(Boolean).join(" · ");
  return (
    <div className={`${darkMode ? "chat-trade-checker" : ""} ${standalone ? "" : "border-t border-[var(--line)] pt-3 mt-1"} space-y-1.5`}>
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs text-[var(--ink-3)] flex items-center gap-1"><CheckCircle2 size={13} /> เช็คไอดีเทรด ({isEx ? "Exness" : "XM"})</label>
        <div className="flex rounded-lg border border-[var(--line-strong)] overflow-hidden text-[11px]">
          {[["xm", "XM"], ["exness", "Exness"]].map(([k, label]) => (
            <button key={k} type="button" onClick={() => { setBroker(k); setRes(null); }}
              className={`px-2 py-0.5 font-medium ${broker === k ? "bg-brand-600 text-white" : "text-[var(--ink-3)]"}`}>{label}</button>
          ))}
        </div>
      </div>
      <div className="flex gap-1.5">
        <input
          value={tid}
          onChange={(e) => { setTid(e.target.value); if (res) setRes(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") check(); }}
          inputMode="numeric" placeholder={isEx ? "วางเลขบัญชี Exness" : "วางเลขไอดีเทรด"}
          className="flex-1 min-w-0 rounded-lg border border-[var(--line-strong)] px-2 py-1.5 text-sm" />
        <button onClick={() => check()} disabled={busy || !tid.trim()}
          className="shrink-0 bg-brand-600 text-white rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50 flex items-center gap-1.5">
          {busy ? <Loader2 className="animate-spin" size={14} /> : null} เช็ค
        </button>
      </div>
      {busy && isEx && <div className="text-[11px] text-[var(--ink-3)]">ระบบ Exness ตอบช้า/ล้มบ่อย กำลังลองซ้ำให้อัตโนมัติ...</div>}
      {res && (res.error
        ? <div className="text-xs text-rose-600 bg-rose-50 rounded-lg px-3 py-2">{res.error}</div>
        : res.pass
          ? <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              <div className="font-semibold flex items-center gap-1"><CheckCircle2 size={14} /> {res.broker === "exness" ? "บัญชี Exness อยู่ใต้ BeSight" : `ไอดีผ่าน (เช็คจาก${res.via === "email" ? "อีเมล" : " API"})`}</div>
              {res.broker === "exness" && (exInfo(res) || res.platform) && <div className="text-[11px] text-emerald-600 mt-0.5">{exInfo(res) || [res.platform, res.insertdate && `สมัคร ${res.insertdate}`].filter(Boolean).join(" · ")}</div>}
              {res.broker !== "exness" && res.via === "email" && (res.platform || res.insertdate) && (
                <div className="text-[11px] text-emerald-600 mt-0.5">{[res.platform, res.insertdate].filter(Boolean).join(" · ")}</div>
              )}
            </div>
          : res.upstream_error
            ? <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                <div className="font-medium flex items-center gap-1"><AlertTriangle size={14} /> ระบบเช็ค{res.broker === "exness" ? " Exness" : ""}ไม่ตอบ — ยังสรุปไม่ได้ว่าผ่านหรือไม่</div>
                <button type="button" onClick={() => check(true)} className="mt-1 underline text-[11px]">ลองใหม่</button>
              </div>
            : <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 font-medium">
                <div className="flex items-center gap-1"><AlertTriangle size={14} /> {res.broker === "exness" ? "บัญชีนี้ไม่ได้อยู่ใต้ BeSight" : "เช็คทั้งสองช่องทางแล้วไม่ผ่าน"}</div>
                {res.can_force && <button type="button" onClick={() => check(true)} className="mt-1 underline text-[11px] font-normal">เช็คสดอีกครั้ง (ผลนี้มาจากแคช)</button>}
              </div>
      )}
    </div>
  );
}

// ช่องทางที่ลูกค้าติดต่อเข้ามา — อ่านจากแหล่งของแชทเอง ไม่ต้องให้แอดมินเลือกซ้ำ
// (key ต้องตรงกับ check constraint ของ tv_access.contact_channel)
// LINE OA ไม่ผูกกับเพจ Facebook — page_id ของมันคือ "line:<id>" · IG แยกด้วย source
// ที่เหลือ (Messenger/คอมเมนต์เพจ/มาจากแอด) ล้วนอยู่บนเพจ Facebook
const CHANNEL_LABELS = { line: "LINE", telegram: "Telegram", facebook: "Facebook", instagram: "Instagram" };
const contactChannelOfChat = (row) => {
  if (row?.source === "line" || String(row?.page_id || "").startsWith("line:")) return "line";
  if (row?.source === "telegram") return "telegram";
  if (row?.source === "instagram") return "instagram";
  return row?.page_id ? "facebook" : "";
};

// ที่อยู่ลูกค้า — กล่องแยกของตัวเอง มีปุ่มบันทึกของตัวเอง ไม่ผูกกับไอดีเทรด/สิทธิ์อินดิเคเตอร์เลย
// draft = ข้อความที่แอดมินกด "ใช้เป็นที่อยู่ลูกค้า" จากข้อความในแชท ({ text, at }) → เปิดโหมดแก้พร้อมแยกช่องให้
// ยังไม่บันทึกจนกว่าแอดมินจะตรวจแล้วกด "บันทึกที่อยู่" (ตัวแยกอัตโนมัติเดาผิดได้ โดยเฉพาะที่อยู่ต่างประเทศ)
export function CustomerAddressBox({ row, onSaved, draft = null, compact = false }) {
  const toForm = (a) => ({ ...EMPTY_ADDRESS, ...Object.fromEntries(ADDRESS_FIELDS.map((k) => [k, a?.[k] || ""])) });
  const saved = row?.address && typeof row.address === "object" ? row.address : null;
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState(() => toForm(saved));
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);     // {ok, text}
  const [copied, setCopied] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => { setF(toForm(saved)); setEditing(false); setPaste(""); setMsg(null); /* eslint-disable-next-line */ }, [row?.id]);
  useEffect(() => { if (!editing) setF(toForm(saved)); /* eslint-disable-next-line */ }, [saved?.updated_at]);

  // กดมาจากข้อความในแชท — แยกช่องทับเฉพาะช่องที่แยกได้ ช่องที่แยกไม่ได้คงค่าเดิมไว้
  useEffect(() => {
    if (!draft?.text) return;
    const p = parseAddress(draft.text);
    setF((cur) => {
      const next = { ...cur };
      for (const k of ADDRESS_FIELDS) if (p[k]) next[k] = p[k];
      return next;
    });
    setPaste(draft.text);
    setEditing(true); setMsg(null);
    setTimeout(() => boxRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 50);
  }, [draft?.at]);

  const set = (k, v) => setF((cur) => ({ ...cur, [k]: v }));
  const applyPaste = () => {
    const p = parseAddress(paste);
    setF((cur) => { const next = { ...cur }; for (const k of ADDRESS_FIELDS) if (p[k]) next[k] = p[k]; return next; });
  };

  async function save(clear = false) {
    if (busy || !row?.id) return;
    const address = clear ? null : cleanAddress(f);
    if (!clear && !hasAddress(address)) { setMsg({ ok: false, text: "ยังไม่มีที่อยู่ — กรอกอย่างน้อยที่อยู่หรือจังหวัด" }); return; }
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.functions.invoke("save-lead-fields", { body: { id: row.id, action: "save_address", address } });
    setBusy(false);
    if (error || !data?.ok) { setMsg({ ok: false, text: "บันทึกไม่สำเร็จ: " + (data?.error || (await readFunctionErrorMessage(error)) || "ลองใหม่") }); return; }
    logActivity(clear ? "clear_customer_address" : "save_customer_address", { id: row.id, customer_name: row?.customer_name });
    onSaved?.({ address: data.address });
    setF(toForm(data.address)); setEditing(false); setPaste("");
    setMsg({ ok: true, text: clear ? "ลบที่อยู่แล้ว" : "✓ บันทึกที่อยู่แล้ว" });
  }

  async function copy() {
    try { await navigator.clipboard.writeText(formatAddress(saved)); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { setMsg({ ok: false, text: "คัดลอกไม่ได้ — เบราว์เซอร์ไม่อนุญาต" }); }
  }

  const bkk = isBangkok(f.province);
  const inCls = "mt-0.5 w-full rounded-lg border border-[var(--line-strong)] px-2 py-1.5 text-sm";
  const inp = (k, label, ph, span = false) => (
    <div className={`min-w-0 ${span ? "col-span-2" : ""}`}>
      <label className="text-[11px] text-[var(--ink-3)]">{label}</label>
      <input value={f[k]} onChange={(e) => set(k, e.target.value)} placeholder={ph} className={inCls} />
    </div>
  );
  const by = saved?.updated_by ? String(saved.updated_by).split("@")[0] : "";
  const at = saved?.updated_at ? new Date(saved.updated_at).toLocaleString("th-TH", { day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";

  return (
    <div ref={boxRef} className={`rounded-lg border border-[var(--line-strong)] ${compact ? "p-2" : "p-2.5"} space-y-2`}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold text-[var(--ink-2)] flex items-center gap-1"><MapPin size={12} /> ที่อยู่ลูกค้า</div>
        {!editing && hasAddress(saved) && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={copy} title="คัดลอกที่อยู่ (ชื่อ เบอร์ ที่อยู่) ไปวางใบจ่าหน้า/ขนส่ง"
              className="inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] hover:bg-[var(--ground)]">
              {copied ? <CheckCircle2 size={11} /> : <Copy size={11} />} {copied ? "คัดลอกแล้ว" : "คัดลอก"}
            </button>
            <button type="button" onClick={() => { setEditing(true); setMsg(null); }}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] hover:bg-[var(--ground)]">
              <Pencil size={11} /> แก้ไข
            </button>
          </div>
        )}
      </div>

      {!editing && (hasAddress(saved) ? (
        <div className="space-y-1">
          <div className="text-[12.5px] leading-relaxed text-[var(--ink-2)] whitespace-pre-line break-words">{formatAddress(saved)}</div>
          {saved.note && <div className="text-[11px] text-[var(--ink-3)]">หมายเหตุ: {saved.note}</div>}
          {(by || at) && <div className="text-[10px] text-[var(--ink-3)]">บันทึกโดย {by || "-"}{at ? ` · ${at}` : ""}</div>}
        </div>
      ) : (
        <button type="button" onClick={() => { setEditing(true); setMsg(null); }}
          className="w-full rounded-lg border border-dashed border-[var(--line-strong)] px-2 py-2 text-[12px] text-[var(--ink-3)] hover:bg-[var(--ground)]">
          + เพิ่มที่อยู่ลูกค้า
        </button>
      ))}

      {editing && (
        <div className="space-y-2">
          <div>
            <label className="text-[11px] text-[var(--ink-3)]">วางข้อความที่อยู่ที่ลูกค้าส่งมา (ไม่บังคับ)</label>
            <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={compact ? 2 : 3}
              placeholder={"เช่น สมชาย ใจดี 081-234-5678\n99/1 ม.5 ต.สุเทพ อ.เมือง จ.เชียงใหม่ 50200"}
              className="mt-0.5 w-full rounded-lg border border-[var(--line-strong)] px-2 py-1.5 text-sm resize-y" />
            <button type="button" onClick={applyPaste} disabled={!paste.trim()}
              className="mt-1 inline-flex items-center gap-1 rounded-full border border-brand-400/50 px-2 py-0.5 text-[10.5px] font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-50">
              <Sparkles size={11} /> แยกช่องให้อัตโนมัติ
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {inp("name", "ชื่อผู้รับ", row?.customer_name || "ชื่อ-นามสกุล")}
            {inp("phone", "เบอร์ผู้รับ", row?.phone || "เบอร์โทร")}
            {inp("line1", "บ้านเลขที่ / หมู่ / ซอย / ถนน", "99/1 ม.5 ถ.สุเทพ", true)}
            {inp("subdistrict", bkk ? "แขวง" : "ตำบล / แขวง", "")}
            {inp("district", bkk ? "เขต" : "อำเภอ / เขต", "")}
            {inp("province", "จังหวัด", "")}
            {inp("postcode", "รหัสไปรษณีย์", "")}
            {inp("note", "หมายเหตุ (เช่น จุดสังเกต/เวลาที่สะดวก)", "", true)}
          </div>
          {hasAddress(cleanAddress(f)) && (
            <div className="rounded-lg bg-[var(--ground)] px-2 py-1.5 text-[11.5px] text-[var(--ink-3)] whitespace-pre-line break-words">
              <span className="text-[10px] text-[var(--ink-3)]">จะแสดงเป็น</span>{"\n"}{formatAddress(cleanAddress(f))}
            </div>
          )}
          <div className="flex gap-1.5">
            <button type="button" onClick={() => save(false)} disabled={busy}
              className="flex-1 rounded-lg bg-emerald-700 text-white px-3 py-1.5 text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50 flex items-center justify-center gap-1.5">
              {busy ? <Loader2 className="animate-spin" size={13} /> : <CheckCircle2 size={13} />} บันทึกที่อยู่
            </button>
            <button type="button" onClick={() => { setEditing(false); setF(toForm(saved)); setPaste(""); setMsg(null); }} disabled={busy}
              className="shrink-0 rounded-lg border border-[var(--line-strong)] px-3 py-1.5 text-sm text-[var(--ink-2)] hover:bg-[var(--ground)] disabled:opacity-50">
              ยกเลิก
            </button>
          </div>
          {hasAddress(saved) && (
            <button type="button" onClick={() => { if (confirm("ลบที่อยู่ของลูกค้ารายนี้?")) save(true); }} disabled={busy}
              className="text-[10.5px] text-rose-500 hover:underline disabled:opacity-50">ลบที่อยู่นี้</button>
          )}
        </div>
      )}
      {msg && <div className={`text-[11px] ${msg.ok ? "text-emerald-600" : "text-rose-600"}`}>{msg.text}</div>}
    </div>
  );
}

// แอดมินป้อนข้อมูลลูกค้าเอง (ไอดีเทรด/TradingView/เบอร์/อีเมล) จากหน้าตอบแชท
// บันทึกผ่าน save-lead-fields → มาร์ค manual_data + ผู้ป้อน · AI/sync/webhook จะไม่แก้ทับ
// compact = เวอร์ชันย่อสำหรับกล่องตอบแชท ซึ่งพื้นที่จำกัดและมีแท็บบอกอยู่แล้วว่านี่คือ "ข้อมูลลูกค้า"
// จึงตัดหัวข้อซ้ำ ย่อคำอธิบาย และลดระยะห่าง — ที่อื่น (แผงขวา/หน้าจัดการลูกค้า) ยังเหมือนเดิม
// section (14 ธ.ค. 69 — Danai ขอแยก "เพิ่มสิทธิ์อินดิเคเตอร์" ออกมาไว้แบบเดียวกับ "เช็คไอดีเทรด"):
//   "all" = ฟอร์มเดิมครบ · "data" = ข้อมูลลูกค้าอย่างเดียว (ไม่มีส่วน TV) · "tv" = เพิ่มสิทธิ์อินดิเคเตอร์อย่างเดียว
//   สองอินสแตนซ์ (data + tv) อยู่พร้อมกันได้ — ช่องในฟอร์ม resync จาก row ทุกครั้งที่บันทึก
// ร่างที่แอดมินพิมพ์ค้างไว้ในฟอร์มของแต่ละแชท — บนมือถือฟอร์มอยู่ในแผ่นเลื่อน แอดมินปิดแผ่นไป
// ก๊อปข้อความในแชทแล้วเปิดใหม่ ฟอร์มเคยรีเซ็ตเป็นค่าที่บันทึกไว้ (ต้องกรอกใหม่หมด) — เก็บไว้ในหน่วยความจำ
// ของแท็บนี้ ล้างเองเมื่อค่าในฟอร์มตรงกับที่บันทึกแล้ว (15 ธ.ค. 69)
const formDrafts = new Map();   // chat id → { f, pineIds, ib, cycle }

export function CustomerDataForm({ row, onSaved, darkMode = false, compact = false, addressDraft = null, section = "all", hideWhenOff = false }) {
  // country อยู่ในฟอร์มเดียวกัน — ตัวตรวจอัตโนมัติเดาไม่ได้ทุกภาษา (อังกฤษ/ตากาล็อกเดาไม่ได้เลย)
  // แอดมินที่คุยอยู่รู้ดีที่สุด และค่าที่คนระบุจะไม่ถูกตัวตรวจเขียนทับ (country_source = manual)
  const [f, setF] = useState({ trade_id: "", username: "", phone: "", email: "", country: "", broker: "XM" });
  const [fRowId, setFRowId] = useState(null);   // f เป็นของแชทไหน — กันเก็บร่างของแชทก่อนหน้าไปใส่แชทใหม่
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);   // {ok, text}
  const [grantSuccess, setGrantSuccess] = useState(null);   // { username, items, fails } — popup ยืนยันตอนเพิ่มสิทธิ์ TV สำเร็จ
  // บัญชี TradingView ที่ลูกค้ารายนี้มีสิทธิ์อยู่แล้ว (ถ้ามี) — หาโดยจับคู่ trade_id ก่อน (นิ่งกว่า)
  // แล้วค่อย fallback username · ใช้ตอนลูกค้าเปลี่ยนชื่อ TradingView หรือเปลี่ยนบัญชีเทรด จะได้แก้ของเดิม
  // (revoke ชื่อเก่า + grant ชื่อใหม่ในสคริปต์เดิม) แทนที่จะไปสร้างสิทธิ์ใหม่ซ้อนทับ
  const [linkedTv, setLinkedTv] = useState(null);   // null | { indicators, username, trade_id }
  // ช่องกรอกของกล่อง "เปลี่ยนชื่อ/บัญชีเทรด" แยกออกมาต่างหาก ไม่ใช้ร่วมกับ f (ช่องของ "ข้อมูลลูกค้า"/
  // "เพิ่มสิทธิ์ TradingView" ด้านล่าง) — กันสับสนว่ากำลังจะ "เปลี่ยนของเดิม" หรือ "เพิ่มสิทธิ์ใหม่" กันแน่
  const [tvEditUsername, setTvEditUsername] = useState("");
  const [tvEditTradeId, setTvEditTradeId] = useState("");
  const [tvUpdateBusy, setTvUpdateBusy] = useState(false);
  const [tvUpdateMsg, setTvUpdateMsg] = useState(null);   // {ok, text}
  const [revokingId, setRevokingId] = useState(null);   // id ของ tv_access ที่กำลังถอน
  // ให้ AI อ่านบทสนทนาแล้วเสนอว่าเลข/ข้อความไหนคืออะไร — เสนอเท่านั้น ไม่เติมลงช่องเองจนแอดมินกดรับ
  // regex แยกไม่ออกว่าเลขไหนคือเลขบัญชี เบอร์โทร หรือยอดเงิน แต่ AI อ่านบริบทได้
  const [aiBusy, setAiBusy] = useState(false);
  const [ai, setAi] = useState(null);     // { suggestion, evidence, confidence, note } | { error }
  // ฟีเจอร์ TV ในหน้าแชท — เห็นเฉพาะแอดมินจนกว่าจะกดปล่อย (settings.tv_features.released)
  const [tvAllowed, setTvOn] = useState(false);
  // เพจดูอย่างเดียว (เช่น Jr 1Shot) = เก็บข้อมูลลูกค้าอย่างเดียว ไม่มีเพิ่ม/ต่อสิทธิ์ Indicator หรือกิจกรรม
  const tvOn = tvAllowed && !isReadOnlyChatPage(row?.page_id);
  const isData = section === "data";
  const isTv = section === "tv";
  const tvUi = tvOn && !isData;   // ส่วน TV ทั้งหมด (ประเภทลูกค้า/สคริปต์/ต่ออายุ/กิจกรรม) — ไม่โชว์ในฟอร์มข้อมูลอย่างเดียว
  const [scripts, setScripts] = useState([]);
  // กิจกรรมแจก Indicator (ตั้งที่ ตั้งค่า › กิจกรรมแจก Indicator) — ไม่ต้องมีไอดีเทรด ใส่แค่ user TV
  const [campaigns, setCampaigns] = useState([]);
  const [campOpen, setCampOpen] = useState(false);
  const [campId, setCampId] = useState("");
  const [campScripts, setCampScripts] = useState([]);   // tv_scripts ทุกตัว (กิจกรรมอาจแจกสคริปต์ของแบรนด์อื่นที่ไม่ได้ผูกเพจนี้)
  const [pineIds, setPineIds] = useState([]);   // เลือก Indicator ได้หลายอัน
  // วันหมดอายุแยกต่อสคริปต์ — { [pine_id]: { mode, days, expDate } }
  const [dur, setDur] = useState({});
  const getDur = (pid) => dur[pid] || { mode: "days", days: 30, expDate: "" };
  const setDurFor = (pid, patch) => setDur((d) => ({ ...d, [pid]: { ...getDur(pid), ...patch } }));
  const toggleScript = (pid, on) => {
    setPineIds((cur) => on ? cur.filter((p) => p !== pid) : [...cur, pid]);
    // ลูกค้าซื้อ: สคริปต์ที่เพิ่งติ๊กใช้ระยะตามรอบที่ซื้อ (รายปี = 365 วัน · ตลอดชีพ)
    if (!on) setDur((d) => (d[pid] ? d : { ...d, [pid]: { mode: "days", days: 30, expDate: "", ...(!ib ? CYCLE_DUR[cycle] : {}) } }));
  };
  const durLabel = (d) => d.mode === "lifetime" ? "ตลอดชีพ" : d.mode === "date" ? `ถึง ${d.expDate ? new Date(`${d.expDate}T00:00:00+07:00`).toLocaleDateString("th-TH", { day: "2-digit", month: "short", year: "2-digit" }) : "—"}` : `${Number(d.days) || 30} วัน`;
  const todayTH = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  // เช็คเลขบัญชีทั้ง XM และ Exness (Exness = เช็คว่าบัญชีอยู่ใต้ BeSight ผ่าน verify-trade-id broker:"exness")
  const isExness = f.broker === "Exness";
  // ลูกค้าต่อ IB ใต้เรา (ต้องมีไอดีเทรด + เช็คกับ broker) หรือไม่ต่อ IB = ซื้ออินดิเคเตอร์ (ใส่แค่ user TV)
  // สมาชิกที่ไม่มีไอดีเทรดจะไม่ถูกต่ออายุอัตโนมัติจากยอด Lot — หมดตามวันที่ให้ไว้
  const [ib, setIb] = useState(true);
  // ลูกค้าซื้อ: รอบที่ซื้อ → จดลง tv_access.billing_cycle (ไว้เช็คว่าต่ออายุหรือยัง) + ตั้งระยะสิทธิ์ให้ตรงรอบ
  const [cycle, setCycle] = useState("monthly");
  const CYCLE_DUR = { monthly: { mode: "days", days: 30 }, yearly: { mode: "days", days: 365 }, lifetime: { mode: "lifetime" } };
  const pickCycle = (c) => {
    setCycle(c);
    setDur((d) => Object.fromEntries(pineIds.map((pid) => [pid, { ...(d[pid] || { expDate: "" }), ...CYCLE_DUR[c] }])));
  };
  useEffect(() => {
    // เคยให้สิทธิ์แค่ user TV โดยไม่มีไอดีเทรด = ลูกค้าซื้อ → เปิดมาที่ "ไม่ต่อ IB" เลย
    const d = formDrafts.get(row?.id);
    setIb(d ? d.ib : !(String(row?.username || "").trim() && !String(row?.trade_id || "").trim()));
    setCycle(d?.cycle || "monthly");
    if (d?.pineIds?.length) setPineIds(d.pineIds);
  }, [row?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  // คืน null = ผ่าน · ข้อความ = ไม่ผ่าน/เช็คไม่ได้ (บอกแอดมินตรงๆ ว่าเป็นแบบไหน)
  // Exness ส่ง force เสมอ — บัญชีเพิ่งเปิดมักยังไม่ขึ้นใต้ BeSight ถ้าใช้ผลไม่ผ่านที่แคชไว้ จะติดอยู่อย่างนั้น
  async function verifyTradeId(id, verb) {
    const { data: vt, error: ve } = await supabase.functions.invoke("verify-trade-id", { body: { trade_id: id, ...(isExness ? { broker: "exness", force: true } : {}) } });
    if (ve || !vt?.ok) return "เช็คไอดีเทรดไม่สำเร็จ: " + (vt?.error || "ลองใหม่");
    if (vt.pass) return null;
    if (vt.upstream_error) return `ระบบเช็ค${isExness ? " Exness" : ""}ไม่ตอบ — ยังสรุปไม่ได้ว่าผ่านหรือไม่ ลองกดใหม่อีกครั้ง`;
    return isExness ? `บัญชี Exness "${id}" ไม่ได้อยู่ใต้ BeSight — ${verb}` : `ไอดีเทรด "${id}" ไม่ผ่าน — ${verb}`;
  }
  const daysFromDate = (d) => { if (!d) return 0; const t = new Date(`${d}T23:59:59+07:00`).getTime(); return Math.max(1, Math.ceil((t - Date.now()) / 86400000)); };

  useEffect(() => {
    // ยังไม่มีใครระบุประเทศ (ทั้งอัตโนมัติและแอดมิน) แต่ชื่อแอดที่ลูกค้ากดเข้ามาบอกประเทศได้อยู่แล้ว
    // (ทีมตั้งชื่อแอดใส่ประเทศไว้เสมอ เช่น "Indy Thai 1") — เดาจากตรงนั้นแทนที่จะปล่อยว่างให้แอดมินเลือกเอง
    const guessed = countryOfAdName(row?.entry_ad_name);
    setF({
      trade_id: row?.trade_id || "", username: row?.username || "", phone: row?.phone || "",
      email: row?.email || "", country: normalizeCountry(row?.country) || (guessed !== "อื่นๆ" ? guessed : ""),
      broker: row?.broker === "Exness" ? "Exness" : "XM",
      ...(formDrafts.get(row?.id)?.f || {}),
    });
    setFRowId(row?.id ?? null);
    setMsg(null);
    setAi(null);
  }, [row?.id, row?.trade_id, row?.username, row?.phone, row?.email, row?.country, row?.entry_ad_name, row?.broker]);

  // เก็บร่างทุกครั้งที่พิมพ์ · ค่าตรงกับที่บันทึกไว้แล้วและไม่ได้เลือกสคริปต์ค้าง = ลบร่าง
  useEffect(() => {
    if (!row?.id || fRowId !== row.id) return;
    const saved = { trade_id: row.trade_id || "", username: row.username || "", phone: row.phone || "", email: row.email || "" };
    const dirtyF = Object.fromEntries(Object.entries(f).filter(([k, v]) => k in saved ? String(v) !== saved[k] : false));
    if (Object.keys(dirtyF).length || pineIds.length) formDrafts.set(row.id, { f: dirtyF, pineIds, ib, cycle });
    else formDrafts.delete(row.id);
  }, [f, pineIds, ib, cycle, fRowId, row?.id, row?.trade_id, row?.username, row?.phone, row?.email]);   // eslint-disable-line react-hooks/exhaustive-deps

  // โหลด role + flag ปล่อยอัปเดต + สคริปต์ ครั้งเดียว
  // โหลด role + สถานะปล่อยอัปเดต (ครั้งเดียว)
  useEffect(() => {
    let stop = false;
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      let admin = false;
      const email = u?.user?.email;
      // เดิมเช็ค role === "admin" ตรง ๆ พอเพิ่มบทบาท owner กล่อง "เพิ่มสิทธิ์ TradingView"
      // หายไปจากหน้าตอบแชทของเจ้าของระบบทันที (เพิ่มอินดี้ให้ลูกค้าไม่ได้เลย)
      if (email) { const { data: p } = await supabase.from("user_permissions").select("role").eq("email", email).maybeSingle(); admin = hasFullData(p?.role); }
      const { data: tf } = await supabase.from("settings").select("value").eq("key", "tv_features").maybeSingle();
      if (stop) return;
      setTvOn(admin || tf?.value?.released === true);
    })();
    return () => { stop = true; };
  }, []);
  // โหลดสคริปต์ที่โชว์ได้ในเพจนี้ (ตามแบรนด์ที่ผูกเพจของแชท) — รีเฟรชเมื่อเปลี่ยนแชท/เพจ
  useEffect(() => {
    if (!tvUi) { setScripts([]); return; }
    let stop = false;
    (async () => {
      const [{ data: sc }, { data: br }] = await Promise.all([
        supabase.from("tv_scripts").select("*").order("sort_order", { nullsFirst: false }).order("created_at"),
        supabase.from("tv_brands").select("id, pages").eq("active", true),
      ]);
      if (stop) return;
      const pageId = String(row?.page_id || "");
      const allowed = new Set((br || []).filter((b) => Array.isArray(b.pages) && b.pages.map(String).includes(pageId)).map((b) => b.id));
      const list = (sc || []).filter((s) => allowed.has(s.brand_id) && !s.retired);   // retired = เลิกให้สิทธิ์ใหม่
      setScripts(list);
      setCampScripts(sc || []);
      setPineIds((cur) => cur.filter((p) => list.some((s) => s.pine_id === p)));
    })();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tvUi, row?.page_id]);

  useEffect(() => {
    if (!tvUi) { setCampaigns([]); return; }
    supabase.from("settings").select("value").eq("key", CAMPAIGNS_KEY).maybeSingle().then(({ data }) => {
      const running = (Array.isArray(data?.value) ? data.value : []).filter((c) => campaignRunning(c));
      setCampaigns(running);
      setCampId((cur) => (running.some((c) => c.id === cur) ? cur : running[0]?.id || ""));
    });
  }, [tvUi]);
  useEffect(() => { setCampOpen(false); }, [row?.id]);

  // ให้สิทธิ์ตามกิจกรรม — ไม่เช็ค/ไม่บังคับไอดีเทรด · user TV ต้องมีจริง · คนเดิมได้ครั้งเดียวต่อกิจกรรม
  // สคริปต์ที่ลูกค้ามีสิทธิ์ยาวกว่าอยู่แล้วจะข้าม (ไม่ไปตัดวันให้สั้นลง)
  async function joinCampaign() {
    if (busy) return;
    const c = campaigns.find((x) => x.id === campId);
    const userTv = f.username.trim();
    if (!c) { setMsg({ ok: false, text: "เลือกกิจกรรมก่อน" }); return; }
    if (!userTv) { setMsg({ ok: false, text: "ใส่ User TradingView ของลูกค้าในช่องด้านบนก่อน" }); return; }
    setBusy(true); setMsg({ ok: true, text: "กำลังเช็คว่าเคยได้สิทธิ์กิจกรรมนี้ไหม..." });
    try {
      const { data: me } = await supabase.auth.getUser();
      const myEmail = String(me?.user?.email || "").toLowerCase();
      const { data: dup, error: de } = await supabase.from("tv_campaign_grants").select("granted_at, granted_by")
        .eq("campaign_id", c.id).ilike("username", userTv).limit(1);
      if (de) { setMsg({ ok: false, text: "เช็คประวัติกิจกรรมไม่สำเร็จ: " + de.message }); return; }
      if (dup?.length) {
        const when = new Date(dup[0].granted_at).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric" });
        setMsg({ ok: false, text: `"${userTv}" ได้สิทธิ์กิจกรรม "${c.name}" ไปแล้วเมื่อ ${when} (โดย ${String(dup[0].granted_by || "").split("@")[0]}) — ได้ครั้งเดียวต่อกิจกรรม` });
        return;
      }
      const nameOf = (pid) => campScripts.find((s) => s.pine_id === pid)?.name || pid;
      setMsg({ ok: true, text: "กำลังเช็ค user TV..." });
      const brandId = campScripts.find((s) => s.pine_id === c.pine_ids[0])?.brand_id || null;
      const { data: vu, error: vue } = await supabase.functions.invoke("tradingview", { body: { action: "validate_user", username: userTv, brand_id: brandId } });
      if (vue || !vu?.ok) { setMsg({ ok: false, text: "เช็ค user TV ไม่สำเร็จ: " + (vu?.error || "ลองใหม่") }); return; }
      if (!vu.exists) { setMsg({ ok: false, text: `ไม่พบ user TV "${userTv}" บน TradingView — เช็คตัวสะกดกับลูกค้าอีกครั้ง` }); return; }

      const { data: existing } = await supabase.from("tv_access").select("pine_id, expiration, status").ilike("username", userTv).in("pine_id", c.pine_ids);
      const summ = []; const fails = []; const skipped = []; const granted = []; let lastExp = null;
      for (const pid of c.pine_ids) {
        const ex = (existing || []).find((r) => r.pine_id === pid);
        if (keepsLongerAccess(ex, c.days)) { skipped.push(`${nameOf(pid)} (มีสิทธิ์${ex.expiration ? "ถึง " + new Date(ex.expiration).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short" }) : "ตลอดชีพ"} อยู่แล้ว)`); continue; }
        setMsg({ ok: true, text: `กำลังให้สิทธิ์ "${nameOf(pid)}"...` });
        const { data: g, error: ge } = await supabase.functions.invoke("tradingview", { body: {
          action: "grant", username: userTv, display_name: row?.customer_name || null, email: f.email.trim() || null,
          pine_ids: [pid], lifetime: false, days: Number(c.days) || 7, no_points: !c.points,
          contact_channel: contactChannelOfChat(row) || null, phone: f.phone.trim() || null, country: f.country || null,
        } });
        if (ge || !g?.ok) { fails.push(`${nameOf(pid)}: ${g?.error || g?.results?.[0]?.error || "ลองใหม่"}`); continue; }
        lastExp = g?.results?.find((r) => r.ok)?.expiration || lastExp;
        granted.push(pid);
        summ.push(`${nameOf(pid)} (${grantExpLabel(g, { mode: "days" }, `${c.days} วัน`)})`);
      }
      if (granted.length) {
        const { error: ie } = await supabase.from("tv_campaign_grants").insert({
          campaign_id: c.id, campaign_name: c.name, username: userTv, pine_ids: granted, expiration: lastExp,
          chat_id: row?.id || null, customer_name: row?.customer_name || null, granted_by: myEmail,
        });
        if (ie) fails.push("จดประวัติกิจกรรมไม่สำเร็จ: " + ie.message);
        logActivity("tv_campaign_grant", { id: row?.id, username: userTv, campaign: c.name });
        // เก็บ user TV ลงข้อมูลลูกค้าด้วย (ไม่แตะไอดีเทรด)
        if (userTv !== String(row?.username || "").trim()) await saveLeadFields();
      }
      const extra = [skipped.length ? `ข้าม: ${skipped.join(", ")}` : "", fails.length ? `ไม่สำเร็จ: ${fails.join(" · ")}` : ""].filter(Boolean).join(" · ");
      setMsg(granted.length
        ? { ok: true, text: `✓ กิจกรรม "${c.name}" ให้สิทธิ์: ${summ.join(", ")}${extra ? " · " + extra : ""}` }
        : { ok: false, text: `ยังไม่ได้ให้สิทธิ์กิจกรรม "${c.name}"${extra ? " · " + extra : ""}` });
      if (granted.length) { setGrantSuccess({ username: userTv, items: summ, fails: [...skipped, ...fails], campaign: c.name }); setCampOpen(false); }
    } finally { setBusy(false); }
  }

  // ตรวจว่าลูกค้ารายนี้มีสิทธิ์ TradingView อยู่แล้วไหม (จับคู่ด้วย trade_id/username เดิมของแชท)
  // ใช้ค่าจาก "row" ตรงๆ ไม่ใช่ f ที่แอดมินกำลังพิมพ์แก้ — กันไม่ให้ค้นหาเพี้ยนตามที่พิมพ์อยู่
  async function loadLinkedTv() {
    if (!tvUi) { setLinkedTv(null); return; }
    const tradeId = String(row?.trade_id || "").trim();
    const username = String(row?.username || "").trim();
    if (!tradeId && !username) { setLinkedTv(null); setTvEditUsername(""); setTvEditTradeId(""); return; }
    let q = supabase.from("tv_access").select("id, pine_id, username, trade_id, expiration, status");
    q = tradeId ? q.eq("trade_id", tradeId) : q.ilike("username", username);
    const { data } = await q;
    const indicators = data || [];
    if (indicators.length) {
      const { data: sn } = await supabase.from("tv_scripts").select("pine_id, name").in("pine_id", [...new Set(indicators.map((i) => i.pine_id))]);
      const names = Object.fromEntries((sn || []).map((x) => [x.pine_id, x.name]));
      for (const i of indicators) i.script_name = names[i.pine_id] || i.pine_id;
    }
    if (!indicators.length) { setLinkedTv(null); setTvEditUsername(""); setTvEditTradeId(""); return; }
    // เอาชื่อ/ไอดีเทรดจากแถวแรกมาโชว์ — ทุกแถวของคนเดียวกันควรตรงกันเสมอ (อัปเดตพร้อมกันทุกครั้ง)
    setLinkedTv({ indicators, username: indicators[0].username, trade_id: indicators[0].trade_id });
    setTvEditUsername(indicators[0].username || "");
    setTvEditTradeId(indicators[0].trade_id || "");
  }
  useEffect(() => { loadLinkedTv(); setTvUpdateMsg(null); /* eslint-disable-next-line */ }, [tvUi, row?.id, row?.trade_id, row?.username]);

  // เช็ค User TradingView ซ้ำ ตอนจะเพิ่มสิทธิ์ (owner 16 ธ.ค. 69) — ชื่อนี้มีสิทธิ์ในระบบแล้วไหม ตั้งแต่วันไหน
  // ผูกกับไอดีเทรดอื่น หรือแชทลูกค้าคนอื่นใช้ชื่อเดียวกันไหม · ตารางเล็ก (tv_access ~4 พัน แถว) หน่วง 500ms ตอนพิมพ์
  const [tvDup, setTvDup] = useState(null);   // null | { username, since, rows, otherTrades, otherChats }
  const tvDupUser = String(f.username || "").trim();
  useEffect(() => {
    if (!tvUi || tvDupUser.length < 3) { setTvDup(null); return; }
    let dead = false;
    const t = setTimeout(async () => {
      const pat = tvDupUser.replace(/[\\%_]/g, (c) => "\\" + c);   // ilike แบบตรงตัว ไม่ใช่ wildcard
      const [{ data: acc }, { data: chats }] = await Promise.all([
        supabase.from("tv_access").select("pine_id, trade_id, status, expiration, tv_granted_at, granted_at, created_at, granted_by_email").ilike("username", pat),
        supabase.from("chat_customers").select("id, customer_name, page_name, trade_id").ilike("username", pat).neq("id", row?.id || "").limit(5),
      ]);
      if (dead) return;
      const rows = acc || [];
      const otherChats = chats || [];
      if (!rows.length && !otherChats.length) { setTvDup(null); return; }
      const names = {};
      if (rows.length) {
        const { data: sn } = await supabase.from("tv_scripts").select("pine_id, name").in("pine_id", [...new Set(rows.map((r) => r.pine_id))]);
        for (const x of sn || []) names[x.pine_id] = x.name;
        if (dead) return;
      }
      const startOf = (r) => r.tv_granted_at || r.granted_at || r.created_at;
      const since = rows.map(startOf).filter(Boolean).sort()[0] || null;
      const myTrade = String(f.trade_id || row?.trade_id || "").trim();
      const otherTrades = [...new Set(rows.map((r) => String(r.trade_id || "").trim()).filter((t) => t && t !== myTrade))];
      setTvDup({
        username: tvDupUser, since, otherTrades, otherChats,
        rows: rows.map((r) => ({ ...r, name: names[r.pine_id] || r.pine_id, start: startOf(r) }))
          .sort((a, b) => String(a.start || "").localeCompare(String(b.start || ""))),
      });
    }, 500);
    return () => { dead = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tvUi, tvDupUser, row?.id, f.trade_id]);

  // ถอนสิทธิ์อินดิเคเตอร์ทีละตัว — ไว้แก้ตอนกดให้สิทธิ์ผิดตัว/ผิดคน
  // ถอนบน TradingView แล้วตรวจซ้ำ (edge function) · ถอนภายในช่วงที่กติกากำหนด แต้มที่ได้จากการให้สิทธิ์จะถูกหักคืนเอง
  async function revokeIndicator(ind) {
    if (revokingId) return;
    if (!confirm(`ถอนสิทธิ์ "${ind.script_name}" ของ ${ind.username}?\n\nลูกค้าจะใช้อินดิเคเตอร์นี้ไม่ได้ทันที · ถ้าถอนภายในไม่กี่วันหลังให้สิทธิ์ แต้มที่ได้จะถูกหักคืน`)) return;
    setRevokingId(ind.id); setTvUpdateMsg(null);
    const { data, error } = await supabase.functions.invoke("tradingview", { body: { action: "revoke", username: ind.username, pine_id: ind.pine_id } });
    setRevokingId(null);
    if (error || !data?.ok) { setTvUpdateMsg({ ok: false, text: "ถอนสิทธิ์ไม่สำเร็จ: " + (data?.error || (await readFunctionErrorMessage(error)) || "ลองใหม่") }); return; }
    logActivity("tv_revoke_from_chat", { id: row.id, username: ind.username, pine_id: ind.pine_id });
    setTvUpdateMsg(data.found
      ? { ok: false, text: `สั่งถอนแล้ว แต่ TradingView ยังพบสิทธิ์ "${ind.script_name}" อยู่ — ลองกดอีกครั้งในอีกสักครู่` }
      : { ok: true, text: `✓ ถอนสิทธิ์ "${ind.script_name}" ของ ${ind.username} แล้ว` });
    loadLinkedTv();
  }

  // ลูกค้าเปลี่ยนชื่อ TradingView หรือเปลี่ยนบัญชีเทรด — แก้ของเดิมทุกอินดิเคเตอร์พร้อมกัน
  // (เปลี่ยนชื่อ = ถอนสิทธิ์ชื่อเก่าบน TradingView แล้วให้สิทธิ์ชื่อใหม่ในสคริปต์เดิม วันหมดอายุเท่าเดิม
  //  เปลี่ยนไอดีเทรด = แก้แค่ในฐานข้อมูล ไม่ยุ่งกับ TradingView) คนละเรื่องกับ "เพิ่มสิทธิ์ให้ลูกค้าใหม่"
  // จึงไม่บังคับเลือกสคริปต์/วันหมดอายุเหมือนปุ่ม "บันทึกข้อมูล" ด้านบน
  async function updateExistingTv() {
    if (!linkedTv || tvUpdateBusy) return;
    const newUsername = tvEditUsername.trim();
    const newTradeId = tvEditTradeId.trim();
    if (!newUsername) { setTvUpdateMsg({ ok: false, text: "User TradingView ห้ามว่าง" }); return; }
    const usernameChanged = newUsername.toLowerCase() !== String(linkedTv.username || "").trim().toLowerCase();
    const tradeIdChanged = newTradeId !== String(linkedTv.trade_id || "").trim();
    if (!usernameChanged && !tradeIdChanged) { setTvUpdateMsg({ ok: false, text: "ยังไม่ได้แก้ User TradingView หรือไอดีเทรดเลย" }); return; }

    setTvUpdateBusy(true); setTvUpdateMsg(null);
    // เปลี่ยนไอดีเทรดต้องเช็คผ่านก่อน กันพิมพ์ผิดแล้วไปติดอยู่กับบัญชีที่ไม่มีจริง
    if (tradeIdChanged && newTradeId) {
      setTvUpdateMsg({ ok: true, text: "กำลังเช็คไอดีเทรดใหม่..." });
      const bad = await verifyTradeId(newTradeId, "ยังไม่แก้");
      if (bad) { setTvUpdateBusy(false); setTvUpdateMsg({ ok: false, text: bad }); return; }
    }

    setTvUpdateMsg({ ok: true, text: usernameChanged ? "กำลังถอนสิทธิ์ user เดิม + ให้สิทธิ์ user ใหม่..." : "กำลังแก้ไอดีเทรด..." });
    let okCount = 0; const fails = [];
    for (const ind of linkedTv.indicators) {
      const { data, error } = await supabase.functions.invoke("tradingview", { body: {
        action: "update_member", id: ind.id,
        ...(usernameChanged ? { username: newUsername } : {}),
        ...(tradeIdChanged ? { trade_id: newTradeId } : {}),
      } });
      if (error || !data?.ok) fails.push(data?.error || (await readFunctionErrorMessage(error)) || "ไม่ทราบสาเหตุ");
      else okCount++;
    }
    // แก้สำเร็จอย่างน้อย 1 อินดิเคเตอร์ → เขียนลง chat_customers ให้ตรงกันด้วย (ล็อกไม่ให้ AI แก้ทับ)
    // ส่งค่าใหม่ตรงๆ แทนที่จะพึ่ง f (ช่องนี้แยกออกมาต่างหากแล้ว ไม่งั้นจะ sync ค่าเก่าทับ)
    if (okCount > 0) await saveLeadFields({ trade_id: newTradeId, username: newUsername });
    setTvUpdateBusy(false);
    setTvUpdateMsg(
      fails.length === 0
        ? { ok: true, text: `✓ อัปเดตสำเร็จทั้ง ${okCount} อินดิเคเตอร์` }
        : okCount > 0
          ? { ok: true, text: `✓ อัปเดตแล้ว ${okCount} อินดิเคเตอร์ · ไม่สำเร็จ ${fails.length}: ${fails[0]}` }
          : { ok: false, text: `อัปเดตไม่สำเร็จ: ${fails[0]}` }
    );
    if (okCount > 0) {
      logActivity("tv_update_account_from_chat", { id: row.id, from_username: linkedTv.username, to_username: newUsername, from_trade_id: linkedTv.trade_id, to_trade_id: newTradeId });
      loadLinkedTv();
    }
  }

  // บันทึกลงฐานข้อมูลลูกค้า (save-lead-fields) — ใช้ซ้ำหลายเส้นทาง
  // overrides: ใช้ตอนกล่อง "เปลี่ยนชื่อ TV/บัญชีเทรด" เรียก — ต้องส่งค่าใหม่ตรงๆ เพราะช่องนั้นแยกจาก f
  // (ไม่งั้นจะ sync ค่าเก่าใน f ทับค่าที่เพิ่งเปลี่ยนไปบน TradingView)
  async function saveLeadFields(overrides) {
    const payload = { id: row.id, ...f, ...(overrides || {}) };
    const { data, error } = await supabase.functions.invoke("save-lead-fields", { body: payload });
    if (error || !data?.ok) return { ok: false, error: data?.error || error?.message || "อาจยังไม่ได้ deploy save-lead-fields" };
    logActivity("save_lead_fields", { id: row.id, customer_name: row?.customer_name });
    onSaved?.({ trade_id: data.trade_id, username: data.username, phone: data.phone, email: data.email, country: data.country ?? row?.country, broker: data.broker ?? row?.broker, manual_data: true, classified_by: "manual", needs_ai: false, needs_verify: false, manual_data_by: data.manual_data_by, manual_data_at: data.manual_data_at });
    // sync ช่อง "ไอดีเทรด"/"User TradingView" ด้านบนให้ตรงกับของจริงทันที ไม่ต้องรอ row prop เปลี่ยนแล้ว
    // useEffect ด้านบนค่อย resync ให้ (ซึ่งบางที parent ไม่ได้ re-render ทันที)
    if (overrides) setF((cur) => ({ ...cur, ...overrides }));
    return { ok: true };
  }

  async function save() {
    if (busy) return;
    // ไม่ต่อ IB = ไม่ใช้ไอดีเทรดเลย (ไม่เช็ค ไม่ผูกกับสิทธิ์) · ช่องไอดีเทรดเดิมของลูกค้าไม่ถูกลบ
    const tradeId = ib || isData ? f.trade_id.trim() : "";
    const userTv = f.username.trim();
    if (isTv && !userTv) { setMsg({ ok: false, text: "ใส่ User TradingView ของลูกค้าก่อน" }); return; }
    if (isTv && !pineIds.length) { setMsg({ ok: false, text: "เลือก Indicator (สคริปต์) อย่างน้อย 1 อัน" }); return; }
    if (!ib && tvUi && pineIds.length && !userTv) { setMsg({ ok: false, text: "ลูกค้าไม่ต่อ IB — ใส่ User TradingView ก่อน" }); return; }
    setBusy(true); setMsg(null);

    // ลูกค้าที่มีข้อมูลอยู่แล้ว (เคยบันทึกไอดีเทรด/user TV/อีเมลไว้) แล้วแค่มาแก้ — แอดมินขอให้กดบันทึกได้เลย
    // ไม่ต้องเลือก Indicator ก่อน · ถ้าเลือก Indicator ไว้ = ตั้งใจเพิ่มสิทธิ์ ก็ไปเส้นทางเดิมด้านล่าง
    // ลูกค้าใหม่ที่ยังไม่มีข้อมูลเลยยังต้องเลือก Indicator ก่อนเหมือนเดิม
    const prevTradeId = String(row?.trade_id || "").trim();
    const prevUserTv = String(row?.username || "").trim();
    const hasExisting = !!(prevTradeId || prevUserTv || String(row?.email || "").trim());
    if (tvUi && hasExisting && !pineIds.length) {
      // ไอดีเทรดเปลี่ยนต้องเช็คผ่านก่อน กันพิมพ์ผิดแล้วไปผูกกับบัญชีที่ไม่มีจริง
      if (tradeId && tradeId !== prevTradeId) {
        setMsg({ ok: true, text: "กำลังเช็คไอดีเทรดใหม่..." });
        const bad = await verifyTradeId(tradeId, "ยังไม่บันทึก");
        if (bad) { setBusy(false); setMsg({ ok: false, text: bad }); return; }
      }
      const r = await saveLeadFields();
      setBusy(false);
      if (!r.ok) { setMsg({ ok: false, text: "บันทึกไม่สำเร็จ: " + r.error }); return; }
      // ปุ่มนี้แก้แค่ฐานข้อมูลลูกค้า ไม่แตะ TradingView — ถ้าเปลี่ยนชื่อ TV ของคนที่มีสิทธิ์อยู่แล้ว ต้องบอกให้ไปกดกล่องเหลือง
      const tvStale = linkedTv && userTv && userTv.toLowerCase() !== String(linkedTv.username || "").trim().toLowerCase();
      setMsg({ ok: true, text: tvStale
        ? `✓ บันทึกข้อมูลลูกค้าแล้ว · สิทธิ์บน TradingView ยังเป็นชื่อ "${linkedTv.username}" — ถ้าจะย้ายสิทธิ์ไปชื่อใหม่ ให้กด "บันทึกการเปลี่ยนแปลง" ในกล่องสีเหลือง`
        : "✓ บันทึกข้อมูลลูกค้าแล้ว (ไม่ได้เพิ่มสิทธิ์ Indicator)" });
      return;
    }

    // เส้นทางฟีเจอร์ TV (แอดมิน/ปล่อยแล้ว) และมีการป้อนไอดีเทรด/user TV
    if (tvUi && (tradeId || userTv)) {
      if (ib && userTv && !tradeId) { setBusy(false); setMsg({ ok: false, text: "ต้องใส่ไอดีเทรดด้วยเมื่อจะเพิ่ม user TV" }); return; }
      if (userTv && !pineIds.length) { setBusy(false); setMsg({ ok: false, text: "เลือก Indicator (สคริปต์) อย่างน้อย 1 อัน" }); return; }
      if (userTv) { for (const pid of pineIds) { const d = getDur(pid); if (d.mode === "date" && (!d.expDate || d.expDate < todayTH)) { setBusy(false); setMsg({ ok: false, text: `เลือกวันหมดอายุของ "${scripts.find((s) => s.pine_id === pid)?.name || pid}" ให้ถูกต้องก่อน` }); return; } } }

      // 1) เช็คไอดีเทรด (XM หรือ Exness ตามที่เลือก) — ไม่ผ่าน = ไม่บันทึกอะไรเลย · ไม่ต่อ IB ข้าม
      if (ib) {
        setMsg({ ok: true, text: isExness ? "กำลังเช็คบัญชี Exness (อาจใช้เวลาสักครู่)..." : "กำลังเช็คไอดีเทรด..." });
        const bad = await verifyTradeId(tradeId, "ยังไม่บันทึก");
        if (bad) { setBusy(false); setMsg({ ok: false, text: bad }); return; }
      }

      // 2) ไอดีเทรดผ่านแล้ว → บันทึกข้อมูลลูกค้าทันที ก่อนแตะ TradingView
      //
      // เดิมบันทึกเป็นขั้นสุดท้าย และถ้าให้สิทธิ์ TV ไม่สำเร็จจะ return ทิ้งไปเลย
      // ผลคือข้อมูลที่แอดมินอุตส่าห์กรอก/ให้ AI สแกนมา หายทั้งชุด ทั้งที่ไอดีเทรดผ่านแล้ว
      // (เจอจริง: ลูกค้า Patcharachot ไอดี 450137298 กรอกครบแต่ฐานข้อมูลยังว่าง เพราะ n8n ยังไม่ได้ตั้ง)
      // ข้อมูลลูกค้ากับสิทธิ์อินดิเคเตอร์เป็นคนละเรื่องกัน อันหลังล้มไม่ควรลากอันแรกไปด้วย
      setMsg({ ok: true, text: !ib ? "ไม่ต่อ IB — กำลังบันทึกข้อมูลลูกค้า..." : isExness ? "บัญชี Exness อยู่ใต้ BeSight — กำลังบันทึกข้อมูลลูกค้า..." : "ไอดีเทรดผ่าน — กำลังบันทึกข้อมูลลูกค้า..." });
      const saved = await saveLeadFields();
      if (!saved.ok) { setBusy(false); setMsg({ ok: false, text: "บันทึกข้อมูลลูกค้าไม่สำเร็จ: " + saved.error }); return; }

      // ไม่ได้ใส่ user TV = จบแค่บันทึก ไม่ต้องยุ่งกับสิทธิ์อินดิเคเตอร์
      if (!userTv) {
        setBusy(false);
        setMsg({ ok: true, text: (isExness ? "✓ บัญชี Exness ผ่าน" : "✓ ไอดีเทรดผ่าน") + " + บันทึกลงฐานข้อมูลแล้ว (ไม่ได้เพิ่ม TV — ไม่ได้ใส่ user TV)" });
        return;
      }

      // 3) มี user TV → เช็ค user TV ก่อนให้สิทธิ์
      //    ตั้งแต่จุดนี้ไป ข้อมูลลูกค้าบันทึกแล้ว ล้มตรงไหนก็ไม่หาย
      setMsg({ ok: true, text: "บันทึกข้อมูลแล้ว — กำลังเช็ค user TV..." });
      const vBrandId = scripts.find((s) => s.pine_id === pineIds[0])?.brand_id || null;
      const { data: vu, error: vue } = await supabase.functions.invoke("tradingview", { body: { action: "validate_user", username: userTv, brand_id: vBrandId } });
      if (vue || !vu?.ok) { setBusy(false); setMsg({ ok: false, text: "✓ บันทึกข้อมูลลูกค้าแล้ว · แต่เช็ค user TV ไม่สำเร็จ: " + (vu?.error || "ลองใหม่") }); return; }
      if (!vu.exists) { setBusy(false); setMsg({ ok: false, text: `✓ บันทึกข้อมูลลูกค้าแล้ว · แต่ไม่พบ user TV "${userTv}" จึงยังไม่ได้ให้สิทธิ์` }); return; }

      // 4) ให้สิทธิ์ทีละสคริปต์ (แต่ละตัวใช้วันหมดอายุของตัวเอง)
      const summ = []; const fails = [];
      for (const pid of pineIds) {
        const d = getDur(pid);
        const expIso = d.mode === "date" && d.expDate ? new Date(`${beToCe(d.expDate)}T23:59:59+07:00`).toISOString() : null;
        const effDays = d.mode === "days" ? (Number(d.days) || 30) : 0;
        const name = scripts.find((s) => s.pine_id === pid)?.name || pid;
        setMsg({ ok: true, text: `กำลังเพิ่มสิทธิ์ "${name}"...` });
        const { data: g, error: ge } = await supabase.functions.invoke("tradingview", { body: {
          action: "grant", username: userTv, display_name: row?.customer_name || null, email: f.email.trim() || null,
          pine_ids: [pid], lifetime: d.mode === "lifetime", days: effDays, expiration: expIso, trade_id: tradeId || null,
          // ไม่ต่อ IB = ลูกค้าซื้อ → ป้าย Plan "ซื้อ" ในหน้าสมาชิก Indicator
          ...(ib ? {} : { member_type: "paid", billing_cycle: cycle }),
          // ข้อมูลติดต่อที่กรอกในฟอร์มนี้อยู่แล้ว + ช่องทางที่ลูกค้าทักเข้ามา — ส่งไปด้วยจะได้ไม่ต้องไปกรอกซ้ำในหน้าสมาชิก Indicator
          contact_channel: contactChannelOfChat(row) || null, phone: f.phone.trim() || null, country: f.country || null,
        } });
        if (ge || !g?.ok) fails.push(`${name}: ${g?.error || g?.results?.[0]?.error || "ลองใหม่"}`);
        else summ.push(`${name} (${grantExpLabel(g, d, durLabel(d))})`);
      }
      if (summ.length) logActivity("tv_grant_from_chat", { id: row.id, username: userTv });
      setBusy(false);
      // ข้อมูลลูกค้าบันทึกไปแล้วแน่นอน จึงขึ้นต้นด้วย ✓ เสมอ แล้วค่อยบอกผลฝั่งสิทธิ์
      setMsg(
        summ.length && !fails.length
          ? { ok: true, text: `✓ บันทึกข้อมูลลูกค้า + เพิ่มสิทธิ์: ${summ.join(", ")}` }
          : summ.length
            ? { ok: true, text: `✓ บันทึกข้อมูลลูกค้า + เพิ่มสิทธิ์: ${summ.join(", ")} · ไม่สำเร็จ: ${fails.join(" · ")}` }
            : { ok: false, text: `✓ บันทึกข้อมูลลูกค้าแล้ว · แต่เพิ่มสิทธิ์ TV ไม่สำเร็จ: ${fails.join(" · ") || "ลองใหม่"}` }
      );
      // เดิมเห็นแค่แถบข้อความเล็ก ๆ ใต้ฟอร์ม — เพิ่ม popup ให้เห็นชัดว่าให้สิทธิ์สำเร็จจริง
      if (summ.length) { setGrantSuccess({ username: userTv, items: summ, fails }); formDrafts.delete(row.id); setPineIds([]); }
      return;
    }

    // ฟอร์มข้อมูลอย่างเดียว: ไอดีเทรดใหม่/เปลี่ยน ต้องเช็คผ่านก่อน (กันพิมพ์ผิด) เหมือนฟอร์มเดิม
    if (isData && tradeId && tradeId !== String(row?.trade_id || "").trim()) {
      setMsg({ ok: true, text: isExness ? "กำลังเช็คบัญชี Exness..." : "กำลังเช็คไอดีเทรด..." });
      const bad = await verifyTradeId(tradeId, "ยังไม่บันทึก");
      if (bad) { setBusy(false); setMsg({ ok: false, text: bad }); return; }
    }
    // เส้นทางเดิม — บันทึกฐานข้อมูลตรงๆ
    const r = await saveLeadFields();
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: "บันทึกแล้ว ✓ (ป้อนโดยแอดมิน — AI จะไม่แก้)" } : { ok: false, text: "บันทึกไม่สำเร็จ: " + r.error });
  }

  // ต่ออายุสิทธิ์ที่มีอยู่แล้ว — คนละเรื่องกับ "เพิ่มสิทธิ์ให้ลูกค้าใหม่" จึงไม่เช็คไอดีเทรดซ้ำ
  // และไม่แตะข้อมูลลูกค้า · วันหมดอายุใหม่ต่อจากวันเดิมที่ยังไม่ถึง (edge function คิดให้)
  // · plan ของสมาชิกเปลี่ยนเป็น "ต่ออายุ" ไม่ใช่ "ลูกค้าใหม่"
  async function renew() {
    if (busy) return;
    const userTv = f.username.trim();
    if (!userTv) { setMsg({ ok: false, text: "ต้องมี user TradingView ก่อนจะต่ออายุ" }); return; }
    if (!pineIds.length) { setMsg({ ok: false, text: "เลือก Indicator ที่จะต่ออายุอย่างน้อย 1 อัน" }); return; }
    for (const pid of pineIds) {
      const d = getDur(pid);
      if (d.mode === "date" && (!d.expDate || d.expDate < todayTH)) {
        setMsg({ ok: false, text: `เลือกวันหมดอายุของ "${scripts.find((s) => s.pine_id === pid)?.name || pid}" ให้ถูกต้องก่อน` });
        return;
      }
    }
    setBusy(true); setMsg({ ok: true, text: "กำลังต่ออายุสิทธิ์..." });
    const summ = []; const fails = [];
    for (const pid of pineIds) {
      const d = getDur(pid);
      const expIso = d.mode === "date" && d.expDate ? new Date(`${beToCe(d.expDate)}T23:59:59+07:00`).toISOString() : null;
      const name = scripts.find((s) => s.pine_id === pid)?.name || pid;
      setMsg({ ok: true, text: `กำลังต่ออายุ "${name}"...` });
      const { data: g, error: ge } = await supabase.functions.invoke("tradingview", { body: {
        action: "grant", renew: true, member_type: "renew", username: userTv,
        pine_ids: [pid], lifetime: d.mode === "lifetime", days: d.mode === "days" ? (Number(d.days) || 30) : 0,
        expiration: expIso, trade_id: f.trade_id.trim() || null,
      } });
      if (ge || !g?.ok) { fails.push(`${name}: ${g?.error || g?.results?.[0]?.error || "ลองใหม่"}`); continue; }
      summ.push(`${name} (${grantExpLabel(g, d, durLabel(d))})`);
    }
    if (summ.length) logActivity("tv_renew_from_chat", { id: row.id, username: userTv });
    setBusy(false);
    setMsg(
      summ.length && !fails.length
        ? { ok: true, text: `✓ ต่ออายุแล้ว: ${summ.join(", ")}` }
        : summ.length
          ? { ok: true, text: `✓ ต่ออายุ: ${summ.join(", ")} · ไม่สำเร็จ: ${fails.join(" · ")}` }
          : { ok: false, text: `ต่ออายุไม่สำเร็จ: ${fails.join(" · ") || "ลองใหม่"}` }
    );
    if (summ.length) setGrantSuccess({ username: userTv, items: summ, fails, renewed: true });
  }

  const inp = (k, label, ph) => (
    <div className="min-w-0">
      <label className="text-[11px] text-[var(--ink-3)]">{label}</label>
      <input value={f[k]} onChange={(e) => setF((s) => ({ ...s, [k]: e.target.value }))} placeholder={ph}
        className="mt-0.5 w-full rounded-lg border border-[var(--line-strong)] px-2 py-1.5 text-sm" />
    </div>
  );
  async function askAi() {
    if (!row?.id || aiBusy) return;
    setAiBusy(true); setAi(null); setMsg(null);
    const { data, error } = await supabase.functions.invoke("extract-customer-data", { body: { id: row.id } });
    setAiBusy(false);
    if (error || !data?.ok) { setAi({ error: data?.error || error?.message || "ให้ AI อ่านไม่สำเร็จ" }); return; }
    setAi(data);
  }

  // รับข้อเสนอทีละช่อง — ไม่เขียนลงฐานข้อมูล แค่เติมลงฟอร์มให้แอดมินตรวจแล้วกดบันทึกเอง
  const acceptOne = (field, value) => setF((cur) => ({ ...cur, [field]: value }));
  const acceptAll = () => {
    const sg = ai?.suggestion || {};
    setF((cur) => ({
      trade_id: sg.trade_id || cur.trade_id,
      username: sg.tv_username || cur.username,
      phone: sg.phone || cur.phone,
      email: sg.email || cur.email,
    }));
  };

  // เพิ่มสิทธิ์อินดิเคเตอร์: ข้อมูลลูกค้าที่บันทึกไว้ + ปุ่มคัดลอก (ก๊อปไปวางที่อื่นได้เลย)
  const copyVal = async (label, v) => {
    try { await navigator.clipboard.writeText(String(v)); setMsg({ ok: true, text: `คัดลอก${label}แล้ว` }); }
    catch { setMsg({ ok: false, text: "คัดลอกไม่ได้ — เบราว์เซอร์ไม่อนุญาต" }); }
  };
  // ใช้ทั้งแผงข้อมูลลูกค้าและแผ่น "เพิ่มสิทธิ์" บนมือถือ (owner 24 ธ.ค. 69) — บันทึกไปกับข้อมูลลูกค้าและสิทธิ์ TV
  const countryField = (
    <div className="min-w-0">
      <label className="text-[11px] text-[var(--ink-3)]">ประเทศของลูกค้า</label>
      <select value={f.country} onChange={(e) => setF((st) => ({ ...st, country: e.target.value }))} aria-label="ประเทศของลูกค้า"
        className="mt-0.5 w-full rounded-lg border border-[var(--line-strong)] px-2 py-1.5 text-sm bg-[var(--surface)]">
        <option value="">— ยังไม่ระบุ —</option>
        {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
        {/* ค่าที่มีอยู่แต่ไม่อยู่ในลิสต์ (ข้อมูลเก่า) ต้องยังเลือกอยู่ได้ ไม่ถูกล้างเงียบ ๆ */}
        {f.country && !COUNTRIES.includes(f.country) && <option value={f.country}>{f.country}</option>}
      </select>
    </div>
  );

  if (isTv && !tvOn) {
    if (hideWhenOff) return null;
    return <div className="text-xs text-[var(--ink-3)] rounded-lg border border-[var(--line)] p-3">เพิ่มสิทธิ์อินดิเคเตอร์ยังไม่เปิดให้บัญชีนี้ใช้ (owner เปิดได้ที่ ตั้งค่า › ตั้งค่า TV)</div>;
  }

  return (
    <div className={`${darkMode ? "chat-customer-form" : ""} ${isTv ? "tv-grant-form" : ""} ${compact ? "space-y-2" : "border-t border-[var(--line)] pt-3 mt-1 space-y-2"}`}>
      {isTv && (
        <div className="tv-grant-summary">
          <div className="tv-grant-title"><Tv size={14} /> เพิ่มสิทธิ์อินดิเคเตอร์</div>
          <div className="tv-grant-chips">
            {[["ชื่อ", row?.customer_name], ["ไอดีเทรด", row?.trade_id], ["User TV", row?.username], ["อีเมล", row?.email], ["เบอร์", row?.phone]].map(([label, v]) => (
              <button key={label} type="button" disabled={!v} onClick={() => v && copyVal(label, v)} className="tv-grant-chip" title={v ? `คัดลอก${label}` : `ยังไม่มี${label}`}>
                <span>{label}</span><b>{v || "—"}</b>{v && <Copy size={12} />}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        {isTv ? (
          <span className="text-[11px] text-[var(--ink-3)]">หา User TV / ไอดีเทรดในแชทให้อัตโนมัติ →</span>
        ) : compact ? (
          <span className="text-[11px] text-[var(--ink-3)]">
            {row?.manual_data && row?.manual_data_by ? `บันทึกโดย ${String(row.manual_data_by).split("@")[0]}` : "ยังไม่เคยบันทึก"}
          </span>
        ) : (
          <label className="text-xs font-medium text-[var(--ink-3)] flex items-center gap-1"><CheckCircle2 size={13} /> ข้อมูลลูกค้า (แอดมินป้อนเอง)</label>
        )}
        <div className="flex items-center gap-2">
          {!compact && !isTv && row?.manual_data && row?.manual_data_by && (
            <span className="text-[10px] text-emerald-600 font-medium">✓ ป้อนโดย {String(row.manual_data_by).split("@")[0]}</span>
          )}
          <button type="button" onClick={askAi} disabled={aiBusy || !row?.id}
            title="ให้ AI อ่านบทสนทนาแล้วเสนอว่าเลขไหนคือเลขบัญชี อีเมล หรือ username TradingView"
            className="inline-flex items-center gap-1 rounded-full border border-brand-400/50 px-2 py-0.5 text-[10.5px] font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-50">
            {aiBusy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} สแกนด้วย AI
          </button>
        </div>
      </div>

      {/* ข้อเสนอจาก AI — ต้องกดรับก่อนถึงจะลงช่อง และยังต้องกด "บันทึกข้อมูล" อีกที
          ไม่เขียนอะไรเองเลย เพราะระบบสกัดอัตโนมัติเคยทำข้อมูลลูกค้าเพี้ยนมาก่อน */}
      {/* AI ใช้เวลาอ่านราว 3-4 วินาที เดิมระหว่างนั้นไม่มีอะไรขึ้นเลยนอกจากสปินเนอร์ 11px ในปุ่ม
          คนกดแล้วเห็นหน้าจอนิ่งจึงสรุปว่าปุ่มเสีย แล้วกดซ้ำ — ต้องมีที่ว่างบอกสถานะให้ชัด
          ห้องที่สแกนไปแล้วและบทสนทนายังไม่เปลี่ยน จะคืนผลจากแคชทันที กล่องนี้แทบไม่ทันขึ้น */}
      {aiBusy && (
        <div className="flex items-center gap-2 rounded-lg border border-brand-400/40 bg-brand-50/40 p-2.5 text-[11px] text-[var(--ink-2)]">
          <Loader2 size={13} className="animate-spin text-brand-600" />
          กำลังให้ AI อ่านบทสนทนา… ใช้เวลาประมาณ 3-4 วินาที
        </div>
      )}

      {ai && !aiBusy && (
        <div className="rounded-lg border border-brand-400/40 bg-brand-50/40 p-2.5 space-y-1.5">
          {ai.error ? (
            /* อ่านไม่สำเร็จ (เน็ต/โมเดลล่ม) — ให้กดซ้ำได้ตรงนี้เลย ไม่ต้องเลื่อนขึ้นไปหาปุ่มสแกน */
            <div className="space-y-1.5">
              <div className="text-[11px] text-rose-600">AI อ่านไม่สำเร็จ — ลองใหม่อีกครั้ง</div>
              <div className="text-[10px] text-[var(--ink-3)] break-words">{ai.error}</div>
              <RetryAiButton onClick={askAi} />
            </div>
          ) : ai.dropped?.length ? (
            /* AI ตอบค่ามาแต่รูปแบบไม่ผ่านการตรวจ = ค่าเพี้ยน ห้ามเอาไปโชว์ให้แอดมินกดบันทึก
               เดิมจะกลายเป็นกล่อง "ไม่พบข้อมูล" ทั้งที่จริง ๆ คือ AI ตอบมั่ว ต้องบอกให้ชัดและให้ลองใหม่ */
            <div className="space-y-1.5">
              <div className="text-[11px] text-amber-700">
                AI ตอบค่าที่ใช้ไม่ได้ ({ai.dropped.map((k) => AI_FIELD_LABEL[k] || k).join(", ")}) — ลองใหม่อีกครั้ง
              </div>
              <div className="text-[10px] text-[var(--ink-3)]">ถ้าลองแล้วยังไม่ได้ แปลว่าข้อความในแชทยังไม่ชัดพอ ให้กรอกเองด้านล่างได้เลย</div>
              <RetryAiButton onClick={askAi} />
            </div>
          ) : !ai.suggestion || !Object.values(ai.suggestion).some(Boolean) ? (
            /* อ่านสำเร็จแต่ไม่เจออะไร — เดิมจะขึ้นกล่องเปล่าที่มีแค่หัวข้อ ดูเหมือนค้าง */
            <div className="space-y-1.5">
              <div className="text-[11px] text-[var(--ink-2)]">
                AI อ่านแล้วแต่ไม่พบไอดีเทรด อีเมล หรือ User TradingView ในบทสนทนานี้
                {ai.note && <div className="mt-1 text-[10.5px] text-[var(--ink-3)]">{ai.note}</div>}
              </div>
              <RetryAiButton onClick={askAi} label="ลองใหม่อีกครั้ง" />
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[var(--ink-2)]">AI เสนอ (ยังไม่บันทึก)</span>
                <button type="button" onClick={acceptAll} className="text-[10.5px] font-semibold text-brand-600 hover:underline">
                  รับทั้งหมด
                </button>
              </div>
              {[["trade_id", "ไอดีเทรด", "trade_id"], ["email", "อีเมล", "email"], ["tv_username", "User TV", "username"], ["phone", "เบอร์โทร", "phone"]]
                .filter(([k]) => ai.suggestion?.[k])
                .map(([k, label, formKey]) => (
                  <div key={k} className="flex items-start justify-between gap-2 text-[11px]">
                    <div className="min-w-0">
                      <span className="text-[var(--ink-3)]">{label}: </span>
                      <span className="font-mono font-semibold text-[var(--ink-2)]">{ai.suggestion[k]}</span>
                      {ai.confidence?.[k] != null && (
                        <span className={`ml-1 ${Number(ai.confidence[k]) >= 0.8 ? "text-emerald-600" : "text-amber-600"}`}>
                          ({Math.round(Number(ai.confidence[k]) * 100)}%)
                        </span>
                      )}
                      {ai.evidence?.[k] && (
                        <div className="truncate text-[10px] text-[var(--ink-3)]" title={ai.evidence[k]}>จาก: “{ai.evidence[k]}”</div>
                      )}
                    </div>
                    <button type="button" onClick={() => acceptOne(formKey, ai.suggestion[k])}
                      className="shrink-0 rounded border border-[var(--line-strong)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ink-2)] hover:bg-[var(--surface)]">
                      ใส่
                    </button>
                  </div>
                ))}
              {!Object.values(ai.suggestion || {}).some(Boolean) && (
                <div className="text-[11px] text-[var(--ink-3)]">AI ไม่พบข้อมูลที่มั่นใจในบทสนทนานี้</div>
              )}
              {ai.note && <div className="text-[10px] text-[var(--ink-3)]">หมายเหตุ: {ai.note}</div>}
              <div className="pt-0.5"><RetryAiButton onClick={askAi} label="ค่าไม่ถูก? ลองใหม่อีกครั้ง" /></div>
            </>
          )}
        </div>
      )}
      {/* ต่อ IB = ต้องมีไอดีเทรดและเช็คกับ broker · ไม่ต่อ IB (ลูกค้าซื้อ) = ใส่แค่ User TradingView */}
      {tvUi && (
        <div className="min-w-0">
          <label className="text-[11px] text-[var(--ink-3)]">ประเภทลูกค้า</label>
          <div className="mt-0.5 grid grid-cols-2 gap-1.5">
            {[[true, "ต่อ IB กับเรา"], [false, "ไม่ต่อ IB (ซื้อ)"]].map(([v, label]) => (
              <button key={label} type="button" onClick={() => { setIb(v); if (!v) pickCycle(cycle); }}
                className={`rounded-lg border px-2 py-1.5 text-sm font-medium ${ib === v ? "border-brand-500 bg-brand-50 text-brand-700" : "border-[var(--line-strong)] text-[var(--ink-2)] hover:bg-[var(--ground)]"}`}>
                {label}
              </button>
            ))}
          </div>
          {!ib && (
            <>
              <div className="mt-1 text-[10.5px] text-[var(--ink-3)]">ไม่ต้องใส่ไอดีเทรด — ใส่แค่ User TradingView แล้วเลือกสคริปต์ · ไม่ต่ออายุอัตโนมัติจากยอด Lot</div>
              <label className="mt-2 block text-[11px] text-[var(--ink-3)]">แพ็กเกจที่ซื้อ</label>
              <div className="mt-0.5 grid grid-cols-3 gap-1.5">
                {[["monthly", "รายเดือน"], ["yearly", "รายปี"], ["lifetime", "ตลอดชีพ"]].map(([c, label]) => (
                  <button key={c} type="button" onClick={() => pickCycle(c)}
                    className={`rounded-lg border px-2 py-1.5 text-sm font-medium ${cycle === c ? "border-brand-500 bg-brand-50 text-brand-700" : "border-[var(--line-strong)] text-[var(--ink-2)] hover:bg-[var(--ground)]"}`}>
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        {(ib || !tvUi) && inp("trade_id", "ไอดีเทรด", "เลขบัญชีเทรด")}
        {inp("username", "User TradingView", "username TV")}
        {!isTv && inp("phone", "เบอร์โทร", "เบอร์โทร")}
        {inp("email", "อีเมล", "อีเมล")}
        {isTv && countryField}
      </div>
      {tvUi && tvDup && tvDup.username === tvDupUser && (() => {
        const d = (x) => x ? new Date(x).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "2-digit" }) : "—";
        const clash = tvDup.otherTrades.length > 0 || tvDup.otherChats.length > 0;   // ซ้ำกับคนอื่น vs มีอยู่แล้วของคนนี้เอง
        return (
          <div className={`tv-dup-box rounded-lg border px-3 py-2 text-[12px] leading-relaxed ${clash ? "border-amber-400 bg-amber-50 text-amber-900" : "border-[var(--line-strong)] bg-[var(--ground)] text-[var(--ink-2)]"}`}>
            <div className="font-semibold">
              {clash ? "⚠️ User TradingView ซ้ำ" : "ℹ️ User TradingView นี้มีในระบบแล้ว"}
              {tvDup.since && <> · ตั้งแต่ {d(tvDup.since)}</>}
            </div>
            {tvDup.rows.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {tvDup.rows.map((r) => (
                  <li key={r.pine_id}>
                    • {r.name} — ให้สิทธิ์ {d(r.start)}
                    {r.expiration ? ` · หมดอายุ ${d(r.expiration)}` : ""}
                    {r.trade_id ? ` · ไอดีเทรด ${r.trade_id}` : ""}
                    {r.granted_by_email ? ` · โดย ${String(r.granted_by_email).split("@")[0]}` : ""}
                  </li>
                ))}
              </ul>
            )}
            {tvDup.otherTrades.length > 0 && <div className="mt-1">ผูกกับไอดีเทรดอื่น: <b>{tvDup.otherTrades.join(", ")}</b></div>}
            {tvDup.otherChats.length > 0 && (
              <div className="mt-1">แชทลูกค้าคนอื่นใช้ชื่อนี้: {tvDup.otherChats.map((c) => `${c.customer_name || "ไม่มีชื่อ"}${c.trade_id ? ` (${c.trade_id})` : ""}`).join(", ")}</div>
            )}
          </div>
        );
      })()}
      {/* ช่องเต็มแถวแยกออกจาก grid — ถ้าอยู่ใน grid เดียวกันแบบ col-span-2 ข้อความยาวใต้ปุ่ม broker
          ทำให้เบราว์เซอร์ยกความกว้างให้คอลัมน์ขวาทั้งหมด คอลัมน์ซ้าย (ไอดีเทรด/เบอร์โทร) เหลือ 0px ในแผงขวาที่แคบ */}
      <div className="space-y-2">
        {!isTv && countryField}
        {(ib || !tvUi) && <div className="min-w-0">
          {/* broker ที่แอดมินเลือก (XM หลัก / Exness รอง) — กำหนดว่าจะเช็คไอดีเทรดกับฝั่งไหน */}
          <label className="text-[11px] text-[var(--ink-3)]">Broker</label>
          <div className="mt-0.5 grid grid-cols-2 gap-1.5">
            {["XM", "Exness"].map((b) => (
              <button key={b} type="button" onClick={() => setF((st) => ({ ...st, broker: b }))}
                className={`rounded-lg border px-2 py-1.5 text-sm font-medium ${f.broker === b ? "border-brand-500 bg-brand-50 text-brand-700" : "border-[var(--line-strong)] text-[var(--ink-2)] hover:bg-[var(--ground)]"}`}>
                {b}
              </button>
            ))}
          </div>
          <div className="mt-1 text-[10.5px] text-[var(--ink-3)]">
            {f.broker === "Exness" ? "Exness: เช็คว่าบัญชีอยู่ใต้ BeSight ก่อนบันทึก/ให้สิทธิ์" : "XM: เช็คเลขบัญชีกับ XM ก่อนบันทึก/ให้สิทธิ์"}
          </div>
        </div>}
      </div>

      {/* ลูกค้ารายนี้มีสิทธิ์ TradingView อยู่แล้ว — เปลี่ยนชื่อ TV/ย้ายบัญชีเทรดจากตรงนี้ได้เลย โดยไม่ต้อง
          ไปหน้าจัดการสมาชิก Indicator ก็ไม่ต้องกดเลือกสคริปต์เหมือน "เพิ่มสิทธิ์ TradingView" ด้านล่าง
          — มีช่องกรอกและปุ่มของตัวเอง แยกจากฟอร์ม "ข้อมูลลูกค้า"/"เพิ่มสิทธิ์" ทั้งหมด กันสับสนว่ากำลัง
          "แก้ของเดิม" หรือ "เพิ่มสิทธิ์ใหม่" อยู่ */}
      {tvUi && linkedTv && (
        <div className="rounded-lg border border-amber-300 bg-amber-50/40 p-2.5 space-y-2">
          <div className="text-[11px] font-semibold text-amber-800 flex items-center gap-1">
            <Tv size={12} /> สิทธิ์อินดิเคเตอร์ที่มีอยู่ ({linkedTv.indicators.length})
          </div>
          <div className="rounded-lg border border-amber-200 bg-[var(--surface)] divide-y divide-[var(--line)]">
            {linkedTv.indicators.map((ind) => {
              const revoked = ind.status === "revoked";
              return (
                <div key={ind.id} className="flex items-center gap-2 px-2 py-1.5 text-[11.5px]">
                  <div className="min-w-0 flex-1">
                    <div className={`truncate font-medium ${revoked ? "text-[var(--ink-3)] line-through" : "text-[var(--ink)]"}`}>{ind.script_name}</div>
                    <div className="text-[10.5px] text-[var(--ink-3)]">
                      {revoked ? "ถอนสิทธิ์แล้ว" : ind.expiration ? `หมดอายุ ${new Date(ind.expiration).toLocaleDateString("th-TH")}` : "ตลอดชีพ"}
                    </div>
                  </div>
                  {!revoked && (
                    <button type="button" onClick={() => revokeIndicator(ind)} disabled={!!revokingId}
                      className="shrink-0 inline-flex items-center gap-1 rounded-md border border-rose-300 px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50">
                      {revokingId === ind.id ? <Loader2 size={12} className="animate-spin" /> : <X size={12} />} ถอนสิทธิ์
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="text-[11px] font-semibold text-amber-800 flex items-center gap-1 pt-1">
            <RefreshCw size={12} /> เปลี่ยนชื่อ TV / บัญชีเทรด
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <label className="text-[11px] text-[var(--ink-3)]">User TradingView</label>
              <input value={tvEditUsername} onChange={(e) => setTvEditUsername(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-[var(--line-strong)] px-2 py-1.5 text-sm" />
            </div>
            <div className="min-w-0">
              <label className="text-[11px] text-[var(--ink-3)]">ไอดีเทรด</label>
              <input value={tvEditTradeId} onChange={(e) => setTvEditTradeId(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-[var(--line-strong)] px-2 py-1.5 text-sm" />
            </div>
          </div>
          {/* เตือนเฉพาะตอนช่องต่างจากของจริง กันขึ้นเตือนพร่ำเพรื่อทั้งที่ยังไม่ได้แก้อะไรเลย */}
          {tvEditUsername.trim().toLowerCase() !== String(linkedTv.username || "").trim().toLowerCase() && (
            <div className="text-[10.5px] text-amber-700 bg-[var(--surface)]/70 rounded-lg px-2 py-1.5">
              จะถอนสิทธิ์ <b>{linkedTv.username}</b> บน TradingView แล้วให้สิทธิ์ <b>{tvEditUsername.trim() || "ชื่อใหม่"}</b> ในสคริปต์เดิมทั้งหมด (วันหมดอายุเท่าเดิม)
            </div>
          )}
          <button type="button" onClick={updateExistingTv} disabled={tvUpdateBusy}
            className="w-full rounded-lg border border-amber-400 bg-[var(--surface)] text-amber-800 px-3 py-1.5 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50 flex items-center justify-center gap-1.5">
            {tvUpdateBusy ? <Loader2 className="animate-spin" size={13} /> : <RefreshCw size={13} />} บันทึกการเปลี่ยนแปลง
          </button>
          {tvUpdateMsg && <div className={`text-[11px] ${tvUpdateMsg.ok ? "text-emerald-600" : "text-rose-600"}`}>{tvUpdateMsg.text}</div>}
        </div>
      )}

      {/* ตัวเลือก TV (เหมือนหน้าจัดการสมาชิก TV) — เห็นเฉพาะแอดมินจนกว่าจะปล่อย */}
      {tvUi && (
        <div className="rounded-lg border border-[var(--line-strong)] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="text-[11px] font-semibold text-[var(--ink-2)] flex items-center gap-1"><Tv size={12} /> เพิ่มสิทธิ์ TradingView</div>
            {contactChannelOfChat(row) && (
              <span className="text-[10px] text-[var(--ink-3)]">ช่องทาง: {CHANNEL_LABELS[contactChannelOfChat(row)]}</span>
            )}
          </div>
          <div>
            <label className="text-[11px] text-[var(--ink-3)]">เลือกสคริปต์ที่จะให้สิทธิ์</label>
            <div className="mt-0.5 rounded-lg border border-[var(--line-strong)] divide-y divide-slate-100 max-h-60 overflow-y-auto bg-[var(--surface)]">
              {scripts.length === 0 && <div className="px-2 py-1.5 text-sm text-[var(--ink-3)]">ยังไม่มีสคริปต์</div>}
              {scripts.map((s) => {
                const on = pineIds.includes(s.pine_id);
                const d = getDur(s.pine_id);
                return (
                  <div key={s.pine_id} className={on ? "bg-brand-50/40" : ""}>
                    <label className="flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer hover:bg-[var(--ground)]">
                      <input type="checkbox" checked={on} onChange={() => toggleScript(s.pine_id, on)} />
                      <span className="truncate flex-1">{s.name}</span>
                      {on && <span className="text-[10px] text-[var(--ink-3)] shrink-0">{durLabel(d)}</span>}
                    </label>
                    {on && (
                      <div className="px-2 pb-2 pl-7 space-y-1">
                        <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[12px]">
                          <label className="flex items-center gap-1"><input type="radio" checked={d.mode === "lifetime"} onChange={() => setDurFor(s.pine_id, { mode: "lifetime" })} /> ตลอดชีพ</label>
                          <label className="flex items-center gap-1"><input type="radio" checked={d.mode === "days"} onChange={() => setDurFor(s.pine_id, { mode: "days" })} /> จำกัดวัน</label>
                          <label className="flex items-center gap-1"><input type="radio" checked={d.mode === "date"} onChange={() => setDurFor(s.pine_id, { mode: "date" })} /> เลือกวัน</label>
                        </div>
                        {d.mode === "days" && <input type="number" min={1} value={d.days} onChange={(e) => setDurFor(s.pine_id, { days: e.target.value })} className="w-full rounded-lg border border-[var(--line-strong)] px-2 py-1 text-sm" />}
                        {d.mode === "date" && <input type="date" value={d.expDate} min={todayTH} onChange={(e) => setDurFor(s.pine_id, { expDate: beToCe(e.target.value) })} className="w-full rounded-lg border border-[var(--line-strong)] px-2 py-1 text-sm" />}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {pineIds.length > 0 && <div className="text-[11px] text-[var(--ink-3)] mt-0.5">เลือกแล้ว {pineIds.length} สคริปต์</div>}
          </div>
        </div>
      )}

      <div className="flex gap-1.5">
        <button onClick={save} disabled={busy} className="flex-1 rounded-lg bg-emerald-700 text-white px-3 py-2 text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50 flex items-center justify-center gap-1.5">
          {busy ? <Loader2 className="animate-spin" size={14} /> : (isTv || (tvUi && pineIds.length)) ? <Tv size={14} /> : <CheckCircle2 size={14} />} {isTv ? "เพิ่มสิทธิ์" : (tvUi && pineIds.length) ? `บันทึก + เพิ่มสิทธิ์ (${pineIds.length})` : "บันทึกข้อมูล"}
        </button>
        {/* ต่ออายุลูกค้าเดิมได้จากหน้าแชทเลย ไม่ต้องไปหน้าสมาชิก Indicator — สถานะจะขึ้นว่า "ต่ออายุ" */}
        {tvUi && (
          <button onClick={renew} disabled={busy} title="ต่ออายุสิทธิ์ของ Indicator ที่เลือก — วันหมดอายุใหม่ต่อจากวันเดิมที่ยังไม่ถึง"
            className="shrink-0 rounded-lg border border-emerald-700 text-emerald-700 px-3 py-2 text-sm font-semibold hover:bg-emerald-50 disabled:opacity-50 flex items-center justify-center gap-1.5">
            <RefreshCw size={14} /> ต่ออายุ
          </button>
        )}
        {tvUi && campaigns.length > 0 && (
          <button onClick={() => setCampOpen((o) => !o)} disabled={busy} title="ให้สิทธิ์ตามกิจกรรม — ไม่ต้องใช้ไอดีเทรด ใส่แค่ User TradingView"
            className={`shrink-0 rounded-lg border border-amber-600 px-3 py-2 text-sm font-semibold disabled:opacity-50 ${campOpen ? "bg-amber-600 text-white" : "text-amber-700 hover:bg-amber-50"}`}>
            🎁 กิจกรรม
          </button>
        )}
      </div>
      {campOpen && tvUi && campaigns.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/60 p-3 space-y-2 text-[var(--ink)]">
          <div className="text-xs font-semibold text-amber-800">ให้สิทธิ์ตามกิจกรรม — ไม่ต้องใส่ไอดีเทรด</div>
          {campaigns.map((c) => (
            <label key={c.id} className="flex items-start gap-2 text-xs cursor-pointer">
              <input type="radio" className="mt-0.5" checked={campId === c.id} onChange={() => setCampId(c.id)} />
              <span className="min-w-0">
                <span className="font-semibold">{c.name}</span> · {c.days} วัน
                <span className="block text-[var(--ink-3)]">{c.pine_ids.map((pid) => campScripts.find((s) => s.pine_id === pid)?.name || pid).join(", ")}</span>
                {c.note && <span className="block text-[var(--ink-3)] whitespace-pre-line">{c.note}</span>}
              </span>
            </label>
          ))}
          <div className="text-[11px] text-[var(--ink-3)]">ใช้ User TradingView จากช่องด้านบน: <b className="text-[var(--ink)]">{f.username.trim() || "— ยังไม่ได้ใส่ —"}</b> · 1 user ได้ครั้งเดียวต่อกิจกรรม</div>
          <button onClick={joinCampaign} disabled={busy || !f.username.trim()} className="w-full rounded-lg bg-amber-600 text-white px-3 py-2 text-sm font-semibold hover:bg-amber-700 disabled:opacity-50 flex items-center justify-center gap-1.5">
            {busy ? <Loader2 className="animate-spin" size={14} /> : "🎁"} ให้สิทธิ์ตามกิจกรรม
          </button>
        </div>
      )}
      {msg && <div className={`text-[11px] whitespace-pre-line ${msg.ok ? "text-emerald-600" : "text-rose-600"}`}>{msg.text}</div>}

      {/* ที่อยู่ลูกค้า — อยู่ใต้ปุ่ม "บันทึกข้อมูล" และมีปุ่มของตัวเอง ไม่เกี่ยวกับเพิ่มสิทธิ์อินดิเคเตอร์ */}
      {!isTv && <CustomerAddressBox row={row} onSaved={onSaved} draft={addressDraft} compact={compact} />}

      {/* เดิมเห็นแค่แถบข้อความเล็ก ๆ ใต้ฟอร์ม ปนกับข้อความสถานะระหว่างทำงาน — เพิ่ม popup ยืนยันชัดๆ ว่าให้สิทธิ์สำเร็จ */}
      <Dialog open={!!grantSuccess} title={grantSuccess?.renewed ? "ต่ออายุสำเร็จ" : "เพิ่มสิทธิ์สำเร็จ"} onClose={() => setGrantSuccess(null)}
        footer={<Button variant="primary" onClick={() => setGrantSuccess(null)}>ตกลง</Button>}>
        {grantSuccess && (
          <div className="space-y-2">
            <div className="font-semibold text-emerald-700">🎉 {grantSuccess.renewed ? "ต่ออายุให้" : "ให้สิทธิ์"} {grantSuccess.username} แล้ว{grantSuccess.campaign ? ` (กิจกรรม ${grantSuccess.campaign})` : ""}</div>
            <ul className="text-sm text-[var(--ink-2)] list-disc pl-5 space-y-0.5">
              {grantSuccess.items.map((it) => <li key={it}>{it}</li>)}
            </ul>
            {grantSuccess.fails?.length > 0 && (
              <div className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {grantSuccess.campaign ? "หมายเหตุ" : "บางสคริปต์ไม่สำเร็จ"}: {grantSuccess.fails.join(" · ")}
              </div>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}


// ป้ายในวงเล็บหลังชื่อสคริปต์ตอนเพิ่ม/ต่ออายุสิทธิ์สำเร็จ — โชว์วันหมดอายุจริงที่ TradingView ตั้งให้
// (เดิมโชว์ "31 วัน" แอดมินต้องนับเองว่าหมดวันไหน) ไม่มีวันที่คืนมาค่อยถอยไปใช้ป้ายระยะเวลาเดิม
function grantExpLabel(g, d, fallback) {
  if (d.mode === "lifetime") return "ตลอดชีพ";
  const exp = g?.results?.find((r) => r.ok)?.expiration || g?.expiration;
  if (!exp) return fallback;
  return `หมดอายุ ${new Date(exp).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric" })}`;
}

// ---------------------------------------------------------------
// ฐานข้อมูลลูกค้า — ตารางข้อมูลที่ซิงก์มา (ค้นหา + filter + เรียงลำดับ + export)
// ---------------------------------------------------------------
const SOURCE_LABELS = { ad: "โฆษณา", organic: "ออร์แกนิก", instagram: "Instagram", unknown: "ไม่ทราบ" };

const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
// "YYYY-MM-DD" -> "d/m/yyyy" ให้ตรงรูปแบบวันที่อื่นในชีต (sheetDate ในคอมโพเนนต์ใช้แบบเดียวกัน)
const dmyOfKey = (key) => { const [y, m, d] = key.split("-").map(Number); return `${d}/${m}/${y}`; };
// ไล่ทุกวันระหว่าง from..to (รวมปลายทาง) — ใส่ 0 ให้วันที่ไม่มีลูกค้าทักเข้ามาเลย จะได้เห็นเป็นช่วงต่อเนื่อง
function dayRangeKeys(fromKey, toKey) {
  const keys = [];
  const [fy, fm, fd] = fromKey.split("-").map(Number);
  const [ty, tm, td] = toKey.split("-").map(Number);
  const cur = new Date(Date.UTC(fy, fm - 1, fd));
  const end = new Date(Date.UTC(ty, tm - 1, td));
  while (cur <= end) {
    keys.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return keys;
}

// ประเทศจากชื่อแอด — ทีมตั้งชื่อแอดใส่ประเทศไว้เสมอ (เช่น "Indy Thai 1", "โฆษณา Indy Philippines 1")
// แต่เป็นข้อความอิสระ ไม่ใช่ฟิลด์แยกในระบบ จึงจับคำสำคัญแบบไม่สนตัวพิมพ์เล็ก/ใหญ่แทน
const COUNTRY_KEYWORDS = [
  ["ไทย", /thai|ไทย/i],
  ["ลาว", /laos|ลาว/i],
  ["ฟิลิปปินส์", /philippin|ฟิลิปปินส์/i],
  ["อินโดนีเซีย", /indonesia|อินโดนีเซีย/i],
  ["มาเลเซีย", /malaysia|มาเลเซีย/i],
  ["เวียดนาม", /vietnam|เวียดนาม/i],
  ["เมียนมา", /myanmar|เมียนมา|burma/i],
  ["กัมพูชา", /cambodia|กัมพูชา/i],
  ["สิงคโปร์", /singapore|สิงคโปร์/i],
];
const COUNTRY_ORDER = COUNTRY_KEYWORDS.map(([name]) => name);
const countryOfAdName = (adName) => {
  const name = String(adName || "");
  for (const [country, re] of COUNTRY_KEYWORDS) if (re.test(name)) return country;
  return "อื่นๆ"; // ทักออร์แกนิก หรือชื่อแอดที่ไม่ได้ระบุประเทศ (เช่น "ทุนเทรด 1")
};

const XLSX_NAVY = "1F2B4C", XLSX_HEAD_BLUE = "2F5597", XLSX_WHITE = "FFFFFF", XLSX_BORDER = "D9D9D9";
const XLSX_GREEN = "1B7A43", XLSX_PALE_GREEN = "C6EFCE", XLSX_PALE_RED = "FFC7CE", XLSX_DARK_RED = "9C0006", XLSX_DARK_GREEN = "006100";
const XLSX_THIN = { top: { style: "thin", color: { argb: XLSX_BORDER } }, left: { style: "thin", color: { argb: XLSX_BORDER } }, bottom: { style: "thin", color: { argb: XLSX_BORDER } }, right: { style: "thin", color: { argb: XLSX_BORDER } } };
const CUSTOMER_TABLE_COL_WIDTHS = [6, 22, 16, 11, 16, 12, 14, 20, 12, 26];

// เขียนตาราง "ลำดับ/ชื่อ/สถานะ/..." ลงชีตหนึ่งชีต (หัวเรื่อง + หัวคอลัมน์ + สีสถานะ/Add Indy)
// แยกออกมาเพื่อใช้ซ้ำได้ทั้งชีตรวมและชีตแยกรายประเทศ (โครงตารางเหมือนกันทุกอย่าง ต่างแค่ชุดแถว)
function writeCustomerTable(ws, { title, headers, sheetRows, statusIdx, addIndyIdx }) {
  ws.columns = CUSTOMER_TABLE_COL_WIDTHS.map((width) => ({ width }));
  const lastCol = headers.length; // 10
  const brokerIdx = headers.indexOf("Broker");
  const dateIdx = headers.indexOf("วันที่");
  ws.mergeCells(1, 1, 1, lastCol);
  ws.getCell(1, 1).value = title;
  ws.getCell(1, 1).font = { name: "Sarabun", size: 14, bold: true, color: { argb: XLSX_WHITE } };
  ws.getCell(1, 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_NAVY } };
  ws.getCell(1, 1).alignment = { vertical: "middle", horizontal: "center" };
  ws.getRow(1).height = 26;

  const headerRow = ws.getRow(2);
  headerRow.values = headers;
  headerRow.height = 20;
  headerRow.eachCell((cell) => { cell.font = { name: "Sarabun", size: 10, bold: true, color: { argb: XLSX_WHITE } }; cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_HEAD_BLUE } }; cell.alignment = { horizontal: "center", vertical: "middle" }; cell.border = XLSX_THIN; });
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: lastCol } };

  sheetRows.forEach((values, i) => {
    const row = ws.getRow(3 + i);
    row.values = values;
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cell.font = { name: "Sarabun", size: 10, color: { argb: "1F2937" } };
      cell.alignment = { vertical: "middle", horizontal: [1, brokerIdx + 1, dateIdx + 1].includes(col) ? "center" : "left", wrapText: col === lastCol };
      cell.border = XLSX_THIN;
    });
    const statusCell = row.getCell(statusIdx + 1);
    const status = values[statusIdx];
    if (status === "เปิดบัญชีแล้ว") { statusCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_GREEN } }; statusCell.font = { name: "Sarabun", size: 10, bold: true, color: { argb: XLSX_WHITE } }; statusCell.alignment = { horizontal: "center", vertical: "middle" }; }
    else if (status === "ไม่สนใจ") { statusCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_PALE_RED } }; statusCell.font = { name: "Sarabun", size: 10, bold: true, color: { argb: XLSX_DARK_RED } }; statusCell.alignment = { horizontal: "center", vertical: "middle" }; }
    else if (status === "สนใจ") { statusCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_PALE_GREEN } }; statusCell.font = { name: "Sarabun", size: 10, bold: true, color: { argb: XLSX_DARK_GREEN } }; statusCell.alignment = { horizontal: "center", vertical: "middle" }; }
    // Broker สีเดียวกับชีตทีม 1Shot — XM แดงอ่อน · Exness เหลือง
    const brokerStyle = { XM: { bg: "F4CCCC", fg: "CC0000" }, Exness: { bg: "FFE599", fg: "7F6000" } }[values[brokerIdx]];
    if (brokerIdx >= 0 && brokerStyle) { const c = row.getCell(brokerIdx + 1); c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: brokerStyle.bg } }; c.font = { name: "Sarabun", size: 10, color: { argb: brokerStyle.fg } }; }
    const addIndyCell = row.getCell(addIndyIdx + 1);
    if (values[addIndyIdx]) { addIndyCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: XLSX_GREEN } }; addIndyCell.font = { name: "Sarabun", size: 10, bold: true, color: { argb: XLSX_WHITE } }; addIndyCell.alignment = { horizontal: "center", vertical: "middle" }; }
  });
}

// เขียนไฟล์ Excel รูปแบบ "Ads <เพจ> — <เดือน>" — ชีตแรกเป็นตารางรวม (พร้อมสีสถานะ) + แดชบอร์ดสรุปด้านขวา
// (Dashboard สรุปรวม, รายวัน, เปิดบัญชีจาก ADS) เหมือนชีตที่ทีมใช้อยู่ประจำ — CSV ทำสีและตารางคู่กันแบบนี้ไม่ได้
// ต่อด้วยชีตแยกรายประเทศ (ตามชื่อแอดที่ทักเข้ามา) ให้ทีมเปิดดูเฉพาะประเทศได้โดยไม่ต้องกรองเอง
// ไม่รวม "รอดำเนินการ" ในสรุป เพราะระบบนี้ไม่มีสถานะดังกล่าว (มีแค่ สนใจ/เปิดบัญชีแล้ว/ไม่สนใจ)
async function downloadSheetXlsx({ pageName, dateLabel, headers, sheetRows, countries, statusIdx, addIndyIdx, summary, daily, adsBreakdown }) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Besight";
  wb.created = new Date();

  const navy = XLSX_NAVY, white = XLSX_WHITE, border = XLSX_BORDER;
  const thin = XLSX_THIN;
  const ws = wb.addWorksheet("รายชื่อลูกค้า", { views: [{ state: "frozen", ySplit: 2, showGridLines: false }] });

  // ---------- ตารางหลัก (A:J) ----------
  writeCustomerTable(ws, { title: `Ads ${pageName} — ${dateLabel}`, headers, sheetRows, statusIdx, addIndyIdx });
  const lastCol = headers.length; // 10

  // ---------- แดชบอร์ดสรุปรวม (L:M) ----------
  // วางถัดจากตารางหลักเว้น 1 คอลัมน์ — คิดจากจำนวนคอลัมน์จริง เพิ่มคอลัมน์ในตารางแล้วแดชบอร์ดไม่ทับกัน
  // D1/D2 = คอลัมน์ป้าย/จำนวน ของตารางสรุปทั้งสองชุด (Dashboard สรุปรวม / เปิดบัญชีจาก ADS) · DAY = รายวัน
  const D1 = lastCol + 2, D2 = lastCol + 3, DAY = lastCol + 5;
  const dashHeaderRow = (row, col1, col2) => {
    [[D1, col1], [D2, col2]].forEach(([col, label]) => {
      const cell = ws.getCell(row, col);
      cell.value = label;
      cell.font = { name: "Sarabun", size: 10, bold: true, color: { argb: white } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: navy } };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = thin;
    });
  };
  ws.getColumn(D1).width = 20; ws.getColumn(D2).width = 10;
  dashHeaderRow(2, "Dashboard สรุปรวม", "จำนวน");
  const dashRows = [
    ["ลูกค้าทั้งหมด", summary.total],
    ["เปิดบัญชีแล้ว", summary.opened],
    ["Add Indy แล้ว", summary.addIndy],
    ["ไม่สนใจ", summary.notInterested],
    ["ช่องทาง ADS", summary.ads],
  ];
  dashRows.forEach(([label, value], i) => {
    const r = 3 + i;
    ws.getCell(r, D1).value = label; ws.getCell(r, D1).border = thin; ws.getCell(r, D1).font = { name: "Sarabun", size: 10 };
    ws.getCell(r, D2).value = value; ws.getCell(r, D2).border = thin; ws.getCell(r, D2).alignment = { horizontal: "center" }; ws.getCell(r, D2).font = { name: "Sarabun", size: 10, bold: true };
  });

  // ---------- เปิดบัญชีจาก ADS (L:M ต่อจากแดชบอร์ดสรุปรวม เว้น 1 แถว) ----------
  const adsStartRow = 3 + dashRows.length + 2;
  dashHeaderRow(adsStartRow - 1, "เปิดบัญชีจาก ADS", "จำนวน");
  adsBreakdown.forEach(([name, count], i) => {
    const r = adsStartRow + i;
    ws.getCell(r, D1).value = name; ws.getCell(r, D1).border = thin; ws.getCell(r, D1).font = { name: "Sarabun", size: 10 };
    ws.getCell(r, D2).value = count; ws.getCell(r, D2).border = thin; ws.getCell(r, D2).alignment = { horizontal: "center" }; ws.getCell(r, D2).font = { name: "Sarabun", size: 10, bold: true };
  });
  if (!adsBreakdown.length) { ws.getCell(adsStartRow, D1).value = "— ยังไม่มี —"; ws.getCell(adsStartRow, D1).font = { name: "Sarabun", size: 10, italic: true, color: { argb: "94A3B8" } }; ws.getCell(adsStartRow, D1).border = thin; ws.getCell(adsStartRow, D2).border = thin; }

  // ---------- รายวัน (O:S) ----------
  [0, 1, 2, 3, 4].forEach((i) => { ws.getColumn(DAY + i).width = [12, 14, 14, 12, 10][i]; });
  const dailyHeaders = ["วันที่", "จำนวนทั้งหมด", "เปิดบัญชีแล้ว", "ช่องทาง ADS", "สนใจ"];
  dailyHeaders.forEach((h, i) => {
    const cell = ws.getCell(2, DAY + i);
    cell.value = h; cell.font = { name: "Sarabun", size: 10, bold: true, color: { argb: white } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: navy } };
    cell.alignment = { horizontal: "center", vertical: "middle" }; cell.border = thin;
  });
  daily.forEach((d, i) => {
    const r = 3 + i;
    [d.dateLabel, d.total, d.opened, d.ads, d.interested].forEach((v, ci) => {
      const cell = ws.getCell(r, DAY + ci);
      cell.value = v; cell.border = thin; cell.font = { name: "Sarabun", size: 10 };
      cell.alignment = { horizontal: ci === 0 ? "left" : "center" };
    });
  });

  // ---------- แท็บแยกรายประเทศ (ตามชื่อแอดที่ทักเข้ามา) ----------
  // จัดเรียงตามลำดับประเทศที่รู้จักก่อน ตามด้วยประเทศอื่นที่ไม่อยู่ใน list (ถ้ามี) แล้วปิดท้ายด้วย "อื่นๆ" เสมอ
  const byCountry = new Map();
  sheetRows.forEach((values, i) => {
    const country = countries?.[i] || "อื่นๆ";
    if (!byCountry.has(country)) byCountry.set(country, []);
    byCountry.get(country).push(values);
  });
  const orderedCountries = [
    ...COUNTRY_ORDER.filter((c) => byCountry.has(c)),
    ...[...byCountry.keys()].filter((c) => !COUNTRY_ORDER.includes(c) && c !== "อื่นๆ"),
    ...(byCountry.has("อื่นๆ") ? ["อื่นๆ"] : []),
  ];
  for (const country of orderedCountries) {
    // เลขลำดับในแท็บนี้เริ่มนับใหม่ 1..N เฉพาะของประเทศนั้น ไม่ใช่ลำดับเดิมจากชีตรวม
    const rowsForCountry = byCountry.get(country).map((values, i) => { const clone = [...values]; clone[0] = String(i + 1); return clone; });
    const wsCountry = wb.addWorksheet(country.slice(0, 31));
    writeCustomerTable(wsCountry, { title: `Ads ${pageName} — ${dateLabel} (${country})`, headers, sheetRows: rowsForCountry, statusIdx, addIndyIdx });
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `รายชื่อลูกค้า_${pageName}_${bangkokDate()}.xlsx`;
  a.click(); URL.revokeObjectURL(url);
}

// ชีตสรุปลูกค้าของเพจ 1Shot — โครงเดียวกับชีตที่ทีม 1Shot กรอกอยู่จริง
// ลำดับ / ช่องทางติดต่อ (ชื่อ) / สถานะ / Broker / เลขบัญชีเทรด / ชำระแล้ว / ช่องทาง Ads / วันที่
// สถานะ/Broker/ชำระแล้ว เป็น dropdown ให้ทีมแก้ต่อในชีตได้ · หัวชีต = "เดือน ปี พ.ศ."
const ONESHOT_PAGE_IDS = ["1272538665947061", "290037067533904"];
const isOneShotPage = (pageId, pageName) => ONESHOT_PAGE_IDS.includes(String(pageId || "")) || /1\s*shot/i.test(String(pageName || ""));
async function downloadOneShotXlsx({ pageName, title, rows }) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Besight";
  wb.created = new Date();
  const ws = wb.addWorksheet(title.slice(0, 31), { views: [{ state: "frozen", ySplit: 2, showGridLines: false }] });
  const headers = ["ลำดับ", "ช่องทางติดต่อ", "สถานะ", "Broker", "เลขบัญชีเทรด", "ชำระแล้ว", "ช่องทาง Ads", "วันที่"];
  const widths = [9, 30, 18, 12, 18, 14, 30, 13];
  ws.columns = widths.map((width) => ({ width }));
  const font = (extra = {}) => ({ name: "Sarabun", size: 11, ...extra });
  const fill = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
  const center = { horizontal: "center", vertical: "middle" };

  ws.mergeCells(1, 1, 1, headers.length);
  const t = ws.getCell(1, 1);
  t.value = title; t.font = font({ size: 12, bold: true, color: { argb: XLSX_WHITE } }); t.fill = fill("0B1530"); t.alignment = center;
  ws.getRow(1).height = 26;
  const hr = ws.getRow(2);
  hr.values = headers; hr.height = 22;
  hr.eachCell((c) => { c.font = font({ bold: true, color: { argb: XLSX_WHITE } }); c.fill = fill("1F3A6E"); c.alignment = center; c.border = XLSX_THIN; });
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: headers.length } };

  const STATUS_STYLE = {
    "เปิดบัญชีแล้ว": { bg: "2E6B3F", fg: XLSX_WHITE },
    "สนใจ": { bg: "D9EAD3", fg: "2E6B3F" },
    "ไม่สนใจ": { bg: XLSX_PALE_RED, fg: XLSX_DARK_RED },
  };
  const BROKER_STYLE = { XM: { bg: "F4CCCC", fg: "CC0000" }, Exness: { bg: "FFE599", fg: "7F6000" } };
  rows.forEach((v, i) => {
    const row = ws.getRow(3 + i);
    row.values = v;
    row.height = 20;
    for (let col = 1; col <= headers.length; col++) {
      const c = row.getCell(col);
      c.font = font({ color: { argb: "1F2937" } });
      c.alignment = { vertical: "middle", horizontal: col === 2 ? "left" : "center" };
      c.border = XLSX_THIN;
    }
    const st = STATUS_STYLE[v[2]];
    if (st) { const c = row.getCell(3); c.fill = fill(st.bg); c.font = font({ bold: true, color: { argb: st.fg } }); }
    const br = BROKER_STYLE[v[3]];
    if (br) { const c = row.getCell(4); c.fill = fill(br.bg); c.font = font({ color: { argb: br.fg } }); }
    if (v[5] === "ชำระแล้ว") { const c = row.getCell(6); c.fill = fill("2E6B3F"); c.font = font({ bold: true, color: { argb: XLSX_WHITE } }); }
  });
  // dropdown ให้ทีมกรอกต่อ (เผื่อแถวว่างอีก 100 แถวต่อท้าย)
  const lastRow = 2 + rows.length + 100;
  for (let r = 3; r <= lastRow; r++) {
    if (r > 2 + rows.length) {
      ws.getCell(r, 1).value = r - 2;
      for (let col = 1; col <= headers.length; col++) { const c = ws.getCell(r, col); c.border = XLSX_THIN; c.font = font(); c.alignment = { vertical: "middle", horizontal: col === 2 ? "left" : "center" }; }
    }
    ws.getCell(r, 3).dataValidation = { type: "list", allowBlank: true, formulae: ['"สนใจ,เปิดบัญชีแล้ว,ไม่สนใจ"'] };
    ws.getCell(r, 4).dataValidation = { type: "list", allowBlank: true, formulae: ['"XM,Exness"'] };
    ws.getCell(r, 6).dataValidation = { type: "list", allowBlank: true, formulae: ['"ชำระแล้ว,ยังไม่ชำระ"'] };
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `รายชื่อลูกค้า_${pageName}_${bangkokDate()}.xlsx`;
  a.click(); URL.revokeObjectURL(url);
}

export default function CustomerDatabaseTab({ onOpenChat }) {
  const initialViewRef = useRef(getCustomerDatabaseViewCache());
  const initialView = initialViewRef.current;
  const [rows, setRows] = useState(() => initialView?.rows ?? null);   // เฉพาะแถวของหน้าปัจจุบัน (server-side)
  const [total, setTotal] = useState(() => initialView?.total ?? 0);    // จำนวนทั้งหมดที่ตรงเงื่อนไข (นับจาก DB จริง)
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [q, setQ] = useState(() => initialView?.q ?? "");
  const [qDeb, setQDeb] = useState(() => initialView?.qDeb ?? "");     // ค่าค้นหาแบบหน่วงเวลา (กันยิง query ทุกคีย์)
  const [pageFilter, setPageFilter] = useState(() => initialView?.pageFilter ?? "");      // ต้องเลือกเพจก่อน จึงจะอนุญาตให้ดึงรายงาน
  const [reportPageId, setReportPageId] = useState(() => initialView?.reportPageId ?? "");  // เพจที่ผู้ใช้กด "ดึงรายงาน" แล้ว
  const [stageFilter, setStageFilter] = useState(() => initialView?.stageFilter ?? "all");
  // สถานะลูกค้า (แอดมินเลือกในแชท): all = ไม่รวมสแปม · opened/interested/not_interested/spam/none
  const [statusFilter, setStatusFilter] = useState(() => initialView?.statusFilter ?? "all");
  const [statusCounts, setStatusCounts] = useState(() => initialView?.statusCounts ?? null);
  const [moreFilters, setMoreFilters] = useState(false);
  const [statusBusy, setStatusBusy] = useState(null);   // id ที่กำลังเปลี่ยนสถานะ
  const [msg, setMsg] = useState(null);                 // { ok, text } แจ้งผลสั้น ๆ
  const [detailRow, setDetailRow] = useState(null);   // แถวที่กำลังเปิดโปรไฟล์ (การ์ดมือถือ)
  const [dataFilter, setDataFilter] = useState(() => initialView?.dataFilter ?? "all");   // all | has | none
  const [sourceFilter, setSourceFilter] = useState(() => initialView?.sourceFilter ?? "all"); // all | ad | organic | unknown
  const [dateFilter, setDateFilter] = useState(() => initialView?.dateFilter ?? "");      // ต้องเลือกก่อนดึงรายงาน
  const [dateFrom, setDateFrom] = useState(() => initialView?.dateFrom ?? "");          // กำหนดเอง (YYYY-MM-DD)
  const [dateTo, setDateTo] = useState(() => initialView?.dateTo ?? "");
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  // รูปแบบไฟล์: "raw" = คอลัมน์เดิมของระบบ · "sheet" = ตรงกับชีต "รายชื่อลูกค้า" ที่ทีมใช้สรุปอยู่
  const [exportFormat, setExportFormat] = useState("sheet");
  const [exportDateFilter, setExportDateFilter] = useState("");
  const [exportDateFrom, setExportDateFrom] = useState("");
  const [exportDateTo, setExportDateTo] = useState("");
  const [reportRefreshedAt, setReportRefreshedAt] = useState(() => initialView?.reportRefreshedAt ?? null);
  const [reportRefreshedBy, setReportRefreshedBy] = useState(() => initialView?.reportRefreshedBy ?? null);
  const [sortKey, setSortKey] = useState(() => initialView?.sortKey === "last_message_at" ? "first_customer_message_at" : (initialView?.sortKey ?? "first_customer_message_at"));
  const [sortDir, setSortDir] = useState(() => initialView?.sortDir ?? "desc");
  const [page, setPage] = useState(() => initialView?.page ?? 1);
  const [pageOpts, setPageOpts] = useState([]);         // รายชื่อเพจสำหรับ dropdown
  const [importState, setImportState] = useState(null); // { fileName, sheetName, columns, records, preview, applying, result }
  const importInputRef = useRef(null);
  const reportRequestRef = useRef(0);                   // กันรายงานเพจเดิมที่กำลังโหลดกลับมาทับหลังเปลี่ยนเพจ
  const previousPageFilterRef = useRef(pageFilter);     // กัน effect รอบแรกไปล้าง cache ที่เพิ่ง restore
  const previousDateSelectionRef = useRef(`${dateFilter}|${dateFrom}|${dateTo}`);
  const PAGE_SIZE = 50;

  const reportCacheKey = (selectedPageId = reportPageId) => JSON.stringify({
    version: 3, pageId: selectedPageId, page, q: qDeb, stageFilter, statusFilter, dataFilter, sourceFilter,
    dateFilter, dateFrom, dateTo, sortKey, sortDir,
  });

  // map ปุ่มเรียง → คอลัมน์จริงใน DB
  const SORT_COL = { customer_name: "customer_name", page_name: "page_name", trade_id: "trade_id", phone: "phone", email: "email", username: "username", psid: "psid", source: "source", messages: "user_message_count", stage: "stage", first_customer_message_at: "first_customer_message_at", last_message_at: "first_customer_message_at", synced_at: "first_customer_message_at" };
  const EXPORT_DB_COLS = ["customer_name", "page_name", "trade_id", "phone", "email", "username", "address", "psid", "source", "entry_ad_id", "first_customer_message_at", "stage", "stage_manual", "comment_ad_name", "comment_ad_names", "comment_ad_ids", "comment_is_ad", "entry_ad_name", "notes", "broker", "tags", "manual_data"];
  // สถานะในชีตใช้คำของทีม ไม่ใช่ค่า stage ดิบ — แมปให้ตรงกับที่กรอกมือกันอยู่
  const SHEET_STATUS = {
    account_opened: "เปิดบัญชีแล้ว",
    converted: "เปิดบัญชีแล้ว",
    qualified: "สนใจ",
    new: "สนใจ",
    disqualified: "ไม่สนใจ",
  };
  // sourceText() ตอบแค่ "โฆษณา/ออร์แกนิก/ไม่ทราบ" — แชท LINE จึงตกเป็น "ไม่ทราบ" ทั้งหมด
  // ช่องนี้ในชีตหมายถึง "ติดต่อกันทางไหน" จึงต้องตอบเป็นช่องทางแชทจริง
  const contactChannel = (row) => {
    const src = String(row.source || "");
    if (src === "line") return "LINE";
    if (src === "telegram") return "Telegram";
    if (src === "instagram") return "Instagram";
    if (src === "comment" || row.comment_is_ad) return "คอมเมนต์";
    if (src === "ad" || row.entry_ad_id) return `โฆษณา${row.entry_ad_name ? ` (${row.entry_ad_name})` : ""}`;
    return "Messenger";
  };
  const sheetDate = (t) => { if (!t) return ""; try { const d = new Date(t); return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`; } catch { return ""; } };
  // สถานะที่ใช้จริง (ตาม SHEET_STATUS) — ล้อกันกับสีพื้นหลังในตอนเขียนไฟล์ Excel
  const sheetStatusOf = (row) => SHEET_STATUS[row.stage_manual || row.stage] || "สนใจ";
  // "เพิ่มอินดี้แล้วหรือยัง" อ้างจาก tv_access — join ด้วย username ของ TradingView
  const hasAddIndy = (row, tvByUser) => !!tvByUser.get(String(row.username || "").toLowerCase());
  // "ช่องทาง ADS" = ชื่อโฆษณาที่ทักเข้ามา, ทักมาทางอื่น (ออร์แกนิก/คอมเมนต์ที่ไม่ใช่แอด) ให้ขีด "-"
  // เหมือนช่องในชีตที่ทีมใช้จริง — ต่างจาก sourceText()/contactChannel() ที่ตอบ "ช่องทางแชท" ไม่ใช่ชื่อแอด
  const adsChannelOf = (row) => {
    const fromAd = row.source === "ad" || !!row.entry_ad_id || (row.comment_is_ad && (row.comment_ad_name || row.comment_ad_names?.length));
    if (!fromAd) return "-";
    return adNameOf(row) || "โฆษณา";
  };
  // Broker ในไฟล์ export — ช่อง broker ในฐานข้อมูลเป็น NOT NULL ค่าเริ่มต้น XM ทุกแชท แยกไม่ออกว่า
  // "เลือก XM จริง" หรือ "ยังไม่เคยกรอก" จึงใส่เฉพาะคนที่มีเลขบัญชีเทรดแล้วเท่านั้น นอกนั้นเว้นว่าง
  const brokerForExport = (row) => (String(row.trade_id || "").trim() ? (row.broker === "Exness" ? "Exness" : "XM") : "");
  // ชีตที่ทีมใช้สรุป — คอลัมน์/หัวข้อตรงกับชีต "Ads <เพจ> — <เดือน>" ที่ทีมใช้อยู่ทุกวัน
  // "ฝากเงิน" ไม่มีข้อมูลในระบบ (ทีมกรอกเองหลัง import) จึงปล่อยว่างไว้ให้กรอกต่อ
  const SHEET_COLUMNS = (tvByUser) => [
    ["ลำดับ", (row, i) => String(i + 1)],
    ["ชื่อ", (row) => row.customer_name || ""],
    ["สถานะ", (row) => sheetStatusOf(row)],
    ["Broker", (row) => brokerForExport(row)],
    ["เลขบัญชีเทรด", (row) => row.trade_id || ""],
    ["ฝากเงิน", () => ""],
    ["Add Indy", (row) => (hasAddIndy(row, tvByUser) ? "Add Indy แล้ว" : "")],
    ["ช่องทาง ADS", (row) => adsChannelOf(row)],
    ["วันที่", (row) => sheetDate(row.first_customer_message_at)],
    ["หมายเหตุ", (row) => row.notes || ""],
  ];

  const EXPORT_COLUMNS = [
    ["ชื่อเฟสบุค", (row) => row.customer_name || ""],
    ["เพจ", (row) => row.page_name || ""],
    ["ไอดีเทรด", (row) => row.trade_id || ""],
    ["Broker", (row) => brokerForExport(row)],
    ["เบอร์โทร", (row) => row.phone || ""],
    ["อีเมล", (row) => row.email || ""],
    ["user tradingview", (row) => row.username || ""],
    ["ที่อยู่", (row) => formatAddress(row.address).replace(/\n/g, " ")],
    ["เฟสบุคไอดี", (row) => row.psid || ""],
    ["แหล่งที่มา", (row) => sourceText(row)],
    ["วันที่", (row) => fmtTime(row.first_customer_message_at)],
  ];

  // รายชื่อเพจจาก page_lead_config (คงอยู่แม้ตารางลูกค้าจะแบ่งหน้า)
  // page_lead_config เก็บแต่เพจ Facebook — บัญชี LINE OA ไม่เคยถูกบันทึกไว้ที่นั่น
  // ทำให้เลือกเพจไม่ได้ จึงกด "ดึงรายงาน"/Export สำหรับลูกค้า LINE ไม่ได้เลย
  // ทั้งที่ชีตสรุปที่ทีมใช้อยู่เป็นลูกค้า LINE — จึงต้องเอาบัญชี LINE ที่มีแชทจริงมารวมด้วย
  useEffect(() => {
    (async () => {
      const [fb, line] = await Promise.all([
        supabase.from("page_lead_config").select("page_id, page_name").order("page_name"),
        supabase.from("chat_customers").select("page_id, page_name").eq("source", "line").limit(500),
        loadChatPageAccess(),   // เพจเพิ่มเติมที่คนนี้เห็น (เช่น Jr 1Shot) — ต้องโหลดก่อน isChatPage
      ]);
      const seen = new Map();
      for (const p of fb.data || []) seen.set(String(p.page_id), p.page_name || p.page_id);
      for (const p of line.data || []) {
        const id = String(p.page_id || "");
        if (id && !seen.has(id)) seen.set(id, `${p.page_name || id} (LINE OA)`);
      }
      setPageOpts([...seen].filter(([id]) => isChatPage(id)).map(([id, name]) => ({ id, name })));   // แชท = BeSight + เพจที่คนนี้ได้รับสิทธิ์เห็น
    })();
  }, []);

  // จำเพจ/ช่วงเวลาที่เลือกล่าสุด แล้วรอบหน้าเปิดหน้ามาโหลดให้เลย ไม่ต้องกด "ดึงรายงาน" ซ้ำทุกครั้ง
  // (ใช้ได้แม้มีหลายเพจ ต่างจากการเช็คว่ามีเพจเดียว)
  // ทำครั้งเดียวต่อการเปิดหน้า และข้ามถ้าผู้ใช้เลือกเองแล้ว/กู้ค่าจาก cache มาแล้ว
  const autoPulledRef = useRef(false);
  useEffect(() => {
    if (autoPulledRef.current) return;
    if (!pageOpts.length) return;
    if (pageFilter || reportPageId) return;
    const last = lsGet(LAST_REPORT_KEY, null);
    if (!last?.pageId) return;
    if (!pageOpts.some((p) => p.id === last.pageId)) return;   // เพจถูกลบ/เปลี่ยนสิทธิ์ไปแล้ว
    autoPulledRef.current = true;
    setPageFilter(last.pageId);
    setDateFilter(last.dateFilter || "30");
    if (last.dateFilter === "custom") { setDateFrom(last.dateFrom || ""); setDateTo(last.dateTo || ""); }
    setReportPageId(last.pageId);              // ตัวนี้เป็นตัวจุดชนวนให้ effect โหลดข้อมูลทำงาน
  }, [pageOpts, pageFilter, reportPageId]);

  // บันทึกตัวเลือกล่าสุดทุกครั้งที่ดึงรายงานสำเร็จ
  useEffect(() => {
    if (!reportPageId || reportPageId !== pageFilter || !dateFilter) return;
    lsSet(LAST_REPORT_KEY, { pageId: pageFilter, dateFilter, dateFrom, dateTo });
  }, [reportPageId, pageFilter, dateFilter, dateFrom, dateTo]);

  // หน่วงช่องค้นหา
  useEffect(() => { const t = setTimeout(() => setQDeb(q), 350); return () => clearTimeout(t); }, [q]);

  // ใส่เงื่อนไขฟิลเตอร์ทั้งหมดลงใน query (ใช้ร่วมทั้งโหลดหน้า + export)
  function hasCompleteDateRange(preset, from = "", to = "") {
    if (!preset) return false;
    if (preset !== "custom") return true;
    return !!from && !!to && from <= to;
  }

  function applyFilters(query, options = {}) {
    const selectedPageId = options.pageId ?? reportPageId;
    const selectedDateFilter = options.dateFilter ?? dateFilter;
    const selectedDateFrom = options.dateFrom ?? dateFrom;
    const selectedDateTo = options.dateTo ?? dateTo;
    query = query.eq("page_id", selectedPageId);
    if (stageFilter !== "all") query = query.eq("stage", stageFilter);
    if (dataFilter === "has") query = query.or("phone.not.is.null,trade_id.not.is.null,username.not.is.null");
    if (dataFilter === "none") query = query.is("phone", null).is("trade_id", null).is("username", null);
    if (sourceFilter === "ad") query = query.or("source.eq.ad,entry_ad_id.not.is.null");
    else if (sourceFilter === "organic") query = query.eq("source", "organic");
    else if (sourceFilter === "instagram") query = query.is("entry_ad_id", null).eq("source", "instagram");
    else if (sourceFilter === "unknown") query = query.is("entry_ad_id", null).or("source.is.null,source.not.in.(ad,organic,instagram)");
    if (selectedDateFilter === "custom") {
      if (selectedDateFrom) query = query.gte("first_customer_message_at", new Date(selectedDateFrom + "T00:00:00+07:00").toISOString());
      if (selectedDateTo) {
        const endExclusive = new Date(new Date(selectedDateTo + "T00:00:00+07:00").getTime() + 864e5).toISOString();
        query = query.lt("first_customer_message_at", endExclusive);
      }
    } else if (selectedDateFilter !== "all") {
      const range = getCustomerDateRange(selectedDateFilter);
      if (range?.from) query = query.gte("first_customer_message_at", range.from);
      if (range?.toExclusive) query = query.lt("first_customer_message_at", range.toExclusive);
    }
    const s = qDeb.trim().replace(/[%,()]/g, " ").trim();
    if (s) {
      const like = `%${s}%`;
      query = query.or(["customer_name", "phone", "trade_id", "username", "email", "psid", "last_user_text", "page_name", "entry_ad_id"].map((c) => `${c}.ilike.${like}`).join(","));
    }
    return query;
  }

  async function load(force = true) {
    if (!reportPageId || reportPageId !== pageFilter) return;
    const selectedPageId = reportPageId;
    const cacheKey = reportCacheKey(selectedPageId);
    if (!force) {
      const cached = customerDatabaseReportCache.get(cacheKey);
      if (cached) {
        setRows(cached.rows);
        setTotal(cached.total);
        setStatusCounts(cached.statusCounts || null);
        setReportRefreshedAt(cached.refreshedAt || null);
        setReportRefreshedBy(cached.refreshedBy || null);
        setError("");
        setLoading(false);
        return;
      }
    }
    const requestId = ++reportRequestRef.current;
    setLoading(true); setError("");
    const { data, error: e } = await supabase.functions.invoke("customer-report", { body: {
      page_id: selectedPageId, date_filter: dateFilter, date_from: dateFrom, date_to: dateTo,
      page, q: qDeb, stage_filter: stageFilter, status_filter: statusFilter, data_filter: dataFilter, source_filter: sourceFilter,
      sort_key: sortKey, sort_dir: sortDir, force,
    } });
    if (requestId !== reportRequestRef.current || selectedPageId !== pageFilter) return;
    if (e || !data?.ok) { setError(data?.error || (e ? await readFunctionErrorMessage(e) : "ดึงรายงานไม่สำเร็จ")); if (rows === null) setRows([]); }
    else {
      const nextRows = data.rows || [];
      const nextTotal = data.total || 0;
      const refreshedAt = data.refreshed_at || null;
      const refreshedBy = data.refreshed_by || null;
      setRows(nextRows); setTotal(nextTotal); setStatusCounts(data.status_counts || null);
      setReportRefreshedAt(refreshedAt); setReportRefreshedBy(refreshedBy);
      customerDatabaseReportCache.set(cacheKey, { rows: nextRows, total: nextTotal, refreshedAt, refreshedBy, statusCounts: data.status_counts || null });
    }
    setLoading(false);
  }
  async function invalidateSharedReportCache() {
    if (!reportPageId) return;
    await supabase.functions.invoke("customer-report", { body: {
      action: "invalidate", page_id: reportPageId, date_filter: dateFilter, date_from: dateFrom, date_to: dateTo,
    } });
  }
  // reset ไปหน้า 1 เมื่อเปลี่ยนฟิลเตอร์/การเรียง
  useEffect(() => { setPage(1); }, [qDeb, stageFilter, statusFilter, dataFilter, sourceFilter, dateFilter, dateFrom, dateTo, sortKey, sortDir]);
  // เปลี่ยนเพจ = ล้างรายงานเดิมทันที และรอให้กดดึงรายงานใหม่ ห้าม query ข้อมูลลูกค้าอัตโนมัติ
  useEffect(() => {
    if (previousPageFilterRef.current === pageFilter) return;
    previousPageFilterRef.current = pageFilter;
    setReportPageId("");
    setRows(null);
    setTotal(0);
    setReportRefreshedAt(null);
    setReportRefreshedBy(null);
    setError("");
    setPage(1);
    reportRequestRef.current += 1;
    setLoading(false);
  }, [pageFilter]);
  // เปลี่ยนช่วงเวลา = ต้องกดดึงรายงานใหม่ ห้ามโหลด snapshot คนละช่วงให้อัตโนมัติ
  useEffect(() => {
    const next = `${dateFilter}|${dateFrom}|${dateTo}`;
    if (previousDateSelectionRef.current === next) return;
    previousDateSelectionRef.current = next;
    setReportPageId(""); setRows(null); setTotal(0);
    setReportRefreshedAt(null); setReportRefreshedBy(null);
    setPage(1); setError(""); reportRequestRef.current += 1; setLoading(false);
  }, [dateFilter, dateFrom, dateTo]);
  // โหลดจาก cache ก่อนเมื่อกลับเข้าเมนู/ย้อนมาฟิลเตอร์เดิม เพื่อลด API
  useEffect(() => { if (reportPageId && reportPageId === pageFilter) load(false); }, [reportPageId, page, qDeb, stageFilter, statusFilter, dataFilter, sourceFilter, dateFilter, dateFrom, dateTo, sortKey, sortDir]);

  // จำหน้ารายงานล่าสุดในหน่วยความจำของแอป เผื่อคอมโพเนนต์ถูก remount ระหว่างสลับเมนู
  useEffect(() => {
    if (!reportPageId || reportPageId !== pageFilter || rows === null) return;
    const snapshot = {
      rows, total, q, qDeb, pageFilter, reportPageId, stageFilter, statusFilter, statusCounts, dataFilter,
      sourceFilter, dateFilter, dateFrom, dateTo, sortKey, sortDir, page, reportRefreshedAt, reportRefreshedBy,
    };
    setCustomerDatabaseViewCache(snapshot);
    customerDatabaseReportCache.set(reportCacheKey(), { rows, total, refreshedAt: reportRefreshedAt, refreshedBy: reportRefreshedBy, statusCounts });
  }, [rows, total, q, qDeb, pageFilter, reportPageId, stageFilter, statusFilter, statusCounts, dataFilter, sourceFilter, dateFilter, dateFrom, dateTo, sortKey, sortDir, page, reportRefreshedAt, reportRefreshedBy]);

  function pullReport() {
    if (!pageFilter) { setError("กรุณาเลือกเพจก่อนดึงรายงาน"); return; }
    if (!dateFilter) { setError("กรุณาเลือกช่วงเวลาก่อนดึงรายงาน"); return; }
    if (dateFilter === "custom" && (!dateFrom || !dateTo)) { setError("กรุณาเลือกวันที่เริ่มต้นและวันที่สิ้นสุดให้ครบ"); return; }
    if (dateFilter === "custom" && dateFrom > dateTo) { setError("วันที่เริ่มต้นต้องไม่อยู่หลังวันที่สิ้นสุด"); return; }
    setError("");
    setRows(null);
    setTotal(0);
    customerDatabaseReportCache.clear();
    // ถ้ากดซ้ำบนเพจเดิม reportPageId จะไม่เปลี่ยนและ effect จะไม่ทำงาน
    // จึงสั่งโหลดเองเมื่ออยู่หน้า 1; ถ้าอยู่หน้าอื่น การเปลี่ยน page เป็น 1 จะเป็นตัวเริ่มโหลด
    if (reportPageId === pageFilter) {
      if (page === 1) load(false);
      else setPage(1);
      return;
    }
    setPage(1);
    setReportPageId(pageFilter);
  }

  async function setStage(id, stage) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, stage, stage_manual: stage } : r)));
    await supabase.from("chat_customers").update({ stage, stage_manual: stage, updated_at: new Date().toISOString() }).eq("id", id);
    await invalidateSharedReportCache();
    // ส่งระยะขึ้น Meta ให้ Leads Center ตรงกับที่นี่ — ไม่ขัดจังหวะการทำงาน ถ้าพลาดจะขึ้นบอกในหน้าตอบแชท
    const [r, labelRes] = await Promise.all([pushLeadStageToMeta(id), pushStageLabelToMeta(id, stage)]);
    // insync = ไม่มีอะไรต้องส่ง (ตรงกันอยู่แล้ว) ไม่ใช่ความผิดพลาด จึงไม่ต้องเตือน
    if (r.state === "error" || r.state === "skipped") setMsg({ ok: false, text: `ส่งระยะขึ้น Meta ไม่สำเร็จ: ${r.note}` });
    else if (labelRes.state === "error") setMsg({ ok: false, text: `ส่ง event สำเร็จ แต่ติดป้ายระยะไม่ได้: ${labelRes.note}` });
  }

  // เปลี่ยนสถานะลูกค้าจากหน้านี้ — สแปม = บล็อกในระบบ + ในเพจ Facebook (lib/utils/lead-status)
  async function changeStatus(row, key) {
    if (!row || statusBusy) return;
    setStatusBusy(row.id); setMsg(null);
    try {
      const res = await applyLeadStatus(row, key);
      if (Object.keys(res.patch || {}).length) {
        patchRow(row.id, res.patch);
        setDetailRow((r) => (r?.id === row.id ? { ...r, ...res.patch } : r));
      }
      if (!res.ok) { setMsg({ ok: false, text: `เปลี่ยนสถานะไม่สำเร็จ: ${res.error}` }); return; }
      const label = leadInterestOf(leadStatusKey({ ...row, ...res.patch }))?.label || "ยังไม่ระบุ";
      setMsg({ ok: true, text: `${row.customer_name || "ลูกค้า"} → ${label}${res.note ? ` · ${res.note}` : ""}` });
      logActivity("set_lead_interest", { id: row.id, level: key, from: "customerdb" });
    } finally { setStatusBusy(null); }
  }

  const pages = pageOpts;
  // IG ที่มาจากแอด (มี entry_ad_id) นับเป็นโฆษณา เหมือน Messenger · ที่เหลือแยกเป็น Instagram ไม่ปนกับ "ไม่ทราบ"
  const srcOf = (r) => (r.source === "ad" || r.entry_ad_id ? "ad" : r.source === "organic" ? "organic" : r.source === "instagram" ? "instagram" : "unknown");
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const curPage = Math.min(page, totalPages);
  const pageRows = rows || [];   // แถวของหน้าปัจจุบัน (กรอง/เรียง/แบ่งหน้าที่ DB แล้ว)

  function toggleSort(key) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(key); setSortDir(key === "customer_name" || key === "page_name" ? "asc" : "desc"); }
  }

  // Export = ดึงทุกแถวที่ตรงเงื่อนไข (ทีละ 1,000 วนจนครบ) ไม่ใช่แค่หน้าปัจจุบัน
  function openExportDialog() {
    if (!pageFilter) { setError("กรุณาเลือกเพจก่อน Export CSV"); return; }
    setError("");
    setExportDateFilter("");
    setExportDateFrom("");
    setExportDateTo("");
    setExportDialogOpen(true);
  }

  async function exportCsv() {
    if (!pageFilter || !hasCompleteDateRange(exportDateFilter, exportDateFrom, exportDateTo)) return;
    if (exportDateFilter === "custom" && exportDateFrom > exportDateTo) return;
    setExporting(true);
    try {
      const B = 1000;
      let all = [], from = 0;
      for (let guard = 0; guard < 200; guard++) {
        let query = supabase.from("chat_customers").select(EXPORT_DB_COLS.join(","));
        // ชีต Excel ต้องเรียงวันที่จากน้อยไปมากเสมอ ไม่ผูกกับทิศทางที่ผู้ใช้ตั้งไว้บนตารางหน้าจอ
        const exportAscending = exportFormat === "sheet" ? true : sortDir === "asc";
        query = applyFilters(query, { pageId: pageFilter, dateFilter: exportDateFilter, dateFrom: exportDateFrom, dateTo: exportDateTo })
          .order(SORT_COL[sortKey] || "first_customer_message_at", { ascending: exportAscending, nullsFirst: false }).range(from, from + B - 1);
        const { data, error: e } = await query;
        if (e) { setError("Export ล้มเหลว: " + e.message); return; }
        all = all.concat(data || []);
        if (!data || data.length < B) break;
        from += B;
      }
      // รูปแบบชีตต้องมีสถานะอินดิเคเตอร์ด้วย — อยู่คนละตาราง (tv_access) join ด้วย username ของ TradingView
      // ดึงทีเดียวทั้งก้อนแล้วทำ Map ไว้ เร็วกว่ายิงต่อแถว และตาราง tv_access เล็กมาก
      const tvByUser = new Map();
      if (exportFormat === "sheet") {
        const { data: tv } = await supabase.from("tv_access").select("username, status, tv_granted_at, expiration");
        for (const t of tv || []) {
          const key = String(t.username || "").toLowerCase();
          if (key) tvByUser.set(key, t);
        }
      }
      // รูปแบบชีต = ไฟล์ Excel ที่มีตารางหลัก + แดชบอร์ดสรุปด้านขวา (สี/ตัวเลขที่ CSV ทำไม่ได้)
      if (exportFormat === "sheet") {
        const pageName = pages.find((p) => p.id === pageFilter)?.name || pageFilter;
        const columns = SHEET_COLUMNS(tvByUser);
        const headers = columns.map(([h]) => h);
        const statusIdx = headers.indexOf("สถานะ");
        const addIndyIdx = headers.indexOf("Add Indy");
        const sheetRows = all.map((row, i) => columns.map(([, getValue]) => getValue(row, i)));
        const countries = all.map((row) => countryOfAdName(adsChannelOf(row)));

        const opened = all.filter((r) => sheetStatusOf(r) === "เปิดบัญชีแล้ว");
        const notInterested = all.filter((r) => sheetStatusOf(r) === "ไม่สนใจ").length;
        const addIndy = all.filter((r) => hasAddIndy(r, tvByUser)).length;
        const ads = all.filter((r) => adsChannelOf(r) !== "-").length;
        const summary = { total: all.length, opened: opened.length, addIndy, notInterested, ads };

        // เปิดบัญชีจาก ADS — นับเฉพาะคนที่ "เปิดบัญชีแล้ว" แบ่งตามชื่อแอดที่ทักเข้ามา (ตัด "-" ที่ไม่ใช่แอดออก)
        const adsCountMap = new Map();
        for (const r of opened) {
          const ch = adsChannelOf(r);
          if (ch === "-") continue;
          adsCountMap.set(ch, (adsCountMap.get(ch) || 0) + 1);
        }
        const adsBreakdown = [...adsCountMap.entries()].sort((a, b) => b[1] - a[1]);

        // รายวัน — ไล่ทุกวันตั้งแต่วันแรกถึงวันสุดท้ายที่มีลูกค้าทักเข้ามาในชุดที่ export (เติม 0 ให้วันที่ไม่มีคนทัก)
        const dayKeys = all.map((r) => (r.first_customer_message_at ? bangkokDate(r.first_customer_message_at) : null)).filter(Boolean);
        const byDay = new Map();
        for (const r of all) {
          if (!r.first_customer_message_at) continue;
          const key = bangkokDate(r.first_customer_message_at);
          const bucket = byDay.get(key) || { total: 0, opened: 0, ads: 0, interested: 0 };
          bucket.total += 1;
          if (sheetStatusOf(r) === "เปิดบัญชีแล้ว") bucket.opened += 1;
          if (sheetStatusOf(r) === "สนใจ") bucket.interested += 1;
          if (adsChannelOf(r) !== "-") bucket.ads += 1;
          byDay.set(key, bucket);
        }
        const daily = dayKeys.length
          ? dayRangeKeys(dayKeys.reduce((a, b) => (a < b ? a : b)), dayKeys.reduce((a, b) => (a > b ? a : b)))
            .map((key) => ({ dateLabel: dmyOfKey(key), ...(byDay.get(key) || { total: 0, opened: 0, ads: 0, interested: 0 }) }))
          : [];

        // หัวรายงาน "Ads <เพจ> — <เดือน>" — ใช้เดือน/ปีของวันที่ล่าสุดในชุดที่ export (ตรงกับที่ทีมตั้งชื่อชีตไว้จริง)
        const latestKey = dayKeys.length ? dayKeys.reduce((a, b) => (a > b ? a : b)) : bangkokDate();
        const [ly, lm] = latestKey.split("-").map(Number);
        const dateLabel = `${THAI_MONTHS[lm - 1]} ${ly}`;

        if (isOneShotPage(pageFilter, pageName)) {
          // ชีตแบบทีม 1Shot — หัวชีตเป็นปี พ.ศ. ตามชีตที่ทีมใช้
          const hasTag = (r, name) => (r.tags || []).some((x) => String(x).replace(/[^\p{L}\p{M}\p{N}]/gu, "").includes(name));
          const oneShotRows = all.map((r, i) => {
            const opened = sheetStatusOf(r) === "เปิดบัญชีแล้ว" || hasTag(r, "เปิดบัญชีแล้ว");
            const status = opened ? "เปิดบัญชีแล้ว" : sheetStatusOf(r);
            const broker = r.manual_data ? (r.broker || "XM") : "";   // broker มีค่าเริ่มต้น XM — นับเฉพาะห้องที่แอดมินกรอกข้อมูลแล้ว
            return [i + 1, r.customer_name || "", status, broker, r.trade_id || "", hasTag(r, "ชำระเงินแล้ว") ? "ชำระแล้ว" : "",
              adsChannelOf(r), sheetDate(r.first_customer_message_at)];
          });
          await downloadOneShotXlsx({ pageName, title: `${THAI_MONTHS[lm - 1]} ${ly + 543}`, rows: oneShotRows });
          setExportDialogOpen(false);
          return;
        }
        await downloadSheetXlsx({ pageName, dateLabel, headers, sheetRows, countries, statusIdx, addIndyIdx, summary, daily, adsBreakdown });
        setExportDialogOpen(false);
        return;
      }
      const columns = EXPORT_COLUMNS;
      const esc = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const csv = [columns.map(([header]) => esc(header)).join(","), ...all.map((row, i) => columns.map(([, getValue]) => esc(getValue(row, i))).join(","))].join("\n");
      const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `customers_${bangkokDate()}.csv`;
      a.click(); URL.revokeObjectURL(url);
      setExportDialogOpen(false);
    } finally {
      setExporting(false);
    }
  }

  async function chooseImportFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!pageFilter) { setError("กรุณาเลือกเพจก่อน Import Excel"); return; }
    setError("");
    setImportState({ fileName: file.name, loading: true });
    try {
      const { parseCustomerImportExcel } = await import("@/tooling/customer-import.js");
      const parsed = await parseCustomerImportExcel(file);
      const { data, error: invokeError } = await supabase.functions.invoke("import-chat-customers", {
        body: { mode: "preview", page_id: pageFilter, records: parsed.records },
      });
      if (invokeError) throw new Error(await readFunctionErrorMessage(invokeError));
      if (!data?.ok) throw new Error(data?.error || "ตรวจสอบไฟล์ไม่สำเร็จ");
      setImportState({ fileName: file.name, ...parsed, preview: data, loading: false, applying: false, result: null });
    } catch (err) {
      setImportState(null);
      setError(`Import Excel ไม่สำเร็จ: ${err?.message || err}`);
    }
  }

  async function applyImport() {
    if (!importState?.records?.length || importState.applying) return;
    setImportState((state) => ({ ...state, applying: true, result: null }));
    const { data, error: invokeError } = await supabase.functions.invoke("import-chat-customers", {
      body: { mode: "apply", page_id: pageFilter, records: importState.records },
    });
    if (invokeError || !data) {
      const message = invokeError ? await readFunctionErrorMessage(invokeError) : "ระบบไม่ตอบกลับ";
      setImportState((state) => ({ ...state, applying: false, result: { ok: false, error: message } }));
      return;
    }
    setImportState((state) => ({ ...state, applying: false, result: data }));
    if (data.updated > 0) {
      customerDatabaseReportCache.clear();
      setCustomerDatabaseViewCache(null);
      if (reportPageId === pageFilter) load(true);
    }
  }

  const fmtTime = (t) => { try { return new Date(t).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }); } catch { return t || "-"; } };
  // ชื่อ ADS + ad id (สำหรับคอลัมน์แหล่งที่มา 2 บรรทัด)
  const adNameOf = (r) => r.entry_ad_name || (r.comment_ad_names?.length ? r.comment_ad_names.filter(Boolean).join(", ") : r.comment_ad_name) || "";
  const adIdOf = (r) => r.entry_ad_id || (r.comment_ad_ids?.length ? r.comment_ad_ids.filter(Boolean).join(", ") : "");
  const sourceText = (r) => srcOf(r) === "ad"
    ? `Ads ${adNameOf(r) || "โฆษณา"}${adIdOf(r) ? ` (ads id: ${adIdOf(r)})` : ""}`
    : SOURCE_LABELS[srcOf(r)];
  const patchRow = (id, patch) => { setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r))); invalidateSharedReportCache(); };
  const selCls = "rounded-lg border border-[var(--line-strong)] px-3 py-2 text-sm bg-[var(--surface)]";

  const SortHead = ({ k, children, className = "" }) => (
    <th className={`px-3 py-2 font-medium ${className}`}>
      <button onClick={() => toggleSort(k)} className="inline-flex items-center gap-1 hover:text-[var(--ink)]">
        {children}
        {sortKey === k ? (sortDir === "asc" ? <ChevronUp size={13} /> : <ChevronDown size={13} />) : <ArrowUpDown size={13} className="text-[var(--ink-3)]" />}
      </button>
    </th>
  );

  const dateOptions = [
    ["all", "ทุกช่วงเวลา"], ["today", "วันนี้"], ["yesterday", "เมื่อวาน"], ["last3", "3 วันล่าสุด"],
    ["this_week", "สัปดาห์นี้"], ["last_week", "สัปดาห์ที่แล้ว"], ["this_month", "เดือนนี้"], ["last_month", "เดือนที่แล้ว"],
    ["this_year", "ปีนี้"], ["last_year", "ปีที่แล้ว"], ["7", "7 วันล่าสุด"], ["30", "30 วันล่าสุด"], ["90", "90 วันล่าสุด"], ["custom", "กำหนดเอง…"],
  ];
  const STATUS_CHIPS = [
    { key: "all", label: "ทั้งหมด" },
    ...LEAD_INTEREST.filter((l) => l.key !== "spam").map((l) => ({ key: l.key, label: l.label })),
    { key: "none", label: "ยังไม่ระบุ" },
    { key: "spam", label: "สแปม" },
  ];
  const shortDate = (t) => { if (!t) return ""; try { return new Date(t).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit" }); } catch { return ""; } };
  const extraFilterOn = stageFilter !== "all" || dataFilter !== "all" || (sourceFilter !== "all" && !(pageFilter === BESIGHT_PAGE_ID && sourceFilter === "instagram"));
  const avatarOf = (r, size = "") => (
    <span className={`cdb-avatar ${size}`} aria-hidden="true">
      <span>{(r.customer_name || "?").trim().slice(0, 1).toUpperCase()}</span>
      {r.profile_pic && <img src={r.profile_pic} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
    </span>
  );
  const statusPill = (r) => {
    const lv = leadInterestOf(leadStatusKey(r));
    return lv ? <span className={`lead-pill lead-${lv.key}`}>{lv.label}</span> : <span className="cdb-pill-none">ยังไม่ระบุ</span>;
  };
  // ตัวเลือกสถานะในตาราง — select เนทีฟ (คีย์บอร์ด/จอเล็กใช้ง่าย) แต่งเป็นป้าย
  const statusSelect = (r) => {
    const key = leadStatusKey(r);
    if (!canSetLeadStatus(r)) return statusPill(r);
    return (
      <span className={`cdb-status-select ${key ? `lead-pill lead-${key}` : "is-none"}`}>
        {statusBusy === r.id ? <Loader2 size={12} className="animate-spin" /> : null}
        <select
          value={key || ""}
          disabled={!!statusBusy}
          aria-label={`สถานะของ ${r.customer_name || "ลูกค้า"}`}
          onChange={(e) => {
            const next = e.target.value;
            if (!next) { if (key && key !== "spam") changeStatus(r, key); else if (key === "spam") changeStatus(r, "interested"); return; }
            changeStatus(r, next);
          }}
        >
          <option value="">ยังไม่ระบุ</option>
          {LEAD_INTEREST.map((l) => <option key={l.key} value={l.key}>{l.label}{l.key === "spam" ? " (บล็อก)" : ""}</option>)}
        </select>
        <ChevronDown size={12} aria-hidden="true" />
      </span>
    );
  };

  return (
    <div className="cdb">
      {/* หัวหน้า — ชื่อ + ปุ่มทำงาน (โชว์เมื่อเลือกเพจแล้ว) */}
      <header className="cdb-head">
        <div className="min-w-0">
          <h2 className="cdb-title">จัดการลูกค้า</h2>
          <p className="cdb-sub">ลูกค้าที่ทักแชท · แก้ข้อมูล · ตั้งสถานะ เปิดบัญชี / สนใจ / ไม่สนใจ / สแปม</p>
        </div>
        <div className={`cdb-actions ${pageFilter ? "" : "hidden"}`}>
          <input ref={importInputRef} type="file" accept=".xlsx,.xlsm" onChange={chooseImportFile} className="hidden" />
          <button type="button" className="cdb-btn" onClick={() => pageFilter ? importInputRef.current?.click() : setError("กรุณาเลือกเพจก่อน Import Excel")} disabled={!!importState?.loading} title="จับคู่ด้วยชื่อลูกค้า แล้วเติมข้อมูลจากไฟล์ Excel">
            {importState?.loading ? <Loader2 className="animate-spin" size={15} /> : <Upload size={15} />}<span>Import</span>
          </button>
          <button type="button" className="cdb-btn" onClick={() => { customerDatabaseReportCache.clear(); load(true); }} disabled={loading || !reportPageId} title="ดึงข้อมูลปัจจุบันจากฐานข้อมูลใหม่">
            {loading ? <Loader2 className="animate-spin" size={15} /> : <RefreshCw size={15} />}<span>รีเฟรช</span>
          </button>
          <button type="button" className="cdb-btn is-primary" onClick={openExportDialog} disabled={!pageFilter || exporting}>
            {exporting ? <Loader2 className="animate-spin" size={15} /> : <FileDown size={15} />}<span>Export</span>
          </button>
        </div>
      </header>

      {/* ขั้นที่ 1: เลือกเพจ + ช่วงเวลา → ดึงรายงาน */}
      <section className="cdb-pull" aria-label="เลือกเพจและช่วงเวลา">
        {/* IG ใช้ page_id เดียวกับเพจ BeSight — "(Instagram)" = เพจ BeSight + ที่มา Instagram */}
        <select value={pageFilter === BESIGHT_PAGE_ID && sourceFilter === "instagram" ? IG_OPTION : pageFilter}
          onChange={(e) => {
            const v = e.target.value;
            if (v === IG_OPTION) { setPageFilter(BESIGHT_PAGE_ID); setSourceFilter("instagram"); return; }
            setPageFilter(v);
            if (sourceFilter === "instagram") setSourceFilter("all");
          }} className="cdb-select" title="เพจ" aria-label="เพจ">
          <option value="">เลือกเพจ</option>
          {pages.map((p) => <option key={p.id} value={p.id}>{p.id === BESIGHT_PAGE_ID ? `${p.name} (Messenger + Instagram)` : p.name}</option>)}
          {pages.some((p) => p.id === BESIGHT_PAGE_ID) && <option value={IG_OPTION}>BeSight (Instagram)</option>}
        </select>
        <select value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} className="cdb-select" title="ช่วงวันที่ทักครั้งแรก" aria-label="ช่วงเวลา">
          <option value="">เลือกช่วงเวลา</option>
          {dateOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        {dateFilter === "custom" && (
          <div className="cdb-dates">
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="cdb-select" title="ตั้งแต่วันที่" aria-label="ตั้งแต่วันที่" />
            <span aria-hidden="true">–</span>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="cdb-select" title="ถึงวันที่" aria-label="ถึงวันที่" />
          </div>
        )}
        <button type="button" onClick={pullReport} disabled={!pageFilter || !hasCompleteDateRange(dateFilter, dateFrom, dateTo) || loading} className="cdb-btn is-primary cdb-pull-go">
          {loading ? <Loader2 className="animate-spin" size={15} /> : <Search size={15} />} ดึงรายงาน
        </button>
      </section>

      {/* ขั้นที่ 2: ค้นหา + สถานะ + ตัวกรองเพิ่มเติม (โผล่เมื่อมีข้อมูลแล้ว) */}
      {reportPageId && (
        <section className="cdb-filters" aria-label="ค้นหาและกรอง">
          <div className="cdb-search-row">
            <div className="cdb-search">
              <Search size={16} aria-hidden="true" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหา ชื่อ เบอร์ ไอดีเทรด TradingView" aria-label="ค้นหาลูกค้า" />
              {q && <button type="button" onClick={() => setQ("")} aria-label="ล้างคำค้น"><X size={14} /></button>}
            </div>
            <button type="button" className={`cdb-btn cdb-more ${moreFilters || extraFilterOn ? "is-on" : ""}`} onClick={() => setMoreFilters((v) => !v)} aria-expanded={moreFilters}>
              <SlidersHorizontal size={15} /><span>ตัวกรอง</span>{extraFilterOn && <i className="cdb-more-dot" aria-hidden="true" />}
            </button>
          </div>
          <div className="cdb-chips" role="tablist" aria-label="สถานะลูกค้า">
            {STATUS_CHIPS.map((c) => {
              const n = statusCounts?.[c.key];
              return (
                <button key={c.key} type="button" role="tab" aria-selected={statusFilter === c.key}
                  className={`cdb-chip ${statusFilter === c.key ? "is-on" : ""} ${c.key !== "all" && c.key !== "none" ? `chip-${c.key}` : ""}`}
                  onClick={() => setStatusFilter(c.key)}>
                  {c.key !== "all" && c.key !== "none" && <i className={`cdb-chip-dot lead-${c.key}`} aria-hidden="true" />}
                  {c.label}{n != null && <b>{n.toLocaleString()}</b>}
                </button>
              );
            })}
          </div>
          {moreFilters && (
            <div className="cdb-more-panel">
              <select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)} className="cdb-select" aria-label="ระยะ (Meta)">
                <option value="all">ระยะ Meta: ทั้งหมด</option>
                {CHAT_STAGES.map((st) => <option key={st.key} value={st.key}>{st.label}</option>)}
              </select>
              <select value={dataFilter} onChange={(e) => setDataFilter(e.target.value)} className="cdb-select" aria-label="ข้อมูลติดต่อ">
                <option value="all">ข้อมูลติดต่อ: ทั้งหมด</option>
                <option value="has">มีข้อมูลติดต่อ</option>
                <option value="none">ยังไม่มีข้อมูล</option>
              </select>
              <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="cdb-select" aria-label="ที่มา">
                <option value="all">ที่มา: ทั้งหมด</option>
                <option value="ad">โฆษณา</option>
                <option value="organic">ออร์แกนิก</option>
                <option value="instagram">Instagram</option>
                <option value="unknown">ไม่ทราบ</option>
              </select>
              {(q || extraFilterOn || statusFilter !== "all") && (
                <button type="button" className="cdb-link" onClick={() => { setQ(""); setStatusFilter("all"); setStageFilter("all"); setDataFilter("all"); if (!(pageFilter === BESIGHT_PAGE_ID && sourceFilter === "instagram")) setSourceFilter("all"); }}>ล้างตัวกรอง</button>
              )}
            </div>
          )}
          <div className="cdb-meta">
            <span>พบ <b>{total.toLocaleString()}</b> คน{total > PAGE_SIZE ? ` · หน้า ${curPage}/${totalPages}` : ""}</span>
            {reportRefreshedAt && (
              <span>ข้อมูล ณ {new Date(reportRefreshedAt).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" })}{reportRefreshedBy ? ` · ${String(reportRefreshedBy).split("@")[0]}` : ""}</span>
            )}
          </div>
        </section>
      )}

      {error && <div className="cdb-alert is-error">{error}</div>}
      {msg && <div className={`cdb-alert ${msg.ok ? "is-ok" : "is-error"}`} role="status">{msg.text}<button type="button" onClick={() => setMsg(null)} aria-label="ปิด"><X size={14} /></button></div>}

      {exportDialogOpen && (
        <div className="customer-export-modal-backdrop fixed inset-0 z-[120] flex items-end sm:items-center justify-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !exporting) setExportDialogOpen(false); }}>
          <div className="customer-export-modal-panel relative w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
            <div className="customer-export-modal-header flex items-start justify-between gap-4 px-5 pt-6 pb-5 sm:px-6">
              <div className="min-w-0">
                <div className="customer-export-modal-kicker"><FileDown size={14} /> EXPORT</div>
                <h3 className="customer-export-modal-title mt-2 text-xl font-semibold">เลือกช่วงเวลาที่ต้องการ</h3>
                <p className="customer-export-modal-page mt-2"><span>เพจ</span>{pages.find((p) => p.id === pageFilter)?.name || pageFilter}</p>
              </div>
              <button type="button" onClick={() => !exporting && setExportDialogOpen(false)} className="customer-export-modal-close" aria-label="ปิด"><X size={20} /></button>
            </div>
            <div className="customer-export-modal-body px-5 py-5 sm:px-6 space-y-4">
              {/* เลือกรูปแบบไฟล์ — ค่าเริ่มต้นเป็นรูปแบบชีตที่ทีมใช้สรุปอยู่ เพราะเป็นงานประจำ */}
              <div>
                <span className="customer-export-modal-label">รูปแบบไฟล์</span>
                <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    ["sheet", "ชีตสรุปรายชื่อลูกค้า (Excel)", "ลำดับ · ชื่อ · สถานะ · เลขบัญชีเทรด · ฝากเงิน · Add Indy · ช่องทาง ADS · วันที่ · หมายเหตุ + แดชบอร์ดสรุปรายวัน"],
                    ["raw", "คอลัมน์ดิบของระบบ (CSV)", "ชื่อ · เพจ · ไอดีเทรด · เบอร์ · อีเมล · TradingView · PSID · แหล่งที่มา"],
                  ].map(([val, title, hint]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setExportFormat(val)}
                      className={`rounded-xl border px-3 py-2.5 text-left transition ${
                        exportFormat === val
                          ? "border-brand-600 bg-brand-600/10"
                          : "border-[var(--line-strong)] hover:border-[var(--line-strong)] dark:border-night-border"
                      }`}
                    >
                      <div className="text-sm font-medium">{title}</div>
                      <div className="mt-0.5 text-[11px] leading-snug opacity-70">{hint}</div>
                    </button>
                  ))}
                </div>
              </div>
              <label className="customer-export-modal-label" htmlFor="customer-export-date-range">ช่วงเวลาของข้อมูล</label>
              <select id="customer-export-date-range" value={exportDateFilter} onChange={(e) => setExportDateFilter(e.target.value)} className="customer-export-modal-select w-full rounded-xl px-4 py-3.5 text-sm">
                <option value="">— เลือกช่วงเวลา —</option>
                <option value="all">ทุกช่วงเวลา</option>
                <option value="today">วันนี้</option><option value="yesterday">เมื่อวาน</option><option value="last3">3 วันล่าสุด</option>
                <option value="this_week">สัปดาห์นี้</option><option value="last_week">สัปดาห์ที่แล้ว</option>
                <option value="this_month">เดือนนี้</option><option value="last_month">เดือนที่แล้ว</option>
                <option value="this_year">ปีนี้</option><option value="last_year">ปีที่แล้ว</option>
                <option value="7">7 วันล่าสุด</option><option value="30">30 วันล่าสุด</option><option value="90">90 วันล่าสุด</option>
                <option value="custom">กำหนดเอง…</option>
              </select>
              {exportDateFilter === "custom" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="customer-export-modal-label">ตั้งแต่วันที่<input type="date" value={exportDateFrom} onChange={(e) => setExportDateFrom(e.target.value)} className="customer-export-modal-input mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm" /></label>
                  <label className="customer-export-modal-label">ถึงวันที่<input type="date" value={exportDateTo} onChange={(e) => setExportDateTo(e.target.value)} className="customer-export-modal-input mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm" /></label>
                </div>
              )}
              {exportDateFilter === "custom" && exportDateFrom && exportDateTo && exportDateFrom > exportDateTo && <p className="text-sm text-rose-400">วันที่เริ่มต้นต้องไม่อยู่หลังวันที่สิ้นสุด</p>}
              {!exportDateFilter && <p className="customer-export-modal-hint">เลือกช่วงเวลาที่ต้องการก่อน จึงจะดาวน์โหลดรายงานได้</p>}
            </div>
            <div className="customer-export-modal-footer flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 py-4 sm:px-6">
              <button type="button" onClick={() => setExportDialogOpen(false)} disabled={exporting} className="customer-export-modal-cancel rounded-xl px-4 py-2.5 text-sm font-medium">ยกเลิก</button>
              <button type="button" onClick={exportCsv} disabled={exporting || !hasCompleteDateRange(exportDateFilter, exportDateFrom, exportDateTo) || (exportDateFilter === "custom" && exportDateFrom > exportDateTo)} className="customer-export-modal-download inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold">
                {exporting ? <Loader2 className="animate-spin" size={16} /> : <FileDown size={16} />} ดาวน์โหลด{exportFormat === "sheet" ? " Excel" : " CSV"}
              </button>
            </div>
          </div>
        </div>
      )}

      <section className="cdb-list">
        {!reportPageId ? (
          <EmptyState icon={FileDown} title="ยังไม่ได้ดึงรายงาน" hint="เลือกเพจและช่วงเวลาด้านบน แล้วกด “ดึงรายงาน”" />
        ) : rows === null ? (
          <div className="p-6"><Spinner label="กำลังโหลดรายชื่อลูกค้า..." /></div>
        ) : total === 0 ? (
          <EmptyState icon={Search} title="ไม่พบลูกค้าตามเงื่อนไข" hint="ลองล้างคำค้น เปลี่ยนสถานะ หรือขยายช่วงเวลา" />
        ) : (
          <>
            {/* มือถือ: การ์ด (แบบหน้าแชท) — แตะเพื่อเปิดแผงแก้ข้อมูล */}
            <ul className="cdb-cards md:hidden">
              {pageRows.map((r) => (
                <li key={r.id}>
                  <button type="button" className="cdb-card" onClick={() => setDetailRow(r)}>
                    {avatarOf(r)}
                    <span className="cdb-card-body">
                      <span className="cdb-card-top">
                        <b className="cdb-card-name">{r.customer_name || "(ไม่มีชื่อ)"}</b>
                        {r.awaiting_reply && !r.blocked_at && <i className="chat-row-wait-dot" title="ยังไม่มีใครตอบ" />}
                        <span className="cdb-card-date">{shortDate(r.first_customer_message_at)}</span>
                      </span>
                      <span className="cdb-card-sub">
                        {statusPill(r)}
                        <span className="truncate">{r.trade_id ? `ไอดี ${r.trade_id}` : "ยังไม่มีไอดีเทรด"} · {srcOf(r) === "ad" ? "โฆษณา" : SOURCE_LABELS[srcOf(r)]}</span>
                      </span>
                    </span>
                    <ChevronRight size={18} className="cdb-card-chev" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>

            {/* จอคอม: ตาราง — ชื่อกดเปิดแชท · สถานะเปลี่ยนได้ในแถว · ช่องข้อมูลแก้ในที่ */}
            <div className="cdb-table-wrap hidden md:block">
              <table className="cdb-table">
                <colgroup>
                  <col style={{ width: "22%" }} /><col style={{ width: "12%" }} /><col style={{ width: "11%" }} /><col style={{ width: "11%" }} />
                  <col style={{ width: "14%" }} /><col style={{ width: "11%" }} /><col style={{ width: "10%" }} /><col style={{ width: "9%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <SortHead k="customer_name">ลูกค้า</SortHead>
                    <th className="px-3 py-2 font-medium">สถานะ</th>
                    <SortHead k="trade_id">ไอดีเทรด</SortHead>
                    <SortHead k="phone">เบอร์โทร</SortHead>
                    <SortHead k="email">อีเมล</SortHead>
                    <SortHead k="username">TradingView</SortHead>
                    <SortHead k="source">ที่มา</SortHead>
                    <SortHead k="first_customer_message_at">ทักครั้งแรก</SortHead>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r.id} className={r.blocked_at ? "is-blocked" : ""}>
                      <td>
                        <div className="cdb-cell-person">
                          {avatarOf(r, "is-sm")}
                          <div className="min-w-0 flex-1">
                            <div className="cdb-name-line">
                              <button type="button" onClick={() => onOpenChat?.(r.id, r.last_message_at)} title={`เปิดแชทของ ${r.customer_name || "ลูกค้า"}`} className="cdb-name">
                                {r.customer_name || "(ไม่มีชื่อ)"}
                              </button>
                              {r.awaiting_reply && !r.blocked_at && <i className="chat-row-wait-dot" title="ยังไม่มีใครตอบ" />}
                            </div>
                            <div className="cdb-name-sub" title={r.last_user_text || ""}>
                              {hasAddress(r.address) && <MapPin size={10} className="shrink-0" />}
                              <span className="truncate">{r.last_user_text || r.page_name || "-"}</span>
                            </div>
                          </div>
                          <button type="button" className="cdb-row-more" onClick={() => setDetailRow(r)} title="ดู/แก้ข้อมูลทั้งหมด" aria-label={`ข้อมูลของ ${r.customer_name || "ลูกค้า"}`}><Pencil size={14} /></button>
                        </div>
                      </td>
                      <td>{statusSelect(r)}</td>
                      <td><EditableCell row={r} field="trade_id" numeric onSaved={patchRow} /></td>
                      <td><EditableCell row={r} field="phone" numeric onSaved={patchRow} /></td>
                      <td><EditableCell row={r} field="email" onSaved={patchRow} /></td>
                      <td><EditableCell row={r} field="username" onSaved={patchRow} /></td>
                      <td>
                        {srcOf(r) === "ad"
                          ? <span className="cdb-src is-ad" title={`Ads ${adNameOf(r) || "โฆษณา"}${adIdOf(r) ? ` (ads id: ${adIdOf(r)})` : ""}`}>{adNameOf(r) || "โฆษณา"}</span>
                          : <span className="cdb-src">{SOURCE_LABELS[srcOf(r)]}</span>}
                      </td>
                      <td className="cdb-date" title={fmtTime(r.first_customer_message_at)}>{shortDate(r.first_customer_message_at) || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {totalPages > 1 && (
              <nav className="cdb-pager" aria-label="เลื่อนหน้า">
                <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={curPage <= 1}>ก่อนหน้า</button>
                <span>หน้า {curPage} / {totalPages}</span>
                <button type="button" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={curPage >= totalPages}>ถัดไป</button>
              </nav>
            )}
          </>
        )}
      </section>

      {importState && !importState.loading && (
        <CustomerImportModal
          state={importState}
          pageName={pages.find((item) => item.id === pageFilter)?.name || pageFilter}
          onClose={() => setImportState(null)}
          onApply={applyImport}
        />
      )}

      {detailRow && (
        <CustomerDetailModal
          row={detailRow}
          onClose={() => setDetailRow(null)}
          onOpenChat={onOpenChat}
          onStatus={(key) => changeStatus(detailRow, key)}
          statusBusy={statusBusy === detailRow.id}
          onSaved={(id, patch) => { patchRow(id, patch); setDetailRow((r) => (r?.id === id ? { ...r, ...patch } : r)); }}
        />
      )}

    </div>
  );
}

function CustomerImportModal({ state, pageName, onClose, onApply }) {
  const summary = state.preview?.summary || {};
  const matched = summary.matched || 0;
  const matchedRecords = summary.matched_records || 0;
  const fieldLabels = { trade_id: "ไอดีเทรด", phone: "เบอร์โทร", email: "อีเมล", username: "TradingView", stage: "สถานะ" };
  const statusView = {
    matched: ["พร้อมนำเข้า", "bg-emerald-100 text-emerald-700"],
    not_found: ["ไม่พบในแอป", "bg-amber-100 text-amber-700"],
    invalid: ["ข้อมูลไม่ครบ", "bg-[var(--ground)] text-[var(--ink-2)]"],
  };
  const result = state.result;
  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !state.applying) onClose(); }}>
      <div className="bg-[var(--surface)] w-full sm:max-w-4xl rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-hidden shadow-2xl flex flex-col">
        <div className="border-b border-[var(--line)] px-4 py-3 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-semibold text-[var(--ink)]">ตรวจสอบก่อน Import Excel</h3>
            <p className="text-xs text-[var(--ink-3)] truncate">{state.fileName} · ชีต {state.sheetName} · เพจ {pageName}</p>
          </div>
          <button onClick={onClose} disabled={state.applying} className="p-1 text-[var(--ink-3)] hover:text-[var(--ink-2)] disabled:opacity-40" aria-label="ปิด"><X size={20} /></button>
        </div>
        <div className="p-4 overflow-y-auto space-y-4">
          <div className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
            จับคู่ด้วยชื่อ Facebook เท่านั้น โดยตัดช่องว่างส่วนเกินและไม่สนตัวพิมพ์เล็กใหญ่ · ชื่อเดียวกันหลายแถวใน Excel จะถูกรวมเป็นลูกค้าคนเดียวและรวมไอดีเทรดทุกบัญชี · หากในแอปมีชื่อเดียวกันหลายแถว ระบบจะอัปเดตทุกแถว · ช่องว่างในไฟล์จะไม่ลบข้อมูลเดิม
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
            {[["แถว Excel", summary.total || 0, "bg-[var(--ground)] border-[var(--line)]", "text-[var(--ink-2)]"], ["ชื่อไม่ซ้ำ", summary.names || 0, "bg-blue-50 border-blue-200", "text-blue-700"], ["ชื่อที่พร้อม", matched, "bg-emerald-50 border-emerald-200", "text-emerald-700"], ["แถวในแอปที่จะอัปเดต", matchedRecords, "bg-violet-50 border-violet-200", "text-violet-700"], ["ไม่พบ/ไม่สมบูรณ์", (summary.not_found || 0) + (summary.invalid || 0), "bg-amber-50 border-amber-200", "text-amber-700"]].map(([label, value, cardClass, valueClass]) => (
              <div key={label} className={`rounded-xl border p-2 ${cardClass}`}><div className={`text-xl font-bold ${valueClass}`}>{value}</div><div className="text-[11px] text-[var(--ink-3)]">{label}</div></div>
            ))}
          </div>
          <div className="border border-[var(--line)] rounded-xl overflow-hidden">
            <div className="overflow-x-auto max-h-[45vh] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-[var(--ground)] text-[var(--ink-3)]"><tr><th className="px-3 py-2 text-left">แถว Excel</th><th className="px-3 py-2 text-left">ชื่อ Facebook</th><th className="px-3 py-2 text-left">บัญชีเทรด</th><th className="px-3 py-2 text-left">ช่องที่จะเขียนทับ</th><th className="px-3 py-2 text-left">แถวในแอป</th><th className="px-3 py-2 text-left">ผลจับคู่</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {(state.preview?.results || []).map((row, index) => {
                    const view = statusView[row.status] || [row.status, "bg-[var(--ground)] text-[var(--ink-2)]"];
                    return <tr key={`${row.row_number}-${index}`}><td className="px-3 py-2 text-[var(--ink-3)] whitespace-nowrap">{(row.row_numbers || [row.row_number]).filter(Boolean).join(", ") || "-"}</td><td className="px-3 py-2 text-[var(--ink)] font-medium">{row.customer_name || "(ไม่มีชื่อ)"}</td><td className="px-3 py-2 text-[var(--ink-2)] max-w-[220px] break-words">{(row.trade_ids || []).join(", ") || "—"}</td><td className="px-3 py-2 text-[var(--ink-2)]">{(row.fields || []).map((field) => fieldLabels[field] || field).join(", ") || "—"}</td><td className="px-3 py-2 text-[var(--ink-2)] text-center">{row.matched_count || "—"}</td><td className="px-3 py-2"><span className={`inline-flex rounded-full px-2 py-0.5 whitespace-nowrap ${view[1]}`} title={row.reason}>{view[0]}</span></td></tr>;
                  })}
                </tbody>
              </table>
            </div>
          </div>
          {result && <div className={`rounded-xl px-3 py-2 text-sm ${result.updated > 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{result.updated > 0 ? `นำเข้าสำเร็จ ${result.matched_names || matched} ชื่อ · อัปเดต ${result.updated} แถวในแอป · ข้าม ${result.skipped || 0} ชื่อ${result.errors?.length ? ` · ล้มเหลว ${result.errors.length} รายการ` : ""}` : `นำเข้าไม่สำเร็จ: ${result.error || result.errors?.[0]?.error || "ไม่มีรายการที่อัปเดต"}`}</div>}
        </div>
        <div className="border-t border-[var(--line)] p-4 flex items-center justify-end gap-2">
          <button onClick={onClose} disabled={state.applying} className="rounded-lg border border-[var(--line-strong)] px-4 py-2 text-sm text-[var(--ink-2)] disabled:opacity-40">{result?.updated > 0 ? "ปิด" : "ยกเลิก"}</button>
          {!result?.updated && <button onClick={onApply} disabled={!matched || state.applying} className="rounded-lg bg-emerald-700 text-white px-4 py-2 text-sm font-semibold hover:bg-emerald-500 disabled:opacity-40 flex items-center gap-2">{state.applying && <Loader2 size={15} className="animate-spin" />}ยืนยันอัปเดต {matchedRecords} แถว</button>}
        </div>
      </div>
    </div>
  );
}

// รายละเอียดลูกค้า 1 คน — ดูบทสนทนาที่ดึงมา + แก้สถานะ/ข้อมูลติดต่อได้
// แผงข้อมูลลูกค้า (รีดีไซน์ 14 ธ.ค. 69) — มือถือเป็นชีตจากล่าง · จอคอมเป็นกล่องกลางจอ
//   บนสุด = สถานะลูกค้า (ตั้งได้เฉพาะแชท BeSight/LINE OA) → ข้อมูลหลัก → ที่อยู่ → ระยะ Meta (ซ่อนในส่วนขั้นสูง)
function CustomerDetailModal({ row, onClose, onSaved, onOpenChat, onStatus, statusBusy = false }) {
  const [form, setForm] = useState({
    stage: row.stage || "new",
    trade_id: row.trade_id || "",
    phone: row.phone || "",
    email: row.email || "",
    username: row.username || "",
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pushResult, setPushResult] = useState(null);   // ผลส่งสถานะไป Meta (ทดสอบ)
  const fmt = (t) => { try { return new Date(t).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }); } catch { return t || "-"; } };
  const srcLabel = (row.source === "ad" ? "โฆษณา" : row.source === "organic" ? "ออร์แกนิก" : row.source === "instagram" ? "Instagram" : "ไม่ทราบ") + (row.entry_ad_id ? ` #${row.entry_ad_id}` : "");
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  async function save() {
    setSaving(true);
    const patch = {
      stage: form.stage, stage_manual: form.stage,
      trade_id: form.trade_id.trim() || null,
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      username: form.username.trim() || null,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase.from("chat_customers").update(patch).eq("id", row.id);
    setSaving(false);
    if (error) { alert("บันทึกไม่สำเร็จ: " + error.message); return; }
    setSaved(true); setTimeout(() => setSaved(false), 1500);
    // ระยะข้อมูลลูกค้าเปลี่ยน → ส่งขึ้น Meta ด้วย (ไม่บล็อกการบันทึก)
    if (form.stage !== row.stage_manual && form.stage !== row.stage) {
      pushLeadStageToMeta(row.id);
      pushStageLabelToMeta(row.id, form.stage);
    }
    onSaved?.(row.id, patch);
  }

  // ทดสอบส่งสถานะปัจจุบันไปติดเป็น Custom Label บน Meta (ราย 1 คน)
  async function pushToMeta() {
    setPushing(true); setPushResult(null);
    const { data, error } = await supabase.functions.invoke("meta-push-labels", { body: { id: row.id } });
    setPushing(false);
    if (error) { setPushResult({ ok: false, msg: await readFunctionErrorMessage(error) }); return; }
    if (!data?.ok) { setPushResult({ ok: false, msg: data?.error || "ส่งไม่สำเร็จ" }); return; }
    const r0 = data.results?.[0];
    if (r0?.skipped) {
      setPushResult({ ok: true, msg: `ข้าม — ลูกค้ามีป้าย "สร้างคอนเวอร์ชั่นแล้ว" อยู่แล้ว ไม่ดาวน์เกรดเป็น "${r0.label}"` });
    } else if (r0?.assigned) {
      setPushResult({ ok: true, msg: `ติดป้าย "${r0.label}" ให้ลูกค้าบน Meta สำเร็จ${r0.removed_others ? ` (แทนที่ป้ายสถานะเดิม ${r0.removed_others})` : ""}` });
    } else {
      const detail = r0?.error || (data.label_errors?.length ? data.label_errors.join(" · ") : "") || "ติดป้ายไม่สำเร็จ — เช็คสิทธิ์ token (pages_messaging)";
      setPushResult({ ok: false, msg: detail });
    }
  }

  const statusKey = leadStatusKey(row);
  const canStatus = canSetLeadStatus(row);
  const field = (k, label, props = {}) => (
    <label className="cdb-field">
      <span>{label}</span>
      <input value={form[k]} onChange={(e) => set(k, e.target.value)} {...props} />
    </label>
  );

  return (
    <div
      className="cdb-sheet-backdrop"
      onMouseDown={(e) => {
        // ปิดเฉพาะเมื่อเริ่มกดบนฉากหลังจริง ๆ (ลากเลือกข้อความแล้วปล่อยนอกกล่องต้องไม่ปิด)
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cdb-sheet" role="dialog" aria-modal="true" aria-label={`ข้อมูลของ ${row.customer_name || "ลูกค้า"}`} onClick={(e) => e.stopPropagation()}>
        <div className="cdb-sheet-grip" aria-hidden="true" />
        <header className="cdb-sheet-head">
          <span className="cdb-avatar is-lg" aria-hidden="true">
            <span>{(row.customer_name || "?").trim().slice(0, 1).toUpperCase()}</span>
            {row.profile_pic && <img src={row.profile_pic} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
          </span>
          <div className="min-w-0 flex-1">
            <h3>{row.customer_name || "(ไม่มีชื่อ)"}</h3>
            <p>{row.page_name || row.page_id} · {srcLabel}</p>
          </div>
          <button type="button" onClick={onClose} className="cdb-icon-btn" aria-label="ปิด"><X size={20} /></button>
        </header>

        <div className="cdb-sheet-body">
          <section>
            <div className="cdb-sec-label">สถานะลูกค้า{statusBusy && <Loader2 size={12} className="animate-spin" />}</div>
            {canStatus ? (
              <div className="lead-status-picker" role="radiogroup" aria-label="สถานะลูกค้า">
                {LEAD_INTEREST.map((l) => (
                  <button key={l.key} type="button" role="radio" aria-checked={statusKey === l.key} disabled={statusBusy}
                    onClick={() => onStatus?.(l.key)}
                    title={l.key === "spam" ? "บล็อกทันที ทั้งในระบบและในเพจ Facebook" : statusKey === l.key ? "กดอีกครั้งเพื่อล้าง" : `ตั้งเป็น "${l.label}"`}
                    className={`lead-status-btn lead-${l.key} ${statusKey === l.key ? "is-on" : ""}`}>
                    {l.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="cdb-muted">{leadInterestOf(statusKey)?.label || "ยังไม่ระบุ"} — ตั้งสถานะได้เฉพาะแชท BeSight / LINE OA BeSight</div>
            )}
            {statusKey === "spam" && <div className="cdb-muted mt-1.5">บล็อกไว้แล้ว — เลือกสถานะอื่นเพื่อปลดบล็อก (ทั้งในระบบและในเพจ Facebook)</div>}
          </section>

          <section>
            <div className="cdb-sec-label">ข้อมูลลูกค้า</div>
            <div className="cdb-fields">
              {field("trade_id", "ไอดีเทรด", { inputMode: "numeric" })}
              {field("phone", "เบอร์โทร", { inputMode: "tel" })}
              {field("email", "อีเมล", { inputMode: "email", type: "email" })}
              {field("username", "User TradingView")}
            </div>
            <div className="cdb-save-row">
              <button type="button" onClick={save} disabled={saving} className="cdb-btn is-primary">
                {saving ? <Loader2 className="animate-spin" size={15} /> : null} บันทึกข้อมูล
              </button>
              {saved && <span className="cdb-saved"><CheckCircle2 size={14} /> บันทึกแล้ว</span>}
              {onOpenChat && (
                <button type="button" onClick={() => { onClose(); onOpenChat(row.id, row.last_message_at); }} className="cdb-btn ml-auto">
                  <MessageSquare size={15} /> เปิดแชท
                </button>
              )}
            </div>
          </section>

          {/* ที่อยู่ลูกค้า — กล่องเดียวกับในหน้าตอบแชท บันทึกแยกปุ่ม */}
          <CustomerAddressBox row={row} onSaved={(patch) => onSaved?.(row.id, patch)} />

          {/* ระยะ Meta (Leads Center) + ทดสอบส่งป้าย — ใช้ไม่บ่อย ซ่อนไว้ */}
          <details className="cdb-advanced">
            <summary>ระยะ Meta และขั้นสูง</summary>
            <div className="space-y-3 pt-3">
              <label className="cdb-field">
                <span>ระยะ (Leads Center ของ Meta)</span>
                <select value={form.stage} onChange={(e) => set("stage", e.target.value)}>
                  {CHAT_STAGES.map((st) => <option key={st.key} value={st.key}>{st.label}</option>)}
                </select>
              </label>
              <div className="cdb-muted">เปลี่ยนระยะแล้วกด "บันทึกข้อมูล" — ส่งขึ้น Meta ให้อัตโนมัติ · ข้อความลูกค้า/รวม {row.user_message_count ?? 0}/{row.message_count ?? 0} · เฟสบุคไอดี {row.psid || "-"}</div>
              <div className="flex items-center gap-2 flex-wrap">
                <button type="button" onClick={pushToMeta} disabled={pushing || !row.psid} className="cdb-btn">
                  {pushing ? <Loader2 className="animate-spin" size={14} /> : <RefreshCw size={14} />} ทดสอบส่งป้ายไป Meta
                </button>
                {!row.psid && <span className="text-[11px] text-rose-500">ไม่มี PSID จึงส่งไม่ได้</span>}
              </div>
              {pushResult && <div className={`cdb-alert ${pushResult.ok ? "is-ok" : "is-error"}`}>{pushResult.msg}</div>}
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
