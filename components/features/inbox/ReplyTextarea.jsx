"use client";

import React, { forwardRef, memo, useLayoutEffect, useState } from "react";

// ช่องพิมพ์คำตอบที่เก็บข้อความเอง (15 ธ.ค. 69 — แอดมินบ่นพิมพ์แล้วตัวอักษรขึ้นช้ามาก)
// เดิมทุกตัวอักษรไป setReply ของ ChatInboxTab (4,000+ บรรทัด) → วาดรายการแชท + ข้อความทั้งห้องใหม่ทุกครั้งที่กดแป้น
// ตอนนี้ตัวอักษรขึ้นในช่องนี้ทันที ส่วนหน้าจอใหญ่ตามทีหลังผ่าน onType (ฝั่งแม่ใช้ startTransition)
// ข้อความที่โค้ดใส่ให้ (AI ร่าง / แพตเทิร์น / ล้างหลังส่ง) ส่งมาทาง value + nonce — nonce เปลี่ยน = ช่องนี้ต้องตาม value
function ReplyTextarea({ value, nonce, onType, readOnly, ...rest }, ref) {
  const [text, setText] = useState(value);
  // ตามข้อความที่โค้ดใส่ให้เท่านั้น — ไม่ตาม value ทุกครั้ง เพราะ value ฝั่งแม่ตามหลังการพิมพ์อยู่หน่อย
  // ถ้าตามทุกครั้ง ตัวอักษรที่เพิ่งพิมพ์จะโดนทับด้วยค่าเก่า
  useLayoutEffect(() => { setText(value); }, [nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea
      ref={ref}
      readOnly={readOnly}
      value={text}
      onChange={(e) => {
        if (readOnly) return;
        const v = e.target.value;
        setText(v);
        onType(v);
      }}
      {...rest}
    />
  );
}

export default memo(forwardRef(ReplyTextarea));
