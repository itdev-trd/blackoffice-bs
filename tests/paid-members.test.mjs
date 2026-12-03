import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeBillingCycle, billingCycleFor, billingCycleOnGrant } from "../supabase/functions/_shared/paid-members.ts";

const NOW = Date.parse("2026-12-03T00:00:00Z");
const inDays = (d) => new Date(NOW + d * 86400000).toISOString();

test("รับเฉพาะ monthly/yearly/lifetime", () => {
  assert.equal(normalizeBillingCycle("Monthly"), "monthly");
  assert.equal(normalizeBillingCycle("lifetime"), "lifetime");
  assert.equal(normalizeBillingCycle("weekly"), null);
  assert.equal(normalizeBillingCycle(undefined), null);
});

test("ไม่ได้เลือกรอบ → เดาจากระยะสิทธิ์: ตลอดชีพ / ≥300 วัน = รายปี / นอกนั้นรายเดือน", () => {
  assert.equal(billingCycleFor({ lifetime: true, expiration: null, now: NOW }), "lifetime");
  assert.equal(billingCycleFor({ lifetime: false, expiration: inDays(30), now: NOW }), "monthly");
  assert.equal(billingCycleFor({ lifetime: false, expiration: inDays(365), now: NOW }), "yearly");
});

test("ให้สิทธิ์แบบซื้อ → จดรอบที่เลือก (หรือเดา) · ต่ออายุคนซื้อ → ไม่แตะค่าเดิม เว้นแต่ส่งมาเอง · ลูกค้า IB → ไม่จด", () => {
  const base = { lifetime: false, expiration: inDays(30), now: NOW };
  assert.equal(billingCycleOnGrant({ ...base, memberType: "paid", existingMemberType: null, requested: "yearly" }), "yearly");
  assert.equal(billingCycleOnGrant({ ...base, memberType: "paid", existingMemberType: null, requested: null }), "monthly");
  // ต่ออายุ: edge function ไม่ส่ง member_type "renew" ทับ paid (memberType = null)
  assert.equal(billingCycleOnGrant({ ...base, memberType: null, existingMemberType: "paid", requested: null }), undefined);
  assert.equal(billingCycleOnGrant({ ...base, memberType: null, existingMemberType: "paid", requested: "yearly" }), "yearly");
  assert.equal(billingCycleOnGrant({ ...base, memberType: "new", existingMemberType: null, requested: "monthly" }), undefined);
  assert.equal(billingCycleOnGrant({ ...base, memberType: "renew", existingMemberType: "new", requested: null }), undefined);
});
