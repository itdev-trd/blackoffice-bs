// Same X-Line-Retry-Key on every attempt — LINE dedupes, so a retry never sends twice.
//
// 20 ธ.ค. 69: ส่ง LINE ค้างหมุน ~30 วิ แล้วขึ้นว่าไม่ได้รับการยืนยัน ต้องกดส่งซ้ำหลายรอบ (Messenger ช่วงเดียวกันปกติ)
// อาการแบบนี้มักเป็น connection ที่ค้าง — รอทีละนานไม่ช่วย จึงแบ่งเป็นรอบสั้นหลายรอบ (8 วิ × 3) ในเวลารวมเท่าเดิม
// และคืนสถิติ (เวลา/จำนวนรอบ/สถานะ) ให้ผู้เรียกจดไว้ตรวจย้อนหลังได้

export type LinePushStats = { ms: number; attempts: number; statuses: (number | string)[]; ok: boolean; error?: string };

const ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 8_000;

export async function linePush(
  token: string,
  to: string,
  messages: unknown[],
  suppliedKey?: string,
  onStats?: (stats: LinePushStats) => void,
) {
  const key = suppliedKey ?? crypto.randomUUID();
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(key)) throw new Error("รหัสการส่ง LINE ไม่ถูกต้อง");
  const body = JSON.stringify({ to, messages });
  const startedAt = Date.now();
  const statuses: (number | string)[] = [];
  const report = (ok: boolean, error?: string) => {
    try { onStats?.({ ms: Date.now() - startedAt, attempts: statuses.length, statuses, ok, ...(error ? { error } : {}) }); } catch { /* สถิติพังห้ามกระทบการส่ง */ }
  };
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    let response: Response | undefined;
    try {
      response = await fetch("https://api.line.me/v2/bot/message/push", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Line-Retry-Key": key },
        body, signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });
      statuses.push(response.status);
      if (response.ok || (response.status === 409 && response.headers.has("x-line-accepted-request-id"))) {
        const out = await response.json();
        report(true);
        return out;
      }
      if (response.status < 500) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(`LINE API ${response.status}: ${detail.message || response.statusText}`);
      }
    } catch (error) {
      if (response && !response.ok && response.status < 500) {
        report(false, String((error as Error)?.message || error));
        throw error;
      }
      if (!response) statuses.push(String((error as Error)?.name || "network"));   // TimeoutError = รอเกิน 8 วิ
    }
    if (attempt < ATTEMPTS - 1) await new Promise(resolve => setTimeout(resolve, 500));
  }
  report(false, "no_confirmation");
  throw new Error(suppliedKey
    ? "ยังไม่ได้รับการยืนยันจาก LINE กดส่งรายการเดิมอีกครั้งได้ ระบบจะใช้รหัสเดิมเพื่อป้องกันข้อความซ้ำ"
    : "ยังไม่ได้รับการยืนยันจาก LINE กรุณาตรวจห้องแชตก่อนส่งซ้ำ");
}
