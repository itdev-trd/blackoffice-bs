// ระดับความสนใจของลูกค้า (AI คัดกรองจากแชท) — แยกจากป้าย/ระยะ/ป้าย Meta · ค่าเดียวกับ _shared/lead-screen.ts
// ตั้งโดย edge function chat-lead-screen (cron ทุก 10 นาที หรือกดในหน้าแชท)
export const LEAD_INTEREST = [
  { key: "hot", label: "สนใจมาก", icon: "🔥", cls: "bg-rose-500/15 text-rose-500 dark:text-rose-400 ring-1 ring-inset ring-rose-500/25" },
  { key: "warm", label: "สนใจ", icon: "🙂", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/25" },
  { key: "unclear", label: "ยังไม่ชัด", icon: "❔", cls: "bg-slate-500/15 text-slate-500 dark:text-slate-300 ring-1 ring-inset ring-slate-500/25" },
  { key: "cold", label: "ไม่สนใจ", icon: "🧊", cls: "bg-sky-500/15 text-sky-600 dark:text-sky-400 ring-1 ring-inset ring-sky-500/25" },
];

export const leadInterestOf = (key) => LEAD_INTEREST.find((l) => l.key === key) || null;

// ข้อความ tooltip ของป้าย: เหตุผลจาก AI หรือบอกว่าแอดมินตั้งเอง
export function leadInterestTitle(row) {
  const lv = leadInterestOf(row?.lead_interest);
  if (!lv) return "";
  const who = row?.lead_interest_by && row.lead_interest_by !== "ai" ? "แอดมินตั้งเอง" : "AI คัดกรองจากแชท";
  return `${lv.icon} ${lv.label} — ${who}${row?.lead_interest_reason && who !== "แอดมินตั้งเอง" ? `: ${row.lead_interest_reason}` : ""}`;
}
