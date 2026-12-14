// สีพาสเทลของวงกลมตัวอักษรย่อ (ภาษาดีไซน์ 14 ธ.ค. 69) — คนเดิมได้สีเดิมเสมอ (แฮชจากไอดี/ชื่อ)
// แต่ละคู่ = [พื้น, ตัวอักษร] · ธีมมืดใช้ตัวแปร CSS แยก (ดู .tone-* ใน design.css)
export const AVATAR_TONES = 6;

export function avatarTone(key) {
  const s = String(key || "");
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `tone-${h % AVATAR_TONES}`;
}
