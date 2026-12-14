import { test } from "node:test";
import assert from "node:assert/strict";
import { looksTruncated, uploadMetaAttachment, forgetAttachment } from "../supabase/functions/_shared/meta-attachment.ts";

const jpeg = (body = 100) => new Uint8Array([0xff, 0xd8, ...new Array(body).fill(7), 0xff, 0xd9]);
const png = () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

// fetch ปลอม: URL ไฟล์ต้นทางคืน bytes · URL ของ Meta คืน attachment_id และจดสิ่งที่ส่งไว้
function fakeFetch(fileBytes, { contentType = "image/jpeg", declaredLength, metaResponse = { attachment_id: "999" } } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("message_attachments")) {
      return new Response(JSON.stringify(metaResponse), { status: metaResponse.error ? 400 : 200 });
    }
    return new Response(fileBytes, { status: 200, headers: { "content-type": contentType, "content-length": String(declaredLength ?? fileBytes.length) } });
  };
  return { fn, calls };
}
const opts = (url, fetchFn, type = "image") => ({ pageId: "438134449376109", pageTok: "tok", url, type, filename: "saved-image", graphBase: "https://graph.facebook.com/v22.0", fetchFn });

test("รูป JPEG/PNG ครบ = ไม่ขาด · ท้ายไฟล์หาย = ขาด (เคสรูป Verify เป็นสีเทา)", () => {
  assert.equal(looksTruncated(jpeg(), "image/jpeg"), false);
  assert.equal(looksTruncated(new Uint8Array([...jpeg(), 0, 0]), "image/jpeg"), false);   // ไบต์ศูนย์ต่อท้าย EOI ยังถือว่าครบ
  assert.equal(looksTruncated(jpeg().slice(0, 60), "image/jpeg"), true);
  assert.equal(looksTruncated(png(), "image/png"), false);
  assert.equal(looksTruncated(png().slice(0, 10), "image/png"), true);
  assert.equal(looksTruncated(new Uint8Array(), "image/jpeg"), true);
});

test("โหลดครบ → อัปขึ้น Meta เป็น multipart (filedata + is_reusable) ได้ attachment_id · ส่งรูปเดิมซ้ำใช้ id ที่จำไว้ ไม่อัปซ้ำ", async () => {
  const url = "https://x.supabase.co/storage/v1/object/public/chat-media/saved/a.jpg";
  forgetAttachment("438134449376109", url);
  const { fn, calls } = fakeFetch(jpeg());
  const r1 = await uploadMetaAttachment(opts(url, fn));
  assert.deepEqual(r1, { attachment_id: "999", cached: false, bytes: 104 });
  const metaCall = calls.find((c) => c.url.includes("message_attachments"));
  assert.ok(metaCall.url.startsWith("https://graph.facebook.com/v22.0/438134449376109/message_attachments?access_token="));
  const form = metaCall.init.body;
  assert.deepEqual(JSON.parse(form.get("message")), { attachment: { type: "image", payload: { is_reusable: true } } });
  assert.equal(form.get("filedata").size, 104);
  assert.equal(form.get("filedata").name, "saved-image");

  const r2 = await uploadMetaAttachment(opts(url, fn));
  assert.deepEqual(r2, { attachment_id: "999", cached: true, bytes: 0 });
  assert.equal(calls.length, 2);   // รอบสองไม่ยิงอะไรเลย
});

test("โหลดได้ไม่ครบตาม content-length → ไม่อัปขึ้น Meta", async () => {
  const url = "https://x/b.jpg";
  const { fn, calls } = fakeFetch(jpeg(), { declaredLength: 398000 });
  await assert.rejects(uploadMetaAttachment(opts(url, fn)), /โหลดไฟล์ไม่ครบ/);
  assert.equal(calls.some((c) => c.url.includes("message_attachments")), false);
});

test("รูปท้ายไฟล์ขาด (ขนาดตรง header) → ไม่อัปขึ้น Meta · ไฟล์ทั่วไปไม่เช็คท้ายไฟล์", async () => {
  const cut = jpeg().slice(0, 50);
  const a = fakeFetch(cut);
  await assert.rejects(uploadMetaAttachment(opts("https://x/c.jpg", a.fn)), /ไม่สมบูรณ์/);
  assert.equal(a.calls.some((c) => c.url.includes("message_attachments")), false);
  const b = fakeFetch(cut, { contentType: "application/pdf" });
  assert.equal((await uploadMetaAttachment(opts("https://x/c.pdf", b.fn, "file"))).attachment_id, "999");
});

test("Meta ปฏิเสธการอัป → โยน error ให้ผู้เรียกไปส่งแบบ URL แทน · ไม่จำ id", async () => {
  const url = "https://x/d.jpg";
  const { fn } = fakeFetch(jpeg(), { metaResponse: { error: { message: "(#10) permission" } } });
  await assert.rejects(uploadMetaAttachment(opts(url, fn)), /อัปโหลดขึ้น Meta ไม่สำเร็จ: \(#10\) permission/);
  const ok = fakeFetch(jpeg());
  assert.equal((await uploadMetaAttachment(opts(url, ok.fn))).cached, false);
});

// ที่เก็บถาวรปลอม (แทนตาราง meta_attachment_cache)
function memStore(initial = {}) {
  const rows = new Map(Object.entries(initial));
  const log = [];
  return {
    rows, log,
    async get(p, u) { log.push("get"); return rows.get(`${p}|${u}`) ?? null; },
    async set(p, u, id) { log.push("set"); rows.set(`${p}|${u}`, id); },
    async forget(p, u) { log.push("forget"); rows.delete(`${p}|${u}`); },
  };
}

test("รูปคลังคำตอบ: function เย็น (ความจำว่าง) แต่ตารางมี id → ใช้ id เดิม ไม่โหลด/ไม่อัปใหม่", async () => {
  const url = "https://x.supabase.co/storage/v1/object/public/chat-media/saved/verify.jpg";
  await forgetAttachment("438134449376109", url);
  const store = memStore({ [`438134449376109|${url}`]: "777" });
  const { fn, calls } = fakeFetch(jpeg());
  const r = await uploadMetaAttachment({ ...opts(url, fn), store });
  assert.deepEqual(r, { attachment_id: "777", cached: true, bytes: 0 });
  assert.equal(calls.length, 0);
});

test("รูปคลังคำตอบที่ยังไม่เคยอัป → อัปแล้วจดลงตาราง · forget ลบทั้งความจำและตาราง", async () => {
  const url = "https://x.supabase.co/storage/v1/object/public/chat-media/saved/new.jpg";
  const store = memStore();
  await forgetAttachment("438134449376109", url, store);
  const { fn } = fakeFetch(jpeg());
  assert.equal((await uploadMetaAttachment({ ...opts(url, fn), store })).cached, false);
  assert.equal(store.rows.get(`438134449376109|${url}`), "999");
  await forgetAttachment("438134449376109", url, store);
  assert.equal(store.rows.size, 0);
});

test("ไฟล์ที่แนบครั้งเดียว (ไม่ใช่ chat-media/saved) → ไม่แตะตาราง", async () => {
  const url = "https://x.supabase.co/storage/v1/object/public/chat-media/uploads/once.jpg";
  const store = memStore();
  const { fn } = fakeFetch(jpeg());
  await uploadMetaAttachment({ ...opts(url, fn), store });
  assert.deepEqual(store.log, []);
});

test("ตารางพัง → ยังอัปและส่งได้ตามปกติ", async () => {
  const url = "https://x.supabase.co/storage/v1/object/public/chat-media/saved/broken.jpg";
  await forgetAttachment("438134449376109", url);
  const bad = { get: async () => { throw new Error("db down"); }, set: async () => { throw new Error("db down"); }, forget: async () => {} };
  const { fn } = fakeFetch(jpeg());
  assert.equal((await uploadMetaAttachment({ ...opts(url, fn), store: bad })).attachment_id, "999");
});
