"use client";

// ตารางแบบ Ads Manager — ไล่ดู แคมเปญ → ชุดโฆษณา → โฆษณา พร้อมตัวเลขจริงจาก Meta
// ปิด/เปิดได้ในตาราง (ผ่าน apply-ad-change ซึ่งเป็นประตูเดียวที่แตะบัญชีจริง)
// ทั้ง 3 ระดับใช้ renderer เดียวกัน เพราะ list-campaigns กับ list-children คืน shape metrics ตรงกัน
//
// ตั้งใจให้ "ดูข้อมูล + ปิด/เปิด" เท่านั้น — แก้กลุ่มเป้าหมาย/ครีเอทีฟ/งบ ยังต้องไป Ads Manager
// (Ads Manager มีระบบยืนยันหลายชั้นที่เลียนแบบไม่ได้ครบ ทำครึ่งๆ อันตรายกว่าไม่ทำ)

import { useState, useEffect, useCallback } from "react";
import {
  Loader2, RefreshCw, ChevronRight, Play, Pause, AlertTriangle, ChevronLeft, ExternalLink, Plus, X,
} from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { readFunctionErrorMessage } from "@/lib/utils/errors";

const RANGES = [
  ["today", "วันนี้"],
  ["yesterday", "เมื่อวาน"],
  ["last_7d", "7 วัน"],
  ["last_30d", "30 วัน"],
  ["last_90d", "90 วัน"],
  ["maximum", "ทั้งหมด"],
];

// สถานะที่ Meta ส่งกลับมีหลายสิบค่า จัดกลุ่มให้อ่านรู้เรื่อง — สีคุมด้วย .cmp-status.is-* ใน page-styles/campaigns.css
const STATUS_LABEL = {
  ACTIVE: ["กำลังแสดง", "on"],
  PAUSED: ["หยุดชั่วคราว", "off"],
  CAMPAIGN_PAUSED: ["แคมเปญหยุดอยู่", "off"],
  ADSET_PAUSED: ["ชุดโฆษณาหยุดอยู่", "off"],
  IN_PROCESS: ["กำลังตรวจ", "warn"],
  PENDING_REVIEW: ["รอ Meta ตรวจ", "warn"],
  DISAPPROVED: ["ถูกปฏิเสธ", "bad"],
  WITH_ISSUES: ["มีปัญหา", "bad"],
  DELETED: ["ลบแล้ว", "dim"],
  ARCHIVED: ["เก็บถาวร", "dim"],
};
function statusChip(effective) {
  const [label, tone] = STATUS_LABEL[effective] || [effective || "-", "off"];
  return <span className={`cmp-status is-${tone}`}><i aria-hidden="true" />{label}</span>;
}

// จำนวนเงินต้องแสดงทศนิยม 2 ตำแหน่งเสมอ — ตัวเลขพวกนี้ถูกเอาไปกระทบยอดกับฝ่ายบัญชี
// เดิม baht() ปัดเป็นจำนวนเต็ม ทำให้ ฿9,331.87 กลายเป็น ฿9,332 ซึ่งไม่ตรงกับ Ads Manager
// และ money2() เดิมใช้ toFixed ตรงๆ จึงไม่มีตัวคั่นหลักพัน (9331.87 แทน 9,331.87)
const money = (n) =>
  (n || n === 0 ? `฿${Number(n).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const int = (n) => (n || n === 0 ? Math.round(n).toLocaleString() : "—");
const pct = (n) => (n || n === 0 ? `${n.toFixed(2)}%` : "—");

// คอลัมน์ "ผลลัพธ์" ต้องตรงกับที่ Ads Manager นับ ซึ่งขึ้นกับ optimization_goal ของชุดโฆษณา
// ตอนนี้ backend ตัดสินให้แล้ว (_shared/ad-metrics.ts) หน้าเว็บแค่แสดง
//
// เดิมตรงนี้ไล่ลำดับตายตัว leads > conversations > link_clicks ซึ่งผิดกับแคมเปญที่ซื้อบทสนทนา:
// เทียบกับ Ads Manager แล้วของเราขึ้น 222 ลีด ทั้งที่ Meta รายงาน 386 บทสนทนา
// ต้นทุน/ผลลัพธ์เลยเพี้ยนตาม (฿42.04 แทน ฿24.18) — ตัวเลขในแคชยังไม่มี result_* จึงคงทางเดิมไว้เป็น fallback
function resultOf(m) {
  if (!m) return { label: "—", value: null, cost: null };
  if (m.result_type) {
    return { label: m.result_label || m.result_type, value: m.result_value ?? 0, cost: m.result_cost ?? null };
  }
  if (m.leads > 0) return { label: "ลีด", value: m.leads, cost: m.cpl };
  if (m.conversations > 0) return { label: "บทสนทนา", value: m.conversations, cost: m.spend / m.conversations };
  if (m.link_clicks > 0) return { label: "คลิกลิงก์", value: m.link_clicks, cost: m.spend / m.link_clicks };
  return { label: "—", value: null, cost: null };
}

const ACCT_KEY = "ui.campaigns.adAccount";

const LEVELS = {
  campaign: { title: "แคมเปญ", child: "adsets", childTitle: "ชุดโฆษณา" },
  adsets: { title: "ชุดโฆษณา", child: "ads", childTitle: "โฆษณา" },
  ads: { title: "โฆษณา", child: null, childTitle: null },
};

export default function AdsTable() {
  // อ่าน ad account จาก settings เอง — ไม่ต้องส่ง prop ผ่าน page → tab หลายชั้น
  const [adAccountId, setAdAccountId] = useState(undefined); // undefined = ยังไม่รู้, "" = ยังไม่ตั้ง
  const [accounts, setAccounts] = useState([]);
  useEffect(() => {
    // ยิงหลายบัญชีเป็นเรื่องปกติ — ให้สลับดูได้ในหน้านี้ โดยไม่ต้องไปแก้ค่าเริ่มต้นในหน้าตั้งค่า
    // จำบัญชีที่ดูล่าสุดไว้ใน localStorage ไม่ต้องเลือกใหม่ทุกครั้งที่เปิดหน้า
    let remembered = "";
    try { remembered = localStorage.getItem(ACCT_KEY) || ""; } catch { /* โหมดส่วนตัวอ่านไม่ได้ */ }
    supabase
      .from("settings")
      .select("value")
      .eq("key", "campaign_defaults")
      .maybeSingle()
      .then(({ data }) => setAdAccountId(remembered || String(data?.value?.ad_account_id || "").trim()));
    supabase.functions
      .invoke("list-ad-accounts", { body: {} })
      .then(({ data }) => setAccounts(Array.isArray(data?.accounts) ? data.accounts : []))
      .catch(() => setAccounts([]));
  }, []);

  // ดึงบัญชีโฆษณาเพิ่ม — ข้ามแคช 10 นาทีแล้วไล่ทุก Business Portfolio ที่ token เข้าถึง
  // บัญชีที่ไม่ขึ้นแม้กดแล้ว = token ไม่มีสิทธิ์ (ไม่ใช่บั๊ก) จึงบอกวิธีให้สิทธิ์ใน Meta ไปด้วย
  const [accBusy, setAccBusy] = useState(false);
  const [accMsg, setAccMsg] = useState(null);   // { ok, text, help?, businessId?, businessName? }
  async function fetchMoreAccounts() {
    setAccBusy(true); setAccMsg(null);
    const { data, error: fnErr } = await supabase.functions.invoke("list-ad-accounts", { body: { refresh: true } });
    setAccBusy(false);
    if (fnErr || !data?.ok) { setAccMsg({ ok: false, text: data?.error || (await readFunctionErrorMessage(fnErr)) || "ดึงบัญชีไม่สำเร็จ" }); return; }
    const next = Array.isArray(data.accounts) ? data.accounts : [];
    const before = new Set(accounts.map((a) => String(a.account_id)));
    const added = next.filter((a) => !before.has(String(a.account_id)));
    setAccounts(next);
    const biz = data.token_business;
    setAccMsg({
      ok: true,
      text: added.length
        ? `✓ พบบัญชีใหม่ ${added.length} บัญชี: ${added.map((a) => a.name || a.account_id).join(", ")} (ทั้งหมด ${next.length})`
        : `ไม่พบบัญชีใหม่ — ตอนนี้ระบบเห็น ${next.length} บัญชี`,
      help: !added.length,
      businessId: biz?.id, businessName: biz?.name,
    });
  }

  function pickAccount(id) {
    setAdAccountId(id);
    setPath([]);   // เปลี่ยนบัญชีแล้วต้องกลับไประดับแคมเปญ ไม่งั้น cursor ชี้ไปยัง node ของบัญชีเก่า
    setRows(null);
    try { localStorage.setItem(ACCT_KEY, id); } catch { /* ไม่ต้องจำก็ได้ */ }
  }
  const [range, setRange] = useState("last_30d");
  // เส้นทางที่เจาะลงมา: [] = ระดับแคมเปญ, [{id,name}] = อยู่ในแคมเปญนั้น (ดูชุดโฆษณา), 2 ชั้น = ดูโฆษณา
  const [path, setPath] = useState([]);
  const [rows, setRows] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [fetchedAt, setFetchedAt] = useState(null);

  const level = path.length === 0 ? "campaign" : path.length === 1 ? "adsets" : "ads";

  const load = useCallback(
    async (opts = {}) => {
      if (!adAccountId) return;
      setLoading(true);
      setError("");
      const body = { date_preset: range, ...(opts.refresh ? { refresh: true } : {}) };
      const { data, error: fnErr } =
        path.length === 0
          ? await supabase.functions.invoke("list-campaigns", { body: { ad_account_id: adAccountId, ...body } })
          : await supabase.functions.invoke("list-children", {
              // ad_account_id = บอกเซิร์ฟเวอร์ว่าใช้ token ของ portfolio ไหน (บัญชีจาก portfolio อื่น)
              body: { level: path.length === 1 ? "adsets" : "ads", parent_id: path[path.length - 1].id, ad_account_id: adAccountId, ...body },
            });
      setLoading(false);
      if (fnErr || data?.ok === false) {
        setError(fnErr ? await readFunctionErrorMessage(fnErr) : data?.error || "ดึงข้อมูลไม่สำเร็จ");
        setRows([]);
        return;
      }
      setRows(data?.campaigns || data?.nodes || []);
      setFetchedAt(data?.fetched_at || null);
    },
    [adAccountId, range, path]
  );

  useEffect(() => {
    load();
  }, [load]);

  async function toggle(row) {
    const turningOn = row.status !== "ACTIVE";
    const levelName = LEVELS[level].title;
    if (!confirm(`ยืนยัน${turningOn ? "เปิด" : "หยุด"}${levelName} "${row.name}" บน Meta จริง?`)) return;
    setBusyId(row.id);
    setError("");
    const { data, error: fnErr } = await supabase.functions.invoke("apply-ad-change", {
      // apply-ad-change ใช้ target_id/target_type (ไม่ใช่ node_id/level) และบังคับสิทธิ์ admin ฝั่ง server
      body: {
        action: turningOn ? "resume" : "pause",
        target_id: row.id,
        target_type: level === "campaign" ? "campaign" : level === "adsets" ? "adset" : "ad",
        ad_account_id: adAccountId,
      },
    });
    setBusyId("");
    if (fnErr || data?.ok === false) {
      setError(fnErr ? await readFunctionErrorMessage(fnErr) : data?.error || "เปลี่ยนสถานะไม่สำเร็จ");
      return;
    }
    // อ่านค่าจริงกลับจาก Meta ไม่เดาสถานะเอง — กันกรณี Meta ปรับเป็นอย่างอื่น (เช่น ติดรีวิว)
    load({ refresh: true });
  }

  if (adAccountId === undefined) {
    return (
      <div className="cmp-panel cmp-state">
        <Loader2 size={16} className="animate-spin" /> กำลังโหลดการตั้งค่า…
      </div>
    );
  }

  // ยังไม่ได้เลือกบัญชี — ให้เลือกได้จากที่นี่เลย ไม่ต้องเด้งไปหน้าตั้งค่า
  // (ไม่เลือกให้อัตโนมัติ เพราะแต่ละบัญชีเป็นเงินคนละก้อน ต้องให้คนตัดสินใจ)
  if (!adAccountId) {
    const usable = accounts.filter((a) => Number(a.status) === 1);
    return (
      <div className="cmp-panel cmp-pick">
        <div className="cmp-pick-warn">
          <AlertTriangle size={17} aria-hidden="true" />
          <div>ยังไม่ได้เลือกบัญชีโฆษณา — เลือกได้เลยด้านล่าง (ตั้งเป็นค่าเริ่มต้นถาวรได้ที่ ตั้งค่า → ค่าเริ่มต้นแคมเปญ)</div>
        </div>
        {accounts.length === 0 ? (
          <div className="cmp-muted">กำลังโหลดรายการบัญชี… ถ้าไม่ขึ้น ให้เช็ค Meta Token ในหน้าตั้งค่า</div>
        ) : (
          <div className="cmp-pick-list">
            {accounts.map((a) => {
              const id = String(a.account_id || a.id || "").replace(/^act_/, "");
              const disabled = Number(a.status) !== 1;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={disabled}
                  onClick={() => pickAccount(id)}
                  title={disabled ? a.status_label || "Meta จำกัดบัญชีนี้" : `ดูข้อมูลบัญชี ${a.name || id}`}
                  className={`cmp-pick-btn ${disabled ? "is-disabled" : ""}`}
                >
                  <span>{a.name || id}</span>
                  {a.currency ? <small>{a.currency}</small> : null}
                  {disabled ? <small>({a.status_label || "ใช้งานไม่ได้"})</small> : null}
                </button>
              );
            })}
          </div>
        )}
        {usable.length === 0 && accounts.length > 0 && (
          <div className="cmp-pick-bad">ทุกบัญชีถูก Meta จำกัดอยู่ — ต้องยืนยันตัวตน/อุทธรณ์ใน Ads Manager ก่อน</div>
        )}
      </div>
    );
  }

  const canDrill = !!LEVELS[level].child;
  const list = rows || [];
  const totals = list.reduce(
    (a, r) => ({
      spend: a.spend + (r.metrics?.spend || 0),
      impressions: a.impressions + (r.metrics?.impressions || 0),
      // การเข้าถึงเป็นจำนวนคน "ไม่ซ้ำ" การบวกข้ามแคมเปญจึงนับคนเดิมซ้ำได้
      // Ads Manager เองก็รวมแบบ dedup ให้ ตัวเลขนี้จึงเป็นขอบบน ไม่ใช่ค่าจริง — กำกับไว้ในหัวข้อ
      reach: a.reach + (r.metrics?.reach || 0),
    }),
    { spend: 0, impressions: 0, reach: 0 }
  );
  // สรุปผลลัพธ์ด้านบน — คำนวณจากแถวที่โหลดมาแล้ว (ไม่ยิง API เพิ่ม)
  // ผลลัพธ์คนละประเภท (ลีด/บทสนทนา/คลิก) บวกกันไม่ได้ความหมาย → บอกตรงๆ และไม่คิดต้นทุนเฉลี่ยให้
  const resList = list.map((r) => resultOf(r.metrics)).filter((x) => x.value !== null);
  const resLabels = [...new Set(resList.map((x) => x.label))];
  const resTotal = resList.reduce((n, x) => n + (Number(x.value) || 0), 0);
  const resSingle = resLabels.length === 1;
  const avgCost = resSingle && resTotal > 0 ? totals.spend / resTotal : null;
  const drill = (r) => setPath([...path, { id: r.id, name: r.name }]);

  const toggleBtn = (r) => {
    const on = r.status === "ACTIVE";
    return (
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => toggle(r)}
        disabled={busyId === r.id}
        title={on ? "หยุดชั่วคราว" : "เปิดแสดง"}
        aria-label={`${on ? "หยุด" : "เปิด"} ${r.name}`}
        className={`cmp-switch ${on ? "is-on" : ""}`}
      >
        <span>
          {busyId === r.id ? <Loader2 size={11} className="animate-spin" /> : on ? <Play size={10} /> : <Pause size={10} />}
        </span>
      </button>
    );
  };

  return (
    <div className="cmp-ads">
      {/* แถบเครื่องมือ: บัญชี + ดึงบัญชีเพิ่ม · ช่วงวัน + รีเฟรช (มือถือ: ช่วงวันปัดซ้ายขวาแถวเดียว) */}
      <section className="cmp-toolbar" aria-label="บัญชีและช่วงวัน">
        <div className="cmp-toolbar-acct">
          {accounts.length > 0 && (
            <select
              value={adAccountId || ""}
              onChange={(e) => pickAccount(e.target.value)}
              title="สลับบัญชีโฆษณา"
              aria-label="บัญชีโฆษณา"
              className="cdb-select cmp-acct"
            >
              {accounts.map((a) => {
                const id = String(a.account_id || a.id || "").replace(/^act_/, "");
                const disabled = Number(a.status) !== 1;
                return (
                  <option key={id} value={id} disabled={disabled}>
                    {a.name || id}{disabled ? ` · ${a.status_label || "ใช้งานไม่ได้"}` : ""}
                  </option>
                );
              })}
            </select>
          )}
          <button
            type="button"
            onClick={fetchMoreAccounts}
            disabled={accBusy}
            title="ดึงรายชื่อบัญชีโฆษณาจาก Meta ใหม่ทั้งหมด (ไม่ใช้แคช)"
            className="cdb-btn cmp-btn"
          >
            {accBusy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}<span>ดึงบัญชีเพิ่ม</span>
          </button>
        </div>
        <div className="cmp-toolbar-range">
          <div className="cmp-range" role="tablist" aria-label="ช่วงวัน">
            {RANGES.map(([v, l]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={range === v}
                onClick={() => setRange(v)}
                className={range === v ? "is-on" : ""}
              >
                {l}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => load({ refresh: true })}
            disabled={loading}
            className="cdb-btn cmp-btn cmp-refresh"
            title="ดึงตัวเลขล่าสุดจาก Meta"
            aria-label="รีเฟรช"
          >
            {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}<span>รีเฟรช</span>
          </button>
        </div>
      </section>

      {accMsg && (
        <div className={`cmp-alert ${accMsg.ok ? "is-ok" : "is-error"}`} role="status">
          <button type="button" onClick={() => setAccMsg(null)} className="cmp-alert-x" title="ปิด" aria-label="ปิด"><X size={14} /></button>
          <div className="cmp-alert-title">{accMsg.text}</div>
          {accMsg.help && (
            <div className="cmp-alert-help">
              <div>บัญชีที่อยู่คนละ Business Portfolio กับ token ของระบบจะไม่ขึ้น ต้องให้สิทธิ์ใน Meta ก่อน:</div>
              <ol>
                <li>
                  เปิด Business Settings ของ portfolio ที่เป็นเจ้าของบัญชี (เช่น ADS 1Shot) → บัญชีโฆษณา → เลือกบัญชี → <b>มอบหมายพาร์ทเนอร์</b>
                  {accMsg.businessId
                    ? <> → ใส่ Business ID <b className="font-mono select-all">{accMsg.businessId}</b>{accMsg.businessName ? ` (${accMsg.businessName})` : ""}</>
                    : <> → ใส่ Business ID ของ portfolio ที่สร้าง token ของระบบ</>}
                </li>
                <li>เปิด Business Settings ของ {accMsg.businessName || "portfolio ที่สร้าง token"} → ผู้ใช้ระบบ (System users) → เลือกผู้ใช้ของ token → <b>มอบหมายสินทรัพย์</b> → เลือกบัญชีนั้น</li>
                <li>กลับมากด &quot;ดึงบัญชีเพิ่ม&quot; อีกครั้ง</li>
              </ol>
            </div>
          )}
        </div>
      )}
      {error && <div className="cdb-alert is-error">{error}</div>}

      {/* สรุปตัวเลขของรายการที่เห็นอยู่ */}
      {list.length > 0 && (
        <div className="cmp-kpis">
          <div className="cmp-kpi">
            <span>ใช้จ่ายไป</span>
            <b>{money(totals.spend)}</b>
            <small>{list.length} {LEVELS[level].title}</small>
          </div>
          <div className="cmp-kpi">
            <span>ผลลัพธ์</span>
            <b>{resList.length ? int(resTotal) : "—"}</b>
            <small>{resList.length ? (resSingle ? resLabels[0] : "รวมหลายประเภท") : "ยังไม่มีผลลัพธ์"}</small>
          </div>
          <div className="cmp-kpi">
            <span>ต้นทุน/ผลลัพธ์</span>
            <b>{money(avgCost)}</b>
            <small>{avgCost !== null ? "เฉลี่ยทั้งหมด" : resLabels.length > 1 ? "ผลลัพธ์ต่างประเภท ดูรายแถว" : "—"}</small>
          </div>
          <div className="cmp-kpi">
            <span>อิมเพรสชัน</span>
            <b>{int(totals.impressions)}</b>
            <small title="ผลรวมตรงๆ ยังไม่ตัดคนซ้ำระหว่างแคมเปญ จึงสูงกว่าตัวเลขรวมใน Ads Manager ได้">เข้าถึง ~{int(totals.reach)}</small>
          </div>
        </div>
      )}

      <section className={`cmp-list ${loading && rows ? "is-loading" : ""}`} aria-label={LEVELS[level].title}>
        {/* หัวรายการ: เส้นทางที่เจาะลงมา */}
        <div className="cmp-list-head">
          {path.length > 0 && (
            <button type="button" onClick={() => setPath(path.slice(0, -1))} className="cmp-back" title="ย้อนกลับ" aria-label="ย้อนกลับ">
              <ChevronLeft size={16} />
            </button>
          )}
          <nav className="cmp-crumbs" aria-label="เส้นทาง">
            <button type="button" onClick={() => setPath([])} className={path.length === 0 ? "is-here" : ""}>
              แคมเปญ
            </button>
            {path.map((p, i) => (
              <span key={p.id} className="cmp-crumb">
                <ChevronRight size={13} aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setPath(path.slice(0, i + 1))}
                  title={p.name}
                  className={i === path.length - 1 ? "is-here" : ""}
                >
                  {p.name}
                </button>
              </span>
            ))}
          </nav>
          {path.length > 0 && <span className="cmp-level">{LEVELS[level].title}</span>}
          {loading && rows && <Loader2 size={14} className="animate-spin cmp-list-spin" aria-label="กำลังโหลด" />}
        </div>

        {/* จอคอม: ตาราง */}
        {list.length > 0 && (
          <div className="cmp-table-wrap">
            <table className="cmp-table">
              <thead>
                <tr>
                  <th className="cmp-col-toggle">เปิด/ปิด</th>
                  <th className="cmp-col-name">ชื่อ</th>
                  <th>สถานะ</th>
                  <th className="num">งบ/วัน</th>
                  <th className="num">ผลลัพธ์</th>
                  <th className="num">ต้นทุน/ผลลัพธ์</th>
                  <th className="num">ใช้จ่ายไป</th>
                  <th className="num">อิมเพรสชัน</th>
                  <th className="num cmp-col-xl">การเข้าถึง</th>
                  <th className="num">CTR</th>
                  {canDrill && <th className="cmp-col-drill" aria-label={LEVELS[level].childTitle} />}
                </tr>
              </thead>
              <tbody>
                {list.map((r) => {
                  const res = resultOf(r.metrics);
                  return (
                    <tr key={r.id}>
                      <td className="cmp-col-toggle">{toggleBtn(r)}</td>
                      <td className="cmp-col-name">
                        <div className="cmp-name-cell">
                          {r.thumbnail && <img src={r.thumbnail} alt="" className="cmp-thumb" />}
                          <div className="min-w-0">
                            {canDrill ? (
                              <button type="button" className="cmp-name is-link" title={`${r.name} — ดู${LEVELS[level].childTitle}`} onClick={() => drill(r)}>
                                {r.name}
                              </button>
                            ) : (
                              <div className="cmp-name" title={r.name}>{r.name}</div>
                            )}
                            {r.objective && <div className="cmp-obj">{r.objective}</div>}
                          </div>
                        </div>
                      </td>
                      <td>{statusChip(r.effective_status)}</td>
                      <td className="num">{money(r.daily_budget_thb)}</td>
                      <td className="num">
                        <b>{int(res.value)}</b>
                        {res.value !== null && <small>{res.label}</small>}
                      </td>
                      <td className="num">{money(res.cost)}</td>
                      <td className="num"><b>{money(r.metrics?.spend)}</b></td>
                      <td className="num">{int(r.metrics?.impressions)}</td>
                      <td className="num cmp-col-xl">{int(r.metrics?.reach)}</td>
                      <td className="num">{pct(r.metrics?.ctr)}</td>
                      {canDrill && (
                        <td className="cmp-col-drill">
                          <button type="button" onClick={() => drill(r)} className="cmp-drill">
                            {LEVELS[level].childTitle} <ChevronRight size={13} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6}>รวม {list.length} รายการ</td>
                  <td className="num">{money(totals.spend)}</td>
                  <td className="num">{int(totals.impressions)}</td>
                  <td className="num cmp-col-xl" title="ผลรวมตรงๆ ยังไม่ตัดคนซ้ำระหว่างแคมเปญ จึงสูงกว่าตัวเลขรวมใน Ads Manager ได้">
                    ~{int(totals.reach)}
                  </td>
                  <td colSpan={canDrill ? 2 : 1} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {/* มือถือ: การ์ดต่อรายการ */}
        {list.length > 0 && (
          <ul className="cmp-cards">
            {list.map((r) => {
              const res = resultOf(r.metrics);
              return (
                <li key={r.id} className="cmp-card">
                  <div className="cmp-card-top">
                    {r.thumbnail && <img src={r.thumbnail} alt="" className="cmp-thumb" />}
                    <div className="cmp-card-id">
                      {canDrill ? (
                        <button type="button" className="cmp-card-name" onClick={() => drill(r)}>{r.name}</button>
                      ) : (
                        <div className="cmp-card-name">{r.name}</div>
                      )}
                      <div className="cmp-card-sub">
                        {statusChip(r.effective_status)}
                        {r.objective && <span className="cmp-obj">{r.objective}</span>}
                      </div>
                    </div>
                    {toggleBtn(r)}
                  </div>
                  <dl className="cmp-metrics">
                    <div><dt>ใช้จ่ายไป</dt><dd><b>{money(r.metrics?.spend)}</b></dd></div>
                    <div><dt>{res.value !== null ? res.label : "ผลลัพธ์"}</dt><dd><b>{int(res.value)}</b></dd></div>
                    <div><dt>ต้นทุน/ผล</dt><dd>{money(res.cost)}</dd></div>
                    <div><dt>CTR</dt><dd>{pct(r.metrics?.ctr)}</dd></div>
                  </dl>
                  <div className="cmp-card-foot">
                    <span>งบ/วัน <b>{money(r.daily_budget_thb)}</b></span>
                    <span>อิมเพรสชัน <b>{int(r.metrics?.impressions)}</b></span>
                    {canDrill && (
                      <button type="button" onClick={() => drill(r)} className="cmp-drill">
                        ดู{LEVELS[level].childTitle} <ChevronRight size={14} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {loading && !rows && (
          <div className="cmp-state">
            <Loader2 size={16} className="animate-spin" /> กำลังดึงข้อมูลจาก Meta…
          </div>
        )}
        {rows && rows.length === 0 && !loading && (
          <div className="cmp-state is-empty">
            {path.length > 0 && (
              <button type="button" onClick={() => setPath(path.slice(0, -1))} className="cmp-drill">
                <ChevronLeft size={14} /> ย้อนกลับ
              </button>
            )}
            <div>ไม่มี{LEVELS[level].title}ในช่วงวันที่เลือก</div>
          </div>
        )}

        <div className="cmp-list-foot">
          <span>
            {fetchedAt ? `ข้อมูลเมื่อ ${new Date(fetchedAt).toLocaleString("th-TH")}` : ""}
            {" · แก้กลุ่มเป้าหมาย/ครีเอทีฟ/งบ ต้องทำใน Ads Manager"}
          </span>
          <a
            href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${String(adAccountId).replace(/^act_/, "")}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            เปิดใน Ads Manager <ExternalLink size={11} />
          </a>
        </div>
      </section>
    </div>
  );
}
