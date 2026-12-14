"use client";

// แถวรายชื่อแชทที่ปัดซ้ายได้บนจอสัมผัส (รีโนเวทมือถือ 14 ธ.ค. 69)
// ปัดซ้าย → เผยปุ่มลัดด้านขวา (เช่น อ่านแล้ว · สนใจมาก) · ปัดกลับ/แตะแถว = ปิด
// เมาส์ไม่ทำอะไร (จอคอมใช้แผงขวาอยู่แล้ว) · เปิดได้ทีละแถว
// touch-action: pan-y → เลื่อนลิสต์ขึ้นลงยังลื่นเหมือนเดิม เบราว์เซอร์ส่งเฉพาะการลากแนวนอนมาให้
import { useEffect, useRef, useState } from "react";

const OPEN_EVENT = "swiperow:open";
const ACTION_W = 78;

export default function SwipeRow({ id, actions = [], children }) {
  const width = ACTION_W * actions.length;
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef(null);       // { startX, startY, base, decided, horizontal }
  const moved = useRef(false);

  useEffect(() => {
    const onOpen = (e) => { if (e.detail !== id) setX(0); };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, [id]);

  if (!actions.length) return children;

  function onPointerDown(e) {
    if (e.pointerType !== "touch") return;
    drag.current = { startX: e.clientX, startY: e.clientY, base: x, decided: false, horizontal: false };
    moved.current = false;
  }
  function onPointerMove(e) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.decided) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      d.decided = true;
      d.horizontal = Math.abs(dx) > Math.abs(dy) * 1.2;
      if (d.horizontal) { setDragging(true); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ไม่รองรับ */ } }
    }
    if (!d.horizontal) return;
    moved.current = true;
    const next = Math.min(0, Math.max(-width - 24, d.base + dx));
    setX(next);
  }
  function onPointerEnd() {
    const d = drag.current;
    drag.current = null;
    if (!d?.horizontal) return;
    setDragging(false);
    setX((cur) => {
      const open = cur < -width * 0.4;
      if (open) window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: id }));
      return open ? -width : 0;
    });
  }
  // แตะแถวที่เปิดค้างอยู่ = ปิด (ไม่เปิดห้องแชท) · หลังลากเสร็จก็ไม่นับเป็นการแตะ
  function onClickCapture(e) {
    if (moved.current || x !== 0) {
      e.preventDefault();
      e.stopPropagation();
      moved.current = false;
      if (x !== 0) setX(0);
    }
  }

  return (
    <div className="swipe-row">
      <div className="swipe-row-actions" style={{ width }} aria-hidden={x === 0}>
        {actions.map((a) => (
          <button
            key={a.key}
            type="button"
            tabIndex={x === 0 ? -1 : 0}
            className={`swipe-row-action ${a.className || ""}`}
            onClick={() => { setX(0); a.onClick?.(); }}
          >
            <span aria-hidden className="swipe-row-icon">{a.icon}</span>
            <span>{a.label}</span>
          </button>
        ))}
      </div>
      <div
        className={`swipe-row-content ${dragging ? "is-dragging" : ""}`}
        style={{ transform: x ? `translate3d(${x}px,0,0)` : undefined }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClickCapture={onClickCapture}
      >
        {children}
      </div>
    </div>
  );
}
