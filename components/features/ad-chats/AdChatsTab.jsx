"use client";
// หน้า "แอดไหนได้ลูกค้า" — ตอบคำถามว่าเงินโฆษณาที่ยิงไป แอดตัวไหนทำให้เกิดแชทและเปิดบัญชีจริง
// ที่มาของข้อมูลมี 2 ทาง (นับรวมกันในตารางเดียว แต่แยกคอลัมน์ให้เห็น):
//   1. DM จากแอด  — entry_ad_id ที่ Meta ส่งมากับ event referral ตอนลูกค้ากดจากโฆษณา
//   2. คอมเมนต์ใต้แอด — comment_ad_ids ที่ระบบ map จากโพสต์ของโฆษณา
// "เปิดบัญชีแล้ว" ใช้ stage = account_opened (ตรงกับที่แอดมินกดยืนยันในระบบ)
//
// แยก "ลูกค้าใหม่ / ลูกค้าเก่า" ด้วย: เวลากดแอดครั้งแรก เทียบกับ เวลาที่คุยกับเพจครั้งแรก
// เพราะบางแอดคนที่ทักมาคือลูกค้าที่คุยกันอยู่แล้ว ถ้านับรวมกันจะอ่านผิดว่าแอดหาคนใหม่ได้เท่าไร
// เกณฑ์เต็มอยู่ในกล่อง "ตัวเลขในหน้านี้นับมาจากไหน" ด้านล่าง และในฟังก์ชัน app_ad_chat_rooms
//
// หน้าตา (รีดีไซน์ 14 ธ.ค. 69 — ภาษาเดียวกับ /customerdb และหน้าวิเคราะห์แต้ม) · CSS อยู่ที่ app/page-styles/ad-chats.css
//   จอคอม: ตารางแอด กดแถวเพื่อดูรายชื่อ · มือถือ (<1024px): การ์ดต่อแอด แตะเพื่อดูรายชื่อ
import { useCallback, useEffect, useState } from "react";
import { Megaphone, RefreshCw, Info, ChevronRight, ChevronDown, MessageSquare, Repeat, Sparkles, HelpCircle, Search, X } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import Spinner from "@/components/shared/Spinner";
import { EmptyState } from "@/components/ui";

const RANGES = [
  { key: "7", label: "7 วัน", days: 7 },
  { key: "30", label: "30 วัน", days: 30 },
  { key: "all", label: "ทั้งหมด", days: null },
];

const n = (v) => Number(v || 0);
const th = (v) => n(v).toLocaleString("th-TH");
// เลข 0 ให้จางลง สายตาจะได้ไปหยุดที่แอดที่มีผลจริง
const Num = ({ v, tone = "" }) => <span className={n(v) ? tone : "adc-zero"}>{th(v)}</span>;
const closeRate = (a) => (n(a.new_cust) ? `${Math.round((n(a.opened_new) / n(a.new_cust)) * 100)}%` : "—");

export default function AdChatsTab({ active = true, onOpenChat }) {
  const [ads, setAds] = useState(null);
  const [totals, setTotals] = useState(null);
  const [err, setErr] = useState("");
  const [range, setRange] = useState("30");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("chats");
  // รายชื่อคนที่ทักมาต่อแอด — ดึงตอนกดเปิดเท่านั้น (ไม่ดึงล่วงหน้าทุกแอด)
  const [openAd, setOpenAd] = useState(null);
  const [people, setPeople] = useState({});     // { [ad_id]: rows | "loading" | { error } }

  // รวมยอดฝั่งฐานข้อมูล (RPC) — ดึงแถวมานับเองไม่ได้เพราะ PostgREST คืนได้สูงสุด 1,000 แถว
  // ข้อมูลจะเพี้ยนเงียบ ๆ ทันทีที่ลูกค้าเกินพันคน
  const load = useCallback(async () => {
    try {
      const days = RANGES.find((r) => r.key === range)?.days ?? null;
      const [statsRes, totalsRes] = await Promise.all([
        supabase.rpc("app_ad_chat_stats", { p_days: days }),
        supabase.rpc("app_ad_chat_totals", { p_days: days }),
      ]);
      if (statsRes.error) throw statsRes.error;
      if (totalsRes.error) throw totalsRes.error;
      setAds(statsRes.data || []);
      setTotals(totalsRes.data?.[0] || { total: 0, with_ad: 0, opened: 0 });
      setPeople({});          // ช่วงเวลาเปลี่ยน = รายชื่อที่แคชไว้ใช้ไม่ได้แล้ว
      setErr("");
    } catch (e) {
      setErr(e?.message || "โหลดข้อมูลไม่สำเร็จ");
      setAds([]);
    }
  }, [range]);

  useEffect(() => { if (active) { setAds(null); load(); } }, [active, load]);

  // กดที่แถว = เปิด/ปิดรายชื่อคนที่ทักมาจากแอดนั้น
  const toggleAd = useCallback(async (adId) => {
    if (openAd === adId) { setOpenAd(null); return; }
    setOpenAd(adId);
    if (people[adId] && people[adId] !== "loading" && !people[adId]?.error) return;   // มีแล้วไม่ต้องดึงซ้ำ
    setPeople((p) => ({ ...p, [adId]: "loading" }));
    const days = RANGES.find((r) => r.key === range)?.days ?? null;
    const { data, error } = await supabase.rpc("app_ad_chat_people", { p_ad_id: adId, p_days: days });
    setPeople((p) => ({ ...p, [adId]: error ? { error: error.message || "โหลดรายชื่อไม่สำเร็จ" } : (data || []) }));
  }, [openAd, people, range]);

  const fmt = (v) => (v == null ? "—" : new Date(v).toLocaleString("th-TH", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }));
  const visibleAds = (ads || []).filter((ad) => `${ad.ad_name || ""} ${ad.ad_id || ""}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(b[sort] || 0) - Number(a[sort] || 0));

  const unknownSource = Math.max(0, n(totals?.total) - n(totals?.with_ad));
  const tiles = [
    { key: "total", label: "ลูกค้าทั้งหมดในช่วงนี้", value: totals?.total,
      title: "ทุกห้องแชท/คอมเมนต์ที่เข้าระบบในช่วงนี้ (ไม่นับที่บล็อกว่าสแปม)",
      note: <>เปิดบัญชีแล้วทั้งหมด <b>{th(totals?.opened)}</b></> },
    { key: "with_ad", label: "รู้ที่มาจากแอด", value: totals?.with_ad,
      title: "ห้องที่ผูกกับ ad_id ได้",
      note: <>ไม่รู้ที่มา <b>{th(unknownSource)}</b></> },
    { key: "new", label: "ลูกค้าใหม่จากแอด", value: totals?.ad_new, tone: "is-new",
      title: "ทักครั้งแรกพร้อมกับการกดแอด — คนที่แอดหามาได้จริง",
      note: "คนใหม่ที่แอดหามาได้จริง" },
    { key: "old", label: "ลูกค้าเก่ากลับมา", value: totals?.ad_old, tone: "is-old",
      title: "เคยคุยกับเพจอยู่แล้วแต่กดแอดเข้ามาใหม่ — ไม่ใช่คนใหม่ที่แอดหามาได้",
      note: n(totals?.ad_unknown) > 0
        ? <span title="มาจากคอมเมนต์ — Meta ไม่ส่งเวลากดแอดมา จึงบอกไม่ได้ว่าเก่าหรือใหม่">แยกเก่า/ใหม่ไม่ได้ <b>{th(totals.ad_unknown)}</b></span>
        : "เคยคุยกับเพจอยู่แล้ว" },
  ];

  return (
    <div className="adc">
      <header className="adc-head">
        <div className="min-w-0">
          <h2 className="adc-title">แอดไหนได้ลูกค้า</h2>
          <p className="adc-sub">ลูกค้าที่ทักจากโฆษณาและคอมเมนต์ใต้โฆษณา · กดที่แอดเพื่อดูว่าใครทักมา</p>
        </div>
        <div className="adc-actions">
          <div className="pa-seg-toggle adc-seg" role="group" aria-label="ช่วงเวลา">
            {RANGES.map((r) => (
              <button key={r.key} type="button" className={range === r.key ? "is-on" : ""} aria-pressed={range === r.key} onClick={() => setRange(r.key)}>
                {r.label}
              </button>
            ))}
          </div>
          <button type="button" onClick={load} title="รีเฟรช" aria-label="รีเฟรช" className="cdb-btn adc-refresh">
            <RefreshCw size={15} /><span>รีเฟรช</span>
          </button>
        </div>
      </header>

      {err && <div className="cdb-alert is-error">{err}</div>}

      {/* บอกข้อจำกัดตรง ๆ ดีกว่าโชว์คอลัมน์ค่าโฆษณาว่างเปล่าให้เข้าใจผิด — ย่อไว้ กดเพื่ออ่านรายละเอียด */}
      <details className="adc-note">
        <summary>
          <Info size={14} className="adc-note-icon" aria-hidden="true" />
          <span>ยังไม่มีคอลัมน์ค่าโฆษณา/ต้นทุนต่อลูกค้า</span>
          <ChevronDown size={14} className="adc-caret" aria-hidden="true" />
        </summary>
        <p>
          ยังไม่มีคอลัมน์ค่าโฆษณา/ต้นทุนต่อลูกค้า เพราะ token ปัจจุบันเข้าถึงบัญชีโฆษณาที่รันแอดพวกนี้ไม่ได้
          (เห็นแค่ IB Protential Shares-A, TRAP, XM) — มอบสิทธิ์บัญชีโฆษณานั้นให้ system user ใน Business settings
          แล้วบอกผม ผมเติมคอลัมน์ค่าโฆษณาและต้นทุนต่อการเปิดบัญชีให้ทันที
        </p>
      </details>

      {ads === null ? <Spinner label="กำลังรวมข้อมูล..." /> : ads.length === 0 ? (
        <EmptyState icon={Megaphone} title="ยังไม่มีลูกค้าที่รู้ที่มาจากแอด"
          hint="ลูกค้าที่กดจากโฆษณาจะถูกบันทึก ad_id ให้เองผ่าน webhook · ลองเปลี่ยนช่วงเวลาเป็น “ทั้งหมด”" />
      ) : (
        <>
          <div className="adc-tiles">
            {tiles.map((t) => (
              <div key={t.key} className={`pa-tile adc-tile ${t.tone || ""}`} title={t.title}>
                <span>{t.label}</span>
                <b>{th(t.value)}</b>
                <small>{t.note}</small>
              </div>
            ))}
          </div>

          <section className="adc-list" aria-label="รายการโฆษณา">
            <div className="adc-toolbar">
              <div className="cdb-search adc-search">
                <Search size={16} aria-hidden="true" />
                <input aria-label="ค้นหาโฆษณา" placeholder="ค้นหาชื่อหรือไอดีโฆษณา" value={query} onChange={(event) => setQuery(event.target.value)} />
                {query && <button type="button" onClick={() => setQuery("")} aria-label="ล้างคำค้น"><X size={14} /></button>}
              </div>
              <label className="adc-sort">
                <span>เรียงตาม</span>
                <select value={sort} onChange={(event) => setSort(event.target.value)} className="cdb-select">
                  <option value="chats">ลูกค้ามากที่สุด</option><option value="new_cust">ลูกค้าใหม่มากที่สุด</option><option value="opened">เปิดบัญชีมากที่สุด</option>
                </select>
              </label>
              <span className="adc-count"><b>{visibleAds.length}</b> โฆษณา</span>
            </div>

            {visibleAds.length === 0 && <div className="adc-empty">ไม่พบโฆษณาที่ตรงกับคำค้น</div>}

            {/* จอคอม — ตาราง */}
            {visibleAds.length > 0 && (
              <div className="adc-table-wrap">
                <table className="adc-table">
                  <thead>
                    <tr>
                      <th className="adc-col-ad" title="ชื่อ/ไอดีโฆษณาที่ลูกค้าเข้ามาจาก · กดที่แถวเพื่อดูรายชื่อคนที่ทักมา">โฆษณา</th>
                      <th className="num" title="จำนวนห้องแชท/คอมเมนต์ที่ผูกกับแอดนี้">ลูกค้า</th>
                      <th className="num" title="ทักครั้งแรกพร้อมกับการกดแอดนี้ = คนใหม่ที่แอดหามาได้">ใหม่</th>
                      <th className="num" title="เคยคุยกับเพจอยู่แล้วแต่กดแอดเข้ามาใหม่ — ไม่ใช่คนใหม่ที่แอดหามาได้">เก่า</th>
                      <th className="num" title="กดปุ่มส่งข้อความจากโฆษณา (entry_ad_id จาก event messaging_referrals)">ทักจากแอด</th>
                      <th className="num" title="คอมเมนต์ใต้โพสต์ของโฆษณานี้ (comment_ad_ids)">คอมเมนต์</th>
                      <th className="num" title="สถานะ account_opened ที่แอดมินกดยืนยันในระบบ · ในวงเล็บคือเฉพาะลูกค้าใหม่">เปิดบัญชี</th>
                      <th className="num" title="เปิดบัญชีของลูกค้าใหม่ ÷ ลูกค้าใหม่ ของแอดนี้">% ปิดได้ (ใหม่)</th>
                      <th className="num" title="ข้อความล่าสุดยังเป็นของลูกค้า (awaiting_reply)">ค้างตอบ</th>
                      <th className="num" title="เวลาข้อความล่าสุดในห้องของแอดนี้">ล่าสุด</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleAds.map((a) => {
                      const isOpen = openAd === a.ad_id;
                      return [
                        <tr key={a.ad_id} onClick={() => toggleAd(a.ad_id)} className={`adc-row ${isOpen ? "is-open" : ""}`}>
                          <td className="adc-col-ad">
                            {/* ปุ่มไว้ให้กดด้วยคีย์บอร์ดได้ — คลิกเด้งขึ้นไปที่แถว (ไม่ผูก onClick ซ้ำ) */}
                            <button type="button" className="adc-ad" aria-expanded={isOpen}>
                              <ChevronRight size={14} className="adc-chev" aria-hidden="true" />
                              <span className="adc-ad-text">
                                <span className="adc-ad-name">{a.ad_name || "(ยังไม่รู้ชื่อแอด)"}</span>
                                <span className="adc-ad-id">{a.ad_id}</span>
                              </span>
                            </button>
                          </td>
                          <td className="num"><b><Num v={a.chats} /></b></td>
                          <td className="num"><b><Num v={a.new_cust} tone="adc-new" /></b></td>
                          <td className="num">
                            <Num v={a.old_cust} tone="adc-old" />
                            {n(a.unknown_cust) > 0 && <small className="adc-extra" title="แยกเก่า/ใหม่ไม่ได้">+{n(a.unknown_cust)}?</small>}
                          </td>
                          <td className="num"><Num v={a.dm} /></td>
                          <td className="num"><Num v={a.comments} /></td>
                          <td className="num">
                            <b><Num v={a.opened} tone="adc-new" /></b>
                            {n(a.opened) !== n(a.opened_new) && <small className="adc-extra" title="เฉพาะลูกค้าใหม่">({n(a.opened_new)})</small>}
                          </td>
                          <td className="num">{n(a.new_cust) ? closeRate(a) : <span className="adc-zero">—</span>}</td>
                          <td className="num"><Num v={a.waiting} tone="adc-old" /></td>
                          <td className="num adc-time">{fmt(a.last_at)}</td>
                        </tr>,
                        isOpen && (
                          <tr key={`${a.ad_id}-people`} className="adc-people-row">
                            <td colSpan={10}>
                              <PeopleList rows={people[a.ad_id]} fmt={fmt} onOpenChat={onOpenChat} />
                            </td>
                          </tr>
                        ),
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* มือถือ — การ์ดต่อแอด */}
            {visibleAds.length > 0 && (
              <ul className="adc-cards">
                {visibleAds.map((a) => {
                  const isOpen = openAd === a.ad_id;
                  return (
                    <li key={a.ad_id} className={isOpen ? "is-open" : ""}>
                      <button type="button" className="adc-card" aria-expanded={isOpen} onClick={() => toggleAd(a.ad_id)}>
                        <span className="adc-card-top">
                          <span className="adc-ad-text">
                            <span className="adc-ad-name">{a.ad_name || "(ยังไม่รู้ชื่อแอด)"}</span>
                            <span className="adc-ad-id">{a.ad_id}</span>
                          </span>
                          <ChevronRight size={16} className="adc-chev" aria-hidden="true" />
                        </span>
                        <span className="adc-card-stats">
                          <span><i>ลูกค้า</i><b><Num v={a.chats} /></b></span>
                          <span><i>ใหม่</i><b><Num v={a.new_cust} tone="adc-new" /></b></span>
                          <span>
                            <i>เก่า</i>
                            <b><Num v={a.old_cust} tone="adc-old" />{n(a.unknown_cust) > 0 && <small className="adc-extra" title="แยกเก่า/ใหม่ไม่ได้">+{n(a.unknown_cust)}?</small>}</b>
                          </span>
                          <span>
                            <i>เปิดบัญชี</i>
                            <b><Num v={a.opened} tone="adc-new" />{n(a.opened) !== n(a.opened_new) && <small className="adc-extra" title="เฉพาะลูกค้าใหม่">({n(a.opened_new)})</small>}</b>
                          </span>
                        </span>
                        <span className="adc-card-meta">
                          <span>ทักจากแอด <Num v={a.dm} /></span>
                          <span>คอมเมนต์ <Num v={a.comments} /></span>
                          <span>ปิดได้ (ใหม่) {closeRate(a)}</span>
                          {n(a.waiting) > 0 && <span className="adc-old">ค้างตอบ {th(a.waiting)}</span>}
                          <span className="adc-card-time">ล่าสุด {fmt(a.last_at)}</span>
                        </span>
                      </button>
                      {isOpen && (
                        <div className="adc-card-people">
                          <PeopleList rows={people[a.ad_id]} fmt={fmt} onOpenChat={onOpenChat} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      {/* ที่มาของตัวเลขต้องอยู่ติดกับตัวเลข — ไม่งั้นคนอ่านรายงานเดาเอง แล้วเอาไปใช้ตัดสินใจผิด */}
      <details className="adc-method">
        <summary>
          <HelpCircle size={15} aria-hidden="true" />
          <span>ตัวเลขในหน้านี้นับมาจากไหน</span>
          <ChevronDown size={14} className="adc-caret" aria-hidden="true" />
        </summary>
        <div className="adc-method-body">
          <div>
            <h5>แหล่งข้อมูล</h5>
            ทุกตัวเลขนับจากตาราง <code>chat_customers</code> (ห้องแชท/คอมเมนต์ของเราเอง)
            ไม่ได้ดึงสดจาก Meta ตอนเปิดหน้า · รวมยอดด้วยฟังก์ชันในฐานข้อมูล
            (<code>app_ad_chat_stats</code> / <code>app_ad_chat_totals</code>)
            เพราะถ้าให้หน้าเว็บนับเอง ระบบจะคืนแถวได้สูงสุด 1,000 แถว แล้วยอดจะเพี้ยนเงียบ ๆ
          </div>

          <div>
            <h5>ที่มาของ “แอด” ต่อ 1 ลูกค้า (นับแอดเดียวเท่านั้น)</h5>
            <ul>
              <li><b>ทักจากแอด</b> = ช่อง <code>entry_ad_id</code> ที่ Meta ส่งมาพร้อม event
                <code> messaging_referrals</code> ตอนลูกค้ากดปุ่มส่งข้อความจากโฆษณา (Click-to-Messenger)</li>
              <li><b>คอมเมนต์</b> = ช่อง <code>comment_ad_ids</code> ตัวแรก ที่ระบบ map จากโพสต์ของโฆษณา</li>
              <li>ถ้ามีทั้งสองอย่าง ใช้ “ทักจากแอด” เป็นหลัก — กันการนับซ้ำจนยอดรวมเกินจริง</li>
            </ul>
          </div>

          <div>
            <h5>“ลูกค้าใหม่” กับ “ลูกค้าเก่า” ตัดสินจากอะไร</h5>
            เทียบ <b>เวลากดแอดครั้งแรก</b> กับ <b>เวลาที่คุยกับเพจครั้งแรก</b> ที่ระบบรู้
            (เวลาที่คุยครั้งแรก = ค่าที่เก่าสุดระหว่าง <code>first_customer_message_at</code>,
            <code> created_at</code> ของห้อง และข้อความแรกของลูกค้าในบทสนทนา)
            <ul>
              <li>เรียงลำดับการตัดสิน: แท็กที่แอดมินกดเอง → เปิดบัญชีไปก่อนกดแอด → เคยคุยก่อนกดแอดเกิน 30 นาที → นอกนั้นเป็นลูกค้าใหม่</li>
              <li><b>ผ่อนผัน 30 นาที</b> เพราะ event referral จาก Meta มาช้ากว่าข้อความแรกได้จริง (วัดได้ถึง 19 นาที)
                ถ้าไม่ผ่อนผัน ลูกค้าใหม่จะถูกนับเป็นเก่า</li>
              <li>อยากแก้เป็นรายคน: เปิดห้องแชทนั้นแล้วกดแท็ก <code>🔁 ลูกค้าเก่า</code> หรือ
                <code> 🆕 ลูกค้าใหม่</code> — แท็กชนะการคำนวณทุกกรณี</li>
              <li>เวลากดแอดใช้ “ครั้งแรก” (<code>first_received_at</code>) การกดซ้ำจึงไม่ทำให้กลายเป็นลูกค้าเก่า
                — ในรายชื่อจะบอกว่ากดแอดกี่ครั้ง</li>
              <li>แถวที่มาจากคอมเมนต์ไม่มีเวลากดแอด (Meta ไม่ส่งมา) จึงขึ้นเป็น “แยกไม่ได้” ไม่เดาให้เป็นใหม่</li>
            </ul>
          </div>

          <div>
            <h5>ความหมายของแต่ละคอลัมน์</h5>
            <ul>
              <li><b>ลูกค้า</b> = จำนวนห้องที่ผูกกับแอดนั้น (กดที่แถวเพื่อดูรายชื่อว่าใครทักมา)</li>
              <li><b>ใหม่ / เก่า</b> = แยกตามเกณฑ์ข้างบน · เลข <code>+n?</code> ข้างช่อง “เก่า” คือจำนวนที่แยกไม่ได้</li>
              <li><b>% ปิดได้ (ใหม่)</b> = เปิดบัญชีของลูกค้าใหม่ ÷ ลูกค้าใหม่ — ไม่เอาลูกค้าเก่ามาปั่นเปอร์เซ็นต์ของแอด</li>
              <li><b>เปิดบัญชี</b> = ห้องที่สถานะเป็น <code>account_opened</code> ซึ่งแอดมินกดยืนยันเองในระบบ (ไม่ใช่ AI เดา)</li>
              <li><b>ค้างตอบ</b> = ห้องที่ข้อความล่าสุดยังเป็นของลูกค้า (<code>awaiting_reply</code>)</li>
              <li><b>ล่าสุด</b> = เวลาข้อความล่าสุดในห้องของแอดนั้น</li>
              <li><b>ช่วงเวลา 7/30 วัน</b> นับจาก <code>created_at</code> = วันที่ลูกค้าเข้าระบบเรา ไม่ใช่วันที่ยิงแอด</li>
              <li>ไม่นับห้องที่ถูกบล็อกว่าเป็นสแปม</li>
            </ul>
          </div>

          <div>
            <h5>ข้อจำกัดที่ต้องรู้ก่อนใช้ตัดสินใจ</h5>
            <ul>
              <li>ad_id เก็บได้เฉพาะลูกค้าที่ทักเข้ามา <b>ตั้งแต่ 07/09/2569 04:41</b> เป็นต้นไป (เวลาที่ webhook เริ่มส่ง referral เข้าระบบ)
                — ก่อนหน้านั้น Meta ไม่ให้ดึงย้อนหลัง จึงขึ้นเป็น “ไม่รู้ที่มา” ทั้งหมด</li>
              <li>ลูกค้าที่ทักเองที่เพจ/ค้นเจอเอง จะไม่มี ad_id เป็นเรื่องปกติ ไม่ใช่ข้อมูลหาย</li>
              <li>ยังไม่มีคอลัมน์ค่าโฆษณา/ต้นทุนต่อลูกค้า (ดูหมายเหตุด้านบน)</li>
            </ul>
          </div>
        </div>
      </details>
    </div>
  );
}

// รายชื่อคนที่ทักมาจากแอดหนึ่ง ๆ — แยกกลุ่มลูกค้าเก่า/ใหม่ให้เห็นด้วยตา ไม่ต้องอ่านตัวเลขเทียบ
// ทำเป็นการ์ดไม่ใช่ตารางซ้อนตาราง เพราะซ้อนแล้วจอมือถืออ่านไม่ได้
function PeopleList({ rows, fmt, onOpenChat }) {
  if (rows === "loading" || rows === undefined) return <div className="adc-people-msg">กำลังโหลดรายชื่อ…</div>;
  if (rows?.error) return <div className="adc-people-msg is-error">{rows.error}</div>;
  if (!rows.length) return <div className="adc-people-msg">ไม่มีรายชื่อในช่วงเวลานี้</div>;

  const groups = [
    { key: "old", label: "ลูกค้าเก่ากลับมา", icon: Repeat, tag: "เก่า",
      hint: "เคยคุยกับเพจอยู่แล้วก่อนกดแอดนี้ — ไม่ควรนับเป็นผลงานหาคนใหม่ของแอด",
      items: rows.filter((r) => r.is_returning === true) },
    { key: "new", label: "ลูกค้าใหม่", icon: Sparkles, tag: "ใหม่",
      hint: "ทักครั้งแรกพร้อมกับการกดแอดนี้",
      items: rows.filter((r) => r.is_returning === false) },
    { key: "unknown", label: "แยกไม่ได้", icon: HelpCircle, tag: "?",
      hint: "ไม่มีเวลากดแอดให้เทียบ (มาจากคอมเมนต์)",
      items: rows.filter((r) => r.is_returning === null || r.is_returning === undefined) },
  ].filter((g) => g.items.length);

  return (
    <div className="adc-people">
      {groups.map((g) => (
        <div key={g.key} className={`adc-group is-${g.key}`}>
          <div className="adc-group-head" title={g.hint}>
            <g.icon size={13} aria-hidden="true" /> {g.label} <b>{g.items.length} คน</b>
          </div>
          <div className="adc-person-grid">
            {g.items.map((r) => (
              <div key={r.id} className="adc-person">
                <span className="cdb-avatar is-sm" aria-hidden="true">
                  {(r.customer_name || "?").trim().charAt(0) || "?"}
                  {r.profile_pic && <img src={r.profile_pic} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
                </span>
                <div className="adc-person-body">
                  <div className="adc-person-top">
                    <span className="adc-person-name">{r.customer_name || "(ไม่ทราบชื่อ)"}</span>
                    <span className={`adc-tag is-${g.key}`} title={r.why}>{g.tag}</span>
                    {r.is_opened && <span className="adc-tag is-opened">เปิดบัญชีแล้ว</span>}
                    {r.is_waiting && <span className="adc-tag is-waiting">ค้างตอบ</span>}
                    {Number(r.clicks) > 1 && (
                      <span className="adc-tag" title="กดโฆษณาตัวนี้เข้ามาหลายครั้ง">กดแอด {Number(r.clicks)} ครั้ง</span>
                    )}
                  </div>
                  {/* เหตุผลที่จัดเป็นเก่า/ใหม่ — ต้องเห็นตรงนี้ ไม่ให้เชื่อป้ายลอย ๆ */}
                  <div className="adc-person-why">{r.why}</div>
                  <div className="adc-person-meta">
                    <span title="เพจที่ลูกค้าทักเข้ามา">{r.page_name || "—"}</span>
                    <span title="ช่องทางที่ผูกกับแอด">{r.is_dm ? "ทักจากแอด" : "คอมเมนต์"}</span>
                    <span title="เวลาที่คุยกับเพจครั้งแรกที่ระบบรู้">คุยครั้งแรก {fmt(r.first_contact)}</span>
                    {r.click_at && <span title="เวลากดแอดครั้งแรก">กดแอด {fmt(r.click_at)}</span>}
                    <span title="ข้อความทั้งหมดในห้อง / ที่ลูกค้าพิมพ์เอง">{Number(r.msgs || 0)} ข้อความ (ลูกค้า {Number(r.user_msgs || 0)})</span>
                    {r.trade_id && <span title="เลขบัญชีเทรดที่บันทึกไว้">บัญชี {r.trade_id}</span>}
                  </div>
                </div>
                {onOpenChat && (
                  <button type="button" onClick={(e) => { e.stopPropagation(); onOpenChat(r.id); }}
                    title="เปิดห้องแชทนี้ในกล่องแชท" aria-label="เปิดห้องแชท" className="adc-open-chat">
                    <MessageSquare size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
