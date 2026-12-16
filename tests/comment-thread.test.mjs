import { test } from "node:test";
import assert from "node:assert/strict";
import { isCommentNotice, isCommentOnlyThread } from "../supabase/functions/_shared/comment-thread.ts";

const notice = (lang = "vi") => ({
  w: "u",
  at: "2026-12-15T11:09:14+0000",
  t: lang === "th"
    ? "Facebook สร้างแชทนี้ขึ้นเนื่องจาก A แสดงความคิดเห็นต่อโพสต์ของคุณ ดูความคิดเห็น(https://facebook.com/reel/1?comment_id=9)"
    : "Facebook tạo đoạn chat này vì A đã bình luận về bài viết của bạn. Xem bình luận(https://facebook.com/story.php?story_fbid=x&id=1&comment_id=1133728666168864)",
});
const comment = { w: "u", t: "AVIP .WIN", at: "2026-12-15T11:09:15+0000" };

test("ห้องที่ Facebook สร้างจากคอมเมนต์ และเพจยังไม่ตอบ = คอมเมนต์", () => {
  assert.equal(isCommentOnlyThread([notice(), comment]), true);
  assert.equal(isCommentOnlyThread([notice("th"), comment]), true);
});

test("แอดมินตอบแล้ว = แชทจริง", () => {
  assert.equal(isCommentOnlyThread([notice(), comment, { w: "p", t: "สวัสดีครับ", at: "2026-12-15T11:20:00+0000" }]), false);
});

test("ลูกค้าทักเองทีหลัง = แชทจริง", () => {
  assert.equal(isCommentOnlyThread([notice(), comment, { w: "u", t: "สนใจครับ", at: "2026-12-16T08:00:00+0000" }]), false);
});

test("ข้อความเพจตอบคอมเมนต์ (private reply) หรือลูกค้าส่งลิงก์คอมเมนต์เอง ไม่นับเป็นประกาศ", () => {
  assert.equal(isCommentOnlyThread([{ w: "p", t: "คุณกำลังตอบกลับความคิดเห็น(https://facebook.com/reel/1?comment_id=9)" }, comment]), false);
  assert.equal(isCommentNotice("ดูอันนี้ https://facebook.com/reel/1?comment_id=9"), false);
  assert.equal(isCommentOnlyThread([comment]), false);
  assert.equal(isCommentOnlyThread([]), false);
});
