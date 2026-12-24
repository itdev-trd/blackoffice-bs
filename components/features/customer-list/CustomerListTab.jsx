"use client";

// รายชื่อลูกค้า — หน้าดูอย่างเดียว คอลัมน์ตรงกับชีตสรุปที่ทีมใช้อยู่
//
// ทำไมแยกจาก "จัดการลูกค้า": หน้านั้นเป็นเครื่องมือทำงาน (แก้ข้อมูล นำเข้า Excel เช็คไอดีเทรด
// ให้สิทธิ์ TradingView) ซึ่งมีปุ่มเยอะและกดผิดแล้วข้อมูลเปลี่ยน
// หน้านี้ตั้งใจให้เปิดดู/ส่งต่อ จึงไม่มีปุ่มที่เขียนข้อมูลเลย — เปิดผิดหน้าก็ไม่พัง
//
// สถานะอินดี้/วันเริ่ม/วันหมดอายุ อยู่คนละตาราง (tv_access) join ด้วย username ของ TradingView

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Search, FileDown, RefreshCw, ClipboardList, MessageSquare, UserRoundSearch } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { Button, Dialog, EmptyState, SectionTitle } from "@/components/ui";
import Spinner from "@/components/shared/Spinner";
import MiniChatWindow from "@/components/features/customer-list/MiniChatWindow";
import { LEAD_INTEREST, leadInterestOf } from "@/lib/constants/lead-interest";

// สถานะลูกค้า (14 ธ.ค. 69): ใช้ค่าที่แอดมินเลือกในแชท (lead_interest: เปิดบัญชี/สนใจ/ไม่สนใจ/สแปม) ก่อน
//   ยังไม่ได้เลือก → เดาจากระยะ (stage) แบบเดิม · บล็อกไว้ = สแปม
const SHEET_STATUS = {
  account_opened: "เปิดบัญชี",
  converted: "เปิดบัญชี",
  qualified: "สนใจ",
  new: "สนใจ",
  disqualified: "ไม่สนใจ",
};
const statusOf = (r) => {
  if (r.blocked_at) return "สแปม";
  const lv = leadInterestOf(r.lead_interest);
  if (lv) return lv.label;
  return SHEET_STATUS[r.stage_manual || r.stage] || "สนใจ";
};
const STATUS_CLASS = Object.fromEntries(LEAD_INTEREST.map((l) => [l.label, `lead-pill lead-${l.key}`]));

// วันที่ในรูปแบบ YYYY-MM-DD ตามเวลาไทย — ใช้เติมช่องวันที่จากปุ่มลัด
const thaiToday = (offsetDays = 0) => {
  const now = new Date(Date.now() + offsetDays * 86400000);
  return new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
};

const sheetDate = (t) => {
  if (!t) return "";
  try { const d = new Date(t); return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`; } catch { return ""; }
};

// ช่องนี้หมายถึง "ติดต่อกันทางไหน" — ไม่ใช่ ad/organic
const contactChannel = (r) => {
  const src = String(r.source || "");
  if (src === "line") return "LINE";
  if (src === "telegram") return "Telegram";
  if (src === "instagram") return "Instagram";
  if (src === "comment" || r.comment_is_ad) return "คอมเมนต์";
  if (src === "ad" || r.entry_ad_id) return `โฆษณา${r.entry_ad_name ? ` (${r.entry_ad_name})` : ""}`;
  return "Messenger";
};

const COLS = ["ลำดับ", "ชื่อ", "สถานะ", "เลขบัญชีเทรด", "อีเมล", "User TradingView", "สถานะอินดี้", "วันที่เริ่มใช้", "วันหมดอายุ", "ช่องทางการติดต่อ", "วันที่ติดต่อ"];

const DB_COLS = "id, customer_name, page_id, page_name, source, stage, stage_manual, trade_id, email, username, entry_ad_id, entry_ad_name, comment_is_ad, first_customer_message_at, lead_interest, blocked_at";

export default function CustomerListTab({ onOpenChat }) {
  const [pages, setPages] = useState([]);
  const [pageFilter, setPageFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState(null);
  const [tvByUser, setTvByUser] = useState(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // เพจใหญ่สุดมีลูกค้า 1,197 คน — เรนเดอร์พร้อมกันหมดทำให้หน้าหนักและเลื่อนหาอะไรไม่เจอ
  // แบ่งแสดงทีละ 50 · ตัวนับสรุปกับปุ่ม CSV ยังคิดจากผลลัพธ์ทั้งหมด ไม่ใช่แค่หน้าที่เห็น
  const PER_PAGE = 50;
  const [page, setPage] = useState(1);
  // ช่วงวันที่มีชั้นเดียว — อิง first_customer_message_at = "วันที่ทักเข้ามาครั้งแรก" ไม่ใช่แชทล่าสุด
  // (โจทย์คือแยกลูกค้าเก่า/ใหม่ ถ้าใช้แชทล่าสุด ลูกค้าเก่าที่เพิ่งทักกลับจะกลายเป็นลูกค้าใหม่)
  //
  // เดิมมีสองชั้น: ช่วงที่ "ดึงจากฐานข้อมูล" กับช่วงที่ "ย่อดูจากที่โหลดมาแล้ว" = ช่องวันที่ 4 ช่อง
  // ซึ่งต่างกันแค่เร็ว/ช้า ไม่ต่างกันที่ผลลัพธ์ คนใช้จึงไม่รู้ว่าควรกรอกช่องคู่ไหน
  // เพจใหญ่สุดมีลูกค้า ~1,200 คน = โหลดใหม่ 2 คำขอ เร็วพอที่จะไม่ต้องมีชั้นที่สอง
  // ห้องที่เปิดอ่านในหน้าต่างแชทเล็กมุมขวา (null = ไม่ได้เปิด)
  const [chatRow, setChatRow] = useState(null);
  const [detailRow, setDetailRow] = useState(null);
  const [rangeKey, setRangeKey] = useState("all");     // all | 7 | 30 | 90 | custom
  const [loadFrom, setLoadFrom] = useState("");
  const [loadTo, setLoadTo] = useState("");

  // page_lead_config เก็บแต่เพจ Facebook — บัญชี LINE OA ต้องดึงจากแชทจริง ไม่งั้นเลือกไม่ได้
  useEffect(() => {
    (async () => {
      const [fb, line] = await Promise.all([
        supabase.from("page_lead_config").select("page_id, page_name").order("page_name"),
        supabase.from("chat_customers").select("page_id, page_name").eq("source", "line").limit(500),
      ]);
      const seen = new Map();
      for (const p of fb.data || []) seen.set(String(p.page_id), p.page_name || p.page_id);
      for (const p of line.data || []) {
        const id = String(p.page_id || "");
        if (id && !seen.has(id)) seen.set(id, `${p.page_name || id} (LINE OA)`);
      }
      setPages([...seen].map(([id, name]) => ({ id, name })));
    })();
  }, []);

  const load = useCallback(async () => {
    if (!pageFilter) return;
    setLoading(true); setError("");
    try {
      // ดึงเป็นก้อนละ 1000 จนหมด — ตารางลูกค้าต่อเพจไม่ได้ใหญ่ถึงขั้นต้องแบ่งหน้าในจอ
      let all = [], from = 0;
      for (let guard = 0; guard < 50; guard++) {
        let query = supabase
          .from("chat_customers").select(DB_COLS)
          .eq("page_id", pageFilter);   // รวมที่บล็อก (สแปม) — ซ่อนไว้จนกว่าจะเลือกตัวกรอง "สแปม"
        // ระบุโซนเวลาไทยให้ชัด ไม่งั้นเบราว์เซอร์คนละโซนจะได้ขอบเขตวันไม่ตรงกัน
        if (loadFrom) query = query.gte("first_customer_message_at", `${loadFrom}T00:00:00+07:00`);
        if (loadTo) query = query.lte("first_customer_message_at", `${loadTo}T23:59:59+07:00`);
        const { data, error: e } = await query
          .order("first_customer_message_at", { ascending: false, nullsFirst: false })
          .range(from, from + 999);
        if (e) throw e;
        all = all.concat(data || []);
        if (!data || data.length < 1000) break;
        from += 1000;
      }
      const { data: tv } = await supabase.from("tv_access").select("username, status, tv_granted_at, expiration");
      const map = new Map();
      for (const t of tv || []) { const k = String(t.username || "").toLowerCase(); if (k) map.set(k, t); }
      setTvByUser(map);
      setRows(all);
    } catch (e) {
      setError(e?.message || String(e));
      setRows([]);
    } finally { setLoading(false); }
  }, [pageFilter, loadFrom, loadTo]);

  useEffect(() => { if (pageFilter) load(); }, [pageFilter, load]);
  // เปลี่ยนตัวกรอง/คำค้นแล้วต้องกลับหน้า 1 ไม่งั้นค้างอยู่หน้า 12 ที่ไม่มีข้อมูลแล้ว
  useEffect(() => { setPage(1); }, [pageFilter, statusFilter, q, loadFrom, loadTo]);

  // ช่วงวันกรองที่ฐานข้อมูลไปแล้ว (ในฟังก์ชัน load) ตรงนี้เหลือแค่สถานะกับคำค้น
  const view = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (rows || []).filter((r) => {
      const status = statusOf(r);
      if (statusFilter === "all" ? status === "สแปม" : status !== statusFilter) return false;
      if (!term) return true;
      return [r.customer_name, r.trade_id, r.email, r.username].some((v) => String(v || "").toLowerCase().includes(term));
    });
  }, [rows, q, statusFilter]);

  const counts = useMemo(() => {
    const c = { total: (rows || []).length, opened: 0, withTrade: 0 };
    for (const r of rows || []) {
      const st = statusOf(r);
      if (st === "สแปม") { c.total--; continue; }
      if (st === "เปิดบัญชี") c.opened++;
      if (r.trade_id) c.withTrade++;
    }
    return c;
  }, [rows]);

  const totalPages = Math.max(1, Math.ceil(view.length / PER_PAGE));
  const pageSafe = Math.min(page, totalPages);
  const start = (pageSafe - 1) * PER_PAGE;
  const pageRows = view.slice(start, start + PER_PAGE);

  const cellsOf = (r, i) => {
    const tv = tvByUser.get(String(r.username || "").toLowerCase());
    return [
      String(i + 1),
      r.customer_name || "",
      statusOf(r),
      r.trade_id || "",
      r.email || "",
      r.username || "",
      tv ? "เพิ่มแล้ว" : "",
      sheetDate(tv?.tv_granted_at),
      sheetDate(tv?.expiration),
      contactChannel(r),
      sheetDate(r.first_customer_message_at),
    ];
  };

  // รายการนี้คือข้อมูลโปรไฟล์ที่ทีมใช้ทำงานต่อจริง ๆ ไม่ใช่ metadata ของแชท
  // จึงใช้บอกได้ชัดว่า "มีข้อมูล" แค่ชื่อแชท หรือมีข้อมูลลูกค้าพร้อมทำงานแล้ว
  const detailsOf = (r) => {
    const tv = tvByUser.get(String(r.username || "").toLowerCase());
    return [
      ["เลขบัญชีเทรด", r.trade_id],
      ["อีเมล", r.email],
      ["User TradingView", r.username],
      ["สถานะอินดี้", tv ? "เพิ่มแล้ว" : ""],
      ["วันที่เริ่มใช้", sheetDate(tv?.tv_granted_at)],
      ["วันหมดอายุ", sheetDate(tv?.expiration)],
    ].filter(([, value]) => value);
  };

  function exportCsv() {
    const esc = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = [COLS.map(esc).join(","), ...view.map((r, i) => cellsOf(r, i).map(esc).join(","))].join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `รายชื่อลูกค้า_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <SectionTitle eyebrow="CUSTOMER DIRECTORY" title="รายชื่อลูกค้า" subtitle="รายชื่อ บัญชีเทรด และสถานะสิทธิ์ของลูกค้า" />

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        {/* ทั้งสองชั้นอิง "วันที่ทักเข้ามาครั้งแรก" — เขียนกำกับไว้ให้ชัด
            เพราะถ้าเข้าใจว่าเป็นแชทล่าสุด จะแปลผลลูกค้าเก่า/ใหม่ผิดทั้งหมด */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={pageFilter}
            onChange={(e) => setPageFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm min-w-[220px]"
          >
            <option value="">— เลือกเพจ / บัญชี —</option>
            {pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="all">สถานะ: ทั้งหมด (ไม่รวมสแปม)</option>
            {LEAD_INTEREST.map((l) => <option key={l.key} value={l.label}>{l.label}</option>)}
          </select>
          <div className="relative min-w-[220px] flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="ค้นหา ชื่อ / เลขบัญชี / อีเมล / TradingView"
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm"
            />
          </div>
          <button
            onClick={load}
            disabled={!pageFilter || loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium disabled:opacity-50"
          >
            {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} รีเฟรช
          </button>
          <button
            onClick={exportCsv}
            disabled={!view.length}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            <FileDown size={15} /> ดาวน์โหลด CSV
          </button>
        </div>

        {/* ช่วงวันที่: ปุ่มลัดเป็นตัวหลัก ช่องวันที่โผล่มาเฉพาะเมื่อกด "กำหนดเอง"
            เดิมเปิดมาเจอช่องวันที่ว่าง 4 ช่องพร้อมกัน ซึ่งงานประจำแทบไม่ได้ใช้เลย */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 p-3">
          <span className="text-[11px] font-medium text-slate-600">วันที่ลูกค้าทักเข้ามาครั้งแรก:</span>
          {[["all", "ทั้งหมด", null], ["7", "7 วัน", 7], ["30", "30 วัน", 30], ["90", "90 วัน", 90], ["custom", "กำหนดเอง", 0]].map(([key, lbl, days]) => (
            <button key={key}
              onClick={() => {
                setRangeKey(key);
                if (key === "all") { setLoadFrom(""); setLoadTo(""); }
                else if (key !== "custom") { setLoadFrom(thaiToday(-days)); setLoadTo(thaiToday(0)); }
              }}
              className={`rounded-full px-3 py-1 text-[12px] font-medium ${
                rangeKey === key ? "bg-brand-600 text-white" : "border border-slate-300 text-slate-600 hover:border-slate-400"}`}>
              {lbl}
            </button>
          ))}
          {rangeKey === "custom" && (
            <span className="flex flex-wrap items-center gap-1.5">
              <input type="date" value={loadFrom} onChange={(e) => setLoadFrom(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-[13px]" />
              <span className="text-slate-400">–</span>
              <input type="date" value={loadTo} onChange={(e) => setLoadTo(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-[13px]" />
            </span>
          )}
          <span className="text-[11px] text-slate-500">นับจากวันที่ทักครั้งแรก ไม่ใช่วันที่คุยล่าสุด — ใช้แยกลูกค้าเก่ากับลูกค้าใหม่</span>
        </div>

        {rows && rows.length > 0 && (
          <div className="flex flex-wrap gap-4 text-sm text-slate-600">
            <span>ทั้งหมด <b className="text-slate-900">{counts.total}</b> คน</span>
            <span>เปิดบัญชี <b className="text-emerald-700">{counts.opened}</b> คน</span>
            <span>มีเลขบัญชีเทรด <b className="text-slate-900">{counts.withTrade}</b> คน</span>
            {/* ต้องนับตัวกรองวันด้วย ไม่งั้นย่อดูช่วงวันแล้วบรรทัดนี้ยังบอกยอดเต็ม ทำให้เข้าใจผิด */}
            {q || statusFilter !== "all" ? <span>· แสดง <b className="text-slate-900">{view.length}</b> คนตามตัวกรอง</span> : null}
          </div>
        )}
        {error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">โหลดไม่สำเร็จ: {error}</div>}
      </div>

      <MiniChatWindow row={chatRow} onClose={() => setChatRow(null)} onOpenInInbox={onOpenChat} />

      <Dialog
        open={!!detailRow}
        title={detailRow?.customer_name || "ข้อมูลลูกค้า"}
        description={detailRow ? `${contactChannel(detailRow)} · ติดต่อ ${sheetDate(detailRow.first_customer_message_at) || "—"}` : ""}
        onClose={() => setDetailRow(null)}
        footer={<Button variant="secondary" onClick={() => setDetailRow(null)}>ปิด</Button>}
        className="customer-detail-dialog"
      >
        {detailRow && (() => {
          const details = detailsOf(detailRow);
          return details.length ? (
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {details.map(([label, value]) => (
                <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <dt className="text-[11px] font-medium text-slate-500">{label}</dt>
                  <dd className="mt-0.5 break-words text-sm font-semibold text-slate-800">{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
              <UserRoundSearch size={22} className="mx-auto text-slate-400" />
              <p className="mt-2 text-sm font-semibold text-slate-700">ยังไม่มีข้อมูลโปรไฟล์</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">ยังไม่พบเลขบัญชีเทรด อีเมล หรือ User TradingView ของลูกค้าคนนี้</p>
            </div>
          );
        })()}
      </Dialog>

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        {!pageFilter ? (
          <EmptyState icon={ClipboardList} title="เลือกเพจหรือบัญชีก่อน" hint="เลือกจากช่องด้านบน แล้วระบบจะโหลดรายชื่อลูกค้าให้" />
        ) : rows === null || loading ? (
          <div className="p-6"><Spinner label="กำลังโหลดรายชื่อ..." /></div>
        ) : view.length === 0 ? (
          <EmptyState icon={Search} title="ไม่พบรายชื่อ" hint="ลองล้างคำค้นหรือเปลี่ยนตัวกรองสถานะ" />
        ) : (
          <>
          {/* จอเล็ก: ตาราง 11 คอลัมน์เลื่อนซ้ายขวาอ่านยากมาก เปลี่ยนเป็นการ์ดต่อคนแทน
              จอ lg ขึ้นไปค่อยใช้ตาราง เพราะเทียบข้ามคนได้ง่ายกว่า */}
          <ul className="divide-y divide-slate-100 lg:hidden">
            {pageRows.map((r, i) => {
              const c = cellsOf(r, start + i);
              const detail = detailsOf(r);
              return (
                <li key={r.id} className="p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span className="text-[11px] tabular-nums text-slate-400">{c[0]}</span>
                        <button type="button" onClick={() => setChatRow(r)} title="ดูบทสนทนาของลูกค้าคนนี้"
                          className="break-words text-left font-medium text-brand-700 hover:underline">
                          {c[1] || "—"}
                        </button>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">{c[9]} · ติดต่อ {c[10] || "—"}</div>
                    </div>
                    <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_CLASS[c[2]] || "bg-slate-100 text-slate-600"}`}>{c[2]}</span>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <button type="button" onClick={() => setDetailRow(r)}
                      className={`inline-flex min-h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold ${detail.length ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                      <UserRoundSearch size={14} /> {detail.length ? `ดูข้อมูล · ${detail.length} รายการ` : "ดูข้อมูล · ยังไม่มี"}
                    </button>
                    <button type="button" onClick={() => setChatRow(r)}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-2.5 text-[11px] font-semibold text-brand-700">
                      <MessageSquare size={14} /> ดูแชท
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full min-w-[1050px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-[12px] text-slate-600">
                  {COLS.map((c) => <th key={c} className="whitespace-nowrap px-3 py-2.5 font-medium">{c}</th>)}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r, i) => {
                  const cells = cellsOf(r, start + i);
                  return (
                    <tr key={r.id} className={`border-b border-slate-100 hover:bg-slate-50/70 ${chatRow?.id === r.id ? "bg-brand-50/50" : ""}`}>
                      {cells.map((v, ci) => (
                        <td key={ci} className={`px-3 py-2.5 ${ci === 0 ? "tabular-nums text-slate-500" : "text-slate-700"} ${ci === 1 ? "font-medium text-slate-900" : ""}`}>
                          {ci === 1 ? (
                            /* ชื่อลูกค้าเป็นปุ่ม — กดแล้วเปิดหน้าต่างแชทเล็กมุมขวา ไม่ต้องออกจากตาราง */
                            <button type="button" onClick={() => setChatRow(r)} title="ดูบทสนทนาของลูกค้าคนนี้"
                              className="text-left font-medium text-brand-700 hover:underline">
                              {v || "—"}
                            </button>
                          ) : ci === 2 ? (
                            <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_CLASS[v] || "bg-slate-100 text-slate-600"}`}>{v}</span>
                          ) : v || <span className="text-slate-300">—</span>}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-3.5 py-3">
              <span className="text-[12px] text-slate-600">
                แสดง {start + 1}–{Math.min(start + PER_PAGE, view.length)} จาก {view.length} คน
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setPage((n) => Math.max(1, n - 1))}
                  disabled={pageSafe <= 1}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-[13px] font-medium disabled:opacity-40"
                >
                  ก่อนหน้า
                </button>
                <span className="px-1 text-[12px] tabular-nums text-slate-600">หน้า {pageSafe} / {totalPages}</span>
                <button
                  onClick={() => setPage((n) => Math.min(totalPages, n + 1))}
                  disabled={pageSafe >= totalPages}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-[13px] font-medium disabled:opacity-40"
                >
                  ถัดไป
                </button>
              </div>
            </div>
          )}
          </>
        )}
      </div>

      {rows && rows.length > 0 && tvByUser.size === 0 && (
        <p className="text-[12px] text-slate-500">
          หมายเหตุ: ช่อง “สถานะอินดี้ / วันที่เริ่มใช้ / วันหมดอายุ” ยังว่าง เพราะยังไม่มีข้อมูลสิทธิ์ TradingView ในระบบ — ซิงก์จากหน้า จัดการลูกค้า › TradingView ก่อน ค่าถึงจะขึ้น
        </p>
      )}
    </div>
  );
}
