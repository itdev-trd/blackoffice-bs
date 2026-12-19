// Keep only an opaque fingerprint, UUID and timestamp in the browser. A new
// intentional send after acknowledgement gets a fresh UUID, even for identical text.
export async function lineAttempt(identity) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(identity)));
  const slot = "line-outgoing:" + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
  const saved = sessionStorage.getItem(slot);
  const attempt = saved ? JSON.parse(saved) : { key: crypto.randomUUID(), at: Date.now() };
  if (Date.now() - attempt.at >= 23 * 60 * 60 * 1000) throw new Error("รายการนี้เก่าเกินช่วงส่งซ้ำอย่างปลอดภัย กรุณาตรวจสอบและตอบผ่าน LINE OA Manager");
  sessionStorage.setItem(slot, JSON.stringify(attempt));
  return { key: attempt.key, finish: () => sessionStorage.removeItem(slot) };
}
