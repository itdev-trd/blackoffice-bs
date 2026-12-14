"use client";

import { useEffect, useState } from "react";

// จอมือถือ/แท็บเล็ตแนวตั้ง = เล็กกว่า 1024px (ตรงกับ breakpoint lg ของ Tailwind และ nova.css)
// คืน null ก่อน mount (ฝั่ง server ไม่รู้ขนาดจอ) — ผู้เรียกควรรอค่าจริงก่อนเลือกโหลดข้อมูล
export function useIsMobile(query = "(max-width: 1023px)") {
  const [mobile, setMobile] = useState(null);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [query]);
  return mobile;
}
