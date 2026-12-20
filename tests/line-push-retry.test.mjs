import test from "node:test";
import assert from "node:assert/strict";
import { linePush } from "../supabase/functions/_shared/line-push.ts";
import { lineAttempt } from "../lib/line-send-attempt.js";

test("lost acknowledgement and manual retry deliver only one LINE message", async t => {
  const storage = new Map();
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    requests.push(init);
    if (requests.length <= 3) throw new DOMException("response lost", "TimeoutError");   // ครบ 3 รอบของการกดครั้งแรก
    return Response.json({ sentMessages: [{ id: "sent-on-first-request" }] }, {
      status: 409, headers: { "x-line-accepted-request-id": "accepted" }
    });
  });
  t.after(() => delete globalThis.sessionStorage);
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (key, val) => storage.set(key, val), removeItem: key => storage.delete(key)
  } });
  const requests = [];
  const identity = ["agent", "chat", "message"];
  const first = await lineAttempt(identity);
  const stats = [];
  const push = key => linePush("test", "test-recipient", [{ type: "text", text: "hello" }], key, s => stats.push(s));
  await assert.rejects(push(first.key), /ยังไม่ได้รับการยืนยัน/);
  assert.deepEqual(stats[0].statuses, ["TimeoutError", "TimeoutError", "TimeoutError"]);
  assert.equal(stats[0].ok, false);
  const retry = await lineAttempt(identity);
  assert.equal((await push(retry.key)).sentMessages[0].id, "sent-on-first-request");
  assert.equal(stats[1].ok, true);
  assert.deepEqual(stats[1].statuses, [409]);
  assert.equal(new Set(requests.map(r => r.headers["X-Line-Retry-Key"])).size, 1);
  assert.equal(new Set(requests.map(r => r.body)).size, 1);
  retry.finish();
  assert.notEqual((await lineAttempt(identity)).key, retry.key);
});

test("LINE rejection is returned without a retry", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ message: "quota exceeded" }, { status: 429 }));
  await assert.rejects(linePush("test","test",[]), /429: quota exceeded/);
  assert.equal(mock.mock.callCount(), 1);
});
