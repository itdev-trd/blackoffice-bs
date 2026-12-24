import {
  Sparkles,
  TrendingUp,
  BarChart3,
  ImageIcon,
  Wand2,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Bell,
  MessageSquare,
  Database,
  Settings as SettingsIcon,
  Tv,
  Trophy,
  KeyRound,
  Upload,
  HeartPulse,
} from "lucide-react";

// รายการหัวข้อในหน้าตั้งค่า — ใช้ร่วมกันระหว่าง SettingsTab (เมนู) และ panel อื่นๆ ที่อ้างอิงหัวข้อนี้
export const SETTINGS_SECTIONS = [
  { key: "general", label: "AI ช่วยตั้งค่า", icon: Sparkles, form: false, desc: "เล่าธุรกิจสั้นๆ แล้วให้ AI แนะนำประเภทแคมเปญและตั้งค่าให้" },
  { key: "campaign", label: "ค่าเริ่มต้นแคมเปญ", icon: TrendingUp, form: true, desc: "บัญชีโฆษณา เพจ Pixel และกลุ่มเป้าหมายที่ใช้ตอนยิงแอด" },
  { key: "decision", label: "เกณฑ์ตัดสินใจอัตโนมัติ", icon: BarChart3, form: true, desc: "เกณฑ์ที่ระบบใช้หยุดหรือแนะนำเพิ่มงบแอดเอง" },
  { key: "brand", label: "แบรนด์ / โลโก้ / CI", icon: ImageIcon, form: true, desc: "โลโก้ สี และน้ำเสียงของแบรนด์ที่ AI ใช้" },
  { key: "ai_models", label: "โมเดล AI", icon: Wand2, form: true, desc: "เลือกโมเดล AI ที่ใช้ในแต่ละงาน" },
  { key: "ai_prompts", label: "คำสั่ง AI (Prompt)", icon: Sparkles, form: false, desc: "แก้คำสั่งที่ส่งให้ AI ในแต่ละงาน" },
  { key: "ghost", label: "ป้องกันแชทผี", icon: AlertTriangle, form: true, desc: "จับแอดที่ได้แชทแต่ลูกค้าไม่คุยต่อ" },
  { key: "leadfields", label: "เพจที่ซิงก์แชท", icon: CheckCircle2, form: false, desc: "เลือกเพจที่ดึงแชทเข้าระบบ" },
  { key: "synccfg", label: "ตั้งค่าการซิงก์แชท", icon: RefreshCw, form: false, desc: "การดึงแชทจาก Meta และสถานะล่าสุด" },
  { key: "notifications", label: "แจ้งเตือน (Push)", icon: Bell, form: false, desc: "แจ้งเตือนเด้งเมื่อมีแชทใหม่" },
  { key: "jobs", label: "งานอัตโนมัติ (ตั้งเวลา)", icon: RefreshCw, form: false, desc: "งานที่ระบบรันเองตามเวลา" },
  { key: "prefetch", label: "ดึงรีพอร์ตออโต้ (cache)", icon: BarChart3, form: false, desc: "ดึงรีพอร์ตแอดเก็บไว้ล่วงหน้า เปิดหน้าวิเคราะห์ได้เร็วขึ้น" },
  { key: "savedreplies", label: "ข้อความบันทึกไว้", icon: MessageSquare, form: false, desc: "ข้อความตอบสำเร็จรูปที่ทีมใช้บ่อย" },
  { key: "chatmenu", label: "เมนูปุ่มในแชท", icon: MessageSquare, form: false, desc: "ปุ่มเมนูที่ลูกค้าเห็นในแชท" },
  { key: "knowledge", label: "คลังคำถาม–คำตอบ", icon: Database, form: false, desc: "คำถาม–คำตอบที่ AI ใช้ช่วยร่างคำตอบ" },
  { key: "meta", label: "Meta Token", icon: SettingsIcon, form: false, desc: "token เชื่อมต่อ Meta สำหรับแอด แชท และพอร์ตอื่น" },
  { key: "crm_api", label: "API สำหรับแชร์ข้อมูล", icon: KeyRound, form: false, desc: "คีย์ให้ระบบภายนอกดึงข้อมูลลูกค้า" },
  { key: "openai_key", label: "OpenAI API Key", icon: KeyRound, form: false, desc: "คีย์ OpenAI ที่ใช้สร้างรูป" },
  { key: "line", label: "LINE OA", icon: MessageSquare, form: false, desc: "เชื่อม LINE OA เข้ากล่องแชท" },
  // โทเค็นบอท + อนุญาตบัญชีที่อาจมีแชทส่วนตัว — เฉพาะ owner
  { key: "telegram", label: "Telegram", icon: MessageSquare, form: false, desc: "เชื่อมบอท Telegram เข้ากล่องแชท" },
  { key: "permissions", label: "สิทธิ์ผู้ใช้", icon: CheckCircle2, form: false, desc: "ใครเข้าเมนูไหน ใช้บัญชี/เพจไหน และเห็นแชทเพจไหน" },
  // สถานะ token/คุกกี้/ซิงก์/cron — เฉพาะ owner (เห็นว่า token หมดอายุเมื่อไหร่ = ข้อมูลความปลอดภัย)
  { key: "health", label: "สุขภาพระบบ", icon: HeartPulse, form: false, desc: "สถานะ token การซิงก์ และงานตั้งเวลา" },
  { key: "tv_settings", label: "ตั้งค่า TV", icon: Tv, form: false, desc: "ตั้งค่าการให้สิทธิ์ TradingView" },
  { key: "tv_campaigns", label: "กิจกรรมแจก Indicator", icon: Tv, form: false, desc: "กิจกรรมแจกอินดิเคเตอร์ให้ลูกค้า" },
  { key: "replystats", label: "สถิติการตอบแชท", icon: BarChart3, form: false, desc: "จำนวนและความเร็วการตอบแชทของทีม" },
  { key: "leaderboard", label: "กระดานแต้ม", icon: Trophy, form: false, desc: "ใครเห็นกระดานแต้ม และนับแต้มจากเพจไหน" },
  { key: "activity", label: "ประวัติการใช้งาน", icon: RefreshCw, form: false, desc: "ใครทำอะไรในระบบ เมื่อไหร่" },
  // ย้ายข้อมูลจากระบบเก่าผ่านไฟล์ Excel — งานครั้งเดียว แต่ต้องมีที่ให้กดได้
  { key: "import_old", label: "นำเข้าข้อมูลจากระบบเก่า", icon: Upload, form: false, desc: "ย้ายข้อมูลจากระบบเก่าด้วยไฟล์ Excel" },
];

// ระยะสถานะลูกค้า — ใช้ร่วมกันระหว่าง settings (EditableCell/ActivityPanel) และ customerdb (CustomerDetailModal)
export const CHAT_STAGES = [
  { key: "new", label: "มาใหม่", cls: "bg-sky-100 text-sky-700" },
  { key: "qualified", label: "มีคุณสมบัติ", cls: "bg-amber-100 text-amber-700" },
  { key: "converted", label: "สร้างคอนเวอร์ชั่นแล้ว", cls: "bg-emerald-100 text-emerald-700" },
  { key: "account_opened", label: "ลูกค้าเปิดบัญชีใหม่", cls: "bg-indigo-100 text-indigo-700" },
  { key: "disqualified", label: "ไม่มีคุณสมบัติ", cls: "bg-rose-100 text-rose-700" },
];
