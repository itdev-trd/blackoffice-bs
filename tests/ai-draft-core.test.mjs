// แกน AI ร่างคำตอบ — ส่วนที่ไม่ต้องต่อฐานข้อมูล (ตัดบทสนทนาก่อนแอดมินตอบ / คำถามล่าสุด / ข้อความบทสนทนา)
import test from "node:test";
import assert from "node:assert/strict";
import { chatMessages, lastQuestion, convoText, refsText } from "../supabase/functions/_shared/ai-draft-core.ts";

const T = [
  { w: "u", t: "สวัสดีค่ะ", at: "2026-12-14T01:00:00Z" },
  { w: "p", t: "สวัสดีค่ะ ยินดีให้บริการค่ะ", at: "2026-12-14T01:01:00Z" },
  { w: "u", t: "เปิดบัญชีเพิ่มยังไง", at: "2026-12-14T01:02:00Z" },
  { w: "u", t: "ต้องใช้อะไรบ้าง", at: "2026-12-14T01:02:30Z" },
  { w: "p", t: "กดเปิดบัญชีเพิ่มในแอป XM ได้เลยค่ะ", at: "2026-12-14T01:05:00Z" },
  { w: "p", t: "ตั้งระยะข้อมูลลูกค้าเป็น มาใหม่", at: "2026-12-14T01:05:01Z" },
  { w: "u", t: "", at: "2026-12-14T01:06:00Z" },
];

test("chatMessages ตัดข้อความระบบ/ว่าง และเรียงตามเวลา", () => {
  const m = chatMessages([...T].reverse());
  assert.equal(m.length, 5);
  assert.equal(m[0].t, "สวัสดีค่ะ");
});

test("chatMessages(beforeAt) ไม่เห็นคำตอบของแอดมินหลังคำถาม", () => {
  const m = chatMessages(T, "2026-12-14T01:02:30Z");
  assert.equal(m.length, 4);
  assert.equal(m[m.length - 1].t, "ต้องใช้อะไรบ้าง");
  assert.ok(!convoText(m).includes("แอป XM"));
});

test("lastQuestion รวมข้อความลูกค้าก้อนท้าย", () => {
  const m = chatMessages(T, "2026-12-14T01:02:30Z");
  assert.equal(lastQuestion(m), "เปิดบัญชีเพิ่มยังไง\nต้องใช้อะไรบ้าง");
});

test("lastQuestion ปิดเลขยาว/อีเมล", () => {
  const m = chatMessages([{ w: "u", t: "ไอดี 12345678 อีเมล a@b.com", at: "2026-12-14T01:00:00Z" }]);
  assert.equal(lastQuestion(m), "ไอดี [ตัวเลข] อีเมล [อีเมล]");
});

test("refsText บอกที่มาของคำตอบอ้างอิง", () => {
  assert.match(refsText([]), /ไม่พบ/);
  const s = refsText([{ kind: "recent", a_text: "ตอบ", q_samples: ["ถาม"], a_at: "2026-12-14T01:00:00Z" }]);
  assert.match(s, /แอดมินเพิ่งตอบ 14\/12/);
});
