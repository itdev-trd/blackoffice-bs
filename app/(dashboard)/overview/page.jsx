"use client";
import { useRouter } from "next/navigation";
import OverviewTab from "@/components/features/overview/OverviewTab";
import TodayMobile from "@/components/features/overview/TodayMobile";
import { useDashboard, ROUTE_PATH } from "@/components/dashboard/DashboardContext";
import { useIsMobile } from "@/lib/hooks/useIsMobile";

export default function OverviewPage() {
  const router = useRouter();
  const isMobile = useIsMobile();
  const { adContent, adCopies, adImages, metricsToday, setCampaignFilter, perm } = useDashboard();
  // มือถือ = หน้า "วันนี้" อย่างเดียว · จอคอม = "วันนี้" แบบกริดด้านบน แล้วต่อด้วยภาพรวมเดิม
  // ยังไม่รู้ขนาดจอ (ก่อน mount) ไม่วาดอะไร กันโหลดข้อมูลของทั้งสองแบบพร้อมกัน
  if (isMobile === null) return null;
  if (isMobile) return <TodayMobile perm={perm} />;
  return (
    <>
    <TodayMobile perm={perm} />
    <OverviewTab
      adContent={adContent}
      adCopies={adCopies}
      adImages={adImages}
      metricsToday={metricsToday}
      onNavigate={(targetTab, filter) => {
        if (filter) setCampaignFilter(filter);
        router.push(ROUTE_PATH[targetTab]);
      }}
    />
    </>
  );
}
