"use client";

// ขนาดตัวอักษรหน้าแชท — แต่ละคนเลือกเองบนเครื่องตัวเอง (owner 15 ธ.ค. 69)
// "ปกติ" = เท่าแอป LINE · สคริปต์ใน layout ทา html[data-font] ให้ก่อนหน้าจอวาด กันตัวอักษรกระตุก
// CSS อยู่ท้าย app/design.css (--cfs)

import { useEffect, useState } from "react";

export const FONT_KEY = "ui.fontSize.v1";
const OPTIONS = [
  ["s", "เล็ก", 13],
  ["m", "ปกติ", 15],
  ["l", "ใหญ่", 17],
  ["xl", "ใหญ่สุด", 19],
];

function apply(v) {
  const root = document.documentElement;
  if (v === "m") delete root.dataset.font;
  else root.dataset.font = v;
}

export default function FontSizeControl() {
  const [size, setSize] = useState(null);   // null = ยังไม่รู้ (กัน hydration ไม่ตรง)
  useEffect(() => {
    let saved = null;
    try { saved = localStorage.getItem(FONT_KEY); } catch { /* โหมดส่วนตัวอ่านไม่ได้ */ }
    setSize(OPTIONS.some(([v]) => v === saved) ? saved : "m");
  }, []);
  const pick = (v) => {
    setSize(v);
    apply(v);
    try { localStorage.setItem(FONT_KEY, v); } catch { /* จำไม่ได้ก็ไม่เป็นไร */ }
  };
  const cur = OPTIONS.find(([v]) => v === size);
  return (
    <div className="nova-font-row">
      <div className="nova-font-head">
        <span>ขนาดตัวอักษรแชท</span>
        <b>{cur ? (cur[0] === "m" ? "ปกติ · เท่า LINE" : cur[1]) : ""}</b>
      </div>
      <div className="nova-font-seg" role="radiogroup" aria-label="ขนาดตัวอักษรแชท">
        {OPTIONS.map(([v, label, px]) => (
          <button key={v} type="button" role="radio" aria-checked={size === v} aria-label={label}
            className={size === v ? "is-on" : ""} title={label} onClick={() => pick(v)}>
            <span style={{ fontSize: px }}>ก</span>
          </button>
        ))}
      </div>
    </div>
  );
}
