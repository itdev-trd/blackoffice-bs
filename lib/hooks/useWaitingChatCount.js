"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { chatPageIds, isReadOnlyChatPage, loadChatPageAccess } from "@/lib/constants/chat-pages";

// จำนวนแชทที่ลูกค้ารอตอบ — โชว์บนปุ่ม "แชท" ของแถบล่างมือถือ
// ฐานข้อมูล micro: นับแบบ head (ไม่ดึงแถว) · เฉพาะจอมือถือ · ทุก 2 นาทีและตอนกลับมาที่แอป · หยุดตอนแอปอยู่เบื้องหลัง
const EVERY_MS = 120_000;

export function useWaitingChatCount(enabled) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    const mobile = window.matchMedia("(max-width: 1023px)");
    let dead = false;
    let timer = null;

    async function load() {
      if (!mobile.matches || document.visibilityState !== "visible") return;
      await loadChatPageAccess();
      const { count: n, error } = await supabase.from("chat_customers")
        .select("id", { count: "exact", head: true })
        .eq("awaiting_reply", true)
        .is("blocked_at", null)
        .is("not_interested_at", null)
        // เพจดูอย่างเดียว (Jr 1Shot) ตอบจากแอปไม่ได้ — ไม่นับเป็นงานค้าง
        .in("page_id", chatPageIds().filter((id) => !isReadOnlyChatPage(id)));
      if (!dead && !error) setCount(n || 0);
    }

    load();
    timer = setInterval(load, EVERY_MS);
    const onVis = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { dead = true; clearInterval(timer); document.removeEventListener("visibilitychange", onVis); };
  }, [enabled]);

  return enabled ? count : 0;
}
