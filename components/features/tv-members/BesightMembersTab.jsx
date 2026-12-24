"use client";

// จัดการสมาชิก Indicator ของแบรนด์เดียว (ค่าเริ่มต้น: BeSight) — ต่างจาก TvMembersTab.jsx ตรงที่
// หน้านี้โฟกัสแบรนด์เดียว โชว์ข้อมูลติดต่อ (เบอร์/ประเทศ/Telegram) และยอด Lot ที่เทรดจริงเทียบโควตาต่อรอบสิทธิ์
//
// "Lots" ดึงจาก broker (XM) ผ่าน edge function action "refresh_lots" (ปุ่ม "ตรวจ Lot ทุกคน")
// แล้ว cache ไว้ในตาราง tv_lot_usage เพราะ API คืนยอดทุกบัญชีมาทีเดียว ไม่ต้องยิงรายคน
// ช่วงที่นับตั้งต้นเป็น "เดือนปฏิทิน" (ใช้ปิดยอดกันเป็นเดือน) สลับเป็นรอบเดือนรายคน/เลือกวันเองได้
// ส่วนหน้ารายละเอียดรายคน (กดที่ชื่อ) ตั้งต้นเป็นรอบเดือนของคนนั้นและเลือกช่วงแยกได้อีกที
// แต่ยอดของรอบที่ยังไม่หมดอายุเดินทุกวัน แคชค้างข้ามวันก็ไม่ตรงกับที่ลูกค้าเห็นในแอป BeSight แล้ว
// (เคสจริง: แคช 0.60 ตอนดึกวันที่ 17 ก.ย. ขณะที่ broker เดินไปถึง 0.74) หน้านี้จึงตรวจสดให้เอง
// เมื่อค่าที่แคชเก่าเกิน LOT_STALE_MS และโชว์เวลาที่ตรวจล่าสุดไว้ข้างปุ่มเสมอ

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { hasFullData } from "@/lib/constants/roles";
import { readFunctionErrorMessage } from "@/lib/utils/errors";
import { logActivity } from "@/lib/utils/activity";
import { beToCe } from "@/lib/utils/date";
import { normalizeCountry } from "@/lib/constants/countries";
import CountryPicker from "@/components/shared/CountryPicker";
import { TradeIdChecker } from "@/components/features/customerdb/CustomerDatabaseTab";
import {
  SectionTitle, StatCard, Button, Card, Dialog, SearchInput, FilterPill, Field, Input, Select, EmptyState,
} from "@/components/ui";
import {
  Gauge, CheckCircle2, XCircle, Plus, Download, RefreshCw, Loader2, Pencil, Trash2, ChevronLeft, ChevronRight, ListTree, PartyPopper, PackagePlus,
} from "lucide-react";

// Plan ของสมาชิก — เลื่อนขั้นตามยอด Lot ที่เทรดได้ในแต่ละรอบอายุ
//   new     ทดลองใช้ 1 เดือน · ครบโควตา = ต่ออายุ + ขึ้นเป็น free
//   free    ผ่านทดลองแล้ว · ครบโควตาติดกัน 3 รอบ = ขึ้นเป็น premium
//   premium ตกโควตาเมื่อไหร่ = ไม่ต่ออายุ และลดกลับเป็น free
const MEMBER_TYPES = [["new", "ลูกค้าใหม่"], ["renew", "ต่ออายุ"], ["free", "Free"], ["premium", "Premium"], ["paid", "ซื้อ"]];
// ลูกค้าซื้อ (paid) โชว์รอบที่ซื้อด้วย เช่น "ซื้อ · รายเดือน" — ตรงกับ tv_access.billing_cycle
const BILLING_CYCLE_LABEL = { monthly: "รายเดือน", yearly: "รายปี", lifetime: "ตลอดชีพ" };
const memberTypeLabel = (v, cycle) => {
  const base = MEMBER_TYPES.find(([key]) => key === v)?.[1] || "—";
  return v === "paid" && BILLING_CYCLE_LABEL[cycle] ? `${base} · ${BILLING_CYCLE_LABEL[cycle]}` : base;
};
const PLAN_TONE = {
  new: "border-sky-200 bg-sky-50 text-sky-700",
  renew: "border-emerald-200 bg-emerald-50 text-emerald-700",
  free: "border-slate-200 bg-slate-50 text-slate-600",
  premium: "border-amber-200 bg-amber-50 text-amber-700",
  paid: "border-purple-200 bg-purple-50 text-purple-700",
};
const CONTACT_CHANNELS = [["facebook", "Facebook"], ["line", "LINE"], ["instagram", "Instagram"], ["telegram", "Telegram"], ["tiktok", "TikTok"], ["youtube", "YouTube"]];
const channelLabel = (v) => CONTACT_CHANNELS.find(([key]) => key === v)?.[1] || "—";
// broker ของบัญชีเทรด — XM คือค่าหลัก (ข้อมูลเก่าทั้งหมดเป็น XM) · Exness เป็นตัวเลือกรอง
const BROKERS = ["XM", "Exness"];

// สถานะสิทธิ์ที่แอดมินต้องเห็น — ต่างจาก TvMembersTab ตรงชื่อป้ายให้ตรงกับหน้านี้ ("ไม่มีสิทธิ์" แทน "หมดอายุ/error" รวมกัน)
function statusInfo(a) {
  if (a.status === "active") return { label: "มีสิทธิ์", tone: "text-emerald-700 bg-emerald-50 border-emerald-200" };
  if (a.status === "revoked") return { label: "ถอนสิทธิ์แล้ว", tone: "text-slate-500 bg-slate-100 border-slate-200" };
  if (a.status === "expired") return { label: "หมดอายุ", tone: "text-amber-700 bg-amber-50 border-amber-200" };
  return { label: "ไม่มีสิทธิ์", tone: "text-rose-700 bg-rose-50 border-rose-200" };
}

// สมาชิกคนหนึ่งอาจมีหลายแถวใน tv_access (หนึ่งแถวต่ออินดิเคเตอร์หนึ่งตัว) — ตารางเดิม
// โชว์ทีละแถวทำให้คนเดียวโผล่ซ้ำหลายบรรทัด (ชื่อ/เบอร์/อีเมลซ้ำกันทุกแถว) ดูเหมือน UI ค้าง/ซ้อนกัน
// จัดกลุ่มตาม username ให้เหลือ "หนึ่งคนหนึ่งแถว" แล้วเลือกแถว "หลัก" มาโชว์ในตาราง
// ถ้ามีมากกว่า 1 อินดิเคเตอร์ กดเข้าไปดูรายละเอียดเพิ่มเติมได้ (ดู detailMember ด้านล่าง)
function pickPrimaryIndicator(indicatorRows) {
  const active = indicatorRows.filter((r) => r.status === "active");
  const pool = active.length ? active : indicatorRows;
  return [...pool].sort((a, b) => {
    const ea = a.expiration ? new Date(a.expiration).getTime() : Infinity; // ตลอดชีพ (ไม่มีวันหมดอายุ) ถือว่าไกลสุด
    const eb = b.expiration ? new Date(b.expiration).getTime() : Infinity;
    return eb - ea;
  })[0];
}
function earliestOf(indicatorRows, field) {
  let min = Infinity;
  for (const r of indicatorRows) {
    if (!r[field]) continue;
    const t = new Date(r[field]).getTime();
    if (t < min) min = t;
  }
  return Number.isFinite(min) ? new Date(min).toISOString() : null;
}

// วันที่ตามเวลาไทย — broker คิดยอดเป็นวันปฏิทิน ไม่ใช่ UTC
const thDay = (ts) => {
  if (!ts) return "";
  const t = new Date(ts).getTime();
  return Number.isFinite(t) ? new Date(t + 7 * 3600 * 1000).toISOString().slice(0, 10) : "";
};
const thNow = () => new Date(Date.now() + 7 * 3600 * 1000);
const thMonthStart = () => { const n = thNow(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1)).toISOString().slice(0, 10); };
const thMonthEnd = () => { const n = thNow(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 0)).toISOString().slice(0, 10); };
const dayLabel = (d) => (d ? new Date(`${d}T00:00:00+07:00`).toLocaleDateString("th-TH", { day: "2-digit", month: "2-digit", year: "2-digit" }) : "—");

// บวก/ลบเดือนแบบหนีบวันสิ้นเดือน (31 ม.ค. +1 เดือน = 28 ก.พ.)
const addMonthsDay = (ymd, k) => {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + k, 1));
  const lastDay = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d, lastDay))).toISOString().slice(0, 10);
};

// รอบที่ใช้นับ Lot = "รอบเดือน" ของสมาชิกคนนั้น ไม่ใช่เดือนปฏิทิน
// ได้สิทธิ์ 10 ก.พ. → นับ 10 ก.พ.–10 มี.ค. · ต่ออายุถึง 10 เม.ย. → นับ 10 มี.ค.–10 เม.ย.
// (ต้องตรงกับ lotCycleOf ใน edge function เป๊ะ ๆ ไม่งั้นอ่านแคชไม่เจอ)
function lotCycleOf(grantDay, expiryDay, today) {
  let start, end;
  if (!expiryDay) {                                  // ตลอดชีพ — ยึดวันที่ได้สิทธิ์เป็นหมุด
    start = grantDay;
    for (let i = 0; i < 240 && addMonthsDay(start, 1) <= today; i++) start = addMonthsDay(start, 1);
    end = addMonthsDay(start, 1);
  } else if (expiryDay <= today) {                   // หมดอายุแล้ว — รอบสุดท้ายก่อนหมดอายุ
    start = addMonthsDay(expiryDay, -1);
    end = expiryDay;
  } else {                                           // ถอยจากวันหมดอายุจนได้รอบที่ครอบวันนี้
    let i = 1;
    start = addMonthsDay(expiryDay, -1);
    while (start > today && i < 240) { i++; start = addMonthsDay(expiryDay, -i); }
    end = addMonthsDay(expiryDay, -(i - 1));
  }
  if (start < grantDay) start = grantDay;
  if (end <= start) end = addMonthsDay(start, 1);
  return { start, end };
}

// ช่วงที่แอดมินเลือกให้นับ — ตารางหลักตั้งต้นที่ "เดือนปฏิทิน" เพราะใช้ปิดยอดกันเป็นเดือน
// ส่วนรอบเดือนของแต่ละคน (นับจากวันที่ได้สิทธิ์/ต่ออายุ) ยังเลือกได้ และเป็นค่าตั้งต้นในหน้ารายละเอียดรายคน
const LOT_MODES = [["this_month", "เดือนนี้ (ปฏิทิน)"], ["last_month", "เดือนก่อน"], ["cycle", "รอบเดือนของแต่ละคน"], ["custom", "เลือกวันเอง"]];
function fixedLotRange(mode, custom) {
  const n = thNow();
  const y = n.getUTCFullYear(), m = n.getUTCMonth();
  const monthRange = (k) => ({
    start: new Date(Date.UTC(y, m + k, 1)).toISOString().slice(0, 10),
    end: new Date(Date.UTC(y, m + k + 1, 0)).toISOString().slice(0, 10),
  });
  if (mode === "this_month") return monthRange(0);
  if (mode === "last_month") return monthRange(-1);
  if (mode === "custom" && custom?.start && custom?.end && custom.end >= custom.start) return { start: custom.start, end: custom.end };
  return null;
}
function lotPeriodOf(indicatorRows, mode = "cycle", custom = null) {
  const fixed = fixedLotRange(mode, custom);
  if (fixed) return fixed;
  let grant = "", expiry = null, lifetime = false;
  for (const r of indicatorRows) {
    const g = thDay(r.granted_at) || thDay(r.created_at);
    if (g && (!grant || g < grant)) grant = g;
    const e = thDay(r.expiration);
    if (!e) lifetime = true;                          // มีใบตลอดชีพ = ถือว่าตลอดชีพ
    else if (!expiry || e > expiry) expiry = e;
  }
  if (!grant) grant = thMonthStart();
  return lotCycleOf(grant, lifetime ? null : expiry, thDay(new Date()));
}
const lotKeyOf = (m) => `${String(m.trade_id || "").trim()}|${m.lot_period.start}|${m.lot_period.end}`;

// แถวข้อมูล "หัวข้อ — ค่า" ในกล่องรายละเอียดสมาชิก
function InfoRow({ label, value, valueClass = "" }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 border-b border-slate-100 last:border-0">
      <span className="text-xs text-slate-500 shrink-0">{label}</span>
      <span className={`text-xs text-right break-all ${valueClass || "text-slate-800"}`}>{value || value === 0 ? value : "—"}</span>
    </div>
  );
}

// ช่วงที่ใช้นับ Lot ในหน้ารายละเอียดรายคน — ตั้งต้นที่ "รอบเดือนของสมาชิก" (นับจากวันที่ได้สิทธิ์/ต่ออายุ)
const DETAIL_LOT_MODES = [["cycle", "รอบเดือนของสมาชิก"], ["this_month", "เดือนนี้ (ปฏิทิน)"], ["last_month", "เดือนก่อน"], ["custom", "เลือกวันเอง"]];

const PAGE_SIZE = 10;
// ยอด Lot ที่แคชไว้เกินเท่านี้ถือว่าเก่า — ตรวจสดให้ใหม่ตอนเปิดหน้า
const LOT_STALE_MS = 30 * 60 * 1000;
const emptyForm = { username: "", display_name: "", email: "", trade_id: "", phone: "", country: "", telegram: "", contact_channel: "", member_type: "new", broker: "XM", pine_id: "", days: 30, lifetime: false };

export default function BesightMembersTab({ active = true }) {
  const [brands, setBrands] = useState([]);
  const [brandId, setBrandId] = useState(null);
  const [scripts, setScripts] = useState([]);
  const [rows, setRows] = useState([]);
  const [lotUsage, setLotUsage] = useState(new Map()); // trade_id -> { lots, excluded_lots, campaign_name, fetched_at }
  const [lotCacheReady, setLotCacheReady] = useState(false);
  const [lotMode, setLotMode] = useState("this_month");     // ช่วงที่แอดมินเลือกให้นับ Lot (ตั้งต้น = เดือนปฏิทิน)
  const [lotCustom, setLotCustom] = useState({ start: "", end: "" });
  const [loading, setLoading] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [q, setQ] = useState("");
  const [memberTypeFilter, setMemberTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [quotaDraft, setQuotaDraft] = useState("");
  const [savingQuota, setSavingQuota] = useState(false);
  const [refreshingLots, setRefreshingLots] = useState(false);
  const [lotMsg, setLotMsg] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [editMember, setEditMember] = useState(null);   // สมาชิก (ไม่ใช่แถวเดียว) ที่กำลังแก้ข้อมูลร่วม
  const [editForm, setEditForm] = useState(emptyForm);
  const [editSaving, setEditSaving] = useState(false);
  const [busyRow, setBusyRow] = useState(null);
  const [detailMember, setDetailMember] = useState(null);   // สมาชิกที่กำลังดูรายละเอียด (ครบทุกอินดิเคเตอร์)
  const [lotHistory, setLotHistory] = useState(null);       // { loading } | { months: [...] } | { error }
  const [detailRange, setDetailRange] = useState({ mode: "cycle", start: "", end: "" });   // ช่วงที่เลือกดูในกล่องรายละเอียด
  const [detailLot, setDetailLot] = useState(null);         // { loading } | { lots, excluded_lots, fetched_at } | { error }
  const [quotaMemberDraft, setQuotaMemberDraft] = useState("");   // โควตาเฉพาะรายที่กำลังแก้
  const [quotaMemberSaving, setQuotaMemberSaving] = useState(false);
  const [extendBusy, setExtendBusy] = useState(null);       // id ของใบสิทธิ์ที่กำลังต่ออายุ
  const [grantSuccess, setGrantSuccess] = useState(null);   // { username, script } — popup ยืนยันตอนเพิ่มสมาชิกสำเร็จ

  const brand = brands.find((b) => b.id === brandId) || null;

  async function load() {
    setLoading(true);
    const [{ data: br }, { data: u }] = await Promise.all([
      supabase.from("tv_brands").select("id, name, show_in_manager, active, lot_quota_per_month").order("created_at"),
      supabase.auth.getUser(),
    ]);
    const visible = (br || []).filter((b) => b.show_in_manager !== false);
    setBrands(visible);
    setBrandId((cur) => (cur && visible.some((b) => b.id === cur)) ? cur : (visible[0]?.id ?? null));
    const email = u?.user?.email;
    if (email) {
      const { data: p } = await supabase.from("user_permissions").select("role").eq("email", email).maybeSingle();
      setIsAdmin(hasFullData(p?.role));
    }
    setLoading(false);
  }
  useEffect(() => { if (active) load(); /* eslint-disable-next-line */ }, [active]);

  async function loadMembers() {
    if (!brandId) { setRows([]); setScripts([]); return; }
    // tv_access ต้องแบ่งหน้าเอง — ทะลุ 1000 แถวแล้วสมาชิกท้าย ๆ จะหายเงียบ ๆ (ตอนนี้ 884 แถว)
    const [{ data: sc }, ac] = await Promise.all([
      supabase.from("tv_scripts").select("pine_id, name, created_at, retired").eq("brand_id", brandId).order("sort_order", { nullsFirst: false }).order("name"),
      (async () => {
        const all = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase.from("tv_access").select("*").eq("brand_id", brandId)
            .order("granted_at", { ascending: false }).order("id").range(from, from + 999);
          if (error || !data?.length) break;
          all.push(...data);
          if (data.length < 1000) break;
        }
        return all;
      })(),
    ]);
    setScripts(sc || []);
    setRows(ac || []);
    // แคช Lot คนละช่วงกันแล้ว (รอบสิทธิ์ของใครของมัน) จึงดึงแถวของรอบที่ยังเกี่ยวข้องมาจับคู่เอง
    // ไม่กรองด้วย .in(trade_id) เพราะสมาชิกหลายร้อยคนจะทำให้ URL ยาวเกิน — กรองด้วยวันสิ้นสุดรอบพอ
    // และต้องแบ่งหน้าเอง เพราะ PostgREST คืนสูงสุด 1000 แถวต่อครั้ง (สมาชิก × รอบย้อนหลังเกินได้ง่าย)
    let earliest = fixedLotRange(lotMode, lotCustom)?.start || thMonthStart();
    for (const r of ac || []) {
      const s0 = thDay(r.granted_at) || thDay(r.created_at);
      if (s0 && s0 < earliest) earliest = s0;
    }
    const lu = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("tv_lot_usage")
        .select("trade_id, period_start, period_end, lots, excluded_lots, campaign_name, fetched_at")
        .gte("period_end", earliest).order("id").range(from, from + 999);
      if (error || !data?.length) break;
      lu.push(...data);
      if (data.length < 1000) break;
    }
    setLotUsage(new Map(lu.map((r) => [`${r.trade_id}|${r.period_start}|${r.period_end}`, r])));
    setLotCacheReady(true);
  }
  useEffect(() => { setLotCacheReady(false); loadMembers(); setPage(1); /* eslint-disable-next-line */ }, [brandId]);
  // เปลี่ยนช่วงที่เลือกให้นับ = อ่านแคชของช่วงใหม่ (ถ้าไม่มีก็จะตรวจสดให้เองด้านล่าง)
  useEffect(() => {
    if (!brandId) return;
    setLotCacheReady(false);
    loadMembers();
    // eslint-disable-next-line
  }, [lotMode, lotCustom.start, lotCustom.end]);
  useEffect(() => {
    if (!brandId) return;
    const ch = supabase.channel(`besight-members-${brandId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tv_access", filter: `brand_id=eq.${brandId}` }, () => loadMembers())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line
  }, [brandId]);

  useEffect(() => { setQuotaDraft(brand ? String(brand.lot_quota_per_month ?? 3) : ""); }, [brand?.id, brand?.lot_quota_per_month]);

  // ประวัติ Lot ย้อนหลัง 5 เดือนของสมาชิกที่เปิดดูอยู่ — ดึงสดจาก broker ทีละเดือน (แล้ว backend cache ให้เอง)
  // ไม่โหลดล่วงหน้าทั้งตาราง เพราะต้องยิง broker แยกรายคน ถ้าโหลดทุกคนพร้อมกันจะช้าและโดน rate limit
  useEffect(() => {
    const tradeId = detailMember?.trade_id;
    if (!detailMember) { setLotHistory(null); return; }
    if (!tradeId) { setLotHistory({ months: [] }); return; }
    let stop = false;
    setLotHistory({ loading: true });
    (async () => {
      const { data, error } = await supabase.functions.invoke("tradingview", { body: { action: "lot_history", trade_id: tradeId, months: 5 } });
      if (stop) return;
      if (error || !data?.ok) { setLotHistory({ error: data?.error || (await readFunctionErrorMessage(error)) || "ดึงประวัติ Lot ไม่สำเร็จ" }); return; }
      setLotHistory({ months: data.months || [] });
    })();
    return () => { stop = true; };
  }, [detailMember?.key, detailMember?.trade_id]);

  // เปิดกล่องรายละเอียด — รีเซ็ตช่วงที่เลือกกับช่องโควตาให้ตรงกับคนที่กดทุกครั้ง
  // ---- อัปเดตอินดิเคเตอร์รายคน: ให้สคริปต์ใหม่กับคนที่ตกหล่นจากการให้สิทธิ์ย้อนหลัง ----
  // ใช้ action backfill_script ตัวเดียวกับหน้าตั้งค่า TV (กติกาวันหมดอายุเดียวกัน) แต่จำกัดเฉพาะคนนี้
  const [indi, setIndi] = useState(null);   // { member, target, preview, choice, busy, result, error }
  const indiBody = (st, extra) => ({
    action: "backfill_script", target_pine: st.target, mode: "any", usernames: [st.member.username],
    source_pines: scripts.filter((x) => x.pine_id !== st.target).map((x) => x.pine_id),
    decide_default: st.choice, ...extra,
  });
  async function indiCheck(st) {
    setIndi({ ...st, preview: null, result: null, error: "", busy: true });
    const { data, error } = await supabase.functions.invoke("tradingview", { body: indiBody(st, { dry_run: true }) });
    if (error || !data?.ok) { setIndi({ ...st, busy: false, error: data?.error || (error ? await readFunctionErrorMessage(error) : "") || "ตรวจไม่สำเร็จ" }); return; }
    setIndi({ ...st, busy: false, preview: data, result: null, error: "" });
  }
  function openIndi(m) {
    const have = new Set(m.indicators.map((x) => x.pine_id));
    // ค่าเริ่มต้น: สคริปต์ใหม่สุดที่คนนี้ยังไม่มี (ถ้ามีครบทุกตัวแล้ว ใช้ตัวใหม่สุดไว้ตรวจซ้ำ)
    const byNewest = scripts.filter((x) => !x.retired).sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    const target = (byNewest.find((x) => !have.has(x.pine_id)) || byNewest[0])?.pine_id;
    if (!target) return;
    indiCheck({ member: m, target, choice: "month" });
  }
  async function indiRun() {
    const st = indi;
    if (!st?.preview?.pending) return;
    setIndi({ ...st, busy: true, error: "" });
    const { data, error } = await supabase.functions.invoke("tradingview", { body: indiBody(st, { batch: 5 }) });
    if (error || !data?.ok || (data.failed || []).length) {
      setIndi({ ...st, busy: false, error: data?.failed?.[0]?.error || data?.error || (error ? await readFunctionErrorMessage(error) : "") || "ให้สิทธิ์ไม่สำเร็จ" });
      return;
    }
    setIndi({ ...st, busy: false, result: data });
    logActivity("tv_backfill_one", { username: st.member.username, pine_id: st.target, granted: data.granted });
    loadMembers();
  }

  function openDetail(m) {
    setDetailMember(m);
    setDetailRange({ mode: "cycle", start: "", end: "" });
    setQuotaMemberDraft(m?.lot_quota_override ? String(m.lot_quota_override) : "");
    setDetailLot(null);
  }

  const quota = Number(brand?.lot_quota_per_month) || 0;
  // โควตาของสมาชิกคนนั้น = ค่าเฉพาะรายถ้าตั้งไว้ ไม่งั้นใช้ค่ากลางของแบรนด์
  const quotaOf = (m) => {
    const override = Number(m?.lot_quota_override);
    return Number.isFinite(override) && override > 0 ? override : quota;
  };
  const scriptName = (pineId) => scripts.find((s) => s.pine_id === pineId)?.name || pineId;
  const lotInfoOf = (m) => (m?.trade_id ? lotUsage.get(lotKeyOf(m)) || null : null);
  const lotsOf = (m) => Number(lotInfoOf(m)?.lots ?? 0) || 0;
  const excludedLotsOf = (m) => Number(lotInfoOf(m)?.excluded_lots ?? 0) || 0;

  // ช่วงที่กล่องรายละเอียดกำลังนับอยู่ (คิดด้วยกติกาเดียวกับตารางหลัก แค่เลือกแยกของใครของมันได้)
  const detailPeriod = useMemo(() => {
    if (!detailMember) return null;
    if (detailRange.mode === "custom" && !fixedLotRange("custom", detailRange)) return null;   // ยังกรอกวันไม่ครบ
    return lotPeriodOf(detailMember.indicators, detailRange.mode, detailRange);
    // eslint-disable-next-line
  }, [detailMember, detailRange.mode, detailRange.start, detailRange.end]);

  // ยอด Lot ของช่วงที่เลือก — ยิง broker เฉพาะ trade_id เดียว จึงดึงสดได้ทุกครั้งที่เปลี่ยนช่วง
  useEffect(() => {
    if (!detailMember) { setDetailLot(null); return; }
    if (!detailMember.trade_id) { setDetailLot({ error: "ยังไม่มี Trade ID — ดูยอด Lot ไม่ได้" }); return; }
    if (!detailPeriod) { setDetailLot({ error: "เลือกวันเริ่มและวันสิ้นสุดให้ครบก่อน" }); return; }
    let stop = false;
    setDetailLot({ loading: true });
    (async () => {
      const { data, error } = await supabase.functions.invoke("tradingview", { body: {
        action: "lot_range", trade_id: detailMember.trade_id, period_start: detailPeriod.start, period_end: detailPeriod.end,
      } });
      if (stop) return;
      if (error || !data?.ok) { setDetailLot({ error: data?.error || (await readFunctionErrorMessage(error)) || "ดึงยอด Lot ไม่สำเร็จ" }); return; }
      setDetailLot(data);
    })();
    return () => { stop = true; };
    // eslint-disable-next-line
  }, [detailMember?.key, detailMember?.trade_id, detailPeriod?.start, detailPeriod?.end]);

  // โควตาเฉพาะราย — เขียนลงทุกใบสิทธิ์ของคนนั้น (โควตาเป็นของ "คน" ไม่ใช่ของใบ)
  async function saveMemberQuota() {
    if (!detailMember) return;
    const raw = quotaMemberDraft.trim();
    if (raw && !(Number(raw) > 0)) { alert("โควตาต้องเป็นตัวเลขมากกว่า 0 (เว้นว่าง = ใช้ค่ากลางของแบรนด์)"); return; }
    setQuotaMemberSaving(true);
    const { data, error } = await supabase.functions.invoke("tradingview", { body: {
      action: "set_lot_quota", username: detailMember.username, brand_id: brandId, lot_quota: raw === "" ? null : Number(raw),
    } });
    setQuotaMemberSaving(false);
    if (error || !data?.ok) { alert(data?.error || (await readFunctionErrorMessage(error)) || "บันทึกโควตาไม่สำเร็จ"); return; }
    setDetailMember((cur) => (cur ? { ...cur, lot_quota_override: data.lot_quota_override } : cur));
    logActivity("set_member_lot_quota", { username: detailMember.username, lot_quota: data.lot_quota_override });
    loadMembers();
  }

  // ต่ออายุใบสิทธิ์เดียวจากกล่องรายละเอียด — นับต่อจากวันหมดอายุเดิมที่ยังไม่ถึง (edge function คิดให้)
  async function extendIndicator(r, days = 30) {
    setExtendBusy(r.id);
    const { data, error } = await supabase.functions.invoke("tradingview", { body: {
      action: "grant", renew: true, member_type: "renew", username: r.username, pine_ids: [r.pine_id], lifetime: false, days,
    } });
    setExtendBusy(null);
    if (error || !data?.ok) { alert(data?.error || (await readFunctionErrorMessage(error)) || "ต่ออายุไม่สำเร็จ"); return; }
    const newExp = data.results?.find((x) => x.ok)?.expiration || null;
    setDetailMember((cur) => (cur ? { ...cur, indicators: cur.indicators.map((x) => (x.id === r.id ? { ...x, expiration: newExp ?? x.expiration, member_type: "renew", status: "active" } : x)) } : cur));
    logActivity("tv_extend_from_detail", { username: r.username, pine_id: r.pine_id, days });
    loadMembers();
  }

  // จัดกลุ่ม tv_access ทีละแถว (หนึ่งแถวต่ออินดิเคเตอร์) ให้เหลือหนึ่งแถวต่อสมาชิกจริง
  const members = useMemo(() => {
    const byUsername = new Map();
    for (const r of rows) {
      const key = String(r.username || "").toLowerCase();
      if (!byUsername.has(key)) byUsername.set(key, []);
      byUsername.get(key).push(r);
    }
    return [...byUsername.entries()].map(([key, indicators]) => {
      const primary = pickPrimaryIndicator(indicators);
      return {
        key, primary, indicators, lot_period: lotPeriodOf(indicators, lotMode, lotCustom),
        lot_quota_override: indicators.map((r) => Number(r.lot_quota_override)).find((v) => Number.isFinite(v) && v > 0) ?? null,
        username: primary.username, display_name: primary.display_name, email: primary.email,
        phone: primary.phone, country: primary.country, telegram: primary.telegram,
        trade_id: primary.trade_id, member_type: primary.member_type, billing_cycle: primary.billing_cycle, contact_channel: primary.contact_channel,
        broker: primary.broker || "XM",
        granted_at: earliestOf(indicators, "granted_at") || primary.granted_at,
        created_at: earliestOf(indicators, "created_at") || primary.created_at,
      };
    });
  }, [rows, lotMode, lotCustom]);

  const filtered = members.filter((m) => {
    if (memberTypeFilter && m.member_type !== memberTypeFilter) return false;
    if (statusFilter && !m.indicators.some((r) => r.status === statusFilter)) return false;
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      const hay = [m.display_name, m.username, m.email, m.trade_id, m.phone, m.telegram].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
  const { lotFetchedAt, lotStale } = useMemo(() => {
    let latest = 0, missing = 0, withTradeId = 0;
    for (const m of members) {
      if (!m.trade_id) continue;
      withTradeId++;
      const info = lotUsage.get(lotKeyOf(m));
      if (!info) { missing++; continue; }
      const t = info.fetched_at ? new Date(info.fetched_at).getTime() : 0;
      if (t > latest) latest = t;
    }
    const stale = withTradeId > 0 && (missing > 0 || !latest || Date.now() - latest > LOT_STALE_MS);
    return { lotFetchedAt: latest || null, lotStale: stale };
    // eslint-disable-next-line
  }, [members, lotUsage]);

  const passedCount = members.filter((m) => quotaOf(m) > 0 && lotsOf(m) >= quotaOf(m)).length;
  const notPassedCount = members.length - passedCount;
  const passedPct = members.length ? Math.round((passedCount / members.length) * 100) : 0;

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function saveQuota() {
    if (!brand) return;
    setSavingQuota(true);
    const { data, error } = await supabase.functions.invoke("tradingview", { body: {
      action: "save_brand", id: brand.id, name: brand.name, tv_base: brand.tv_base || "",
      pages: brand.pages || [], show_in_manager: brand.show_in_manager !== false, active: brand.active !== false,
      lot_quota_per_month: Number(quotaDraft) || 0,
    } });
    setSavingQuota(false);
    if (error || !data?.ok) { alert(data?.error || (await readFunctionErrorMessage(error)) || "บันทึกโควตาไม่สำเร็จ"); return; }
    load();
  }

  async function refreshLots({ auto = false } = {}) {
    setRefreshingLots(true);
    setLotMsg("");
    const fixed = fixedLotRange(lotMode, lotCustom);
    const { data, error } = await supabase.functions.invoke("tradingview", { body: {
      action: "refresh_lots", brand_id: brandId,
      ...(fixed ? { period_start: fixed.start, period_end: fixed.end } : {}),
    } });
    setRefreshingLots(false);
    if (error || !data?.ok) {
      const msg = data?.error || (await readFunctionErrorMessage(error)) || "ตรวจ Lot ไม่สำเร็จ";
      setLotMsg(auto ? `ตรวจ Lot อัตโนมัติไม่สำเร็จ: ${msg}` : msg);
      return;
    }
    setLotMsg(
      `ตรวจแล้ว ${data.checked} คน (${data.periods} รอบสิทธิ์) — พบยอด Lot ${data.matched} คน` +
      (data.settled ? ` · ข้ามรอบที่ปิดแล้ว ${data.settled} คน` : "") +
      (data.failed_periods ? ` · ยิงไม่ผ่าน ${data.failed_periods} รอบ` : "")
    );
    if (!auto) logActivity("refresh_tv_lots", { brand_id: brandId, checked: data.checked, matched: data.matched });
    loadMembers();
  }

  // ตรวจสดให้เองถ้าค่าที่แคชเก่า/ยังไม่เคยตรวจรอบนี้ — กันเคสแอดมินเปิดหน้าแล้วเห็นยอดของเมื่อวาน
  // ยิงครั้งเดียวต่อแบรนด์/วัน (ถ้าล้มก็ไม่วนยิงซ้ำ ให้กดปุ่มเอง)
  const autoLotKeyRef = useRef("");
  useEffect(() => {
    if (!active || !brandId || !isAdmin || !lotCacheReady || refreshingLots || !lotStale) return;
    if (lotMode === "custom" && !fixedLotRange(lotMode, lotCustom)) return;   // ยังกรอกวันไม่ครบ
    const key = `${brandId}:${lotMode}:${lotCustom.start}:${lotCustom.end}:${thDay(new Date())}`;
    if (autoLotKeyRef.current === key) return;
    autoLotKeyRef.current = key;
    refreshLots({ auto: true });
    // eslint-disable-next-line
  }, [active, brandId, isAdmin, lotCacheReady, lotStale, lotMode, lotCustom.start, lotCustom.end]);

  function openAdd() { setForm({ ...emptyForm, pine_id: scripts.find((s) => !s.retired)?.pine_id || "" }); setFormErr(""); setAddOpen(true); }

  async function submitAdd() {
    if (!form.username.trim()) { setFormErr("ต้องมี USER TradingView"); return; }
    if (!form.pine_id) { setFormErr("ต้องเลือก Indicator"); return; }
    setSaving(true); setFormErr("");
    // เช็คว่ามี username นี้อยู่จริงบน TradingView ก่อนยิงให้สิทธิ์ — เดิมข้ามขั้นนี้ไปเลย จึงเจอ
    // TradingView ตอบ 422 "User not found" ห้วน ๆ ตอน grant ทั้งที่รู้ได้ตั้งแต่ก่อนยิงจริง
    const { data: vu, error: vue } = await supabase.functions.invoke("tradingview", { body: { action: "validate_user", username: form.username.trim(), brand_id: brandId } });
    if (vue || !vu?.ok) { setSaving(false); setFormErr("เช็ค username ไม่สำเร็จ: " + (vu?.error || (vue ? "ลองใหม่" : ""))); return; }
    if (!vu.exists) {
      setSaving(false);
      setFormErr(`ไม่พบ user "${form.username.trim()}" บน TradingView — ตรวจตัวสะกด/ตัวพิมพ์เล็กใหญ่อีกครั้ง`);
      return;
    }
    const grantUname = vu.username || form.username.trim();
    const { data, error } = await supabase.functions.invoke("tradingview", { body: {
      action: "grant", username: grantUname, display_name: form.display_name.trim() || null,
      email: form.email.trim() || null, trade_id: form.trade_id.trim() || null,
      phone: form.phone.trim() || null, country: form.country.trim() || null, telegram: form.telegram.trim() || null,
      contact_channel: form.contact_channel || null, member_type: form.member_type || null, broker: form.broker || "XM",
      pine_ids: [form.pine_id], lifetime: form.lifetime, days: Number(form.days) || 30,
    } });
    setSaving(false);
    if (error || !data?.ok) {
      const failMsg = data?.results?.find((r) => !r.ok)?.error;
      setFormErr(failMsg || data?.error || (await readFunctionErrorMessage(error)) || "เพิ่มสมาชิกไม่สำเร็จ");
      return;
    }
    setAddOpen(false);
    setGrantSuccess({ username: data.username || grantUname, script: scriptName(form.pine_id) });
    loadMembers();
  }

  function openEdit(m) {
    setEditMember(m);
    setEditForm({
      username: m.username || "", display_name: m.display_name || "", email: m.email || "",
      trade_id: m.trade_id || "", phone: m.phone || "", country: normalizeCountry(m.country) || "", telegram: m.telegram || "",
      contact_channel: m.contact_channel || "", member_type: m.member_type || "", billing_cycle: m.billing_cycle || "monthly", broker: m.broker || "XM",
    });
  }

  // สมาชิกอาจมีหลายอินดิเคเตอร์ (หลายแถวใน tv_access) — ข้อมูลติดต่อ/แหล่งที่มา/ช่องทาง
  // เป็นของคนคนเดียวกัน จึงต้องอัปเดตทุกแถวพร้อมกัน ไม่ใช่แค่แถวเดียว ไม่งั้นข้อมูลจะไม่ตรงกันเอง
  async function submitEdit() {
    if (!editMember) return;
    setEditSaving(true);
    const payload = {
      action: "update_member", username: editForm.username.trim(), display_name: editForm.display_name.trim(),
      email: editForm.email.trim(), trade_id: editForm.trade_id.trim(), phone: editForm.phone.trim(),
      country: editForm.country.trim(), telegram: editForm.telegram.trim(),
      contact_channel: editForm.contact_channel, member_type: editForm.member_type, broker: editForm.broker || "XM",
      // รอบที่ซื้อ — ส่งเฉพาะลูกค้าซื้อ (ไม่ไปล้างค่าของคนที่เพิ่งเปลี่ยนจาก paid เป็นอย่างอื่น)
      ...(editForm.member_type === "paid" ? { billing_cycle: editForm.billing_cycle || "monthly" } : {}),
    };
    let firstError = "";
    for (const row of editMember.indicators) {
      const { data, error } = await supabase.functions.invoke("tradingview", { body: { ...payload, id: row.id } });
      if (!firstError && (error || !data?.ok)) firstError = data?.error || (await readFunctionErrorMessage(error)) || "แก้ไขไม่สำเร็จ";
    }
    setEditSaving(false);
    if (firstError) { alert(firstError); return; }
    setEditMember(null);
    loadMembers();
  }

  async function revoke(a) {
    if (!confirm(`ถอนสิทธิ์ "${a.display_name || a.username}" ออกจาก ${scriptName(a.pine_id)}?`)) return;
    setBusyRow(a.id);
    const { data, error } = await supabase.functions.invoke("tradingview", { body: { action: "revoke", username: a.username, pine_id: a.pine_id } });
    setBusyRow(null);
    if (error || !data?.ok) { alert(data?.error || (await readFunctionErrorMessage(error)) || "ถอนสิทธิ์ไม่สำเร็จ"); return; }
    loadMembers();
    setDetailMember((cur) => (cur ? { ...cur, indicators: cur.indicators.filter((r) => r.id !== a.id) } : cur));
  }

  function exportCsv() {
    const head = ["สมาชิก", "อีเมล", "Plan", "เบอร์โทร", "ประเทศ", "Broker", "Trade ID", "TradingView", "Telegram", "Indicator", "ช่วงที่นับ Lot", "Lots ใช้ไป", "Lots ที่ไม่นับ", "Lots โควตา", "สถานะสิทธิ์", "วันเริ่มต้น", "วันหมดอายุ", "วันที่เข้าร่วม", "ช่องทาง"];
    const lines = [head, ...filtered.map((m) => [
      m.display_name || "", m.email || "", memberTypeLabel(m.member_type, m.billing_cycle), m.phone || "", m.country || "",
      m.broker, m.trade_id || "", m.username || "", m.telegram || "",
      m.indicators.map((r) => scriptName(r.pine_id)).join(" · "),
      `${m.lot_period.start} ถึง ${m.lot_period.end}`,
      lotsOf(m), excludedLotsOf(m), quota, statusInfo(m.primary).label,
      m.granted_at ? new Date(m.granted_at).toLocaleDateString("th-TH") : "",
      m.primary.expiration ? new Date(m.primary.expiration).toLocaleDateString("th-TH") : "ตลอดชีพ",
      m.created_at ? new Date(m.created_at).toLocaleDateString("th-TH") : "",
      channelLabel(m.contact_channel),
    ])];
    const csv = lines.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const el = document.createElement("a");
    el.href = url; el.download = `สมาชิก-${brand?.name || "indicator"}-${thDay(new Date())}.csv`; el.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <SectionTitle
        eyebrow="TRADINGVIEW"
        title={`จัดการสมาชิก Indicator ของ ${brand?.name || "..."}`}
        subtitle="ดูแลสิทธิ์ อินดิเคเตอร์ ข้อมูลติดต่อ และยอด Lot ที่เทรดจริงเทียบกับโควตา — เลือกช่วงที่นับได้ (ตั้งต้นเป็นเดือนปฏิทิน)"
        right={brands.length > 1 && (
          <Select value={brandId ?? ""} onChange={(e) => setBrandId(Number(e.target.value))} className="w-44">
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        )}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="ds-card p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[13px] text-slate-500 font-medium">Lot ที่ต้องจ่าย / เดือน (ตั้งค่าได้)</div>
            <span className="rounded-control p-1.5 shrink-0 bg-brand-50 text-brand-600"><Gauge size={16} /></span>
          </div>
          {isAdmin ? (
            <div className="flex items-center gap-2">
              <Input type="number" min={0} step="0.01" value={quotaDraft} onChange={(e) => setQuotaDraft(e.target.value)} className="w-28" />
              <Button size="sm" variant="secondary" loading={savingQuota} onClick={saveQuota}>บันทึก</Button>
            </div>
          ) : (
            <div className="ds-figure text-[26px] sm:text-[28px]">{quota.toFixed(2)}</div>
          )}
        </div>
        <StatCard icon={CheckCircle2} tone="green" label="สมาชิกที่ผ่านเกณฑ์ (ช่วงที่เลือก)" value={passedCount} sub={`${passedPct}%`} />
        <StatCard icon={XCircle} tone="red" label="สมาชิกที่ยังไม่ผ่านเกณฑ์" value={notPassedCount} />
      </div>

      <Card>
        <TradeIdChecker standalone />
      </Card>

      <Card
        title={`สมาชิก (${filtered.length})`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" icon={RefreshCw} loading={refreshingLots} onClick={() => refreshLots()}>ตรวจ Lot ทุกคน</Button>
            <Button size="sm" variant="secondary" icon={Download} onClick={exportCsv}>ส่งออก</Button>
            <Button size="sm" variant="primary" icon={Plus} onClick={openAdd}>เพิ่มสมาชิก</Button>
          </div>
        }
        bodyClassName="p-4 sm:p-5 space-y-3"
      >
        {/* เลือกช่วงที่จะนับ Lot — ค่าเริ่มต้นคือรอบเดือนของแต่ละคน (วันที่ได้สิทธิ์ → ครบเดือน)
            เลือกเป็นเดือนปฏิทินหรือกำหนดวันเองได้ เวลาแอดมินอยากเทียบยอดช่วงอื่น */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">ช่วงที่นับ Lot</span>
          <Select value={lotMode} onChange={(e) => setLotMode(e.target.value)} className="w-48">
            {LOT_MODES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
          {lotMode === "custom" && (
            <>
              <Input type="date" value={lotCustom.start} onChange={(e) => setLotCustom((c) => ({ ...c, start: beToCe(e.target.value) }))} className="w-40" />
              <span className="text-slate-400">ถึง</span>
              <Input type="date" value={lotCustom.end} onChange={(e) => setLotCustom((c) => ({ ...c, end: beToCe(e.target.value) }))} className="w-40" />
            </>
          )}
          {lotMode !== "cycle" && fixedLotRange(lotMode, lotCustom) && (
            <span className="text-slate-400">
              {dayLabel(fixedLotRange(lotMode, lotCustom).start)}–{dayLabel(fixedLotRange(lotMode, lotCustom).end)} (ทุกคนใช้ช่วงเดียวกัน)
            </span>
          )}
        </div>
        <div className="text-xs flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={lotStale && !refreshingLots ? "text-amber-600" : "text-slate-500"}>
            {refreshingLots
              ? "กำลังตรวจยอด Lot สดจาก broker…"
              : lotMode === "custom" && !fixedLotRange(lotMode, lotCustom)
                ? "เลือกวันเริ่มและวันสิ้นสุดให้ครบก่อน"
                : lotFetchedAt
                  ? `ยอด Lot ณ ${new Date(lotFetchedAt).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}${lotStale ? " (เก่าแล้ว — กด “ตรวจ Lot ทุกคน”)" : ""}`
                  : "ยังไม่เคยตรวจยอด Lot ของช่วงนี้"}
          </span>
          {lotMsg && <span className="text-slate-500">{lotMsg}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput placeholder="ค้นหาชื่อ, อีเมล, Trade ID, TradingView, Telegram..." value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="flex-1 min-w-[220px]" />
          <FilterPill active={!memberTypeFilter} onClick={() => { setMemberTypeFilter(""); setPage(1); }}>ทุก Plan</FilterPill>
          {MEMBER_TYPES.map(([key, label]) => (
            <FilterPill key={key} active={memberTypeFilter === key} onClick={() => { setMemberTypeFilter(key); setPage(1); }}>{label}</FilterPill>
          ))}
          <FilterPill active={!statusFilter} onClick={() => { setStatusFilter(""); setPage(1); }}>สถานะทั้งหมด</FilterPill>
          {["active", "expired", "revoked"].map((key) => (
            <FilterPill key={key} active={statusFilter === key} onClick={() => { setStatusFilter(key); setPage(1); }}>{statusInfo({ status: key }).label}</FilterPill>
          ))}
        </div>

        {loading ? (
          <div className="py-10 flex justify-center"><Loader2 className="animate-spin text-slate-400" /></div>
        ) : pageRows.length === 0 ? (
          <EmptyState title="ไม่มีสมาชิก" hint="ยังไม่มีสมาชิกตรงเงื่อนไขนี้" />
        ) : (
          <div className="overflow-x-auto -mx-4 sm:-mx-5">
            <table className="w-full text-sm min-w-[1400px]">
              <thead>
                <tr className="text-left text-2xs text-slate-400 border-b border-slate-100">
                  {["สมาชิก", "Plan", "เบอร์โทร", "ประเทศ", "Broker", "Trade ID", "TradingView", "Telegram", "Indicator", "Lots", "สถานะสิทธิ์", "วันเริ่มต้น", "วันหมดอายุ", "วันที่เข้าร่วม", "ช่องทาง", ""].map((h) => (
                    <th key={h} className="px-4 py-2 font-medium whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((m) => {
                  const st = statusInfo(m.primary);
                  const lots = lotsOf(m);
                  const excluded = excludedLotsOf(m);
                  const memberQuota = quotaOf(m);
                  const passed = memberQuota > 0 && lots >= memberQuota;
                  const extraCount = m.indicators.length - 1;
                  return (
                    <tr key={m.key} className="border-b border-slate-50 hover:bg-slate-50/60">
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <button onClick={() => openDetail(m)} className="text-left group">
                          <div className="font-medium text-slate-800 group-hover:text-brand-600 group-hover:underline">{m.display_name || m.username}</div>
                          {m.email && <div className="text-2xs text-slate-400">{m.email}</div>}
                        </button>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`text-2xs font-semibold px-2 py-0.5 rounded-full border ${PLAN_TONE[m.member_type] || PLAN_TONE.free}`}>{memberTypeLabel(m.member_type, m.billing_cycle)}</span>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{m.phone || "—"}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{m.country || "—"}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{m.broker}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{m.trade_id || "—"}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{m.username}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{m.telegram || "—"}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {extraCount > 0 ? (
                          <button onClick={() => openDetail(m)} className="inline-flex items-center gap-1 text-brand-600 hover:underline">
                            {scriptName(m.primary.pine_id)} <span className="text-2xs text-slate-400">+{extraCount} ตัว</span>
                          </button>
                        ) : (
                          <span className="text-slate-600">{scriptName(m.primary.pine_id)}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={passed ? "text-emerald-700 font-semibold" : "text-rose-600 font-semibold"}>{lots.toFixed(2)}</span>
                        <span className="text-slate-400" title={m.lot_quota_override ? "โควตาเฉพาะรายของสมาชิกคนนี้" : undefined}> / {memberQuota.toFixed(2)}{m.lot_quota_override ? "*" : ""}</span>
                        <div className="text-2xs text-slate-400" title={`นับ Lot ${m.lot_period.start} ถึง ${m.lot_period.end}${lotMode === "cycle" ? " (รอบเดือนของสมาชิกคนนี้ นับจากวันที่ได้สิทธิ์/ต่ออายุ)" : " (ช่วงที่แอดมินเลือก)"}`}>
                          {dayLabel(m.lot_period.start)}–{dayLabel(m.lot_period.end)}
                          {excluded > 0 && (
                            <span title="lot ที่ broker ไม่นับเพราะเทรดสัญลักษณ์ที่ไม่เข้าเงื่อนไข rebate — ยอดในแอป BeSight/MT5 ของลูกค้าจะมากกว่าช่องนี้อยู่เท่านี้">
                              {" · "}+{excluded.toFixed(2)} ไม่นับ
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`text-2xs font-semibold px-2 py-0.5 rounded-full border ${st.tone}`}>{st.label}</span>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{m.granted_at ? new Date(m.granted_at).toLocaleDateString("th-TH") : "—"}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{m.primary.expiration ? new Date(m.primary.expiration).toLocaleDateString("th-TH") : "ตลอดชีพ"}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{m.created_at ? new Date(m.created_at).toLocaleDateString("th-TH") : "—"}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{channelLabel(m.contact_channel)}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1">
                          <button onClick={() => openDetail(m)} className="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50" title="ดูรายละเอียด/อินดิเคเตอร์ทั้งหมด"><ListTree size={14} /></button>
                          <button onClick={() => openEdit(m)} className="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50" title="แก้ไข"><Pencil size={14} /></button>
                          {isAdmin && scripts.length > 1 && (
                            <button onClick={() => openIndi(m)} className="p-1.5 rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50" title="อัปเดตอินดิเคเตอร์ (ให้สคริปต์ใหม่ที่ตกหล่น)"><PackagePlus size={14} /></button>
                          )}
                          {m.indicators.length === 1 && (
                            <button onClick={() => revoke(m.primary)} disabled={busyRow === m.primary.id} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-50" title="ถอนสิทธิ์">
                              {busyRow === m.primary.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between text-xs text-slate-500 pt-2">
            <span>สมาชิก {filtered.length} คน</span>
            <div className="flex items-center gap-1">
              <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronLeft size={14} /></button>
              <span className="px-2">{page} / {totalPages}</span>
              <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"><ChevronRight size={14} /></button>
            </div>
          </div>
        )}
      </Card>

      <Dialog open={addOpen} title="เพิ่มสมาชิก" onClose={() => setAddOpen(false)}
        footer={<>
          <Button variant="secondary" onClick={() => setAddOpen(false)}>ยกเลิก</Button>
          <Button variant="primary" loading={saving} onClick={submitAdd}>บันทึก</Button>
        </>}>
        <div className="space-y-3">
          {formErr && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{formErr}</div>}
          <Field label="USER TradingView *"><Input value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} /></Field>
          <Field label="Indicator *">
            <Select value={form.pine_id} onChange={(e) => setForm((f) => ({ ...f, pine_id: e.target.value }))}>
              {scripts.filter((s) => !s.retired).map((s) => <option key={s.pine_id} value={s.pine_id}>{s.name}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="ชื่อลูกค้า"><Input value={form.display_name} onChange={(e) => setForm((f) => ({ ...f, display_name: e.target.value }))} /></Field>
            <Field label="อีเมล"><Input value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></Field>
            <Field label="Broker">
              <Select value={form.broker} onChange={(e) => setForm((f) => ({ ...f, broker: e.target.value }))}>
                {BROKERS.map((b) => <option key={b} value={b}>{b}</option>)}
              </Select>
            </Field>
            <Field label="Trade ID"><Input value={form.trade_id} onChange={(e) => setForm((f) => ({ ...f, trade_id: e.target.value }))} /></Field>
            <Field label="เบอร์โทร"><Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
            <Field label="ประเทศ" as="div"><CountryPicker large label="ประเทศ" value={form.country} onChange={(country) => setForm((f) => ({ ...f, country }))} /></Field>
            <Field label="Telegram"><Input value={form.telegram} onChange={(e) => setForm((f) => ({ ...f, telegram: e.target.value }))} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Plan">
              <Select value={form.member_type} onChange={(e) => setForm((f) => ({ ...f, member_type: e.target.value }))}>
                <option value="">— ไม่ระบุ —</option>
                {MEMBER_TYPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                {/* ค่าจริงที่บันทึกคือ free เหมือน "Free" เป๊ะ — แค่ให้เลือกลัดตอนเพิ่มสมาชิกใหม่
                    ไม่ต้องนึกแปลว่า "ลูกค้าเก่า" ในระบบคือ Free (ไม่ใส่ในฟอร์มแก้ไข เพราะซ้ำกับ Free) */}
                <option value="free">ลูกค้าเก่า</option>
              </Select>
            </Field>
            <Field label="ช่องทาง">
              <Select value={form.contact_channel} onChange={(e) => setForm((f) => ({ ...f, contact_channel: e.target.value }))}>
                <option value="">— ไม่ระบุ —</option>
                {CONTACT_CHANNELS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </Select>
            </Field>
          </div>
          <div className="flex items-end gap-3">
            <Field label="ระยะเวลา">
              <div className="flex items-center gap-2">
                <Input type="number" min={1} value={form.days} disabled={form.lifetime} onChange={(e) => setForm((f) => ({ ...f, days: e.target.value }))} className="w-24" />
                <span className="text-sm text-slate-500">วัน</span>
              </div>
            </Field>
            <label className="flex items-center gap-1.5 text-sm text-slate-600 pb-2.5">
              <input type="checkbox" checked={form.lifetime} onChange={(e) => setForm((f) => ({ ...f, lifetime: e.target.checked }))} /> ตลอดชีพ
            </label>
          </div>
        </div>
      </Dialog>

      <Dialog open={!!indi} title="อัปเดตอินดิเคเตอร์" onClose={() => !indi?.busy && setIndi(null)}
        description={indi ? `${indi.member.display_name || indi.member.username} · TradingView: ${indi.member.username}` : undefined}
        footer={indi && <>
          <Button variant="secondary" disabled={indi.busy} onClick={() => setIndi(null)}>{indi.result ? "ปิด" : "ยกเลิก"}</Button>
          {!indi.result && indi.preview?.pending > 0 && <Button variant="primary" loading={indi.busy} onClick={indiRun}>ให้สิทธิ์</Button>}
        </>}>
        {indi && (() => {
          const nameOf = (pid) => scripts.find((x) => x.pine_id === pid)?.name || pid;
          const p = indi.preview;
          const one = p?.pending_list?.[0];
          const expText = one?.tier === "lifetime" || (one?.tier === "decide" && indi.choice === "lifetime") ? "ตลอดชีพ"
            : one?.tier === "decide" ? "1 เดือน (30 วันนับจากวันนี้)"
            : one?.expiration ? `ถึง ${new Date(one.expiration).toLocaleDateString("th-TH")} (เท่ากับวันที่ไกลที่สุดของสคริปต์เดิม)` : "";
          return (
            <div className="space-y-4 text-sm">
              <Field label="สคริปต์ที่จะให้">
                <Select value={indi.target} disabled={indi.busy || !!indi.result} onChange={(e) => indiCheck({ member: indi.member, target: e.target.value, choice: indi.choice })}>
                  {scripts.filter((x) => !x.retired).map((x) => <option key={x.pine_id} value={x.pine_id}>{x.name}{indi.member.indicators.some((i) => i.pine_id === x.pine_id) ? " (มีในระบบแล้ว)" : ""}</option>)}
                </Select>
              </Field>
              {indi.busy && !p && <div className="flex items-center gap-2 text-slate-500"><Loader2 size={15} className="animate-spin" /> กำลังตรวจกับ TradingView...</div>}
              {indi.error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-rose-700">{indi.error}</div>}
              {indi.result && (
                <div className="flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2.5 text-emerald-800">
                  <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> ให้สิทธิ์ {nameOf(indi.target)} แล้ว · {expText}
                </div>
              )}
              {p && !indi.result && (p.pending > 0 && one ? (
                <div className="space-y-3">
                  <div className="rounded-lg border border-slate-200 px-3 py-2.5">
                    <div className="text-xs text-slate-500">จะได้ <b className="text-slate-800">{nameOf(indi.target)}</b></div>
                    <div className="mt-0.5 font-semibold text-slate-800">{expText}</div>
                  </div>
                  {one.tier === "decide" && (
                    <div className="space-y-1.5">
                      <div className="text-xs text-slate-600">คนนี้มีสคริปต์เดิมที่เป็นตลอดชีพแค่บางตัว — ให้แบบไหน?</div>
                      <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                        {[["month", "1 เดือน"], ["lifetime", "ตลอดชีพ"]].map(([v, label]) => (
                          <button key={v} type="button" onClick={() => setIndi((s) => ({ ...s, choice: v }))}
                            className={`rounded-md px-3 py-1.5 font-medium ${indi.choice === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>{label}</button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-amber-800">
                  {p.not_eligible?.[0]?.reason || "ไม่เข้าเกณฑ์"}
                </div>
              ))}
            </div>
          );
        })()}
      </Dialog>

      <Dialog open={!!editMember} title="แก้ไขข้อมูลสมาชิก" onClose={() => setEditMember(null)}
        description={editMember?.indicators.length > 1 ? `ใช้กับทั้ง ${editMember.indicators.length} อินดิเคเตอร์ของสมาชิกนี้` : undefined}
        footer={<>
          <Button variant="secondary" onClick={() => setEditMember(null)}>ยกเลิก</Button>
          <Button variant="primary" loading={editSaving} onClick={submitEdit}>บันทึก</Button>
        </>}>
        {editMember && (
          <div className="space-y-3">
            <Field label="USER TradingView"><Input value={editForm.username} onChange={(e) => setEditForm((f) => ({ ...f, username: e.target.value }))} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="ชื่อลูกค้า"><Input value={editForm.display_name} onChange={(e) => setEditForm((f) => ({ ...f, display_name: e.target.value }))} /></Field>
              <Field label="อีเมล"><Input value={editForm.email} onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))} /></Field>
              <Field label="Broker">
                <Select value={editForm.broker} onChange={(e) => setEditForm((f) => ({ ...f, broker: e.target.value }))}>
                  {BROKERS.map((b) => <option key={b} value={b}>{b}</option>)}
                </Select>
              </Field>
              <Field label="Trade ID"><Input value={editForm.trade_id} onChange={(e) => setEditForm((f) => ({ ...f, trade_id: e.target.value }))} /></Field>
              <Field label="เบอร์โทร"><Input value={editForm.phone} onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
              <Field label="ประเทศ" as="div"><CountryPicker large label="ประเทศ" value={editForm.country} onChange={(country) => setEditForm((f) => ({ ...f, country }))} /></Field>
              <Field label="Telegram"><Input value={editForm.telegram} onChange={(e) => setEditForm((f) => ({ ...f, telegram: e.target.value }))} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Plan">
                <Select value={editForm.member_type} onChange={(e) => setEditForm((f) => ({ ...f, member_type: e.target.value }))}>
                  <option value="">— ไม่ระบุ —</option>
                  {MEMBER_TYPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Select>
                {editForm.member_type === "paid" && (
                  <Select className="mt-1.5" value={editForm.billing_cycle || "monthly"} onChange={(e) => setEditForm((f) => ({ ...f, billing_cycle: e.target.value }))}>
                    {Object.entries(BILLING_CYCLE_LABEL).map(([key, label]) => <option key={key} value={key}>ซื้อ{label}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="ช่องทาง">
                <Select value={editForm.contact_channel} onChange={(e) => setEditForm((f) => ({ ...f, contact_channel: e.target.value }))}>
                  <option value="">— ไม่ระบุ —</option>
                  {CONTACT_CHANNELS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Select>
              </Field>
            </div>
          </div>
        )}
      </Dialog>

      {/* popup ยืนยันตอนเพิ่มสมาชิกสำเร็จ — เดิมปิดฟอร์มเงียบ ๆ ไม่บอกอะไรเลย */}
      <Dialog open={!!grantSuccess} title="เพิ่มสมาชิกสำเร็จ" onClose={() => setGrantSuccess(null)}
        footer={<Button variant="primary" onClick={() => setGrantSuccess(null)}>ตกลง</Button>}>
        {grantSuccess && (
          <div className="flex items-center gap-2 text-emerald-700">
            <PartyPopper size={20} />
            <span className="font-semibold">ให้สิทธิ์ {grantSuccess.username} ({grantSuccess.script}) แล้ว</span>
          </div>
        )}
      </Dialog>

      {/* รายละเอียดสมาชิก — กดที่ชื่อในตาราง (หรือไอคอนขวาสุด) เห็นข้อมูลติดต่อ ยอด Lot ตามช่วงที่เลือก
          และใบสิทธิ์ทุกอินดิเคเตอร์ของคนคนเดียวกันในที่เดียว (ตารางหลักโชว์แค่ใบ "หลัก" ใบเดียวต่อแถว) */}
      <Dialog
        className="ds-dialog-wide"
        open={!!detailMember}
        title={detailMember ? (detailMember.display_name || detailMember.username) : ""}
        description={detailMember ? [detailMember.email, detailMember.username].filter(Boolean).join(" · ") : ""}
        onClose={() => setDetailMember(null)}
        footer={<Button variant="secondary" onClick={() => setDetailMember(null)}>ปิด</Button>}
      >
        {detailMember && (() => {
          const memberQuota = quotaOf(detailMember);
          const lots = Number(detailLot?.lots) || 0;
          const excluded = Number(detailLot?.excluded_lots) || 0;
          const passed = memberQuota > 0 && lots >= memberQuota;
          const pct = memberQuota > 0 ? Math.min(100, (lots / memberQuota) * 100) : 0;
          const activeCount = detailMember.indicators.filter((r) => r.status === "active").length;
          return (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-2xs font-semibold px-2 py-0.5 rounded-full border ${PLAN_TONE[detailMember.member_type] || PLAN_TONE.free}`}>{memberTypeLabel(detailMember.member_type, detailMember.billing_cycle)}</span>
                <span className={`text-2xs font-semibold px-2 py-0.5 rounded-full border ${statusInfo(detailMember.primary).tone}`}>{statusInfo(detailMember.primary).label}</span>
                <span className="text-2xs text-slate-400">อินดิเคเตอร์ {activeCount}/{detailMember.indicators.length} ใบที่ยังใช้ได้</span>
                {Number(detailMember.primary.renew_count) > 0 && (
                  <span className="text-2xs text-slate-400">· ต่ออายุมาแล้ว {detailMember.primary.renew_count} ครั้ง</span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="text-[13px] font-semibold text-slate-700 mb-1">ข้อมูลสมาชิก</div>
                  <InfoRow label="Trade ID" value={detailMember.trade_id} />
                  <InfoRow label="Broker" value={detailMember.broker} />
                  <InfoRow label="TradingView" value={detailMember.username} />
                  <InfoRow label="อีเมล" value={detailMember.email} />
                  <InfoRow label="ประเทศ" value={detailMember.country} />
                  <InfoRow label="เบอร์โทร" value={detailMember.phone} />
                </div>
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="text-[13px] font-semibold text-slate-700 mb-1">ช่องทางและวันที่</div>
                  <InfoRow label="ช่องทางที่ติดต่อมา" value={channelLabel(detailMember.contact_channel)} />
                  <InfoRow label="Telegram" value={detailMember.telegram} />
                  <InfoRow label="วันที่เข้าร่วม" value={detailMember.created_at ? new Date(detailMember.created_at).toLocaleDateString("th-TH") : null} />
                  <InfoRow label="วันเริ่มต้นสิทธิ์" value={detailMember.granted_at ? new Date(detailMember.granted_at).toLocaleDateString("th-TH") : null} />
                  <InfoRow label="วันหมดอายุ" value={detailMember.primary.expiration ? new Date(detailMember.primary.expiration).toLocaleDateString("th-TH") : "ตลอดชีพ"} />
                  <InfoRow label="ต่ออายุล่าสุด" value={detailMember.primary.renewed_at ? new Date(detailMember.primary.renewed_at).toLocaleDateString("th-TH") : null} />
                </div>
              </div>

              {/* ยอด Lot ตามช่วงที่เลือก — ตั้งต้นเป็นรอบเดือนของสมาชิกคนนี้ เลือกเป็นเดือนปฏิทินหรือกำหนดวันเองได้ */}
              <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[13px] font-semibold text-slate-700">ยอด Lot ในช่วงที่เลือก</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select value={detailRange.mode} onChange={(e) => setDetailRange((r) => ({ ...r, mode: e.target.value }))} className="w-44">
                      {DETAIL_LOT_MODES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </Select>
                    {detailRange.mode === "custom" && (
                      <>
                        <Input type="date" value={detailRange.start} onChange={(e) => setDetailRange((r) => ({ ...r, start: beToCe(e.target.value) }))} className="w-36" />
                        <span className="text-xs text-slate-400">ถึง</span>
                        <Input type="date" value={detailRange.end} onChange={(e) => setDetailRange((r) => ({ ...r, end: beToCe(e.target.value) }))} className="w-36" />
                      </>
                    )}
                    <Button size="sm" variant="secondary" icon={RefreshCw} loading={!!detailLot?.loading}
                      onClick={() => setDetailRange((r) => ({ ...r }))}>ดึงใหม่</Button>
                  </div>
                </div>
                {detailPeriod && (
                  <div className="text-2xs text-slate-400">
                    นับ {dayLabel(detailPeriod.start)} – {dayLabel(detailPeriod.end)}
                    {detailRange.mode === "cycle" ? " (รอบเดือนของสมาชิก นับจากวันที่ได้สิทธิ์/ต่ออายุ)" : ""}
                    {detailLot?.fetched_at ? ` · ข้อมูล ณ ${new Date(detailLot.fetched_at).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" })}` : ""}
                  </div>
                )}
                {detailLot?.error ? (
                  <div className="text-xs text-rose-600 bg-rose-50 rounded-lg px-3 py-2">{detailLot.error}</div>
                ) : (
                  <>
                    <div className="flex items-end gap-2">
                      <span className={`text-2xl font-semibold ${passed ? "text-emerald-700" : "text-slate-800"}`}>
                        {detailLot?.loading ? "…" : lots.toFixed(2)}
                      </span>
                      <span className="text-sm text-slate-400 pb-0.5">/ {memberQuota.toFixed(2)} Lots</span>
                      {!detailLot?.loading && (
                        <span className={`ml-1 mb-1 text-2xs font-semibold px-2 py-0.5 rounded-full border ${passed ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-600"}`}>
                          {passed ? "ผ่านเกณฑ์" : "ยังไม่ผ่าน"}
                        </span>
                      )}
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div className={`h-full rounded-full transition-all ${passed ? "bg-emerald-500" : "bg-rose-400"}`} style={{ width: `${pct}%` }} />
                    </div>
                    {excluded > 0 && (
                      <div className="text-2xs text-slate-400" title="lot ที่ broker ไม่นับเพราะเทรดสัญลักษณ์ที่ไม่เข้าเงื่อนไข rebate">
                        +{excluded.toFixed(2)} lot ที่ไม่นับ (สัญลักษณ์ไม่เข้าเงื่อนไข) · ยอดในแอปของลูกค้าจะมากกว่านี้เท่านั้น
                      </div>
                    )}
                  </>
                )}
                {isAdmin && (
                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-500">โควตาเฉพาะคนนี้</span>
                    <Input type="number" min={0} step="0.01" value={quotaMemberDraft} placeholder={`ค่ากลาง ${quota.toFixed(2)}`}
                      onChange={(e) => setQuotaMemberDraft(e.target.value)} className="w-28" />
                    <Button size="sm" variant="secondary" loading={quotaMemberSaving} onClick={saveMemberQuota}>บันทึก</Button>
                    <span className="text-2xs text-slate-400">เว้นว่าง = ใช้ค่ากลางของแบรนด์</span>
                  </div>
                )}
              </div>

              {/* ใบสิทธิ์อินดิเคเตอร์ — ต่ออายุ/ถอนสิทธิ์ทีละใบได้จากตรงนี้ */}
              <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                <div className="text-[13px] font-semibold text-slate-700">สิทธิ์อินดิเคเตอร์ ({detailMember.indicators.length})</div>
                {detailMember.indicators.map((r) => {
                  const st = statusInfo(r);
                  return (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-800">{scriptName(r.pine_id)}</div>
                        <div className="text-2xs text-slate-500 mt-0.5">
                          หมดอายุ: {r.expiration ? new Date(r.expiration).toLocaleDateString("th-TH") : "ตลอดชีพ"}
                          {" · "}เริ่ม: {r.granted_at ? new Date(r.granted_at).toLocaleDateString("th-TH") : "—"}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`text-2xs font-semibold px-2 py-0.5 rounded-full border ${st.tone}`}>{st.label}</span>
                        <Button size="sm" variant="secondary" loading={extendBusy === r.id} onClick={() => extendIndicator(r, 30)}>ต่ออายุ 30 วัน</Button>
                        <button onClick={() => revoke(r)} disabled={busyRow === r.id} className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-50" title="ถอนสิทธิ์อินดิเคเตอร์นี้">
                          {busyRow === r.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                        </button>
                      </div>
                    </div>
                  );
                })}
                {detailMember.indicators.length === 0 && <div className="text-sm text-slate-400 text-center py-3">ถอนสิทธิ์ครบทุกอินดิเคเตอร์แล้ว</div>}
              </div>

              {/* ประวัติ Lot ย้อนหลัง 5 เดือน — ดูได้ว่าเดือนไหนผ่านโควตาบ้าง (ใช้ตัดสินต่ออายุ/เลื่อนขั้น) */}
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="text-[13px] font-semibold text-slate-700">
                    ประวัติ Lot ย้อนหลัง 5 เดือน
                    <span className="ml-1 text-2xs font-normal text-slate-400">(แยกตามเดือนปฏิทิน)</span>
                  </div>
                  <span className="text-2xs text-slate-400">โควตา {memberQuota.toFixed(2)} / เดือน</span>
                </div>
                {!detailMember.trade_id ? (
                  <div className="text-xs text-slate-400">ยังไม่มี Trade ID — ดูยอด Lot ไม่ได้</div>
                ) : lotHistory?.loading ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500"><Loader2 size={13} className="animate-spin" /> กำลังดึงจาก broker…</div>
                ) : lotHistory?.error ? (
                  <div className="text-xs text-rose-600">{lotHistory.error}</div>
                ) : (
                  <div className="grid grid-cols-5 gap-1.5">
                    {(lotHistory?.months || []).map((mo) => {
                      const failed = mo.ok === false;
                      const monthPassed = !failed && memberQuota > 0 && mo.lots >= memberQuota;
                      const monthExcluded = Number(mo.excluded_lots) || 0;
                      return (
                        <div key={mo.start} className={`rounded-lg border px-2 py-1.5 text-center ${monthPassed ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-slate-50"}`}>
                          <div className="text-2xs text-slate-500">{new Date(`${mo.start}T00:00:00+07:00`).toLocaleDateString("th-TH", { month: "short", year: "2-digit" })}</div>
                          {failed ? (
                            <div className="text-sm font-semibold text-slate-400" title={mo.error || "ดึงจาก broker ไม่สำเร็จ"}>—</div>
                          ) : (
                            <div className={`text-sm font-semibold ${monthPassed ? "text-emerald-700" : "text-slate-600"}`}>{Number(mo.lots).toFixed(2)}</div>
                          )}
                          {!failed && monthExcluded > 0 && (
                            <div className="text-[10px] text-slate-400" title="lot ที่ไม่เข้าเงื่อนไข rebate">+{monthExcluded.toFixed(2)}</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </Dialog>
    </div>
  );
}
