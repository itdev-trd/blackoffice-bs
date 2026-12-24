"use client";

// ช่องเลือกประเทศแบบค้นหาได้ (ครบทั่วโลก) — พิมพ์ไทย อังกฤษ หรือรหัส 2 ตัวก็เจอ
// ใช้ <dialog> ของเบราว์เซอร์: ลอยเหนือแผ่น "เพิ่มสิทธิ์" บนมือถือและแผงขวาบนคอมได้เอง ไม่โดนขอบแผงตัด
import { useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { COMMON_COUNTRY_COUNT, searchCountries } from "@/lib/constants/countries";

export default function CountryPicker({ value, onChange, label = "ประเทศของลูกค้า", large = false }) {
  const dialogRef = useRef(null);
  const searchRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const found = useMemo(() => (open ? searchCountries(q) : []), [open, q]);

  const show = () => { setQ(""); setOpen(true); dialogRef.current?.showModal(); searchRef.current?.focus(); };
  const close = () => dialogRef.current?.close();
  const pick = (v) => { onChange(v); close(); };
  const row = (key, main, sub, v) => (
    <button key={key} type="button" role="option" aria-selected={value === v} onClick={() => pick(v)} className={`country-row ${value === v ? "is-on" : ""}`}>
      <span className="min-w-0 truncate">{main}{sub && <small>{sub}</small>}</span>
      {value === v && <Check size={16} className="shrink-0" />}
    </button>
  );

  return (
    <>
      <button type="button" onClick={show} aria-label={`${label}: ${value || "ยังไม่ระบุ"}`} aria-haspopup="dialog" className={`country-trigger ${large ? "is-large ui-field" : ""}`}>
        <span className={`truncate ${value ? "" : "is-empty"}`}>{value || "— ยังไม่ระบุ —"}</span>
        <ChevronDown size={15} className="shrink-0" />
      </button>
      {/* Escape ปิดแค่กล่องนี้ ไม่ปิดแผ่นเพิ่มสิทธิ์ที่อยู่ข้างหลัง */}
      <dialog ref={dialogRef} className="country-dialog" aria-label={`เลือก${label}`} onClose={() => setOpen(false)}
        onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
        <div className="country-search">
          <Search size={16} className="shrink-0" />
          <input ref={searchRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหา เช่น ไนจีเรีย หรือ Nigeria" aria-label="ค้นหาประเทศ" autoComplete="off" enterKeyHint="done"
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (q.trim() && found[0]) pick(found[0][1]); } }} />
          <button type="button" onClick={close} aria-label="ปิด"><X size={18} /></button>
        </div>
        <div className="country-list" role="listbox" aria-label={label}>
          {open && !q.trim() && row("none", "— ยังไม่ระบุ —", "", "")}
          {/* ค่าเก่าที่ไม่ตรงกับรายการ ต้องยังเห็นและเลือกอยู่ได้ */}
          {open && !q.trim() && value && !found.some((c) => c[1] === value) && row("old", value, "ค่าเดิม", value)}
          {found.map(([code, th, en], i) => [
            !q.trim() && i === COMMON_COUNTRY_COUNT && <div key="all" className="country-head">ประเทศอื่นทั้งหมด</div>,
            row(code, th, en, th),
          ])}
          {open && !found.length && <p className="country-none">ไม่พบ “{q}” — ลองพิมพ์ชื่อภาษาอังกฤษ</p>}
        </div>
      </dialog>
    </>
  );
}
