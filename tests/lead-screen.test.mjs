import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeLevel, lastCustomerAt, needsScreening, conversationForScreening, parseScreenResult } from "../supabase/functions/_shared/lead-screen.ts";

test("ระดับจาก AI ถูกแปลงเหลือ 4 ค่า · อ่านไม่ออก = unclear", () => {
  assert.equal(normalizeLevel("hot"), "hot");
  assert.equal(normalizeLevel(" WARM "), "warm");
  assert.equal(normalizeLevel("สนใจมาก"), "hot");
  assert.equal(normalizeLevel("ไม่สนใจ"), "cold");
  assert.equal(normalizeLevel("not interested"), "cold");
  assert.equal(normalizeLevel("สนใจ"), "warm");
  assert.equal(normalizeLevel(""), "unclear");
  assert.equal(normalizeLevel(null), "unclear");
  assert.equal(normalizeLevel("maybe"), "unclear");
});

test("ประเมินใหม่เฉพาะเมื่อมีข้อความลูกค้าใหม่ — แอดมินตอบอย่างเดียวไม่นับ", () => {
  const tr = [
    { w: "u", t: "สนใจครับ", at: "2026-12-14T01:00:00Z" },
    { w: "p", t: "ส่งลิงก์ให้แล้วค่ะ", at: "2026-12-14T01:05:00Z" },
  ];
  assert.equal(lastCustomerAt(tr), "2026-12-14T01:00:00Z");
  assert.equal(lastCustomerAt([]), null);
  assert.equal(lastCustomerAt(null), null);
  assert.equal(needsScreening("2026-12-14T01:00:00Z", null), true);
  assert.equal(needsScreening("2026-12-14T01:00:00Z", "2026-12-14T01:00:00Z"), false);
  assert.equal(needsScreening("2026-12-14T02:00:00Z", "2026-12-14T01:00:00Z"), true);
  assert.equal(needsScreening(null, null), false);
});

test("บทสนทนาที่ส่ง AI: ล่าสุด 30 ข้อความ · ตัดยาว · แอดมินใช้ต้นฉบับไทย · รูป/ตอบอัตโนมัติมีป้ายบอก", () => {
  const long = "ก".repeat(500);
  const tr = [
    ...Array.from({ length: 40 }, (_, i) => ({ w: "u", t: `m${i}` })),
    { w: "p", t: "Thank you!", th: "ขอบคุณค่ะ" },
    { w: "u", t: "", img: "https://x/a.jpg" },
    { w: "p", t: "โปรโมชัน", auto_reply: "line_oa" },
    { w: "u", t: long },
  ];
  const out = conversationForScreening(tr);
  assert.equal(out.length, 30);
  assert.deepEqual(out.at(-4), { who: "แอดมิน", text: "ขอบคุณค่ะ" });
  assert.deepEqual(out.at(-3), { who: "ลูกค้า", text: "[รูปภาพ]" });
  assert.equal(out.at(-2).text, "(ตอบอัตโนมัติ) โปรโมชัน");
  assert.equal(out.at(-1).text.length, 300);
});

test("ผล AI: เก็บเฉพาะคีย์ที่ส่งไป · ห้องที่ AI ข้าม = ไม่มีผล", () => {
  const res = parseScreenResult({ items: [
    { k: "a", level: "hot", reason: "ถามวิธีเปิดบัญชี" },
    { k: "zzz", level: "cold" },
    { k: "b", level: "??" },
  ] }, ["a", "b", "c"]);
  assert.deepEqual(res.get("a"), { level: "hot", reason: "ถามวิธีเปิดบัญชี" });
  assert.deepEqual(res.get("b"), { level: "unclear", reason: "" });
  assert.equal(res.has("c"), false);
  assert.equal(res.has("zzz"), false);
  assert.equal(parseScreenResult(null, ["a"]).size, 0);
});
