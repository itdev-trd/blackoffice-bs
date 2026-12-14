"use client";

// แผ่นเลื่อนจากด้านล่าง (bottom sheet) สำหรับมือถือ — ข้อมูลลูกค้า / เช็คไอดีเทรด ในห้องแชท
// กดพื้นหลัง · ปุ่ม X · Esc = ปิด · ลากแถบจับด้านบนลงเพื่อปิดก็ได้
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

export default function MobileSheet({ title, onClose, children }) {
  const sheetRef = useRef(null);
  const drag = useRef(null);
  const [dy, setDy] = useState(0);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onDown = (e) => { drag.current = { y: e.clientY }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ไม่รองรับ */ } };
  const onMove = (e) => { if (drag.current) setDy(Math.max(0, e.clientY - drag.current.y)); };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    if (dy > 110) onClose?.();
    setDy(0);
  };

  return (
    <div className="m-sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <section
        ref={sheetRef}
        className={`m-sheet ${dy ? "is-dragging" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={dy ? { transform: `translateY(${dy}px)` } : undefined}
      >
        <div className="m-sheet-grab" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <span className="m-sheet-grabber" />
          <div className="m-sheet-head">
            <h2>{title}</h2>
            <button type="button" className="m-sheet-close" aria-label="ปิด" onPointerDown={(e) => e.stopPropagation()} onClick={onClose}><X size={20} /></button>
          </div>
        </div>
        {children}
      </section>
    </div>
  );
}
