import { test } from "node:test";
import assert from "node:assert/strict";
import { isMetaSystemNotice, lastRealMessage } from "../supabase/functions/_shared/meta-notice.ts";

test("ข้อความระบบ Meta ตอนตั้งระยะ/ติดป้าย ไม่ใช่คำตอบแอดมิน", () => {
  assert.equal(isMetaSystemNotice('ตั้งระยะข้อมูลลูกค้าเป็น "มีคุณสมบัติ" แล้ว'), true);
  assert.equal(isMetaSystemNotice("เพิ่มป้ายอัตโนมัติแล้ว: ตั้งระยะข้อมูลของลูกค้า"), true);
  assert.equal(isMetaSystemNotice("สวัสดีครับ"), false);
  assert.equal(isMetaSystemNotice("คุณกำลังตอบกลับความคิดเห็นของผู้ใช้ต่อโพสต์บนเพจของคุณ"), false);
});

test("ลูกค้าทักแล้ว Meta ใส่ข้อความระบบตามหลัง = ยังรอตอบ (เคส N-j Home 16 ธ.ค.)", () => {
  const tr = [
    { w: "p", t: "เรียบร้อยแล้วแจ้งแอดมินได้เลยค่ะ" },
    { w: "u", t: "เปิดเรียบร้อยคับ" },
    { w: "p", t: 'ตั้งระยะข้อมูลลูกค้าเป็น "มีคุณสมบัติ" แล้ว' },
  ];
  assert.equal(lastRealMessage(tr)?.w, "u");
  assert.equal(lastRealMessage([...tr, { w: "p", t: "ขอบคุณครับ" }])?.w, "p");
  assert.equal(lastRealMessage([]), null);
});
