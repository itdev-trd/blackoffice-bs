import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeCountry } from "../lib/constants/countries.js";

test("ประเทศ: คำอธิบายว่าไม่รู้ = ค่าว่าง · ชื่อประเทศจริงคงเดิม", () => {
  for (const v of ["ไม่ระบุ (ข้อความภาษาอังกฤษ)", "ไม่ระบุ (ข้อมูลเป็นภาษาอังกฤษ ไม่พบสัญญาณประเทศชัดเจน)", "ไม่ทราบ", "Unknown", "", null]) assert.equal(normalizeCountry(v), null, String(v));
  assert.deepEqual(["Thailand", "ลาว", "ไนจีเรีย"].map(normalizeCountry), ["ไทย", "ลาว", "ไนจีเรีย"]);
});
