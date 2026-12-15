"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ExternalLink, KeyRound, LogOut, Megaphone, MessageCircle, MoreHorizontal, RefreshCw, Search, Sun, UsersRound, X } from "lucide-react";
import ThemeToggle from "@/components/shared/ThemeToggle";
import FontSizeControl from "@/components/shared/FontSizeControl";
import { supabase } from "@/lib/supabase/client";
import { logActivity } from "@/lib/utils/activity";
import { clearCustomerDatabaseCaches } from "@/lib/customerdb-cache";
import { useDashboard, ROUTE_PATH } from "@/components/dashboard/DashboardContext";
import BrandMark from "@/components/shared/BrandMark";
import ChangePasswordDialog from "@/components/shared/ChangePasswordDialog";
import { useWaitingChatCount } from "@/lib/hooks/useWaitingChatCount";

const GROUPS = [
  { label: "ภาพรวม", keys: ["overview"] },
  { label: "โฆษณา", keys: ["campaigns", "analyze"] },
  { label: "ลูกค้า", keys: ["inbox", "ai_reply", "ad_chats", "customerdb", "customer_list"] },
  { label: "ระบบ", keys: ["leaderboard", "settings"] },
];
// แถบล่างบนมือถือ (รีโนเวท 14 ธ.ค. 69 ตามต้นแบบ) — ชื่อสั้นให้อ่านออกในปุ่มเล็ก · หน้าอื่นอยู่ใน "เพิ่มเติม"
const MOBILE_ITEMS = [
  { key: "overview", short: "วันนี้", icon: Sun },
  { key: "inbox", short: "แชท", icon: MessageCircle },
  { key: "customerdb", short: "ลูกค้า", icon: UsersRound },
  { key: "campaigns", short: "โฆษณา", icon: Megaphone },
];

export default function DashboardNav({ children }) {
  const { perm, visibleTabs = [], loadAll, tab } = useDashboard();
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pwOpen, setPwOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const menuRef = useRef(null);
  const isInboxRoute = pathname.startsWith(ROUTE_PATH.inbox);
  const currentTab = visibleTabs.find((item) => item.key === tab);
  // ตัวเลขแชทรอตอบบนปุ่ม "แชท" — นับเฉพาะตอนอยู่หน้าอื่น (หน้าแชทมีตัวนับของตัวเองอยู่แล้ว)
  const waiting = useWaitingChatCount(!isInboxRoute && visibleTabs.some((item) => item.key === "inbox"));
  const groups = GROUPS.map((group) => ({ ...group, tabs: visibleTabs.filter((item) => group.keys.includes(item.key) && item.label.toLowerCase().includes(query.trim().toLowerCase())) })).filter((group) => group.tabs.length);

  useEffect(() => { setMenuOpen(false); }, [pathname]);
  // หัวหน้าเพจบนมือถือ (ปุ่มค้นหา/รูปโปรไฟล์ในหน้า "วันนี้") เปิดเมนูรวมผ่านอีเวนต์นี้ — แถบบนซ่อนบนมือถือแล้ว
  useEffect(() => {
    const open = () => { setQuery(""); setMenuOpen(true); };
    window.addEventListener("nova:open-menu", open);
    return () => window.removeEventListener("nova:open-menu", open);
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const opener = document.activeElement;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // มือถือ: ไม่โฟกัสช่องค้นหาเอง — คีย์บอร์ดเด้งขึ้นมาบังเมนูครึ่งจอ (เปิดเมนูส่วนใหญ่เพื่อกดไปหน้าอื่น ไม่ได้จะพิมพ์ค้นหา)
    if (!window.matchMedia("(max-width: 1023px)").matches) requestAnimationFrame(() => menuRef.current?.querySelector("input")?.focus());
    const onKeyDown = (event) => { if (event.key === "Escape") setMenuOpen(false); };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = oldOverflow; document.removeEventListener("keydown", onKeyDown); opener?.focus?.(); };
  }, [menuOpen]);

  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    try { await loadAll(); } finally { setRefreshing(false); }
  }

  async function handleLogout() {
    await logActivity("logout");
    clearCustomerDatabaseCaches();
    try {
      const registration = await navigator.serviceWorker?.getRegistration?.();
      const subscription = await registration?.pushManager?.getSubscription?.();
      if (subscription?.endpoint) {
        await supabase.functions.invoke("send-push", { body: { action: "unsubscribe", endpoint: subscription.endpoint } });
        await subscription.unsubscribe();
      }
      (await registration?.getNotifications?.() || []).forEach((notification) => notification.close());
      if ("clearAppBadge" in navigator) await navigator.clearAppBadge();
    } catch { /* Log out even if browser notification cleanup is unavailable. */ }
    await supabase.auth.signOut();
    router.replace("/login");
  }

  function navLink(item, compact = false) {
    const content = <><item.icon size={compact ? 19 : 16} /><span>{item.label}</span>{item.href && <ExternalLink size={12} />}</>;
    const props = { className: `nova-nav-link ${compact ? "is-compact" : ""} ${tab === item.key ? "is-active" : ""}`, title: item.label, "aria-label": item.label, "aria-current": tab === item.key ? "page" : undefined };
    return item.href
      ? <a key={item.key} {...props} href={item.href} target="_blank" rel="noopener noreferrer">{content}</a>
      : <Link key={item.key} {...props} href={ROUTE_PATH[item.key]} onClick={() => setMenuOpen(false)}>{content}</Link>;
  }

  return (
    <div className={`nova-shell ${isInboxRoute ? "nova-inbox" : ""}`}>
      <a href="#workspace-main" className="nova-skip">ข้ามไปเนื้อหา</a>
      <header className="nova-topbar app-header">
        <Link href={ROUTE_PATH.overview} className="nova-brand"><BrandMark className="h-8 w-8" /><span>Besight</span></Link>
        <div className="nova-page-label"><span>WORKSPACE</span><strong>{currentTab?.label || "ภาพรวม"}</strong></div>
        <div className="nova-actions">
          <button className="nova-icon-button" title="ค้นหาหน้าและเมนู" aria-label="ค้นหาหน้าและเมนู" onClick={() => { setQuery(""); setMenuOpen(true); }}><Search size={18} /></button>
          <button className="nova-icon-button" title="รีเฟรชข้อมูล" aria-label="รีเฟรชข้อมูล" disabled={refreshing} onClick={refresh}><RefreshCw size={18} className={refreshing ? "animate-spin" : ""} /></button>
          <ThemeToggle icon />
          <button className="nova-user" title={perm?.email || "บัญชีผู้ใช้"} aria-label="เมนูบัญชีผู้ใช้" onClick={() => { setQuery(""); setMenuOpen(true); }}>{perm?.email?.slice(0, 1).toUpperCase() || "B"}</button>
        </div>
      </header>
      <nav className="nova-workspace-nav" aria-label="เมนูหลัก">
        {GROUPS.map((group) => {
          const items = visibleTabs.filter((item) => group.keys.includes(item.key));
          if (!items.length) return null;
          return <div className="nova-nav-group" key={group.label}><span>{group.label}</span><div>{items.map((item) => navLink(item))}</div></div>;
        })}
      </nav>
      <main id="workspace-main" tabIndex={-1} data-page={tab} className={isInboxRoute ? "nova-main nova-chat-main" : "nova-main"}>
        {!isInboxRoute && <div className="nova-page-meta"><span>{currentTab?.label || "ภาพรวม"}</span><span>{String(Math.max(0, visibleTabs.findIndex((item) => item.key === tab)) + 1).padStart(2, "0")} / {String(visibleTabs.length).padStart(2, "0")}</span></div>}
        {children}
      </main>
      <nav className="nova-mobile-dock" aria-label="เมนูบนมือถือ">
        {MOBILE_ITEMS.filter((m) => visibleTabs.some((item) => item.key === m.key)).map((m) => {
          const activeTab = tab === m.key;
          const Icon = m.icon;
          return (
            <Link key={m.key} href={ROUTE_PATH[m.key]} className={`nova-nav-link is-compact ${activeTab ? "is-active" : ""}`} aria-current={activeTab ? "page" : undefined}>
              <Icon size={21} strokeWidth={activeTab ? 2.3 : 2} />
              <span>{m.short}</span>
              {m.key === "inbox" && waiting > 0 && <b className="m-dock-badge" aria-label={`แชทรอตอบ ${waiting}`}>{waiting > 99 ? "99+" : waiting}</b>}
            </Link>
          );
        })}
        <button className="nova-nav-link is-compact" onClick={() => { setQuery(""); setMenuOpen(true); }} aria-label="เมนูทั้งหมด"><MoreHorizontal size={21} /><span>เพิ่มเติม</span></button>
      </nav>
      {menuOpen && <div className="nova-palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setMenuOpen(false); }}>
        <section ref={menuRef} className="nova-palette" role="dialog" aria-modal="true" aria-label="เมนูและคำสั่ง">
          <div className="nova-palette-search"><Search size={20} /><input aria-label="ค้นหาเมนู" placeholder="ไปที่หน้า..." value={query} onChange={(event) => setQuery(event.target.value)} /><button className="nova-icon-button" aria-label="ปิดเมนู" onClick={() => setMenuOpen(false)}><X size={19} /></button></div>
          <div className="nova-palette-results">{groups.map((group) => <div key={group.label}><span>{group.label}</span>{group.tabs.map((item) => navLink(item))}</div>)}{groups.length === 0 && <p>ไม่พบเมนู</p>}</div>
          <footer className="nova-palette-footer"><span>{perm?.email}</span><FontSizeControl /><span className="nova-palette-tools"><button className="nova-icon-button" title="รีเฟรชข้อมูล" aria-label="รีเฟรชข้อมูล" disabled={refreshing} onClick={refresh}><RefreshCw size={18} className={refreshing ? "animate-spin" : ""} /></button><ThemeToggle icon /></span><button onClick={() => { setMenuOpen(false); setPwOpen(true); }}><KeyRound size={16} /> <span className="nova-hide-mobile">เปลี่ยน</span>รหัสผ่าน</button><button onClick={handleLogout}><LogOut size={16} /> ออกจากระบบ</button></footer>
        </section>
      </div>}
      <ChangePasswordDialog open={pwOpen} email={perm?.email} onClose={() => setPwOpen(false)} />
    </div>
  );
}
