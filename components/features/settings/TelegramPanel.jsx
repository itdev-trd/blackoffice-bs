"use client";

// เชื่อม Telegram เข้ากล่องแชท (owner เท่านั้น) — ผ่าน edge function set-telegram-config
//   ทางหลัก: ลูกค้าทักบอทของร้านโดยตรง เหมือน LINE OA
//   ทางเสริม: ลูกค้าทักบัญชี Telegram ส่วนตัวที่เชื่อมบอทไว้ (ตอบผ่านเว็บได้เฉพาะคนที่ทักมาใน 24 ชม.)
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { readFunctionErrorMessage } from "@/lib/utils/errors";
import PasswordInput from "@/components/shared/PasswordInput";

const CARD = "bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3";
const SMALL_BTN = "rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";

export default function TelegramPanel() {
  const [status, setStatus] = useState(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function run(action, extra = {}, done = "") {
    setBusy(action + (extra.owner_id || "")); setErr(""); setMsg("");
    const { data, error } = await supabase.functions.invoke("set-telegram-config", { body: { action, ...extra } });
    setBusy("");
    if (error || !data?.ok) { setErr(data?.error || (await readFunctionErrorMessage(error)) || "ทำรายการไม่สำเร็จ"); return false; }
    setStatus(data); setMsg(done);
    return true;
  }
  useEffect(() => { run("status"); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    if (await run("save", { bot_token: token }, "เชื่อมบอทแล้ว — รีเฟรชหน้าเว็บหนึ่งครั้ง แท็บ Telegram จะขึ้นในหน้าตอบแชท")) setToken("");
  }

  const bot = status?.bot;
  const link = bot ? `https://t.me/${bot.username}` : "";
  const [tone, text] = !status ? ["text-slate-500", "กำลังตรวจสอบ…"]
    : !status.configured ? ["text-amber-600", "● ยังไม่ได้เชื่อมต่อ"]
    : !status.valid ? ["text-rose-600", `● ${status.error}`]
    : !status.receiving ? ["text-rose-600", "● บอทไม่ได้ส่งข้อความเข้าเว็บ — ใส่โทเค็นแล้วบันทึกอีกครั้ง"]
    : ["text-emerald-700", `● รับแชทอยู่ · ${bot.name} (@${bot.username})`];

  return <div className="space-y-4">
    <div className={CARD}>
      <div>
        <h3 className="font-semibold text-slate-800">บอท Telegram ของร้าน</h3>
        <p className="text-xs text-slate-500 mt-1">ลูกค้าทักบอท แล้วทีมพิมพ์ตอบเองจากหน้าตอบแชท เหมือน LINE OA</p>
      </div>
      {(status || !err) && <div className={`text-xs ${tone}`}>{text}</div>}
      {status?.webhook_error && <div className="text-xs text-rose-600">ส่งข้อความเข้าเว็บไม่สำเร็จล่าสุด: {status.webhook_error}{status.pending ? ` · ค้างอยู่ ${status.pending} รายการ` : ""}</div>}
      {bot && status.receiving && <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs space-y-1">
        <div className="font-medium text-slate-700">ลิงก์สำหรับให้ลูกค้าทัก</div>
        <code className="block break-all text-slate-600 select-all">{link}</code>
        <p className="text-slate-500">{status.team_sees ? "แอดมินทุกคนเห็นแชทจากบอทนี้ (คนที่จำกัดสิทธิ์รายเพจ ต้องติ๊กเพจนี้ให้ก่อน)" : "เห็นเฉพาะคนที่เลือกไว้"} · เปลี่ยนได้ที่ ตั้งค่า › สิทธิ์ผู้ใช้</p>
      </div>}
      <ol className="list-decimal pl-5 text-xs text-slate-600 space-y-1">
        <li>เปิดแอป Telegram ค้นหา <b>@BotFather</b> (มีเครื่องหมายถูกสีฟ้า) แล้วส่ง <code>/newbot</code></li>
        <li>ตั้งชื่อร้าน และตั้งชื่อผู้ใช้ที่ลงท้ายด้วย <code>bot</code></li>
        <li>คัดลอกโทเค็นที่ได้มาวางในช่องด้านล่าง ห้ามส่งโทเค็นให้คนอื่น</li>
      </ol>
      <PasswordInput value={token} onChange={(e) => setToken(e.target.value)} placeholder="โทเค็นบอทจาก @BotFather" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" autoComplete="off" />
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={save} disabled={!!busy || !token.trim()} className="rounded-lg bg-brand-600 text-white px-4 py-2 text-sm font-medium hover:bg-brand-700 disabled:opacity-50 flex items-center gap-2">{busy === "save" && <Loader2 size={15} className="animate-spin" />}บันทึกและเชื่อมต่อ</button>
        {status?.configured && <button disabled={!!busy} className={SMALL_BTN} onClick={() => confirm("เลิกเชื่อมบอท? แชทใหม่จะไม่เข้าเว็บ แชทเก่ายังอยู่") && run("disconnect", {}, "เลิกเชื่อมบอทแล้ว")}>เลิกเชื่อมบอท</button>}
      </div>
      {msg && <div className="text-sm text-emerald-700">{msg}</div>}
      {err && <div className="text-sm text-rose-600 bg-rose-50 rounded-lg px-3 py-2">{err}</div>}
    </div>

    {bot && <div className={CARD}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-800">บัญชี Telegram ส่วนตัว (ไม่บังคับ)</h3>
          <p className="text-xs text-slate-500 mt-1">ใช้เมื่อมีลูกค้าทักบัญชีของคุณอยู่แล้ว ตอบผ่านเว็บได้เฉพาะคนที่ทักมาใน 24 ชั่วโมง</p>
        </div>
        <button disabled={!!busy} className={SMALL_BTN} onClick={() => run("status")}>รีเฟรช</button>
      </div>
      {!bot.can_connect && <div className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">บอทนี้ยังเชื่อมกับบัญชีส่วนตัวไม่ได้ — ที่ @BotFather เปิด Secretary Mode ในตั้งค่าของบอทก่อน</div>}
      <ol className="list-decimal pl-5 text-xs text-slate-600 space-y-1">
        <li>ในแอป Telegram ไปที่ <b>Settings › Chat Automation</b> แล้วใส่ชื่อบอท @{bot.username}</li>
        <li>เลือกเฉพาะแชทลูกค้า <b>อย่าเลือกทุกแชท</b> ไม่งั้นแชทเพื่อนและครอบครัวจะเข้าเว็บด้วย แล้วเปิดสิทธิ์ตอบข้อความ</li>
        <li>กลับมากดอนุญาตด้านล่าง ช่วงแรกมีแค่คุณที่เห็นแชท</li>
      </ol>
      {status.accounts.length === 0 ? <div className="text-xs text-slate-400">ยังไม่มีบัญชีที่เชื่อมบอทนี้</div>
        : <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
          {status.accounts.map((a) => <div key={a.owner_id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
            <div className="min-w-0 text-sm text-slate-800">
              {a.name || "ไม่มีชื่อ"} {a.username && <span className="text-slate-500">@{a.username}</span>} <span className="text-[11px] text-slate-400">ID {a.owner_id}</span>
              <div className={`text-[11px] ${!a.approved ? "text-amber-600" : a.connected && a.can_reply ? "text-emerald-700" : "text-rose-600"}`}>
                {!a.approved ? "รออนุญาต — ถ้าไม่ใช่บัญชีของคุณ อย่ากดอนุญาต" : !a.connected ? "หลุดการเชื่อมต่อ — เชื่อมบอทใหม่ในแอป Telegram" : !a.can_reply ? "รับแชทได้ แต่บอทยังไม่มีสิทธิ์ตอบข้อความ" : "รับและตอบแชทได้"}
              </div>
            </div>
            {a.approved
              ? <button disabled={!!busy} className={SMALL_BTN} onClick={() => run("revoke", { owner_id: a.owner_id }, "เลิกรับแชทจากบัญชีนี้แล้ว")}>เลิกอนุญาต</button>
              : <button disabled={!!busy} className={SMALL_BTN} onClick={() => run("approve", { owner_id: a.owner_id }, "อนุญาตแล้ว — รีเฟรชหน้าเว็บหนึ่งครั้ง")}>อนุญาต</button>}
          </div>)}
        </div>}
    </div>}
  </div>;
}
