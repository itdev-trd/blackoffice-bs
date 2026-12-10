"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { MessageSquare, Users, Tv, Gauge, ScanSearch, Megaphone, BarChart3, BellRing } from "lucide-react";
import Spinner from "@/components/shared/Spinner";
import { SectionTitle } from "@/components/ui";
import { useDashboard } from "@/components/dashboard/DashboardContext";
import { hasFullData } from "@/lib/constants/roles";

const loadingPanel = () => <div className="ds-card p-8"><Spinner label="กำลังเปิดเครื่องมือ..." /></div>;
const CustomerDatabaseTab = dynamic(() => import("@/components/features/customerdb/CustomerDatabaseTab"), { ssr: false, loading: loadingPanel });
const TradeIdChecker = dynamic(() => import("@/components/features/customerdb/CustomerDatabaseTab").then((module) => module.TradeIdChecker), { ssr: false });
const TvMembersTab = dynamic(() => import("@/components/features/tv-members/TvMembersTab"), { ssr: false, loading: loadingPanel });
const BesightMembersTab = dynamic(() => import("@/components/features/tv-members/BesightMembersTab"), { ssr: false, loading: loadingPanel });
const DetectedDataReview = dynamic(() => import("@/components/features/customerdb/DetectedDataReview"), { ssr: false, loading: loadingPanel });
const SavedRepliesPanel = dynamic(() => import("@/components/features/settings/SettingsTab").then((module) => module.SavedRepliesPanel), { ssr: false, loading: loadingPanel });
const LotCheckTab = dynamic(() => import("@/components/features/lot-check/LotCheckTab"), { ssr: false, loading: loadingPanel });
const LineBroadcastPanel = dynamic(() => import("@/components/features/customer-ops/LineBroadcastPanel"), { ssr: false, loading: loadingPanel });
const OtnFollowupPanel = dynamic(() => import("@/components/features/customer-ops/OtnFollowupPanel"), { ssr: false, loading: loadingPanel });

const MODES = [
  ["customers", "ลูกค้า", Users],
  ["tv", "TradingView", Tv],
  ["indicator", "สมาชิก Indicator", Gauge],
  ["lotcheck", "ตรวจ Lot", BarChart3],
  ["detected", "ตรวจข้อมูลที่พบ", ScanSearch],
  ["replies", "ตอบกลับอัตโนมัติ", MessageSquare],
  ["broadcast", "Broadcast LINE", Megaphone],
  ["followup", "ติดตามหมดอายุ", BellRing],
];

export default function CustomerOperationsTab({ allowedPages = null, onOpenChat }) {
  const [mode, setMode] = useState("customers");
  // แท็บ TradingView เรียก edge function ที่บังคับสิทธิ์ tab "tv_members" อยู่แล้ว
  // เดิมโชว์แท็บนี้ให้ทุกคนโดยไม่เช็ค พนักงานที่ไม่มีสิทธิ์จึงกดเข้าไปแล้วเจอ 403 เปล่าๆ
  //
  // ต้องอ่านจาก perm.allowedTabs ตรงๆ ห้ามใช้ can() เพราะ can() ดูจาก visibleTabs ซึ่งสร้างจาก TABS
  // และ tv_members ถูกถอดออกจาก TABS ไปแล้ว (ไม่มีเมนูซ้ายของตัวเอง) — ใช้ can() จะได้ false เสมอทุกคน
  const { perm, restricted } = useDashboard();
  const canTv = !!perm && (!restricted || (perm.allowedTabs || []).includes("tv_members"));
  // Broadcast LINE = ส่งออกหาลูกค้าจำนวนมาก ให้เฉพาะบทบาทที่มีอำนาจกับข้อมูลเต็มที่
  // (เดิมเช็ค role === "admin" ตรง ๆ ซึ่งพอเพิ่มบทบาท owner แล้วเจ้าของระบบจะมองไม่เห็นเมนูนี้)
  const canBroadcast = hasFullData(perm?.role);
  // ตรวจ Lot ใช้ edge function tradingview + ตาราง tv_lot_* (สิทธิ์แท็บ tv_members) เหมือนหน้าสมาชิก Indicator
  const TV_MODES = ["tv", "indicator", "lotcheck"];
  // ติดตามหมดอายุ (OTN) ส่งข้อความหาลูกค้า → สิทธิ์เดียวกับ Broadcast
  const modes = MODES.filter(([key]) => (!TV_MODES.includes(key) || canTv) && ((key !== "broadcast" && key !== "followup") || canBroadcast));
  const activeMode = TV_MODES.includes(mode) && !canTv ? "customers" : mode;
  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4">
      {/* เดิมเป็นพาเนลดำ (bg-slate-950) พร้อมป้ายสีทอง — เป็นก้อนมืดก้อนเดียวในแอปที่เหลือสว่างทั้งหมด
          เปลี่ยนเป็นหัวข้อปกติ แล้วให้เครื่องมือเช็ค Trade ID อยู่ในการ์ดของตัวเองข้างๆ */}
      <SectionTitle
        eyebrow="CUSTOMER DESK"
        title="ศูนย์จัดการลูกค้า"
        subtitle="ค้นหาลูกค้า เช็ค Trade ID ให้สิทธิ์ TradingView และจัดการข้อความตอบกลับ จากที่เดียว"
        right={
          <div className="ds-card w-full sm:w-80 p-3.5">
            <TradeIdChecker standalone />
          </div>
        }
      />
      {/* ตัวควบคุมแบบแบ่งช่อง — ช่องที่เลือกใช้สี brand ทึบ
          (เดิมช่องที่เลือกเป็นพื้นขาว ซึ่งในธีมมืดกลายเป็นสีเข้มกว่าพื้นราง อ่านกลับด้านว่าช่องนั้น "ยุบลง" แทนที่จะถูกเลือก) */}
      {/* บนมือถือเดิมเป็น flex-wrap ทำให้ปุ่มตกบรรทัดแบบไม่เท่ากัน กว้างบ้างแคบบ้าง กดยาก
          เปลี่ยนเป็นตาราง 2 ช่องเต็มความกว้าง เห็นครบทุกหมวดโดยไม่ต้องเลื่อน และปุ่มใหญ่พอนิ้วกด
          จอ sm ขึ้นไปกลับไปเป็นแถวเดียวแบบ segmented control เหมือนเดิม */}
      <div className="studio-mode-tabs" role="tablist" aria-label="งานลูกค้า">
        {modes.map(([key, label, Icon]) => (
          <button
            key={key}
            role="tab"
            aria-selected={activeMode === key}
            onClick={() => setMode(key)}
          >
            <Icon size={15} className="shrink-0" /> <span className="truncate">{label}</span>
          </button>
        ))}
      </div>
      {activeMode === "customers" && <CustomerDatabaseTab onOpenChat={onOpenChat} />}
      {activeMode === "tv" && <TvMembersTab active embedded onOpenChat={onOpenChat} />}
      {activeMode === "indicator" && <BesightMembersTab active={activeMode === "indicator"} />}
      {activeMode === "lotcheck" && <LotCheckTab />}
      {activeMode === "detected" && <DetectedDataReview onOpenChat={onOpenChat} />}
      {activeMode === "replies" && <SavedRepliesPanel allowedPages={allowedPages} />}
      {activeMode === "broadcast" && <LineBroadcastPanel />}
      {activeMode === "followup" && <OtnFollowupPanel onOpenChat={onOpenChat} />}
    </div>
  );
}
