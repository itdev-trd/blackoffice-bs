"use client";

import { useEffect, useState } from "react";
import { lsGet, lsSet } from "@/lib/utils/storage";

// รีโหลดแบบ "สะอาดจริง" สำหรับ PWA — ล้าง cache ของ service worker + สั่ง SW ตัวใหม่ทำงานก่อน
// ไม่งั้น location.reload() เฉยๆ จะดึง JS/CSS ตัวเก่าจาก cache กลับมา (เหตุที่ต้องลบแอปเพิ่มใหม่)
async function hardReload() {
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
        if (reg.waiting) reg.waiting.postMessage("skipWaiting");
      }
    }
    if (window.caches) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    /* ล้างไม่ได้ก็รีโหลดตรงๆ */
  }
  window.location.reload();
}

// ---------------------------------------------------------------
// อัปเดตอัตโนมัติหลัง deploy: poll version.json เทียบกับ build id ที่ฝังมา
// เจอเวอร์ชันใหม่ → แท็บที่ไม่ได้เปิดดูอยู่รีโหลดเอง / แท็บที่เปิดอยู่โชว์แถบกดอัปเดต
// ---------------------------------------------------------------
const APP_BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID || "dev";

export default function UpdateBanner() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // เวอร์ชันบน localhost เปลี่ยนด้วย HMR อยู่แล้ว และแบนเนอร์นี้เคยบัง command bar
    // ของ workspace จึงให้ทำงานเฉพาะ deployment จริงเท่านั้น
    if (APP_BUILD_ID === "dev" || ["localhost", "127.0.0.1"].includes(window.location.hostname)) {
      setReady(false);
      return;
    }
    let stop = false;
    async function check() {
      try {
        const r = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
        if (!r.ok) return;
        const j = await r.json();
        if (stop || !j?.id) return;
        const target = String(j.id);
        if (target === APP_BUILD_ID) {
          // ตรงกันแล้ว = อัปเดตสำเร็จ ล้าง marker กันลูปทิ้ง เพื่อให้ deploy รอบหน้าเด้งได้ปกติ
          if (lsGet("ui.reloaded_for", null)) lsSet("ui.reloaded_for", null);
          return;
        }

        // กันลูปรีโหลด: ถ้าเคยรีโหลดเพื่อ id นี้ไปแล้วแต่ build ที่โหลดมายัง "ไม่ขยับ"
        // (host/CDN/service worker ยังเสิร์ฟไฟล์เก่า) → อย่ารีโหลดซ้ำอีก มันจะวนไม่จบ
        // แสดงแถบให้กดเองแทน (กดแล้วยังไม่หายค่อยเป็นเรื่อง hosting ไม่ใช่เด้งเองรัวๆ)
        const already = lsGet("ui.reloaded_for", null);
        if (already === target) {
          setReady(true);
          return;
        }

        // เจอเวอร์ชันใหม่จริงครั้งแรก → จำ id ที่กำลังจะรีโหลดไป กันวนรอบถัดไป
        lsSet("ui.reloaded_for", target);
        if (document.visibilityState === "hidden") hardReload(); // ไม่ได้ดูอยู่ = รีโหลดเงียบๆ (ล้าง cache PWA ด้วย)
        else setReady(true); // กำลังใช้งาน = แจ้งให้กดเอง (กันพิมพ์ค้างแล้วหาย)
      } catch {
        /* เน็ตสะดุดก็ข้ามรอบนี้ */
      }
    }
    const iv = setInterval(check, 3 * 60 * 1000); // ทุก 3 นาที
    const onVis = () => {
      if (document.visibilityState === "visible") check();
    }; // กลับมาโฟกัส = เช็คทันที
    document.addEventListener("visibilitychange", onVis);
    check();
    return () => {
      stop = true;
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  // ลอยเป็นแคปซูลกลางจอด้านล่าง (เหนือแถบเมนูล่างบนมือถือ) — ไม่ดันหน้าจอลงแล้ว --update-banner-h จึงเป็น 0 ตลอด
  //   (เดิมเป็นแถบบนสุดเต็มความกว้าง ซ้อนกับแถบสถานะ/รอยบากของมือถือ อ่านยาก)
  //   กด ✕ = ซ่อนไว้ก่อนจนกว่าจะเปิดแอปใหม่ (ยังรีโหลดเองตอนสลับออกจากแท็บเหมือนเดิม)
  const [hidden, setHidden] = useState(false);
  if (!ready || hidden) return null;
  return (
    <div role="status" className="update-toast">
      <span className="update-toast-dot" aria-hidden="true" />
      <span className="update-toast-text">มีเวอร์ชันใหม่ของแอป</span>
      <button type="button" onClick={hardReload} className="update-toast-go">อัปเดตเลย</button>
      <button type="button" onClick={() => setHidden(true)} className="update-toast-x" aria-label="ไว้ทีหลัง" title="ไว้ทีหลัง">✕</button>
    </div>
  );
}
