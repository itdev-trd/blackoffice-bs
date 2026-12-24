import { test } from "node:test";
import assert from "node:assert/strict";
import {
  captionMid, cleanText, getTelegramConfig, mergeTelegramEdit, safeEqual, saveTelegramMedia, sendTelegramFile, sendTelegramText,
  sniffFile, sniffMedia, telegramCall, telegramContent, TelegramError, telegramErrorTh, telegramItems, telegramName, telegramPreview, telegramRoute, telegramTarget,
} from "../supabase/functions/_shared/telegram.ts";
import { canSeeChatPage, isPrivateTelegramPage, loadChatPageRules } from "../supabase/functions/_shared/chat-pages.ts";
import { autoBubbles, autoReplyAndNotify, menuKeyboard } from "../supabase/functions/_shared/telegram-auto.ts";
import { handleTelegramUpdate, RetryLater } from "../supabase/functions/_shared/telegram-ingest.ts";

const TOKEN = "123456:SECRET-bot-token";
const CFG = { token: TOKEN, webhookSecret: "hook-secret" };
const OWNER = "100";
const customer = { id: 555, is_bot: false, first_name: "สมชาย", last_name: "ใจดี", username: "somchai" };
const owner = { id: 100, is_bot: false, first_name: "เจ้าของ" };
const chat = { id: 555, type: "private", first_name: "สมชาย", last_name: "ใจดี", username: "somchai" };
const message = (extra = {}) => ({ message_id: 7, date: 1782262800, business_connection_id: "bc1", from: customer, chat, ...extra });
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const MP4 = new Uint8Array([0, 0, 0, 24, ...Buffer.from("ftypisom"), 0, 0, 0, 0]);

// ---------- ข้อความของใคร ----------
test("แยกข้อความลูกค้า / เจ้าของพิมพ์เอง / ข้อความอัตโนมัติ", () => {
  assert.deepEqual(telegramRoute(message(), OWNER), { w: "u", auto: false, chatId: "555" });
  assert.deepEqual(telegramRoute(message({ from: owner }), OWNER), { w: "p", auto: false, chatId: "555" });
  assert.deepEqual(telegramRoute(message({ from: owner, is_from_offline: true }), OWNER), { w: "p", auto: true, chatId: "555" });
});

test("ข้อความที่ส่งจากเว็บเราไม่เก็บซ้ำ แต่ถ้าถูกแก้ไขต้องตามไปแก้", () => {
  const sent = message({ from: owner, sender_business_bot: { id: 9, is_bot: true } });
  assert.equal(telegramRoute(sent, OWNER), null);
  assert.equal(telegramRoute(sent, OWNER, true)?.w, "p");
});

test("ไม่เก็บ: รหัสเข้าสู่ระบบของ Telegram, Saved Messages, กลุ่ม, บอท, ข้อความที่ยังไม่ถูกส่งจริง", () => {
  for (const id of [777000, 489000]) assert.equal(telegramRoute(message({ from: { id, is_bot: false }, chat: { id, type: "private" } }), OWNER), null);
  assert.equal(telegramRoute(message({ from: owner, chat: { id: 100, type: "private" } }), OWNER), null);
  assert.equal(telegramRoute(message({ chat: { id: -5, type: "supergroup" } }), OWNER), null);
  assert.equal(telegramRoute(message({ from: { ...customer, is_bot: true } }), OWNER), null);
  assert.equal(telegramRoute(message({ from: { id: 999, is_bot: false } }), OWNER), null);
  assert.equal(telegramRoute(message({ message_id: 0 }), OWNER), null);
});

// ---------- เนื้อหา ----------
test("ป้ายของข้อความแต่ละชนิดตรงกับที่หน้าแชทรู้จัก", () => {
  const f = (uid) => ({ file_id: `id-${uid}`, file_unique_id: uid, file_size: 10 });
  const label = (m) => telegramContent(m)?.text;
  assert.equal(label({ text: "สวัสดี" }), "สวัสดี");
  assert.equal(telegramContent({ photo: [f("s"), f("big")] }).media.uid, "big");
  assert.equal(label({ photo: [f("a")] }), "[รูปภาพ]");
  assert.equal(label({ video_note: f("a") }), "[วิดีโอ]");
  assert.equal(telegramContent({ animation: f("gif"), document: { ...f("gif"), file_name: "a.mp4" } }).text, "[วิดีโอ]");
  assert.equal(label({ voice: f("a") }), "[เสียง]");
  assert.equal(label({ document: { ...f("a"), file_name: "สัญญา.pdf", mime_type: "application/pdf" } }), "[ไฟล์: สัญญา.pdf]");
  assert.equal(label({ document: { ...f("a"), file_name: "x.svg", mime_type: "image/svg+xml" } }), "[ไฟล์: x.svg]");
  assert.equal(label({ document: { ...f("a"), mime_type: "image/png" } }), "[รูปภาพ]");
  assert.equal(label({ venue: { title: "ร้าน", address: "ถนน" }, location: { latitude: 1, longitude: 2 } }), "[ตำแหน่ง: ร้าน · ถนน]");
  assert.equal(label({ location: { latitude: 13.7, longitude: 100.5 } }), "[ตำแหน่ง: 13.7, 100.5]");
  assert.match(label({ widget: { html: "<b>x</b>" } }), /เว็บยังเปิดไม่ได้/);
  assert.equal(telegramContent({ pinned_message: {} }), null);
});

test("สติกเกอร์นิ่งใช้ไฟล์จริง สติกเกอร์ขยับใช้ภาพนิ่ง", () => {
  const thumb = { file_id: "t", file_unique_id: "thumb" };
  const s = { file_id: "s", file_unique_id: "full", thumbnail: thumb };
  assert.equal(telegramContent({ sticker: s }).media.uid, "full");
  assert.equal(telegramContent({ sticker: { ...s, is_animated: true } }).media.uid, "thumb");
  assert.equal(telegramContent({ sticker: { ...s, is_video: true, thumbnail: undefined } }).media, null);
});

test("ข้อความจัดรูปแบบ (rich message) อ่านเป็นตัวหนังสือล้วน", () => {
  const c = telegramContent({ rich_message: { blocks: [
    { type: "heading", text: ["หัวข้อ ", { type: "bold", text: "สำคัญ" }] },
    { type: "list", items: [{ label: "1.", blocks: [{ type: "paragraph", text: { type: "url", text: "ลิงก์", url: "https://x.co" } }] }] },
    { type: "photo", photo: [{ file_id: "SHOULD-NOT-LEAK" }], caption: { text: "คำบรรยาย" } },
  ] } });
  assert.equal(c.text, "หัวข้อ สำคัญ\n1. ลิงก์\n[รูปภาพ]\nคำบรรยาย");
});

test("ตัวอักษรที่ฐานข้อมูลเก็บไม่ได้ถูกตัดออก อีโมจิปกติยังอยู่", () => {
  assert.equal(cleanText("a\u0000b😀\ud83d!"), "ab😀\uFFFD!");
  assert.equal(telegramName({ first_name: "A", username: "a_b" }), "A (@a_b)");
  assert.equal(telegramName({}), "ลูกค้า Telegram");
});

test("รูปที่มีคำบรรยายแยกเป็นสองรายการ · การอ้างข้อความเดิมถูกเก็บไว้", () => {
  const m = message({ photo: [{ file_id: "f", file_unique_id: "u1" }], caption: "ราคาเท่าไหร่", reply_to_message: { message_id: 3, text: "โปรวันนี้" } });
  const c = telegramContent(m);
  const items = telegramItems(m, telegramRoute(m, OWNER), c, { url: "https://s/x.jpg", mime: "image/jpeg" });
  assert.deepEqual(items.map((x) => [x.w, x.t, x.mid]), [["u", "[รูปภาพ]", "7"], ["u", "ราคาเท่าไหร่", captionMid("7")]]);
  assert.equal(items[0].img, "https://s/x.jpg");
  assert.equal(items[0].reply_to_text, "โปรวันนี้");
  assert.equal(items[0].reply_to_mid, "3");
  assert.equal(items[0].at, "2026-06-24T01:00:00.000Z");
  assert.equal(telegramPreview(c), "[รูปภาพ] ราคาเท่าไหร่");
});

// ---------- แก้ไขข้อความ ----------
test("แก้ไขที่ไม่มีอะไรเปลี่ยน (พรีวิวลิงก์โหลดเสร็จ) ไม่ขึ้นว่าแก้ไขแล้ว", () => {
  const old = { w: "p", t: "ดู https://x.co ", mid: "7", at: "A", by: "tip@x.co", via: "telegram" };
  assert.equal(mergeTelegramEdit([old], [{ w: "p", t: "ดู https://x.co", mid: "7", at: "B" }], "E"), null);
});

test("แก้ข้อความ: ชื่อคนตอบกับเวลาเดิมอยู่ครบ คำแปลเก่าทิ้ง", () => {
  const old = { w: "p", t: "เก่า", th: "คำแปลเก่า", mid: "7", at: "A", by: "tip@x.co" };
  assert.deepEqual(mergeTelegramEdit([old], [{ w: "p", t: "ใหม่", mid: "7", at: "B", via: "telegram" }], "E"),
    [{ w: "p", t: "ใหม่", mid: "7", at: "A", by: "tip@x.co", via: "telegram", edited_at: "E" }]);
});

test("แก้คำบรรยาย: รูปเดิมอยู่ · เปลี่ยนรูปแต่โหลดรูปใหม่ไม่ได้ = ไม่โชว์รูปเก่า", () => {
  const olds = [{ w: "u", t: "[รูปภาพ]", mid: "7", at: "A", img: "old.jpg", tg_file: "u1" }, { w: "u", t: "เก่า", mid: "7:c", at: "A" }];
  const news = [{ w: "u", t: "[รูปภาพ]", mid: "7", at: "A", tg_file: "u1" }, { w: "u", t: "ใหม่", mid: "7:c", at: "A" }];
  const kept = mergeTelegramEdit(olds, news, "E");
  assert.equal(kept[0].img, "old.jpg");
  assert.equal(kept[0].edited_at, undefined);
  assert.equal(kept[1].edited_at, "E");
  const swapped = mergeTelegramEdit(olds, [{ ...news[0], tg_file: "u2" }], "E");
  assert.equal(swapped.length, 1);
  assert.equal(swapped[0].img, undefined);
  assert.equal(swapped[0].edited_at, "E");
});

// ---------- คุยกับ Telegram ----------
test("โทเค็นบอทไม่หลุดไปกับข้อความ error", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => { throw new TypeError(`error sending request for url (${url})`); });
  await assert.rejects(telegramCall(TOKEN, "getMe"), (e) => e instanceof TelegramError && e.code === 0 && !String(e.stack).includes("SECRET") && !telegramErrorTh(e).includes("SECRET"));
  const warn = t.mock.method(console, "warn", () => {});
  assert.equal(await saveTelegramMedia({}, CFG, { fileId: "f", uid: "u", size: 1 }, "r"), null);
  assert.ok(!JSON.stringify(warn.mock.calls.map((c) => c.arguments)).includes("SECRET"));
});

test("ข้อผิดพลาดของ Telegram แปลเป็นภาษาไทยที่แอดมินทำต่อได้", () => {
  const th = (code, d, retry) => telegramErrorTh(new TelegramError(code, d, retry));
  assert.match(th(400, "Bad Request: BUSINESS_PEER_USAGE_MISSING"), /24 ชั่วโมง/);
  assert.match(th(400, "Bad Request: BUSINESS_CONNECTION_INVALID"), /เชื่อมบอทใหม่/);
  assert.match(th(400, "Bad Request: business connection not found"), /เชื่อมบอทใหม่/);
  assert.match(th(403, "Forbidden: bot was blocked by the user"), /ลูกค้าบล็อก/);
  assert.match(th(429, "Too Many Requests", 7), /7 วินาที/);
  assert.match(th(401, "Unauthorized"), /โทเค็น/);
  assert.match(th(0, "no response"), /ยังไม่รู้ว่าส่งถึง/);
  assert.equal(th(400, "Bad Request: something new"), "Telegram: Bad Request: something new");
});

test("ส่งข้อความในนามบัญชี + อ้างข้อความเดิม · ยาวเกินไม่ยิงออกไป", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push([url, JSON.parse(init.body)]); return Response.json({ ok: true, result: { message_id: 88 } }); });
  const target = { token: TOKEN, connectionId: "bc1", chatId: "555", replyTo: "7:c" };
  assert.equal(await sendTelegramText(target, "สวัสดี"), "88");
  assert.ok(calls[0][0].endsWith("/sendMessage"));
  assert.deepEqual(calls[0][1], { business_connection_id: "bc1", chat_id: "555", reply_parameters: { message_id: 7 }, text: "สวัสดี" });
  await assert.rejects(sendTelegramText(target, "ก".repeat(4097)), (e) => /ยาวเกิน/.test(telegramErrorTh(e)));
  assert.equal(calls.length, 1);
});

const STORAGE = "https://db.test/storage/v1/object/public/";
test("ส่งรูปจาก storage ของเรา: อัปไฟล์ขึ้นตรง · Telegram ไม่รับเป็นรูปก็ส่งเป็นไฟล์แทน", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(String(url).split("/").pop());
    if (String(url).startsWith(STORAGE)) return new Response(JPEG);
    assert.equal(init.body.get("business_connection_id"), "bc1");
    if (String(url).endsWith("/sendPhoto")) return Response.json({ ok: false, error_code: 400, description: "Bad Request: PHOTO_INVALID_DIMENSIONS" }, { status: 400 });
    assert.equal(init.body.get("document").name, "สลิป.jpg");
    return Response.json({ ok: true, result: { message_id: 90 } });
  });
  const target = { token: TOKEN, connectionId: "bc1", chatId: "555" };
  assert.equal(await sendTelegramFile(target, { type: "image", url: `${STORAGE}chat-media/a.jpg`, filename: "สลิป.jpg" }, STORAGE), "90");
  assert.deepEqual(calls, ["a.jpg", "sendPhoto", "sendDocument"]);
});

test("ลิงก์ภายนอก: เซิร์ฟเวอร์เราไม่เปิดเอง ส่งลิงก์ให้ Telegram", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push([String(url), init.body]); return Response.json({ ok: true, result: { message_id: 1 } }); });
  await sendTelegramFile({ token: TOKEN, connectionId: "bc1", chatId: "555" }, { type: "image", url: "http://169.254.169.254/latest" }, STORAGE);
  assert.equal(calls.length, 1);
  assert.ok(calls[0][0].startsWith("https://api.telegram.org/"));
  assert.equal(JSON.parse(calls[0][1]).photo, "http://169.254.169.254/latest");
});

test("หมดเวลาระหว่างส่งรูป ไม่ส่งซ้ำเอง (กันลูกค้าได้สองรอบ)", async (t) => {
  let sends = 0;
  t.mock.method(globalThis, "fetch", async (url) => { if (String(url).startsWith(STORAGE)) return new Response(JPEG); sends++; throw new DOMException("x", "TimeoutError"); });
  await assert.rejects(sendTelegramFile({ token: TOKEN, connectionId: "bc1", chatId: "555" }, { type: "image", url: `${STORAGE}a.jpg` }, STORAGE), (e) => e.code === 0);
  assert.equal(sends, 1);
});

// ---------- รูปที่ลูกค้าส่ง ----------
test("ดูชนิดไฟล์จากตัวไฟล์จริง — ไฟล์เว็บที่ปลอมเป็นรูปดาวน์โหลดได้อย่างเดียว ไม่เปิดในเบราว์เซอร์", async (t) => {
  assert.equal(sniffMedia(JPEG).mime, "image/jpeg");
  assert.equal(sniffMedia(MP4).mime, "video/mp4");
  assert.equal(sniffMedia(new Uint8Array([0, 0, 0, 24, ...Buffer.from("ftypheic")])), null);
  assert.equal(sniffMedia(new Uint8Array(Buffer.from("<html><script>"))), null);
  assert.equal(sniffMedia(new Uint8Array()), null);

  let body = JPEG;
  const uploads = [];
  const admin = { storage: { from: (b) => ({ upload: async (p, _d, o) => { uploads.push([b, p, o.contentType]); return {}; }, getPublicUrl: (p) => ({ data: { publicUrl: `https://db.test/${p}` } }) }) } };
  t.mock.method(globalThis, "fetch", async (url) => String(url).endsWith("/getFile") ? Response.json({ ok: true, result: { file_path: "photos/1.jpg" } }) : new Response(body));
  const saved = await saveTelegramMedia(admin, CFG, { fileId: "f", uid: "unique-id", size: 13 }, "tg_1_2");
  assert.equal(saved.mime, "image/jpeg");
  assert.match(uploads[0][1], /^[0-9a-f]{64}\.jpg$/);
  assert.equal(uploads[0][0], "telegram-media");
  body = "<html><script>alert(1)</script>";
  const web = await saveTelegramMedia(admin, CFG, { fileId: "f", uid: "u2", size: 13, name: "สลิป.html" }, "tg_1_2");
  assert.equal(web.mime, "application/octet-stream");
  assert.match(web.url, /\.html\?download=%E0/);
  assert.equal(uploads[1][2], "application/octet-stream");
  body = JPEG;
  await saveTelegramMedia(admin, CFG, { fileId: "f", uid: "unique-id", size: 13 }, "tg_1_3");
  assert.notEqual(uploads[2][1], uploads[0][1]);   // ไฟล์เดียวกันคนละห้อง = คนละชื่อ ลบแยกกันได้
  assert.equal(await saveTelegramMedia(admin, CFG, { fileId: "f", uid: "u3", size: 21 * 1024 * 1024 }, "r"), null);
  assert.equal(uploads.length, 3);
  const bytes = (s) => new Uint8Array(Buffer.from(s));
  assert.deepEqual(["%PDF-1.7", "OggS....", "ID3.....", "\0\0\0\0ftypM4A ", "MZ"].map((x) => sniffFile(bytes(x), "a.EXE").mime),
    ["application/pdf", "audio/ogg", "audio/mpeg", "audio/mp4", "application/octet-stream"]);
  assert.equal(sniffFile(bytes("MZ"), "a.EXE").ext, "exe");
});

test("ไฟล์ PDF/เสียงเปิดจากแชทได้ · โหลดไม่สำเร็จบอกแอดมิน · เน็ตสะดุดลองใหม่หนึ่งครั้ง", async (t) => {
  const m = { message_id: 7, date: 1, document: { file_id: "f", file_unique_id: "u", file_name: "สลิป.pdf", mime_type: "application/pdf" } };
  const route = { w: "u", auto: false, chatId: "5" };
  const c = telegramContent(m);
  assert.equal(c.media.name, "สลิป.pdf");
  const [ok] = telegramItems(m, route, c, { url: "https://db.test/a.pdf", mime: "application/pdf" });
  assert.deepEqual([ok.img, ok.file_url, ok.file_missing], [undefined, "https://db.test/a.pdf", undefined]);
  const [bad] = telegramItems(m, route, c, null);
  assert.equal(bad.file_missing, "failed");
  assert.equal(mergeTelegramEdit([ok], [bad], "E"), null);   // แก้ข้อความอื่น ไฟล์เดิมไม่หาย
  assert.ok(telegramContent({ voice: { file_id: "v", file_unique_id: "v" } }).media);
  let n = 0;
  t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (url) => { if (++n === 1) throw new TypeError("net"); return String(url).endsWith("/getFile") ? Response.json({ ok: true, result: { file_path: "a" } }) : new Response("%PDF-1.7"); });
  const admin = { storage: { from: () => ({ upload: async () => ({}), getPublicUrl: (p) => ({ data: { publicUrl: p } }) }) } };
  assert.equal((await saveTelegramMedia(admin, CFG, c.media, "r")).mime, "application/pdf");
});

test("เทียบรหัสลับ + อ่านตั้งค่าไม่ได้ต้องโยน error (ห้ามคิดว่ายังไม่ได้ตั้งค่า)", async () => {
  assert.equal(safeEqual("abc", "abc"), true);
  for (const [a, b] of [["abc", "abd"], ["abc", "ab"], ["", ""]]) assert.equal(safeEqual(a, b), false);
  const q = (r) => ({ from: () => ({ select: () => ({ in: async () => r }) }) });
  assert.deepEqual(await getTelegramConfig(q({ data: [{ key: "telegram_bot_token", value: "T" }] })), { token: "T", webhookSecret: "" });
  await assert.rejects(getTelegramConfig(q({ error: new Error("db down") })));
});

// ---------- ตอบอัตโนมัติแบบ LINE OA ----------
const RULES = [
  { id: "w", message: "Hi {name}!\n---\nPick a topic", line_triggers: ["/start"] },
  { id: "i", message: "Free for 1 month", line_triggers: ["📊 Free indicators", "indicator"] },
  { id: "e", message: "[Image 1]\n---\nEA info", image_urls: [`${STORAGE}ea.jpg`], line_triggers: ["🤖 EA for MT5", "ea"] },
  { id: "x", message: "ไม่มีคำเรียก", line_triggers: [] },
];
async function auto(t, text, { firstTime = true, fail = false } = {}) {
  const sent = [], rpc = [], updates = []; let notified = 0;
  t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).startsWith(STORAGE)) return new Response(JPEG);
    if (fail) return Response.json({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }, { status: 403 });
    sent.push([String(url).split("/").pop(), init.body instanceof FormData ? Object.fromEntries(init.body) : JSON.parse(init.body)]);
    return Response.json({ ok: true, result: { message_id: 50 + sent.length } });
  });
  const q = { select: () => q, eq: (k, v) => { q.where.push([k, v]); return q; }, order: () => q, where: [], then: (ok) => ok({ data: RULES, error: null }) };
  const up = (p) => { const w = []; const o = { eq: (k, v) => { w.push([k, v]); return o; }, then: (ok) => { updates.push([p, w]); ok({ error: null }); } }; return o; };
  const db = { from: (table) => table === "saved_replies" ? q : { update: up }, rpc: async (n, a) => { rpc.push([n, a]); return { error: null }; } };
  await autoReplyAndNotify(db, { token: TOKEN, pageId: "telegram:1", pageName: "p", roomId: "tg_1_5", chatId: "5", name: "Ann", text, firstTime }, STORAGE, () => { notified++; });
  return { sent, rpc, updates, notified, where: q.where };
}
test("กด START → ข้อความต้อนรับ + ปุ่มเมนู ไม่ค้างรอตอบ ไม่เด้งแจ้งเตือน", async (t) => {
  const r = await auto(t, "/start");
  assert.deepEqual(r.sent.map((x) => x[1].text), ["Hi Ann!", "Pick a topic"]);
  assert.deepEqual(r.sent[0][1].reply_markup.keyboard, [[{ text: "📊 Free indicators" }, { text: "🤖 EA for MT5" }]]);
  assert.equal(r.sent[0][1].link_preview_options.is_disabled, true);
  assert.deepEqual(r.where, [["page_id", "telegram:1"]]);   // ไม่ปนข้อความของ LINE/เพจอื่น
  const a = r.rpc[0][1];
  assert.deepEqual([a.p_from_customer, a.p_auto, a.p_items.map((x) => x.mid)], [false, true, ["51", "52"]]);
  assert.equal(r.notified, 0);
  assert.deepEqual(r.updates[0][0], { awaiting_reply: false, unread: false });
  assert.equal((await auto(t, "/start promo", { firstTime: false })).updates.length, 0);   // ลูกค้าเก่าอาจมีคำถามค้างอยู่
});
test("ปุ่ม/คำที่ตรง → ส่งข้อความนั้น และแจ้งแอดมินเหมือนเดิม · คำอื่นบอทเงียบ", async (t) => {
  const r = await auto(t, "  free INDICATORS! ");
  assert.deepEqual([r.sent[0][1].text, r.sent[0][1].reply_markup, r.notified, r.updates.length], ["Free for 1 month", undefined, 1, 0]);
  assert.deepEqual((await auto(t, "🤖 EA for MT5")).sent.map((x) => x[0]), ["sendPhoto", "sendMessage"]);
  for (const text of ["I want free indicators please", "👍", "ไม่มีคำเรียก"]) { const q = await auto(t, text); assert.deepEqual([q.sent.length, q.rpc.length, q.notified], [0, 0, 1], text); }
});
test("ส่งข้อความต้อนรับไม่สำเร็จ → แจ้งแอดมินตามปกติ ไม่บันทึกว่าส่งแล้ว", async (t) => {
  const r = await auto(t, "/start", { fail: true });
  assert.deepEqual([r.rpc.length, r.updates.length, r.notified], [0, 0, 1]);
  assert.equal(menuKeyboard([RULES[0]]), null);
  assert.deepEqual(autoBubbles({ message: "a", image_urls: ["1", "2"] }, ""), [{ img: "1" }, { t: "a" }, { img: "2" }]);
});

// ---------- ใครเห็น ----------
test("แชท Telegram: อ่านกติกาไม่ได้หรือไม่มีแถวตั้งค่า = ไม่มีใครเห็น · เพจอื่นเหมือนเดิม", async () => {
  const rules = (data) => loadChatPageRules({ from: () => ({ select: async () => ({ data }) }) });
  const r = await rules([{ page_id: "telegram:1", chat_viewers: ["Me@x.co"] }, { page_id: "telegram:2", chat_viewers: null }]);
  assert.equal(canSeeChatPage(r, "telegram:1", "me@x.co"), true);
  assert.equal(canSeeChatPage(r, "telegram:1", "other@x.co"), false);
  assert.equal(canSeeChatPage(r, "telegram:2", "other@x.co"), true);
  assert.equal(canSeeChatPage(r, "telegram:3", "me@x.co"), false);
  assert.deepEqual(["telegram:1", "telegram:2", "telegram:3", "438"].map((id) => isPrivateTelegramPage(r, id)), [true, false, true, false]);
  const failed = await rules(null);
  assert.equal(canSeeChatPage(failed, "telegram:2", "me@x.co"), false);
  assert.equal(canSeeChatPage(failed, "438", "me@x.co"), true);
});

// ---------- เก็บลงฐานข้อมูล ----------
// admin ปลอม: ตอบตาม tables ที่กำหนด และจดทุกคำสั่งที่เขียน
function fakeAdmin({ account = { owner_id: OWNER, approved_at: "2026-12-24" }, page = { page_name: "Telegram ร้าน", sync_enabled: true, chat_read_only: false }, room = null, result = { status: "appended", notify: true }, fail = {} } = {}) {
  const writes = [];
  const answer = { telegram_accounts: account, page_lead_config: page, chat_customers: room };
  const admin = {
    writes,
    from(table) {
      const q = { select: () => q, eq: () => q, upsert: (row) => { writes.push([table, row]); answer[table] = { owner_id: row.owner_id, approved_at: null }; return q; },
        maybeSingle: async () => fail[table] ? { error: fail[table] } : { data: answer[table] } };
      return q;
    },
    rpc: async (name, args) => { writes.push([name, args]); return fail[name] ? { error: fail[name] } : { data: result }; },
    storage: { from: () => ({ upload: async () => ({}), getPublicUrl: (p) => ({ data: { publicUrl: `https://db.test/${p}` } }) }) },
  };
  return admin;
}
const run = async (admin, update) => { const sent = []; const status = await handleTelegramUpdate(admin, CFG, update, (n) => sent.push(n)); return { status, sent, writes: admin.writes }; };

test("ลูกค้าทักเข้ามา → เก็บลงห้องของบัญชีนั้น และแจ้งเตือน", async () => {
  const { status, sent, writes } = await run(fakeAdmin(), { business_message: message({ text: "สวัสดีครับ" }) });
  assert.equal(status, "appended");
  const [name, args] = writes[0];
  assert.equal(name, "app_telegram_ingest");
  assert.equal(args.p_id, "tg_100_555");
  assert.equal(args.p_page_id, "telegram:100");
  assert.equal(args.p_customer_name, "สมชาย ใจดี (@somchai)");
  assert.equal(args.p_from_customer, true);
  assert.equal(args.p_items[0].t, "สวัสดีครับ");
  assert.deepEqual(sent, [{ conversation_id: "tg_100_555", page_id: "telegram:100", page_name: "Telegram ร้าน", customer_name: "สมชาย ใจดี (@somchai)", text: "สวัสดีครับ" }]);
});

test("ลูกค้าทักบอทโดยตรง → ห้องของบอท · กด Start เห็นเป็นข้อความไทย · คำสั่งจัดการบอทไม่ใช่ลูกค้า", async () => {
  const admin = () => fakeAdmin({ account: { owner_id: "123456", approved_at: "2026-12-24" } });
  const direct = (text) => ({ message: { ...message({ text }), business_connection_id: undefined } });
  const { status, sent, writes } = await run(admin(), direct("ราคาเท่าไหร่"));
  assert.equal(status, "appended");
  assert.equal(writes[0][1].p_id, "tg_123456_555");
  assert.equal(writes[0][1].p_page_id, "telegram:123456");
  assert.equal(sent.length, 1);
  assert.equal((await run(admin(), direct("/start ads1"))).writes[0][1].p_preview, "[ลูกค้ากดเริ่มแชท]");
  assert.deepEqual((await run(admin(), direct("/start bizChat555"))).writes, []);
  assert.deepEqual((await run(fakeAdmin({ account: null }), direct("x"))).writes, []);
});

test("เลือกบัญชีที่ใช้ส่ง: บอทส่งในนามบอท · บัญชีที่หลุด/ไม่มีสิทธิ์ตอบ บอกวิธีแก้", async () => {
  const admin = (account) => ({ from: (t) => ({ select: () => ({ in: async () => ({ data: [{ key: "telegram_bot_token", value: TOKEN }] }), eq: () => ({ maybeSingle: async () => ({ data: account }) }) }) }) });
  const ok = { approved_at: "x", is_enabled: true, connection_id: "bc1", rights: { can_reply: true } };
  const target = (account, page_id = "telegram:100") => telegramTarget(admin(account), { page_id, psid: "555" }, "7");
  assert.equal((await target({ ...ok, is_bot: true }, "telegram:123456")).connectionId, null);
  assert.equal((await target(ok)).connectionId, "bc1");
  await assert.rejects(target({ ...ok, is_bot: true }, "telegram:999"), /บอทตัวเก่า/);
  await assert.rejects(target({ ...ok, approved_at: null }), /ยังไม่ได้รับอนุญาต/);
  await assert.rejects(target({ ...ok, is_enabled: false }), /หลุดการเชื่อมต่อ/);
  await assert.rejects(target({ ...ok, rights: {} }), (e) => /สิทธิ์ตอบ/.test(telegramErrorTh(e)));
  await assert.rejects(target(null), /ยังไม่ได้รับอนุญาต/);
});

test("ยังไม่อนุญาต / ปิดรับแชท / ไม่มีแถวตั้งค่า = ไม่เก็บอะไรเลย", async () => {
  const update = { business_message: message({ text: "ลับ" }) };
  for (const [admin, status] of [
    [fakeAdmin({ account: { owner_id: OWNER, approved_at: null } }), "not_approved"],
    [fakeAdmin({ page: { sync_enabled: false } }), "page_off"],
    [fakeAdmin({ page: null }), "page_off"],
  ]) assert.deepEqual(await run(admin, update), { status, sent: [], writes: [] });
});

test("บัญชีใหม่ที่เชื่อมเข้ามา → บันทึกเป็นรออนุญาต ไม่แตะสถานะอนุญาตเดิม", async () => {
  const { status, writes } = await run(fakeAdmin(), { business_connection: { id: "bc2", user: owner, is_enabled: true, rights: { can_reply: true }, user_chat_id: 1, date: 1 } });
  assert.equal(status, "connection_saved");
  assert.equal(writes[0][1].owner_id, "100");
  assert.equal(writes[0][1].connection_id, "bc2");
  assert.ok(!("approved_at" in writes[0][1]) && !("approved_by" in writes[0][1]));
});

test("ข้อความจากการเชื่อมต่อที่ไม่รู้จัก → ถาม Telegram แล้วรออนุญาต", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, result: { id: "bcX", user: { id: 777, first_name: "คนอื่น" }, is_enabled: true } }));
  const { status, writes } = await run(fakeAdmin({ account: null }), { business_message: message({ text: "x" }) });
  assert.equal(status, "not_approved");
  assert.deepEqual(writes.map((w) => w[0]), ["telegram_accounts"]);
});

test("เจ้าของคุยส่วนตัวกับคนที่ไม่เคยทักเข้าเว็บ = ไม่เปิดห้องใหม่", async () => {
  const update = { business_message: message({ from: owner, text: "กินข้าวยัง" }) };
  assert.deepEqual(await run(fakeAdmin(), update), { status: "no_room", sent: [], writes: [] });
  const { writes } = await run(fakeAdmin({ room: { id: "tg_100_555" }, result: { status: "owner_appended", notify: false } }), update);
  assert.equal(writes[0][1].p_from_customer, false);
});

test("แก้ไขข้อความ: เจอในห้องถึงจะแก้ ไม่แจ้งเตือนซ้ำ", async () => {
  const update = { edited_business_message: message({ text: "แก้แล้ว", edit_date: 1782262860 }) };
  assert.equal((await run(fakeAdmin(), update)).status, "edit_unknown");
  const room = { transcript: [{ w: "u", t: "เดิม", mid: "7", at: "A" }, { w: "p", t: "ตอบ", mid: "8", at: "B" }] };
  const { status, sent, writes } = await run(fakeAdmin({ room }), update);
  assert.equal(status, "edited");
  assert.deepEqual(sent, []);
  assert.deepEqual(writes[0][1].p_mids, ["7", "7:c"]);
  assert.deepEqual(writes[0][1].p_items.map((x) => [x.t, x.edited_at]), [["แก้แล้ว", "2026-06-24T01:01:00.000Z"]]);
});

test("ฐานข้อมูลสะดุด → ให้ Telegram ส่งใหม่ · ข้อมูลผิดรูป → ไม่ให้ส่งวนขวางคิว", async () => {
  const update = { business_message: message({ text: "x" }) };
  for (const error of [{ message: "fetch failed" }, { code: "57014", message: "timeout" }, { code: "PGRST202", message: "no function" }])
    await assert.rejects(run(fakeAdmin({ fail: { app_telegram_ingest: error } }), update), RetryLater);
  await assert.rejects(run(fakeAdmin({ fail: { telegram_accounts: { message: "down" } } }), update), RetryLater);
  await assert.rejects(run(fakeAdmin({ fail: { app_telegram_ingest: { code: "22P02", message: "bad json" } } }), update), (e) => !(e instanceof RetryLater));
});
