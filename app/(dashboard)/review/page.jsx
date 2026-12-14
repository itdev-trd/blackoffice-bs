import { redirect } from "next/navigation";

// หน้านี้เอาออกจากเว็บแล้ว (14 ธ.ค. 69) — ลิงก์เก่า/บุ๊กมาร์กเด้งไปหน้าภาพรวม
export default function RemovedPage() {
  redirect("/overview");
}
