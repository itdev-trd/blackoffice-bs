// สถานะลูกค้า — แอดมินเลือกเอง 4 แบบ (14 ธ.ค. 69 · เดิม AI คัดกรอง 4 ระดับ ปิดไปแล้ว)
// เก็บใน chat_customers.lead_interest · แยกจากป้าย/ระยะ/ป้าย Meta
//   ตั้ง: edge function chat-lead-screen action "set" · สแปม = block-customer { spam: true } (บล็อกในระบบ + ในเพจ Facebook)
export const LEAD_INTEREST = [
  { key: "opened", label: "เปิดบัญชี", icon: "✅", cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25" },
  { key: "interested", label: "สนใจ", icon: "🙂", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400 ring-1 ring-inset ring-amber-500/25" },
  { key: "not_interested", label: "ไม่สนใจ", icon: "🧊", cls: "bg-slate-500/15 text-slate-500 dark:text-slate-300 ring-1 ring-inset ring-slate-500/25" },
  { key: "spam", label: "สแปม", icon: "⛔", cls: "bg-rose-500/15 text-rose-500 dark:text-rose-400 ring-1 ring-inset ring-rose-500/25" },
];

export const leadInterestOf = (key) => LEAD_INTEREST.find((l) => l.key === key) || null;

// ข้อความ tooltip ของป้าย: ใครตั้ง เมื่อไร
export function leadInterestTitle(row) {
  const lv = leadInterestOf(row?.lead_interest);
  if (!lv) return "";
  const who = row?.lead_interest_by ? String(row.lead_interest_by).split("@")[0] : "";
  return `${lv.label}${who ? ` — ตั้งโดย ${who}` : ""}`;
}
