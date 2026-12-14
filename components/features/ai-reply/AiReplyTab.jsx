"use client";
// หน้า "AI ตอบแชท" (owner เท่านั้น · 14 ธ.ค. 69)
//   AI เงา (edge function ai-shadow) ร่างคำตอบทุกคำถามที่แอดมินตอบจริง แล้วให้คะแนนเทียบกับคำตอบจริง — ไม่ส่งหาลูกค้า
//   หน้านี้โชว์: ความแม่น 7 วัน/รายวัน · ถ้าให้ AI ตอบเฉพาะที่มั่นใจจะแม่นแค่ไหน · หมวดที่ยังอ่อน · log ทุกข้อ (เทียบคำตอบ AI กับแอดมิน)
//   และปุ่มเปิดระบบเรียนรู้ (cron ดึงคำตอบจริง chat_qa_extract + cron AI เงา ai_shadow ผ่าน manage-cron)
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Bot, CheckCircle2, Loader2, MessageCircle, Play, RefreshCw, Search, X } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useDashboard } from "@/components/dashboard/DashboardContext";

const TARGET = 0.9;
const VERDICTS = [
  { key: "all", label: "ทั้งหมด" },
  { key: "match", label: "ตอบตรง" },
  { key: "partial", label: "ต้องแก้" },
  { key: "miss", label: "ไม่ตรง" },
  { key: "wrong_info", label: "ข้อมูลผิด" },
];
const VERDICT_LABEL = { match: "ตอบตรง", partial: "ต้องแก้", miss: "ไม่ตรง", error: "ผิดพลาด" };

const pct = (v, d = 0) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(d)}%`);
const int = (n) => Number(n || 0).toLocaleString("th-TH");
const thTime = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" });
};
const thDay = (ymd) => {
  const d = new Date(`${ymd}T12:00:00+07:00`);
  return d.toLocaleDateString("th-TH", { day: "numeric", month: "short", timeZone: "Asia/Bangkok" });
};

async function call(body) {
  const { data, error } = await supabase.functions.invoke("ai-shadow", { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* ไม่มี body */ }
    throw new Error(msg);
  }
  if (data?.ok === false) throw new Error(data.error || "ไม่สำเร็จ");
  return data;
}

function DailyChart({ daily }) {
  const [tip, setTip] = useState(null);
  if (!daily?.length) return <div className="air-empty">ยังไม่มีข้อมูลรายวัน — รอ AI ประเมินรอบแรก (ทุก 10 นาที)</div>;
  return (
    <div className="air-chart">
      <div className="air-chart-plot" onMouseLeave={() => setTip(null)}>
        <div className="air-target" style={{ bottom: `${TARGET * 100}%` }}><span>เป้า 90%</span></div>
        {daily.map((d) => {
          const n = d.n || 1;
          return (
            <button key={d.date} type="button" className="air-col" onMouseEnter={() => setTip(d)} onFocus={() => setTip(d)}
              aria-label={`${thDay(d.date)} ตรง ${pct(d.match_rate)} จาก ${d.n} คำถาม`}>
              <span className="air-seg is-match" style={{ height: `${(d.match / n) * 100}%` }} />
              <span className="air-seg is-partial" style={{ height: `${(d.partial / n) * 100}%` }} />
              <span className="air-seg is-miss" style={{ height: `${(d.miss / n) * 100}%` }} />
            </button>
          );
        })}
        {tip && (
          <div className="air-tip" role="status">
            <b>{thDay(tip.date)}</b> · {int(tip.n)} คำถาม
            <span><i className="is-match" /> ตอบตรง {int(tip.match)} ({pct(tip.match_rate)})</span>
            <span><i className="is-partial" /> ต้องแก้ {int(tip.partial)}</span>
            <span><i className="is-miss" /> ไม่ตรง {int(tip.miss)}</span>
          </div>
        )}
      </div>
      <div className="air-xaxis">
        <span>{thDay(daily[0].date)}</span>
        {daily.length > 1 && <span>{thDay(daily[daily.length - 1].date)}</span>}
      </div>
      <div className="air-legend">
        <span><i className="is-match" /> ตอบตรง (ส่งแทนได้เลย)</span>
        <span><i className="is-partial" /> ต้องแก้ก่อนส่ง</span>
        <span><i className="is-miss" /> ไม่ตรง</span>
      </div>
    </div>
  );
}

function LogItem({ r, onOpenChat }) {
  return (
    <article className={`air-log is-${r.verdict}`}>
      <header className="air-log-head">
        <span className={`air-badge is-${r.verdict}`}>{VERDICT_LABEL[r.verdict] || r.verdict}{r.score != null && r.verdict !== "error" ? ` · ${r.score}` : ""}</span>
        {r.wrong_info && <span className="air-badge is-wrong"><AlertTriangle size={12} /> ข้อมูลผิด</span>}
        {r.category && <span className="air-cat">{r.category}</span>}
        <span className="air-log-meta">{r.customer_name || "ลูกค้า"} · {thTime(r.q_at)}</span>
        <button type="button" className="air-open" onClick={() => onOpenChat(r.chat_id)}><MessageCircle size={13} /> เปิดแชท</button>
      </header>
      <div className="air-q"><span>ลูกค้าถาม</span><p>{r.q_text}</p></div>
      <div className="air-compare">
        <div className="air-ans is-admin"><span>แอดมินตอบ{r.answered_by ? ` (${r.answered_by})` : ""}</span><p>{r.a_text || "(ส่งรูป)"}</p></div>
        <div className="air-ans is-ai"><span>AI จะตอบ{r.ai_confidence != null ? ` · มั่นใจ ${Math.round(r.ai_confidence * 100)}%` : ""}</span><p>{r.ai_reply || "—"}</p></div>
      </div>
      {r.reason && <p className="air-reason">{r.reason}</p>}
    </article>
  );
}

export default function AiReplyTab() {
  const { goToChat } = useDashboard();
  const [stats, setStats] = useState(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [verdict, setVerdict] = useState("all");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState([]);
  const [nextId, setNextId] = useState(null);
  const [listLoading, setListLoading] = useState(false);
  const [capDraft, setCapDraft] = useState("");

  const loadStats = useCallback(async () => {
    setErr("");
    try {
      const s = await call({ action: "stats", days: 30 });
      setStats(s);
      setCapDraft(String(s.config?.daily_cap ?? ""));
    } catch (e) { setErr(e.message); }
    setLoading(false);
  }, []);

  const loadList = useCallback(async (more = false) => {
    setListLoading(true);
    try {
      const r = await call({ action: "list", verdict, q: query.trim(), limit: 30, before_id: more ? nextId : undefined });
      setRows((cur) => (more ? [...cur, ...r.rows] : r.rows));
      setNextId(r.next_before_id);
    } catch (e) { setErr(e.message); }
    setListLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verdict, query, nextId]);

  useEffect(() => { loadStats(); }, [loadStats]);
  useEffect(() => {
    const t = setTimeout(() => loadList(false), query ? 350 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verdict, query]);

  const jobs = stats?.jobs || [];
  const jobsOff = jobs.length < 2 || jobs.some((j) => !j.scheduled || !j.enabled);
  const enabled = stats?.config?.enabled !== false;
  const last7 = stats?.last7;
  const best = useMemo(() => {
    // เกณฑ์ความมั่นใจต่ำสุดที่แม่นถึงเป้า (ต้องมีตัวอย่างพอ ≥ 20 ข้อ ไม่งั้นตัวเลขหลอกตา)
    const ok = (stats?.thresholds || []).filter((t) => t.n >= 20 && t.match_rate >= TARGET && !t.wrong_info);
    return ok[0] || null;
  }, [stats]);

  async function enableLearning() {
    setBusy("jobs"); setNote(""); setErr("");
    try {
      for (const key of ["chat_qa_extract", "ai_shadow"]) {
        const { data, error } = await supabase.functions.invoke("manage-cron", { body: { action: "save", key, enabled: true } });
        if (error || data?.ok === false) throw new Error(data?.error || error?.message || `เปิดงาน ${key} ไม่สำเร็จ`);
      }
      if (!enabled) await call({ action: "config", enabled: true });
      setNote("เปิดระบบเรียนรู้แล้ว — AI จะเริ่มประเมินภายใน 10 นาที");
      await loadStats();
    } catch (e) { setErr(e.message); }
    setBusy("");
  }

  async function saveConfig(patch) {
    setBusy("cfg"); setErr(""); setNote("");
    try {
      const r = await call({ action: "config", ...patch });
      setStats((s) => (s ? { ...s, config: r.config } : s));
      setCapDraft(String(r.config.daily_cap));
      setNote("บันทึกแล้ว");
    } catch (e) { setErr(e.message); }
    setBusy("");
  }

  async function runNow() {
    setBusy("run"); setErr(""); setNote("");
    try {
      const r = await call({ action: "run", max: 3, force: true });
      setNote(r.skipped ? `ไม่ได้ประเมิน: ${r.skipped}` : r.candidates === 0 ? "ไม่มีคำถามใหม่ที่แอดมินเพิ่งตอบให้ประเมิน" : `ประเมินเพิ่ม ${r.evaluated} ข้อ`);
      await Promise.all([loadStats(), loadList(false)]);
    } catch (e) { setErr(e.message); }
    setBusy("");
  }

  const k = stats?.knowledge;
  const staleDays = k?.last_pair_at ? Math.floor((Date.now() - Date.parse(k.last_pair_at)) / 86400_000) : null;

  return (
    <div className="air">
      <header className="cdb-head">
        <div>
          <h1 className="cdb-title">AI ตอบแชท</h1>
          <p className="cdb-sub">AI ร่างคำตอบเงียบ ๆ ทุกคำถามที่แอดมินตอบ แล้วเทียบกับคำตอบจริง — ยังไม่ส่งอะไรหาลูกค้า</p>
        </div>
        <div className="cdb-actions">
          <span className={`air-status ${enabled && !jobsOff ? "is-on" : ""}`}>
            <i /> {enabled && !jobsOff ? "กำลังเรียนรู้" : "ยังไม่ทำงาน"}
          </span>
          <button type="button" className="cdb-btn" onClick={() => { loadStats(); loadList(false); }} disabled={loading}>
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> รีเฟรช
          </button>
        </div>
      </header>

      {err && <div className="cdb-alert is-error"><AlertTriangle size={16} /> <span>{err}</span><button type="button" onClick={() => setErr("")} aria-label="ปิด"><X size={15} /></button></div>}
      {note && <div className="cdb-alert is-ok"><CheckCircle2 size={16} /> <span>{note}</span><button type="button" onClick={() => setNote("")} aria-label="ปิด"><X size={15} /></button></div>}

      {stats && (jobsOff || !enabled) && (
        <div className="air-setup">
          <Bot size={22} aria-hidden="true" />
          <div>
            <b>ระบบเรียนรู้ยังไม่ทำงาน</b>
            <p>
              {staleDays != null && staleDays > 2 ? `งานเก็บคำตอบจริงของแอดมินหยุดไป ${staleDays} วัน (ล่าสุด ${thTime(k.last_pair_at)}) — ` : ""}
              กดเปิดแล้วระบบจะเก็บคำตอบใหม่ของแอดมินทุก 10 นาที และให้ AI ลองตอบเทียบทุกข้อ (วันละไม่เกิน {int(stats.config?.daily_cap)} ข้อ)
            </p>
          </div>
          <button type="button" className="cdb-btn is-primary" onClick={enableLearning} disabled={busy === "jobs"}>
            {busy === "jobs" ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />} เปิดระบบเรียนรู้
          </button>
        </div>
      )}

      {loading && !stats ? (
        <div className="air-empty"><Loader2 size={18} className="animate-spin" /> กำลังโหลด…</div>
      ) : stats && (
        <>
          <section className="pa-tiles air-tiles" aria-label="สรุปความแม่น">
            <div className="pa-tile air-tile-main">
              <span>ความแม่น 7 วัน</span>
              <b className={last7?.match_rate >= TARGET ? "is-good" : ""}>{pct(last7?.match_rate)}</b>
              <small>ตอบตรง {int(last7?.match)} จาก {int(last7?.n)} ข้อ · เป้า 90%</small>
            </div>
            <div className="pa-tile">
              <span>ต้องแก้ก่อนส่ง</span>
              <b>{int(last7?.partial)}</b>
              <small>ไม่ตรง {int(last7?.miss)} ข้อ</small>
            </div>
            <div className="pa-tile">
              <span>ข้อมูลผิด</span>
              <b className={last7?.wrong_info ? "is-bad" : ""}>{int(last7?.wrong_info)}</b>
              <small>AI แต่ง/ขัดกับแอดมิน (7 วัน)</small>
            </div>
            <div className="pa-tile">
              <span>คำตอบจริงที่เรียนแล้ว</span>
              <b>{int(k?.pairs)}</b>
              <small>{k?.last_pair_at ? `ล่าสุด ${thTime(k.last_pair_at)}` : "ยังไม่มี"}</small>
            </div>
            <div className="pa-tile">
              <span>ประเมินวันนี้</span>
              <b>{int(stats.today_count)}</b>
              <small>โควตา {int(stats.config?.daily_cap)} ข้อ/วัน</small>
            </div>
          </section>

          <section className="pa-card air-card">
            <div className="air-card-head">
              <h2>ความแม่นรายวัน</h2>
              <span>30 วัน · {int(stats.totals?.n)} คำถาม · ตรง {pct(stats.totals?.match_rate)}</span>
            </div>
            <DailyChart daily={stats.daily} />
          </section>

          <div className="air-grid">
            <section className="pa-card air-card">
              <div className="air-card-head">
                <h2>ถ้าให้ AI ตอบเองเฉพาะข้อที่มั่นใจ</h2>
                <span>30 วัน</span>
              </div>
              <p className="air-hint">
                {best
                  ? <>ตอบเฉพาะข้อที่มั่นใจ ≥ {Math.round(best.min_conf * 100)}% จะแม่น <b>{pct(best.match_rate)}</b> และตอบได้ <b>{pct(best.coverage)}</b> ของคำถามทั้งหมด</>
                  : "ยังไม่มีเกณฑ์ไหนแม่นถึง 90% (หรือข้อมูลยังน้อยกว่า 20 ข้อ) — ให้ระบบเรียนรู้ต่ออีกสักพัก"}
              </p>
              <table className="air-table">
                <thead><tr><th>มั่นใจอย่างน้อย</th><th>ตอบได้</th><th>แม่น</th><th>ข้อมูลผิด</th></tr></thead>
                <tbody>
                  {(stats.thresholds || []).map((t) => (
                    <tr key={t.min_conf} className={t.n >= 20 && t.match_rate >= TARGET ? "is-good" : ""}>
                      <td>{t.min_conf ? `${Math.round(t.min_conf * 100)}%` : "ทุกข้อ"}</td>
                      <td>{pct(t.coverage)} <small>({int(t.n)})</small></td>
                      <td>{pct(t.match_rate)}</td>
                      <td>{int(t.wrong_info)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="pa-card air-card">
              <div className="air-card-head">
                <h2>แยกตามประเภทคำถาม</h2>
                <span>30 วัน</span>
              </div>
              {(stats.by_category || []).length === 0 ? <div className="air-empty">ยังไม่มีข้อมูล</div> : (
                <table className="air-table">
                  <thead><tr><th>ประเภท</th><th>ข้อ</th><th>แม่น</th><th>ข้อมูลผิด</th></tr></thead>
                  <tbody>
                    {stats.by_category.map((c) => (
                      <tr key={c.category}>
                        <td>{c.category}</td>
                        <td>{int(c.n)}</td>
                        <td>
                          <span className="air-meter" aria-hidden="true"><i style={{ width: `${(c.match_rate || 0) * 100}%` }} /></span>
                          {pct(c.match_rate)}
                        </td>
                        <td>{int(c.wrong_info)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>

          <section className="pa-card air-card">
            <div className="air-card-head">
              <h2>ตั้งค่า</h2>
            </div>
            <div className="air-settings">
              <label className="air-switch">
                <input type="checkbox" checked={enabled} disabled={busy === "cfg"} onChange={(e) => saveConfig({ enabled: e.target.checked })} />
                <span>ให้ AI ลองตอบเทียบเบื้องหลัง</span>
              </label>
              <label className="air-cap">
                <span>วันละไม่เกิน</span>
                <input type="number" min="0" max="2000" step="10" value={capDraft} onChange={(e) => setCapDraft(e.target.value)} />
                <span>ข้อ</span>
                <button type="button" className="cdb-btn" disabled={busy === "cfg" || String(stats.config?.daily_cap) === capDraft} onClick={() => saveConfig({ daily_cap: Number(capDraft) })}>บันทึก</button>
              </label>
              <button type="button" className="cdb-btn" onClick={runNow} disabled={!!busy}>
                {busy === "run" ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />} ประเมินตอนนี้ 3 ข้อ
              </button>
            </div>
            <p className="air-hint">ใช้ Claude ร่าง 1 ครั้ง + ตรวจ 1 ครั้งต่อคำถาม · AI เรียนจากคำตอบจริงของแอดมิน (90 วันล่าสุด) ข้อความบันทึก และคลังคำถาม–คำตอบ</p>
          </section>

          <section className="air-logs" aria-label="บันทึกการประเมิน">
            <div className="air-card-head">
              <h2>บันทึกการตอบเทียบ</h2>
            </div>
            <div className="cdb-filters">
              <div className="cdb-search-row">
                <label className="cdb-search">
                  <Search size={16} aria-hidden="true" />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ค้นคำถาม/คำตอบ" aria-label="ค้นคำถามหรือคำตอบ" />
                  {query && <button type="button" onClick={() => setQuery("")} aria-label="ล้างคำค้น"><X size={15} /></button>}
                </label>
              </div>
              <div className="cdb-chips" role="tablist" aria-label="กรองผล">
                {VERDICTS.map((v) => (
                  <button key={v.key} type="button" role="tab" aria-selected={verdict === v.key} className={`cdb-chip ${verdict === v.key ? "is-on" : ""}`} onClick={() => setVerdict(v.key)}>
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
            {rows.length === 0 && !listLoading && <div className="air-empty">ยังไม่มีบันทึก{verdict !== "all" || query ? "ที่ตรงตัวกรอง" : " — รอ AI ประเมินรอบแรก"}</div>}
            <div className="air-log-list">
              {rows.map((r) => <LogItem key={r.id} r={r} onOpenChat={(id) => goToChat({ id })} />)}
            </div>
            {listLoading && <div className="air-empty"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</div>}
            {nextId && !listLoading && <button type="button" className="cdb-btn air-more" onClick={() => loadList(true)}>ดูเพิ่ม</button>}
          </section>
        </>
      )}
    </div>
  );
}
