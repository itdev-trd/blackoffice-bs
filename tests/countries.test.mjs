import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMON_COUNTRY_COUNT, COUNTRIES, normalizeCountry, searchCountries } from "../lib/constants/countries.js";

test("ประเทศ: คำอธิบายว่าไม่รู้ = ค่าว่าง · ชื่อประเทศจริงคงเดิม", () => {
  for (const v of ["ไม่ระบุ (ข้อความภาษาอังกฤษ)", "ไม่ระบุ (ข้อมูลเป็นภาษาอังกฤษ ไม่พบสัญญาณประเทศชัดเจน)", "ไม่ทราบ", "Unknown", "", null]) assert.equal(normalizeCountry(v), null, String(v));
  assert.deepEqual(["Thailand", "ลาว", "ไนจีเรีย", "nigeria", "ประเทศอังกฤษ", "สากล/ต่างประเทศ", "ดาวอังคาร"].map(normalizeCountry), ["ไทย", "ลาว", "ไนจีเรีย", "ไนจีเรีย", "สหราชอาณาจักร", null, "ดาวอังคาร"]);
});

test("รายชื่อประเทศครบทั่วโลก ไม่ซ้ำ และชื่อเดิมในฐานข้อมูลยังใช้ได้", () => {
  assert.ok(COUNTRIES.length > 235);
  assert.equal(new Set(COUNTRIES).size, COUNTRIES.length);
  assert.deepEqual(COUNTRIES.slice(0, COMMON_COUNTRY_COUNT), ["ไทย", "ลาว", "กัมพูชา", "เมียนมา", "เวียดนาม", "มาเลเซีย", "อินโดนีเซีย", "ฟิลิปปินส์", "สิงคโปร์", "ไต้หวัน", "ฮ่องกง", "จีน", "อินเดีย", "ออสเตรเลีย", "สหราชอาณาจักร", "สหรัฐอเมริกา"]);
  for (const c of COUNTRIES) assert.equal(normalizeCountry(c), c);
});

test("ค้นหาประเทศ: ไทย อังกฤษ รหัส ชื่อเรียกอื่น และตัวพิมพ์เล็กใหญ่", () => {
  const first = (q) => searchCountries(q)[0]?.[1];
  assert.deepEqual(["ไนจี", "NIGERIA", "ng", "south af", "พม่า", "uk", "usa", "Dubai", " pak "].map(first), ["ไนจีเรีย", "ไนจีเรีย", "ไนจีเรีย", "แอฟริกาใต้", "เมียนมา", "สหราชอาณาจักร", "สหรัฐอเมริกา", "สหรัฐอาหรับเอมิเรตส์", "ปากีสถาน"]);
  assert.equal(searchCountries("zzz").length, 0);
  assert.equal(searchCountries("").length, COUNTRIES.length);
});
