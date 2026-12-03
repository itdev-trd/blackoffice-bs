// ลูกค้าซื้ออินดิเคเตอร์ (tv_access.member_type = 'paid') — รอบที่ซื้อ (billing_cycle)
// ค่าต้องตรงกับ check constraint tv_access_billing_cycle_check

export const BILLING_CYCLES = ["monthly", "yearly", "lifetime"] as const;
export type BillingCycle = typeof BILLING_CYCLES[number];

export function normalizeBillingCycle(value: unknown): BillingCycle | null {
  const key = String(value ?? "").trim().toLowerCase();
  return (BILLING_CYCLES as readonly string[]).includes(key) ? key as BillingCycle : null;
}

// แอดมินไม่ได้เลือกรอบมา → เดาจากระยะสิทธิ์ที่ให้: ตลอดชีพ = lifetime · ≥ 300 วัน = yearly · นอกนั้น monthly
export function billingCycleFor(o: { lifetime: boolean; expiration: string | null; now?: number }): BillingCycle {
  if (o.lifetime || !o.expiration) return "lifetime";
  const days = (new Date(o.expiration).getTime() - (o.now ?? Date.now())) / 86400000;
  return days >= 300 ? "yearly" : "monthly";
}

// billing_cycle ที่จะเขียนตอนให้สิทธิ์/ต่ออายุ — undefined = ไม่แตะค่าเดิม
//   ให้สิทธิ์แบบซื้อ: ใช้ค่าที่ส่งมา หรือเดาจากระยะ · ต่ออายุคนที่ซื้ออยู่แล้ว: เปลี่ยนเฉพาะตอนส่งค่ามาเอง
export function billingCycleOnGrant(o: {
  memberType: string | null; existingMemberType: string | null; requested: unknown;
  lifetime: boolean; expiration: string | null; now?: number;
}): BillingCycle | undefined {
  const requested = normalizeBillingCycle(o.requested);
  if (o.memberType === "paid") return requested || billingCycleFor(o);
  if (!o.memberType && o.existingMemberType === "paid" && requested) return requested;
  return undefined;
}
