"use client";

// วิเคราะห์แต้ม (owner เท่านั้น · 14 ธ.ค. 69) — อ่านจาก points action "analytics"
//   ต่อวัน: แต้มรวม · แต้มในเวลา · แต้มนอกเวลา · ตอบในเวลา/นอกเวลา เฉลี่ยกี่วินาที
//   กรองรายคนได้ · กดแท่งในกราฟ = ดูวันนั้นแยกรายคน
// สีกราฟ: ในเวลา = ฟ้า, นอกเวลา = ส้ม (คู่ที่ผ่านการเช็คตาบอดสีแล้ว) — ตัวเลขทุกตัวมีในตารางด้วย
import { useEffect, useMemo, useState } from "react";
import { Loader2, Clock, Moon, Sun, Trophy, X } from "lucide-react";
import { callPoints, fmtPts, shortName, periodLabel } from "@/components/features/leaderboard/PointsPanels";

const sum = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
const avgSec = (secs, n) => (n > 0 ? secs / n : null);
// ค่ากลาง (median) — "ครึ่งหนึ่งของรอบตอบภายในกี่วิ" ไม่โดนรอบช้าผิดปกติไม่กี่รอบดึง
function median(cells, k) {
  const a = cells.flatMap((c) => (Array.isArray(c[k]) ? c[k] : [])).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

// แสดงเป็นวินาทีตามที่ owner ขอ · เกิน 2 นาทีมีนาทีกำกับให้นึกภาพออก
function SecText({ value, small = false }) {
  if (value == null) return <span className="pa-dim">—</span>;
  const s = Math.round(value);
  const min = s >= 120 ? (s >= 3600 ? `≈ ${(s / 3600).toFixed(1)} ชม.` : `≈ ${(s / 60).toFixed(1)} นาที`) : "";
  return (
    <span className="pa-sec">
      <b>{s.toLocaleString()}</b> วิ{min && !small && <i>{min}</i>}
    </span>
  );
}

function thDay(date, opts = { day: "numeric", month: "short" }) {
  try { return new Date(`${date}T12:00:00+07:00`).toLocaleDateString("th-TH", opts); } catch { return date; }
}
// "2026-12" → "ธ.ค. 69" (สั้น) หรือ "ธันวาคม 2569" (ยาว)
function thMonth(p, long = false) {
  if (long) return periodLabel(p);
  try { return new Date(`${p}-15T12:00:00+07:00`).toLocaleDateString("th-TH", { month: "short", year: "2-digit" }); } catch { return p; }
}

function aggregate(cells) {
  return {
    pts: sum(cells, "pts"), pts_office: sum(cells, "pts_office"), pts_off: sum(cells, "pts_off"),
    pts_tv: sum(cells, "pts_tv"), pts_other: sum(cells, "pts_other"),
    n_office: sum(cells, "n_office"), n_off: sum(cells, "n_off"),
    avg_office: avgSec(sum(cells, "sec_office"), sum(cells, "timed_office")),
    avg_off: avgSec(sum(cells, "sec_off"), sum(cells, "timed_off")),
    med_office: median(cells, "w_office"), med_off: median(cells, "w_off"),
    slow_office: sum(cells, "slow_office"), slow_off: sum(cells, "slow_off"),
  };
}

// scope "month" = รายวันในเดือนที่เลือก · "all" = ทุกเดือนรวมกัน แท่งละเดือน
export default function PointsAnalytics({ period, periods = [], onPeriod }) {
  const [scope, setScope] = useState("month");
  const [res, setRes] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState("");        // "" = ทุกคน
  const [day, setDay] = useState("");        // วัน (หรือเดือน ถ้าดูทั้งหมด) ที่เลือกจากกราฟ/ตาราง
  const [hover, setHover] = useState(null);  // { date, x }

  useEffect(() => {
    if (!period) return;
    let stop = false;
    setBusy(true); setErr(""); setDay(""); setHover(null);
    callPoints({ action: "analytics", period: scope === "all" ? "all" : period })
      .then((d) => { if (!stop) setRes(d); })
      .catch((e) => { if (!stop) setErr(e.message || "โหลดข้อมูลวิเคราะห์ไม่สำเร็จ"); })
      .finally(() => { if (!stop) setBusy(false); });
    return () => { stop = true; };
  }, [period, scope]);

  const allTime = res?.period === "all";
  const keyOf = (c) => (allTime ? c.date.slice(0, 7) : c.date);
  const label = (k, long = false) => (allTime ? thMonth(k, long) : thDay(k, long ? { weekday: "long", day: "numeric", month: "long" } : { weekday: "short", day: "numeric", month: "short" }));

  const nameOf = (email) => shortName(email, res?.staff?.find((s) => s.email === email)?.name);
  const cells = useMemo(() => (res?.cells || []).filter((c) => !who || c.staff === who), [res, who]);

  // ทุกวันของเดือน (ถึงวันนี้ ถ้าเป็นเดือนปัจจุบัน) หรือทุกเดือน (ดูทั้งหมด) — ช่วงที่ไม่มีแต้มเป็นแท่งว่าง ไม่หายไปจากแกน
  const days = useMemo(() => {
    if (!res?.range) return [];
    const out = [];
    const end = Math.min(new Date(res.range.end).getTime(), Date.now() + 7 * 3600e3);
    for (let t = new Date(res.range.start).getTime() + 7 * 3600e3; t < end; t += 86400e3) {
      const k = new Date(t).toISOString().slice(0, allTime ? 7 : 10);
      if (out[out.length - 1] !== k) out.push(k);
    }
    const byKey = new Map();
    for (const c of cells) { const k = keyOf(c); const a = byKey.get(k) || []; a.push(c); byKey.set(k, a); }
    return out.map((date) => ({ date, ...aggregate(byKey.get(date) || []) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res, cells]);

  const total = useMemo(() => aggregate(cells), [cells]);
  const dayCells = day ? cells.filter((c) => keyOf(c) === day) : cells;
  const staffRows = useMemo(() => {
    const m = new Map();
    for (const c of dayCells) { const a = m.get(c.staff) || []; a.push(c); m.set(c.staff, a); }
    return [...m.entries()].map(([email, cs]) => ({ email, ...aggregate(cs) })).sort((a, b) => b.pts - a.pts);
  }, [dayCells]);

  if (busy && !res) return <div className="pa-loading"><Loader2 className="animate-spin" size={18} /> กำลังคำนวณ…</div>;
  if (err) return <div className="pa-error">{err}</div>;
  if (!res) return null;

  // แกน y ปัดเป็นเลขกลมๆ (เช่น 0 / 500 / 1,000) ไม่ใช่ 462.8 / 925.5
  const rawMax = Math.max(1, ...days.map((d) => d.pts_office + d.pts_off));
  const mag = 10 ** Math.floor(Math.log10(rawMax / 2));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v * 2 >= rawMax) || rawMax / 2;
  const maxPts = step * 2;
  const ticks = [0, step, maxPts];
  const H = 180;
  const unit = allTime ? "เดือน" : "วัน";
  const hv = hover ? days.find((d) => d.date === hover.date) : null;

  return (
    <div className="pa">
      <div className="pa-head">
        <div>
          <h3>วิเคราะห์แต้มและความเร็วในการตอบ</h3>
          <p>เห็นเฉพาะ owner · เวลาตอบ = ตั้งแต่ลูกค้าทักจนแอดมินตอบครั้งแรกของรอบ · ค่าเฉลี่ยไม่นับรอบที่ค้างเกิน 24 ชม.</p>
        </div>
        <div className="pa-controls">
          <div className="pa-seg-toggle" role="tablist" aria-label="ช่วงเวลา">
            <button type="button" role="tab" aria-selected={scope === "month"} className={scope === "month" ? "is-on" : ""} onClick={() => setScope("month")}>รายเดือน</button>
            <button type="button" role="tab" aria-selected={scope === "all"} className={scope === "all" ? "is-on" : ""} onClick={() => setScope("all")}>ทั้งหมด</button>
          </div>
          {scope === "month" && (
            <select value={period} onChange={(e) => onPeriod?.(e.target.value)} className="pa-select" aria-label="เลือกเดือน">
              {(periods.length ? periods : [period]).map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
            </select>
          )}
          <select value={who} onChange={(e) => setWho(e.target.value)} className="pa-select" aria-label="เลือกพนักงาน">
            <option value="">ทุกคน</option>
            {(res.staff || []).map((s) => <option key={s.email} value={s.email}>{shortName(s.email, s.name)}</option>)}
          </select>
          {busy && <Loader2 className="animate-spin pa-dim" size={16} />}
        </div>
      </div>

      <div className="pa-tiles">
        <div className="pa-tile"><span><Trophy size={14} /> แต้มรวม{allTime ? "ทั้งหมด" : ""}</span><b>{fmtPts(total.pts)}</b><small>ตอบ {(total.n_office + total.n_off).toLocaleString()} รอบ · TV/ปรับ {fmtPts(total.pts_tv + total.pts_other)}</small></div>
        <div className="pa-tile"><span><i className="pa-key is-office" /> แต้มในเวลา</span><b>{fmtPts(total.pts_office)}</b><small>{total.n_office.toLocaleString()} รอบ</small></div>
        <div className="pa-tile"><span><i className="pa-key is-off" /> แต้มนอกเวลา</span><b>{fmtPts(total.pts_off)}</b><small>{total.n_off.toLocaleString()} รอบ</small></div>
        <div className="pa-tile"><span><Sun size={14} /> ตอบในเวลา เฉลี่ย</span><b><SecText value={total.avg_office} /></b><small>ครึ่งหนึ่งตอบภายใน <SecText value={total.med_office} small />{total.slow_office > 0 && ` · ค้างเกิน 24 ชม. ${total.slow_office} รอบ (ไม่นับ)`}</small></div>
        <div className="pa-tile"><span><Moon size={14} /> ตอบนอกเวลา เฉลี่ย</span><b><SecText value={total.avg_off} /></b><small>ครึ่งหนึ่งตอบภายใน <SecText value={total.med_off} small />{total.slow_off > 0 && ` · ค้างเกิน 24 ชม. ${total.slow_off} รอบ (ไม่นับ)`}</small></div>
      </div>

      <section className="pa-card">
        <div className="pa-card-head">
          <h4>แต้มตอบแชทราย{unit}{allTime ? "" : ` · ${periodLabel(period)}`}{who ? ` · ${nameOf(who)}` : ""}</h4>
          <div className="pa-legend">
            <span><i className="pa-key is-office" /> ในเวลา</span>
            <span><i className="pa-key is-off" /> นอกเวลา</span>
          </div>
        </div>
        <div className="pa-chart" onMouseLeave={() => setHover(null)}>
          <div className="pa-yaxis" style={{ height: H }}>
            {ticks.slice().reverse().map((t) => <span key={t}>{fmtPts(Math.round(t * 10) / 10)}</span>)}
          </div>
          <div className="pa-plot" style={{ height: H }}>
            {ticks.map((t) => <div key={t} className="pa-grid" style={{ bottom: `${(t / maxPts) * 100}%` }} />)}
            <div className="pa-bars" style={{ gridTemplateColumns: `repeat(${days.length || 1}, minmax(0, 1fr))` }}>
              {days.map((d) => {
                const hOff = (d.pts_off / maxPts) * 100;
                const hOffice = (d.pts_office / maxPts) * 100;
                return (
                  <button key={d.date} type="button"
                    className={`pa-bar ${day === d.date ? "is-on" : ""} ${day && day !== d.date ? "is-dim" : ""}`}
                    onClick={() => setDay((cur) => (cur === d.date ? "" : d.date))}
                    onMouseEnter={(e) => setHover({ date: d.date, x: e.currentTarget.offsetLeft + e.currentTarget.offsetWidth / 2 })}
                    onFocus={(e) => setHover({ date: d.date, x: e.currentTarget.offsetLeft + e.currentTarget.offsetWidth / 2 })}
                    aria-label={`${label(d.date)}: ในเวลา ${fmtPts(d.pts_office)} แต้ม นอกเวลา ${fmtPts(d.pts_off)} แต้ม`}>
                    <span className="pa-stack">
                      {d.pts_off > 0 && <span className="pa-seg is-off" style={{ height: `${hOff}%` }} />}
                      {d.pts_office > 0 && <span className="pa-seg is-office" style={{ height: `${hOffice}%` }} />}
                    </span>
                  </button>
                );
              })}
            </div>
            {hv && (
              <div className="pa-tip" style={{ left: hover.x }}>
                <b>{label(hv.date)}</b>
                <div>แต้มรวม <b>{fmtPts(hv.pts)}</b></div>
                <div><i className="pa-key is-office" /> ในเวลา {fmtPts(hv.pts_office)} · {hv.n_office} รอบ · เฉลี่ย <SecText value={hv.avg_office} small /></div>
                <div><i className="pa-key is-off" /> นอกเวลา {fmtPts(hv.pts_off)} · {hv.n_off} รอบ · เฉลี่ย <SecText value={hv.avg_off} small /></div>
              </div>
            )}
          </div>
          <div className="pa-xaxis" style={{ gridTemplateColumns: `repeat(${days.length || 1}, minmax(0, 1fr))` }}>
            {days.map((d, i) => <span key={d.date}>{allTime ? thMonth(d.date) : i === 0 || (i + 1) % 5 === 0 || i === days.length - 1 ? Number(d.date.slice(8)) : ""}</span>)}
          </div>
        </div>
      </section>

      <section className="pa-card">
        <div className="pa-card-head">
          <h4>{day ? `รายคน · ${label(day, true)}` : allTime ? "รายคน · ทั้งหมด" : "รายคน · ทั้งเดือน"}</h4>
          {day && <button type="button" className="pa-chip" onClick={() => setDay("")}>{allTime ? "ดูทั้งหมด" : "ดูทั้งเดือน"} <X size={12} /></button>}
        </div>
        {staffRows.length === 0 ? <div className="pa-empty">ไม่มีแต้มในช่วงนี้</div> : (
          <div className="pa-table-wrap">
            <table className="pa-table">
              <thead><tr>
                <th>คน</th><th className="num">แต้มรวม</th><th className="num">ในเวลา</th><th className="num">นอกเวลา</th>
                <th className="num">ตอบในเวลา เฉลี่ย</th><th className="num">ตอบนอกเวลา เฉลี่ย</th>
              </tr></thead>
              <tbody>
                {staffRows.map((r) => (
                  <tr key={r.email}>
                    <td>{nameOf(r.email)}</td>
                    <td className="num"><b>{fmtPts(r.pts)}</b></td>
                    <td className="num">{fmtPts(r.pts_office)} <small>· {r.n_office} รอบ</small></td>
                    <td className="num">{fmtPts(r.pts_off)} <small>· {r.n_off} รอบ</small></td>
                    <td className="num"><SecText value={r.avg_office} /></td>
                    <td className="num"><SecText value={r.avg_off} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="pa-card">
        <div className="pa-card-head"><h4><Clock size={14} /> ราย{unit}{who ? ` · ${nameOf(who)}` : ""}</h4></div>
        <div className="pa-table-wrap">
          <table className="pa-table">
            <thead><tr>
              <th>{allTime ? "เดือน" : "วันที่"}</th><th className="num">แต้มรวม</th><th className="num">ในเวลา</th><th className="num">นอกเวลา</th>
              <th className="num">ตอบในเวลา เฉลี่ย</th><th className="num">ตอบนอกเวลา เฉลี่ย</th>
            </tr></thead>
            <tbody>
              {days.slice().reverse().filter((d) => d.pts || d.n_office || d.n_off).map((d) => (
                <tr key={d.date} className={day === d.date ? "is-on" : ""} onClick={() => setDay((cur) => (cur === d.date ? "" : d.date))}>
                  <td>{label(d.date)}</td>
                  <td className="num"><b>{fmtPts(d.pts)}</b></td>
                  <td className="num">{fmtPts(d.pts_office)} <small>· {d.n_office} รอบ</small></td>
                  <td className="num">{fmtPts(d.pts_off)} <small>· {d.n_off} รอบ</small></td>
                  <td className="num"><SecText value={d.avg_office} /></td>
                  <td className="num"><SecText value={d.avg_off} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
