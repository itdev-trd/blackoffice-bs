"use client";

// ติดตามลูกค้าหมดอายุผ่าน Messenger One-Time Notification (OTN) — edge function otn-followup
//   ลูกค้ากด "แจ้งเตือนฉัน" ไว้ → สมาชิกหมดอายุ → AI อ่านแชทเดิมแล้วร่างข้อความติดตาม → ส่ง (เอง/อัตโนมัติ)
//   → ลูกค้าตอบ → AI สรุปความรู้สึกเก็บไว้ให้ดูที่นี่
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, BellRing, Bot, CheckCircle2, MessageCircle, RefreshCw, Send, SkipForward, Sparkles } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { Badge, Button, Card, EmptyState, FilterPill, StatCard, Toggle } from "@/components/ui";
import Spinner from "@/components/shared/Spinner";

const STATUS = {
  draft: ["รอส่ง", "gold"],
  sent: ["ส่งแล้ว รอตอบ", "blue"],
  replied: ["ตอบแล้ว", "green"],
  failed: ["ส่งไม่สำเร็จ", "red"],
  skipped: ["ข้าม", "slate"],
};
const SENTIMENT = {
  positive: ["พอใจ", "green"],
  neutral: ["เฉย ๆ", "slate"],
  negative: ["ไม่พอใจ", "red"],
};
const CHURN = { low: "โอกาสกลับมาสูง", medium: "ลังเล", high: "เสี่ยงไม่กลับมา" };
const FILTERS = [
  ["all", "ทั้งหมด"], ["draft", "รอส่ง"], ["sent", "รอตอบ"], ["replied", "ตอบแล้ว"], ["needs_human", "ต้องให้คนดู"], ["failed", "ไม่สำเร็จ"],
];

const fmtDate = (v) => (v ? new Date(v).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit" }) : "-");
const fmtTime = (v) => (v ? new Date(v).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");

async function call(body) {
  const { data, error } = await supabase.functions.invoke("otn-followup", { body });
  if (error || data?.ok === false) {
    let msg = data?.error;
    if (!msg && error?.context?.json) { try { msg = (await error.context.json())?.error; } catch { /* ไม่ใช่ JSON */ } }
    throw new Error(msg || error?.message || "ดำเนินการไม่สำเร็จ");
  }
  return data;
}

function FollowupRow({ f, canAct, onChanged, onOpenChat, setNotice }) {
  const [text, setText] = useState(f.draft_text || "");
  const [busy, setBusy] = useState("");
  useEffect(() => { setText(f.draft_text || ""); }, [f.draft_text]);
  const editable = canAct && (f.status === "draft" || f.status === "failed");
  const [stLabel, stTone] = STATUS[f.status] || [f.status, "slate"];
  const sent = SENTIMENT[f.sentiment];

  async function run(action, extra = {}, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(action);
    try {
      await call({ action, followup_id: f.id, ...extra });
      setNotice({ type: "success", message: action === "send" ? `ส่งข้อความติดตามถึง ${f.customer_name || "ลูกค้า"} แล้ว` : "อัปเดตแล้ว" });
      onChanged();
    } catch (e) {
      setNotice({ type: "error", message: e.message });
      if (action === "send") onChanged();
    } finally { setBusy(""); }
  }

  return (
    <div className="space-y-3 border-t border-slate-100 p-4 first:border-t-0">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="font-semibold text-slate-800 hover:text-brand-700 hover:underline" onClick={() => onOpenChat?.(f.chat_id)}>
          {f.customer_name || "ลูกค้า"}
        </button>
        {f.username && <span className="text-xs text-slate-400">TV: {f.username}</span>}
        <span className="text-xs text-slate-400">หมดอายุ {fmtDate(f.expiration)}</span>
        <Badge tone={stTone}>{stLabel}</Badge>
        {sent && <Badge tone={sent[1]} dot>{sent[0]}</Badge>}
        {f.needs_human && <Badge tone="red">ต้องให้คนดู</Badge>}
      </div>

      {editable ? (
        <div className="space-y-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            maxLength={600}
            aria-label="ข้อความติดตาม"
            className="w-full resize-y rounded-control border border-slate-200 bg-white px-3 py-2 text-sm leading-relaxed text-slate-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
          {f.ai_note && <div className="flex items-start gap-1.5 text-xs text-slate-500"><Bot size={13} className="mt-0.5 shrink-0" />{f.ai_note}</div>}
          {f.error && <div className="text-xs text-rose-700">{f.error}</div>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" icon={SkipForward} loading={busy === "skip"} onClick={() => run("skip", {}, "ไม่ส่งข้อความติดตามให้ลูกค้าคนนี้รอบนี้?")}>ข้าม</Button>
            <Button size="sm" variant="secondary" icon={Sparkles} loading={busy === "draft"} onClick={() => run("draft")}>ให้ AI ร่างใหม่</Button>
            <Button size="sm" variant="primary" icon={Send} loading={busy === "send"} disabled={!text.trim()}
              onClick={() => run("send", { text }, "ส่งข้อความนี้ถึงลูกค้า?\n\nใช้สิทธิ์แจ้งเตือนที่ลูกค้ากดไว้ (ส่งได้ครั้งเดียว)")}>ส่ง</Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-control bg-slate-50 p-3 text-sm">
            <div className="mb-1 text-xs text-slate-400">ข้อความที่ส่ง · {fmtTime(f.sent_at)}{f.sent_by === "auto" ? " · อัตโนมัติ" : ""}</div>
            <div className="whitespace-pre-wrap text-slate-700">{f.sent_text || f.draft_text || "-"}</div>
          </div>
          <div className="rounded-control bg-slate-50 p-3 text-sm">
            <div className="mb-1 text-xs text-slate-400">ลูกค้าตอบ {f.replied_at ? `· ${fmtTime(f.replied_at)}` : ""}</div>
            {f.reply_text ? (
              <>
                <div className="whitespace-pre-wrap text-slate-700">{f.reply_text}</div>
                {f.feeling_summary && <div className="mt-2 border-t border-slate-200 pt-2 text-xs text-slate-600"><span className="font-semibold">AI สรุป:</span> {f.feeling_summary}</div>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(f.reasons || []).map((r) => <span key={r} className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-600 ring-1 ring-slate-200">{r}</span>)}
                  {f.churn_risk && <span className="text-[11px] text-slate-500">· {CHURN[f.churn_risk]}</span>}
                </div>
              </>
            ) : <div className="text-slate-400">{f.status === "sent" ? "ยังไม่ตอบ" : f.error || "-"}</div>}
          </div>
        </div>
      )}
      {canAct && (f.status === "sent" || f.status === "replied") && (
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" icon={RefreshCw} loading={busy === "analyze"} onClick={() => run("analyze")}>วิเคราะห์คำตอบใหม่</Button>
        </div>
      )}
    </div>
  );
}

function ConfigCard({ config, onSaved, setNotice }) {
  const [draft, setDraft] = useState(config);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(config); }, [config]);
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const num = (k) => (e) => set(k, e.target.value === "" ? "" : Number(e.target.value));
  const inputCls = "w-20 rounded-control border border-slate-200 px-2 py-1 text-sm";

  async function save() {
    setSaving(true);
    try {
      await call({ action: "save_config", config: draft });
      setNotice({ type: "success", message: "บันทึกการตั้งค่าแล้ว" });
      onSaved();
    } catch (e) { setNotice({ type: "error", message: e.message }); } finally { setSaving(false); }
  }

  return (
    <Card title="ตั้งค่าระบบติดตาม" subtitle="เฉพาะเจ้าของระบบ · งานประจำต้องเปิดที่ ตั้งค่า › งานอัตโนมัติ › ติดตามลูกค้าหมดอายุ (OTN) ด้วย">
      <div className="space-y-4 p-4 text-sm sm:p-5">
        <div className="flex flex-wrap gap-6">
          <Toggle checked={draft.enabled} onChange={(v) => set("enabled", v)} label="เปิดระบบติดตาม" />
          <Toggle checked={draft.auto_request} onChange={(v) => set("auto_request", v)} label="ส่งการ์ดขอรับแจ้งเตือนอัตโนมัติท้ายบทสนทนา" />
        </div>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold text-slate-700">การส่งข้อความติดตาม</legend>
          <label className="flex items-center gap-2"><input type="radio" checked={draft.mode === "review"} onChange={() => set("mode", "review")} /> AI ร่าง แล้วรอแอดมินกดส่ง</label>
          <label className="flex items-center gap-2"><input type="radio" checked={draft.mode === "auto"} onChange={() => set("mode", "auto")} /> AI ร่างแล้วส่งเองอัตโนมัติ (ไม่ต้องมีคน)</label>
        </fieldset>
        <label className="block">
          <span className="font-semibold text-slate-700">หัวข้อบนการ์ดขอรับแจ้งเตือน</span>
          <input value={draft.request_title} maxLength={65} onChange={(e) => set("request_title", e.target.value)}
            className="mt-1 w-full rounded-control border border-slate-200 px-3 py-2" />
          <span className="text-xs text-slate-400">ไม่เกิน 65 ตัวอักษร · ข้อความติดตามต้องตรงหัวข้อนี้ (Meta กำหนด)</span>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2">ส่งหลังหมดอายุ <input type="number" min={0} max={30} value={draft.days_after_expiry} onChange={num("days_after_expiry")} className={inputCls} /> วัน</label>
          <label className="flex items-center gap-2">ไม่ตามถ้าหมดเกิน <input type="number" min={1} max={90} value={draft.lookback_days} onChange={num("lookback_days")} className={inputCls} /> วัน</label>
          <label className="flex items-center gap-2">ส่งช่วง <input type="number" min={0} max={23} value={draft.send_start_hour} onChange={num("send_start_hour")} className={inputCls} /> ถึง <input type="number" min={1} max={24} value={draft.send_end_hour} onChange={num("send_end_hour")} className={inputCls} /> น.</label>
          <label className="flex items-center gap-2">ลูกค้าไม่กด ขอใหม่หลัง <input type="number" min={1} max={365} value={draft.request_cooldown_days} onChange={num("request_cooldown_days")} className={inputCls} /> วัน</label>
          <label className="flex items-center gap-2">ทำงานสูงสุด <input type="number" min={1} max={50} value={draft.max_per_run} onChange={num("max_per_run")} className={inputCls} /> รายต่อรอบ</label>
        </div>
        <div className="flex justify-end"><Button variant="primary" loading={saving} onClick={save} icon={CheckCircle2}>บันทึก</Button></div>
      </div>
    </Card>
  );
}

export default function OtnFollowupPanel({ onOpenChat }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null);
  const [filter, setFilter] = useState("all");

  async function load() {
    setLoading(true);
    try { setData(await call({ action: "status" })); } catch (e) { setNotice({ type: "error", message: e.message }); } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  const rows = useMemo(() => {
    const list = (data?.followups || []).filter((f) => f.status !== "skipped" || filter === "all");
    if (filter === "all") return list;
    if (filter === "needs_human") return list.filter((f) => f.needs_human);
    return list.filter((f) => f.status === filter);
  }, [data, filter]);

  if (loading && !data) return <div className="ds-card p-8"><Spinner label="กำลังโหลดระบบติดตาม..." /></div>;
  const c = data?.counts || {};
  const cfg = data?.config;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-control border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
        <AlertTriangle size={18} className="mt-0.5 shrink-0" />
        <div>
          ส่งข้อความติดตามได้เฉพาะลูกค้า Messenger ที่กด "แจ้งเตือนฉัน" ไว้ (1 ครั้งต่อการกด) · ต้องใช้แอป Meta ที่ผ่าน App Review แล้ว และเปิดฟีเจอร์ One-Time Notification ของเพจ
          {cfg && !cfg.enabled && <div className="mt-1 font-semibold">ระบบปิดอยู่ — เจ้าของระบบเปิดได้ที่การ์ดตั้งค่าด้านล่าง</div>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard icon={BellRing} label="ลูกค้ากดรับแจ้งเตือน" value={c.active_tokens ?? 0} sub={`ขอไป ${c.requests_30d ?? 0} ครั้งใน 30 วัน`} />
        <StatCard icon={Sparkles} label="รอส่ง" value={c.draft ?? 0} tone="gold" onClick={() => setFilter("draft")} />
        <StatCard icon={Send} label="ส่งแล้ว รอตอบ" value={c.sent ?? 0} tone="blue" onClick={() => setFilter("sent")} />
        <StatCard icon={MessageCircle} label="ลูกค้าตอบ" value={c.replied ?? 0} tone="green" sub={`พอใจ ${c.positive ?? 0} · เฉย ${c.neutral ?? 0} · ไม่พอใจ ${c.negative ?? 0}`} onClick={() => setFilter("replied")} />
        <StatCard icon={AlertTriangle} label="ต้องให้คนดู" value={c.needs_human ?? 0} tone="red" onClick={() => setFilter("needs_human")} />
      </div>

      {notice && (
        <div className={`rounded-control border p-3 text-sm ${notice.type === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"}`}>
          {notice.message}
        </div>
      )}

      <Card
        title="รายการติดตาม"
        subtitle="AI อ่านแชทเดิมของลูกค้าแต่ละคนแล้วร่างข้อความ · คำตอบลูกค้าถูกสรุปความรู้สึกอัตโนมัติทุกชั่วโมง"
        right={<Button variant="ghost" size="sm" icon={RefreshCw} onClick={load} loading={loading}>รีเฟรช</Button>}
      >
        <div className="flex flex-wrap gap-2 border-b border-slate-100 px-4 py-3">
          {FILTERS.map(([key, label]) => <FilterPill key={key} active={filter === key} onClick={() => setFilter(key)}>{label}</FilterPill>)}
        </div>
        {rows.length ? rows.map((f) => (
          <FollowupRow key={f.id} f={f} canAct={!!data?.can_act} onChanged={load} onOpenChat={onOpenChat} setNotice={setNotice} />
        )) : (
          <EmptyState icon={BellRing} title="ยังไม่มีรายการ" hint="เมื่อสมาชิกที่กดรับแจ้งเตือนไว้หมดอายุ ระบบจะให้ AI ร่างข้อความติดตามมาไว้ที่นี่" />
        )}
      </Card>

      {(data?.expired_no_token || []).length > 0 && (
        <Card title={`หมดอายุแต่ตามทาง Messenger ไม่ได้ (${data.expired_no_token.length})`} subtitle="ลูกค้าไม่ได้กดรับแจ้งเตือนไว้ — ตามทาง LINE หรือรอลูกค้าทักมา">
          <div className="divide-y divide-slate-100">
            {data.expired_no_token.map((r) => (
              <button key={r.chat_id} type="button" onClick={() => onOpenChat?.(r.chat_id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-slate-50">
                <span className="truncate font-medium text-slate-700">{r.customer_name || "ลูกค้า"} <span className="text-xs font-normal text-slate-400">TV: {r.username}</span></span>
                <span className="shrink-0 text-xs text-slate-500">หมดอายุ {fmtDate(r.expiration)}</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {data?.can_edit_config && cfg && <ConfigCard config={cfg} onSaved={load} setNotice={setNotice} />}
    </div>
  );
}
