"use client";

// กระดานแต้มโบนัส — อ่านจากสมุดแต้ม point_events ผ่านฟังก์ชัน `points` (ไม่คิดแต้มสดอีกแล้ว)
// แต้มทุกแต้มกดดูหลักฐานได้ · โต้แย้งได้ · owner ปิดยอดรายเดือนแล้วล็อก
// หน้าตา (14 ธ.ค. 69): หัวหน้าแบบเดียวกับ /customerdb · 3 อันดับแรกเป็นการ์ดเล็ก + ตารางทุกคน
// สไตล์ทั้งหมดอยู่ใน app/page-styles/leaderboard.css (คลาส .lb-*) ใช้ token กลาง → ธีมมืดเปลี่ยนตาม
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, Trophy, Lock, ChevronRight } from "lucide-react";
import { useDashboard } from "@/components/dashboard/DashboardContext";
import { Tabs } from "@/components/ui";
import {
  callPoints, fmtPts, shortName, periodLabel, StaffEventsDialog, DisputesPanel, RulesPanel, OwnerTools, LedgerSeal,
} from "@/components/features/leaderboard/PointsPanels";
import HolidayCalendar from "@/components/features/leaderboard/HolidayCalendar";
import PointsAnalytics from "@/components/features/leaderboard/PointsAnalytics";

// แยกแต้มตามประเภท — ใช้ทั้งการ์ด 3 อันดับแรก ตาราง และการ์ดมือถือ
function breakdown(u) {
  const k = u.by_kind || {};
  return {
    off: k.reply_offhours || 0,
    office: k.reply_office || 0,
    tv: (k.tv_grant || 0) + (k.tv_renew || 0),
    adj: (k.adjustment || 0) + (k.reversal || 0),
  };
}

function Num({ value, tone = "" }) {
  if (!value) return <span className="lb-num is-zero">–</span>;
  return <span className={`lb-num ${tone}`}>{fmtPts(value)}</span>;
}

export default function LeaderboardTab({ active = true }) {
  const { goToChat } = useDashboard();
  const [period, setPeriod] = useState("");
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [flash, setFlash] = useState(false);
  const [view, setView] = useState("board");
  // ?view=holidays — ลิงก์ตรงมาที่ปฏิทินวันหยุด (อ่านหลัง mount กัน hydration ไม่ตรงกับหน้าที่ prerender ไว้)
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get("view");
    if (["disputes", "rules", "holidays", "owner", "analytics"].includes(v)) setView(v);
  }, []);
  // มือถือ: แถบแท็บเลื่อนแนวนอน — เลื่อนให้แท็บที่เลือกอยู่ในจอเสมอ (เช่นเปิดจาก ?view=holidays)
  const tabsRef = useRef(null);
  useEffect(() => {
    const strip = tabsRef.current?.querySelector(".ds-tabs");
    const on = strip?.querySelector(".ds-tab.is-active");
    if (!strip || !on || strip.scrollWidth <= strip.clientWidth) return;
    const left = on.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
    if (left < strip.scrollLeft || left + on.offsetWidth > strip.scrollLeft + strip.clientWidth - 24) {
      strip.scrollTo({ left: Math.max(0, left - 16), behavior: "smooth" });
    }
  }, [view, res?.is_owner]);
  const [staff, setStaff] = useState(null);           // คนที่กดดูรายการแต้ม
  const nameOf = (u) => shortName(u?.email, u?.name);
  const initials = (u) => nameOf(u).slice(0, 2).toUpperCase();

  const load = useCallback(async (flashOnDone = false) => {
    setBusy(true); setErr("");
    try {
      const data = await callPoints({ action: "overview", ...(period ? { period } : {}) });
      setRes(data);
      if (!period) setPeriod(data.period);
      if (flashOnDone) { setFlash(true); setTimeout(() => setFlash(false), 900); }
    } catch (e) {
      setErr(e.message || "โหลดกระดานแต้มไม่สำเร็จ");
    }
    setBusy(false);
  }, [period]);

  useEffect(() => { if (active) load(); }, [period, active, load]);
  // ไม่ใช้ realtime (ฐานข้อมูล micro) — รีเฟรชเองทุก 60 วิ ตอนหน้าเปิดอยู่ หรือกดปุ่มรีเฟรช
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") load(true); }, 60000);
    return () => clearInterval(t);
  }, [active, load]);

  const board = res?.board || [];
  const top3 = board.slice(0, 3);
  const leader = Number(board[0]?.points) || 0;
  const open = (u) => setStaff(u);
  const onKey = (u) => (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(u); } };

  return (
    <div className="lb">
      {/* ═══ หัวหน้า — ชื่อ + แต้มรวม + เลือกเดือน/รีเฟรช ═══ */}
      <header className="lb-head">
        <div className="min-w-0">
          <h2 className="lb-title">กระดานแต้ม</h2>
          <p className="lb-sub">แต้มโบนัสรายเดือนจากการตอบแชท (นอก/ในเวลา) และการให้สิทธิ์ TradingView — กดชื่อเพื่อดูหลักฐานทุกแต้ม</p>
        </div>
        <div className="lb-actions">
          <div className={`lb-stat ${flash ? "is-flash" : ""}`} aria-live="polite">
            <span className="lb-stat-label">
              แต้มรวมทั้งหมด{view === "analytics" && period ? ` · ${periodLabel(period)}` : ""}
              {res?.status === "closed" && <span className="lb-stat-lock"><Lock size={11} /> ปิดยอดแล้ว</span>}
            </span>
            {/* ตอนยังไม่มีข้อมูลใช้ 0 สีจาง — สื่อว่า "ยังไม่มีแต้ม" โดยรูปแบบตัวเลขยังคงเดิม */}
            <b className={res ? "" : "is-empty"}>{res ? (res.total ?? 0).toLocaleString() : "0"}</b>
          </div>
          {view !== "analytics" && (
            <select aria-label="เลือกเดือน" className="lb-select" value={period} onChange={(e) => setPeriod(e.target.value)}>
              {(res?.periods || (period ? [period] : [])).map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
            </select>
          )}
          <button type="button" onClick={() => load()} disabled={busy} className="lb-btn" title="รีเฟรช" aria-label="รีเฟรช">
            {busy ? <Loader2 className="animate-spin" size={15} /> : <RefreshCw size={15} />}<span>รีเฟรช</span>
          </button>
        </div>
      </header>

      {/* ═══ แท็บมุมมอง — เลื่อนแนวนอนได้บนมือถือ ═══ */}
      <div className="lb-tabs" ref={tabsRef}>
        <Tabs value={view} onChange={setView} items={[
          { value: "board", label: "อันดับ" },
          { value: "disputes", label: "คำร้องโต้แย้ง", count: res?.open_disputes || undefined },
          { value: "rules", label: "เกณฑ์การนับแต้ม" },
          { value: "holidays", label: "ปฏิทินวันหยุด" },
          ...(res?.is_owner ? [{ value: "analytics", label: "วิเคราะห์" }, { value: "owner", label: "จัดการ (owner)" }] : []),
        ]} />
      </div>

      {res && res.status === "closed" && <div className="lb-seal"><LedgerSeal overview={res} /></div>}
      {err && <div className="lb-alert is-error">{err}</div>}

      {/* ═══ อันดับ ═══ */}
      {view === "board" && (board.length > 0 ? (
        <>
          {/* 3 อันดับแรก — การ์ดเล็ก กดเพื่อดูหลักฐาน */}
          <section className="lb-top" aria-label="3 อันดับแรก">
            {top3.map((u, i) => {
              const b = breakdown(u);
              return (
                <div key={u.email} role="button" tabIndex={0} className={`lb-top-card is-r${i + 1}`}
                  title="กดเพื่อดูหลักฐานทุกแต้ม" onClick={() => open(u)} onKeyDown={onKey(u)}>
                  <div className="lb-top-row">
                    <span className="lb-medal" aria-label={`อันดับ ${i + 1}`}>{i + 1}</span>
                    <span className="lb-avatar">{initials(u)}</span>
                    <div className="lb-top-who">
                      <span className="lb-top-name" title={u.email}>{nameOf(u)}</span>
                      <span className="lb-top-count">{u.count} รายการ{u.zero ? ` · ${u.zero} รายการ 0 แต้ม` : ""}</span>
                    </div>
                  </div>
                  <div className="lb-top-pts">
                    <b>{fmtPts(u.points)}</b><span>แต้ม</span>
                  </div>
                  <div className="lb-top-kinds">
                    <span><i className="lb-dot is-off" />นอกเวลา <b>{fmtPts(b.off)}</b></span>
                    <span><i className="lb-dot is-office" />ในเวลา <b>{fmtPts(b.office)}</b></span>
                    {!!b.tv && <span><i className="lb-dot is-tv" />TV <b>{fmtPts(b.tv)}</b></span>}
                    {!!b.adj && <span><i className="lb-dot is-adj" />ปรับ/หัก <b>{fmtPts(b.adj)}</b></span>}
                  </div>
                  <span className="lb-top-more">ดูหลักฐาน <ChevronRight size={13} /></span>
                </div>
              );
            })}
          </section>

          {/* ตารางทุกคน แยกตามประเภท — กดแถวเพื่อดูหลักฐาน */}
          <section className="lb-card">
            <div className="lb-card-head">
              <h4><Trophy size={15} /> แต้มทุกคน · {periodLabel(period)}</h4>
              <span className="lb-hint">กดชื่อเพื่อดูหลักฐาน</span>
            </div>

            {/* จอคอม: ตาราง */}
            <div className="lb-table-wrap">
              <table className="lb-table">
                <thead>
                  <tr>
                    <th className="lb-col-rank">#</th>
                    <th>ผู้ตอบ</th>
                    <th className="num">นอกเวลา</th>
                    <th className="num">ในเวลา</th>
                    <th className="num">TV</th>
                    <th className="num">ปรับ/หัก</th>
                    <th className="num lb-col-total">รวม</th>
                  </tr>
                </thead>
                <tbody>
                  {board.map((u, i) => {
                    const b = breakdown(u);
                    const share = leader > 0 ? Math.max(0, Math.min(100, (Number(u.points) / leader) * 100)) : 0;
                    return (
                      <tr key={u.email} tabIndex={0} className="lb-tr" onClick={() => open(u)} onKeyDown={onKey(u)} title="กดเพื่อดูหลักฐานทุกแต้ม">
                        <td className="lb-col-rank"><span className={`lb-rank ${i < 3 ? `is-r${i + 1}` : ""}`}>{i + 1}</span></td>
                        <td>
                          <div className="lb-person">
                            <span className="lb-avatar is-sm">{initials(u)}</span>
                            <span className="min-w-0">
                              <span className="lb-person-name" title={u.email}>{nameOf(u)}</span>
                              <span className="lb-person-sub">{u.count} รายการ{u.zero ? ` · ${u.zero} รายการ 0 แต้ม` : ""}</span>
                            </span>
                          </div>
                        </td>
                        <td className="num"><Num value={b.off} tone="is-off" /></td>
                        <td className="num"><Num value={b.office} /></td>
                        <td className="num"><Num value={b.tv} tone="is-tv" /></td>
                        <td className="num"><Num value={b.adj} tone={b.adj < 0 ? "is-neg" : "is-adj"} /></td>
                        <td className="num lb-col-total">
                          <b className="lb-total-pts">{fmtPts(u.points)}</b>
                          <span className="lb-share" aria-hidden="true"><span style={{ width: `${share}%` }} /></span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* มือถือ: รายการการ์ด */}
            <ol className="lb-list">
              {board.map((u, i) => {
                const b = breakdown(u);
                return (
                  <li key={u.email}>
                    <button type="button" className="lb-item" onClick={() => open(u)}>
                      <span className={`lb-rank ${i < 3 ? `is-r${i + 1}` : ""}`}>{i + 1}</span>
                      <span className="lb-item-body">
                        <span className="lb-person-name" title={u.email}>{nameOf(u)}</span>
                        <span className="lb-item-kinds">
                          {u.count} รายการ
                          {!!b.off && <> · นอกเวลา {fmtPts(b.off)}</>}
                          {!!b.office && <> · ในเวลา {fmtPts(b.office)}</>}
                          {!!b.tv && <> · TV {fmtPts(b.tv)}</>}
                          {!!b.adj && <> · ปรับ {fmtPts(b.adj)}</>}
                        </span>
                      </span>
                      <b className="lb-item-pts">{fmtPts(u.points)}</b>
                      <ChevronRight size={16} className="lb-item-chev" />
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        </>
      ) : (!busy && res) ? (
        <div className="lb-empty">
          <Trophy size={32} />
          <b>ยังไม่มีแต้มในช่วงนี้</b>
          <span>แต้มจะปรากฏเมื่อมีการตอบแชทหรือให้สิทธิ์ TradingView</span>
        </div>
      ) : (busy && !res) ? (
        <div className="lb-loading"><Loader2 className="animate-spin" size={16} /> กำลังโหลดกระดานแต้ม…</div>
      ) : null)}

      {view === "disputes" && period && <div className="lb-panel"><DisputesPanel period={period} isOwner={!!res?.is_owner} onChanged={() => load()} /></div>}
      {view === "rules" && res && <div className="lb-panel"><RulesPanel rules={res.rules} isOwner={!!res.is_owner} onChanged={() => load()} /></div>}
      {view === "holidays" && res && <div className="lb-panel"><HolidayCalendar isOwner={!!res.is_owner} onChanged={() => load()} /></div>}
      {view === "analytics" && res?.is_owner && period && <div className="lb-panel"><PointsAnalytics period={period} periods={res?.periods || []} onPeriod={setPeriod} onOpenChat={(id) => goToChat({ id })} /></div>}
      {view === "owner" && res?.is_owner && <div className="lb-panel"><OwnerTools overview={res} onChanged={() => load()} /></div>}

      <p className="lb-foot">
        <span aria-hidden="true">◆</span> แต้มทุกรายการบันทึกตอนทำงานจริง แก้/ลบไม่ได้ · คนตอบนับจากบัญชีที่ล็อกอิน · เห็นแต้มไม่ถูกต้องกด &quot;โต้แย้ง&quot; ได้ภายใน {res?.rules?.dispute_days ?? 3} วันหลังสิ้นเดือน
      </p>

      <StaffEventsDialog open={!!staff} period={period} staff={staff} isOwner={!!res?.is_owner}
        onClose={() => setStaff(null)} onOpenChat={(id) => goToChat({ id })} onChanged={() => load()} />
    </div>
  );
}
