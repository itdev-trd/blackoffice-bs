"use client";

// หน้า "วันนี้" บนมือถือ (รีโนเวทตามต้นแบบ 14 ธ.ค. 69) — ตอบคำถามเดียว: "ตอนนี้ต้องรีบทำอะไร"
// จอคอมยังใช้หน้าภาพรวมเดิม (OverviewTab) · เลือกจาก app/(dashboard)/overview/page.jsx
// ฐานข้อมูล micro: โหลดครั้งเดียวตอนเปิดหน้า (ไม่มี polling) · ทุกคำขอเล็ก มี limit หรือเป็น head count
import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock, Megaphone, Search, Tv } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { chatPageIds, isReadOnlyChatPage, loadChatPageAccess } from "@/lib/constants/chat-pages";
import { ROUTE_PATH } from "@/components/dashboard/DashboardContext";
import { avatarTone } from "@/lib/utils/avatar-tone";

const OVERDUE_MIN = 10;
const int = (n) => Number(n || 0).toLocaleString("th-TH");

function ago(iso) {
  const ms = Date.now() - Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "";
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return "เมื่อกี้";
  if (m < 60) return `${m} นาที`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ชม.`;
  return `${Math.round(h / 24)} วัน`;
}

// เที่ยงคืนวันนี้ตามเวลาไทย (ไม่พึ่งโซนเวลาของเครื่อง)
function bangkokMidnightIso() {
  const now = new Date();
  const th = new Date(now.getTime() + 7 * 3600_000);
  return new Date(Date.UTC(th.getUTCFullYear(), th.getUTCMonth(), th.getUTCDate()) - 7 * 3600_000).toISOString();
}

function greeting() {
  const h = Number(new Date().toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "Asia/Bangkok" }));
  return h < 12 ? "สวัสดีตอนเช้า" : h < 17 ? "สวัสดีตอนบ่าย" : "สวัสดีตอนเย็น";
}

function Avatar({ row, className = "" }) {
  const initial = String(row?.customer_name || "?").trim().slice(0, 1).toUpperCase();
  return (
    <span className={`today-avatar ${avatarTone(row?.id || row?.customer_name)} ${className}`}>
      <span>{initial}</span>
      {row?.profile_pic && <img src={row.profile_pic} alt="" referrerPolicy="no-referrer" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
    </span>
  );
}

const chatHref = (id) => `${ROUTE_PATH.inbox}?chat=${encodeURIComponent(id)}`;

export default function TodayMobile({ perm }) {
  const [d, setD] = useState(null);
  const [ads, setAds] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  // ไม่มีปุ่มโหลดใหม่แล้ว (ต้นแบบ) — กลับมาที่แอปหลังห่างไปเกิน 1 นาที ดึงตัวเลขใหม่ให้เอง
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 60_000) setReloadKey((k) => k + 1);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    let dead = false;
    setD(null);
    (async () => {
      await loadChatPageAccess();
      const pages = chatPageIds().filter((id) => !isReadOnlyChatPage(id));
      const today = bangkokMidnightIso();
      const base = () => supabase.from("chat_customers");
      const [waitCount, waitRows, hot, hotToday, fresh] = await Promise.all([
        base().select("id", { count: "exact", head: true })
          .eq("awaiting_reply", true).is("blocked_at", null).is("not_interested_at", null).in("page_id", pages),
        // "ต้องรีบตอบ" = ลูกค้าทักใน 24 ชม. แล้วรอเกิน 10 นาที — ห้องค้างเก่าหลายวันดูได้ในหน้าแชท (ไม่งั้นตัวเลขพองไม่ขยับ)
        base().select("id, customer_name, profile_pic, last_message_at")
          .eq("awaiting_reply", true).is("blocked_at", null).is("not_interested_at", null).in("page_id", pages)
          .gte("last_message_at", new Date(Date.now() - 86_400_000).toISOString())
          .order("last_message_at", { ascending: false }).limit(200),
        // สถานะ "สนใจ" (แอดมินตั้งเอง — ปิด AI คัดกรองแล้ว 14 ธ.ค. 69)
        base().select("id, customer_name, profile_pic, last_message_at, lead_interest_by, awaiting_reply")
          .eq("lead_interest", "interested").is("blocked_at", null).in("page_id", pages)
          .order("last_message_at", { ascending: false }).limit(5),
        base().select("id", { count: "exact", head: true })
          .eq("lead_interest", "opened").gte("lead_interest_at", today).in("page_id", pages),
        base().select("source").gte("first_customer_message_at", today).in("page_id", pages).limit(1000),
      ]);
      const cutoff = Date.now() - OVERDUE_MIN * 60_000;
      const overdue = (waitRows.data || []).filter((r) => Date.parse(r.last_message_at) < cutoff);
      const bySource = { fb: 0, ig: 0, line: 0, tg: 0 };
      for (const r of fresh.data || []) {
        if (r.source === "line") bySource.line++;
        else if (r.source === "telegram") bySource.tg++;
        else if (r.source === "instagram") bySource.ig++;
        else if (r.source !== "comment") bySource.fb++;
      }
      if (dead) return;
      setD({
        waiting: waitCount.count || 0,
        overdue: overdue.length,
        longest: overdue.length ? ago(overdue[overdue.length - 1].last_message_at) : "",
        faces: overdue.slice(-3).reverse(),
        // "ตอบเลย" พาไปห้องที่รอนานที่สุดก่อน
        firstOverdue: overdue[overdue.length - 1]?.id || null,
        hot: hot.data || [],
        hotToday: hotToday.count || 0,
        fresh: bySource,
        freshTotal: bySource.fb + bySource.ig + bySource.line + bySource.tg,
        error: waitCount.error || hot.error ? "โหลดข้อมูลบางส่วนไม่สำเร็จ" : "",
      });
    })().catch(() => { if (!dead) setD({ error: "โหลดข้อมูลไม่สำเร็จ", hot: [], faces: [], fresh: { fb: 0, ig: 0, line: 0, tg: 0 } }); });
    return () => { dead = true; };
  }, [reloadKey]);

  // สิทธิ์ TradingView ที่จะหมดใน 3 วัน — นับตรง ๆ แบบ head (overview_counts ทั้งก้อนใช้ ~4 วิ เพราะนับทุกอย่าง)
  const [tvSoon3, setTvSoon3] = useState(null);
  useEffect(() => {
    let dead = false;
    const now = new Date();
    supabase.from("tv_external_members").select("id", { count: "exact", head: true })
      .gte("expiration", now.toISOString())
      .lte("expiration", new Date(now.getTime() + 3 * 86_400_000).toISOString())
      .then(({ count, error }) => { if (!dead) setTvSoon3(error ? "—" : count || 0); });
    return () => { dead = true; };
  }, [reloadKey]);

  // ค่าโฆษณา 30 วันจากแคชเดียวกับหน้าแคมเปญ (ไม่ยิง Meta ซ้ำ) — โหลดแยก ไม่ให้รอนาน
  useEffect(() => {
    let dead = false;
    (async () => {
      const stored = localStorage.getItem("ui.campaigns.adAccount") || "";
      let acct = stored;
      try { const j = JSON.parse(stored); if (j) acct = String(j); } catch { /* สตริงดิบ */ }
      acct = String(acct || "").replace(/^"|"$/g, "").trim();
      if (!acct) { if (!dead) setAds({ none: true }); return; }
      const { data } = await supabase.functions.invoke("list-campaigns", { body: { ad_account_id: acct, date_preset: "last_30d" } });
      let spend = 0, results = 0, active = 0;
      for (const c of data?.campaigns || []) {
        spend += Number(c?.metrics?.spend || 0);
        results += Number(c?.metrics?.result_value || 0);
        if (String(c?.effective_status || c?.status || "").toUpperCase() === "ACTIVE") active++;
      }
      if (!dead) setAds({ spend, results, active });
    })().catch(() => { if (!dead) setAds({ none: true }); });
    return () => { dead = true; };
  }, []);

  const dateLabel = new Date().toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Bangkok" });
  const me = String(perm?.email || "").split("@")[0];

  return (
    <div className="today">
      <header className="today-head">
        <div>
          <p>{dateLabel} · {greeting()}</p>
          <h1>วันนี้</h1>
        </div>
        {/* ค้นหา/โปรไฟล์ เปิดเมนูรวม (แถบบนซ่อนบนมือถือแล้ว · ข้อมูลโหลดใหม่เองเมื่อกลับมาที่แอป) */}
        <div className="today-head-actions">
          <button type="button" className="today-icon-btn" aria-label="ค้นหาหน้าและเมนู" onClick={() => window.dispatchEvent(new Event("nova:open-menu"))}>
            <Search size={20} />
          </button>
          <button type="button" className="today-me" aria-label="เมนูบัญชีผู้ใช้" title={perm?.email || ""} onClick={() => window.dispatchEvent(new Event("nova:open-menu"))}>
            {(me || "B").slice(0, 1).toUpperCase()}
          </button>
        </div>
      </header>

      {d?.error && <p className="today-error">{d.error}</p>}

      <section className="today-hero" aria-label="แชทที่ต้องรีบตอบ">
        <div className="today-hero-top">
          <span>ต้องรีบตอบ</span>
          <span className="today-hero-pill" title="นับเฉพาะแชทที่ลูกค้าทักมาใน 24 ชม.">เกิน {OVERDUE_MIN} นาที</span>
        </div>
        <div className="today-hero-figure">
          <strong>{d ? int(d.overdue) : "–"}</strong>
          <span>
            {!d ? "กำลังโหลด…" : d.overdue ? <>แชทรอตอบ<br />นานสุด {d.longest}</> : <>ตอบทันทุกห้องแล้ว<br />รอตอบทั้งหมด {int(d.waiting)} ห้อง</>}
          </span>
        </div>
        <div className="today-hero-foot">
          <div className="today-faces">{(d?.faces || []).map((r) => <Avatar key={r.id} row={r} />)}</div>
          <Link className="today-hero-cta" href={d?.firstOverdue ? chatHref(d.firstOverdue) : ROUTE_PATH.inbox}>
            ตอบเลย <ArrowRight size={16} strokeWidth={2.4} />
          </Link>
        </div>
      </section>

      <div className="today-grid today-grid-a">
        <Link href={ROUTE_PATH.inbox} className="today-card today-stat">
          <span className="today-stat-label is-hot"><span className="today-dot" /> เปิดบัญชี</span>
          <strong>{d ? int(d.hotToday) : "–"}</strong>
          <span className="today-muted">ตั้งสถานะวันนี้</span>
        </Link>
        <Link href={ROUTE_PATH.inbox} className="today-card today-stat">
          <span className="today-stat-label"><span className="today-dot" /> ทักใหม่</span>
          <strong>{d ? int(d.freshTotal) : "–"}</strong>
          <span className="today-muted">{d ? `FB ${d.fresh.fb} · LINE ${d.fresh.line} · IG ${d.fresh.ig}${d.fresh.tg ? ` · TG ${d.fresh.tg}` : ""}` : "วันนี้"}</span>
        </Link>
      </div>

      <section className="today-card today-hot" aria-label="ลูกค้าน่าปิดการขาย">
        <div className="today-card-head">
          <h2>ลูกค้าน่าปิดการขาย</h2>
          <Link href={`${ROUTE_PATH.inbox}?lead=interested`}>ดูทั้งหมด</Link>
        </div>
        {!d && <p className="today-muted today-pad">กำลังโหลด…</p>}
        {d && d.hot.length === 0 && <p className="today-muted today-pad">ยังไม่มีลูกค้าสถานะ "สนใจ" — ตั้งได้ในแผงข้อมูลลูกค้าของแต่ละแชท</p>}
        <ul className="today-list">
          {(d?.hot || []).map((r) => (
            <li key={r.id}>
              <Link href={chatHref(r.id)} className="today-row">
                <Avatar row={r} />
                <span className="today-row-text">
                  <b>{r.customer_name || "(ไม่มีชื่อ)"}</b>
                  <span>สนใจ{r.lead_interest_by ? ` · ตั้งโดย ${String(r.lead_interest_by).split("@")[0]}` : ""}</span>
                </span>
                <span className={`today-when ${r.awaiting_reply ? "is-waiting" : ""}`}>{r.awaiting_reply ? <Clock size={12} /> : null}{ago(r.last_message_at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="today-grid today-grid-b">
        <Link href={ROUTE_PATH.campaigns} className="today-card today-stat">
          <span className="today-stat-label"><Megaphone size={14} /> โฆษณา 30 วัน</span>
          <strong className="today-money">{!ads ? "–" : ads.none ? "—" : `฿${Math.round(ads.spend).toLocaleString("th-TH")}`}</strong>
          <span className="today-muted">{!ads ? "กำลังโหลด…" : ads.none ? "เปิดหน้าแคมเปญเพื่อเลือกบัญชี" : `ผลลัพธ์ ${int(ads.results)} · กำลังยิง ${ads.active}`}</span>
        </Link>
        <Link href={ROUTE_PATH.customerdb} className="today-card today-stat">
          <span className="today-stat-label is-warn"><Tv size={14} /> สิทธิ์ใกล้หมด</span>
          <strong>{tvSoon3 == null ? "–" : tvSoon3 === "—" ? "—" : int(tvSoon3)}</strong>
          <span className="today-muted">ภายใน 3 วัน</span>
        </Link>
      </div>
    </div>
  );
}
