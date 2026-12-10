import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeOtnConfig, buildOptinMessage, parseOtnOptin, tokenExpiresAt, lastCustomerAt, insideResponseWindow,
  readyForAutoOptin, canRequestAgain, followupCycleKey, inSendHours, expiryWindow, pickExpiredMembers,
  repliesAfter, normalizeSentiment, cleanFollowupText, OTN_TITLE_MAX,
} from "../supabase/functions/_shared/otn.ts";

const NOW = Date.parse("2026-12-09T05:00:00Z");   // 12:00 เวลาไทย
const H = 3600 * 1000;
const D = 24 * H;
const iso = (ms) => new Date(ms).toISOString();

test("ค่าตั้งเริ่มต้นปิดระบบ และโหมดรอแอดมิน", () => {
  const c = normalizeOtnConfig(null);
  assert.equal(c.enabled, false);
  assert.equal(c.mode, "review");
  assert.equal(c.auto_request, true);
});

test("ค่าตั้งถูกจำกัดช่วง กันตั้งค่าแปลก ๆ", () => {
  const c = normalizeOtnConfig({ enabled: true, mode: "auto", request_cooldown_days: 0, send_start_hour: 22, send_end_hour: 5, max_per_run: 999, request_title: "ก".repeat(100) });
  assert.equal(c.mode, "auto");
  assert.equal(c.request_cooldown_days, 1);
  assert.equal(c.send_end_hour, 23);          // จบต้องหลังเริ่ม
  assert.equal(c.max_per_run, 50);
  assert.equal([...c.request_title].length, OTN_TITLE_MAX);
  assert.equal(normalizeOtnConfig({ mode: "อะไรก็ได้" }).mode, "review");
});

test("การ์ดขอสิทธิ์เป็น template one_time_notif_req", () => {
  const m = buildOptinMessage("แจ้งเตือนฉัน");
  assert.equal(m.attachment.payload.template_type, "one_time_notif_req");
  assert.equal(m.attachment.payload.title, "แจ้งเตือนฉัน");
  assert.equal(m.attachment.payload.payload, "expiry_followup");
});

test("อ่าน webhook optin ได้ token และไม่สนใจ event อื่น", () => {
  const ev = { sender: { id: "123" }, timestamp: NOW, optin: { type: "one_time_notif_req", payload: "expiry_followup", one_time_notif_token: "tok" } };
  assert.deepEqual(parseOtnOptin(ev), { psid: "123", token: "tok", topic: "expiry_followup", at: iso(NOW) });
  assert.equal(parseOtnOptin({ sender: { id: "1" }, message: { text: "hi" } }), null);
  assert.equal(parseOtnOptin({ sender: { id: "1" }, optin: { type: "notification_messages" } }), null);
  assert.equal(parseOtnOptin({ sender: { id: "1" }, optin: { type: "one_time_notif_req" } }), null);
});

test("token หมดอายุราว 1 ปี (360 วัน)", () => {
  assert.equal(tokenExpiresAt(iso(NOW)), iso(NOW + 360 * D));
});

test("กรอบ 24 ชม. นับจากข้อความล่าสุดของลูกค้า ไม่นับข้อความแอดมิน", () => {
  const tr = [{ w: "u", t: "สวัสดี", at: iso(NOW - 20 * H) }, { w: "p", t: "ค่ะ", at: iso(NOW - 1 * H) }];
  assert.equal(lastCustomerAt(tr), iso(NOW - 20 * H));
  assert.equal(insideResponseWindow(tr, NOW), true);
  assert.equal(insideResponseWindow([{ w: "u", t: "x", at: iso(NOW - 25 * H) }, { w: "p", t: "y", at: iso(NOW - H) }], NOW), false);
  assert.equal(insideResponseWindow([], NOW), false);
});

test("ขอสิทธิ์อัตโนมัติเฉพาะตอนจบบทสนทนา (แอดมินตอบล่าสุด เงียบแล้ว อยู่ในกรอบ)", () => {
  const base = [{ w: "u", t: "ถาม", at: iso(NOW - 3 * H) }, { w: "p", t: "ตอบ", at: iso(NOW - 2 * H) }];
  assert.equal(readyForAutoOptin({ transcript: base, awaitingReply: false, now: NOW }), true);
  // ลูกค้ายังรอคำตอบ
  assert.equal(readyForAutoOptin({ transcript: base, awaitingReply: true, now: NOW }), false);
  // ข้อความล่าสุดเป็นของลูกค้า
  assert.equal(readyForAutoOptin({ transcript: [...base, { w: "u", t: "อีกข้อ", at: iso(NOW - H) }], awaitingReply: false, now: NOW }), false);
  // เพิ่งตอบ ยังไม่ถึง 30 นาที อาจยังคุยกันอยู่
  assert.equal(readyForAutoOptin({ transcript: [{ w: "u", t: "ถาม", at: iso(NOW - 20 * 60000) }, { w: "p", t: "ตอบ", at: iso(NOW - 10 * 60000) }], awaitingReply: false, now: NOW }), false);
  // เลยกรอบ 24 ชม.แล้ว
  assert.equal(readyForAutoOptin({ transcript: [{ w: "u", t: "ถาม", at: iso(NOW - 30 * H) }, { w: "p", t: "ตอบ", at: iso(NOW - 2 * H) }], awaitingReply: false, now: NOW }), false);
});

test("ไม่ขอสิทธิ์ซ้ำถ้ามี token อยู่แล้ว หรือยังไม่ครบ cooldown", () => {
  assert.equal(canRequestAgain({ hasActiveToken: true, lastRequestedAt: null, cooldownDays: 30, now: NOW }), false);
  assert.equal(canRequestAgain({ hasActiveToken: false, lastRequestedAt: null, cooldownDays: 30, now: NOW }), true);
  assert.equal(canRequestAgain({ hasActiveToken: false, lastRequestedAt: iso(NOW - 10 * D), cooldownDays: 30, now: NOW }), false);
  assert.equal(canRequestAgain({ hasActiveToken: false, lastRequestedAt: iso(NOW - 31 * D), cooldownDays: 30, now: NOW }), true);
});

test("กุญแจรอบติดตามใช้วันที่เวลาไทย", () => {
  // 2026-12-08T18:00Z = 9 ธ.ค. 01:00 เวลาไทย
  assert.equal(followupCycleKey("2026-12-08T18:00:00+00:00"), "exp-2026-12-09");
});

test("ส่งเฉพาะช่วงเวลาที่ตั้ง (เวลาไทย)", () => {
  const cfg = { send_start_hour: 9, send_end_hour: 20 };
  assert.equal(inSendHours(cfg, NOW), true);                                   // 12:00
  assert.equal(inSendHours(cfg, Date.parse("2026-12-09T15:00:00Z")), false);  // 22:00
  assert.equal(inSendHours(cfg, Date.parse("2026-12-09T01:59:00Z")), false);  // 08:59
});

test("เลือกสมาชิกหมดอายุ: ใช้วันหมดล่าสุดต่อคน ข้ามคนที่ยังมีสคริปต์ใช้งานอยู่", () => {
  const win = expiryWindow({ days_after_expiry: 0, lookback_days: 14 }, NOW);
  const rows = [
    // หมดเมื่อ 2 วันก่อน ทั้งสองสคริปต์ → ตาม (ใช้วันล่าสุด)
    { username: "Alice_1", expiration: iso(NOW - 5 * D), status: "expired" },
    { username: "alice_1", expiration: iso(NOW - 2 * D), status: "expired" },
    // สคริปต์หนึ่งหมด แต่อีกสคริปต์ยังใช้งานอยู่ → ไม่ตาม
    { username: "bob", expiration: iso(NOW - 1 * D), status: "expired" },
    { username: "bob", expiration: iso(NOW + 20 * D), status: "active" },
    // หมดนานเกิน lookback → ไม่ตาม
    { username: "carol", expiration: iso(NOW - 30 * D), status: "expired" },
    // ตลอดชีพ → ไม่ตาม
    { username: "dave", expiration: null, status: "active" },
    { username: "dave", expiration: iso(NOW - D), status: "expired" },
    // ค่าจาก Postgres แบบ +00:00
    { username: "erin", expiration: "2026-12-08T05:00:00+00:00", status: "active" },
  ];
  const out = pickExpiredMembers(rows, win, NOW).sort((a, b) => a.username.localeCompare(b.username));
  assert.deepEqual(out.map((o) => o.username), ["alice_1", "erin"]);
  assert.equal(out[0].expiration, iso(NOW - 2 * D));
});

test("ช่วงวันหมดอายุเลื่อนตาม days_after_expiry", () => {
  const w = expiryWindow({ days_after_expiry: 3, lookback_days: 14 }, NOW);
  assert.equal(w.to, iso(NOW - 3 * D));
  assert.equal(w.from, iso(NOW - 14 * D));
  const narrow = expiryWindow({ days_after_expiry: 10, lookback_days: 5 }, NOW);
  assert.ok(Date.parse(narrow.from) < Date.parse(narrow.to));
});

test("คำตอบลูกค้าหลังส่งข้อความติดตาม (ใช้คำแปลไทยถ้ามี)", () => {
  const sent = iso(NOW - 5 * H);
  const tr = [
    { w: "u", t: "ก่อนหน้า", at: iso(NOW - 6 * H) },
    { w: "p", t: "ติดตาม", at: sent },
    { w: "u", t: "good", th: "ดี", at: iso(NOW - 4 * H) },
    { w: "u", t: "  ", at: iso(NOW - 3 * H) },
  ];
  assert.deepEqual(repliesAfter(tr, sent), ["ดี"]);
});

test("ผลวิเคราะห์จาก AI ถูกทำให้อยู่ในรูปแบบที่เก็บได้", () => {
  const ok = normalizeSentiment({ sentiment: "positive", score: 2, summary: "ชอบ", reasons: ["ใช้ดี", ""], churn_risk: "low" });
  assert.equal(ok.sentiment_score, 1);
  assert.deepEqual(ok.reasons, ["ใช้ดี"]);
  assert.equal(ok.needs_human, false);
  const bad = normalizeSentiment({ sentiment: "angry" });
  assert.equal(bad.sentiment, "neutral");
  assert.equal(bad.churn_risk, "medium");
  const neg = normalizeSentiment({ sentiment: "negative" });
  assert.equal(neg.needs_human, true);
  assert.equal(neg.churn_risk, "high");
});

test("ข้อความติดตามถูกตัดความยาวและช่องว่าง", () => {
  assert.equal(cleanFollowupText("  สวัสดี\n\n\n\nค่ะ "), "สวัสดี\n\nค่ะ");
  assert.equal([...cleanFollowupText("ก".repeat(1000))].length, 600);
});
