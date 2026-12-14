// อัปโหลดไฟล์ขึ้น Meta เองก่อนส่ง (ได้ attachment_id) แทนการส่ง URL ให้ Meta มาดึงเอง
//
// เดิมส่ง { payload: { url } } แล้ว Meta ไปดาวน์โหลดจาก storage ของเราเอง ถ้ารอบนั้นโหลดไม่ครบ
// Meta จะเก็บรูปครึ่งเดียว (ส่วนที่ขาดกลายเป็นสีเทา) แล้วส่งให้ลูกค้าแบบนั้นโดยไม่แจ้ง error
// (เจอจริง 3 ธ.ค. 69: รูปคลังคำตอบ "Verify" 398 KB ไปถึงลูกค้าเหลือ 40 KB ที่เป็นสีเทาเกือบทั้งภาพ)
// ตอนนี้เราโหลดเองจนครบ ตรวจว่าไม่ขาด แล้วค่อยอัปโหลดขึ้น Meta — ไฟล์ไม่ครบจะไม่ถูกส่งออกไปเลย

const MAX_BYTES = 25 * 1024 * 1024;   // เพดานไฟล์แนบของ Messenger

// attachment_id ใช้ซ้ำได้ (is_reusable) ต่อเพจ — รูปคลังคำตอบที่ส่งบ่อยไม่ต้องอัปซ้ำทุกครั้ง
// ชั้นแรก: หน่วยความจำของ isolate (เร็วสุด แต่หายเมื่อ function เย็น)
// ชั้นสอง: ตาราง meta_attachment_cache (ข้ามรอบได้) — ผู้เรียกส่ง store เข้ามา เก็บเฉพาะรูปคลังคำตอบ
const cache = new Map<string, string>();
export const attachmentCacheKey = (pageId: string, url: string) => `${pageId}|${url}`;

// ที่เก็บถาวร — แยกเป็น interface เพื่อให้เทสต์ได้โดยไม่ต้องมีฐานข้อมูล · พังก็แค่อัปใหม่ ห้ามทำให้การส่งล้ม
export type AttachmentStore = {
  get(pageId: string, url: string): Promise<string | null>;
  set(pageId: string, url: string, attachmentId: string): Promise<void>;
  forget(pageId: string, url: string): Promise<void>;
};
// รูปคลังคำตอบ (อัปไว้ที่ chat-media/saved/) ถูกส่งซ้ำบ่อย · ไฟล์ที่แนบครั้งเดียวไม่ต้องเก็บถาวร
export const isReusableUrl = (url: string) => url.includes("/chat-media/saved/");

export async function forgetAttachment(pageId: string, url: string, store?: AttachmentStore) {
  cache.delete(attachmentCacheKey(pageId, url));
  if (store && isReusableUrl(url)) await store.forget(pageId, url).catch(() => {});
}

// store จากตาราง meta_attachment_cache (admin = Supabase client ของ service role)
// deno-lint-ignore no-explicit-any
export function dbAttachmentStore(admin: any): AttachmentStore {
  const T = "meta_attachment_cache";
  return {
    async get(pageId, url) {
      const { data, error } = await admin.from(T).select("attachment_id").eq("page_id", pageId).eq("url", url).maybeSingle();
      if (error) throw error;
      return data?.attachment_id ? String(data.attachment_id) : null;
    },
    async set(pageId, url, attachmentId) {
      const { error } = await admin.from(T).upsert({ page_id: pageId, url, attachment_id: attachmentId, created_at: new Date().toISOString() });
      if (error) throw error;
    },
    async forget(pageId, url) {
      const { error } = await admin.from(T).delete().eq("page_id", pageId).eq("url", url);
      if (error) throw error;
    },
  };
}

// ไฟล์ขาดท้ายหรือไม่ — JPEG ต้องจบด้วย FFD9 · PNG ต้องมี IEND ท้ายไฟล์ · ชนิดอื่นเช็คแค่ขนาด
export function looksTruncated(bytes: Uint8Array, contentType: string): boolean {
  const n = bytes.length;
  if (!n) return true;
  const ct = contentType.toLowerCase();
  const isJpeg = ct.includes("jpeg") || ct.includes("jpg") || (bytes[0] === 0xff && bytes[1] === 0xd8);
  if (isJpeg) {
    // บางไฟล์มีไบต์ศูนย์ต่อท้าย EOI — ข้ามท้ายที่เป็น 0 ก่อนเช็ค
    let end = n;
    while (end > 2 && bytes[end - 1] === 0x00) end--;
    return !(bytes[end - 2] === 0xff && bytes[end - 1] === 0xd9);
  }
  const isPng = ct.includes("png") || (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47);
  if (isPng) {
    // ...IEND + CRC 4 ไบต์ = "IEND" อยู่ที่ตำแหน่ง n-8 ถึง n-5
    return !(n >= 12 && bytes[n - 8] === 0x49 && bytes[n - 7] === 0x45 && bytes[n - 6] === 0x4e && bytes[n - 5] === 0x44);
  }
  return false;
}

type UploadOpts = { pageId: string; pageTok: string; url: string; type: string; filename?: string; graphBase: string; fetchFn?: typeof fetch; store?: AttachmentStore };

// คืน attachment_id · โยน error เมื่อโหลดไม่ครบ/อัปไม่ได้ (ผู้เรียกตัดสินใจเองว่าจะ fallback ไหม)
export async function uploadMetaAttachment(o: UploadOpts): Promise<{ attachment_id: string; cached: boolean; bytes: number }> {
  const f = o.fetchFn || fetch;
  const key = attachmentCacheKey(o.pageId, o.url);
  const hit = cache.get(key);
  if (hit) return { attachment_id: hit, cached: true, bytes: 0 };
  const persist = !!o.store && isReusableUrl(o.url);
  if (persist) {
    const saved = await o.store!.get(o.pageId, o.url).catch((e) => { console.warn("[attachment store get]", String(e?.message || e)); return null; });
    if (saved) { cache.set(key, saved); return { attachment_id: saved, cached: true, bytes: 0 }; }
  }

  // เพดานเวลารวมต้องเหลือพอให้ส่งข้อความต่อได้ (ส่ง 30 วิ) — รวมแล้วไม่เกิน ~75 วิ
  const r = await f(o.url, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`โหลดไฟล์ต้นทางไม่ได้ (${r.status})`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  const declared = Number(r.headers.get("content-length") || 0);
  if (declared && declared !== bytes.length) throw new Error(`โหลดไฟล์ไม่ครบ (${bytes.length}/${declared} ไบต์)`);
  if (bytes.length > MAX_BYTES) throw new Error(`ไฟล์ใหญ่เกิน 25 MB (${Math.round(bytes.length / 1048576)} MB)`);
  const contentType = r.headers.get("content-type") || "application/octet-stream";
  if (o.type === "image" && looksTruncated(bytes, contentType)) throw new Error("ไฟล์รูปไม่สมบูรณ์ (ท้ายไฟล์ขาด)");

  const form = new FormData();
  form.append("message", JSON.stringify({ attachment: { type: o.type, payload: { is_reusable: true } } }));
  const name = o.filename || String(o.url.split("?")[0].split("/").pop() || "file");
  form.append("filedata", new Blob([bytes], { type: contentType }), name);
  const up = await f(`${o.graphBase}/${o.pageId}/message_attachments?access_token=${encodeURIComponent(o.pageTok)}`, {
    method: "POST", body: form, signal: AbortSignal.timeout(30_000),
  });
  const j = await up.json().catch(() => ({}));
  if (!up.ok || !j?.attachment_id) throw new Error(`อัปโหลดขึ้น Meta ไม่สำเร็จ: ${j?.error?.message || up.status}`);
  cache.set(key, String(j.attachment_id));
  if (persist) await o.store!.set(o.pageId, o.url, String(j.attachment_id)).catch((e) => console.warn("[attachment store set]", String(e?.message || e)));
  return { attachment_id: String(j.attachment_id), cached: false, bytes: bytes.length };
}
