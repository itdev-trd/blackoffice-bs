// LINE retains an accepted retry key for 24 hours. Reuse it even if reading
// the response body fails after the server has accepted the request.
export async function linePush(token: string, to: string, messages: unknown[], suppliedKey?: string) {
  const key = suppliedKey ?? crypto.randomUUID();
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(key)) throw new Error("รหัสการส่ง LINE ไม่ถูกต้อง");
  const body = JSON.stringify({ to, messages });
  for (let attempt = 0; attempt < 2; attempt++) {
    let response: Response | undefined;
    try {
      response = await fetch("https://api.line.me/v2/bot/message/push", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Line-Retry-Key": key },
        body, signal: AbortSignal.timeout(12_000),
      });
      if (response.ok || (response.status === 409 && response.headers.has("x-line-accepted-request-id"))) {
        return await response.json();
      }
      if (response.status < 500) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(`LINE API ${response.status}: ${detail.message || response.statusText}`);
      }
    } catch (error) {
      if (response && !response.ok && response.status < 500) throw error;
    }
    if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 750));
  }
  throw new Error(suppliedKey
    ? "ยังไม่ได้รับการยืนยันจาก LINE กดส่งรายการเดิมอีกครั้งได้ ระบบจะใช้รหัสเดิมเพื่อป้องกันข้อความซ้ำ"
    : "ยังไม่ได้รับการยืนยันจาก LINE กรุณาตรวจห้องแชตก่อนส่งซ้ำ");
}
