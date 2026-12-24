"use client";

import { lineAttempt } from "../../../lib/line-send-attempt";
import React, { useState, useEffect, useRef, useCallback, startTransition } from "react";
import dynamic from "next/dynamic";
import {
  CheckCircle2,
  Languages,
  Play,
  Film,
  RefreshCw,
  CornerDownRight,
  Clock,
  CheckCheck,
  ExternalLink,
  Loader2,
  ArrowUpCircle,
  AlertTriangle,
  ChevronLeft,
  ChevronDown,
  SlidersHorizontal,
  MessageSquare,
  Search,
  X,
  Paperclip,
  Eye,
  Send,
  Instagram,
  MoreVertical,
  Lock,
  Sparkles,
  Tv,
} from "lucide-react";
import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/supabase/client";
import { lsGet, lsSet } from "@/lib/utils/storage";
import { logActivity, getDeviceId } from "@/lib/utils/activity";
import { readFunctionErrorMessage } from "@/lib/utils/errors";
import { serviceWorkerReady } from "@/lib/utils/service-worker";
import { compressImage, videoPoster, STORAGE_CACHE_SECONDS } from "@/lib/utils/image";
import { mergeTopPage, appendUnique, mergeSearchResults } from "@/lib/inbox/list";
import { dedupeTranscript } from "@/lib/inbox/transcript";
import Spinner from "@/components/shared/Spinner";
import MetaLabels from "@/components/features/inbox/MetaLabels";
import { SearchInput, FilterPill } from "@/components/ui";
import SwipeRow from "@/components/features/inbox/SwipeRow";
import MobileSheet from "@/components/features/inbox/MobileSheet";
import ReplyTextarea from "@/components/features/inbox/ReplyTextarea";
import { CHAT_STAGES } from "@/lib/constants/settings";
import { LEAD_INTEREST, leadInterestOf, leadInterestTitle } from "@/lib/constants/lead-interest";
import { avatarTone } from "@/lib/utils/avatar-tone";
import { isChatPage, chatPageIds, loadChatPageAccess, isReadOnlyChatPage, hasLeadStatus } from "@/lib/constants/chat-pages";
import { pushLeadStageToMeta, pushStageLabelToMeta } from "@/lib/utils/lead-stage";
import { hasFullData } from "@/lib/constants/roles";

// ตัวเลือกอิโมจิชุดเต็มมีข้อมูลจำนวนมาก — โหลดเฉพาะตอนเปิดใช้ ไม่ถ่วงหน้าแชท/PWA ตอนเริ่มต้น
const EmojiPicker = React.lazy(() => import("emoji-picker-react").then((module) => ({ default: module.default })));

// ฟอร์มลูกค้าเต็มชุดมีโค้ดจำนวนมากและไม่จำเป็นจนกว่าจะเปิดห้องแชท
// แยกเป็น chunk เพื่อไม่ให้หน้า Inbox ต้องแบก CustomerDatabaseTab ทั้งไฟล์ตั้งแต่เฟรมแรก
const CustomerDataForm = dynamic(
  () => import("@/components/features/customerdb/CustomerDatabaseTab").then((module) => module.CustomerDataForm),
  { ssr: false, loading: () => <div className="p-4"><Spinner label="กำลังเปิดข้อมูลลูกค้า..." /></div> }
);
const TradeIdChecker = dynamic(
  () => import("@/components/features/customerdb/CustomerDatabaseTab").then((module) => module.TradeIdChecker),
  { ssr: false, loading: () => <div className="py-3 text-xs text-night-ink-3">กำลังเปิดเครื่องมือตรวจไอดี...</div> }
);

const INBOX_LINE_OA_ENABLED = true; // เปิดใช้งาน LINE OA ในหน้าตอบแชท
// LINE OA ไม่ได้ผูกกับเพจ Facebook — page_id ของมันคือ "line:<userId>" ซึ่งไม่เคยอยู่ในลิสต์
// สิทธิ์รายเพจ (ลิสต์นั้นมีแต่เพจ Meta) ถ้าเอาไปกรองด้วยลิสต์เพจ แชท LINE จะหายหมด
// ทุกคนที่มีสิทธิ์แท็บตอบแชทเห็นแชท LINE ได้เท่ากัน (RLS ฝั่งฐานข้อมูลคุมไว้ตรงกัน)
const isLinePage = (id) => String(id || "").startsWith("line:");
// Telegram (24 ธ.ค. 69): page_id = "telegram:<เลขบอทหรือบัญชี>" ไม่อยู่ในตัวเลือกเพจเหมือน LINE
// ต่างจาก LINE ตรงที่ owner จำกัดคนเห็นได้ (chat_viewers) — แท็บโชว์เฉพาะคนที่มีสิทธิ์
const isTelegramPage = (id) => String(id || "").startsWith("telegram:");
const offPagePicker = (id) => isLinePage(id) || isTelegramPage(id);
const isOwnTab = (tab) => tab === "line" || tab === "telegram";   // แท็บที่ไม่กรองตามตัวเลือกเพจ
const telegramPageIds = () => chatPageIds().filter(isTelegramPage);
// ตัดข้อความรอบคำค้นและเน้นคำที่พบ เหมือนผลค้นหาข้อความของ LINE
// วิดีโอในแชท — ระบบเก็บ URL วิดีโอไว้ในช่อง img เหมือนรูป (ป้าย "[วิดีโอ]" / LINE ใส่ media_kind) เดิมเลยโชว์เป็นรูปเสีย
const VIDEO_EXT = /\.(mp4|mov|m4v|webm|3gp)(\?|#|$)/i;
// ไฟล์/ข้อความเสียงที่ลูกค้าส่งทาง Telegram — เสียงกดฟังได้เลย ไฟล์อื่นเปิดหรือดาวน์โหลด
function ChatFile({ m }) {
  if (m.file_url && String(m.file_mime || "").startsWith("audio/")) return <audio controls preload="none" src={m.file_url} className="mt-1 max-w-full" />;
  if (m.file_url) return <a href={m.file_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-night-border bg-night-surface px-2.5 py-1.5 text-xs font-medium text-night-accent-light hover:border-night-accent/40"><ExternalLink size={12} /> {m.file_mime === "application/pdf" ? "เปิดไฟล์" : "ดาวน์โหลดไฟล์"}</a>;
  if (m.file_missing) return <div className="mt-1 px-1 text-[11px] text-amber-500">{m.file_missing === "too_big" ? "ไฟล์ใหญ่เกิน 20 MB เปิดในเว็บไม่ได้" : "โหลดไฟล์นี้มาไม่สำเร็จ"} — ขอให้ลูกค้าส่งใหม่</div>;
  return null;
}
const isVideoMsg = (m) => !!m?.img && (m.media_kind === "video" || m.t === "[วิดีโอ]" || String(m.media_mime || "").startsWith("video/") || VIDEO_EXT.test(m.img));
// เฟรมแรกเป็นภาพตัวอย่าง (#t=0.1 ให้ Safari มือถือวาดเฟรม) · ลิงก์ Meta หมดอายุ = กล่อง "วิดีโอ" แทนรูปแตก
function ChatVideoThumb({ url, onOpen }) {
  const [failed, setFailed] = useState(false);
  const src = /^https?:/i.test(url) && !url.includes("#") ? `${url}#t=0.1` : url;
  return (
    <button type="button" onClick={onOpen} className="chat-video-thumb" aria-label="เล่นวิดีโอ">
      {failed
        ? <span className="chat-video-fallback"><Film size={22} aria-hidden="true" /> วิดีโอ</span>
        : <video src={src} preload="metadata" muted playsInline tabIndex={-1} onError={() => setFailed(true)} />}
      <span className="chat-video-play" aria-hidden="true"><Play size={22} fill="currentColor" /></span>
    </button>
  );
}

function LightboxVideo({ url }) {
  const [failed, setFailed] = useState(false);
  if (failed) return (
    <div onClick={(e) => e.stopPropagation()} className="rounded-2xl bg-night-surface px-6 py-5 text-center text-sm text-night-ink max-w-xs">
      <Film size={28} className="mx-auto mb-2 text-night-ink-3" />
      เล่นวิดีโอนี้ในเว็บไม่ได้ — ลิงก์จาก Meta อาจหมดอายุแล้ว หรือไฟล์เป็นแบบที่เบราว์เซอร์ไม่รองรับ
      <a href={url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 font-semibold text-night-accent">
        <ExternalLink size={14} /> ลองเปิดในแท็บใหม่
      </a>
    </div>
  );
  return (
    <video src={url} controls autoPlay playsInline onClick={(e) => e.stopPropagation()} onError={() => setFailed(true)}
      className="max-w-full max-h-[85vh] rounded-lg shadow-2xl bg-black" />
  );
}

function HighlightSnippet({ text, term }) {
  const value = String(text || "").replace(/\s+/g, " ");
  const index = term ? value.toLocaleLowerCase().indexOf(term.toLocaleLowerCase()) : -1;
  if (index < 0) return <>{value.slice(0, 120)}</>;
  const start = Math.max(0, index - 30);
  return <>{start > 0 && "…"}{value.slice(start, index)}<mark className="rounded bg-amber-300/70 px-0.5 text-night-ink">{value.slice(index, index + term.length)}</mark>{value.slice(index + term.length, index + term.length + 80)}{index + term.length + 80 < value.length && "…"}</>;
}
// ตัวกรอง "เพจที่มีสิทธิ์ + แชท LINE" สำหรับ query ที่ครอบทุกช่องทาง
function scopeToAllowedPages(query, allowedPages) {
  if (!allowedPages) return query;   // ไม่ถูกจำกัดสิทธิ์ = เห็นทุกเพจอยู่แล้ว
  const ids = allowedPages.map(String).filter((id) => /^[\w:.-]+$/.test(id));
  if (!ids.length) return query.like("page_id", "line:%");
  return query.or(`page_id.in.(${ids.map((id) => `"${id}"`).join(",")}),page_id.like.line:*`);
}
// Instagram DM: ฝั่งหลังบ้านรองรับครบอยู่แล้ว (meta-webhook รับ, messenger-reply ส่ง, sync-instagram-recent ดึงย้อนหลัง)
// แต่เดิมไม่มีแท็บของตัวเอง แชท IG จึงตกไปรวมอยู่ในแท็บ Messenger แยกไม่ออก
const INBOX_INSTAGRAM_ENABLED = true;
const INBOX_COMMENTS_ENABLED = false; // พักระบบ "ความคิดเห็น" (ซ่อนแท็บ + หยุดดึงความคิดเห็น) โดยไม่ลบข้อมูลเดิม
const MSG_REPLY_ENABLED = true;
const MSG_EMOJI_ENABLED = false;      // ซ่อนปุ่มอีโมจิในช่องตอบแชท ชั่วคราว (ไม่ลบโค้ด)

// คอลัมน์ที่หน้าแชทใช้จริง — เลี่ยง select * ที่ลากคอลัมน์หนักอย่าง ads_context/hash มาด้วย
// ประกาศไว้ระดับโมดูลเพราะทั้งตอนเปิดแชทและตอนโหลดล่วงหน้า (prefetch) ต้องใช้ชุดเดียวกันเป๊ะ
// ไม่งั้นของในแคชจะขาดคอลัมน์แล้วหน้าแชทเรนเดอร์ไม่ครบ
// เหตุผลที่ Meta ไม่รับบางสถานะ — บอกให้ตรงจุด ไม่ใช่ขึ้นว่า "ไม่สำเร็จ" ลอย ๆ
const SKIP_NOTE = {
  disqualified: "สถานะนี้ไม่ส่งขึ้น Meta โดยเจตนา — การส่งลีดที่ไม่มีคุณสมบัติจะสอนอัลกอริทึมผิดทาง",
};

const MSG_WINDOW_STEP = 80;
// ลิสต์ซ้ายโหลดทีละหน้า — poll ทุก 10 วิดึงแค่หน้าแรก แชทเก่าที่เลื่อนโหลดมาแล้วเก็บไว้ในลิสต์ต่อ
// (เดิม limit 200 ตายตัว: ลูกค้าใหม่ทักเข้ามา 1 คน ห้องที่ 200 ก็หลุดจากลิสต์ ดูเหมือนแชทเก่าหาย ทั้งที่ข้อมูลยังอยู่ครบ)
const LIST_PAGE = 200;
const LIST_COLS = "id, customer_name, trade_id, manual_data, last_user_text, last_reply_text, last_reply_by, last_reply_at, last_message_at, page_id, page_name, country, cust_lang, source, entry_ad_id, entry_ad_name, comment_ad_name, comment_ad_ids, comment_ad_names, comment_is_ad, comment_promoted_to_inbox, stage, stage_manual, psid, profile_pic, awaiting_reply, unread, cust_read_at, blocked_at, synced_at, updated_at, tags, not_interested_at, purge_confirmed_at, purge_at, lead_interest, lead_interest_reason, lead_interest_by";

// LINE OA: แอดมินใส่ข้อมูลลูกค้าแล้ว → ต่อเลขบัญชีเทรดท้ายชื่อ (ชื่อ LINE ซ้ำกันบ่อย ดูเลขบัญชีแยกคนได้ทันที)
const chatName = (x, fallback = "(ไม่มีชื่อ)") => {
  const name = x?.customer_name || fallback;
  return x?.source === "line" && x?.manual_data && x?.trade_id ? `${name} · ${x.trade_id}` : name;
};

const CHAT_OPEN_COLS = "id, page_id, page_name, psid, customer_name, source, stage, stage_manual, classified_by, needs_ai, needs_verify, manual_data, manual_data_by, manual_data_at, trade_id, username, phone, email, address, awaiting_reply, unread, read_at, cust_read_at, cust_lang, country, broker, profile_pic, transcript, account_opened_at, entry_ad_id, entry_ad_name, last_user_text, last_reply_text, last_reply_by, last_reply_at, last_message_at, comment_ad_name, comment_ad_ids, comment_ad_names, comment_is_ad, comment_promoted_to_inbox, comment_permalink, blocked_at, synced_at, updated_at, notes, tags, ai_summary, ai_summary_at, not_interested_at, purge_at, lead_interest, lead_interest_reason, lead_interest_at, lead_interest_by";

const FORM_IDLE_MS = 60_000;   // ล็อคแชท (คอม): ไม่พิมพ์/กดปุ่มในฟอร์มข้อมูลลูกค้า/เพิ่มสิทธิ์นานเท่านี้ = ปล่อยห้อง
const TAKEOVER_WAIT_S = 30;   // ล็อคแชท: คนถือล็อคมีเวลากี่วินาทีให้ตอบคำขอตอบแทน ก่อนยกให้อัตโนมัติ

export default function ChatInboxTab({ allowedPages = null, alertAllowed = true, alertMin = 3, alertPages = [], alertSound = true, alertNew = true, gotoChat = null, onGotoDone, active = true, leadFilterRequest = null }) {
  const isInstagramComment = (row) => String(row?.id || "").startsWith("igc_");
  const isCommentChat = (row) => row?.source === "comment" || String(row?.id || "").startsWith("fbc_") || isInstagramComment(row);
  const normalizeChatSource = (row) => isCommentChat(row) && row?.source !== "comment" ? { ...row, source: "comment" } : row;
  const READ_MARK_TTL_MS = 10 * 60 * 1000;
  function markReadLocally(id) {
    if (!id) return;
    const now = Date.now();
    for (const [key, at] of readMarksRef.current) { if (now - at > READ_MARK_TTL_MS) readMarksRef.current.delete(key); }
    readMarksRef.current.set(String(id), now);
  }
  // แถวจากฐานข้อมูล: ถ้าเพิ่งเปิดอ่านในเครื่องนี้และไม่มีข้อความใหม่กว่านั้น = อ่านแล้ว
  function applyReadMark(row) {
    if (!row?.id) return row;
    const key = String(row.id);
    const at = readMarksRef.current.get(key);
    if (!at) return row;
    if (!row.unread) { readMarksRef.current.delete(key); return row; }   // ฐานข้อมูลยืนยันแล้ว ไม่ต้องจำต่อ
    const msgAt = row.last_message_at ? new Date(row.last_message_at).getTime() : 0;
    if (msgAt > at) { readMarksRef.current.delete(key); return row; }    // มีข้อความใหม่กว่าเวลาที่อ่าน = ยังไม่อ่านจริง
    return { ...row, unread: false };
  }
  const [list, setList] = useState(null);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState("");
  const [showBlocked, setShowBlocked] = useState(false);   // สลับดูแชทที่บล็อกไว้ (สแปม)
  const [blocking, setBlocking] = useState(false);
  const [selected, setSelected] = useState(null);      // full row (มี transcript)
  const [translations, setTranslations] = useState({});
  const [translating, setTranslating] = useState(false);
  const [reply, setReplyState] = useState("");
  const [replyNonce, setReplyNonce] = useState(0);   // เปลี่ยนเมื่อโค้ดใส่ข้อความให้ช่องพิมพ์ (ดู ReplyTextarea)
  const [sending, setSending] = useState(false);
  const [sendPreview, setSendPreview] = useState(null); // { text, lang, sourceText, replyTo }
  const [sendMsg, setSendMsg] = useState("");
  const [q, setQ] = useState("");
  const [adSources, setAdSources] = useState([]);   // แอดที่ลูกค้าทักมา (หลายตัวได้)
  const [adLoading, setAdLoading] = useState(false);
  const [savedReplies, setSavedReplies] = useState([]);   // ข้อความตอบกลับที่บันทึกไว้ในเพจ
  const [savedOpen, setSavedOpen] = useState(false);
  // แพทเทิร์น: เลือกข้อความบันทึกหลายอัน แล้วกดปุ่มเดียวทยอยส่งทีละอัน ห่างกัน 2–5 วิ (สุ่ม ให้ดูเหมือนคนพิมพ์)
  const [patternMode, setPatternMode] = useState(false);
  const [patternPick, setPatternPick] = useState([]);       // id ตามลำดับที่กดเลือก = ลำดับที่ส่ง
  const [patternRun, setPatternRun] = useState(null);       // { done, total } ระหว่างส่ง
  const patternStopRef = useRef(false);
  // แพทเทิร์นที่บันทึกไว้ (ใช้ร่วมทั้งทีม) — settings.saved_reply_patterns = [{ id, name, ids, by, at }]
  const [savedPatterns, setSavedPatterns] = useState([]);
  const [patternDel, setPatternDel] = useState(null);     // id แพทเทิร์นที่กด × ไว้ รอกดยืนยันลบอีกครั้ง
  const [patternName, setPatternName] = useState(null);   // null = ไม่ได้ตั้งชื่ออยู่ · string = ช่องตั้งชื่อเปิดอยู่ (prompt() ใช้ไม่ได้ในแอป PWA/เดสก์ท็อปบางตัว)
  const [savedErr, setSavedErr] = useState("");
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  // AI ร่างคำตอบ: { loading } ระหว่างรอ · { reply, confidence, note, sources } หลังได้ร่าง · { error }
  const [aiDraft, setAiDraft] = useState(null);
  const [knowledgeQuery, setKnowledgeQuery] = useState("");
  const [knowledgeResults, setKnowledgeResults] = useState([]);
  const [knowledgeLoading, setKnowledgeLoading] = useState(false);
  const [knowledgeErr, setKnowledgeErr] = useState("");
  const [messageMenu, setMessageMenu] = useState(null); // { index, text, img, mid, at, quoteToken, side } เมนูเมื่อคลิกข้อความลูกค้าหรือแอดมิน
  const [lightbox, setLightbox] = useState(null);       // URL รูปที่กดดูแบบขยายเต็มจอ (คลิกรูปในแชท) · วิดีโอ = { url, video: true }
  const lightboxUrl = typeof lightbox === "string" ? lightbox : lightbox?.url;
  const lightboxVideo = !!lightbox?.video;
  const [knowledgeCapture, setKnowledgeCapture] = useState(null); // { step, question, answer, answerIndex }
  const [knowledgeCaptureSaving, setKnowledgeCaptureSaving] = useState(false);
  const [knowledgeCaptureMsg, setKnowledgeCaptureMsg] = useState("");
  const savedCacheRef = useRef({});
  const [listTab, setListTab] = useState("everything");    // everything | all(=Messenger) | line | comments
  const [unreadOnly, setUnreadOnly] = useState(false);   // กรองดูเฉพาะแชทที่ยังไม่อ่าน
  const [waitingOnly, setWaitingOnly] = useState(false);
  const [igLimited, setIgLimited] = useState(false);   // Meta ยังให้ IG แค่ Standard Access → เห็นแค่ห้องบัญชีที่มี role ในแอป
  const [igSyncError, setIgSyncError] = useState("");     // Meta ปฏิเสธการดึงแชท IG (เช่นสิทธิ์ยังเป็น Standard Access)
  // กรองตามระดับความสนใจที่ AI คัดกรอง (แยกจากป้าย) — กรองที่ฐานข้อมูล จึงเห็นครบทุกห้อง ไม่ใช่แค่ 200 ห้องที่โหลดอยู่
  const [leadFilter, setLeadFilter] = useState(null);
  const [leadBusy, setLeadBusy] = useState(null);       // { id, msg?, error? } ระหว่างกดประเมิน/ตั้งระดับ
  useEffect(() => { if (["hot", "warm", "unclear", "cold"].includes(leadFilterRequest)) setLeadFilter(leadFilterRequest); }, [leadFilterRequest]);
  const [tagFilter, setTagFilter] = useState(null);      // กรองดูเฉพาะแชทที่ติดแท็กนี้ (null = ไม่กรอง)
  const [countryFilter, setCountryFilter] = useState(null); // กรองตามประเทศลูกค้า (null = ทุกประเทศ)
  // แผงตัวกรอง — พับเก็บได้ เพราะแถวชิป + ช่องประเทศ + แท็ก กินความสูงราว 1 ใน 3 ของแผงซ้าย
  // ทั้งที่ส่วนใหญ่ตั้งครั้งเดียวแล้วไม่แตะอีก · จำค่าที่เลือกไว้ในเครื่อง
  // อ่าน localStorage หลัง mount เท่านั้น (อ่านตอน useState จะทำให้ SSR/client ไม่ตรงกัน)
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => { setFiltersOpen(lsGet("ui.inbox.filtersOpen", false) === true); }, []);
  const toggleFilters = () => setFiltersOpen((v) => { lsSet("ui.inbox.filtersOpen", !v); return !v; });
  const [adFilter, setAdFilter] = useState(null);           // กรองตามแอดที่ลูกค้าทักมาจาก (entry_ad_id)
  // เมนู "ไม่สนใจ" — อยู่ต่อจากบล็อกไว้ · ลูกค้าที่ถูกมาร์กจะออกจากกล่องหลักมาอยู่ที่นี่
  // ทักกลับมาเมื่อไหร่ระบบดึงกลับเข้ากล่องหลักเอง (ถือว่ายังสนใจ)
  const [showDropped, setShowDropped] = useState(false);
  const [retentionCfg, setRetentionCfg] = useState(null);
  const [messengerUnreadCount, setMessengerUnreadCount] = useState(0);
  const [commentUnreadCount, setCommentUnreadCount] = useState(0);
  const [lineUnreadCount, setLineUnreadCount] = useState(0);
  const [instagramUnreadCount, setInstagramUnreadCount] = useState(0);
  const [telegramUnreadCount, setTelegramUnreadCount] = useState(0);
  const [telegramOn, setTelegramOn] = useState(false);   // คนนี้เห็นแชท Telegram อย่างน้อยหนึ่งบัญชี
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  // ใครกำลังพิมพ์อยู่ในห้องที่เปิด — { [email]: เวลาที่ได้รับสัญญาณล่าสุด (ms) }
  //
  // ส่งผ่าน Realtime broadcast ไม่เขียนฐานข้อมูล เพราะเป็นสถานะชั่วคราวไม่กี่วินาที
  // (ถ้าเขียน DB ทุกครั้งที่กดแป้น = เขียนหลายสิบครั้งต่อข้อความเดียว)
  // ข้อความที่ Meta ปฏิเสธ — เก็บฉบับที่แปลแล้วไว้ให้ก็อปไปวางในกล่องข้อความเพจ
  // (ระหว่างที่ยังไม่ได้ Advanced Access ทางนี้คือทางเดียวที่ส่งถึงลูกค้าจริงได้)
  const [failedText, setFailedText] = useState("");
  // ล็อคแชท: ใครเริ่มพิมพ์ก่อนได้สิทธิ์ตอบห้องนั้น คนอื่นดูได้อย่างเดียว (กันแอดมินตอบซ้ำกัน)
  //   peers = เครื่องอื่นที่กำลังถือร่างคำตอบในห้องนี้ { [client]: { who, since, at } }
  //   claimSince = เวลาที่เครื่องเราเริ่มมีร่างคำตอบ (null = ไม่ได้จอง) — since น้อยสุดคือคนถือล็อค
  //   ขอตอบแทน = จองด้วย since ติดลบ (-เวลาที่กด) จึงชนะทุกคนที่จองตามปกติ และคนกดทีหลังชนะคนกดก่อน
  // ส่งสัญญาณทุก 2 วิระหว่างมีร่าง · ไม่มีสัญญาณเกิน 6 วิ (ปิดแท็บ/เน็ตหลุด) = ปล่อยล็อคเอง
  const [peers, setPeers] = useState({});
  const [claimSince, setClaimSince] = useState(null);
  const claimSinceRef = useRef(null);
  const lastBeatRef = useRef(0);
  const lockedByRef = useRef(null);
  const replyRef = useRef("");   // ข้อความล่าสุดในช่องพิมพ์ (ตรงกับที่เห็นเสมอ — state reply ตามหลังได้นิดหน่อย)
  // โค้ดใส่/ล้างข้อความในช่องพิมพ์ (AI ร่าง, แพตเทิร์น, ข้อความบันทึก, ล้างหลังส่ง) — ช่องพิมพ์เปลี่ยนตามทันที
  // ฟังก์ชันอัปเดตได้ค่าล่าสุดจาก replyRef ไม่ใช่ state ที่อาจยังไม่ทันตัวอักษรที่เพิ่งพิมพ์
  const typeSyncTimerRef = useRef(null);   // หน่วงการวาดหน้าจอใหญ่ตามช่องพิมพ์ จนกว่าแอดมินจะหยุดพิมพ์
  const setReply = useCallback((u) => {
    const next = typeof u === "function" ? u(replyRef.current) : u;
    clearTimeout(typeSyncTimerRef.current);   // ค่าที่โค้ดใส่ให้ชนะการพิมพ์ที่ยังรอวาดอยู่
    replyRef.current = next;
    setReplyState(next);
    setReplyNonce((n) => n + 1);
  }, []);
  // ทำงานในฟอร์มข้อมูลลูกค้า/เพิ่มสิทธิ์อินดิเคเตอร์/เช็คไอดีเทรด = จองห้องเหมือนกำลังพิมพ์ตอบ
  // (เคยเจอ: แอดมินกำลังเพิ่มสิทธิ์ อีกคนพิมพ์ตอบแทรก ล็อคไปตกที่คนพิมพ์ ฟอร์มคนแรกโดนปิด เพิ่มสิทธิ์ไม่สำเร็จ)
  // นับว่ายังทำอยู่ถ้ามีการแตะ/พิมพ์ในฟอร์มภายใน FORM_IDLE_MS · มือถือเปิดแท็บ "ข้อมูลลูกค้า"/"เช็คไอดีเทรด" ก็นับทันที
  const formActiveAtRef = useRef(0);
  const [formActiveTick, setFormActiveTick] = useState(0);
  // ตอนกดข้อความบันทึก จดเวลาข้อความฝั่งเพจล่าสุดที่เครื่องเรา "เห็น" ไว้ (0 = ยังไม่ได้กด)
  // ก่อนส่งเทียบกับประวัติจริงในฐานข้อมูล — มีข้อความฝั่งเพจใหม่กว่านั้น = มีคนตอบไปแล้ว กันส่งข้อความบันทึกซ้ำ
  // เทียบกับเวลาข้อความ ไม่ใช่นาฬิกาเครื่อง (นาฬิกาแต่ละเครื่องไม่ตรงกัน) และไม่กรองด้วยอีเมล (ทีมใช้บัญชีร่วมกันหลายเครื่อง)
  const savedPickAtRef = useRef(0);
  // ขอตอบแทน = ต้องให้คนถือล็อคกดยอมรับก่อน (ไม่ตอบใน TAKEOVER_WAIT_S วิ = ถือว่าไม่อยู่หน้าจอ ยกให้อัตโนมัติ)
  const [incomingReq, setIncomingReq] = useState(null);   // ฝั่งคนถือล็อค: { from, who, at }
  const [pendingReq, setPendingReq] = useState(null);     // ฝั่งคนขอ: { to, who, at }
  const [reqNotice, setReqNotice] = useState("");         // ผลคำขอ (ถูกปฏิเสธ/ไม่มีคนตอบ)
  const pendingReqRef = useRef(null);
  const [nowTick, setNowTick] = useState(0);              // นับถอยหลังในป๊อปอัป
  const typingChanRef = useRef(null);      // ช่องของห้องที่เปิดอยู่
  const replyInputRef = useRef(null);      // ช่องพิมพ์คำตอบ — โฟกัสให้หลังกด "ขอตอบแทน"
  // แยกกันด้วย "เครื่องที่เปิด" ไม่ใช่อีเมล — ทีมนี้ใช้บัญชีร่วมกันหลายเครื่องได้
  // ถ้ากรองด้วยอีเมล คนสองเครื่องที่ล็อกอินบัญชีเดียวกันจะไม่เห็นกันเลย
  const typingClientRef = useRef(Math.random().toString(36).slice(2));

  const [pendingFiles, setPendingFiles] = useState([]);   // ไฟล์ที่พักไว้รอกดส่ง [{file,name,type,preview}]
  const [replyTo, setReplyTo] = useState(null);           // { text, img, mid, at, side } ข้อความ/รูปที่กำลัง reply อ้างอิง
  const [forceLang, setForceLang] = useState("auto");     // ภาษาที่แอดมินเลือกเอง (auto = ให้ AI ตรวจ)
  const fileInputRef = useRef(null);
  const loadRef = useRef(() => {});
  const openRef = useRef(() => {});
  const bottomRef = useRef(null);
  const [highlightAt, setHighlightAt] = useState(null);   // เวลาของข้อความที่ต้องเลื่อนไปหา+ไฮไลต์
  // ห้องที่ดึงประวัติย้อนหลังครบแล้วยาวได้หลายร้อยข้อความ (มีรูป/สติกเกอร์) — วาดทั้งหมดทีเดียวทำให้เปิดแชทหน่วง
  // วาดแค่ช่วงท้ายก่อน แล้วค่อยเผยข้อความเก่าเมื่อกดปุ่ม (ข้อมูลอยู่ในเครื่องแล้ว ไม่ต้องยิงฐานข้อมูลซ้ำ)
  const [msgWindow, setMsgWindow] = useState(MSG_WINDOW_STEP);
  const listMergedKeyRef = useRef("");
  const [listEnd, setListEnd] = useState(false);          // true = โหลดแชทเก่าครบแล้ว
  const [loadingMore, setLoadingMore] = useState(false);
  const [searchingDb, setSearchingDb] = useState(false);
  const [searchMode, setSearchMode] = useState("chats");
  const [msgHits, setMsgHits] = useState(null);
  const [msgSearching, setMsgSearching] = useState(false);
  const [msgSearchError, setMsgSearchError] = useState("");
  const [highlightReason, setHighlightReason] = useState(null);   // "reply" = มาจากกดข้อความต้นทาง (ป้ายเหนือข้อความต่างจากรอบตอบช้า)
  const highlightAtRef = useRef(null);                    // ใช้กันไม่ให้ตัวเลื่อนลงล่างสุดมาแย่งจังหวะ
  const selRef = useRef(null);
  const [pageOptions, setPageOptions] = useState([]);      // เพจทั้งหมดที่เชื่อมได้
  const [pagePics, setPagePics] = useState({});            // รูปโปรไฟล์เพจ { page_id: url } — ดึงจาก cache กลาง (page-pictures) แทนโหลดตรงจาก graph ทีละรูป
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [pageSel, setPageSel] = useState({ mode: "multi", single: null, multi: [] });  // เลือกเพจเดียว/หลายเพจ
  const pageSelRef = useRef(pageSel);   // ให้ตัวเช็คแจ้งเตือน (ที่รันทุก 30 วิ) อ่านค่าล่าสุดได้โดยไม่ต้อง re-subscribe
  const commentSubscriptionCheckedRef = useRef(false); // กันทุกแท็บ/ทุกการ render สั่งสร้าง webhook + ไล่ดึง ads ซ้ำ
  const listSeqRef = useRef(0);   // เลขลำดับคำขอโหลดลิสต์ (กัน response เก่าทับใหม่)
  const listLoadRef = useRef(null); // รวมคำขอซ้ำที่ใช้ตัวกรองเดียวกัน ไม่ยิง Supabase ซ้อน
  const listRef = useRef(null);
  const latestListKeyRef = useRef("");
  const queuedListLoadRef = useRef(false);
  const listFilterRef = useRef(null); // Realtime ต้องอ่านตัวกรองล่าสุดโดยไม่ต้องสร้าง channel ใหม่
  const pageOptionsRef = useRef([]);
  const unreadRefreshTimerRef = useRef(null);
  // แชทที่เพิ่งเปิดอ่านในเครื่องนี้ (id → เวลาที่กดเข้าไปอ่าน)
  // poll ลิสต์ยิงทุก 10 วิ + ทุกครั้งที่โฟกัสหน้าจอ ถ้า query ออกไปก่อนที่การเขียน "อ่านแล้ว" จะลงฐานข้อมูล
  // response เก่าจะทับจุดแดงกลับมา — เก็บไว้กันเองฝั่งหน้าเว็บจนกว่าฐานข้อมูลจะยืนยัน
  const readMarksRef = useRef(new Map());
  const transcriptRefreshTimerRef = useRef(null);
  const focusRefreshAtRef = useRef(0);
  const syncGuardRef = useRef({ inFlight: new Map(), lastRun: new Map() });
  const openRequestRef = useRef({ seq: 0, controller: null });
  // แคชแชทที่โหลดแล้ว + โหลดล่วงหน้าตอนเอาเมาส์ชี้
  // ฐานข้อมูลตอบใน ~2.5ms เวลาที่เหลือคือ round-trip ไป Supabase ทั้งหมด
  // ชี้เมาส์ก่อนคลิกมักนำหน้าอยู่หลายร้อย ms จึงยิงล่วงหน้าได้ทัน กดแล้วขึ้นทันที
  // บทสนทนาใหญ่สุดในระบบแค่ 12KB จึงเก็บทั้งก้อนในหน่วยความจำได้สบาย
  const chatCacheRef = useRef(new Map());
  const prefetchTimerRef = useRef(null);
  const CHAT_CACHE_MS = 60 * 1000;   // สั้นพอที่จะไม่โชว์ของเก่า เพราะเปิดแล้วมี revalidate ตามหลังเสมอ

  function cacheChat(row) {
    if (!row?.id) return;
    const c = chatCacheRef.current;
    c.set(row.id, { at: Date.now(), row });
    if (c.size > 40) c.delete(c.keys().next().value);
  }
  function cachedChat(id) {
    const hit = chatCacheRef.current.get(id);
    if (!hit) return null;
    if (Date.now() - hit.at > CHAT_CACHE_MS) { chatCacheRef.current.delete(id); return null; }
    return hit.row;
  }
  // ชี้ค้างสั้นๆ ก่อนค่อยยิง — กันการกวาดเมาส์ผ่านลิสต์แล้วยิงรัวทุกแถว
  function prefetchChat(item) {
    if (!item?.id || cachedChat(item.id)) return;
    clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = setTimeout(async () => {
      if (cachedChat(item.id)) return;
      const { data } = await supabase.from("chat_customers").select(CHAT_OPEN_COLS).eq("id", item.id).maybeSingle();
      if (data) cacheChat(normalizeChatSource(data));
    }, 120);
  }
  function cancelPrefetch() { clearTimeout(prefetchTimerRef.current); }
  const adSourceCacheRef = useRef(new Map());
  const [labelMsg, setLabelMsg] = useState(null);   // ผลการส่งป้ายไป Meta {type: loading|ok|err, text}
  const [tagMsg, setTagMsg] = useState("");
  // สถานะซิงก์ป้ายขึ้น Meta ของห้องที่เปิดอยู่ — { id, state: saving|ok|error|unsupported, note }
  const [metaSync, setMetaSync] = useState(null);
  // ชื่อป้ายที่มีอยู่จริงในเพจบน Meta — เอามาเป็นตัวเลือกให้กด เพื่อให้ป้ายสองฝั่งใช้ชื่อชุดเดียวกัน
  const [metaLabelNames, setMetaLabelNames] = useState([]);
  // เปลี่ยนค่าทุกครั้งที่แผงข้อมูล (ป้ายลัด) เพิ่งส่งป้ายขึ้น Meta สำเร็จ — สั่งให้ MetaLabels ที่หัวแชทดึงป้ายใหม่ทันที
  const [metaLabelsRefreshToken, setMetaLabelsRefreshToken] = useState(0);
  // สถานะการส่ง "ระยะข้อมูลลูกค้า" ขึ้น Meta ของห้องที่เปิดอยู่
  const [stageSync, setStageSync] = useState(null);
  const metaLabelPageRef = useRef("");
  const [overdueAlert, setOverdueAlert] = useState(null);   // { count, pages: [ชื่อเพจ] } → โชว์ popup
  // แจ้งเตือนระดับระบบปฏิบัติการ (เด้งทับแอปอื่น) — บังคับเปิดเสมอ ผู้ใช้ปิดเองไม่ได้
  // เหลืออย่างเดียวที่ต้องให้ผู้ใช้กดคือ "อนุญาต" ตอนแรก เพราะเบราว์เซอร์บังคับว่าต้องมาจากการคลิกของผู้ใช้
  const [notifPerm, setNotifPerm] = useState(() => (typeof Notification !== "undefined" ? Notification.permission : "unsupported"));
  // iOS เปิดใน Safari (ยังไม่ได้เพิ่มหน้าจอโฮม) — Web Push ใช้ไม่ได้จนกว่าจะเปิดเป็น PWA
  const iosSafariNotStandalone = /iphone|ipad|ipod/i.test(navigator.userAgent) &&
    !(window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator.standalone === true);
  const notifiedRef = useRef({ ids: "", at: 0 });   // กันเด้งรัวซ้ำเรื่องเดิม
  const overdueCheckRef = useRef(null);   // เช็คแชทค้างอ่านทันที (หลังเปิดอ่าน — ไม่ต้องรอรอบ 30 วิ ป้าย/🔴 บนแท็บค้าง)

  // เสียงเตือนสั้นๆ (สร้างด้วย WebAudio ไม่ต้องมีไฟล์เสียง) — ต้องเคยคลิกในหน้าเว็บมาก่อนเบราว์เซอร์ถึงยอมเล่น
  function playPing() {
    if (!alertSound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const beep = (startAt, freq) => {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = "sine"; osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + startAt);
        gain.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + startAt + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startAt + 0.28);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(ctx.currentTime + startAt); osc.stop(ctx.currentTime + startAt + 0.3);
      };
      beep(0, 880); beep(0.32, 1170);   // ตี๊ด-ต๊าด
      setTimeout(() => ctx.close().catch(() => {}), 1500);
    } catch { /* เล่นเสียงไม่ได้ก็ข้าม */ }
  }

  // ขออนุญาตแจ้งเตือน — ต้องเรียกจากการคลิกของผู้ใช้เท่านั้น (เบราว์เซอร์บังคับ)
  async function askNotifPermission() {
    // iOS: Web Push ใช้ได้เฉพาะใน PWA (เพิ่มหน้าจอโฮม) — Safari ปกติไม่มี Notification API
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isStandalone = window.matchMedia?.("(display-mode: standalone)")?.matches || window.navigator.standalone === true;
    if (typeof Notification === "undefined") {
      if (isIOS && !isStandalone) {
        alert("บน iPhone/iPad ต้องเปิดแอปจากไอคอนหน้าจอโฮมก่อน แจ้งเตือนถึงจะใช้ได้\n\nวิธีเพิ่ม: กดปุ่มแชร์ ⬆️ ด้านล่าง → เลื่อนหา \"เพิ่มไปยังหน้าจอโฮม\" → เปิดแอปจากไอคอนนั้น");
      } else {
        alert("เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน");
      }
      return;
    }
    if (Notification.permission === "denied") {
      alert("การแจ้งเตือนถูกบล็อกไว้\n\nเปิดใหม่ได้ที่: กดไอคอนแม่กุญแจ 🔒 ข้างช่อง URL → การแจ้งเตือน → อนุญาต\nแล้วรีเฟรชหน้านี้");
      return;
    }
    const p = await Notification.requestPermission();
    setNotifPerm(p);
    if (p === "granted") {
      playPing();
      new Notification("เปิดแจ้งเตือนแล้ว ✅", { body: "จะเด้งเตือนแม้สลับไปแอปอื่น", tag: "test" });
      subscribePush();   // สมัคร Web Push ด้วย — เตือนได้แม้ปิดแท็บ (PWA)
    }
  }

  // ทดสอบส่ง push หาตัวเอง — บอกชัดว่าติดชั้นไหน (VAPID / subscription / delivery)
  const [pushTesting, setPushTesting] = useState(false);
  const [pushTestMsg, setPushTestMsg] = useState("");
  async function testPush() {
    setPushTesting(true); setPushTestMsg("");
    try {
      await subscribePush(true);   // เผื่อยังไม่เคย subscribe บนเครื่องนี้ ให้สมัครก่อน (โยน error ให้เห็นสาเหตุ)
      const { data, error } = await supabase.functions.invoke("send-push", { body: { action: "test" } });
      if (error) { setPushTestMsg("✗ เรียกฟังก์ชันไม่ได้: " + (await readFunctionErrorMessage(error))); return; }
      if (!data?.ok) { setPushTestMsg("✗ " + (data?.error || (data?.errors?.[0]) || "ส่งไม่สำเร็จ")); return; }
      setPushTestMsg(`✓ ส่งแล้ว ${data.sent}/${data.total} เครื่อง — รอสักครู่ควรเห็นแจ้งเตือนเด้ง`);
    } catch (e) { setPushTestMsg("✗ " + (e?.message || e)); }
    finally { setPushTesting(false); setTimeout(() => setPushTestMsg(""), 15000); }
  }

  // ตรวจระบบแจ้งเตือน (admin) — ชี้ชั้นที่ติด
  const [pushDiag, setPushDiag] = useState(null);
  async function runPushDiag() {
    setPushDiag("loading");
    const { data, error } = await supabase.functions.invoke("send-push", { body: { action: "diag" } });
    if (error || !data?.ok) { setPushDiag(null); alert("ตรวจไม่สำเร็จ: " + (data?.error || (error ? await readFunctionErrorMessage(error) : ""))); return; }
    setPushDiag(data);
  }

  // ---- Web Push: สมัครรับแจ้งเตือนแม้ปิดแท็บแอป (ต้องมี service worker + VAPID) ----
  // throwErr = true → โยน error ออกไปให้ปุ่มทดสอบแสดงสาเหตุ (ปกติเรียกแบบเงียบตอนเปิดแอป)
  async function subscribePush(throwErr = false) {
    try {
      if (location.protocol !== "https:") throw new Error("ต้องเปิดผ่าน https (Web Push ใช้บน http/localhost ไม่ได้)");
      if (!("serviceWorker" in navigator)) throw new Error("เบราว์เซอร์นี้ไม่รองรับ Service Worker");
      if (!("PushManager" in window)) throw new Error("เบราว์เซอร์นี้ไม่รองรับ Push (iOS ต้องเพิ่มเป็นแอปหน้าจอโฮมก่อน)");
      // ผ่าน serviceWorkerReady ไม่ใช่ navigator.serviceWorker.ready ตรง ๆ — ตัวนั้นค้างรอตลอดกาล
      // ถ้า SW ยังไม่ติดตั้ง ทำให้ปุ่มหมุนเงียบ ๆ โดยไม่บอกสาเหตุ
      const reg = await serviceWorkerReady();
      const { data: vk } = await supabase.functions.invoke("send-push", { body: { action: "vapid_public" } });
      if (!vk?.ok || !vk.key) throw new Error("backend ยังไม่มี VAPID public key (ตั้ง secret + deploy send-push แล้วหรือยัง)");
      // แปลง base64url → Uint8Array
      const b64 = vk.key.replace(/-/g, "+").replace(/_/g, "/").padEnd(vk.key.length + (4 - (vk.key.length % 4)) % 4, "=");
      const appKey = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      // ส่ง config ให้ SW เก็บไว้ต่ออายุ push เอง (pushsubscriptionchange) ตอนแอปปิด
      try { reg.active?.postMessage({ type: "push-config", url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY, vapidKey: vk.key }); } catch { /* ไม่กระทบการ subscribe */ }
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
      // ขอบเขต push = "เพจที่เลือกดู" (ตรงกับการแจ้งเตือนในแอป) — ไม่เลือกเจาะจงค่อย fallback เป็นเพจที่ตั้งให้เตือน, ไม่มีเลย = ทุกเพจที่มีสิทธิ์
      const viewing = pageSel.mode === "single" ? (pageSel.single ? [pageSel.single] : []) : (pageSel.multi || []);
      const pushScope = viewing.length ? viewing : (Array.isArray(alertPages) && alertPages.length ? alertPages : []);
      const { data: sr, error: se } = await supabase.functions.invoke("send-push", { body: { action: "subscribe", subscription: sub.toJSON(), pages: pushScope, notify_new: alertNew !== false, device_id: getDeviceId() } });
      if (se || !sr?.ok) throw new Error("บันทึก subscription ไม่สำเร็จ: " + (sr?.error || (se ? await readFunctionErrorMessage(se) : "")));
      return true;
    } catch (e) {
      console.warn("push subscribe failed", e);
      if (throwErr) throw e;
      return false;
    }
  }
  // สมัคร push อัตโนมัติถ้าเคยอนุญาตไว้แล้ว + re-subscribe เมื่อเปลี่ยนเพจที่เลือก
  // (สำคัญ: server ยิง push ตาม sub.pages ที่เก็บไว้ → ต้องอัปเดตทุกครั้งที่ user เปลี่ยนเพจในหน้าตอบแชท
  //  ไม่งั้น push จะมาจากเพจอื่นที่ไม่ได้เลือก)
  useEffect(() => { if (alertAllowed && notifPerm === "granted") subscribePush(); /* eslint-disable-next-line */ },
    [alertAllowed, notifPerm, alertNew, pageSel.mode, pageSel.single, pageSel.multi.join(",")]);

  // ---- แจ้งเตือน "ข้อความใหม่ทันที" เมื่อลูกค้าทักเข้ามา (ต่างจาก "ค้างอ่านเกิน X นาที") ----
  const instantSeenRef = useRef({});   // กันเตือนซ้ำข้อความเดิม (คีย์ = chat id → เวลาข้อความล่าสุด)
  const instantNotifyRef = useRef(null);
  instantNotifyRef.current = (row) => {
    if (!alertAllowed) return;
    if (isCommentChat(row)) return;                     // ความคิดเห็นมีแท็บ/จุดแดงของตัวเอง ไม่ปนแจ้งเตือน Messenger
    if (!row?.unread) return;                          // อ่านแล้ว/ไม่ใช่ข้อความใหม่ = ไม่เตือน
    if (selRef.current?.id === row.id && (document.visibilityState === "visible" && document.hasFocus())) return; // เปิดแชทนี้ดูอยู่แล้ว
    // เพจอยู่ในขอบเขตที่ควรเตือนไหม (สิทธิ์ + เพจที่เลือกดู)
    const ps = pageSelRef.current;
    const viewing = ps.mode === "single" ? (ps.single ? [ps.single] : []) : (ps.multi || []);
    if (allowedPages && !isLinePage(row.page_id) && !allowedPages.includes(row.page_id)) return;
    if (viewing.length && !offPagePicker(row.page_id) && !viewing.includes(row.page_id)) return;
    if (!viewing.length && alertPages.length && !alertPages.includes(row.page_id)) return;
    // กันเตือนซ้ำ: ข้อความล่าสุดของแชทนี้เตือนไปแล้ว
    const key = String(row.id);
    const stamp = String(row.last_message_at || "");
    if (instantSeenRef.current[key] === stamp) return;
    instantSeenRef.current[key] = stamp;

    const away = document.visibilityState !== "visible" || !document.hasFocus();
    const name = row.customer_name || "ลูกค้า";
    const text = (row.last_user_text || "ส่งข้อความใหม่").slice(0, 80);
    if (away && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        const n = new Notification(`💬 ${name}${row.page_name ? ` · ${row.page_name}` : ""}`, {
          body: text, tag: `newmsg-${row.id}`, renotify: true, icon: "/icon-192.png",
        });
        n.onclick = () => { window.focus(); openChat({ id: row.id, customer_name: row.customer_name, page_id: row.page_id }); n.close(); };
      } catch { /* บางเบราว์เซอร์บล็อก */ }
    }
    playPing();
  };

  // ยิงแจ้งเตือนระบบ (เด้งทับแอปอื่น) — เรียกจากตัวเช็คด้านล่าง
  function fireOsNotification(count, pageNames) {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      const n = new Notification(`🔴 มี ${count} แชทค้างอ่านเกิน ${alertMin} นาที`, {
        body: pageNames.length ? `เพจ: ${pageNames.join(", ")}\nคลิกเพื่อเปิดกล่องข้อความ` : "คลิกเพื่อเปิดกล่องข้อความ",
        tag: "overdue-chat",        // ใช้ tag เดิม = แทนที่อันเก่า ไม่กองซ้อนกันเต็มจอ
        renotify: true,
        requireInteraction: true,   // ค้างบนจอจนกว่าจะกด (ไม่หายเองใน 5 วิ) — ใกล้เคียง "กล่องทับแอปอื่น" ที่สุด
      });
      n.onclick = () => { window.focus(); setListTab("everything"); n.close(); };
    } catch { /* บางเบราว์เซอร์บล็อก constructor ตรงๆ */ }
  }
  // เช็คจาก DB ตรงทุก 30 วิ (ไม่ผูกกับฟิลเตอร์หน้าจอ): แชท "ยังไม่อ่าน" ค้างเกินเกณฑ์ ในเพจที่เลือกเตือน
  useEffect(() => {
    if (!alertAllowed) { setOverdueAlert(null); document.title = "Besight"; return; }
    let stop = false;
    async function check() {
      const cutoff = new Date(Date.now() - alertMin * 60 * 1000).toISOString();
      let q = supabase.from("chat_customers")
        .select("id, page_id, page_name")
        // Messenger รุ่นเก่าบางแถวมี source=NULL; รวมเงื่อนไขไว้ใน OR เดียว
        // เพราะการต่อ .neq("source", "line") จะแอบตัด NULL ทิ้งตามกฎ SQL
        .eq("unread", true).not("id", "like", "fbc_%").or("source.is.null,and(source.neq.comment,source.neq.line,source.neq.telegram)").lte("last_message_at", cutoff).order("last_message_at", { ascending: true }).limit(100);
      // ข้อ 5: เตือนเฉพาะเพจที่ "user เลือกดูอยู่ในหน้าตอบแชท" ตอนนี้
      //   - เลือกเพจเดียว/หลายเพจ = เตือนเฉพาะเพจนั้น
      //   - ดูทุกเพจ = เตือนตามที่แอดมินตั้งให้ (alertPages) ไม่งั้นทุกเพจที่เข้าถึงได้
      const ps = pageSelRef.current;
      const viewing = ps.mode === "single" ? (ps.single ? [ps.single] : []) : (ps.multi || []);
      let pageScope;
      if (viewing.length) pageScope = viewing.filter((p) => !allowedPages || allowedPages.includes(p));
      else pageScope = alertPages.length ? alertPages.filter((p) => !allowedPages || allowedPages.includes(p)) : allowedPages;
      if (pageScope && pageScope.length === 0) {
        if (!stop) { setOverdueAlert(null); document.title = "Besight"; }
        return;
      }
      if (pageScope) q = q.in("page_id", pageScope);
      const { data } = await q;
      if (stop) return;
      const rows = data || [];
      if (rows.length) {
        const pageNames = [...new Set(rows.map((r) => r.page_name || r.page_id))].slice(0, 4);
        // เก็บ page_id ไว้ด้วย — ใช้ตอนกด "ดูเลย" เพื่อสลับตัวกรองเพจไปยังเพจที่มีแชทค้าง
        // (เดิมกดแล้วไม่เห็นอะไร ถ้าแชทค้างอยู่คนละเพจกับที่กำลังเปิดดู)
        const pageIds = [...new Set(rows.map((r) => r.page_id).filter(Boolean))];
        // แชทค้างเหล่านี้อยู่นอกเพจที่กำลังกรองดูอยู่ไหม (ใช้ ref กันต้อง re-subscribe ทุกครั้งที่เปลี่ยนเพจ)
        const ps = pageSelRef.current;
        const viewing = ps.mode === "single" ? (ps.single ? [ps.single] : []) : (ps.multi || []);
        const outOfView = viewing.length > 0 && !pageIds.some((id) => viewing.includes(id));
        // ids เรียงค้างนานสุดก่อน — ปุ่ม "ดูเลย" เปิดห้องแรกให้เลย
        setOverdueAlert({ count: rows.length, pages: pageNames, pageIds, outOfView, ids: rows.map((r) => r.id) });
        document.title = `🔴 (${rows.length}) แชทค้างอ่านเกิน ${alertMin} นาที`;
        // ---- แจ้งเตือนระดับ OS: เด้งทับแอปอื่นเมื่อพนักงานไม่ได้อยู่ที่หน้านี้ ----
        // เงื่อนไขกันรำคาญ: เด้งเมื่อ (ก) มีแชทค้างรายใหม่ หรือ (ข) ยังค้างเหมือนเดิมแต่ผ่านไปแล้ว 5 นาที
        const idsKey = rows.map((r) => r.id).sort().join(",");
        const prev = notifiedRef.current;
        const isNew = idsKey !== prev.ids;
        const isStale = Date.now() - prev.at > 5 * 60 * 1000;
        const away = document.visibilityState !== "visible" || !document.hasFocus();
        if ((isNew || isStale) && away) {
          notifiedRef.current = { ids: idsKey, at: Date.now() };
          fireOsNotification(rows.length, pageNames);
          playPing();
        } else if (isNew) {
          // อยู่หน้านี้อยู่แล้ว เห็น popup ในแอป — เตือนแค่เสียง ไม่ต้องเด้งซ้อน
          notifiedRef.current = { ids: idsKey, at: Date.now() };
          playPing();
        }
      } else {
        setOverdueAlert(null);
        document.title = "Besight";
        notifiedRef.current = { ids: "", at: 0 };   // เคลียร์หมดแล้ว → รอบหน้าถือเป็นเรื่องใหม่
      }
    }
    check();
    overdueCheckRef.current = check;
    const iv = setInterval(check, 30 * 1000);
    return () => { stop = true; clearInterval(iv); overdueCheckRef.current = null; document.title = "Besight"; };
  }, [alertAllowed, alertMin, alertPages.join(","), allowedPages ? allowedPages.join(",") : "", pageSel.mode, pageSel.single, pageSel.multi.join(",")]);
  const [infoOpen, setInfoOpen] = useState(false);         // มือถือ: ขยายรายละเอียดแอด
  // โหมดของพื้นที่ใต้ห้องแชท — เดิมมีแค่กล่องพิมพ์ ส่วนเช็คไอดีเทรดกับกรอกข้อมูลลูกค้า
  // อยู่แผงขวาสุดซึ่งจอแคบมองไม่เห็น ต้องเลื่อนไปมา · ย้ายมาสลับตรงนี้ให้จบในที่เดียว
  // "reply" คือค่าเริ่มต้นเสมอ เพราะงานหลักคือตอบแชท ไม่ใช่กรอกข้อมูล
  const [composeMode, setComposeMode] = useState("reply");
  // แท็บนี้มีไว้สำหรับจอที่ "ไม่มีแผงขวา" เท่านั้น — มือถือกับแท็บเล็ต
  // บนคอม (≥1024px) แผงข้อมูลลูกค้าอยู่ทางขวาอยู่แล้ว ถ้ามีแท็บอีกจะซ้ำซ้อนและกินที่กล่องพิมพ์
  // ต้องผูกกับความกว้างจริง ไม่ใช่ซ่อนด้วย CSS เฉยๆ ไม่งั้นย่อจอตอนอยู่โหมดข้อมูลลูกค้า
  // แล้วขยายกลับ จะเหลือแต่ที่ว่างเพราะกล่องพิมพ์ถูกเงื่อนไขซ่อนอยู่
  const [hasSidePanel, setHasSidePanel] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.("(min-width: 1024px)");
    if (!mq) return;
    const sync = () => setHasSidePanel(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  // จอที่มีแผงขวาแล้ว บังคับกลับโหมดตอบเสมอ
  const activeComposeRaw = hasSidePanel ? "reply" : composeMode;
  // ปุ่ม "เพิ่มสิทธิ์" (อินดิเคเตอร์) แยกจากฟอร์มข้อมูลลูกค้า วางแบบเดียวกับ "เช็คไอดีเทรด" (14 ธ.ค. 69)
  //   เห็นเฉพาะคนที่ใช้ฟีเจอร์ TV ได้ (แอดมินขึ้นไป หรือ owner ปล่อยแล้ว — ตรงกับใน CustomerDataForm)
  const [tvGrantOn, setTvGrantOn] = useState(false);
  useEffect(() => {
    let stop = false;
    (async () => {
      const { data: u } = await supabase.auth.getUser();
      const email = u?.user?.email;
      const [{ data: p }, { data: tf }] = await Promise.all([
        email ? supabase.from("user_permissions").select("role").eq("email", email).maybeSingle() : Promise.resolve({ data: null }),
        supabase.from("settings").select("value").eq("key", "tv_features").maybeSingle(),
      ]);
      if (!stop) setTvGrantOn(hasFullData(p?.role) || tf?.value?.released === true);
    })().catch(() => {});
    return () => { stop = true; };
  }, []);
  // โน้ต/แท็ก/สรุปบทสนทนา — เก็บ draft ของโน้ตแยกจาก selected เพราะพิมพ์แล้วค่อย save ตอน blur
  const [notesDraft, setNotesDraft] = useState("");
  const [notesSaving, setNotesSaving] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [summarizing, setSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState("");
  useEffect(() => { setNotesDraft(selected?.notes || ""); setSummaryError(""); }, [selected?.id]);
  // รูปเพจ: ใช้ URL fbcdn ตรงเพจจาก cache กลางก่อน (เสถียร/ตรงเพจ) — ถ้ายังไม่มีค่อย fallback graph endpoint เดิม
  const pagePic = (id) => pagePics[id] || `https://graph.facebook.com/${id}/picture?type=square&width=96&height=96`;
  async function savePageSel(next) {
    setPageSel(next);
    // เก็บ "รายคน" (คีย์ผูกอีเมล) — ไม่ใช้คีย์กลางร่วมกัน กันพนักงานทับตัวเลือกของ admin และกลับกัน
    const { data: u } = await supabase.auth.getUser();
    const key = u?.user?.email ? `inbox_page_filter:${u.user.email}` : "inbox_page_filter";
    const { error } = await supabase.from("settings").upsert({ key, value: next, updated_at: new Date().toISOString() });
    if (error) { setSendMsg("บันทึกเพจที่เลือกไม่สำเร็จ: " + error.message); return; }
    // ซิงก์ scope ฝั่ง Meta + แผนที่ post→ad; webhook ยังตรวจ scope ซ้ำอีกชั้นก่อนบันทึก
    const { data: sync, error: syncErr } = await supabase.functions.invoke("subscribe-webhook", { body: { action: "sync_comments", force: true } });
    if (syncErr || !sync?.ok) setSendMsg("บันทึกเพจแล้ว แต่เปิดรับคอมเมนต์ไม่สำเร็จ: " + (sync?.error || syncErr?.message || ""));
    else setSendMsg(`เปิดรับคอมเมนต์ Ads แบบเรียลไทม์ ${sync.selected_comment_pages?.length || 0} เพจแล้ว ✓`);
  }
  // การ์ด "มาจากแอด" — ใช้ตัวเดียวกันทั้งเลย์เอาต์มือถือและจอใหญ่
  // from_referral = ข้อมูลที่ Meta แถมมาตอนลูกค้ากดแอด (ชื่อแอด + รูป) ใช้เมื่ออ่านจาก Graph ไม่ได้
  // เพราะ token ไม่มีสิทธิ์บัญชีโฆษณานั้น — มีแค่ชื่อแอดกับรูป ไม่มีแคมเปญ/ชุดโฆษณา จึงไม่ต้องโชว์ "-" ให้เข้าใจผิด
  const renderAd = (ad) => (
    <div key={ad.ad_id} className="rounded-lg border border-night-border overflow-hidden bg-night-surface2/50">
      {ad.media_url && (ad.media_type === "video"
        ? <video src={ad.media_url} poster={ad.thumb_url || undefined} controls className="w-full max-h-40 object-cover bg-black" />
        : <img src={ad.media_url} alt="" className="w-full max-h-40 object-cover" loading="lazy"
            onError={(e) => { e.currentTarget.style.display = "none"; }} />)}
      <div className="p-2 space-y-0.5">
        {ad.error ? <div className="text-[11px] text-night-ink-3">โหลดรายละเอียดแอดไม่ได้ — แอดอาจถูกลบ หรือไม่มีสิทธิ์เข้าถึงบัญชีโฆษณานี้</div> : ad.from_referral ? (<>
          <div className="text-[11px] text-night-ink-2">โฆษณา: <span className="text-night-ink">{ad.name || "-"}</span></div>
          <div className="text-[10px] text-night-ink-3">ข้อมูลจากตอนลูกค้ากดแอด · ยังไม่มีสิทธิ์อ่านบัญชีโฆษณานี้ จึงไม่มีชื่อแคมเปญ/ชุดโฆษณา</div>
        </>) : (<>
          <div className="text-[11px] text-night-ink-2">แคมเปญ: <span className="text-night-ink">{ad.campaign_name || "-"}</span></div>
          <div className="text-[11px] text-night-ink-2">ชุดโฆษณา: <span className="text-night-ink">{ad.adset_name || "-"}</span></div>
          <div className="text-[11px] text-night-ink-2">โฆษณา: <span className="text-night-ink">{ad.name || "-"}</span></div>
        </>)}
        <div className="text-[10px] text-night-ink-3 break-all">ad_id: {ad.ad_id}</div>
      </div>
    </div>
  );
  // ภาษาที่เลือกส่งได้เอง (กัน AI ตรวจภาษาลูกค้าผิด) — value = ชื่อภาษาอังกฤษที่ backend/AI เข้าใจ
  // ครอบคลุมภาษาหลักของโลกตามที่แพลตฟอร์มยอดนิยมรองรับ
  const LANG_OPTIONS = [
    ["auto", "อัตโนมัติ (ตามภาษาหัวแชท)"],
    // ภาษาหลักที่ทีมใช้บ่อย — เรียงตามลำดับงานจริงที่แอดมินกำหนด
    ["English", "อังกฤษ"], ["Thai", "ไทย"], ["Tagalog", "ฟิลิปปินส์ (Tagalog)"],
    ["Bahasa Malaysia", "มาเลเซีย"], ["Bahasa Indonesia", "อินโดนีเซีย"], ["Vietnamese", "เวียดนาม"],
    ["Korean", "เกาหลี"], ["Lao", "ลาว"], ["Chinese (Simplified)", "จีน"], ["Japanese", "ญี่ปุ่น"],
    ["Chinese (Traditional)", "ไต้หวัน (จีนตัวเต็ม)"], ["Hindi", "อินเดีย (ฮินดี)"],
    // ภาษาอื่นเรียงโดยประมาณตามจำนวนผู้ใช้และความถี่ในงานบริการลูกค้าทั่วโลก
    ["Spanish", "สเปน"], ["Arabic", "อาหรับ"], ["Portuguese", "โปรตุเกส"], ["French", "ฝรั่งเศส"],
    ["German", "เยอรมัน"], ["Russian", "รัสเซีย"], ["Bengali", "เบงกาลี"], ["Urdu", "อูรดู"],
    ["Turkish", "ตุรกี"], ["Italian", "อิตาลี"], ["Burmese", "พม่า"], ["Khmer", "เขมร (กัมพูชา)"],
    ["Tamil", "ทมิฬ"], ["Telugu", "เตลูกู"], ["Punjabi", "ปัญจาบ"], ["Persian (Farsi)", "เปอร์เซีย (ฟาร์ซี)"],
    ["Dutch", "ดัตช์"], ["Polish", "โปแลนด์"], ["Ukrainian", "ยูเครน"], ["Romanian", "โรมาเนีย"],
    ["Greek", "กรีก"], ["Czech", "เช็ก"], ["Swedish", "สวีเดน"], ["Danish", "เดนมาร์ก"],
    ["Norwegian", "นอร์เวย์"], ["Finnish", "ฟินแลนด์"], ["Hungarian", "ฮังการี"], ["Nepali", "เนปาล"],
    ["Sinhala", "สิงหล"], ["Hebrew", "ฮีบรู"], ["Swahili", "สวาฮีลี"],
  ];
  // ธง + ตัวย่อประเทศของภาษาที่ส่ง — ปุ่มภาษาบนมือถือ (เหนือปุ่มส่ง · owner 16 ธ.ค. 69)
  const LANG_COUNTRY = {
    English: "GB", Thai: "TH", Tagalog: "PH", "Bahasa Malaysia": "MY", "Bahasa Indonesia": "ID", Vietnamese: "VN",
    Korean: "KR", Lao: "LA", "Chinese (Simplified)": "CN", Japanese: "JP", "Chinese (Traditional)": "TW", Hindi: "IN",
    Spanish: "ES", Arabic: "SA", Portuguese: "PT", French: "FR", German: "DE", Russian: "RU", Bengali: "BD", Urdu: "PK",
    Turkish: "TR", Italian: "IT", Burmese: "MM", Khmer: "KH", Tamil: "IN", Telugu: "IN", Punjabi: "IN", "Persian (Farsi)": "IR",
    Dutch: "NL", Polish: "PL", Ukrainian: "UA", Romanian: "RO", Greek: "GR", Czech: "CZ", Swedish: "SE", Danish: "DK",
    Norwegian: "NO", Finnish: "FI", Hungarian: "HU", Nepali: "NP", Sinhala: "LK", Hebrew: "IL", Swahili: "KE",
  };
  const flagOf = (cc) => String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
  const initial = (n) => (String(n || "?").trim()[0] || "?").toUpperCase();
  const [myEmail, setMyEmail] = useState("");
  const fmtMsgTime = (t) => { try { return new Date(t).toLocaleString("th-TH", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };

  function recordInboxLatency(stage, row, extra = {}) {
    if (!row?.id || typeof window === "undefined") return;
    const now = Date.now();
    const dbAt = Date.parse(row.updated_at || row.synced_at || "");
    const transcript = Array.isArray(row.transcript) ? row.transcript : [];
    const messageAt = Date.parse(transcript[transcript.length - 1]?.at || row.last_message_at || "");
    const sample = {
      stage,
      chat_id: row.id,
      page_id: row.page_id || null,
      measured_at: new Date(now).toISOString(),
      meta_to_db_ms: Number.isFinite(messageAt) && Number.isFinite(dbAt) ? Math.max(0, dbAt - messageAt) : null,
      db_to_ui_ms: Number.isFinite(dbAt) ? Math.max(0, now - dbAt) : null,
      ...extra,
    };
    const history = Array.isArray(window.__CHAT_LATENCY__) ? window.__CHAT_LATENCY__ : [];
    window.__CHAT_LATENCY__ = [...history.slice(-99), sample];
    if (process.env.NODE_ENV === "development") console.debug("[chat-latency]", sample);
  }

  function currentPageIds({ includeAll = false } = {}) {
    const ps = pageSelRef.current;
    const explicit = ps.mode === "single" ? (ps.single ? [ps.single] : []) : (ps.multi || []);
    const permitted = (ids) => ids.filter((id) => !allowedPages || allowedPages.includes(id));
    if (explicit.length || !includeAll) return permitted(explicit);
    if (allowedPages) return [...allowedPages];
    return permitted((pageOptionsRef.current || []).map((page) => page.id));
  }

  function rowMatchesCurrentList(row) {
    if (!row?.id) return false;
    const filters = listFilterRef.current;
    if (!filters) return false;
    const isBlocked = !!row.blocked_at;
    if (isBlocked !== filters.showBlocked) return false;
    if (allowedPages && !isLinePage(row.page_id) && !allowedPages.includes(String(row.page_id || ""))) return false;
    const selectedPages = currentPageIds();
    // แท็บ "ทั้งหมด" ต้องรวมทุกเพจที่ผู้ใช้มีสิทธิ์ ไม่ถูก page selector ของเพจแรกบังแชทช่องทางอื่น
    if (filters.listTab !== "everything" && !offPagePicker(row.page_id) && selectedPages.length && !selectedPages.includes(String(row.page_id || ""))) return false;
    if (filters.listTab === "comments") return isCommentChat(row);
    if (filters.listTab === "line") return row.source === "line" && INBOX_LINE_OA_ENABLED;
    if (filters.listTab === "telegram") return row.source === "telegram";
    if (filters.listTab === "instagram") return row.source === "instagram" && INBOX_INSTAGRAM_ENABLED;
    if (filters.listTab === "everything") return INBOX_COMMENTS_ENABLED || !isCommentChat(row);
    // แท็บ Messenger = เฉพาะ Messenger จริงๆ ต้องกัน instagram ออกด้วย ไม่งั้น IG จะโผล่ผิดช่อง
    return !isCommentChat(row) && row.source !== "line" && row.source !== "instagram" && row.source !== "telegram";
  }

  function scheduleUnreadRefresh(delay = 500) {
    clearTimeout(unreadRefreshTimerRef.current);
    unreadRefreshTimerRef.current = setTimeout(() => {
      void Promise.allSettled([
        updateAppBadge(),
        loadCommentUnreadCount(),
        loadMessengerUnreadCount(),
        ...(INBOX_LINE_OA_ENABLED ? [loadLineUnreadCount()] : []),
        ...(INBOX_INSTAGRAM_ENABLED ? [loadInstagramUnreadCount()] : []),
        loadTelegramUnreadCount(),
      ]);
    }, delay);
  }

  async function runGuardedSync(name, key, cooldownMs, task) {
    const guard = syncGuardRef.current;
    const jobKey = `${name}:${key || "all"}`;
    if (guard.inFlight.has(jobKey)) return guard.inFlight.get(jobKey);
    if (Date.now() - (guard.lastRun.get(jobKey) || 0) < cooldownMs) return null;
    guard.lastRun.set(jobKey, Date.now());
    const promise = Promise.resolve().then(task).finally(() => guard.inFlight.delete(jobKey));
    guard.inFlight.set(jobKey, promise);
    return promise;
  }

  async function loadSavedReplies(pageId, openSeq = openRequestRef.current.seq) {
    setSavedErr("");
    // เดิมตัดแชท LINE ทิ้งตรงนี้ ทำให้ไลน์ใช้คลังข้อความไม่ได้เลย
    // แต่ฟังก์ชันนี้อ่านจากตาราง saved_replies ตรงๆ ไม่ได้พึ่ง Meta API จึงใช้กับ LINE ได้เหมือนกัน
    // (page_id ของไลน์คือ "line:<id ของ OA>" ใช้เป็นคีย์แยกรายบัญชีได้ตามปกติ)
    const cacheKey = String(pageId || "__global__");
    const cached = savedCacheRef.current[cacheKey];
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) {
      if (openSeq === openRequestRef.current.seq) setSavedReplies(cached.items);
      return;
    }
    const orFilter = pageId ? `page_id.is.null,page_id.eq.${pageId}` : "page_id.is.null";
    const [{ data, error }, { data: pageBrands }] = await Promise.all([
      supabase.from("saved_replies").select("*").or(orFilter).order("sort").order("created_at"),
      pageId ? supabase.from("tv_brands").select("id, pages").eq("active", true) : Promise.resolve({ data: [] }),
    ]);
    if (openSeq !== openRequestRef.current.seq) return;
    if (error) { setSavedErr(error.message); setSavedReplies([]); return; }
    const brandIds = new Set((pageBrands || []).filter((b) => Array.isArray(b.pages) && b.pages.map(String).includes(String(pageId))).map((b) => String(b.id)));
    // ข้อความที่มีคำทริกเกอร์ LINE เป็นสำเนาของข้อความที่ LINE ตอบอัตโนมัติไปแล้ว (มี --- / {ชื่อผู้ใช้} ไว้แสดงผล)
    // ไม่เอามาให้กดส่งซ้ำ — ส่งไปลูกค้าจะเห็นเครื่องหมายพวกนั้นตรง ๆ
    const items = (data || []).filter((r) => !(Array.isArray(r.line_triggers) && r.line_triggers.length)).filter((r) => !r.brand_id || brandIds.has(String(r.brand_id))).map((r) => ({
      id: r.id, title: r.title, message: r.message || "",
      // แถวเก่ามีแต่ image_url เดี่ยว แถวใหม่ใช้ image_urls — รวมเป็นรายการเดียวเสมอ
      images: Array.isArray(r.image_urls) && r.image_urls.length ? r.image_urls : (r.image_url ? [r.image_url] : []),
    }));
    savedCacheRef.current[cacheKey] = { at: Date.now(), items };
    setSavedReplies(items);
  }

  async function searchKnowledge(term = knowledgeQuery) {
    const text = String(term || "").trim();
    if (!selected?.page_id || text.length < 2) { setKnowledgeResults([]); return; }
    setKnowledgeLoading(true); setKnowledgeErr("");
    const { data, error } = await supabase.functions.invoke("knowledge-base", { body: { action: "search", page_id: selected.page_id, q: text } });
    setKnowledgeLoading(false);
    if (error || !data?.ok) { setKnowledgeErr(data?.error || error?.message || "ค้นหาไม่สำเร็จ"); setKnowledgeResults([]); return; }
    setKnowledgeResults(data.items || []);
  }

  // AI อ่านบทสนทนา + คำตอบที่แอดมินเคยใช้จริง แล้วร่างข้อความมาใส่ช่องพิมพ์ (ไม่ส่งเอง ต้องตรวจแล้วกดส่ง)
  //   force = "ร่างใหม่" (ไม่ใช้ร่างเดิมที่แคชไว้) · ร่างใหม่จะแทนร่างเดิมในช่องพิมพ์ ไม่ต่อท้ายซ้อน
  // auto = เรียกเองตอนเปิดห้องที่ลูกค้ารอตอบ: แค่โชว์ 3 แบบให้เลือก ไม่ใส่ช่องพิมพ์ ไม่ปิดแผงอื่น ไม่ย้ายโฟกัส
  // insert=false = โชว์ 3 แบบให้เลือกอย่างเดียว ไม่ใส่ช่องพิมพ์ให้ (ปุ่ม "ให้ AI ร่าง 3 แบบ" เหนือช่องพิมพ์)
  async function requestAiDraft(force = false, { auto = false, insert = !auto } = {}) {
    if (!selected?.id || aiDraft?.loading) return;
    const chatId = selected.id;
    const prevReply = aiDraft?.chatId === chatId ? aiDraft.reply : null;
    setAiDraft({ loading: true, chatId, auto });
    if (!auto) { setSavedOpen(false); setKnowledgeOpen(false); }
    // กันปุ่มหมุนค้าง: เซิร์ฟเวอร์ลองใหม่เองได้ราว 60 วิ เกินกว่านั้นถือว่าล้ม
    const timeout = new Promise((resolve) => setTimeout(() => resolve({ data: { ok: false, error: "AI ใช้เวลานานเกินไป — ลองกดใหม่อีกครั้ง" } }), 70_000));
    const { data, error } = await Promise.race([supabase.functions.invoke("chat-ai-draft", { body: { id: chatId, force } }), timeout]);
    if (selRef.current?.id !== chatId) return;   // เปลี่ยนห้องไปแล้ว ทิ้งผล
    if (error || !data?.ok) {
      const detail = data?.error || (await error?.context?.json?.().catch(() => null))?.error;
      if (auto) { setAiDraft(null); return; }   // ร่างอัตโนมัติพลาด = เงียบไว้ ไม่ขึ้นกล่องแดงตอนแอดมินยังไม่ได้กดอะไร
      // FunctionsFetchError = ต่อเซิร์ฟเวอร์ไม่ได้ (เน็ตหลุด/ฟังก์ชันยังไม่ deploy) — ข้อความอังกฤษดิบไม่บอกว่าต้องทำอะไร
      setAiDraft({ error: detail || (error?.name === "FunctionsFetchError" ? "ติดต่อระบบ AI ไม่ได้ — เช็คอินเทอร์เน็ตแล้วกดอีกครั้ง" : error?.message) || "AI ร่างคำตอบไม่สำเร็จ", chatId });
      return;
    }
    // ฟังก์ชันรุ่นเก่า (ร่างแบบเดียว) ยังไม่มี options — ห่อให้เป็นรายการเดียวกัน UI จะได้ใช้การ์ดชุดเดียว
    const options = Array.isArray(data.options) && data.options.length ? data.options : [{ label: "ร่างจาก AI", reply: data.reply, confidence: data.confidence }];
    setAiDraft({ ...data, options, chatId, auto, picked: insert ? 0 : null });
    if (!insert) return;
    setReply((r) => {
      const cur = r.trim();
      if (!cur || (prevReply && cur === prevReply.trim())) return data.reply;   // ช่องว่าง หรือยังเป็นร่างเดิมที่ไม่ได้แก้ = แทนที่
      return `${cur}\n${data.reply}`;
    });
    setSendPreview(null);
    replyInputRef.current?.focus();
  }

  // แตะเลือกร่างแบบไหน = ใส่ช่องพิมพ์แทนร่างเดิม (ถ้าแอดมินพิมพ์เองไว้แล้ว ต่อท้ายให้ ไม่ลบของเขา)
  function pickAiOption(i) {
    const opt = aiDraft?.options?.[i];
    if (!opt) return;
    const prev = aiDraft.picked != null ? aiDraft.options[aiDraft.picked]?.reply : null;
    setReply((r) => {
      const cur = r.trim();
      if (!cur || (prev && cur === prev.trim())) return opt.reply;
      return `${cur}\n${opt.reply}`;
    });
    setAiDraft((d) => (d ? { ...d, picked: i, reply: opt.reply, confidence: opt.confidence } : d));
    setSendPreview(null);
    replyInputRef.current?.focus();
  }

  function openKnowledgeSearch() {
    const latest = [...(selected?.transcript || [])].reverse().find((m) => m?.w === "u" && String(m?.t || "").trim());
    const term = latest ? (thOf(latest) || latest.t) : "";
    setKnowledgeQuery(term); setKnowledgeOpen(true); setSavedOpen(false);
    if (String(term).trim().length >= 2) searchKnowledge(term);
  }

  // ตัวกรองลิสต์ชุดเดียวกันทั้ง poll (หน้าแรก), โหลดแชทเก่าเพิ่ม และค้นหาจากฐานข้อมูล
  function applyListFilters(query) {
    query = showBlocked ? query.not("blocked_at", "is", null) : query.is("blocked_at", null);
    // เมนู "ไม่สนใจ" แยกออกจากกล่องหลักคนละทาง — กล่องหลักต้องไม่เห็นคนที่ถูกมาร์ก
    // ไม่งั้นมาร์กแล้วยังเลื่อนเจออยู่ ซึ่งขัดกับจุดประสงค์ทั้งหมดของฟีเจอร์นี้
    query = showDropped
      ? query.not("not_interested_at", "is", null)
      : query.is("not_interested_at", null);
    if (listTab === "comments") query = query.or("source.eq.comment,id.like.fbc_%");
    else if (listTab === "line") query = query.eq("source", "line");
    else if (listTab === "telegram") query = query.eq("source", "telegram");
    else if (listTab === "instagram") query = query.eq("source", "instagram");
    // ปิดระบบความคิดเห็นแล้ว = แท็บ "ทั้งหมด" ต้องไม่มีคอมเมนต์เก่าโผล่ปนกับแชทด้วย
    // (แท็บความคิดเห็นถูกซ่อนไปแล้ว ถ้ายังโผล่ตรงนี้จะกดเข้าไปเจอห้องที่ตอบไม่ได้)
    else if (listTab === "everything") {
      if (!INBOX_COMMENTS_ENABLED) query = query.not("id", "like", "fbc_%").not("id", "like", "igc_%").or("source.is.null,source.neq.comment");
    }
    // แท็บ Messenger — เดิมกันออกแค่ comment กับ line ทำให้แชท Instagram หลุดมาปนอยู่ในนี้
    else query = query.not("id", "like", "fbc_%").or("source.is.null,and(source.neq.comment,source.neq.line,source.neq.instagram,source.neq.telegram)");
    if (unreadOnly) query = query.eq("unread", true);
    if (waitingOnly) query = query.eq("awaiting_reply", true);
    if (leadFilter) query = query.eq("lead_interest", leadFilter);

    if (isOwnTab(listTab)) {
      // ไม่กรองเพจเลย — LINE/Telegram ไม่ได้ผูกกับเพจ Facebook และ RLS คุมสิทธิ์ให้อยู่แล้ว
    } else if (listTab !== "everything") {
      if (pageSel.mode === "single" && pageSel.single) query = query.eq("page_id", pageSel.single);
      else if (pageSel.mode === "multi" && pageSel.multi.length) query = query.in("page_id", pageSel.multi);
      if (allowedPages) query = query.in("page_id", allowedPages);
    } else {
      // รวมทุกเพจ แต่ยังเคารพสิทธิ์เพจที่ผู้ใช้ได้รับ (บวกแชท LINE ที่ไม่ผูกกับเพจ)
      query = scopeToAllowedPages(query, allowedPages);
    }
    // แชท = BeSight เท่านั้น — ฐานข้อมูลมีแชทเพจอื่นหลุดเข้ามาบ้าง (เช่น Jr 1Shot) ไม่ให้โผล่ในลิสต์
    return query.in("page_id", chatPageIds());
  }

  async function loadList({ refreshAfterCurrent = false, lean = false } = {}) {
    // แท็บ "ทั้งหมด"/LINE ไม่ใช้ตัวเลือกเพจ (ดู applyListFilters) — ไม่นับในกุญแจ
    // ไม่งั้นตอนโหลดตัวเลือกเพจที่บันทึกไว้เสร็จ จะดึงลิสต์ 200 ห้องเดิมซ้ำอีกรอบ (~1.5 วิ)
    const usesPageSel = listTab !== "everything" && !isOwnTab(listTab);
    const key = JSON.stringify({
      listTab,
      showBlocked,
      showDropped,
      unreadOnly,
      waitingOnly,
      leadFilter,
      pageMode: usesPageSel ? pageSel.mode : null,
      pageSingle: usesPageSel ? pageSel.single || null : null,
      pageMulti: usesPageSel ? pageSel.multi || [] : [],
      allowedPages,
    });
    latestListKeyRef.current = key;

    // React effects, focus และ realtime อาจเรียกพร้อมกัน ให้ใช้ promise เดิมเมื่อเงื่อนไขเดียวกัน
    if (listLoadRef.current) {
      if (refreshAfterCurrent) queuedListLoadRef.current = true;
      if (listLoadRef.current.key === key) return listLoadRef.current.promise;
      queuedListLoadRef.current = true;
      return listLoadRef.current.promise;
    }

    const seq = ++listSeqRef.current;
    if (!lean) setLoadingList(true);   // lean poll (ทุก 10 วิ) = เงียบ ไม่โชว์สปินเนอร์/ไม่ยิง count
    setListError("");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    const promise = (async () => {
      try {
        // รอรู้ก่อนว่าคนนี้เห็นเพจเพิ่มเติมไหม (แคชไว้ ~0.1 วิ ครั้งแรกเท่านั้น) — ไม่งั้นต้องดึงลิสต์ 200 ห้องซ้ำอีกรอบ
        await loadChatPageAccess();
        let query = applyListFilters(supabase.from("chat_customers")
          .select(LIST_COLS)
          .order("last_message_at", { ascending: false }).limit(LIST_PAGE));

        const { data, error } = await query.abortSignal(controller.signal);
        if (error) throw error;
        if (seq !== listSeqRef.current || key !== latestListKeyRef.current) return;
        const top = (data || []).map((row) => applyReadMark(normalizeChatSource(row)));
        const sameKey = listMergedKeyRef.current === key;
        listMergedKeyRef.current = key;
        if (!sameKey) setListEnd(top.length < LIST_PAGE);
        // คงแชทเก่าที่เลื่อนโหลดมาแล้วไว้ท้ายลิสต์ — ดู lib/inbox/list.js
        setList((prev) => mergeTopPage(prev, top, { pageSize: LIST_PAGE, sameKey }));
        // นับ unread/badge (count query หลายตัว) — ข้ามในโหมด lean เพื่อให้ poll 10 วิ ยิงแค่ query ลิสต์ตัวเดียว
        if (!lean) {
          void Promise.allSettled([
            updateAppBadge(),
            loadCommentUnreadCount(),
            loadMessengerUnreadCount(),
            ...(INBOX_LINE_OA_ENABLED ? [loadLineUnreadCount()] : []),
        ...(INBOX_INSTAGRAM_ENABLED ? [loadInstagramUnreadCount()] : []),
            loadTelegramUnreadCount(),
          ]);
        }
      } catch (error) {
        if (seq === listSeqRef.current && key === latestListKeyRef.current) {
          setListError(error?.name === "AbortError" ? "ฐานข้อมูลตอบสนองเกิน 15 วินาที กรุณาลองใหม่" : (error?.message || "โหลดรายการแชทไม่สำเร็จ"));
        }
      } finally {
        clearTimeout(timeout);
        if (listLoadRef.current?.promise === promise) listLoadRef.current = null;
        if (seq === listSeqRef.current && !lean) setLoadingList(false);
        if (queuedListLoadRef.current || key !== latestListKeyRef.current) {
          queuedListLoadRef.current = false;
          queueMicrotask(() => loadRef.current());
        }
      }
    })();
    listLoadRef.current = { key, promise };
    return promise;
  }
  // เลื่อนลงสุดลิสต์ = โหลดแชทเก่าหน้าถัดไป (ต่อจากแถวสุดท้ายที่มีอยู่)
  async function loadOlderChats() {
    if (loadingMore || listEnd || !Array.isArray(list) || !list.length) return;
    const last = list[list.length - 1]?.last_message_at;
    if (!last) { setListEnd(true); return; }
    const key = listMergedKeyRef.current;
    setLoadingMore(true);
    const { data, error } = await applyListFilters(supabase.from("chat_customers").select(LIST_COLS)
      .lt("last_message_at", last).order("last_message_at", { ascending: false }).limit(LIST_PAGE));
    setLoadingMore(false);
    if (error || key !== listMergedKeyRef.current) return;   // เปลี่ยนตัวกรองระหว่างโหลด = ทิ้งผล
    const rows = (data || []).map((row) => applyReadMark(normalizeChatSource(row)));
    if (rows.length < LIST_PAGE) setListEnd(true);
    setList((prev) => appendUnique(prev, rows));
  }
  const loadMoreRef = useRef(null);
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) loadOlderChats(); }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  });

  // ค้นหา = ถามฐานข้อมูลด้วย ไม่ใช่แค่กรองแชทที่โหลดอยู่ในลิสต์ (ไม่งั้นหาลูกค้าเก่าไม่เจอ)
  // ผลที่เจอผนวกเข้าลิสต์ แล้วตัวกรองฝั่งหน้าเว็บด้านล่างจะคัดให้เหลือแค่ที่ตรงคำค้น
  useEffect(() => {
    const term = q.trim().replace(/[,()*%\\]/g, " ").trim();
    if (term.length < 2) { setSearchingDb(false); return; }
    let cancelled = false;
    setSearchingDb(true);
    const t = setTimeout(async () => {
      const like = `*${term}*`;
      const { data } = await applyListFilters(supabase.from("chat_customers").select(LIST_COLS)
        .or(`customer_name.ilike.${like},last_user_text.ilike.${like},last_reply_text.ilike.${like},country.ilike.${like},entry_ad_name.ilike.${like}`)
        .order("last_message_at", { ascending: false }).limit(100));
      if (cancelled) return;
      setSearchingDb(false);
      const rows = (data || []).map((row) => applyReadMark(normalizeChatSource(row)));
      if (!rows.length) return;
      setList((prev) => mergeSearchResults(prev, rows));
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, listTab, showBlocked, showDropped, unreadOnly, waitingOnly, leadFilter, pageSel.mode, pageSel.single, (pageSel.multi || []).join(",")]);

  // ค้นประวัติข้อความเมื่อผู้ใช้เลือกแท็บ "ข้อความ" เท่านั้น เพื่อลดภาระฐานข้อมูลระหว่างพิมพ์ค้นหาสมาชิก
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setMsgHits(null); setMsgSearching(false); setMsgSearchError(""); setSearchMode("chats"); return; }
    if (searchMode !== "messages") { setMsgHits(null); setMsgSearching(false); setMsgSearchError(""); return; }
    let cancelled = false;
    setMsgSearching(true); setMsgSearchError("");
    const timer = setTimeout(async () => {
      const pages = allowedPages?.length ? allowedPages.map(String) : null;
      const { data, error } = await supabase.rpc("search_chat_messages", { p_q: term, p_pages: pages, p_limit: 100 });
      if (cancelled) return;
      setMsgSearching(false);
      if (error) { setMsgHits([]); setMsgSearchError("ค้นหาข้อความไม่สำเร็จ กรุณาลองใหม่"); return; }
      setMsgHits(data || []);
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [q, searchMode, allowedPages]);

  function openMessageHit(hit) {
    highlightAtRef.current = hit.match_at || null;
    setHighlightAt(hit.match_at || null);
    setHighlightReason("search");
    openChat({ id: hit.id, customer_name: hit.customer_name, page_id: hit.page_id, page_name: hit.page_name, source: hit.source, profile_pic: hit.profile_pic });
  }

  async function loadMessengerUnreadCount() {
    const ps = pageSelRef.current;
    let mq = supabase.from("chat_customers").select("id", { count: "exact", head: true })
      .eq("unread", true).not("id", "like", "fbc_%").or("source.is.null,and(source.neq.comment,source.neq.line,source.neq.instagram,source.neq.telegram)");
    if (ps.mode === "single" && ps.single) mq = mq.eq("page_id", ps.single);
    else if (ps.mode === "multi" && ps.multi.length) mq = mq.in("page_id", ps.multi);
    if (allowedPages) mq = mq.in("page_id", allowedPages);
    const { count } = await mq;
    setMessengerUnreadCount(count || 0);
  }
  async function loadLineUnreadCount() {
    const lq = supabase.from("chat_customers").select("id", { count: "exact", head: true }).eq("source", "line").eq("unread", true);
    const { count } = await lq; setLineUnreadCount(count || 0);   // LINE เปิดให้ทุกคนที่เข้าหน้าตอบแชท
  }
  async function loadTelegramUnreadCount() {
    const ids = telegramPageIds();
    if (!ids.length) return;   // ไม่มี Telegram = ไม่ยิงนับเพิ่ม
    const { count } = await supabase.from("chat_customers").select("id", { count: "exact", head: true }).eq("source", "telegram").eq("unread", true).in("page_id", ids);
    setTelegramUnreadCount(count || 0);
  }
  async function loadInstagramUnreadCount() {
    const ps = pageSelRef.current;
    let iq = supabase.from("chat_customers").select("id", { count: "exact", head: true }).eq("source", "instagram").eq("unread", true);
    // IG ผูกกับเพจ Facebook จึงเคารพตัวเลือกเพจเหมือน Messenger (ต่างจาก LINE ที่ไม่ได้ผูกกับเพจ)
    if (ps.mode === "single" && ps.single) iq = iq.eq("page_id", ps.single);
    else if (ps.mode === "multi" && ps.multi.length) iq = iq.in("page_id", ps.multi);
    if (allowedPages) iq = iq.in("page_id", allowedPages);
    const { count } = await iq; setInstagramUnreadCount(count || 0);
  }
  async function loadCommentUnreadCount() {
    const ps = pageSelRef.current;
    let cq = supabase.from("chat_customers").select("id", { count: "exact", head: true }).or("source.eq.comment,id.like.fbc_%").eq("unread", true);
    if (ps.mode === "single" && ps.single) cq = cq.eq("page_id", ps.single);
    else if (ps.mode === "multi" && ps.multi.length) cq = cq.in("page_id", ps.multi);
    if (allowedPages) cq = cq.in("page_id", allowedPages);
    const { count } = await cq;
    setCommentUnreadCount(count || 0);
  }
  // จุดแดงบนไอคอนแอป (Badging API) = จำนวนแชทค้างอ่าน "เฉพาะเพจที่เลือกดูในหน้าตอบแชท" (ไม่อิงแท็บ)
  async function updateAppBadge() {
    try {
      if (!("setAppBadge" in navigator)) return;
      const ps = pageSelRef.current;
      const viewing = ps.mode === "single" ? (ps.single ? [ps.single] : []) : (ps.multi || []);
      // เลือกเพจไว้ = นับเฉพาะเพจนั้น ; ไม่เลือก (ดูทุกเพจ) = นับทุกเพจที่มีสิทธิ์
      const scope = viewing.length ? viewing.filter((p) => !allowedPages || allowedPages.includes(p)) : allowedPages;
      let cq = supabase.from("chat_customers").select("id", { count: "exact", head: true }).eq("unread", true).not("id", "like", "fbc_%").or("source.is.null,and(source.neq.comment,source.neq.line,source.neq.instagram,source.neq.telegram)");
      if (scope && scope.length === 0) { navigator.clearAppBadge(); return; }
      if (scope) cq = cq.in("page_id", scope);
      const { count } = await cq;
      if (count && count > 0) navigator.setAppBadge(count); else navigator.clearAppBadge();
    } catch { /* ไม่รองรับ/เกิดข้อผิดพลาด = ข้าม */ }
  }
  // ดึงข้อความใหม่ของ "แชทที่เปิดอยู่" (ให้เด้งเองโดยไม่ต้องกดที่ลิสต์)
  async function refreshOpenTranscript(id) {
    const { data: row } = await supabase.from("chat_customers").select("id, page_id, transcript, unread, awaiting_reply, last_message_at, synced_at, updated_at").eq("id", id).maybeSingle();
    if (!row) return;
    const data = applyReadMark(row);   // เพิ่งเปิดอ่านในเครื่องนี้ = อย่าให้ response ที่ออกไปก่อนการเขียนดันสถานะกลับ
    const cur = selRef.current;
    if (!cur || cur.id !== id) return;
    const newTr = Array.isArray(data.transcript) ? data.transcript : [];
    const oldLen = Array.isArray(cur.transcript) ? cur.transcript.length : 0;
    const grew = newTr.length > oldLen;
    // ลูกค้าแก้ข้อความเดิมใน Telegram — จำนวนข้อความเท่าเดิมแต่เนื้อหาเปลี่ยน
    const editsOf = (tr) => (tr || []).map((m) => m?.edited_at || "").join("");
    const edited = isTelegramPage(row.page_id) && editsOf(newTr) !== editsOf(cur.transcript);
    if (!grew && !edited && cur.unread === data.unread && cur.awaiting_reply === data.awaiting_reply) return;
    recordInboxLatency("transcript_refresh", data);
    setSelected((s) => {
      if (!s || s.id !== id) return s;
      // ห้ามเขียนทับ transcript เดิมด้วยของที่สั้น/ว่างกว่า (กันข้อความกระพริบหาย)
      const keepTr = (!edited && Array.isArray(s.transcript) && s.transcript.length > newTr.length) ? s.transcript : newTr;
      return { ...s, transcript: keepTr, unread: data.unread, awaiting_reply: data.awaiting_reply };
    });
    if (grew) {
      // ทุกช่องทางรวม LINE แปลข้อความใหม่ (ข้อความไทยฝั่ง server ข้ามเองไม่เสียค่า AI)
      const { data: tr } = await supabase.functions.invoke("messenger-reply", { body: { action: "translate", id } });
      if (tr?.ok) setTranslations(tr.translations || {});
      // มีข้อความใหม่ในแชทที่เปิดอยู่ = ถือว่าอ่านแล้ว (เราเห็นอยู่)
      markReadLocally(id);
      supabase.functions.invoke("messenger-reply", { body: { action: "mark_seen", id, was_unread: true } });
    }
  }
  selRef.current = selected;
  listRef.current = list;
  listFilterRef.current = { listTab, showBlocked };
  pageOptionsRef.current = pageOptions;
  loadRef.current = loadList;
  openRef.current = () => { const s = selRef.current; if (s?.id) refreshOpenTranscript(s.id); };
  const syncCommentReplies = async () => {
    if (!INBOX_COMMENTS_ENABLED) return;   // พักระบบดึงความคิดเห็น (ข้อมูลเดิมยังอยู่)
    const pageIds = currentPageIds({ includeAll: true });
    if (!pageIds.length) return;
    return runGuardedSync("comments", [...pageIds].sort().join(","), 12 * 60 * 1000, async () => {
      const { data } = await supabase.functions.invoke("sync-comment-replies", { body: { page_ids: pageIds } });
      if (data?.reconciled > 0) { loadRef.current(); openRef.current(); scheduleUnreadRefresh(0); }
      return data;
    });
  };
  const syncInstagramRecent = async () => {
    const pageIds = currentPageIds({ includeAll: true });
    const key = pageIds.length ? [...pageIds].sort().join(",") : "all";
    return runGuardedSync("instagram", key, 10 * 60 * 1000, async () => {
      const { data } = await supabase.functions.invoke("sync-instagram-recent", { body: { page_ids: pageIds } });
      // เดิมพังเงียบ: Meta ตอบ error ทุกรอบแต่หน้าเว็บขึ้นแค่ "ยังไม่มีแชทเข้ามา" จึงดูเหมือนไม่มีลูกค้าทักเข้า IG
      if (Array.isArray(data?.errors) && data.errors.length) setIgSyncError(String(data.errors[0]?.error || "Meta ปฏิเสธคำขอ"));
      else if (data?.ok) setIgSyncError("");
      if (typeof data?.limited === "boolean") setIgLimited(data.limited);
      if (data?.upserted > 0) { loadRef.current(); openRef.current(); scheduleUnreadRefresh(0); }
      return data;
    });
  };

  // ดึงแอดทั้งหมดที่ลูกค้าคนนี้ทักเข้ามา + รายละเอียด (แคมเปญ/ชุด/โฆษณา/รูป-วิดีโอ)
  async function loadAdSources(row, openSeq = openRequestRef.current.seq) {
    if (row?.source === "line" || row?.source === "telegram") return;
    if (!row?.psid || !row?.page_id) return;
    const { data: refs } = await supabase.from("chat_referrals").select("ad_id, received_at").eq("page_id", row.page_id).eq("psid", row.psid).order("received_at", { ascending: true });
    if (openSeq !== openRequestRef.current.seq || selRef.current?.id !== row.id) return;
    let adIds = [...new Set((refs || []).map((r) => r.ad_id).filter(Boolean))];
    if (!adIds.length && row.entry_ad_id) adIds = [row.entry_ad_id];
    if (!adIds.length) return;
    // แชท DM ที่เริ่มจากแอด/คอมเมนต์แอดบางครั้ง Meta ส่ง ad id มา แต่ source เดิมยังเป็น null
    // แก้ข้อมูลต้นทางให้ฐานข้อมูลและ Export เห็นว่าเป็น Ads ตรงกับหน้าแชท
    if (row.source !== "ad" && !isCommentChat(row) && row.source !== "instagram") {
      const sourcePatch = { source: "ad", entry_ad_id: row.entry_ad_id || adIds[adIds.length - 1], updated_at: new Date().toISOString() };
      const { data: saved } = await supabase.functions.invoke("save-lead-fields", { body: { action: "mark_ad_source", id: row.id } });
      if (saved?.ok) {
        if (openSeq !== openRequestRef.current.seq) return;
        setSelected((s) => (s?.id === row.id ? { ...s, ...sourcePatch, entry_ad_id: saved.entry_ad_id || sourcePatch.entry_ad_id } : s));
        setList((items) => (items || []).map((item) => item.id === row.id ? { ...item, ...sourcePatch, entry_ad_id: saved.entry_ad_id || sourcePatch.entry_ad_id } : item));
      }
    }
    const cacheKey = [...adIds].sort().join(",");
    const cached = adSourceCacheRef.current.get(cacheKey);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
      if (openSeq === openRequestRef.current.seq && selRef.current?.id === row.id) setAdSources(cached.ads);
      return;
    }
    setAdLoading(true);
    try {
      const { data: det } = await supabase.functions.invoke("ad-source-details", { body: { ad_ids: adIds } });
      if (openSeq !== openRequestRef.current.seq || selRef.current?.id !== row.id) return;
      if (det?.ok) {
        const ads = det.ads || [];
        adSourceCacheRef.current.set(cacheKey, { at: Date.now(), ads });
        if (adSourceCacheRef.current.size > 50) adSourceCacheRef.current.delete(adSourceCacheRef.current.keys().next().value);
        setAdSources(ads);
        // เก็บชื่อโฆษณาตัวหลักไว้ใน DB (โชว์ในหน้าฐานข้อมูล) — เลือกตัวที่ตรง entry_ad_id ไม่งั้นตัวล่าสุด
        const primary = ads.find((x) => x.ad_id === row.entry_ad_id && x.name) || [...ads].reverse().find((x) => x.name);
        const adName = primary?.name || "";
        if (adName && adName !== row.entry_ad_name) {
          supabase.functions.invoke("save-lead-fields", { body: { action: "save_ad_name", id: row.id, ad_name: adName, ad_id: primary?.ad_id } }).then(({ data }) => {
            if (!data?.ok) return;
            setSelected((s) => (s?.id === row.id ? { ...s, entry_ad_name: adName } : s));
            setList((items) => (items || []).map((it) => (it.id === row.id ? { ...it, entry_ad_name: adName } : it)));
          }).catch(() => {});
        }
      }
    } finally {
      if (openSeq === openRequestRef.current.seq && selRef.current?.id === row.id) setAdLoading(false);
    }
  }
  // โหลด + Realtime + poll — ทำงานเฉพาะตอน "เปิดแท็บตอบแชทอยู่" (active) เพื่อประหยัด egress
  // ช่อง "กำลังพิมพ์" ของห้องที่เปิดอยู่ — เข้าห้องไหนก็ฟังแค่ห้องนั้น
  // ต่ออายุ 6 วินาที: ถ้าไม่มีสัญญาณใหม่ถือว่าหยุดพิมพ์แล้ว (กันค้างเมื่อคนปิดแท็บไปเลย)
  useEffect(() => {
    setPeers({});
    setClaimSince(null); claimSinceRef.current = null; lastBeatRef.current = 0;
    formActiveAtRef.current = 0;
    typingChanRef.current = null;
    const id = selected?.id;
    if (!active || !id) return;
    const chan = supabase.channel(`typing:${id}`, { config: { broadcast: { self: true } } })
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        const who = String(payload?.by || "").trim();
        const from = String(payload?.client || "");
        if (!who || !from || from === typingClientRef.current) return;   // ข้ามเฉพาะเครื่องเราเอง
        setPeers((cur) => {
          if (payload?.stop) { if (!cur[from]) return cur; const next = { ...cur }; delete next[from]; return next; }
          // เครื่องเวอร์ชันเก่าไม่ส่ง since มา — ใช้เวลาที่เห็นครั้งแรกแทน
          const since = Number.isFinite(Number(payload?.since)) ? Number(payload.since) : (cur[from]?.since ?? Date.now());
          return { ...cur, [from]: { who, since, at: Date.now() } };
        });
      })
      .on("broadcast", { event: "lock" }, ({ payload }) => {
        if (String(payload?.to || "") !== typingClientRef.current) return;   // คำขอ/คำตอบที่ส่งถึงเครื่องเราเท่านั้น
        const from = String(payload?.from || "");
        const who = String(payload?.who || "").trim();
        if (payload?.type === "request") setIncomingReq({ from, who, at: Date.now() });
        else if (payload?.type === "cancel") setIncomingReq((cur) => (cur?.from === from ? null : cur));
        else if (pendingReqRef.current?.to === from) {
          pendingReqRef.current = null; setPendingReq(null);
          if (payload?.type === "accept") { setReqNotice(""); takeOverLock(); }
          else if (payload?.type === "reject") setReqNotice(`${who.split("@")[0] || "อีกฝ่าย"} ยังตอบอยู่ — ปฏิเสธคำขอ`);
        }
      })
      .subscribe();
    typingChanRef.current = chan;
    setIncomingReq(null); pendingReqRef.current = null; setPendingReq(null); setReqNotice("");
    const sweep = setInterval(() => {
      setPeers((cur) => {
        const next = {};
        let changed = false;
        for (const [k, v] of Object.entries(cur)) {
          if (Date.now() - v.at < 6000) next[k] = v; else changed = true;
        }
        return changed ? next : cur;
      });
    }, 1500);
    // ปิดแท็บ/รีเฟรช = ปล่อยล็อคทันที ไม่ต้องรอหมดเวลา 6 วิ
    const onUnload = () => { if (claimSinceRef.current != null) chan.send({ type: "broadcast", event: "typing", payload: { by: myEmail, client: typingClientRef.current, stop: true } }); };
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("pagehide", onUnload);
      onUnload();   // เปลี่ยนห้อง = ปล่อยล็อคห้องเดิม
      clearInterval(sweep); supabase.removeChannel(chan); typingChanRef.current = null;
    };
  }, [active, selected?.id, myEmail]);

  // คนถือล็อค = since น้อยสุด (เสมอกันตัดสินด้วยรหัสเครื่อง ทุกเครื่องได้ผลเดียวกัน)
  const lockHolder = (() => {
    const all = Object.entries(peers).map(([client, v]) => ({ client, ...v }));
    if (claimSince != null && myEmail) all.push({ client: typingClientRef.current, who: myEmail, since: claimSince });
    all.sort((a, b) => a.since - b.since || (a.client < b.client ? -1 : 1));
    return all[0] || null;
  })();
  const lockedBy = lockHolder && lockHolder.client !== typingClientRef.current ? lockHolder : null;
  lockedByRef.current = lockedBy;
  // ถูกล็อค = ปิดทุกโหมดของห้องนี้ (ตอบแชท/เช็คไอดีเทรด/ข้อมูลลูกค้า) — ไม่ render เนื้อหาเลย ไม่ใช่แค่บังไว้
  const activeCompose = lockedBy ? "reply" : activeComposeRaw;
  // เพจดูอย่างเดียว (เช่น Jr 1Shot): ดึงมาสรุปข้อมูล — ไม่มีกล่องตอบ/ป้าย Meta (server ปฏิเสธซ้ำอยู่แล้ว)
  const selectedReadOnly = !!selected && isReadOnlyChatPage(selected.page_id);
  // ใส่ข้อความตอบกลับที่บันทึกไว้ลงช่องพิมพ์ (+ รูปแนบ) — ใช้ทั้งเมนูข้อความบันทึกและชิปลัดเหนือช่องพิมพ์
  function insertSaved(s) {
    if (lockedBy) { setSavedOpen(false); setSendMsg(`🔒 ต้องให้ ${lockedBy.who.split("@")[0]} คุยเสร็จก่อน`); return; }
    if (!savedPickAtRef.current) savedPickAtRef.current = Math.max(1, ...(selected?.transcript || []).filter((m) => m?.w === "p" && !m.pending && !m._tmp).map((m) => new Date(m.at || 0).getTime() || 0));
    if (s.message) setReply((r) => (r ? r + "\n" + s.message : s.message));
    if (s.images.length) setPendingFiles((p) => [...p, ...s.images.map((u, i) => ({ url: u, name: `saved-image-${i + 1}`, type: "image", preview: u }))]);
    setSavedOpen(false);
  }
  const typingBy = Object.fromEntries(Object.values(peers).map((v) => [v.who, v.at]));

  // มีร่างคำตอบ = จองห้อง · ลบร่างหมด/ส่งแล้ว = ปล่อย
  // ร่าง = ข้อความ หรือ ไฟล์/รูปที่แนบรอส่ง — ข้อความบันทึกบางอันมีแต่รูป ถ้านับแค่ข้อความ สองคนจะส่งรูปชุดเดียวกันซ้ำได้
  // มือถือ: เปิดแท็บข้อมูลลูกค้า/เช็คไอดีเทรดค้างไว้ = จองตลอด (ถ้าเดินหนีไป อีกคนกด "ขอตอบแทน" ได้ — ไม่ตอบ 30 วิยกให้เอง)
  // คอม (เมาส์) ไม่จองค้างแบบนี้ — แค่คลิกดูแท็บข้อมูลลูกค้าบนจอแคบเคยทำให้ห้องค้างว่า "กำลังตอบ" ทั้งที่ไม่ได้ทำอะไร
  const isTouchRef = useRef(false);
  if (typeof window !== "undefined") isTouchRef.current = !!window.matchMedia?.("(pointer: coarse)")?.matches;
  const nonReplyModeRef = useRef(false);
  nonReplyModeRef.current = isTouchRef.current && !hasSidePanel && composeMode !== "reply";
  const formBusy = () => nonReplyModeRef.current || (!!formActiveAtRef.current && Date.now() - formActiveAtRef.current < FORM_IDLE_MS);
  useEffect(() => {
    const draft = !!reply.trim() || pendingFiles.length > 0;
    const has = draft || formBusy();
    if (has && claimSinceRef.current == null && !lockedByRef.current) { claimSinceRef.current = Date.now(); setClaimSince(claimSinceRef.current); }
    if (!draft) savedPickAtRef.current = 0;
    if (!has && claimSinceRef.current != null && claimSinceRef.current > 0) releaseClaim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply, pendingFiles.length, formActiveTick]);
  // แตะ/พิมพ์ในฟอร์ม = ยังทำงานอยู่ (อัปเดต state อย่างมากทุก 5 วิ) · หมดเวลาแล้วตัวจับเวลาด้านล่างปล่อยล็อคให้
  const markFormActivity = () => {
    if (lockedByRef.current) return;   // ห้องถูกคนอื่นถืออยู่ ไม่แย่ง
    const now = Date.now();
    const was = formActiveAtRef.current;
    formActiveAtRef.current = now;
    if (!was || now - was > 5000 || claimSinceRef.current == null) setFormActiveTick(now);
  };
  const clearFormActivity = () => { formActiveAtRef.current = 0; setFormActiveTick(Date.now()); };
  useEffect(() => {
    if (!formActiveAtRef.current) return;
    const iv = setInterval(() => { if (!formBusy()) clearFormActivity(); }, 5000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formActiveTick]);
  // นับเฉพาะ "ลงมือทำ": พิมพ์/แก้ช่อง/กดปุ่ม/ติ๊กเลือก — คลิกเข้าไปในช่องเฉย ๆ เพื่อดูหรือก็อปข้อมูลไม่นับ
  const onFormPointer = (e) => {
    if (isTouchRef.current && !hasSidePanel) { markFormActivity(); return; }
    if (e.target?.closest?.("button, select, [role='button'], input[type='checkbox'], input[type='radio']")) markFormActivity();
  };
  const formActivityProps = { onPointerDownCapture: onFormPointer, onInputCapture: markFormActivity, onChangeCapture: markFormActivity };

  // ล็อคกันได้แค่ตอนพิมพ์พร้อมกัน — ถ้าอีกคนส่งเร็วแล้วปล่อยล็อคไปแล้ว ร่างข้อความบันทึกที่ค้างอยู่ของเราจะส่งซ้ำได้
  // จึงอ่านประวัติล่าสุดของห้องนี้ (แถวเดียว) ก่อนส่ง: มีคนอื่นตอบหลังเวลาที่เรากดข้อความบันทึก = ไม่ให้ส่ง
  async function savedReplyConflict() {
    const seenUpTo = savedPickAtRef.current;
    if (!seenUpTo || !selected?.id) return null;
    const { data } = await supabase.from("chat_customers").select("transcript").eq("id", selected.id).maybeSingle();
    // ข้อความที่เราส่งเองไม่นับ — เดิมส่งแพทเทิร์นแล้วพิมพ์ส่งต่อไม่ได้ ขึ้นว่า "(ชื่อตัวเอง) ตอบห้องนี้ไปแล้ว" (16 ธ.ค. 69)
    const me = String(myEmail || "").toLowerCase();
    const hit = [...(Array.isArray(data?.transcript) ? data.transcript : [])].reverse().find((m) =>
      m?.w === "p" && !m.auto_reply && new Date(m.at || 0).getTime() > seenUpTo
      && !(me && String(m.by || "").toLowerCase() === me));
    return hit ? { who: String(hit.by || "").split("@")[0] || "แอดมินอีกคน (ตอบจากเพจ)", at: hit.at } : null;
  }

  function releaseClaim() {
    claimSinceRef.current = null; lastBeatRef.current = 0; setClaimSince(null);
    typingChanRef.current?.send({ type: "broadcast", event: "typing", payload: { by: myEmail, client: typingClientRef.current, stop: true } });
  }

  // ส่งสัญญาณทุก 2 วิระหว่างจองอยู่
  useEffect(() => {
    if (claimSince == null || !selected?.id || !myEmail) return;
    const beat = () => {
      const now = Date.now();
      // แท็บถูกพักไว้ (เบราว์เซอร์หน่วงตัวจับเวลา) จนเครื่องอื่นถือว่าเราปล่อยแล้ว — ต่อคิวใหม่ ไม่แย่งคืน
      if (lastBeatRef.current && now - lastBeatRef.current > 5000 && claimSince > 0) {
        lastBeatRef.current = now; claimSinceRef.current = now; setClaimSince(now); return;
      }
      // กดขอตอบแทนแล้วไม่พิมพ์อะไรใน 15 วิ = คืนล็อค
      if (claimSince < 0 && !replyRef.current.trim() && !formBusy() && now + claimSince > 15000) { releaseClaim(); return; }
      lastBeatRef.current = now;
      typingChanRef.current?.send({ type: "broadcast", event: "typing", payload: { by: myEmail, client: typingClientRef.current, since: claimSince } });
    };
    beat();
    const iv = setInterval(beat, 2000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claimSince, selected?.id, myEmail]);

  function takeOverLock() {
    const since = -Date.now();
    claimSinceRef.current = since; lastBeatRef.current = 0; setClaimSince(since);
    setTimeout(() => replyInputRef.current?.focus(), 50);
  }
  const sendLockMsg = (payload) => typingChanRef.current?.send({ type: "broadcast", event: "lock", payload: { from: typingClientRef.current, who: myEmail, ...payload } });
  function requestTakeover() {
    if (!lockedBy) return;
    const req = { to: lockedBy.client, who: lockedBy.who, at: Date.now() };
    pendingReqRef.current = req; setPendingReq(req); setReqNotice("");
    sendLockMsg({ type: "request", to: lockedBy.client });
  }
  function cancelTakeover() {
    if (pendingReqRef.current) sendLockMsg({ type: "cancel", to: pendingReqRef.current.to });
    pendingReqRef.current = null; setPendingReq(null);
  }
  // ฝั่งคนถือล็อค: ยอมรับ = ปล่อยห้องให้ (ร่างของเรายังอยู่ แต่จะกลายเป็นดูอย่างเดียว) · ปฏิเสธ = ถือต่อ
  function answerTakeover(accept) {
    const req = incomingReq;
    setIncomingReq(null);
    if (!req) return;
    sendLockMsg({ type: accept ? "accept" : "reject", to: req.from });
    if (accept && claimSinceRef.current != null) releaseClaim();
  }
  // นับถอยหลัง + ครบเวลา: ฝั่งถือล็อค = ยกให้อัตโนมัติ · ฝั่งขอ = เลิกรอ (อีกฝ่ายอาจเป็นเวอร์ชันเก่าที่ไม่รู้จักคำขอ)
  useEffect(() => {
    if (!incomingReq && !pendingReq) return;
    const iv = setInterval(() => {
      setNowTick(Date.now());
      if (incomingReq && Date.now() - incomingReq.at > TAKEOVER_WAIT_S * 1000) answerTakeover(true);
      if (pendingReqRef.current && Date.now() - pendingReqRef.current.at > (TAKEOVER_WAIT_S + 8) * 1000) {
        pendingReqRef.current = null; setPendingReq(null); setReqNotice("ไม่มีการตอบรับ — ลองใหม่อีกครั้ง");
      }
    }, 500);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingReq, pendingReq]);
  // คนถือล็อคไปแล้ว (ส่งเสร็จ/ปิดแท็บ) ระหว่างรอ = ไม่ต้องรอต่อ
  useEffect(() => { if (!lockedBy && pendingReqRef.current) { pendingReqRef.current = null; setPendingReq(null); } }, [lockedBy]);
  // ไม่ได้ถือล็อคแล้ว = ป๊อปอัปคำขอไม่มีความหมาย
  useEffect(() => { if (claimSince == null && incomingReq) setIncomingReq(null); }, [claimSince, incomingReq]);

  // บอกเพื่อนร่วมทีมว่าเรากำลังพิมพ์ — ส่งอย่างมากทุก 2 วินาที
  // สัญญาณ "กำลังพิมพ์" ส่งจากตัวจับเวลาของล็อคแชทด้านบนแล้ว — ตรงนี้เหลือแค่ปล่อยล็อคตอนลบร่าง/ส่ง
  const notifyTyping = (stop = false) => {
    if (stop && claimSinceRef.current != null) releaseClaim();
  };
  // แอดมินพิมพ์เอง: ช่องพิมพ์โชว์ตัวอักษรทันที (ReplyTextarea เก็บเอง) ส่วนหน้าจอที่เหลือ (ปุ่มส่ง/ล็อคแชท)
  // ตามหลังแบบไม่ด่วน — ให้การกดแป้นถัดไปแซงได้ ไม่ต้องรอวาดทั้งหน้าก่อน (15 ธ.ค. 69)
  // ระหว่างพิมพ์ต่อเนื่องไม่วาดหน้าใหม่เลย — รอหยุดพิมพ์ 250ms ค่อยอัปเดต (หน้านี้ใหญ่มาก วาดใหม่ทีละตัวอักษรบนมือถือหน่วงชัด)
  // ยกเว้นตอนช่องเปลี่ยนจากว่าง ↔ มีข้อความ อัปเดตทันที ให้ปุ่มส่ง/ล็อคแชทถูกต้องตั้งแต่ตัวอักษรแรก
  // การส่งอ่านจาก replyRef เสมอ จึงได้ข้อความครบแม้กดส่งก่อนหน้าจอตามทัน
  const onTypeReply = (v) => {
    const wasEmpty = !replyRef.current.trim();
    replyRef.current = v;
    clearTimeout(typeSyncTimerRef.current);
    const sync = () => startTransition(() => { setReplyState(replyRef.current); setSendPreview(null); });
    if (wasEmpty !== !v.trim()) sync();
    else typeSyncTimerRef.current = setTimeout(sync, 250);
    notifyTyping(!v.trim());
  };

  // เมื่อสลับไปแท็บอื่น: หยุด subscription/poll ทั้งหมด (การแจ้งเตือนตอนปิดแอปยังทำงานผ่าน push/cron ฝั่ง server — ไม่กระทบ)
  useEffect(() => {
    if (!active) return;
    loadRef.current();
    let stopped = false;
    let realtimeOk = false;    // สถานะช่อง Realtime — ใช้ปรับความถี่ตาข่ายกันพลาด
    // Realtime ฟังตาราง chat_live (แถวเล็ก: id/page_id/source/เวลาเปลี่ยน) ไม่ใช่ chat_customers ทั้งแถว
    // เดิม Realtime ต้องแพ็ก transcript ทั้งห้องส่งทุกเครื่องทุกครั้งที่แชทเปลี่ยน → ฐานข้อมูล micro ล่มทั้งคืน (8 ต.ค. 69)
    // ได้สัญญาณแล้วดึงแค่แถวนั้นแถวเดียว (ห้องที่เปิดอยู่ดึง transcript ด้วย ห้องอื่นดึงแค่คอลัมน์ลิสต์)
    const onChatLive = async (live) => {
      if (live.eventType === "DELETE") { handleChatChange({ eventType: "DELETE", old: live.old }); return; }
      const id = live.new?.id;
      if (!id) return;
      const isOpen = selRef.current?.id === id;
      const { data } = await supabase.from("chat_customers").select(isOpen ? `${LIST_COLS}, transcript` : LIST_COLS).eq("id", id).maybeSingle();
      if (data) handleChatChange({ eventType: live.eventType, new: data });
    };
    const handleChatChange = (payload) => {
        const row = payload.new;
        if (payload.eventType === "DELETE") {
          const deletedId = String(payload.old?.id || "");
          if (deletedId) {
            chatCacheRef.current.delete(deletedId);
            setList((items) => (items || []).filter((item) => item.id !== deletedId));
            if (selRef.current?.id === deletedId) setSelected(null);
          }
          scheduleUnreadRefresh();
          return;
        }
        // ใช้ payload อัปเดตลิสต์โดยตรง ไม่โหลด 200 ห้องใหม่ทุกครั้งที่ข้อความ/สถานะเปลี่ยน
        // แชทที่เปิดดูอยู่บนจอแล้วลูกค้าทักเข้ามา = อ่านแล้ว — เดิมรายการซ้ายขึ้นจุดแดงค้างจนรอบถัดไป
        // (owner 16 ธ.ค. 69: เปิดแชทอ่านแล้วไอคอนแดงไม่หาย) · จอซ่อน/สลับแอปอยู่ ยังนับเป็นยังไม่อ่านตามเดิม
        const seenNow = !!(row?.id && row.unread && selRef.current?.id === row.id
          && typeof document !== "undefined" && document.visibilityState === "visible");
        if (seenNow) {
          const readAt = new Date().toISOString();
          readMarksRef.current.set(String(row.id), Date.now() + 1000);   // ใหม่กว่าข้อความนี้แน่ ๆ → applyReadMark ล้างจุดแดง
          void supabase.from("chat_customers").update({ unread: false, read_at: readAt, updated_at: readAt }).eq("id", row.id)
            .then(() => { overdueCheckRef.current?.(); });
          supabase.functions.invoke("messenger-reply", { body: { action: "mark_seen", id: row.id, was_unread: true } })
            .then(() => { scheduleUnreadRefresh(0); });
        }
        if (row?.id) {
          recordInboxLatency("realtime_received", row);
          // ห้องนี้เปลี่ยนแล้ว ของในแคช prefetch เก่าทันที ต้องทิ้ง ไม่งั้นกดเข้าไปเห็นข้อความเก่า
          chatCacheRef.current.delete(row.id);
          const existingBefore = (listRef.current || []).find((item) => item.id === row.id);
          const countChanged = !existingBefore
            || existingBefore.unread !== row.unread
            || existingBefore.source !== row.source
            || existingBefore.page_id !== row.page_id
            || !!existingBefore.blocked_at !== !!row.blocked_at;
          setList((items) => {
            if (!items) return items;
            const visible = rowMatchesCurrentList(row);
            const exists = items.some((item) => item.id === row.id);
            if (!visible) return exists ? items.filter((item) => item.id !== row.id) : items;
            // transcript อาจใหญ่มาก เก็บไว้เฉพาะ selected pane ไม่ยัดลงลิสต์ซ้าย 200 ห้อง
            const { transcript: _transcript, ads_context: _adsContext, ...lightRow } = row;
            const nextRow = applyReadMark(normalizeChatSource(lightRow));
            const next = exists
              ? items.map((item) => item.id === row.id ? applyReadMark(normalizeChatSource({ ...item, ...nextRow })) : item)
              : [nextRow, ...items];
            return next
              .sort((a, b) => new Date(b.last_message_at || 0).getTime() - new Date(a.last_message_at || 0).getTime())
              .slice(0, 200);
          });
          if (countChanged) scheduleUnreadRefresh();
        }
        // อัปเดตแชทที่เปิดอยู่ทันทีจากข้อมูลที่ส่งมา (ไม่ต้อง query)
        if (row && selRef.current?.id === row.id) {
          const cur = selRef.current;
          const newTr = Array.isArray(row.transcript) ? row.transcript : null;   // payload อาจไม่ส่ง transcript มา
          const oldLen = Array.isArray(cur.transcript) ? cur.transcript.length : 0;
          const grew = newTr && newTr.length > oldLen;
          setSelected((s) => {
            if (!s || s.id !== row.id) return s;
            // ห้ามเขียนทับ transcript เดิมด้วยของว่าง/สั้นกว่า (กันข้อความกระพริบหาย)
            const keepTr = (!newTr || (Array.isArray(s.transcript) && s.transcript.length > newTr.length)) ? s.transcript : newTr;
            // อัปเดต cust_read_at ด้วย → สถานะ "อ่านแล้ว" เด้งทันทีเมื่อลูกค้าเปิดอ่าน (realtime)
            return { ...s, transcript: keepTr, unread: seenNow ? false : (row.unread ?? s.unread), awaiting_reply: row.awaiting_reply ?? s.awaiting_reply, cust_read_at: row.cust_read_at ?? s.cust_read_at };
          });
          // ถ้า payload ส่ง transcript มาไม่ครบ ให้ดึงของจริงจาก DB (กันกรณี payload ใหญ่เกินถูกตัด)
          if (!newTr) {
            clearTimeout(transcriptRefreshTimerRef.current);
            transcriptRefreshTimerRef.current = setTimeout(() => refreshOpenTranscript(row.id), 250);
          }
          if (grew) {
            supabase.functions.invoke("messenger-reply", { body: { action: "translate", id: row.id } }).then(({ data: tr }) => { if (tr?.ok) setTranslations(tr.translations || {}); });
            if (!seenNow) {
              markReadLocally(row.id);
              supabase.functions.invoke("messenger-reply", { body: { action: "mark_seen", id: row.id, was_unread: true } });
            }
          }
        }
        // ---- แจ้งเตือน "ข้อความใหม่ทันที" (ไม่ต้องรอค้างครบ X นาที) ----
        // ลูกค้าเพิ่งทักเข้ามา = row.unread true + awaiting_reply true + ข้อความล่าสุดเป็นของลูกค้า
        if (row && payload.eventType !== "DELETE") {
          instantNotifyRef.current?.(row);
        }
    };
    const channel = supabase.channel("inbox-chat")
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_live" }, (payload) => { onChatLive(payload); })
      .subscribe((status) => {
        if (stopped) return;
        realtimeOk = status === "SUBSCRIBED";
        // โหลดใหม่เฉพาะเมื่อ socket มีปัญหา; ตอน SUBSCRIBED มี initial load อยู่แล้ว
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          loadRef.current({ refreshAfterCurrent: true }); scheduleUnreadRefresh(0);
        }
      });
    // ตาข่ายกันพลาด (8 ต.ค. 69) — ถามแค่ "มีห้องไหนเปลี่ยนตั้งแต่รอบก่อน" จาก chat_live (คำขอจิ๋ว ส่วนใหญ่ได้ว่างกลับ)
    // แล้วดึงเฉพาะห้องที่เปลี่ยน แทนโหลดลิสต์ 200 ห้อง + นับยังไม่อ่านใหม่ทุกรอบ (เดิมทุก 10 วิ/เครื่อง ฐานข้อมูล micro ล่ม)
    // ความถี่ปรับตาม Realtime: ต่ออยู่ = ถามทุก 30 วิ (สัญญาณมาทันทีอยู่แล้ว) · หลุด = ทุก 5 วิ จนกว่าจะต่อกลับ
    // แท็บที่ซ่อนอยู่ข้ามรอบ (กลับมาเปิดแท็บรีเฟรชเต็มทันทีที่ onFocus)
    const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
    let liveCursor = null;     // changed_at ล่าสุดที่เห็น (เวลาจากฐานข้อมูล ไม่ใช้นาฬิกาเครื่อง กันเวลาเพี้ยน)
    let deltaBusy = false;
    let deltaTick = 0;
    const pollChanges = async () => {
      if (deltaBusy || hidden()) return;
      deltaBusy = true;
      try {
        if (!liveCursor) {
          const { data } = await supabase.from("chat_live").select("changed_at").order("changed_at", { ascending: false }).limit(1).maybeSingle();
          liveCursor = data?.changed_at || new Date(0).toISOString();
          return;
        }
        const { data: changed, error } = await supabase.from("chat_live").select("id, changed_at")
          .gt("changed_at", liveCursor).order("changed_at", { ascending: true }).limit(40);
        if (error || !changed?.length) return;
        liveCursor = changed[changed.length - 1].changed_at;
        // เปลี่ยนเยอะผิดปกติ (เช่นหลุดไปนาน) = โหลดลิสต์ใหม่ทั้งชุดครั้งเดียวคุ้มกว่า
        if (changed.length >= 40) { loadRef.current({ refreshAfterCurrent: true }); openRef.current(); scheduleUnreadRefresh(0); return; }
        const ids = [...new Set(changed.map((c) => c.id))];
        const openId = selRef.current?.id;
        const { data: rows } = await supabase.from("chat_customers").select(LIST_COLS).in("id", ids);
        for (const row of rows || []) {
          if (row.id === openId) continue;   // ห้องที่เปิดอยู่ไปดึงพร้อม transcript ด้านล่าง
          handleChatChange({ eventType: "UPDATE", new: row });
        }
        if (openId && ids.includes(openId)) onChatLive({ eventType: "UPDATE", new: { id: openId } });
        // ห้องที่หายไปจาก chat_customers (ถูกลบ) — เอาออกจากลิสต์
        const gone = ids.filter((id) => !(rows || []).some((r) => r.id === id));
        for (const id of gone) handleChatChange({ eventType: "DELETE", old: { id } });
      } catch { /* รอบหน้าค่อยลองใหม่ */ } finally { deltaBusy = false; }
    };
    const fallback = setInterval(() => {
      deltaTick++;
      if (realtimeOk && deltaTick % 6 !== 0) return;   // Realtime ปกติ: ทุก 30 วิ · หลุด: ทุก 5 วิ
      pollChanges();
    }, 5000);
    pollChanges();
    // ถามแชทใหม่จาก Meta เหลือที่เดียวคือ cron ฝั่ง server (ทุกนาที) — เดิมทุกเครื่องเรียกเองทุก 30 วิ
    // ภาระเลยคูณตามจำนวนแอดมิน · webhook ส่งเข้าทันทีอยู่แล้ว + Realtime/ตาข่ายด้านบนพาขึ้นจอ
    // Facebook ไม่มี webhook เมื่อแอดมินเพียง "เปิดอ่าน" ใน Page Inbox จึงใช้ fallback เบา ๆ
    // ฝั่ง server มี shared cooldown ต่อเพจ ป้องกันหลายเครื่องเรียก Meta ซ้ำกัน
    const readSync = () => {
      const ps = pageSelRef.current;
      const selectedPages = ps.mode === "single" ? (ps.single ? [ps.single] : []) : (ps.multi || []);
      const onePage = selectedPages.length === 1 ? selectedPages[0] : null;
      const key = onePage || "all";
      return runGuardedSync("read", key, Math.max(1, Math.min(15, Number(alertMin) || 3)) * 60 * 1000, () =>
        supabase.functions.invoke("sync-conversations", { body: { job: "read_status", ...(onePage ? { page_id: onePage } : {}) } }).catch(() => null));
    };
    readSync();
    const readEveryMs = Math.max(1, Math.min(15, Number(alertMin) || 3)) * 60 * 1000;
    const readTimer = setInterval(readSync, readEveryMs);
    // Webhook เป็นทางหลักและเด้งทันทีอยู่แล้ว; polling นี้เป็น safety net เมื่อ Meta พลาด event เท่านั้น
    const commentReplyTimer = setInterval(syncCommentReplies, 15 * 60 * 1000);
    const instagramFallbackTimer = setInterval(syncInstagramRecent, 10 * 60 * 1000);
    // เปิด/โฟกัสแอป → เคลียร์แจ้งเตือนค้าง + รีเฟรชจุดแดงบนไอคอน (iOS ผูก badge กับ notification ที่ค้างใน Notification Center)
    const clearNotifs = async () => {
      try {
        const reg = await navigator.serviceWorker?.getRegistration?.();
        const ns = await reg?.getNotifications?.();
        (ns || []).forEach((n) => n.close());
      } catch { /* ข้าม */ }
    };
    const onFocus = () => {
      const now = Date.now();
      if (now - focusRefreshAtRef.current < 1500) return;
      focusRefreshAtRef.current = now;
      loadRef.current(); openRef.current(); readSync(); syncCommentReplies(); syncInstagramRecent(); clearNotifs();
    };
    clearNotifs();   // ตอนเปิดแอปครั้งแรก
    const onVis = () => { if (document.visibilityState === "visible") onFocus(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onFocus);
    return () => { stopped = true; clearTimeout(unreadRefreshTimerRef.current); clearTimeout(transcriptRefreshTimerRef.current); clearTimeout(prefetchTimerRef.current); clearInterval(fallback); clearInterval(readTimer); clearInterval(commentReplyTimer); clearInterval(instagramFallbackTimer); supabase.removeChannel(channel); window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onVis); };
  }, [active, alertMin]);
  useEffect(() => { setList(null); loadList(); }, [listTab, unreadOnly, waitingOnly, leadFilter]);   // เปลี่ยนแท็บ/ตัวกรองยังไม่อ่าน = แสดงสถานะโหลด ไม่สรุปผิดว่าไม่มีแชท
  useEffect(() => { setSelected(null); setList(null); loadList(); }, [showBlocked, showDropped]);

  useEffect(() => {
    (async () => {
      // เพจเพิ่มเติมที่คนนี้มีสิทธิ์เห็น (เช่น Jr 1Shot) — โหลดก่อนสร้างตัวเลือกเพจ · มีเพจเพิ่ม = โหลดลิสต์ใหม่ให้ครบ
      await loadChatPageAccess();   // loadList รอตัวนี้อยู่แล้ว ไม่ต้องโหลดลิสต์ซ้ำ
      setTelegramOn(telegramPageIds().some((id) => !allowedPages || allowedPages.includes(id)));
      const { data } = await supabase.from("page_lead_config").select("page_id, page_name, picture_url").order("page_name");
      const opts = (data || []).map((p) => ({ id: p.page_id, name: p.page_name || p.page_id })).filter((o) => isChatPage(o.id) && !isTelegramPage(o.id) && (!allowedPages || allowedPages.includes(o.id)));
      setPageOptions(opts);
      // โลโก้เพจที่เก็บไว้ใน DB (Supabase Storage) — โชว์ได้ทันที ไม่ต้องยิง Meta
      const seed = {};
      for (const p of data || []) if (p.picture_url) seed[p.page_id] = p.picture_url;
      if (Object.keys(seed).length) setPagePics((prev) => ({ ...seed, ...prev }));
      // เรียกให้ระบบดึงรูปจาก Meta "ครั้งเดียว" มาเก็บลง Storage ให้ครบ (เพจที่ยังไม่มี/เก่า) แล้วอัปเดต map
      supabase.functions.invoke("page-pictures", { body: {} }).then(({ data: pp }) => {
        if (pp?.ok && pp.pictures) setPagePics((prev) => ({ ...prev, ...pp.pictures }));
      }).catch(() => { /* ไม่มีรูปก็ fallback ตัวย่อชื่อเพจ */ });
      const { data: u } = await supabase.auth.getUser();
      setMyEmail(u?.user?.email || "");
      // โหลดตัวเลือกเพจ "ของคนนี้" ก่อน (คีย์ผูกอีเมล) — ไม่มีค่อย fallback คีย์กลางเดิม
      const myKey = u?.user?.email ? `inbox_page_filter:${u.user.email}` : "inbox_page_filter";
      let { data: s } = await supabase.from("settings").select("value").eq("key", myKey).maybeSingle();
      if (!s?.value && myKey !== "inbox_page_filter") ({ data: s } = await supabase.from("settings").select("value").eq("key", "inbox_page_filter").maybeSingle());
      if (s?.value) {
        // กรองตัวเลือกที่จำไว้ให้เหลือเฉพาะเพจที่คนนี้มีสิทธิ์ (กันตัวเลข/ตัวกรองเกินสิทธิ์ เช่นค้าง 5 เพจทั้งที่เห็นได้ 3)
        const ok = (id) => isChatPage(id) && (!allowedPages || allowedPages.includes(id));   // เพจอื่นที่เคยติ๊กไว้ตัดทิ้ง (แชท = BeSight เท่านั้น)
        const multi = (Array.isArray(s.value.multi) ? s.value.multi : []).filter(ok);
        const single = s.value.single && ok(s.value.single) ? s.value.single : null;
        setPageSel({ mode: s.value.mode === "single" ? "single" : "multi", single, multi });
      } else {
        // ค่าเริ่มต้นที่หน้า UI แสดงว่า "ทุกเพจ" ต้องบันทึกไว้ด้วย เพื่อให้ webhook รู้ว่าต้องรับคอมเมนต์ทุกเพจในสิทธิ์คนนี้
        const initialFilter = { mode: "multi", single: null, multi: [] };
        await supabase.from("settings").upsert({ key: myKey, value: initialFilter, updated_at: new Date().toISOString() });
      }
    })();
  }, []);
  // ตรวจ webhook เฉพาะเมื่อผู้ใช้เข้าหน้าตอบแชทจริง และไม่เกินหนึ่งครั้งต่อ app session
  // ฝั่ง server มี cache 6 ชั่วโมงอีกชั้น จึงไม่ยิง Meta ซ้ำเมื่อหลายเครื่องเปิดพร้อมกัน
  useEffect(() => {
    if (!active || commentSubscriptionCheckedRef.current) return;
    commentSubscriptionCheckedRef.current = true;
    supabase.functions.invoke("subscribe-webhook", { body: { action: "sync_comments" } }).then(({ data: sync }) => {
      if (sync && !sync.ok) setSendMsg("เปิดรับความคิดเห็นไม่สำเร็จ: " + (sync.error || ""));
    });
  }, [active]);
  useEffect(() => { pageSelRef.current = pageSel; }, [pageSel]);
  useEffect(() => {
    if (!active || !pageOptions.length) return;
    syncCommentReplies();
    syncInstagramRecent();
  }, [active, pageSel.mode, pageSel.single, pageSel.multi.join(","), pageOptions.map((page) => page.id).join(",")]);
  useEffect(() => {
    if (listTab === "everything" || isOwnTab(listTab)) return;   // แท็บนี้ไม่กรองตามเพจ — ลิสต์เดิมใช้ได้เลย ไม่ต้องดึงใหม่
    setList(null); loadList();
  }, [pageSel.mode, pageSel.single, pageSel.multi.join(",")]);
  useEffect(() => () => {
    openRequestRef.current.controller?.abort();
    clearTimeout(unreadRefreshTimerRef.current);
    clearTimeout(transcriptRefreshTimerRef.current);
  }, []);
  // เปิดแชท/มีข้อความใหม่ = เลื่อนไปข้อความล่าสุด (ล่างสุด) อัตโนมัติ
  // ยกเว้นตอนที่ถูกสั่งให้ไปหาข้อความเจาะจง (จากลิสต์หลักฐาน) — ไม่งั้นจะแย่งกันเลื่อนแล้วเด้งลงล่างสุดแทน
  useEffect(() => {
    if (!selected?.transcript || highlightAtRef.current) return;
    // เลื่อนล่างสุดหลายจังหวะ กันรูป/สติกเกอร์โหลดช้าแล้วดันความสูง (เปิดแชทค้างกลางจอ)
    const toBottom = () => bottomRef.current?.scrollIntoView({ block: "end" });
    toBottom();
    const t1 = setTimeout(toBottom, 120);
    const t2 = setTimeout(toBottom, 400);
    const t3 = setTimeout(toBottom, 800);
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(t3); };
  }, [selected?.id, Array.isArray(selected?.transcript) ? selected.transcript.length : 0]);

  // เปิดแชทที่ถูกสั่งมาจากหน้าอื่น (ลิสต์หลักฐานในสถิติการตอบแชท)
  // ต้องสลับตัวกรองเพจไปเพจของแชทนั้นด้วย ไม่งั้นเปิดได้แต่ลิสต์ซ้ายไม่มีรายการนั้น = งง
  useEffect(() => {
    if (!gotoChat || (!gotoChat.id && !gotoChat.trade_id && !gotoChat.username)) return;
    let cancelled = false;
    (async () => {
      // เปิดตาม id ตรงๆ หรือค้นจาก trade_id / username (ลิงก์มาจากหน้าจัดการสมาชิก TV)
      let data = null;
      if (gotoChat.id) {
        ({ data } = await supabase.from("chat_customers").select("id, page_id, customer_name").eq("id", gotoChat.id).maybeSingle());
      } else if (gotoChat.trade_id) {
        const r = await supabase.from("chat_customers").select("id, page_id, customer_name").eq("trade_id", String(gotoChat.trade_id)).order("last_message_at", { ascending: false }).limit(1);
        data = r.data?.[0] || null;
      } else if (gotoChat.username) {
        const r = await supabase.from("chat_customers").select("id, page_id, customer_name").eq("username", String(gotoChat.username)).order("last_message_at", { ascending: false }).limit(1);
        data = r.data?.[0] || null;
      }
      if (cancelled) return;
      if (!data) { onGotoDone?.(); return; }
      const ps = pageSelRef.current;
      const viewing = ps.mode === "single" ? (ps.single ? [ps.single] : []) : (ps.multi || []);
      if (data.page_id && !isTelegramPage(data.page_id) && viewing.length > 0 && !viewing.includes(data.page_id)) {
        await savePageSel({ ...ps, mode: "single", single: data.page_id });
      }
      setListTab("everything");
      // จำเวลาข้อความเป้าหมายไว้ — พอ transcript โหลดเสร็จจะเลื่อนไปหาและไฮไลต์ให้
      highlightAtRef.current = gotoChat.at || null;
      setHighlightAt(gotoChat.at || null); setHighlightReason(null);
      openChat({ id: data.id, customer_name: data.customer_name, page_id: data.page_id });
      onGotoDone?.();
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gotoChat?.id, gotoChat?.at, gotoChat?.trade_id, gotoChat?.username]);

  // เลื่อนไปยัง "ข้อความที่ตอบช้า/ยังไม่ตอบ" แล้วไฮไลต์ไว้สักครู่ — ไม่ต้องไล่หาเอง
  // เปลี่ยนห้อง = กลับไปวาดแค่ช่วงท้าย
  useEffect(() => { setMsgWindow(MSG_WINDOW_STEP); }, [selected?.id]);
  // (14 ธ.ค. 69) เลิกให้ AI ร่างเองตอนเปิดห้อง — ร่างขึ้นเฉพาะเมื่อแอดมินกดปุ่ม "AI ร่าง" ในแถวเครื่องมือ
  //   ส่วนการเรียนรู้/วัดความแม่นทำเบื้องหลังโดย edge function ai-shadow (ดูหน้า "AI ตอบแชท")
  useEffect(() => {
    if (!highlightAt || !Array.isArray(selected?.transcript)) return;
    // ข้อความเป้าหมายอาจเก่ากว่าช่วงที่วาดอยู่ — เผยทั้งห้องก่อน ไม่งั้นหา element ไม่เจอ
    setMsgWindow(Infinity);
    // เลื่อนซ้ำอีก 2 รอบ — รูปในแชทที่อยู่เหนือข้อความเป้าหมายโหลดเสร็จทีหลังแล้วดันข้อความหลุดจอ
    // (เจอตอนกดผลค้นหาข้อความ: ไฮไลต์ถูกแต่ข้อความไปอยู่ใต้จอ)
    const scrollTo = (smooth) => {
      const el = document.querySelector(`[data-msg-at="${CSS.escape(String(highlightAt))}"]`);
      if (el) el.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" });
    };
    const timers = [
      setTimeout(() => { scrollTo(true); highlightAtRef.current = null; }, 120),   // รอ DOM วาด transcript เสร็จก่อน
      setTimeout(() => scrollTo(false), 800),
      setTimeout(() => scrollTo(false), 1800),
      // ปล่อยไฮไลต์ทิ้งไว้ 6 วิ ให้ทันเห็นว่าเป็นข้อความไหน แล้วค่อยจางหาย
      setTimeout(() => { setHighlightAt(null); setHighlightReason(null); }, 6000),
    ];
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlightAt, selected?.id, Array.isArray(selected?.transcript) ? selected.transcript.length : 0]);

  async function openChat(item) {
    const openSeq = openRequestRef.current.seq + 1;
    openRequestRef.current.controller?.abort();
    const controller = new AbortController();
    openRequestRef.current = { seq: openSeq, controller };
    const startedAt = performance.now();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    // มีในแคชจากการชี้เมาส์ = โชว์เลย ไม่ต้องรอเน็ต (ยังยิง query ตามหลังเพื่อ revalidate)
    const preloaded = cachedChat(item.id);
    setSelected(preloaded || { ...item, transcript: null });
    logActivity("open_chat", { id: item.id, customer_name: item.customer_name, page_id: item.page_id });
    setTranslations({}); setReply(""); setSendPreview(null); setSendMsg(""); setFailedText(""); setAdSources([]); setAdLoading(false); setSavedReplies([]); setSavedOpen(false); setPatternMode(false); setPatternPick([]); setPatternName(null); setKnowledgeOpen(false); setKnowledgeResults([]); setAiDraft(null); setReplyTo(null); setMessageMenu(null); setKnowledgeCapture(null); setKnowledgeCaptureMsg(""); setEmojiOpen(false); setInfoOpen(false); setComposeMode("reply"); setLabelMsg(null); setQuickFillState({}); setAddressDraft(null);
    // LINE แปลได้เหมือนช่องทางอื่น (10 ธ.ค. 69) — "อัตโนมัติ" ของ LINE ที่ยังไม่รู้ภาษา = ส่งไทย (ตัดสินฝั่ง server)
    setForceLang(lsGet(`ui.forceLang.${item.id}`, "auto"));
    const translationPromise = supabase.functions.invoke("messenger-reply", { body: { action: "translate", id: item.id } });
    setTranslating(!!translationPromise);
    // ต้องดึงบทสนทนาทุกช่องทาง — เดิมบล็อกนี้ถูกครอบด้วย if (translationPromise) ซึ่งเป็น null เสมอสำหรับ LINE
    // ผลคือเปิดแชท LINE แล้วไม่ยิง query เลย ต้องรอ poll รอบถัดไป (ทุก 10 วิ) ถึงจะเห็นข้อความ
    // ที่ต้องข้ามสำหรับ LINE คือ "ส่วนแปล" เท่านั้น ซึ่งจัดการอยู่ท้ายฟังก์ชันแล้ว
    try {
      const { data, error } = await supabase.from("chat_customers").select(CHAT_OPEN_COLS).eq("id", item.id).maybeSingle().abortSignal(controller.signal);
      if (openSeq !== openRequestRef.current.seq) return;
      if (error) throw error;
      if (!data) throw new Error("ไม่พบข้อมูลแชทนี้");
      const normalized = normalizeChatSource(data);
      recordInboxLatency("chat_opened", normalized, { query_ms: Math.round(performance.now() - startedAt), from_cache: !!preloaded });
      cacheChat(normalized);
      setSelected(normalized);
      void loadAdSources(normalized, openSeq);
      void loadSavedReplies(normalized.page_id, openSeq);
      // เปิดอ่านแล้ว → ปิดจุดแดง + แจ้ง Meta ว่าเพจอ่านแล้ว (mark_seen) ให้สถานะตรงกับกล่องข้อความเพจ
      // แถวที่ยังไม่มี read_at (เคยถูกล้าง unread จาก echo ของเพจ/รอบ sync) ต้องประทับเวลาอ่านด้วย
      // ไม่งั้น read_status/sync จะมองว่า "ไม่รู้ว่าอ่านหรือยัง" แล้วดันกลับมาเป็นยังไม่อ่าน
      if (data.unread || !data.read_at) {
        const readAt = new Date().toISOString();
        markReadLocally(data.id);
        if (data.unread) {
          setSelected((s) => (s && s.id === data.id ? { ...s, unread: false, read_at: readAt } : s));
          setList((l) => (l || []).map((x) => (x.id === data.id ? { ...x, unread: false } : x)));
          if (isCommentChat(data)) setCommentUnreadCount((n) => Math.max(0, n - 1));
        }
        // เขียน "อ่านแล้ว" ลงฐานข้อมูลเองทันที ไม่รอ edge function ที่ต้องคุยกับ Meta/LINE ก่อน
        // (poll ลิสต์ยิงทุก 10 วิ ถ้ารอ round-trip นั้น จุดแดงจะกลับมาให้เห็นระหว่างรอ)
        void supabase.from("chat_customers").update({ unread: false, read_at: readAt, updated_at: readAt }).eq("id", data.id)
          .then(() => { overdueCheckRef.current?.(); });
        supabase.functions.invoke("messenger-reply", { body: { action: "mark_seen", id: data.id, was_unread: !!data.unread } }).then(() => {
          if (openSeq === openRequestRef.current.seq) scheduleUnreadRefresh(0);
          overdueCheckRef.current?.();
        });
      }
      if (!data.profile_pic) {
        supabase.functions.invoke("messenger-reply", { body: { action: "profile", id: data.id } }).then(({ data: p }) => {
          if (openSeq === openRequestRef.current.seq && p?.ok && p.profile_pic) {
            setSelected((s) => (s && s.id === data.id ? { ...s, profile_pic: p.profile_pic } : s));
            setList((l) => (l || []).map((x) => (x.id === data.id ? { ...x, profile_pic: p.profile_pic } : x)));
          }
        });
      }
    } catch (error) {
      if (openSeq === openRequestRef.current.seq) {
        const aborted = error?.name === "AbortError";
        setSendMsg(aborted ? "โหลดแชทเกิน 12 วินาที กรุณากดลองใหม่" : `โหลดแชทไม่สำเร็จ: ${error?.message || error}`);
        if (!preloaded) setSelected((s) => (s?.id === item.id ? { ...s, transcript: [] } : s));
      }
    } finally {
      clearTimeout(timeout);
      if (openSeq === openRequestRef.current.seq) openRequestRef.current.controller = null;
    }
    // แชท LINE ไม่แปล (translationPromise = null) — เดิม destructure จาก null ตรงๆ
    // ทำให้ขึ้น "แปลไม่สำเร็จ: Cannot destructure property 'data' of null" ทุกครั้งที่เปิดแชท LINE
    if (!translationPromise) { setTranslating(false); return; }
    try {
      const raced = await Promise.race([
        translationPromise,
        new Promise((resolve) => setTimeout(() => resolve({ data: { ok: false, timeout: true } }), 20_000)),
      ]);
      const tr = raced?.data;
      if (openSeq !== openRequestRef.current.seq) return;
      setTranslating(false);
      if (tr?.ok) {
        setTranslations(tr.translations || {});
        setSelected((s) => (s?.id === item.id ? { ...s, cust_lang: tr.lang || s.cust_lang, country: tr.country || s.country } : s));
      } else if (tr?.error) setSendMsg("แปลไม่สำเร็จ: " + tr.error);
    } catch (error) {
      if (openSeq === openRequestRef.current.seq) { setTranslating(false); setSendMsg("แปลไม่สำเร็จ: " + (error?.message || error)); }
    }
  }

  // เลือกไฟล์ = พักไว้ก่อน (ยังไม่ส่ง) รอกดปุ่มส่ง
  function onFile(e) {
    const files = Array.from(e.target.files || []); if (e.target) e.target.value = "";
    addFiles(files);
  }
  // ลากรูป/ไฟล์มาวางในหน้าต่างแชท = แนบรอส่ง เหมือนกดปุ่มแนบไฟล์ (ยังต้องกดส่งเอง)
  const dragDepthRef = useRef(0);
  const [dropActive, setDropActive] = useState(false);
  const canDropFiles = () => !!selected && !selectedReadOnly && !isCommentChat(selected);
  const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes("Files");
  const dropProps = {
    onDragEnter: (e) => { if (!isFileDrag(e) || !canDropFiles()) return; e.preventDefault(); dragDepthRef.current++; setDropActive(true); },
    onDragOver: (e) => { if (!isFileDrag(e) || !canDropFiles()) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; },
    onDragLeave: (e) => { if (!isFileDrag(e)) return; dragDepthRef.current = Math.max(0, dragDepthRef.current - 1); if (!dragDepthRef.current) setDropActive(false); },
    onPaste: onPasteFiles,
    onDrop: (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault(); dragDepthRef.current = 0; setDropActive(false);
      if (!canDropFiles()) return;
      const files = Array.from(e.dataTransfer.files || []).filter((f) => /^(image|video)\//.test(f.type) || f.type === "application/pdf");
      if (!files.length) { setSendMsg("ลากมาได้เฉพาะรูป วิดีโอ หรือ PDF"); return; }
      addFiles(files);
    },
  };
  // เพดาน: วิดีโอ 25MB (Messenger รับได้เท่านี้ · LINE รับได้มากกว่าแต่ใช้เพดานเดียวกันให้จำง่าย) · อื่น ๆ 20MB
  const VIDEO_MAX_MB = 25;
  function addFiles(files) {
    if (!files.length) return;
    const maxOf = (f) => (f.type.startsWith("video/") ? VIDEO_MAX_MB : 20) * 1024 * 1024;
    const ok = files.filter((f) => f.size <= maxOf(f));
    const big = files.filter((f) => f.size > maxOf(f));
    if (big.length) setSendMsg(big.some((f) => f.type.startsWith("video/"))
      ? `วิดีโอใหญ่เกิน ${VIDEO_MAX_MB}MB ส่งไม่ได้ (${big.map((f) => `${f.name} ${Math.round(f.size / 1048576)}MB`).join(", ")}) — ตัดให้สั้นลงหรือลดความละเอียดก่อน`
      : "บางไฟล์ใหญ่เกิน 20MB ถูกข้าม");
    const staged = ok.map((f) => ({
      file: f, name: f.name,
      type: f.type.startsWith("image/") ? "image" : f.type.startsWith("video/") ? "video" : f.type.startsWith("audio/") ? "audio" : "file",
      preview: f.type.startsWith("image/") || f.type.startsWith("video/") ? URL.createObjectURL(f) : null,
    }));
    if (!staged.length) return;
    setComposeMode("reply");
    setPendingFiles((p) => [...p, ...staged]);
  }
  // วางรูป/วิดีโอจากคลิปบอร์ด (Ctrl/Cmd+V) ในห้องแชท = แนบรอส่ง — เช่น แคปหน้าจอแล้ววางได้เลย ไม่ต้องเซฟเป็นไฟล์ก่อน
  //   มีแต่ข้อความในคลิปบอร์ด = ปล่อยให้วางลงช่องพิมพ์ตามปกติ
  function onPasteFiles(e) {
    if (!canDropFiles()) return;
    // ก๊อปจาก Excel/Word ได้ทั้งข้อความและรูปตาราง — มีข้อความหลายบรรทัด/คอลัมน์ = ตั้งใจวางข้อความ
    const text = e.clipboardData?.getData("text/plain") || "";
    if (/[\t\n]/.test(text.trim())) return;
    const files = Array.from(e.clipboardData?.items || [])
      .filter((it) => it.kind === "file" && /^(image|video)\//.test(it.type))
      .map((it) => it.getAsFile()).filter(Boolean)
      .map((f, i) => {
        // แคปหน้าจอได้ชื่อ "image.png" ทุกครั้ง — ตั้งชื่อใหม่ให้ไม่ซ้ำ
        if (f.name && !/^image\.\w+$/i.test(f.name)) return f;
        const ext = (f.type.split("/")[1] || "png").replace("jpeg", "jpg");
        return new File([f], `paste-${Date.now()}-${i}.${ext}`, { type: f.type });
      });
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
    setSendMsg(`วางไฟล์แล้ว ${files.length} ไฟล์ — กดส่งเมื่อพร้อม`);
  }
  function removePending(idx) {
    setPendingFiles((p) => { const c = [...p]; const [rm] = c.splice(idx, 1); if (rm?.preview && String(rm.preview).startsWith("blob:")) URL.revokeObjectURL(rm.preview); return c; });
  }
  async function uploadToStorage(file) {
    const ext = (file.name.split(".").pop() || "bin").toLowerCase();
    const path = `${selected.page_id || "p"}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
    const { error } = await supabase.storage.from("chat-media").upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false, cacheControl: STORAGE_CACHE_SECONDS });
    if (error) throw error;
    return supabase.storage.from("chat-media").getPublicUrl(path).data.publicUrl;
  }

  async function prepareSendPreview() {
    if (!selected || sending) return;
    if (lockedBy) { setSendMsg(`🔒 ${lockedBy.who.split("@")[0]} กดตอบห้องนี้ก่อน — ต้องให้ ${lockedBy.who.split("@")[0]} คุยเสร็จก่อนถึงจะส่งได้ (หรือกด "ขอตอบแทน")`); return; }
    const draftText = replyRef.current.trim();   // ข้อความที่เห็นในช่องตอนกด (state reply อาจตามหลังนิดหน่อย)
    const hasText = draftText.length > 0;
    if (!hasText && pendingFiles.length === 0) return;
    if (isCommentChat(selected) && pendingFiles.length) {
      setSendMsg("การตอบใต้คอมเมนต์รองรับข้อความ/อิโมจิเท่านั้น กรุณาลบไฟล์แนบก่อนส่ง");
      return;
    }
    if (savedPickAtRef.current) {
      const c = await savedReplyConflict();
      if (c) { setSendPreview(null); setSendMsg(`🔒 ${c.who} ตอบห้องนี้ไปแล้วเมื่อ ${fmtMsgTime(c.at)} หลังจากคุณกดข้อความบันทึก — ต้องให้ ${c.who} คุยเสร็จก่อน ถ้ายังต้องส่ง ให้ลบร่างแล้วเลือกข้อความใหม่`); return; }
    }
    // ส่งรูป/ไฟล์ที่ไม่มีข้อความประกอบ → ส่งเลย ไม่ต้องเปิดกล่องตัวอย่าง (ไม่มีคำแปลให้รีวิว)
    if (!hasText && pendingFiles.length > 0) {
      await sendReply({ text: "", lang: "", sourceText: "", replyTo: replyTo ? { ...replyTo } : null });
      return;
    }
    setSending(true); setSendMsg("");
    try {
      const { data, error } = await supabase.functions.invoke("messenger-reply", { body: {
        action: "preview", id: selected.id, text_th: draftText,
        force_lang: forceLang !== "auto" ? forceLang : undefined,
      } });
      if (error) { setSendMsg("สร้างตัวอย่างไม่สำเร็จ: " + (await readFunctionErrorMessage(error))); return; }
      if (!data?.ok) { setSendMsg("สร้างตัวอย่างไม่สำเร็จ: " + (data?.error || "")); return; }
      setSendPreview({ text: data.preview_text || draftText, lang: data.lang || "Thai", sourceText: draftText, replyTo: replyTo ? { ...replyTo } : null });
    } finally { setSending(false); }
  }

  async function sendInboxItem(chat, body, identity, batch) {
    if (chat.source !== "line") return supabase.functions.invoke("messenger-reply", { body });
    try {
      const attempt = await lineAttempt([myEmail, chat.id, body.action, identity]);
      const result = await supabase.functions.invoke("messenger-reply", { body: { ...body, line_retry_key: attempt.key } });
      if (result.data?.ok && !result.error) {
        if (batch) batch.push(attempt.finish);
        else attempt.finish();
      }
      return result;
    } catch (error) {
      return { data: { ok: false, error: error.message } };
    }
  }

  async function sendReply(approved = sendPreview) {
    if (!selected || sending) return;
    if (lockedBy) { setSendMsg(`🔒 ${lockedBy.who.split("@")[0]} กดตอบห้องนี้ก่อน — ต้องให้ ${lockedBy.who.split("@")[0]} คุยเสร็จก่อนถึงจะส่งได้ (หรือกด "ขอตอบแทน")`); return; }
    const hasText = replyRef.current.trim().length > 0;
    if (!hasText && pendingFiles.length === 0) return;
    if (isCommentChat(selected) && pendingFiles.length) {
      setSendMsg("การตอบใต้คอมเมนต์รองรับข้อความ/อิโมจิเท่านั้น กรุณาลบไฟล์แนบก่อนส่ง");
      return;
    }
    if (!approved) { await prepareSendPreview(); return; }
    if (savedPickAtRef.current) {
      const c = await savedReplyConflict();
      if (c) { setSendPreview(null); setSendMsg(`🔒 ${c.who} ตอบห้องนี้ไปแล้วเมื่อ ${fmtMsgTime(c.at)} หลังจากคุณกดข้อความบันทึก — ต้องให้ ${c.who} คุยเสร็จก่อน ถ้ายังต้องส่ง ให้ลบร่างแล้วเลือกข้อความใหม่`); return; }
    }
    setSending(true); setSendMsg("");
    // ปิดกล่องอนุมัติทันทีหลังผู้ใช้ยืนยัน เพื่อไม่ให้ดูเหมือนกล่องค้างระหว่างส่งไฟล์/ข้อความ
    setSendPreview(null);

    // Optimistic UI: ข้อความล้วน (ไม่มีไฟล์แนบ) → โชว์บับเบิลทันทีในสถานะ "กำลังส่ง" + เคลียร์ช่องพิมพ์
    // แล้วค่อยแทนที่ด้วยผลจริงเมื่อเซิร์ฟเวอร์ตอบ · ถ้าพลาด ถอนบับเบิลออกและคืนข้อความให้พิมพ์ใหม่
    // (มีไฟล์แนบ/ไม่มีข้อความ = ใช้ flow เดิมทั้งหมด ไม่แตะ)
    const optimistic = hasText && pendingFiles.length === 0;
    const tempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const optAt = new Date().toISOString();
    const sourceText = approved.sourceText || replyRef.current.trim();
    const makeReplyToFields = (src) => ({
      ...(src?.text ? { reply_to_text: src.text } : {}),
      ...(src?.mid ? { reply_to_mid: src.mid } : {}),
      ...(src?.img ? { reply_to_img: src.img } : {}),
      ...(src?.at ? { reply_to_at: src.at } : {}),
    });
    if (optimistic) {
      const optItem = { w: "p", t: approved.text || sourceText, at: optAt, by: myEmail, _tmp: tempId, pending: true, ...makeReplyToFields(approved.replyTo) };
      setSelected((s) => (s ? { ...s, transcript: [...(s.transcript || []), optItem], awaiting_reply: false } : s));
      setReply(""); setReplyTo(null); notifyTyping(true);
    }
    const rollbackOptimistic = () => {
      if (!optimistic) return;
      setSelected((s) => (s ? { ...s, transcript: (s.transcript || []).filter((m) => m._tmp !== tempId) } : s));
      setReply(sourceText); setReplyTo(approved.replyTo || null);
    };

    // Optimistic UI สำหรับไฟล์: โชว์บับเบิลรูป/ไฟล์ทันทีจากพรีวิวในเครื่อง (สถานะกำลังส่ง)
    // + เคลียร์ช่องแนบทันที แล้วค่อยสลับเป็น URL จริงเมื่อเซิร์ฟเวอร์ตอบ · ถ้าพลาด ถอนออก+คืนไฟล์
    const fileLabel = (pf) => pf.type === "image" ? "[รูปภาพ]" : pf.type === "video" ? "[วิดีโอ]" : "[ไฟล์แนบ]";
    const filesSnapshot = pendingFiles;
    const fileTemps = filesSnapshot.map((pf, i) => ({ pf, tmp: `tmpf_${Date.now()}_${i}_${Math.random().toString(36).slice(2)}` }));
    if (fileTemps.length > 0) {
      const optFileItems = fileTemps.map(({ pf, tmp }) => {
        const it = { w: "p", t: fileLabel(pf), at: new Date().toISOString(), by: myEmail, _tmp: tmp, pending: true };
        if ((pf.type === "image" || pf.type === "video") && pf.preview) it.img = pf.preview;
        return it;
      });
      setSelected((s) => (s ? { ...s, transcript: [...(s.transcript || []), ...optFileItems], awaiting_reply: false } : s));
      setPendingFiles([]);   // เคลียร์ช่องแนบทันทีให้ดูส่งไปแล้ว
    }
    const removeFileTemps = () => setSelected((s) => (s ? { ...s, transcript: (s.transcript || []).filter((m) => !fileTemps.some((f) => f.tmp === m._tmp)) } : s));
    let remainingFiles = filesSnapshot;
    const restoreFiles = () => { removeFileTemps(); if (remainingFiles.length) setPendingFiles(remainingFiles); };

    try {
      // อัปโหลดขึ้น storage (ถ้ายังไม่มี URL) แล้วส่งทีละไฟล์
      let prepared;
      try {
        const isLine = selected.source === "line";
        prepared = await Promise.all(fileTemps.map(async (f) => {
          const url = f.pf.url || await uploadToStorage(await compressImage(f.pf.file));
          // LINE ต้องมีรูปตัวอย่างของวิดีโอแยก (ส่ง URL วิดีโอเป็นรูปตัวอย่าง = LINE ปฏิเสธ)
          let previewUrl = f.pf.previewUrl || null;
          if (!previewUrl && isLine && f.pf.type === "video" && f.pf.file) {
            const poster = await videoPoster(f.pf.file);
            if (!poster) throw new Error("ทำรูปตัวอย่างของวิดีโอนี้ไม่ได้ (LINE ต้องมี) — ลองแปลงเป็น .mp4 แล้วส่งใหม่");
            previewUrl = await uploadToStorage(poster);
          }
          return { ...f, url, previewUrl };
        }));
      } catch (er) {
        restoreFiles(); rollbackOptimistic();
        setSendMsg("อัปโหลดไฟล์ไม่สำเร็จ: " + (er?.message || er));
        return;
      }
      remainingFiles = prepared.map(f => ({ ...f.pf, url: f.url, previewUrl: f.previewUrl }));
      for (const { pf, tmp, url, previewUrl } of prepared) {
        const { data, error } = await sendInboxItem(selected, { action: "send_attachment", id: selected.id, url, type: pf.type, filename: pf.name, by: myEmail, preview_url: previewUrl || undefined }, [url, previewUrl, pf.type]);
        if (error) { restoreFiles(); rollbackOptimistic(); setSendMsg("ส่งไฟล์ไม่สำเร็จ: " + (await readFunctionErrorMessage(error))); return; }
        if (!data?.ok) { restoreFiles(); rollbackOptimistic(); setSendMsg("ส่งไฟล์ไม่สำเร็จ: " + (data?.error || "")); return; }
        remainingFiles = remainingFiles.slice(1);
        // reconcile: แทนบับเบิลชั่วคราวด้วยผลจริง (URL จาก storage + message_id)
        setSelected((s) => {
          if (!s) return s;
          const tr = s.transcript || [];
          const idx = tr.findIndex((m) => m._tmp === tmp);
          const real = { w: "p", t: fileLabel(pf), at: idx >= 0 ? tr[idx].at : new Date().toISOString(), by: myEmail, mid: data.message_id || null };
          if (data.img) real.img = data.img;
          if (idx >= 0) { const next = tr.slice(); next[idx] = real; return { ...s, transcript: next }; }
          return { ...s, transcript: [...tr, real] };
        });
      }
      filesSnapshot.forEach((pf) => pf.preview && String(pf.preview).startsWith("blob:") && URL.revokeObjectURL(pf.preview));
      // ส่งข้อความ (ถ้ามี)
      if (hasText) {
        const { data, error } = await sendInboxItem(selected, {
          action: "send", id: selected.id, text_th: sourceText,
          approved_text: approved.text, approved_lang: approved.lang, by: myEmail,
          reply_to_text: approved.replyTo?.text || null, reply_to_mid: approved.replyTo?.mid || null,
          reply_to_img: approved.replyTo?.img || null, reply_to_at: approved.replyTo?.at || null,
          reply_to_quote_token: approved.replyTo?.quoteToken || null,
          force_lang: forceLang !== "auto" ? forceLang : undefined,
          comment_reply_mode: isCommentChat(selected) ? "public" : undefined,
        }, [sourceText, approved.text, approved.lang, approved.replyTo?.mid, approved.replyTo?.at]);
        if (error) { rollbackOptimistic(); if (selected.source === "line") setSendPreview(approved); setFailedText(approved.text || sourceText); setSendMsg("ส่งไม่สำเร็จ: " + (await readFunctionErrorMessage(error))); return; }
        if (!data?.ok) { rollbackOptimistic(); if (selected.source === "line") setSendPreview(approved); setFailedText(approved.text || sourceText); setSendMsg("ส่งไม่สำเร็จ: " + (data?.error || "")); return; }
        setFailedText("");
        const realItem = { w: "p", t: data.sent_text, at: optAt, by: myEmail, mid: data.message_id || null, ...(data.quote_token ? { quote_token: data.quote_token } : {}), ...(data.reply_to_text ? { reply_to_text: data.reply_to_text } : {}), ...(data.reply_to_mid ? { reply_to_mid: data.reply_to_mid } : {}), ...(data.reply_to_img ? { reply_to_img: data.reply_to_img } : {}), ...(data.reply_to_at ? { reply_to_at: data.reply_to_at } : {}) };
        setSelected((s) => {
          if (!s) return s;
          const tr = s.transcript || [];
          const idx = optimistic ? tr.findIndex((m) => m._tmp === tempId) : -1;
          if (idx >= 0) { const next = tr.slice(); next[idx] = realItem; return { ...s, transcript: next, awaiting_reply: false }; }
          return { ...s, transcript: [...tr, realItem], awaiting_reply: false };
        });
        if (!optimistic) { setReply(""); setReplyTo(null); }
        setSendPreview(null);
        setSendMsg(`${data.delivery_mode === "human_agent" ? "ส่งติดตามด้วย Human Agent แล้ว" : data.via === "comment_public" ? "ตอบใต้คอมเมนต์แล้ว" : data.via === "private_reply" ? "ส่ง DM แล้ว" : "ส่งแล้ว"} (${data.lang}) ✓`);
        logActivity("send_reply", { id: selected.id, customer_name: selected.customer_name, page_id: selected.page_id, lang: data.lang, via: data.via });
      } else {
        setSelected((s) => (s ? { ...s, awaiting_reply: false } : s));
        setReply(""); setReplyTo(null); setSendPreview(null);
        setSendMsg("ส่งไฟล์แล้ว ✓");
        logActivity("send_file", { id: selected.id, customer_name: selected.customer_name, page_id: selected.page_id });
      }
      setEmojiOpen(false);
      loadList();
    } finally { setSending(false); }
  }

  async function loadSavedPatterns() {
    const { data } = await supabase.from("settings").select("value").eq("key", "saved_reply_patterns").maybeSingle();
    const list = Array.isArray(data?.value) ? data.value : [];
    setSavedPatterns(list);
    return list;
  }
  useEffect(() => { loadSavedPatterns(); }, []);   // ชิปแพทเทิร์นเหนือช่องพิมพ์บนมือถือต้องเห็นตั้งแต่เปิดแชท
  useEffect(() => { if (savedOpen) loadSavedPatterns(); }, [savedOpen]);
  // อ่านค่าล่าสุดก่อนเขียนทุกครั้ง กันทับแพทเทิร์นที่คนอื่นเพิ่งบันทึก
  async function writeSavedPatterns(mutate) {
    const next = mutate(await loadSavedPatterns());
    const { error } = await supabase.from("settings").upsert({ key: "saved_reply_patterns", value: next, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) { setSendMsg("บันทึกแพทเทิร์นไม่สำเร็จ: " + error.message); return; }
    setSavedPatterns(next);
  }
  function startSavePattern() {
    if (!patternPick.length) return;
    setPatternName(patternPick.map((id) => savedReplies.find((x) => x.id === id)?.title).filter(Boolean).slice(0, 3).join(" → "));
  }
  async function savePattern() {
    const name = String(patternName || "").trim();
    if (!patternPick.length || !name) return;
    await writeSavedPatterns((list) => [...list, { id: `p_${Date.now().toString(36)}`, name, ids: patternPick, by: myEmail, at: new Date().toISOString() }]);
    setPatternName(null);
  }
  async function deletePattern(p) {
    if (patternDel !== p.id) { setPatternDel(p.id); return; }   // กดครั้งแรก = ถามยืนยัน
    setPatternDel(null);
    await writeSavedPatterns((list) => list.filter((x) => x.id !== p.id));
  }
  function applyPattern(p) {
    if (!savedPickAtRef.current) savedPickAtRef.current = Math.max(1, ...(selected?.transcript || []).filter((m) => m?.w === "p" && !m.pending && !m._tmp).map((m) => new Date(m.at || 0).getTime() || 0));
    setPatternMode(true);
    setPatternPick(p.ids.filter((id) => savedReplies.some((x) => x.id === id)));
  }

  // ส่งแพทเทิร์นข้อความบันทึก — รูปของแต่ละอันก่อน แล้วตามด้วยข้อความ · เว้น 2–5 วิระหว่างทุกชิ้น
  // ข้อความส่งแบบเดียวกับไม่ผ่านกล่องตัวอย่าง (เซิร์ฟเวอร์แปลให้เองตามภาษาหัวแชท · LINE ส่งไทยตรง)
  async function sendPattern() {
    if (!selected || sending || patternRun) return;
    if (lockedBy) { setSendMsg(`🔒 ต้องให้ ${lockedBy.who.split("@")[0]} คุยเสร็จก่อน`); return; }
    const picks = patternPick.map((id) => savedReplies.find((x) => x.id === id)).filter(Boolean);
    if (!picks.length) return;
    const comment = isCommentChat(selected);
    if (comment && picks.some((x) => x.images.length)) { setSendMsg("การตอบใต้คอมเมนต์ส่งรูปไม่ได้ — เอาข้อความที่มีรูปออกจากแพทเทิร์นก่อน"); return; }
    if (savedPickAtRef.current) {
      const c = await savedReplyConflict();
      if (c) { setSendMsg(`🔒 ${c.who} ตอบห้องนี้ไปแล้วเมื่อ ${fmtMsgTime(c.at)} หลังจากคุณเปิดข้อความบันทึก — ต้องให้ ${c.who} คุยเสร็จก่อน`); return; }
    }
    const steps = picks.flatMap((x) => [
      ...x.images.map((url) => ({ kind: "img", url, title: x.title })),
      ...(x.message.trim() ? [{ kind: "text", text: x.message.trim(), title: x.title }] : []),
    ]);
    if (!steps.length) return;
    const chat = selected;
    const append = (item) => setSelected((s) => (s && s.id === chat.id ? { ...s, transcript: [...(s.transcript || []), item], awaiting_reply: false } : s));
    patternStopRef.current = false;
    setSavedOpen(false); setSending(true); setSendMsg(""); setPatternRun({ done: 0, total: steps.length });
    let done = 0;
    const confirmed = [];
    try {
      for (const st of steps) {
        if (patternStopRef.current) break;
        if (done > 0) {
          const wait = 2000 + Math.floor(Math.random() * 3000);
          const until = Date.now() + wait;
          while (Date.now() < until && !patternStopRef.current) await new Promise((r) => setTimeout(r, 200));
          if (patternStopRef.current) break;
        }
        const body = st.kind === "img"
          ? { action: "send_attachment", id: chat.id, url: st.url, type: "image", filename: "saved-image", by: myEmail }
          : { action: "send", id: chat.id, text_th: st.text, by: myEmail,
              force_lang: forceLang !== "auto" ? forceLang : undefined,
              comment_reply_mode: comment ? "public" : undefined };
        const { data, error } = await sendInboxItem(chat, body, ["pattern", steps, done, body.force_lang], confirmed);
        if (error || !data?.ok) {
          const why = error ? await readFunctionErrorMessage(error) : (data?.error || "");
          setSendMsg(`ส่งแพทเทิร์นหยุดที่ "${st.title || "(ไม่มีชื่อ)"}" (ส่งไปแล้ว ${done}/${steps.length}): ${why}`);
          return;
        }
        const at = new Date().toISOString();
        append(st.kind === "img"
          ? { w: "p", t: "[รูปภาพ]", at, by: myEmail, mid: data.message_id || null, ...(data.img ? { img: data.img } : {}) }
          : { w: "p", t: data.sent_text, at, by: myEmail, mid: data.message_id || null });
        done++;
        setPatternRun({ done, total: steps.length });
      }
      setSendMsg(patternStopRef.current ? `หยุดส่งแพทเทิร์นแล้ว (ส่งไป ${done}/${steps.length})` : `ส่งแพทเทิร์นครบ ${done} ชิ้น ✓`);
      if (!patternStopRef.current) { confirmed.forEach(finish => finish()); setPatternPick([]); setPatternMode(false); }
      // ส่งแพทเทิร์นแล้ว = เห็นห้องนี้ล่าสุดแล้ว ไม่ต้องเช็คชนกับข้อความบันทึกที่กดไว้ก่อนส่งอีก
      if (done > 0) savedPickAtRef.current = 0;
      logActivity("send_pattern", { id: chat.id, customer_name: chat.customer_name, page_id: chat.page_id, sent: done, total: steps.length });
      loadList();
    } finally { setSending(false); setPatternRun(null); notifyTyping(true); }
  }

  // บล็อก/ปลดบล็อก — block-customer บล็อกในเพจ Facebook ด้วย (IG/LINE บล็อกได้เฉพาะในระบบนี้)
  //   spam = มาจากการเลือกสถานะ "สแปม" (บล็อกทันทีไม่ต้องยืนยัน — Danai เลือก 14 ธ.ค. 69) · ตั้ง lead_interest = spam ที่ server
  async function blockCustomer(id, block, { spam = false } = {}) {
    if (!id || blocking) return false;
    if (block && !spam && !window.confirm(isTelegramPage(selected?.page_id) ? "บล็อกแชทนี้เป็นสแปม? แชทจะถูกซ่อนจากลิสต์ในเว็บ แต่ลูกค้ายังส่งข้อความใน Telegram ได้" : "บล็อกแชทนี้เป็นสแปม? แชทจะถูกซ่อนจากลิสต์ และบล็อกในเพจ Facebook ด้วย (ลูกค้าส่งข้อความหาเพจไม่ได้จนกว่าจะปลดบล็อก)")) return false;
    setBlocking(true); setSendMsg("");
    try {
      const { data, error } = await supabase.functions.invoke("block-customer", { body: { id, block, spam: spam || undefined } });
      if (error || !data?.ok) { setSendMsg((block ? "บล็อกไม่สำเร็จ: " : "ปลดบล็อกไม่สำเร็จ: ") + (data?.error || (error ? await readFunctionErrorMessage(error) : "") || "ลองใหม่อีกครั้ง")); return false; }
      logActivity(block ? "block_customer" : "unblock_customer", { id, customer_name: selected?.customer_name, spam, meta: data.meta?.ok ? "ok" : (data.meta?.error || data.meta?.skipped || null) });
      setList((l) => (l || []).filter((x) => x.id !== id));   // ออกจากลิสต์ปัจจุบันทันที
      setSelected((s) => (s && s.id === id ? null : s));
      const metaNote = data.meta?.ok ? (block ? " · บล็อกในเพจ Facebook แล้ว" : " · ปลดบล็อกในเพจ Facebook แล้ว")
        : data.meta?.error ? ` · ⚠️ ${block ? "บล็อก" : "ปลดบล็อก"}ในเพจ Facebook ไม่สำเร็จ: ${data.meta.error}`
        : data.meta?.skipped ? ` · ${data.meta.skipped}` : "";
      setSendMsg((block ? `${spam ? "ตั้งเป็นสแปมและบล็อกแล้ว" : "บล็อกแล้ว"} ✓ (ย้ายไป "บล็อกไว้ (สแปม)")` : "ปลดบล็อกแล้ว ✓") + metaNote);
      return true;
    } finally { setBlocking(false); }
  }

  // เลือกสถานะลูกค้า (เปิดบัญชี/สนใจ/ไม่สนใจ/สแปม) — สแปม = บล็อก · ออกจากสแปม = ปลดบล็อกก่อน
  async function setLeadStatus(row, key) {
    if (!row?.id) return;
    const cur = row.lead_interest;
    if (key === "spam") { if (cur !== "spam") await blockCustomer(row.id, true, { spam: true }); return; }
    if (cur === "spam" || row.blocked_at) {
      const ok = await blockCustomer(row.id, false);
      if (!ok) return;
    }
    await leadInterestAction(row.id, { action: "set", level: cur === key ? null : key });
  }

  // สถานะลูกค้า — เขียนผ่าน edge function chat-lead-screen (action set) เท่านั้น (หน้าเว็บไม่มีสิทธิ์เขียนคอลัมน์นี้)
  //   screen = ให้ AI อ่านแชทนี้ตอนนี้ · set = แอดมินตั้งเอง (level null = ล้าง ให้ AI ประเมินใหม่ครั้งหน้า)
  async function leadInterestAction(id, body) {
    setLeadBusy({ id });
    const { data, error } = await supabase.functions.invoke("chat-lead-screen", { body: { ...body, id } });
    if (error || !data?.ok) {
      const msg = data?.error || (error ? await readFunctionErrorMessage(error) : "") || "ไม่สำเร็จ";
      setLeadBusy({ id, error: msg });
      return;
    }
    const patch = {};
    for (const k of ["lead_interest", "lead_interest_reason", "lead_interest_at", "lead_interest_by"]) if (k in data) patch[k] = data[k];
    setSelected((s) => (s && s.id === id ? { ...s, ...patch } : s));
    setList((l) => (l || []).map((x) => (x.id === id ? { ...x, ...patch } : x)));
    setLeadBusy(null);
    logActivity("set_lead_interest", { id, action: body.action, level: patch.lead_interest ?? null });
  }

  async function setStage(id, stage) {
    const nowIso = new Date().toISOString();
    // เขียนได้เฉพาะคอลัมน์ที่ฝั่งเว็บมีสิทธิ์จริง (stage, stage_manual, updated_at)
    //
    // ของเดิมส่ง classified_by / needs_ai / needs_verify / account_opened_at ไปด้วย ซึ่ง role
    // authenticated ไม่มีสิทธิ์ UPDATE → Postgres ปฏิเสธทั้งคำสั่ง แล้วโค้ดก็ไม่เช็ค error
    // ผลคือกดเปลี่ยนสถานะจากหน้าตอบแชทแล้วไม่มีอะไรเกิดขึ้นเลย แต่หน้าจอโชว์ว่าเปลี่ยนแล้ว
    // (จนกระทั่ง poll รอบถัดไปดึงค่าเดิมจากฐานข้อมูลกลับมา)
    //
    // account_opened_at ให้ฝั่งเซิร์ฟเวอร์ตั้ง (push-lead-status) เพราะคอลัมน์นั้นกันไว้ไม่ให้ client แก้
    const patch = { stage, stage_manual: stage, updated_at: nowIso };
    const previous = { stage: selected?.stage, stage_manual: selected?.stage_manual };
    setSelected((s) => (s && s.id === id ? { ...s, ...patch } : s));
    setList((l) => (l || []).map((x) => x.id === id ? { ...x, ...patch } : x));
    const { error } = await supabase.from("chat_customers").update(patch).eq("id", id);
    if (error) {
      // คืนค่าเดิมบนหน้าจอ ไม่ให้เห็นสถานะที่ไม่ได้บันทึกจริง
      setSelected((s) => (s && s.id === id ? { ...s, ...previous } : s));
      setList((l) => (l || []).map((x) => x.id === id ? { ...x, ...previous } : x));
      setStageSync({ id, state: "error", note: `บันทึกระยะไม่สำเร็จ: ${error.message || "ไม่ทราบสาเหตุ"}` });
      return;
    }
    logActivity("set_stage", { id, stage, customer_name: selected?.id === id ? selected?.customer_name : undefined });
    pushStageToMeta(id, stage);
  }

  // ส่งสถานะขึ้น Meta (Conversions API) ให้ "ระยะข้อมูลลูกค้า" ใน Leads Center ขยับตาม
  // Meta ไม่มี API ให้ตั้งค่า dropdown นั้นตรง ๆ — ทางเดียวคือส่ง event เข้า dataset ของเพจ
  // เงื่อนไขของ Meta: รับ event ย้อนหลังไม่เกิน 7 วันนับจากข้อความล่าสุด
  async function pushStageToMeta(id, stage) {
    setStageSync({ id, state: "saving", note: "" });
    // ส่งสองอย่าง: event ให้ระบบโฆษณาเรียนรู้ + ติดป้ายชื่อระยะให้เห็นในกล่องข้อความของ Meta
    const [event, label] = await Promise.all([pushLeadStageToMeta(id), pushStageLabelToMeta(id, stage)]);
    if (event.state === "error") {
      setStageSync({ id, state: "error", note: event.note });
      return;
    }
    if (label.state === "error") {
      setStageSync({ id, state: "error", note: `ส่ง event สำเร็จ แต่ติดป้ายระยะไม่ได้: ${label.note}` });
      return;
    }
    setStageSync({ id, state: event.state, note: event.state === "skipped" ? (SKIP_NOTE[stage] || event.note) : event.note });
  }
  async function confirmInstagramAccountOpened() {
    if (!selected || selected.source !== "instagram") return;
    setLabelMsg({ type: "loading", text: "กำลังบันทึกลูกค้าเปิดบัญชีใหม่..." });
    await setStage(selected.id, "account_opened");
    setLabelMsg({ type: "ok", text: "✓ บันทึกเปิดบัญชีใหม่แล้ว — รวมใน Analytics และ Export" });
  }
  // ทำเครื่องหมายอ่านแล้ว/ยังไม่อ่าน เอง (คุมจุดแดง)
  async function setUnread(val) {
    if (!selected) return;
    return setUnreadById(selected.id, val);
  }
  // ใช้ได้ทั้งห้องที่เปิดอยู่และแถวในลิสต์ (ปัดซ้ายบนมือถือ)
  async function setUnreadById(id, val) {
    setSelected((s) => (s ? { ...s, unread: val } : s));
    setList((l) => (l || []).map((x) => (x.id === id ? { ...x, unread: val } : x)));
    if (val) {
      await supabase.from("chat_customers").update({ unread: true, updated_at: new Date().toISOString() }).eq("id", id);
    } else {
      // อ่านแล้ว → แจ้ง Meta (mark_seen) ด้วย กันซิงก์ดึงจุดแดงกลับ
      await supabase.functions.invoke("messenger-reply", { body: { action: "mark_seen", id } });
    }
    loadList();
    updateAppBadge();   // อัปเดตจุดแดงบนไอคอนทันที
  }
  // อ่านแล้วทั้งหมด — เคลียร์จุดแดงของ "ทุกห้องที่เข้าขอบเขตนี้ในฐานข้อมูล"
  //
  // รอบก่อนผมเคลียร์เฉพาะห้องใน list ที่โหลดไว้ ซึ่ง query จำกัด 200 ห้อง
  // ระบบมีค้างอ่าน 145 ห้องจากลูกค้า 1,400+ คน กดแล้วจุดแดงบนแท็บไม่หาย
  // เพราะตัวนับจุดแดงนับจากฐานข้อมูลทั้งหมด ไม่ใช่จาก list → ดูเหมือนปุ่มใช้ไม่ได้
  // ตอนนี้ให้ฐานข้อมูลอัปเดตตามขอบเขตเดียวกับตัวนับจุดแดง (RPC app_mark_read_scope)
  //
  // ไม่ยิง mark_seen ไป Meta ทีละห้องเพราะ 145 ห้อง = 145 คำขอ เสี่ยงชน rate limit
  // แต่เขียน read_at ให้ทุกห้อง ซึ่งเป็นตัวที่ตัวซิงก์ใช้ตัดสิน จุดแดงจึงไม่เด้งกลับ
  const [markAllBusy, setMarkAllBusy] = useState(false);
  // ยืนยันในตัวปุ่มเอง ไม่ใช้ window.confirm
  //
  // เบราว์เซอร์บนมือถือหลายตัว (และ webview ในแอป) ไม่เด้งกล่อง confirm ให้เลย
  // ผลคือกดปุ่มแล้วเงียบ ไม่มีอะไรเกิดขึ้น — ตรงกับที่รายงานว่า "ฟีเจอร์อ่านทั้งหมดใช้ไม่ได้"
  const [markAllArmed, setMarkAllArmed] = useState(false);
  const [markAllMsg, setMarkAllMsg] = useState("");        // ผลลัพธ์โชว์ข้างปุ่ม (เห็นได้แม้ไม่ได้เปิดห้องแชท)
  useEffect(() => {
    if (!markAllArmed) return;
    const t = setTimeout(() => setMarkAllArmed(false), 5000);   // ไม่กดยืนยันใน 5 วิ = ยกเลิกเอง
    return () => clearTimeout(t);
  }, [markAllArmed]);
  const scopeUnreadCount = () => (
    listTab === "line" ? lineUnreadCount
    : listTab === "telegram" ? telegramUnreadCount
    : listTab === "instagram" ? instagramUnreadCount
    : listTab === "comments" ? commentUnreadCount
    : listTab === "all" ? messengerUnreadCount
    : messengerUnreadCount + lineUnreadCount + telegramUnreadCount + instagramUnreadCount + (INBOX_COMMENTS_ENABLED ? commentUnreadCount : 0)
  );
  async function markAllRead() {
    const scope = listTab === "all" ? "messenger" : listTab === "everything" ? "all" : listTab;
    const total = scopeUnreadCount();
    if (!total) return;
    const pageIds = currentPageIds();          // ว่าง = ไม่จำกัดเพจ (ตามที่เลือกไว้ด้านบน)
    if (!markAllArmed) { setMarkAllArmed(true); return; }   // กดแรก = ถามยืนยัน, กดสอง = ทำจริง
    setMarkAllArmed(false);
    setMarkAllBusy(true);
    const { data, error } = await supabase.rpc("app_mark_read_scope", {
      p_scope: scope,
      p_page_ids: pageIds.length ? pageIds : null,
    });
    setMarkAllBusy(false);
    if (error) { setMarkAllMsg("✗ ไม่สำเร็จ: " + error.message); return; }
    const now = new Date().toISOString();
    (list || []).forEach((x) => { if (x.unread) markReadLocally(x.id); });
    setList((l) => (l || []).map((x) => (x.unread ? { ...x, unread: false, read_at: now } : x)));
    setSelected((sel) => (sel?.unread ? { ...sel, unread: false, read_at: now } : sel));
    setMarkAllMsg(`✓ อ่านแล้ว ${Number(data) || 0} ห้อง`);
    await loadList();
    await Promise.all([
      loadCommentUnreadCount(),
      loadMessengerUnreadCount(),
      ...(INBOX_LINE_OA_ENABLED ? [loadLineUnreadCount()] : []),
      ...(INBOX_INSTAGRAM_ENABLED ? [loadInstagramUnreadCount()] : []),
      loadTelegramUnreadCount(),
    ]);
    updateAppBadge();
    logActivity("mark_all_read", { scope, count: Number(data) || 0 });
  }
  async function pushLabel(id) {
    setLabelMsg({ type: "loading", text: "กำลังส่งป้ายไป Meta..." });
    const { data, error } = await supabase.functions.invoke("meta-push-labels", { body: { id } });
    if (error || !data?.ok) { setLabelMsg({ type: "err", text: data?.error || (error ? await readFunctionErrorMessage(error) : "ส่งป้ายไม่สำเร็จ — ลองใหม่ได้") }); return; }
    const r0 = data.results?.[0];
    logActivity("push_label", { id, label: r0?.label, assigned: !!r0?.assigned });
    if (r0?.assigned) setLabelMsg({ type: "ok", text: `✓ ติดป้าย "${r0.label}" บน Meta แล้ว` });
    else if (r0?.skipped) setLabelMsg({ type: "ok", text: "✓ มีป้ายสร้างคอนเวอร์ชั่นบน Meta อยู่แล้ว (ข้าม)" });
    else setLabelMsg({ type: "err", text: r0?.error || "ส่งป้ายไม่สำเร็จ — ลองใหม่ได้" });
  }
  // กล่องสถานะผลการส่งป้าย — สีเด่น อยู่ติดปุ่ม
  const LabelMsgBox = () => !labelMsg ? null : (
    <div className={`mt-2 text-sm font-medium rounded-lg px-3 py-2 flex items-center gap-2 ${
      labelMsg.type === "ok" ? "bg-emerald-700 text-white" : labelMsg.type === "err" ? "bg-rose-600 text-white" : "bg-blue-600 text-white"
    }`}>
      {labelMsg.type === "loading" && <Loader2 className="animate-spin shrink-0" size={15} />}
      <span className="min-w-0 break-words">{labelMsg.text}</span>
    </div>
  );

  // บันทึกโน้ตส่วนตัว — เรียกตอน blur ช่องพิมพ์ ไม่ save ทุกตัวอักษร
  async function saveNotes() {
    if (!selected) return;
    const id = selected.id;
    const value = notesDraft.trim();
    if (value === (selected.notes || "")) return;
    setNotesSaving(true);
    try {
      await supabase.from("chat_customers").update({ notes: value, updated_at: new Date().toISOString() }).eq("id", id);
      setSelected((s) => (s && s.id === id ? { ...s, notes: value } : s));
      setList((l) => (l || []).map((x) => (x.id === id ? { ...x, notes: value } : x)));
    } finally {
      setNotesSaving(false);
    }
  }
  async function persistTags(id, nextTags, previousTags, opts = {}) {
    const { error } = await supabase.from("chat_customers").update({ tags: nextTags, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) {
      setSelected((s) => (s && s.id === id ? { ...s, tags: previousTags } : s));
      setList((l) => (l || []).map((x) => (x.id === id ? { ...x, tags: previousTags } : x)));
      setTagMsg(`บันทึกแท็กไม่สำเร็จ: ${error.message || "ตรวจสอบฐานข้อมูลแล้วลองใหม่"}`);
      return false;
    }
    // skipMirror: กำลังซิงก์ "ขาเข้า" จากป้าย Meta จริง (ดูอ่านค่ามาจากหัวแชทแล้ว) ไม่ต้องส่งกลับขึ้น Meta ซ้ำ
    // ไม่งั้นจะเป็นการยิงป้ายที่มีอยู่แล้วซ้ำวนไปมาโดยเปล่าประโยชน์
    if (opts.skipMirror) return true;
    const src = selected?.id === id ? selected?.source : null;
    if (src === "line") {
      // LINE: แท็กแชทไม่มี API — ซิงก์เป็น "กลุ่มผู้ชม" แทน
      // ส่งไปเฉพาะแท็กที่เปลี่ยน (ทั้งที่เพิ่มและที่ถอด เพราะกลุ่มของแท็กที่ถอดต้องถูกปรับด้วย)
      const before = new Set(previousTags || []);
      const after = new Set(nextTags || []);
      const changed = [...new Set([...before, ...after])].filter((t) => before.has(t) !== after.has(t));
      syncLineAudiences(id, changed);
    } else if (src !== "comment" && src !== "telegram" && !String(id).startsWith("fbc_") && !String(id).startsWith("tg_")) {
      mirrorTagsToMeta(id);
    }
    return true;
  }

  // ส่งแท็กในเว็บขึ้นไปเป็นป้ายกำกับของเพจใน Meta — ทำหลังบันทึกลงฐานข้อมูลสำเร็จแล้ว
  // ฝั่ง server ทำแบบ "ปรับให้ตรงกัน" จึงส่งแค่ id พอ ไม่ต้องบอกว่าติดหรือถอดอะไร
  // และเรียกซ้ำได้ ถ้ารอบไหนพลาด รอบถัดไปจะตามเก็บเอง
  // LINE: ส่งแท็กที่เปลี่ยนไปปรับ "กลุ่มผู้ชม" ของ LINE OA
  // แท็กแชทของ LINE ไม่มี API (ทุก endpoint ตอบ 404) กลุ่มผู้ชมคือทางเดียวที่ส่งเข้าได้
  // ฝั่ง server ทำแบบปรับให้ตรงกัน: เพิ่มคนใช้กลุ่มเดิม ถ้ามีคนถูกถอดต้องสร้างกลุ่มใหม่
  async function syncLineAudiences(id, changedTags) {
    if (!changedTags?.length) return;
    setMetaSync({ id, channel: "line", state: "saving", note: "" });
    try {
      const { data, error } = await supabase.functions.invoke("line-audiences", {
        body: { action: "sync", tags: changedTags },
      });
      if (error || !data?.ok) {
        setMetaSync({ id, channel: "line", state: "error", note: data?.error || (await readFunctionErrorMessage(error)) || "ซิงก์กลุ่มผู้ชมไม่สำเร็จ" });
        return;
      }
      const bad = (data.results || []).find((r) => r.action === "failed");
      if (bad) {
        setMetaSync({ id, channel: "line", state: "error", note: `${bad.tag}: ${bad.error || "ไม่สำเร็จ"}` });
        return;
      }
      setMetaSync({ id, channel: "line", state: "ok", note: "" });
    } catch (e) {
      setMetaSync({ id, channel: "line", state: "error", note: e instanceof Error ? e.message : String(e) });
    }
  }

  // ดึง "ชื่อป้ายที่เพจมีอยู่จริงใน Meta" มาทำเป็นตัวเลือกให้กด (ครั้งเดียวต่อเพจ)
  // นี่คือทิศทาง Meta → เว็บ เท่าที่ Meta เปิดให้ทำได้ คืออ่านได้แค่ "รายชื่อป้าย"
  // ไม่ได้บอกว่าลูกค้ารายไหนติดป้ายอะไร (ทุก endpoint ที่อ่านย้อนกลับถูกปิดหมด)
  // ผลคือชื่อป้ายสองฝั่งเป็นชุดเดียวกัน แอดมินกดจากเว็บแล้วไปโผล่ใน Meta ตรงป้ายเดิม
  useEffect(() => {
    const pageId = selected?.page_id ? String(selected.page_id) : "";
    if (!pageId || selected?.source === "line" || selected?.source === "telegram" || selected?.source === "comment" || metaLabelPageRef.current === pageId) return;
    metaLabelPageRef.current = pageId;
    let alive = true;
    (async () => {
      const { data } = await supabase.functions.invoke("chat-labels", { body: { action: "list", page_id: pageId } });
      if (alive && data?.ok) setMetaLabelNames((data.labels || []).map((l) => l.name).filter(Boolean));
    })();
    return () => { alive = false; };
  }, [selected?.page_id, selected?.source]);

  async function mirrorTagsToMeta(id) {
    setMetaSync({ id, state: "saving", note: "" });
    try {
      const { data, error } = await supabase.functions.invoke("chat-labels", { body: { action: "mirror", id } });
      if (error || !data?.ok) {
        setMetaSync({ id, state: "error", note: data?.error || (await readFunctionErrorMessage(error)) || "ซิงก์ไม่สำเร็จ" });
        return;
      }
      if (data.unsupported) {
        setMetaSync({ id, state: "unsupported", note: data.note || "ช่องทางนี้ไม่มีป้ายกำกับของ Meta" });
        return;
      }
      const failed = Array.isArray(data.failed) ? data.failed : [];
      if (failed.length) {
        setMetaSync({ id, state: "error", note: `${failed[0].name}: ${failed[0].error}` });
        return;
      }
      setMetaSync({ id, state: "ok", note: "" });
      // แท็กที่เพิ่งส่งขึ้น Meta สำเร็จแล้ว ให้ MetaLabels ที่หัวแชทดึงป้ายใหม่ จะได้เห็นตรงกันทันที
      // ไม่ต้องรอสลับห้องแชทไปมาก่อนถึงจะอัปเดต
      setMetaLabelsRefreshToken((t) => t + 1);
    } catch (e) {
      setMetaSync({ id, state: "error", note: e instanceof Error ? e.message : String(e) });
    }
  }
  async function addTag(raw) {
    const value = raw.trim();
    if (!value || !selected) return;
    const id = selected.id;
    const previousTags = Array.isArray(selected.tags) ? selected.tags : [];
    const nextTags = Array.from(new Set([...previousTags, value]));
    setTagDraft("");
    setTagMsg("");
    setSelected((s) => (s && s.id === id ? { ...s, tags: nextTags } : s));
    setList((l) => (l || []).map((x) => (x.id === id ? { ...x, tags: nextTags } : x)));
    await persistTags(id, nextTags, previousTags);
  }
  async function removeTag(tag) {
    if (!selected) return;
    const id = selected.id;
    const previousTags = Array.isArray(selected.tags) ? selected.tags : [];
    const nextTags = previousTags.filter((t) => t !== tag);
    setTagMsg("");
    setSelected((s) => (s && s.id === id ? { ...s, tags: nextTags } : s));
    setList((l) => (l || []).map((x) => (x.id === id ? { ...x, tags: nextTags } : x)));
    await persistTags(id, nextTags, previousTags);
  }
  // แท็กลัดกดครั้งเดียว — ใช้บ่อยสุดคือเช็คว่าลูกค้าเปิดบัญชีกับเราหรือยัง กันพิมพ์เองทุกครั้ง
  // ติดแท็กหนึ่งจะดึงอีกแท็กที่ตรงข้ามออกให้อัตโนมัติ (กันติดค้างทั้งสองสถานะพร้อมกัน)
  // แท็กลัด — เป็นตัวแก้ผลจัดประเภทในหน้า "แอดไหนได้ลูกค้า" ด้วย
  // (🔁/🆕 ชนะการคำนวณจากเวลา เพราะแอดมินที่คุยเองรู้ดีกว่านาฬิกา)
  const QUICK_TAGS = [
    { label: "✅ เปิดบัญชีแล้ว", opposite: "❌ ยังไม่เปิดบัญชี" },
    { label: "❌ ยังไม่เปิดบัญชี", opposite: "✅ เปิดบัญชีแล้ว" },
    { label: "🔁 ลูกค้าเก่า", opposite: "🆕 ลูกค้าใหม่" },
    { label: "🆕 ลูกค้าใหม่", opposite: "🔁 ลูกค้าเก่า" },
  ];
  // ป้ายลัด 4 ตัวในแผงข้อมูล กับป้าย Meta ดิบที่หัวแชท (MetaLabels) เป็นคนละระบบ คนละตาราง
  // (tags ใน chat_customers vs. ป้ายจริงบน Meta) เดิมกดติด/ถอดจากหัวแชทแล้วป้ายลัดในแผงข้อมูล
  // ไม่ขยับตาม ดูเหมือนไม่ซิงก์กัน — ให้ป้ายลัด 4 ตัวยึดตามสิ่งที่ติดจริงบน Meta เสมอ
  // (ทิศทางเดียว Meta -> tags เท่านั้น ไม่ mirror กลับ กันยิงป้ายซ้ำวนไม่รู้จบ)
  function syncQuickTagsFromMeta(names) {
    if (!selected) return;
    const id = selected.id;
    const metaSet = new Set(names || []);
    const quickTexts = QUICK_TAGS.map((q) => q.label);
    const previousTags = Array.isArray(selected.tags) ? selected.tags : [];
    const others = previousTags.filter((t) => !quickTexts.includes(t));
    const fromMeta = quickTexts.filter((t) => metaSet.has(t));
    const nextTags = [...others, ...fromMeta];
    if ([...previousTags].sort().join(" ") === [...nextTags].sort().join(" ")) return;
    setSelected((s) => (s && s.id === id ? { ...s, tags: nextTags } : s));
    setList((l) => (l || []).map((x) => (x.id === id ? { ...x, tags: nextTags } : x)));
    persistTags(id, nextTags, previousTags, { skipMirror: true });
  }
  async function toggleQuickTag(label, opposite) {
    if (!selected) return;
    const id = selected.id;
    const has = (selected.tags || []).includes(label);
    const base = (selected.tags || []).filter((t) => t !== opposite);
    const previousTags = Array.isArray(selected.tags) ? selected.tags : [];
    const nextTags = has ? base.filter((t) => t !== label) : Array.from(new Set([...base, label]));
    setTagMsg("");
    setSelected((s) => (s && s.id === id ? { ...s, tags: nextTags } : s));
    setList((l) => (l || []).map((x) => (x.id === id ? { ...x, tags: nextTags } : x)));
    await persistTags(id, nextTags, previousTags);
  }
  // สรุปบทสนทนา — กดเอง ไม่ auto (ต้นทุนเรียก AI ทุกครั้ง)
  async function summarizeConversation() {
    if (!selected || summarizing) return;
    const id = selected.id;
    setSummarizing(true); setSummaryError("");
    try {
      const { data, error } = await supabase.functions.invoke("messenger-reply", { body: { action: "summarize", id } });
      if (error || !data?.ok) { setSummaryError(data?.error || (error ? await readFunctionErrorMessage(error) : "สรุปไม่สำเร็จ ลองใหม่ได้")); return; }
      setSelected((s) => (s && s.id === id ? { ...s, ai_summary: data.summary, ai_summary_at: data.summarized_at } : s));
      logActivity("summarize_chat", { id });
    } finally {
      setSummarizing(false);
    }
  }
  // แผงโน้ต/แท็ก/สรุปบทสนทนา — ใช้ร่วมกันทั้งแผงมือถือและแผงข้อมูลเดสก์ท็อป
  //
  // แยกระบบตามช่องทาง: ฝั่ง Meta (Messenger/Instagram) ใช้ "ระยะข้อมูลลูกค้า" + "ป้ายกำกับ"
  // ที่ซิงก์ขึ้นไปได้จริง ส่วน LINE ใช้แท็กของระบบเราเท่านั้น
  //
  // ทำไม LINE ไม่ซิงก์: LINE Messaging API ไม่มี endpoint แท็กแชทเลย ตรวจแล้วด้วย token จริง
  //   /v2/bot/chat/tags, /v2/bot/tag/list, /v2/bot/chat/{userId}/tag, /v2/bot/user/{userId}/tags
  //   ตอบ 404 ทุกตัว ขณะที่ /v2/bot/profile/{userId} ตอบ 200 = ไม่ใช่เรื่องสิทธิ์ แต่ไม่มี API
  //   แท็กใน LINE OA Manager อยู่แค่ในหน้าจอของ LINE เอง ดึงหรือส่งจากภายนอกไม่ได้
  // การ์ดบอกว่าห้องนี้ถูกล็อค — ใช้ทั้งบนกล่องพิมพ์และแผงขวา
  // เรียกเป็นฟังก์ชัน ไม่ใช่ <Component/> — ประกาศใน render แล้วใช้เป็น component จะ remount ทุกครั้งที่สัญญาณเข้า (ทุก 2 วิ) ทำให้ animation เล่นซ้ำจนกะพริบ
  const renderLockCard = (compact = false) => {
    if (!lockedBy) return null;
    const name = lockedBy.who.split("@")[0];
    const left = pendingReq ? Math.max(0, TAKEOVER_WAIT_S - Math.floor(((nowTick || Date.now()) - pendingReq.at) / 1000)) : 0;
    return (
      <div className={`chat-lock-card ${compact ? "is-compact" : ""}`}>
        <span className="chat-lock-icon"><Lock size={18} /></span>
        <div className="min-w-0 flex-1">
          <div className="chat-lock-title">
            <b>{name}</b> กำลังตอบแชทนี้อยู่
            <span className="chat-lock-dots" aria-hidden="true"><i /><i /><i /></span>
          </div>
          <div className="chat-lock-sub">
            {pendingReq ? `ส่งคำขอแล้ว รอ ${name} กดยอมรับ… (${left} วิ)`
              : reqNotice || `ต้องให้ ${name} คุยเสร็จก่อน ถึงจะตอบ/ส่งข้อความบันทึกได้ กันแอดมินตอบซ้ำกัน${(reply.trim() || pendingFiles.length) ? " · ร่างของคุณเก็บไว้ให้แล้ว" : ""}`}
          </div>
        </div>
        {pendingReq
          ? <button type="button" className="chat-lock-btn is-ghost" onClick={cancelTakeover}>ยกเลิกคำขอ</button>
          : <button type="button" className="chat-lock-btn" onClick={requestTakeover}>ขอตอบแทน</button>}
      </div>
    );
  };

  // เรียกเป็นฟังก์ชัน {ConversationInsights()} ห้ามใช้เป็น <ConversationInsights /> — ประกาศใหม่ทุก render
  // React จะมองเป็นคอมโพเนนต์ใหม่แล้ว mount ใหม่ทุกครั้งที่พิมพ์ ช่องโน้ตส่วนตัวเลยหลุดโฟกัสทุกตัวอักษร
  // เมนูติดป้าย (ป้ายลัด + ป้ายใน Meta + พิมพ์เพิ่ม) — ใช้ทั้งแผงข้อมูลลูกค้าและแผ่น "เพิ่มสิทธิ์" บนมือถือ
  // (owner 15 ธ.ค. 69: ติดป้ายตรงเพิ่มสิทธิ์อินดี้ได้ · หัวแชทบนมือถือดูป้ายได้อย่างเดียว)
  const LabelsEditor = () => !selected ? null : (() => {
  const isLine = selected.source === "line";
  const isComment = selected.source === "comment" || String(selected.id).startsWith("fbc_");
  const isTelegram = selected.source === "telegram";
  const metaSyncable = !isLine && !isTelegram && !isComment;   // Messenger + Instagram
  return (
    <>
      {/* ระยะข้อมูลลูกค้า — กดเปลี่ยนได้จากหน้าตอบแชทเลย ไม่ต้องข้ามไปหน้าจัดการลูกค้า
          ชื่อทั้งห้าตรงกับชื่อระยะใน Leads Center ของ Meta ทุกตัว (มาใหม่ / มีคุณสมบัติ /
          สร้างคอนเวอร์ชั่นแล้ว / ลูกค้าเปิดบัญชีใหม่ / ไม่มีคุณสมบัติ) จึงเทียบกันได้ตรง ๆ
          Meta ไม่มี API ให้อ่านลิสต์ระยะ จึงยืนยันความตรงกันด้วยการใช้ชื่อชุดเดียวกัน */}
      {metaSyncable && (
      <div>
        <div className="text-xs text-night-ink-3 mb-1">ระยะข้อมูลลูกค้า</div>
        <div className="flex flex-wrap gap-1.5">
          {CHAT_STAGES.map((st) => {
            const current = selected.stage_manual || selected.stage || "new";
            const active = current === st.key;
            return (
              <button
                key={st.key}
                onClick={() => { if (!active) setStage(selected.id, st.key); }}
                disabled={active}
                title={active ? `ระยะปัจจุบัน: ${st.label}` : `เปลี่ยนเป็น "${st.label}" แล้วส่งขึ้น Meta`}
                className={`text-[11px] font-medium px-2.5 py-1 rounded-full border ${
                  active
                    ? "bg-night-accent border-night-accent text-white"
                    : "bg-night-surface2 border-night-border text-night-ink-2 hover:text-night-ink hover:border-night-accent/50"
                }`}
              >
                {st.label}
              </button>
            );
          })}
        </div>
        {/* บอกความจริงให้ครบ: ป้ายใน Meta เปลี่ยนตาม แต่ช่อง "ระยะข้อมูลลูกค้า" ใน Leads Center
            เป็นช่องที่คนกรอกเอง Meta ไม่เปิด API ให้เขียน (ทุก endpoint = unknown path) */}
        <div className="mt-1 text-[10px] text-night-ink-3 leading-relaxed">
          เปลี่ยนแล้วจะไปติดเป็น<b>ป้ายกำกับ</b>ชื่อเดียวกันในกล่องข้อความของ Meta และส่งสัญญาณคอนเวอร์ชั่นให้ระบบโฆษณา
          · แต่ช่อง “ระยะข้อมูลลูกค้า” ใน Leads Center จะไม่เปลี่ยนตาม เพราะ Meta ไม่เปิดให้เขียนช่องนั้นจากภายนอก
          — ถ้าต้องให้ช่องนั้นตรงด้วย ต้องกดใน Meta เอง
        </div>
      </div>
      )}
      {/* สถานะการส่ง "ระยะข้อมูลลูกค้า" ขึ้น Meta — โชว์เฉพาะตอนมีการเปลี่ยนสถานะของห้องนี้ */}
      {stageSync?.id === selected.id && (
        <div className={`text-[11px] break-words ${
          stageSync.state === "error" ? "text-rose-400"
            : stageSync.state === "ok" ? "text-emerald-500"
            : "text-night-ink-3"
        }`}>
          {stageSync.state === "saving" && "กำลังส่งไป Meta..."}
          {stageSync.state === "ok" && "✓ ส่งสัญญาณคอนเวอร์ชั่น + ติดป้ายระยะใน Meta แล้ว"}
          {stageSync.state === "insync" && "ส่งระยะนี้ไป Meta แล้วก่อนหน้านี้"}
          {stageSync.state === "skipped" && stageSync.note}
          {stageSync.state === "error" && `ส่งระยะไป Meta ไม่สำเร็จ: ${stageSync.note}`}
        </div>
      )}
      <div>
        <div className="text-xs text-night-ink-3 mb-1">
          {isLine || isTelegram ? "แท็ก (เฉพาะในระบบนี้)" : "ป้ายกำกับ (ซิงก์กับ Meta)"}
        </div>
        {/* แท็กลัด — เช็คสถานะเปิดบัญชีได้ในคลิกเดียว ไม่ต้องพิมพ์เอง */}
        <div className="flex flex-wrap gap-1.5 mb-1.5">
          {QUICK_TAGS.map(({ label, opposite }) => {
            const active = (selected.tags || []).includes(label);
            return (
              <button
                key={label}
                onClick={() => toggleQuickTag(label, opposite)}
                className={`text-[11px] font-medium px-2.5 py-1 rounded-full border ${
                  active
                    ? "bg-night-accent border-night-accent text-white"
                    : "bg-night-surface2 border-night-border text-night-ink-2 hover:text-night-ink"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
        {(() => {
          const quickLabels = QUICK_TAGS.map((q) => q.label);
          const customTags = (selected.tags || []).filter((t) => !quickLabels.includes(t));
          return customTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-1.5">
              {customTags.map((t) => (
                <span key={t} className="inline-flex items-center gap-1 text-[11px] font-medium pl-2 pr-1 py-1 rounded-full bg-blue-500/15 text-blue-400">
                  {t}
                  <button onClick={() => removeTag(t)} className="text-blue-400 hover:text-blue-400" aria-label={`ลบแท็ก ${t}`}><X size={11} /></button>
                </span>
              ))}
            </div>
          );
        })()}
        {/* ป้ายที่เพจมีอยู่แล้วใน Meta — กดเพื่อใช้ชื่อเดียวกัน จะได้ไม่เกิดป้ายชื่อซ้ำคนละตัว */}
        {(() => {
          if (!metaSyncable) return null;
          const current = selected.tags || [];
          // เดิมตัดเหลือ 12 ป้าย — ป้ายท้าย ๆ (เช่น สร้างคอนเวอร์ชั่นแล้ว) เลยไม่โผล่ (15 ธ.ค. 69)
          // ไม่ซ้ำกับปุ่มด้านบน: ป้ายลัด 4 ตัว + ชื่อระยะ 5 ตัว (ระยะต้องกดจากแถว "ระยะข้อมูลลูกค้า"
          // ถึงจะส่งสัญญาณคอนเวอร์ชั่นด้วย — ติดเป็นป้ายเฉย ๆ จะไม่ส่ง)
          const dup = new Set([...QUICK_TAGS.map((q) => q.label), ...CHAT_STAGES.map((st) => st.label)]);
          const suggestions = metaLabelNames.filter((n) => !current.includes(n) && !dup.has(n));
          return suggestions.length > 0 && (
            <div className="mb-1.5">
              <div className="text-[10px] text-night-ink-3 mb-1">ป้ายที่มีอยู่ใน Meta</div>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((n) => (
                  <button
                    key={n}
                    onClick={() => addTag(n)}
                    className="text-[11px] px-2 py-0.5 rounded-full border border-dashed border-night-border text-night-ink-3 hover:text-night-ink hover:border-night-accent/50"
                    title={`ติดป้าย "${n}" (จะไปขึ้นใน Meta ด้วย)`}
                  >
                    + {n}
                  </button>
                ))}
              </div>
            </div>
          );
        })()}
        <input
          value={tagDraft}
          onChange={(e) => setTagDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addTag(tagDraft); } }}
          placeholder="เพิ่มแท็ก แล้วกด Enter"
          className="w-full rounded-lg border border-night-border px-2.5 py-1.5 text-xs"
        />
        {tagMsg && <div role="alert" className="mt-1 text-[11px] text-rose-400 break-words">{tagMsg}</div>}
        {/* สถานะซิงก์ขึ้น Meta — บอกให้เห็นว่าป้ายไปถึงเพจแล้วหรือยัง ไม่ใช่เงียบแล้วเดาเอง */}
        {metaSync?.id === selected.id && (
          <div className={`mt-1 text-[11px] break-words ${
            metaSync.state === "error" ? "text-rose-400"
              : metaSync.state === "ok" ? "text-emerald-500"
              : "text-night-ink-3"
          }`}>
            {metaSync.channel === "line" ? (
              <>
                {metaSync.state === "saving" && "กำลังซิงก์กลุ่มผู้ชมใน LINE..."}
                {metaSync.state === "ok" && "✓ อัปเดตกลุ่มผู้ชมใน LINE แล้ว"}
                {metaSync.state === "error" && `ซิงก์กลุ่มผู้ชมไม่สำเร็จ: ${metaSync.note}`}
              </>
            ) : (
              <>
                {metaSync.state === "saving" && "กำลังซิงก์ป้ายไป Meta..."}
                {metaSync.state === "ok" && "✓ ป้ายขึ้นใน Meta แล้ว"}
                {metaSync.state === "unsupported" && metaSync.note}
                {metaSync.state === "error" && `ซิงก์ป้ายไป Meta ไม่สำเร็จ: ${metaSync.note}`}
              </>
            )}
          </div>
        )}
        {/* ข้อจำกัดที่ผู้ใช้ต้องรู้ล่วงหน้า ไม่งั้นจะรอป้ายจาก Meta ที่ไม่มีวันมา */}
        <div className="mt-1 text-[10px] text-night-ink-3 leading-relaxed">
          {isTelegram ? "แท็กนี้ใช้ในเว็บเท่านั้น ลูกค้าไม่เห็น"
            : isLine
            ? "แท็กนี้จะไปสร้างเป็น \"กลุ่มผู้ชม\" ชื่อเดียวกันใน LINE ให้อัตโนมัติ (ใช้ยิงบรอดแคสต์เจาะกลุ่มได้) · แต่จะไม่ขึ้นเป็นแท็กในหน้าจอแชทของ LINE เพราะ LINE ไม่เปิด API แท็กแชท และดึงแท็กที่ติดใน LINE OA Manager กลับมาไม่ได้"
            : "ป้ายที่ติดในเว็บจะไปขึ้นใน Meta ให้อัตโนมัติ · แต่ถ้าไปติดป้ายในกล่องข้อความของ Meta เอง จะไม่เด้งกลับมาที่นี่ เพราะ Meta ไม่เปิดให้อ่านย้อน — ให้ติดป้ายจากหน้านี้เป็นหลัก"}
        </div>
      </div>
    </>
  );
  })();

  const ConversationInsights = () => !selected ? null : (() => {
  const isLine = selected.source === "line";
  const isComment = selected.source === "comment" || String(selected.id).startsWith("fbc_");
  const isTelegram = selected.source === "telegram";
  const metaSyncable = !isLine && !isTelegram && !isComment;   // Messenger + Instagram
  return (
    <div className="chat-insights space-y-2.5">
      <div>
        <div className="flex items-center justify-between text-xs text-night-ink-3 mb-1">
          <span>โน้ตส่วนตัว</span>
          {notesSaving && <Loader2 className="animate-spin" size={12} />}
        </div>
        <textarea
          value={notesDraft}
          onChange={(e) => setNotesDraft(e.target.value)}
          onBlur={saveNotes}
          rows={3}
          placeholder="จดสิ่งที่ต้องจำเกี่ยวกับลูกค้าคนนี้..."
          className="w-full rounded-lg border border-night-border px-2.5 py-2 text-xs resize-y"
        />
      </div>
      {/* ความสนใจ (AI คัดกรอง) — แยกจากป้าย/ระยะ ไม่ส่งไป Meta · เฉพาะแชท BeSight / LINE OA BeSight / Telegram
          AI ประเมินเองเมื่อลูกค้าพิมพ์มาใหม่ (ทุก 10 นาที) · แชทเก่ากด "ให้ AI ประเมิน" ได้ · กดระดับ = ตั้งเอง (AI ไม่ทับ) · กดซ้ำ = ล้าง */}
      {hasLeadStatus(selected.page_id) && !isComment && (() => {
        const busy = (leadBusy?.id === selected.id && !leadBusy?.error) || blocking;
        return (
          <div>
            <div className="text-xs text-night-ink-3 mb-1.5">สถานะลูกค้า</div>
            <div className="lead-status-picker" role="radiogroup" aria-label="สถานะลูกค้า">
              {LEAD_INTEREST.map((l) => {
                const active = selected.lead_interest === l.key;
                return (
                  <button
                    key={l.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy}
                    onClick={() => setLeadStatus(selected, l.key)}
                    title={l.key === "spam" ? (active ? "กดสถานะอื่นเพื่อปลดบล็อก" : isTelegramPage(selected.page_id) ? "ซ่อนแชทนี้จากรายการในเว็บทันที" : "บล็อกทันที ทั้งในระบบและในเพจ Facebook") : active ? "กดอีกครั้งเพื่อล้าง" : `ตั้งเป็น "${l.label}"`}
                    className={`lead-status-btn lead-${l.key} ${active ? "is-on" : ""}`}
                  >
                    {l.label}
                  </button>
                );
              })}
            </div>
            {leadBusy?.id === selected.id && leadBusy?.error && <div className="mt-1 text-[11px] text-danger-fg">{leadBusy.error}</div>}
            {selected.lead_interest && selected.lead_interest_by && (
              <div className="mt-1 text-[11px] text-night-ink-3">ตั้งโดย {String(selected.lead_interest_by).split("@")[0]}</div>
            )}
          </div>
        );
      })()}
      {LabelsEditor()}
      <div className="pt-2 border-t border-night-border-subtle space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs text-night-ink-3">สรุปบทสนทนา (AI)</span>
          <button onClick={summarizeConversation} disabled={summarizing} className="text-[11px] font-semibold text-blue-400 hover:text-blue-400 disabled:opacity-50 flex items-center gap-1">
            {summarizing && <Loader2 className="animate-spin" size={12} />} {selected.ai_summary ? "สรุปใหม่" : "สรุปเลย"}
          </button>
        </div>
        {summaryError && <div className="text-[11px] text-rose-400">{summaryError}</div>}
        {selected.ai_summary && (
          <div className="rounded-lg bg-blue-500/15 border border-blue-100 px-2.5 py-2 text-xs text-night-ink whitespace-pre-wrap">
            {selected.ai_summary}
            {selected.ai_summary_at && <div className="mt-1 text-[10px] text-night-ink-3">สรุปเมื่อ {new Date(selected.ai_summary_at).toLocaleString("th-TH")}</div>}
          </div>
        )}
      </div>
    </div>
  );
  })();

  function openMessageMenu(index, message, side) {
    const value = String(message?.t || "").trim() || (message?.img ? "[รูปภาพ]" : "");
    if (!value) return;
    setMessageMenu((current) => current?.index === index ? null : { index, text: value, img: message?.img || null, mid: message?.mid || null, at: message?.at || null, quoteToken: message?.quote_token || null, side });
  }
  function goToReplyTarget(message) {
    const mid = String(message?.reply_to_mid || "");
    const at = String(message?.reply_to_at || "");
    const selector = mid
      ? `[data-msg-mid="${CSS.escape(mid)}"]`
      : at ? `[data-msg-at="${CSS.escape(at)}"]` : "";
    const el = selector ? document.querySelector(selector) : null;
    if (!el) { setSendMsg("ไม่พบข้อความต้นทางในประวัติที่โหลดอยู่"); return; }
    if (at) { highlightAtRef.current = at; setHighlightAt(at); setHighlightReason("reply"); }
    el.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  function beginKnowledgeCapture(text) {
    setMessageMenu(null);
    setKnowledgeCaptureMsg("");
    setKnowledgeCapture({ step: "question", question: String(text || "").trim(), answer: "", answerIndex: null });
  }
  async function saveKnowledgeCapture() {
    if (!selected?.page_id || !knowledgeCapture?.question?.trim() || !knowledgeCapture?.answer?.trim()) return;
    setKnowledgeCaptureSaving(true); setKnowledgeCaptureMsg("");
    const { data, error } = await supabase.functions.invoke("knowledge-base", {
      body: { action: "create", page_id: selected.page_id, question: knowledgeCapture.question.trim(), answer: knowledgeCapture.answer.trim() },
    });
    setKnowledgeCaptureSaving(false);
    if (error || !data?.ok) { setKnowledgeCaptureMsg(data?.error || error?.message || "บันทึกเข้าคลังไม่สำเร็จ"); return; }
    setKnowledgeCapture(null);
    setKnowledgeCaptureMsg(data.merged ? "คำตอบนี้มีอยู่แล้ว จึงเพิ่มคำถามเข้า Keywords เดิมให้แล้ว ✓" : "บันทึกคำถาม–คำตอบเข้าคลังของเพจนี้แล้ว ✓");
    setTimeout(() => setKnowledgeCaptureMsg(""), 3500);
  }

  const fmt = (t) => { try { return new Date(t).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" }); } catch { return t || ""; } };
  // เวลาในแถวรายการ (ต้นแบบ): วันนี้ = 12:40 · เมื่อวาน · เก่ากว่านั้น = 12/12 — เวลาเต็มอยู่ใน title
  const listTime = (t) => {
    const d = new Date(t || "");
    if (Number.isNaN(d.getTime())) return "";
    const day = (x) => x.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
    const now = new Date();
    if (day(d) === day(now)) return d.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" });
    if (day(d) === day(new Date(now.getTime() - 86_400_000))) return "เมื่อวาน";
    return d.toLocaleDateString("th-TH", { day: "numeric", month: "numeric", timeZone: "Asia/Bangkok" });
  };
  // "รอตอบ 12 นาที" — นับจากข้อความล่าสุดของลูกค้า
  const waitLabel = (t) => {
    const m = Math.max(0, Math.round((Date.now() - Date.parse(t || "")) / 60_000));
    if (!Number.isFinite(m)) return "รอตอบ";
    if (m < 60) return `รอตอบ ${Math.max(1, m)} นาที`;
    if (m < 1440) return `รอตอบ ${Math.round(m / 60)} ชม.`;
    return `รอตอบ ${Math.round(m / 1440)} วัน`;
  };
  // แท็กทั้งหมดที่มีอยู่จริงในลิสต์ที่โหลดมา — ใช้ทำแถบกรอง ไม่ต้อง query แยก
  const allTags = Array.from(new Set((list || []).flatMap((x) => Array.isArray(x.tags) ? x.tags : []))).sort();

  // ประเทศ + แอดต้นทาง: สร้างจากลิสต์ที่โหลดอยู่ พร้อมนับจำนวนต่อกลุ่ม เพื่อให้เห็นสัดส่วนทันทีว่าลูกค้ามาจากไหนเยอะ
  const countByCountry = (list || []).reduce((acc, x) => {
    const c = String(x.country || "").trim();
    if (c) acc[c] = (acc[c] || 0) + 1;
    return acc;
  }, {});
  const allCountries = Object.entries(countByCountry).sort((a, c) => c[1] - a[1]);

  // ชื่อแอดอาจว่าง (referral ส่งมาแค่ ad_id) — ใช้ id ย่อแทนเพื่อยังแยกกลุ่มได้
  const adMap = (list || []).reduce((acc, x) => {
    const id = String(x.entry_ad_id || "").trim();
    if (!id) return acc;
    if (!acc[id]) acc[id] = { id, name: String(x.entry_ad_name || "").trim(), n: 0 };
    if (!acc[id].name && x.entry_ad_name) acc[id].name = String(x.entry_ad_name).trim();
    acc[id].n++;
    return acc;
  }, {});
  const allAds = Object.values(adMap).sort((a, c) => c.n - a.n);

  // สรุปตัวกรองที่เปิดค้างอยู่ — โชว์บนหัวแผงตอนพับ กันสับสนว่า "ทำไมแชทหายไป"
  const activeFilterLabels = [
    showBlocked ? "บล็อกไว้" : showDropped ? "ไม่สนใจ" : unreadOnly ? "ยังไม่อ่าน" : null,
    waitingOnly ? "รอตอบ" : null,
    countryFilter,
    adFilter ? (allAds.find((a) => a.id === adFilter)?.name || "ตามแอด") : null,
    tagFilter ? `🏷 ${tagFilter}` : null,
    leadFilter ? `${leadInterestOf(leadFilter)?.icon} ${leadInterestOf(leadFilter)?.label}` : null,
  ].filter(Boolean);

  // จำนวนบนชิป "รอตอบ" — นับจากรายการที่โหลดมาแล้ว (ไม่ยิงคำขอเพิ่ม · ฐานข้อมูล micro)
  const waitingCount = (list || []).filter((x) => x.awaiting_reply && !x.blocked_at && !x.not_interested_at && !isReadOnlyChatPage(x.page_id)).length;
  const filtered = (list || []).filter((x) =>
    (!unreadOnly || x.unread) &&
    (!waitingOnly || x.awaiting_reply) &&
    (!leadFilter || x.lead_interest === leadFilter) &&
    (!tagFilter || (Array.isArray(x.tags) && x.tags.includes(tagFilter))) &&
    (!countryFilter || String(x.country || "").trim() === countryFilter) &&
    (!adFilter || String(x.entry_ad_id || "").trim() === adFilter) &&
    (!q.trim() || `${x.customer_name || ""} ${x.last_user_text || ""} ${x.country || ""} ${x.entry_ad_name || ""}`.toLowerCase().includes(q.trim().toLowerCase()))
  );
  // ผลค้นหาข้อความต้องเคารพแท็บช่องทางและเพจที่กำลังดู เหมือนลิสต์สมาชิกด้านบน
  const visibleMsgHits = (msgHits || []).filter((hit) => {
    const source = String(hit.source || "");
    const id = String(hit.id || "");
    const isComment = source === "comment" || id.startsWith("fbc_") || id.startsWith("igc_");
    if (listTab === "line" && source !== "line") return false;
    if (listTab === "telegram" && source !== "telegram") return false;
    if (listTab === "instagram" && source !== "instagram") return false;
    if (listTab === "comments" && !isComment) return false;
    if (listTab === "all" && (isComment || source === "line" || source === "telegram" || source === "instagram")) return false;
    if (listTab === "everything" && isComment) return false;
    if (source !== "line" && source !== "telegram") {
      const chosenPages = pageSel.mode === "single" ? (pageSel.single ? [pageSel.single] : []) : (pageSel.multi || []);
      if (chosenPages.length && !chosenPages.map(String).includes(String(hit.page_id))) return false;
    }
    return true;
  });
  const tItemsRaw = Array.isArray(selected?.transcript) ? selected.transcript : [];
  const tItems = dedupeTranscript(tItemsRaw);   // ยุบข้อความเบิ้ล — ดู lib/inbox/transcript.js
  // index ของข้อความฝั่งเพจ "อันสุดท้าย" — โชว์สถานะอ่านแค่อันเดียว
  const lastPageIdx = (() => { for (let k = tItems.length - 1; k >= 0; k--) if (tItems[k]?.w === "p") return k; return -1; })();
  const isLastPageMsg = (i) => i === lastPageIdx;
  // index เดิมของ tItems ยังใช้ต่อได้ (เมนูข้อความ/สถานะอ่าน) — แค่ข้ามการวาดตัวที่อยู่ก่อน tStart
  const tStart = Math.max(0, tItems.length - msgWindow);
  // ลูกค้าอ่านข้อความนี้แล้วหรือยัง (เทียบ cust_read_at กับเวลาข้อความ)
  const custReadStatus = (m) => {
    if (!m?.at) return null;
    const rd = selected?.cust_read_at ? new Date(selected.cust_read_at).getTime() : 0;
    const mt = new Date(m.at).getTime();
    if (rd && rd >= mt - 1000) return { read: true, label: `อ่านแล้ว ${fmtMsgTime(selected.cust_read_at)}` };
    return { read: false, label: "ส่งแล้ว" };
  };
  // เครื่องมือเช็คไอดีเทรด (TradeIdChecker) แสดงเฉพาะเพจที่ผูกกับแบรนด์ TradingView เท่านั้น
  // (ตั้งที่ ตั้งค่า → ตั้งค่า TV) — ส่วนบันทึกข้อมูลลูกค้าพื้นฐาน (CustomerDataForm) ทำได้ทุกเพจแล้ว
  const [tvBrandPages, setTvBrandPages] = useState(null);   // Set<page_id> | null (ยังโหลดไม่เสร็จ)
  useEffect(() => {
    supabase.from("tv_brands").select("pages, active").then(({ data }) => {
      const s = new Set();
      for (const b of data || []) if (b.active !== false && Array.isArray(b.pages)) for (const p of b.pages) s.add(String(p));
      setTvBrandPages(s);
    });
  }, []);
  // มาร์ก "ไม่สนใจ" + ให้แอดมินเลือกวันลบแชทออกจากฐานข้อมูลถาวร (chat-retention ลบให้เมื่อถึงวัน)
  // ลูกค้าทักกลับมาก่อนถึงวันลบ = ระบบดึงกลับเข้ากล่องหลักและยกเลิกวันลบให้เอง
  const [retBusy, setRetBusy] = useState("");
  const [retPick, setRetPick] = useState(null);      // null = ปิดตัวเลือก | "YYYY-MM-DD" = วันที่เลือกไว้
  useEffect(() => { setRetPick(null); }, [selected?.id]);
  const thDate = (daysAhead) => new Date(Date.now() + 7 * 3600000 + daysAhead * 86400000).toISOString().slice(0, 10);
  const fmtThDate = (ymd) => new Date(`${ymd}T00:00:00+07:00`).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
  const RET_PRESETS = [[0, "วันนี้"], [3, "3 วัน"], [7, "7 วัน"], [14, "14 วัน"], [30, "30 วัน"]];
  async function retention(action, id, purgeOn) {
    if (!id || retBusy) return;
    setRetBusy(action);
    const { data, error } = await supabase.functions.invoke("chat-retention", { body: { action, ids: [id], ...(purgeOn ? { purge_on: purgeOn } : {}) } });
    setRetBusy("");
    if (error || data?.ok === false) { alert("ไม่สำเร็จ: " + (data?.error || error?.message || "ลองใหม่")); return; }
    setRetPick(null);
    // เปลี่ยนวันลบของห้องที่อยู่ในเมนู "ไม่สนใจ" อยู่แล้ว = อยู่ที่เดิม แค่อัปเดตวัน
    if (action === "mark" && selected?.not_interested_at) {
      const patch = { purge_at: data?.purge_at ?? null };
      setSelected((s) => (s?.id === id ? { ...s, ...patch } : s));
      setList((l) => (l || []).map((x) => (x.id === id ? { ...x, ...patch } : x)));
      return;
    }
    // มาร์กใหม่/ดึงกลับ = ออกจากลิสต์ปัจจุบันทันที ไม่ต้องรอ poll
    setList((l) => (l || []).filter((x) => x.id !== id));
    setSelected(null);
  }

  // ตัวเลือกวันลบ — ใช้ทั้งตอนมาร์กครั้งแรกและตอนเปลี่ยนวัน
  const retentionPicker = !selected || retPick === null ? null : (
    <div className="rounded-lg border border-rose-500/40 bg-rose-500/5 p-2.5 space-y-2">
      <div className="text-[11px] font-semibold text-rose-400">ลบแชทนี้ออกจากระบบวันไหน?</div>
      <div className="flex flex-wrap gap-1.5">
        {RET_PRESETS.map(([n, label]) => (
          <button key={n} type="button" onClick={() => setRetPick(thDate(n))}
            className={`rounded-full border px-2.5 py-1 text-[11px] ${retPick === thDate(n) ? "border-rose-500 bg-rose-500/15 text-rose-400 font-semibold" : "border-night-border text-night-ink-2 hover:border-rose-500/50"}`}>
            {label}
          </button>
        ))}
      </div>
      <input type="date" value={retPick || ""} min={thDate(0)} max={thDate(365)} onChange={(e) => setRetPick(e.target.value)}
        className="w-full rounded-lg border border-night-border bg-night-surface px-2 py-1.5 text-xs" />
      <div className="text-[10.5px] leading-relaxed text-night-ink-2">
        {retPick
          ? <>ระบบจะ<b className="text-rose-400">ลบแชทและข้อมูลลูกค้าคนนี้ออกจากฐานข้อมูลถาวร</b>ในวันที่ {fmtThDate(retPick)} — กู้คืนไม่ได้ · ถ้าลูกค้าทักกลับมาก่อนวันนั้น ระบบจะดึงกลับเข้ากล่องหลักและยกเลิกการลบให้เอง</>
          : "เลือกวันที่ต้องการให้ลบ"}
      </div>
      <div className="flex gap-1.5">
        <button type="button" onClick={() => setRetPick(null)} disabled={!!retBusy}
          className="flex-1 rounded-lg border border-night-border px-2 py-1.5 text-[11px] text-night-ink-2 disabled:opacity-50">ยกเลิก</button>
        <button type="button" onClick={() => retention("mark", selected.id, retPick)} disabled={!!retBusy || !retPick}
          className="flex-[2] rounded-lg bg-rose-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50">
          {retBusy === "mark" ? <Loader2 className="inline animate-spin" size={11} /> : null} {retPick ? `ยืนยัน · ลบวันที่ ${fmtThDate(retPick)}` : "ยืนยัน"}
        </button>
      </div>
    </div>
  );

  // กล่องวงจร "ไม่สนใจ" — ใช้ทั้งแผงข้างบนคอมและเมนูสถานะบนมือถือ
  // ประกาศครั้งเดียวแล้วเสียบสองที่ ไม่ก๊อปโค้ดซ้ำ (ก่อนหน้านี้ใส่แค่แผงมือถือจึงไม่เห็นบนคอม)
  const retentionBox = !selected ? null : selected.not_interested_at ? (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 space-y-1.5">
      <div className="text-[11px] font-semibold text-amber-300">
        🚫 ไม่สนใจ · มาร์กเมื่อ {new Date(selected.not_interested_at).toLocaleDateString("th-TH")}
      </div>
      <div className="text-[10.5px] text-amber-200/80">
        {selected.purge_at
          ? <>จะลบออกจากฐานข้อมูลถาวรวันที่ <b>{new Date(selected.purge_at).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Bangkok" })}</b></>
          : "ยังไม่ได้ตั้งวันลบ"}
      </div>
      {retentionPicker || (
        <button onClick={() => setRetPick(selected.purge_at ? new Date(new Date(selected.purge_at).getTime() + 7 * 3600000).toISOString().slice(0, 10) : thDate(7))} disabled={!!retBusy}
          className="w-full rounded-lg border border-amber-500/50 px-2 py-1.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/15 disabled:opacity-50">
          {selected.purge_at ? "เปลี่ยนวันลบ" : "ตั้งวันลบ"}
        </button>
      )}
      <button onClick={() => retention("unmark", selected.id)} disabled={!!retBusy}
        className="w-full rounded-lg border border-emerald-500/40 px-2 py-1.5 text-[11px] font-semibold text-emerald-400 hover:bg-emerald-500/15 disabled:opacity-50">
        {retBusy === "unmark" ? <Loader2 className="inline animate-spin" size={11} /> : null} ยังสนใจอยู่ — ดึงกลับ (ยกเลิกการลบ)
      </button>
    </div>
  ) : (retentionPicker || (
    <button onClick={() => setRetPick(thDate(7))} disabled={!!retBusy}
      className="w-full rounded-lg border border-amber-500/40 px-3 py-2 text-sm font-medium text-amber-400 hover:bg-amber-500/10 disabled:opacity-50 flex items-center justify-center gap-1.5">
      🚫 ไม่สนใจแล้ว
    </button>
  ));

  const isBeSightPage = (r) => !!tvBrandPages && tvBrandPages.has(String(r?.page_id || ""));

  // ตั้งค่านโยบายเก็บข้อมูล (ชื่อแท็ก/จำนวนวัน) — ใช้โชว์ว่าเหลืออีกกี่วันถึงต้องยืนยัน
  useEffect(() => {
    supabase.from("settings").select("value").eq("key", "retention_config").maybeSingle()
      .then(({ data }) => setRetentionCfg(data?.value || null));
  }, []);

  // ---- บันทึกด่วนจากข้อความลูกค้า: ตรวจจับไอดีเทรด/username TradingView ที่ลูกค้าพิมพ์มาเอง ----
  // ตัวเลขล้วน 4-8 หลัก = ไอดีเทรด · คำที่มีขีดล่างอย่างน้อย 1 ตัว = username (กันจับคำอังกฤษทั่วไปผิด)
  const detectTradeIdCandidate = (text) => String(text || "").match(/\b\d{4,8}\b/)?.[0] || null;
  const detectTvUsernameCandidate = (text) => {
    const m = String(text || "").match(/\b[a-zA-Z][a-zA-Z0-9_]*_[a-zA-Z0-9_]*\b/);
    return m && m[0].length >= 4 ? m[0] : null;
  };
  const [quickFillState, setQuickFillState] = useState({});   // { [key]: "saving"|"saved"|"error" }
  // ข้อความลูกค้าที่หน้าตาเหมือนที่อยู่ (มีรหัสไปรษณีย์ 5 หลัก + ต./อ./จ./แขวง/เขต) → ชิป "ใช้เป็นที่อยู่ลูกค้า"
  const looksLikeAddress = (text) => {
    const t = String(text || "");
    return t.length >= 20 && /(?<!\d)\d{5}(?!\d)/.test(t) && /(ต\.|อ\.|จ\.|ตำบล|อำเภอ|จังหวัด|แขวง|เขต|กทม|กรุงเทพ)/.test(t);
  };
  // ส่งข้อความไปเปิดกล่องที่อยู่ในฟอร์มข้อมูลลูกค้า (แยกช่องให้ แต่ยังไม่บันทึกจนแอดมินกดเอง)
  const [addressDraft, setAddressDraft] = useState(null);   // { text, at }
  function takeAsAddress(text) {
    setMessageMenu(null);
    setAddressDraft({ text: String(text || ""), at: Date.now() });
    if (!hasSidePanel) setComposeMode("customer");
    markFormActivity();
  }
  // ป้ายเลือกภาษาที่ส่ง (select โปร่งใสทับป้าย) — จอคอมอยู่ในช่องพิมพ์ · มือถืออยู่หัวแชท
  function renderLangPicker(cls) {
    if (!selected) return null;
    const known = LANG_OPTIONS.find(([v]) => v !== "auto" && v === selected.cust_lang);
    const label = forceLang === "auto"
      // ภาษาที่ระบบเดาไม่ได้ (เช่น "Unknown") ไม่อยู่ในรายการ — อย่าโชว์คำดิบ ให้บอกว่าส่งตามภาษาลูกค้า
      ? (known ? `ส่งเป็น${known[1].replace(/\s*\(.*\)$/, "")}` : "ส่งตามภาษาลูกค้า")
      : `ส่งเป็น${(LANG_OPTIONS.find(([v]) => v === forceLang)?.[1] || forceLang).replace(/\s*\(.*\)$/, "")}`;
    return (
      <label className={cls} title={forceLang === "auto" && selected.cust_lang ? `อัตโนมัติ — อ้างอิงภาษาหัวแชท: ${selected.cust_lang} · แตะเพื่อเลือกภาษาเอง` : "แตะเพื่อเลือกภาษาที่ส่ง"}>
        {cls === "m-lang-label" ? <span>พิมพ์ไทย · {label}</span>
          : cls === "chat-send-lang" ? (() => {
            // ภาษาที่จะส่งจริง: เลือกเองก่อน ไม่งั้นตามภาษาหัวแชท · ยังไม่รู้ภาษา = 🌐
            const eff = forceLang !== "auto" ? forceLang : known?.[0];
            const cc = eff && LANG_COUNTRY[eff];
            return <><span className="chat-send-lang-flag" aria-hidden="true">{cc ? flagOf(cc) : "🌐"}</span><span>{cc || "AUTO"}</span></>;
          })()
          : <><Languages size={14} aria-hidden="true" /><span>{label}</span></>}
        <ChevronDown size={12} aria-hidden="true" />
        <select aria-label="ภาษาที่ส่ง" value={forceLang} onChange={(e) => { setForceLang(e.target.value); lsSet(`ui.forceLang.${selected.id}`, e.target.value); }}>
          {LANG_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
    );
  }
  async function quickSaveField(field, value, key) {
    if (!selected) return;
    setQuickFillState((s) => ({ ...s, [key]: "saving" }));
    const { data, error } = await supabase.functions.invoke("save-lead-fields", {
      body: {
        id: selected.id,
        trade_id: selected.trade_id || "", username: selected.username || "",
        phone: selected.phone || "", email: selected.email || "",
        [field]: value,
      },
    });
    if (error || !data?.ok) { setQuickFillState((s) => ({ ...s, [key]: "error" })); return; }
    const patch = { trade_id: data.trade_id, username: data.username, phone: data.phone, email: data.email, manual_data: true, manual_data_by: data.manual_data_by, manual_data_at: data.manual_data_at };
    setSelected((s) => (s ? { ...s, ...patch } : s));
    setList((l) => (l || []).map((x) => (x.id === selected.id ? { ...x, ...patch } : x)));
    setQuickFillState((s) => ({ ...s, [key]: "saved" }));
  }
  // ข้อความนี้คือข้อความที่ถูกอ้างถึงจากลิสต์หลักฐานไหม (เทียบที่ระดับวินาที กันคลาดจากรูปแบบ ISO ที่ต่างกัน)
  const isHl = (m) => {
    if (!highlightAt || !m?.at) return false;
    const a = new Date(m.at).getTime(), b = new Date(highlightAt).getTime();
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1000;
  };
  // ข้อความนี้เป็นไทยเป็นหลักไหม (เช็คฝั่งเบราว์เซอร์ ตรรกะเดียวกับฝั่งเซิร์ฟเวอร์)
  // ใช้ตัดสินว่าจะขึ้น "กำลังแปล..." ใต้ข้อความไหน — ข้อความไทยไม่ต้องแปลอยู่แล้ว ไม่ต้องขึ้นให้รก
  const isThaiText = (s) => {
    const str = String(s || "");
    const thai = (str.match(/[฀-๿]/g) || []).length;
    const letters = (str.match(/\p{L}/gu) || []).length;
    return letters > 0 && thai / letters > 0.5;
  };
  // hash ข้อความ (djb2) — ต้องตรงกับฝั่ง edge (messenger-reply) เพื่อ lookup คำแปลด้วยตัวข้อความ ไม่ใช่ index
  const hashText = (s) => { let h = 5381; const str = String(s || ""); for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(16); };
  const thOf = (m) => translations[hashText(String(m?.t || ""))];   // คำแปลของ "ข้อความนี้" (จับด้วย hash)
  // ควรโชว์บรรทัดคำแปลใต้ข้อความนี้ไหม
  const showTh = (m) => !!thOf(m) || (translating && !isThaiText(m.t));
  const srcLabel = (r) => (r?.source === "line" ? "LINE OA" : r?.source === "telegram" ? "Telegram" : r?.source === "instagram" ? "Instagram" : r?.entry_ad_id ? `#${r.entry_ad_id}` : r?.source === "ad" ? "โฆษณา (ไม่ทราบ id)" : r?.source === "organic" ? "ออร์แกนิก" : "ไม่ทราบ");

  const activeIds = pageSel.mode === "single" ? (pageSel.single ? [pageSel.single] : []) : pageSel.multi;
  // รูปหัวมุมซ้าย: โชว์เฉพาะเมื่อเจาะจงได้ว่าเป็น "เพจเดียว" จริง ๆ — ไม่งั้น (ทุกเพจ/หลายเพจ) โชว์ไอคอนกลาง
  // เดิม fallback ไป pageOptions[0] ทำให้ขึ้นรูปเพจแรกทั้งที่ชื่อบอกว่า "ทุกเพจ" = ดูเหมือนรูปผิดเพจ
  const headerPageId = activeIds.length === 1 ? activeIds[0] : null;
  const showPageBadge = new Set((list || []).map((x) => x.page_id)).size > 1;  // แสดงเพจต่อลูกค้าเมื่อดูหลายเพจ
  const headerName = pageSel.mode === "single"
    ? (pageOptions.find((p) => p.id === pageSel.single)?.name || "เลือกเพจ")
    : (activeIds.length === 0 ? "ทุกเพจ" : activeIds.length === 1 ? (pageOptions.find((p) => p.id === activeIds[0])?.name || "") : `${activeIds.length} เพจ`);

  return (
    // มือถือ: เต็มจอ (chat-shell ใช้ dvh ใน index.css) ไม่มีขอบมน — เดสก์ท็อป: การ์ด 82vh มีขอบมน
    <div className={`chat-shell ${selected ? "is-selected" : ""} bg-night-surface lg:rounded-2xl border-0 lg:border border-night-border lg:shadow-sm overflow-hidden flex relative`}>
      {/* ดูรูปแบบขยายเต็มจอ (คลิกรูปในแชท) — กดพื้นดำ/ปุ่ม X เพื่อปิด · คลิกขวาที่รูปเพื่อ Save ได้ */}
      {lightbox && (
        <div className="fixed inset-0 z-[200] bg-black/85 flex items-center justify-center p-4" onClick={() => setLightbox(null)}>
          <button
            onClick={(e) => { e.stopPropagation(); setLightbox(null); }}
            style={{ top: "calc(env(safe-area-inset-top, 0px) + 16px)", right: "calc(env(safe-area-inset-right, 0px) + 16px)" }}
            className="fixed w-12 h-12 rounded-full bg-night-surface text-night-ink flex items-center justify-center shadow-lg hover:bg-night-surface2 z-20"
            aria-label="ปิด"
          >
            <X size={26} />
          </button>
          {/* คลิกที่รูปไม่ปิด (กันปิดตอนจะคลิกขวา Save) — คลิกพื้นดำรอบ ๆ ถึงจะปิด */}
          {lightboxVideo
            ? <LightboxVideo url={lightboxUrl} />
            : <img
                src={lightboxUrl}
                alt="รูปขยาย"
                onClick={(e) => e.stopPropagation()}
                className="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl"
              />}
          <a
            href={lightboxUrl}
            download
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 20px)" }}
            className="fixed left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-night-surface text-night-ink text-sm font-medium shadow-lg hover:bg-night-surface2 z-20"
          >
            ⬇︎ {lightboxVideo ? "บันทึกวิดีโอ" : "บันทึกรูป"}
          </a>
        </div>
      )}
      {/* popup เตือนแชทค้างอ่าน — กะพริบจนกว่าจะเปิดอ่าน/กดปิด */}
      {overdueAlert && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 animate-pulse">
          <div className="bg-rose-600 text-white rounded-xl shadow-2xl px-4 py-2.5 flex items-center gap-3 border-2 border-rose-500/40">
            <span className="text-sm font-bold whitespace-nowrap">🔴 {overdueAlert.count} แชทค้างอ่านเกิน {alertMin} นาที</span>
            <span className="text-xs opacity-90 hidden sm:inline truncate max-w-[260px]">({overdueAlert.pages.join(", ")})</span>
            {/* บอกให้ชัดว่าแชทที่ค้างอยู่คนละเพจกับที่กำลังเปิดดู — กันงงว่า "ไม่เห็นมีแชทค้างสักหน่อย" */}
            {overdueAlert.outOfView && (
              <span className="text-[11px] bg-night-surface/20 rounded px-1.5 py-0.5 shrink-0">อยู่เพจอื่น</span>
            )}
            <button
              onClick={() => {
                // ถ้าแชทค้างอยู่นอกเพจที่กรองอยู่ ให้สลับตัวกรองไปเพจนั้นก่อน ไม่งั้นกดแล้วจอว่าง
                const ids = overdueAlert.pageIds || [];
                if (overdueAlert.outOfView && ids.length) {
                  savePageSel(ids.length === 1
                    ? { ...pageSel, mode: "single", single: ids[0] }
                    : { ...pageSel, mode: "multi", multi: ids });
                }
                setListTab("everything");
                // เปิดห้องที่ค้างนานสุดให้เลย — เดิมแค่สลับไปแท็บทั้งหมด ห้องค้างจมอยู่ล่าง ๆ (ข้อความระบบ Meta บังจนดูเหมือนตอบแล้ว)
                // หาไม่เจอ ปิดแถบ แล้วรอบเช็ค 30 วิ ถัดไปจะขึ้นใหม่ถ้ายังค้าง (owner 17 ธ.ค. 69)
                const firstId = (overdueAlert.ids || [])[0];
                setOverdueAlert(null);
                if (firstId) {
                  supabase.from("chat_customers").select(LIST_COLS).eq("id", firstId).maybeSingle()
                    .then(({ data }) => { if (data) openChat(normalizeChatSource(data)); });
                }
              }}
              className="bg-night-surface text-rose-400 rounded-full px-2.5 py-1 text-xs font-semibold shrink-0 hover:bg-rose-500/15"
            >
              ดูเลย
            </button>
            <button onClick={() => setOverdueAlert(null)} className="text-white/80 hover:text-white shrink-0" title="ปิดชั่วคราว (จะเด้งอีกถ้ายังค้าง)"><X size={15} /></button>
          </div>
        </div>
      )}
      {/* ซ้าย: หัวเพจ + แท็บ + ลิสต์ (มือถือ: เต็มจอ, ซ่อนเมื่อเปิดแชท) */}
      <div className={`chat-inbox-list w-full lg:w-[300px] xl:w-[423px] border-r border-night-border flex-col shrink-0 ${selected ? "hidden lg:flex" : "flex"}`}>
        {/* หัว: โลโก้+ชื่อเพจ + dropdown เลือกเพจ */}
        <div className="chat-list-header p-2.5 border-b border-night-border relative">
          {/* มือถือ: หัว "แชท" ตัวใหญ่ + ปุ่มเลือกเพจ (เหลือแค่รูปเพจ) + สวิตช์ช่องทาง อยู่แถวเดียวกันตามต้นแบบ */}
          <h1 className="chat-list-h1">แชท</h1>
          <button onClick={() => setPageMenuOpen((o) => !o)} aria-label={`เลือกเพจ: ${headerName}`} className="chat-page-btn flex items-center gap-2 w-full text-left hover:bg-night-surface2 rounded-lg p-1">
            <div className="chat-list-avatar w-9 h-9 rounded-full bg-night-surface2 overflow-hidden shrink-0 border border-night-border flex items-center justify-center relative">
              {headerPageId ? (
                <>
                  {/* ตัวย่อชื่อเพจเป็นพื้นหลังเสมอ — ถ้ารูปโหลดไม่ขึ้นก็ยังเห็นตัวอักษร ไม่ว่างเปล่า */}
                  <span className="text-[11px] font-bold text-night-ink-2">{(headerName || "?").slice(0, 2)}</span>
                  {/* key=URL → พอ pagePics โหลด URL ที่ดีมา img จะ remount แล้วลองใหม่ (แก้บั๊กซ่อนถาวรเมื่อ fallback graph พลาด) */}
                  <img key={pagePic(headerPageId)} src={pagePic(headerPageId)} alt="" referrerPolicy="no-referrer" decoding="async" className="absolute inset-0 w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                </>
              ) : <MessageSquare size={16} className="text-night-ink-3" />}
            </div>
            <span className="chat-list-title font-bold text-night-ink truncate flex-1">{headerName}</span>
            <ChevronDown size={18} className={`text-night-ink-3 shrink-0 transition-transform ${pageMenuOpen ? "rotate-180" : ""}`} />
          </button>
          {pageMenuOpen && (
            <div className="absolute top-full left-2.5 right-2.5 mt-1 bg-night-surface border border-night-border rounded-xl shadow-lg z-30 p-2">
              <div className="flex gap-1 bg-night-surface2 rounded-lg p-0.5 text-xs mb-2">
                {[["single", "เพจเดียว"], ["multi", "หลายเพจ"]].map(([k, l]) => (
                  <button key={k} onClick={() => savePageSel({ ...pageSel, mode: k })} className={`flex-1 rounded-md px-2 py-1 font-medium ${pageSel.mode === k ? "seg-on" : "text-night-ink-2"}`}>{l}</button>
                ))}
              </div>
              <div className="max-h-60 overflow-y-auto space-y-0.5">
                {pageOptions.length === 0 && <div className="text-xs text-night-ink-3 px-2 py-2">ยังไม่มีเพจ (ซิงก์ก่อน)</div>}
                {pageOptions.map((p) => pageSel.mode === "single" ? (
                  <button key={p.id} onClick={() => { savePageSel({ ...pageSel, single: p.id }); setPageMenuOpen(false); }} className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-night-surface2 ${pageSel.single === p.id ? "bg-night-accent/15" : ""}`}>
                    <img src={pagePic(p.id)} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" className="w-7 h-7 rounded-full object-cover bg-night-surface2 shrink-0" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
                    <span className="text-sm text-night-ink truncate">{p.name}</span>
                  </button>
                ) : (
                  <label key={p.id} className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-night-surface2 cursor-pointer">
                    <input type="checkbox" checked={pageSel.multi.includes(p.id)} onChange={(e) => { const m = e.target.checked ? [...pageSel.multi, p.id] : pageSel.multi.filter((x) => x !== p.id); savePageSel({ ...pageSel, multi: m }); }} className="w-4 h-4" />
                    <img src={pagePic(p.id)} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" className="w-7 h-7 rounded-full object-cover bg-night-surface2 shrink-0" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
                    <span className="text-sm text-night-ink truncate">{p.name}</span>
                  </label>
                ))}
              </div>
              {pageSel.mode === "multi" && <div className="text-[10px] text-night-ink-3 mt-1 px-1">ติ๊กเพจที่ต้องการดูรวมกัน (ไม่ติ๊ก = ทุกเพจ)</div>}
            </div>
          )}
          {/* แท็บเลือกช่องทาง — "ทั้งหมด" รวมทุกช่องทาง (ยกเว้นความคิดเห็น), ที่เหลือกรองเฉพาะช่องทางนั้น
              สวิตช์แคปซูล ตัวที่เลือกเป็นแคปซูลทึบ (ภาษาดีไซน์ใหม่ 14 ธ.ค. 69 · สไตล์ใน design.css) */}
          <div className="chat-channel-seg" role="tablist" aria-label="ช่องทาง">
            {[["everything", "ทั้งหมด", "#58A6FF", "ทั้งหมด"], ["all", "Messenger", "#0084FF", "FB"], ...(INBOX_INSTAGRAM_ENABLED ? [["instagram", "Instagram", "#E1306C", "IG"]] : []), ...(INBOX_LINE_OA_ENABLED ? [["line", "LINE OA", "#06C755", "LINE"]] : []), ...(telegramOn ? [["telegram", "Telegram", "#229ED9", "TG"]] : []), ...(INBOX_COMMENTS_ENABLED ? [["comments", "ความคิดเห็น", "#8B949E", "คอมเมนต์"]] : [])].map(([k, label, dot, short]) => (
              <button key={k} onClick={() => { setListTab(k); if (k === "everything") { setShowBlocked(false); setUnreadOnly(false); } }} role="tab" aria-selected={listTab === k} className={`chat-channel-btn ${listTab === k ? "is-on" : ""}`}>
                <span className="chat-channel-dot w-1.5 h-1.5 rounded-full shrink-0" style={{ background: dot }} />
                <span className="chat-channel-long">{label}</span><span className="chat-channel-short" aria-hidden="true">{short}</span>
                {k === "comments" && commentUnreadCount > 0 && <span className="absolute -top-0.5 -right-2 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-night-surface" title={`มีความคิดเห็นใหม่ ${commentUnreadCount} รายการ`} />}
                {k === "line" && lineUnreadCount > 0 && <span className="absolute -top-0.5 -right-2 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-night-surface" title={`มีแชท LINE ใหม่ ${lineUnreadCount} รายการ`} />}
                {k === "telegram" && telegramUnreadCount > 0 && <span className="absolute -top-0.5 -right-2 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-night-surface" title={`มีแชท Telegram ใหม่ ${telegramUnreadCount} รายการ`} />}
                {k === "all" && messengerUnreadCount > 0 && <span className="absolute -top-0.5 -right-2 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-night-surface" title={`มีแชท Messenger ใหม่ ${messengerUnreadCount} รายการ`} />}
                {k === "instagram" && instagramUnreadCount > 0 && <span className="absolute -top-0.5 -right-2 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-night-surface" title={`มีแชท Instagram ใหม่ ${instagramUnreadCount} รายการ`} />}
                {k === "everything" && (messengerUnreadCount + lineUnreadCount + telegramUnreadCount + instagramUnreadCount) > 0 && <span className="absolute -top-0.5 -right-2 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-night-surface" title="มีแชทใหม่ที่ยังไม่อ่าน" />}
              </button>
            ))}
          </div>
        </div>
        {/* แท็บ + ค้นหา */}
        <div className="chat-list-filters p-2.5 border-b border-night-border space-y-2">
          <div className="chat-search-row">
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="ชื่อ ข้อความ หรือประเทศ"
              inputClassName="!bg-night-surface2 !border-night-border !text-night-ink !placeholder-night-ink-3" />
            {/* มือถือ: ปุ่มตัวกรองเป็นวงกลมข้างช่องค้นหา (จอคอมใช้แถบ "ตัวกรอง" ด้านล่าง) */}
            <button type="button" onClick={toggleFilters} aria-label="ตัวกรองเพิ่มเติม" aria-expanded={filtersOpen} className={`chat-filter-icon lg:hidden ${filtersOpen ? "is-open" : ""}`}>
              <SlidersHorizontal size={18} />
              {activeFilterLabels.length > 0 && <b aria-hidden="true" />}
            </button>
          </div>
          {/* มือถือ: ตัวกรองที่ใช้บ่อยเป็นชิปแถวเดียว ปัดซ้ายขวาได้ — ไม่ต้องกางแผงตัวกรอง */}
          <div className="m-chip-row" role="group" aria-label="ตัวกรองด่วน">
            {[
              { key: "all", label: "ทั้งหมด", on: !unreadOnly && !waitingOnly && !leadFilter && !showBlocked && !showDropped, go: () => { setUnreadOnly(false); setWaitingOnly(false); setLeadFilter(null); setShowBlocked(false); setShowDropped(false); } },
              { key: "waiting", label: waitingCount && !waitingOnly ? `รอตอบ ${waitingCount > 99 ? "99+" : waitingCount}` : "รอตอบ", on: waitingOnly, go: () => { setShowBlocked(false); setShowDropped(false); setWaitingOnly((v) => !v); } },
              // สแปม = แชทที่บล็อกไว้ทั้งหมด (เลือกสแปม = บล็อกอัตโนมัติ · รวมที่บล็อกก่อนมีสถานะสแปม)
              ...LEAD_INTEREST.map((l) => l.key === "spam"
                ? { key: l.key, label: l.label, on: showBlocked, go: () => { setShowDropped(false); setLeadFilter(null); setUnreadOnly(false); setWaitingOnly(false); setShowBlocked((v) => !v); } }
                : { key: l.key, label: l.label, on: leadFilter === l.key && !showBlocked, go: () => { setShowBlocked(false); setLeadFilter((cur) => (cur === l.key ? null : l.key)); } }),
              { key: "unread", label: "ยังไม่อ่าน", on: unreadOnly, go: () => { setShowBlocked(false); setShowDropped(false); setUnreadOnly((v) => !v); } },
            ].map((c) => (
              <button key={c.key} type="button" aria-pressed={c.on} onClick={c.go} className={`m-chip ${c.on ? "is-on" : ""}`}>{c.label}</button>
            ))}
          </div>
          {q.trim().length >= 2 && (
            <div className="grid grid-cols-2 gap-1 rounded-control border border-night-border bg-night-surface2 p-1">
              <button type="button" onClick={() => setSearchMode("chats")} className={`rounded-md px-2 py-1 text-[11.5px] font-semibold ${searchMode === "chats" ? "bg-night-accent text-white" : "text-night-ink-2 hover:text-night-ink"}`}>สมาชิก ({filtered.length})</button>
              <button type="button" onClick={() => setSearchMode("messages")} className={`rounded-md px-2 py-1 text-[11.5px] font-semibold ${searchMode === "messages" ? "bg-night-accent text-white" : "text-night-ink-2 hover:text-night-ink"}`}>{msgSearching ? "ข้อความ (…)" : msgHits ? `ข้อความ (${visibleMsgHits.length}${msgHits.length >= 100 ? "+" : ""})` : "ค้นหาข้อความ"}</button>
            </div>
          )}
          {/* หัวแผงตัวกรอง — กดพับ/คลี่ · ตอนพับยังบอกว่ากรองอะไรค้างไว้อยู่ จะได้ไม่งงว่าทำไมแชทหาย */}
          <button type="button" onClick={toggleFilters}
            className="hidden lg:flex w-full items-center gap-1.5 rounded-control border border-night-border bg-night-surface2 px-2.5 py-1.5 text-[11px] font-medium text-night-ink-2 hover:text-night-ink">
            <SlidersHorizontal size={12} className="shrink-0" />
            <span className="shrink-0">ตัวกรอง</span>
            {activeFilterLabels.length > 0 && (
              <span className="min-w-0 flex-1 truncate text-left text-night-accent">· {activeFilterLabels.join(" · ")}</span>
            )}
            <ChevronDown size={14} className={`ml-auto shrink-0 transition-transform ${filtersOpen ? "rotate-180" : ""}`} />
          </button>

          {filtersOpen && <>
          <div className="chat-filter-strip flex gap-1.5 overflow-x-auto -mx-0.5 px-0.5 pb-0.5">
            <FilterPill active={!showBlocked && !unreadOnly} onClick={() => { setShowBlocked(false); setShowDropped(false); setUnreadOnly(false); setWaitingOnly(false); }} className={!showBlocked && !unreadOnly ? "" : "!bg-night-surface2 !border-night-border !text-night-ink-2"}>แชทปกติ</FilterPill>
            <FilterPill active={unreadOnly} onClick={() => { setShowBlocked(false); setShowDropped(false); setUnreadOnly((v) => !v); }} className={unreadOnly ? "" : "!bg-night-surface2 !border-night-border !text-night-ink-2"}>ยังไม่อ่าน</FilterPill>
            <FilterPill active={showBlocked} onClick={() => { setShowBlocked(true); setShowDropped(false); setUnreadOnly(false); }} className={showBlocked ? "" : "!bg-night-surface2 !border-night-border !text-night-ink-2"}>
              <span className="inline-flex items-center gap-1"><AlertTriangle size={12} /> บล็อกไว้ (สแปม)</span>
            </FilterPill>
            <FilterPill active={showDropped} onClick={() => { setShowDropped(true); setShowBlocked(false); setUnreadOnly(false); }} className={showDropped ? "" : "!bg-night-surface2 !border-night-border !text-night-ink-2"}>
              <span className="inline-flex items-center gap-1">🚫 ไม่สนใจ</span>
            </FilterPill>
          </div>
          {/* เคลียร์จุดแดงทั้งช่องทางที่เปิดอยู่ — จำนวนมาจากตัวนับฐานข้อมูล (ตัวเดียวกับจุดแดง) */}
          {(scopeUnreadCount() > 0 || markAllMsg) && (
            <div className="flex items-center gap-2 self-start">
              {scopeUnreadCount() > 0 && (
                <button type="button" onClick={markAllRead} disabled={markAllBusy}
                  title="ทำเครื่องหมายว่าอ่านแล้วให้ทุกห้องที่ยังไม่อ่านในช่องทางนี้ (ทั้งฐานข้อมูล ไม่ใช่แค่ที่เห็นในลิสต์)"
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium disabled:opacity-50 ${
                    markAllArmed
                      ? "border-night-accent bg-night-accent text-white"
                      : "border-night-border bg-night-surface2 text-night-ink-2 hover:text-night-ink"}`}>
                  {markAllBusy ? <Loader2 size={12} className="animate-spin" /> : <CheckCheck size={12} />}
                  {markAllArmed ? `กดอีกครั้งเพื่อยืนยัน (${scopeUnreadCount()} ห้อง)` : `อ่านแล้วทั้งหมด (${scopeUnreadCount()})`}
                </button>
              )}
              {markAllMsg && <span className="text-[11px] text-night-ink-3">{markAllMsg}</span>}
            </div>
          )}
          {/* แยกลูกค้าตามประเทศ / ตามแอดที่ทักมา — สร้างจากลิสต์ที่โหลดอยู่ ไม่ต้อง query แยก
              ใช้ select เพราะจำนวนกลุ่มอาจเยอะ (หลายประเทศ/หลายแอด) ถ้าทำเป็นชิปจะล้นจอ */}
          {(allCountries.length > 1 || allAds.length > 0) && (
            <div className="chat-filter-selects flex flex-wrap gap-1.5">
              {allCountries.length > 1 && (
                <select
                  value={countryFilter || ""}
                  onChange={(e) => setCountryFilter(e.target.value || null)}
                  className={`min-w-0 flex-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                    countryFilter ? "bg-night-accent border-night-accent text-white" : "bg-night-surface2 border-night-border text-night-ink-2"
                  }`}
                  title="แยกลูกค้าตามประเทศ"
                >
                  <option value="">ทุกประเทศ</option>
                  {allCountries.map(([c, n]) => (
                    <option key={c} value={c}>{c} ({n})</option>
                  ))}
                </select>
              )}
              {allAds.length > 0 && (
                <select
                  value={adFilter || ""}
                  onChange={(e) => setAdFilter(e.target.value || null)}
                  className={`min-w-0 flex-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                    adFilter ? "bg-night-accent border-night-accent text-white" : "bg-night-surface2 border-night-border text-night-ink-2"
                  }`}
                  title="แยกลูกค้าตามแอดที่ทักเข้ามา"
                >
                  <option value="">ทุกแอด</option>
                  {allAds.map((a) => (
                    <option key={a.id} value={a.id}>{a.name || `แอด #${a.id.slice(-6)}`} ({a.n})</option>
                  ))}
                </select>
              )}
              {(countryFilter || adFilter) && (
                <button
                  onClick={() => { setCountryFilter(null); setAdFilter(null); }}
                  className="shrink-0 rounded-full border border-night-border bg-night-surface2 px-2.5 py-1 text-[11px] font-medium text-night-ink-2 hover:text-night-ink"
                >
                  ล้างตัวกรอง
                </button>
              )}
            </div>
          )}
          {/* กรองตามแท็ก — แสดงเฉพาะแท็กที่มีจริงในลิสต์ที่โหลดอยู่ตอนนี้ กดซ้ำเพื่อยกเลิกกรอง */}
          {allTags.length > 0 && (
            <div className="chat-filter-strip flex gap-1.5 overflow-x-auto -mx-0.5 px-0.5 pb-0.5">
              {allTags.map((t) => (
                <button
                  key={t}
                  onClick={() => setTagFilter((cur) => (cur === t ? null : t))}
                  className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium border whitespace-nowrap ${
                    tagFilter === t
                      ? "bg-night-accent border-night-accent text-white"
                      : "bg-night-surface2 border-night-border text-night-ink-2 hover:text-night-ink"
                  }`}
                >
                  🏷 {t}
                </button>
              ))}
            </div>
          )}
          </>}
          {/* แจ้งเตือนแชทค้างอ่าน — แอดมินคุมทั้งหมด ผู้ใช้ไม่มีปุ่มปรับ
              เหลือแค่แถบ "ขออนุญาตแจ้งเตือน" ที่ต้องให้ผู้ใช้กดเอง เพราะเบราว์เซอร์บังคับว่า
              ต้องมาจากการคลิกของผู้ใช้เท่านั้น สั่งเปิดจากโค้ดล่วงหน้าไม่ได้ */}
          {/* iOS + เปิดใน Safari (ไม่ใช่ PWA) = แจ้งเตือนใช้ไม่ได้ → บอกให้ไปเพิ่มหน้าจอโฮมแทน */}
          {alertAllowed && notifPerm !== "granted" && iosSafariNotStandalone && (
            <div className="w-full rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-300 px-2 py-1.5 text-[11px]">
              📲 บน iPhone: กดปุ่มแชร์ ⬆️ ด้านล่าง → <b>"เพิ่มไปยังหน้าจอโฮม"</b> แล้วเปิดแอปจากไอคอนนั้น แจ้งเตือนถึงจะใช้ได้
            </div>
          )}
          {alertAllowed && notifPerm !== "granted" && !iosSafariNotStandalone && (
            /* เดิมเป็นบล็อกสีส้มทึบ ตัวอักษรขาว 11px — ดังกว่าเนื้อหาที่สำคัญกว่าในหน้า
               และอ่านยาก เปลี่ยนเป็นการ์ดโทนอ่อนตัวอักษรเข้ม แบบเดียวกับกล่องแนะนำ iOS ด้านบน */
            <button
              onClick={askNotifPermission}
              className={`w-full rounded-control border px-2.5 py-2 text-[11px] font-medium text-left leading-relaxed ${
                notifPerm === "denied"
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25"
                  : "border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
              }`}
              title="ต้องอนุญาตครั้งเดียวต่อเครื่อง เพื่อให้แจ้งเตือนเด้งทับแอปอื่นได้"
            >
              {notifPerm === "denied"
                ? "การแจ้งเตือนถูกบล็อกไว้ — แตะเพื่อดูวิธีเปิด (จำเป็นสำหรับเตือนแชทค้าง)"
                : "แตะเพื่อเปิดการแจ้งเตือนแชทค้างอ่าน (ทำครั้งเดียวต่อเครื่อง)"}
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-night-border-subtle">
          {listTab === "instagram" && igLimited && (
            <div className="m-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-1">
              <div className="text-xs font-semibold text-amber-300">แชท Instagram ยังเข้ามาไม่ครบ</div>
              <div className="text-2xs text-night-ink-2 leading-relaxed">Meta ยังจำกัดสิทธิ์ instagram_manage_messages ของแอป (Standard Access) จึงเห็นแค่แชทของบัญชีที่มีบทบาทในแอป แชทลูกค้าจริงจะเข้ามาหลังแอปผ่าน App Review — ตอบใน IG ไปก่อน</div>
            </div>
          )}
          {listError && list === null ? (
            <div className="p-6 text-center space-y-3">
              <div className="text-sm font-semibold text-rose-400">โหลดแชทไม่สำเร็จ</div>
              <div className="text-xs text-night-ink-2 break-words">{listError}</div>
              <button type="button" onClick={() => loadList()} disabled={loadingList} className="px-4 py-2 rounded-lg bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-50">
                {loadingList ? "กำลังลองใหม่..." : "ลองโหลดใหม่"}
              </button>
            </div>
          ) : (q.trim().length >= 2 && searchMode === "messages") ? (
            msgHits === null || (msgSearching && !msgHits?.length) ? <div className="p-4"><Spinner label="กำลังค้นหาข้อความ..." /></div>
            : msgSearchError ? <div className="p-6 text-center text-xs text-rose-400">{msgSearchError}</div>
            : visibleMsgHits.length === 0 ? <div className="p-6 text-center space-y-1.5"><div className="text-[13px] font-medium text-night-ink-2">ไม่พบข้อความที่มีคำนี้</div><div className="text-2xs text-night-ink-3">ลองใช้คำสำคัญหรือเลขบัญชีบางส่วน</div></div>
            : <>{visibleMsgHits.map((hit) => (
              <button key={hit.id} onClick={() => openMessageHit(hit)} className={`w-full text-left p-3 hover:bg-night-surface2 flex gap-2.5 ${selected?.id === hit.id ? "bg-night-accent/15 chat-item-active" : ""}`}>
                <div className="w-9 h-9 shrink-0 rounded-full bg-night-surface2 text-night-ink-2 flex items-center justify-center text-sm font-semibold relative overflow-hidden"><span>{initial(hit.customer_name)}</span>{hit.profile_pic && <img src={hit.profile_pic} alt="" className="absolute inset-0 w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />}</div>
                <div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><span className="text-sm font-medium text-night-ink truncate">{hit.customer_name || "(ไม่มีชื่อ)"}</span><span className="text-[10px] text-night-ink-3 shrink-0">{fmt(hit.match_at)}</span></div><div className="text-xs text-night-ink-2 line-clamp-2 break-words">{hit.match_who === "p" && <span className="text-emerald-400 font-medium">แอดมิน: </span>}<HighlightSnippet text={hit.match_text} term={q.trim()} /></div><div className="mt-1 flex items-center gap-1.5 text-[10px] text-night-ink-3">{hit.source === "line" && <span className="px-1.5 py-0.5 rounded bg-[#06C755]/15 text-[#3FCF6A] font-semibold">LINE OA</span>}{hit.source === "telegram" && <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 font-semibold">Telegram</span>}<span>พบ {hit.match_count} ข้อความ</span></div></div>
              </button>
            ))}</>
          ) : list === null ? <div className="p-4"><Spinner label="กำลังโหลด..." /></div>
            : filtered.length === 0 ? (
              // แยกสาเหตุให้ชัด: ค้นหาไม่เจอ / ดูที่บล็อกไว้ / ยังไม่มีแชทเข้ามาเลย
              // เดิมขึ้นแค่ "ไม่มีแชท" ซึ่งอ่านแล้วไม่รู้ว่าต้องทำอะไรต่อ
              <div className="p-6 text-center space-y-1.5">
                {listTab === "instagram" && igSyncError && !q.trim() && !showBlocked ? (
                  <div className="mb-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-left space-y-1">
                    <div className="text-xs font-semibold text-amber-300">ดึงแชท Instagram ไม่ได้</div>
                    <div className="text-2xs text-night-ink-2 leading-relaxed break-words">{igSyncError}</div>
                  </div>
                ) : null}
                <div className="text-[13px] font-medium text-night-ink-2">
                  {q.trim() ? "ไม่พบแชทที่ตรงกับคำค้น" : showBlocked ? "ไม่มีแชทที่บล็อกไว้" : "ยังไม่มีแชทเข้ามา"}
                </div>
                <div className="text-2xs text-night-ink-3 leading-relaxed">
                  {q.trim()
                    ? "ลองพิมพ์ชื่อ เบอร์ หรือประเทศแบบสั้นลง"
                    : showBlocked
                      ? "แชทที่กดบล็อกว่าเป็นสแปมจะมาอยู่ที่นี่"
                      : "แชทจะเด้งเข้ามาเองเมื่อลูกค้าทักเพจที่เชื่อมไว้"}
                </div>
              </div>
            )
              : <>{filtered.map((x) => (
                <SwipeRow key={x.id} id={x.id} actions={isCommentChat(x) ? [] : [
                  x.unread
                    ? { key: "read", label: "อ่านแล้ว", icon: "✓", className: "is-read", onClick: () => setUnreadById(x.id, false) }
                    : { key: "unread", label: "ยังไม่อ่าน", icon: "●", className: "is-unread", onClick: () => setUnreadById(x.id, true) },
                  // สถานะลูกค้ารับเฉพาะ BeSight + LINE OA + Telegram (chat-lead-screen เช็คซ้ำฝั่ง server)
                  ...(hasLeadStatus(x.page_id) ? [x.lead_interest === "interested"
                    ? { key: "uninterested", label: "ล้างสถานะ", icon: "🙂", className: "is-muted", onClick: () => leadInterestAction(x.id, { action: "set", level: null }) }
                    : { key: "interested", label: "สนใจ", icon: "🙂", className: "is-hot", onClick: () => leadInterestAction(x.id, { action: "set", level: "interested" }) }] : []),
                ]}>
                <button onClick={() => openChat(x)} onMouseEnter={() => prefetchChat(x)} onMouseLeave={cancelPrefetch} onFocus={() => prefetchChat(x)} className={`chat-row w-full text-left p-3 hover:bg-night-surface2 flex gap-2.5 ${x.unread ? "is-unread" : ""} ${selected?.id === x.id ? "bg-night-accent/15 chat-item-active" : ""}`}>
                  <div className="relative shrink-0">
                    <div className={`chat-row-av ${avatarTone(x.id)} w-9 h-9 rounded-full bg-night-surface2 text-night-ink-2 flex items-center justify-center text-sm font-semibold relative overflow-hidden`}>
                      <span>{initial(x.customer_name)}</span>
                      {x.profile_pic && <img src={x.profile_pic} alt="" className="absolute inset-0 w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
                    </div>
                    {x.unread && <span className="chat-row-unread-dot absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 border-2 border-night-surface shadow" />}
                    {!isCommentChat(x) && <span className={`chat-row-channel is-${x.source === "line" ? "line" : x.source === "telegram" ? "tg" : x.source === "instagram" ? "ig" : "fb"}`} aria-hidden="true">{x.source === "line" ? "LINE" : x.source === "telegram" ? "TG" : x.source === "instagram" ? "IG" : "FB"}</span>}
                    {showPageBadge && x.page_id && <img src={pagePic(x.page_id)} alt="" title={x.page_name || ""} referrerPolicy="no-referrer" loading="lazy" decoding="async" className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full border-2 border-night-surface bg-night-surface object-cover shadow" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 min-w-0">
                        {x.unread && <span className="chat-row-unread-dot w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />}
                        <span className={`chat-row-name text-sm truncate ${x.unread ? "font-bold text-night-ink" : "font-medium text-night-ink"}`}>{chatName(x)}</span>
                        {/* จุดแดงหลังชื่อ = ยังไม่อ่าน เปิดอ่านแล้วหาย (owner 24 ธ.ค. 69) · "ยังไม่มีใครตอบ" ดูที่ป้าย "รอตอบ" ใต้ชื่อ */}
                        {x.unread && !x.blocked_at && <span className="chat-row-wait-dot" title="ยังไม่อ่าน" aria-label="ยังไม่อ่าน" />}
                      </span>
                      <span className="chat-row-time text-[10px] text-night-ink-3 shrink-0" title={fmt(x.last_message_at)}>{listTime(x.last_message_at)}</span>
                    </div>
                    {/* ข้อ 3: ถ้าแอดมินตอบทีหลังลูกค้า ให้โชว์ข้อความแอดมินพร้อมชื่อคนตอบ ไม่งั้นโชว์ข้อความลูกค้า */}
                    {(() => {
                      const replyNewer = x.last_reply_at && (!x.last_message_at || new Date(x.last_reply_at).getTime() >= new Date(x.last_message_at).getTime() - 1000) && x.last_reply_text;
                      if (replyNewer) return (
                        <div className="chat-row-preview text-xs text-night-ink-2 truncate">
                          <span className="chat-row-by text-emerald-400 font-medium">{x.last_reply_by ? `${x.last_reply_by.split("@")[0]}: ` : "เพจ: "}</span>
                          {x.last_reply_text}
                        </div>
                      );
                      return <div className="chat-row-preview text-xs text-night-ink-2 truncate">{x.last_user_text || "-"}</div>;
                    })()}
                    {/* ป้ายในแถว: ระดับความสนใจ + รอตอบ ก่อน (ต้นแบบ) · ที่เหลือ (ระยะ/ประเทศ/แอด/แท็ก) = chat-row-extra ซ่อนบนมือถือ */}
                    <div className="chat-row-tags flex items-center gap-1.5 mt-1 flex-wrap">
                      {(() => {
                        const lv = leadInterestOf(x.lead_interest);
                        return lv && <span title={leadInterestTitle(x)} className={`lead-pill lead-${lv.key} text-[10px] font-semibold px-1.5 py-0.5 rounded-full`}>{lv.label}</span>;
                      })()}
                      {x.awaiting_reply && !isReadOnlyChatPage(x.page_id) && <span className="wait-pill">{waitLabel(x.last_message_at)}</span>}
                      {!isCommentChat(x) && x.source !== "line" && x.source !== "telegram" && (() => {
                        const st = CHAT_STAGES.find((s) => s.key === (x.stage_manual || x.stage || "new")) || CHAT_STAGES[0];
                        return <span className={`chat-row-extra text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>;
                      })()}
                      {(showPageBadge || isCommentChat(x)) && x.page_name && (
                        <span className={`chat-row-page ${isReadOnlyChatPage(x.page_id) ? "is-readonly" : ""} inline-flex items-center gap-1 text-xs font-semibold px-1.5 py-0.5 rounded-md bg-night-accent/25 text-night-accent-light max-w-[160px]`}>
                          <img src={pagePic(x.page_id)} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" className="w-4 h-4 rounded-full object-cover shrink-0" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                          <span className="truncate">{x.page_name}</span>
                        </span>
                      )}
                      {x.country && <span className="chat-row-extra text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400">{x.country}</span>}
                      {isCommentChat(x)
                        ? <>
                            <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${isInstagramComment(x) ? "bg-fuchsia-500/25 text-fuchsia-400" : "bg-sky-500/25 text-sky-400"}`}>
                              {isInstagramComment(x) ? "◎ IG" : "f Facebook"} · {x.comment_is_ad ? "คอมเมนต์จาก Ads" : "คอมเมนต์จากโพสต์"}
                            </span>
                            {x.comment_is_ad && <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-400 max-w-[180px] truncate" title={x.comment_ad_name || x.entry_ad_id || ""}>
                              {x.comment_ad_name || `Ad ID ${x.entry_ad_id || "-"}`}
                            </span>}
                          </>
                        : x.source === "line" || x.source === "telegram" || x.source === "instagram"
                          ? null /* ช่องทางบอกด้วยป้ายเล็กที่รูปแล้ว */
                          : (x.entry_ad_id || x.source === "ad") && <span className="chat-row-extra text-[10px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-400">{x.entry_ad_id ? `แอด` : "โฆษณา"}</span>}
                      {Array.isArray(x.tags) && x.tags.map((t) => (
                        <span key={t} className="chat-row-extra text-[10px] px-1.5 py-0.5 rounded bg-night-accent/15 text-night-accent-light">🏷 {t}</span>
                      ))}
                    </div>
                  </div>
                </button>
                </SwipeRow>
              ))}
              {!q.trim() && !listEnd && (
                <div ref={loadMoreRef} className="p-3 text-center">
                  <button type="button" onClick={loadOlderChats} disabled={loadingMore}
                    className="px-3 py-1.5 rounded-full text-xs border border-night-border text-night-ink-2 hover:text-night-ink disabled:opacity-60">
                    {loadingMore ? "กำลังโหลดแชทเก่า..." : "โหลดแชทเก่าเพิ่ม"}
                  </button>
                </div>
              )}
              {!q.trim() && listEnd && list.length > LIST_PAGE && (
                <div className="p-3 text-center text-2xs text-night-ink-3">แสดงแชทครบทั้งหมด {list.length} ห้องแล้ว</div>
              )}
              {q.trim() && searchingDb && <div className="p-3 text-center text-2xs text-night-ink-3">กำลังค้นหาในแชททั้งหมด...</div>}
              </>}
        </div>
      </div>

      {/* กลาง: หน้าต่างแชท — มือถือ: fixed เต็มจอแบบ Messenger (header ติดบน / ข้อความเลื่อนกลาง / ช่องพิมพ์ติดล่าง)
          เดสก์ท็อป: inline ในการ์ดปกติ */}
      <div {...dropProps} className={`chat-conversation-panel min-w-0 flex-col ${selected
        ? "flex fixed inset-0 z-40 bg-night-surface app-screen lg:relative lg:z-auto lg:h-auto lg:max-h-none lg:inset-auto lg:flex-1"
        : "hidden lg:flex lg:flex-1"}`}>
        {!selected ? (
          <div className="flex-1 flex items-center justify-center text-sm text-night-ink-3">เลือกลูกค้าเพื่อเริ่มตอบ</div>
        ) : (
            <>
              {dropActive && (
                <div className="pointer-events-none absolute inset-2 z-50 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-night-accent bg-night-surface/85 text-night-ink">
                  <Paperclip size={28} className="text-night-accent" />
                  <div className="text-sm font-semibold">วางรูปที่นี่เพื่อแนบส่งให้ลูกค้า</div>
                  <div className="text-xs text-night-ink-3">รูป วิดีโอ หรือ PDF · ไม่เกิน 20MB ต่อไฟล์ · แนบแล้วกดส่งอีกครั้ง</div>
                </div>
              )}
              {/* หัวแชท: back(มือถือ) + รูปลูกค้า + ชื่อ + มาจากแอด(กดขยาย) + แฮมเบอร์เกอร์
                  ไม่ต้องเว้น safe-area บนเองแล้ว — แผงนี้ไม่ได้ทับแถบสถานะอีกต่อไป (อยู่ใต้แถบเมนูบนของแอป
                  ซึ่งเว้น safe-area ไว้ให้แล้ว ส่วนตอนคีย์บอร์ดเปิดที่กลับไปเป็น fixed ก็บวก safe-area ใน
                  nova.css ให้แล้ว) ถ้าเว้นตรงนี้อีกจะกลายเป็นช่องว่างค้างใต้แถบเมนูบนเท่าความสูงติ่งจอ */}
              <div className="chat-head px-3 py-2.5 border-b border-night-border flex items-center gap-2 shrink-0 bg-night-surface">
                <button className="chat-mobile-back lg:hidden p-1 -ml-1 text-night-ink-2" aria-label="กลับไปรายการแชท" onClick={() => { setSelected(null); setInfoOpen(false); }}><ChevronLeft size={26} /></button>
                <div className={`chat-head-av ${avatarTone(selected.id)} w-10 h-10 rounded-full bg-night-accent/25 text-brand-600 dark:text-night-accent-light flex items-center justify-center text-sm font-semibold shrink-0 relative overflow-hidden`}>
                  <span>{initial(selected.customer_name)}</span>
                  {selected.profile_pic && <img src={selected.profile_pic} alt="" className="absolute inset-0 w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
                </div>
                <div className="min-w-0 flex-1">
                  {!hasSidePanel && !lockedBy
                    ? <button type="button" className="chat-head-name block max-w-full text-left font-semibold text-night-ink truncate" title="ข้อมูลลูกค้า"
                        onClick={() => { setComposeMode("customer"); if (isTouchRef.current) markFormActivity(); }}>{chatName(selected)}</button>
                    : <div className="chat-head-name font-semibold text-night-ink truncate">{chatName(selected)}</div>}
                  <div className="flex items-center gap-2 flex-wrap">
                    {selected.page_name && (
                      <span className="chat-head-page inline-flex items-center gap-1 text-xs font-semibold px-1.5 py-0.5 rounded-md bg-night-accent/25 text-night-accent-light max-w-[45vw] sm:max-w-[240px]">
                        <img src={pagePic(selected.page_id)} alt="" className="w-4 h-4 rounded-full object-cover shrink-0" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                        <span className="truncate">{selected.page_name}</span>
                      </span>
                    )}
                    {leadInterestOf(selected.lead_interest) && (
                      <span title={leadInterestTitle(selected)} className={`lead-pill lead-${selected.lead_interest} shrink-0`}>
                        {leadInterestOf(selected.lead_interest).label}
                      </span>
                    )}
                    <button onClick={() => setInfoOpen((o) => !o)} className="chat-head-src text-[11px] text-night-ink-2 flex items-center gap-1 hover:text-brand-600 min-w-0">
                      <span className="truncate">มาจาก {adSources.length ? `แอด ${adSources.length} ตัว` : srcLabel(selected)}{selected.country ? ` · ${selected.country}` : ""}</span> <ChevronDown size={12} className={`shrink-0 ${infoOpen ? "rotate-180" : ""}`} />
                    </button>
                    {/* มือถือ: เลือกภาษาที่ส่งอยู่ตรงนี้ ห่างแป้นพิมพ์ (owner 15 ธ.ค. 69) */}
                    {/* ปุ่มภาษาบนมือถือย้ายไปเหนือปุ่มส่ง (ธง + ตัวย่อประเทศ · 16 ธ.ค. 69) */}
                  </div>
                  {/* ป้ายกำกับจาก Meta — ต้องเห็นก่อนเริ่มตอบ (จ่ายแล้ว/ลูกค้าเก่า/สแปม)
                      ติด/ถอด/สร้างที่นี่ได้เลย ผลขึ้นใน Meta Business Suite ทันที
                      LINE/Instagram จะไม่เรนเดอร์ เพราะ Meta ผูกป้ายกับ PSID ของเพจ Facebook เท่านั้น */}
                  <div className="chat-head-labels mt-1"><MetaLabels row={selected} readOnly={!hasSidePanel} onLabelsChange={syncQuickTagsFromMeta} refreshToken={metaLabelsRefreshToken} /></div>
                </div>
                {/* ปุ่ม ⓘ ขวาบนเอาออกแล้ว (owner 15 ธ.ค. 69) — มือถือแตะชื่อลูกค้าบนหัวแชทเพื่อเปิดข้อมูลลูกค้าแทน */}
              </div>

              {/* แผงรายละเอียดแอด (กดขยายจากหัวแชท) */}
              {infoOpen && (
                <div className="border-b border-night-border p-3 max-h-72 overflow-y-auto bg-night-surface2/60 space-y-2">
                  <div className="text-[11px] text-night-ink-2">ประเทศ: {selected.country || "ไม่ทราบ"} · ภาษา: {selected.cust_lang || "-"} · {selected.source === "line" ? "LINE User ID" : selected.source === "telegram" ? "Telegram ID" : "FB"} {selected.psid || "-"}</div>
                  <div className="text-xs text-night-ink-3">มาจากแอด{adSources.length ? ` (${adSources.length})` : ""}</div>
                  {adLoading && <div className="text-[11px] text-night-ink-3">กำลังโหลดข้อมูลแอด...</div>}
                  {!adLoading && adSources.length === 0 && <div className="text-[11px] text-night-ink-2">{srcLabel(selected)}</div>}
                  {adSources.map(renderAd)}
                </div>
              )}
              {/* แบนเนอร์บอกแพลตฟอร์มและว่าเป็นคอมเมนต์จากโพสต์/แอดไหน */}
              {isCommentChat(selected) && (
                <div className={`px-3 py-2 border-b text-[11px] shrink-0 ${isInstagramComment(selected) ? "border-fuchsia-500/40 bg-fuchsia-500/15" : "border-sky-500/40 bg-sky-500/15"}`}>
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5">
                      <span className={`px-2 py-0.5 rounded-full text-white font-semibold ${isInstagramComment(selected) ? "bg-gradient-to-r from-fuchsia-600 to-orange-500" : "bg-sky-600"}`}>
                        {isInstagramComment(selected) ? "◎ IG" : "f Facebook"} · {selected.comment_is_ad ? "คอมเมนต์จาก Ads" : "คอมเมนต์จากโพสต์ปกติ"}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-night-surface border border-sky-500/40 text-sky-300 max-w-full truncate">เพจ: {selected.page_name || selected.page_id}</span>
                      {selected.comment_is_ad && <span className="px-2 py-0.5 rounded-full bg-night-surface border border-purple-500/40 text-purple-300 max-w-full truncate">
                        Ads: {(selected.comment_ad_names?.length ? selected.comment_ad_names.join(", ") : selected.comment_ad_name) || "-"}
                      </span>}
                      {selected.comment_is_ad && <span className="px-2 py-0.5 rounded-full bg-night-surface border border-night-border text-night-ink-2 max-w-full break-all">
                        Ad ID: {(selected.comment_ad_ids?.length ? selected.comment_ad_ids.join(", ") : selected.entry_ad_id) || "-"}
                      </span>}
                    </div>
                  {selected.comment_permalink && (
                    <a href={selected.comment_permalink} target="_blank" rel="noopener noreferrer" className="shrink-0 text-brand-600 hover:text-brand-600 hover:underline inline-flex items-center gap-1 font-medium">
                      {isInstagramComment(selected) ? "Instagram" : "Facebook"} <ArrowUpCircle size={11} className="rotate-45" />
                    </a>
                  )}
                  </div>
                  <div className="mt-2 inline-flex rounded-lg border border-sky-500/40 bg-night-surface px-2.5 py-1 font-semibold text-sky-400">ตอบใต้คอมเมนต์</div>
                </div>
              )}
              {selected.source === "instagram" && (
                <div className="px-3 py-2 border-b border-fuchsia-500/40 bg-fuchsia-500/15 text-[11px] shrink-0 flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-gradient-to-r from-fuchsia-600 to-orange-500 text-white font-semibold">◎ Instagram DM</span>
                  <span className="text-fuchsia-300 truncate">บัญชี: {selected.page_name || selected.page_id}</span>
                </div>
              )}
              {selected.source === "line" && (
                <div className="chat-line-strip px-3 py-2 border-b border-emerald-500/40 bg-emerald-500/15 text-[11px] shrink-0 flex flex-wrap items-center gap-2">
                  {/* เขียว LINE ทึบ + ตัวขาว ได้คอนทราสต์แค่ 2.26 (ต่ำกว่าเกณฑ์ทั้งสองธีม)
                      ใช้แพทเทิร์นเดียวกับป้ายในลิสต์: พื้นเขียวจาง + ตัวเขียวเข้ม — อ่านออกและยังเป็นสี LINE */}
                  <span className="px-2 py-0.5 rounded-full bg-[#06C755]/15 text-[#00722F] dark:text-[#3FCF6A] font-semibold">LINE OA</span>
                  <span className="text-emerald-300 truncate">บัญชี: {selected.page_name || "LINE Official Account"}</span>
                  <span className="text-amber-400 md:ml-auto">คำตอบจาก LINE OA Manager ไม่ถูกส่งออกทาง API · ตอบจากแอปนี้เพื่อให้ประวัติครบ</span>
                </div>
              )}
              {selected.source === "telegram" && (
                <div className="chat-line-strip px-3 py-2 border-b border-sky-500/40 bg-sky-500/15 text-[11px] shrink-0 flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold">Telegram</span>
                  <span className="text-sky-700 dark:text-sky-300 truncate">บัญชี: {selected.page_name || "Telegram"}</span>
                </div>
              )}
              {/* มือถือ: แถบสรุปจาก AI ใต้หัวแชท — รู้เรื่องลูกค้าทันทีไม่ต้องไล่อ่านย้อน · แตะ = เปิดข้อมูลลูกค้า */}
              {!hasSidePanel && !lockedBy && (selected.lead_interest_reason || selected.ai_summary) && (
                <button type="button" className="chat-ai-bar" onClick={() => { setComposeMode("customer"); if (isTouchRef.current) markFormActivity(); }}>
                  <Sparkles size={15} className="shrink-0 mt-0.5" />
                  <span>AI: {selected.lead_interest_reason || selected.ai_summary}</span>
                </button>
              )}
              <div className="chat-thread flex-1 min-h-[96px] overflow-y-auto overscroll-contain p-4 space-y-2 bg-night-surface2/40">
                {selected.transcript === null ? <Spinner label="กำลังโหลดบทสนทนา..." /> : <>{tStart > 0 && (
                  <div className="flex justify-center">
                    <button type="button" onClick={() => setMsgWindow((n) => n + MSG_WINDOW_STEP * 2)}
                      className="px-3 py-1.5 rounded-full text-xs border border-night-border bg-night-surface text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
                      ดูข้อความก่อนหน้า ({tStart} ข้อความ)
                    </button>
                  </div>
                )}{tItems.map((m, i) => i < tStart ? null : (
                  m.w === "p" ? (
                    <div key={i} data-msg-at={m.at || undefined} data-msg-mid={m.mid || undefined} className={`flex flex-col items-end group ${isHl(m) ? "scroll-mt-20" : ""} ${m.pending ? "opacity-60" : ""}`}>
                      <div className="relative max-w-[80%] flex flex-col items-end">
                        {m.reply_to_text && (
                          <button type="button" onClick={() => goToReplyTarget(m)} className="mb-1 w-full max-h-32 overflow-y-auto rounded-xl border border-night-border bg-night-surface px-3 py-2 text-left text-[11px] leading-relaxed text-night-ink-2 hover:border-night-accent/40 focus:outline-none focus:ring-2 focus:ring-brand-500">
                            <span className="mb-1 block font-semibold text-night-accent-light">↩︎ ตอบกลับ · คลิกเพื่อไปยังข้อความต้นทาง</span>
                            <span className="flex items-start gap-2">
                              {m.reply_to_img && <img src={m.reply_to_img} alt="รูปที่ตอบกลับ" className="h-16 w-16 shrink-0 rounded-lg object-cover" />}
                              <span className="min-w-0 whitespace-pre-wrap break-words">{m.reply_to_text}</span>
                            </span>
                          </button>
                        )}
                        {m.img && isVideoMsg(m)
                          ? <ChatVideoThumb url={m.img} onOpen={() => setLightbox({ url: m.img, video: true })} />
                          : m.img
                          ? <button type="button" onClick={() => setLightbox(m.img)} className="block rounded-2xl focus:outline-none focus:ring-2 focus:ring-amber-300 cursor-zoom-in" aria-label="ดูรูปขยาย">
                              {(m.sticker || m.t === "[สติกเกอร์]")
                                ? <img src={m.img} alt="สติกเกอร์" className="w-40 max-w-full object-contain" />
                                : <img src={m.img} alt="รูปที่ส่ง" className="max-w-full max-h-60 rounded-2xl object-contain" />}
                            </button>
                          : <>
                            {/* บับเบิลเป็น div ไม่ใช่ button — เดิมทั้งก้อนเป็นปุ่ม คลิกแล้วเปิดเมนู ทำให้ลากเลือก/ก๊อปข้อความไม่ได้
                                เมนูย้ายไปปุ่ม ⋯ ที่โผล่ตอนเอาเมาส์ชี้ (เหมือน Messenger) */}
                            <div className="chat-bubble chat-bubble-me block w-full text-left text-white rounded-2xl rounded-br-sm px-3 py-2 text-sm whitespace-pre-wrap break-words shadow-sm select-text cursor-text">{m.t}</div>
                            <ChatFile m={m} />
                            {showTh(m) && (
                              <div className="chat-tr is-me text-[11px] text-night-accent-light mt-0.5 px-1 whitespace-pre-wrap break-words text-right">🇹🇭 {thOf(m) || "กำลังแปล..."}</div>
                            )}
                          </>}
                        {/* ปุ่ม ⋯ เปิดเมนูข้อความ — บนคอมโผล่ตอนชี้เมาส์ บนมือถือโชว์ตลอด (ไม่มี hover ให้ใช้) */}
                        <button
                          type="button"
                          onClick={() => openMessageMenu(i, m, "admin")}
                          title="ตัวเลือกข้อความ"
                          aria-label="ตัวเลือกข้อความ"
                          className="absolute -left-9 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-night-surface2 text-night-ink-2 opacity-100 transition hover:text-night-ink md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                        >
                          <MoreVertical size={15} />
                        </button>
                        {MSG_REPLY_ENABLED && messageMenu?.index === i && messageMenu?.side === "admin" && (
                          <div className="absolute right-0 top-full z-30 mt-1 w-52 overflow-hidden rounded-xl border border-night-border bg-night-surface shadow-xl">
                            <button onClick={() => { setReplyTo({ text: messageMenu.text, img: messageMenu.img, mid: messageMenu.mid, at: messageMenu.at, quoteToken: messageMenu.quoteToken, side: "admin" }); setMessageMenu(null); }} className="block w-full px-3 py-2.5 text-left text-xs font-medium text-night-ink hover:bg-night-surface2">↩︎ ตอบกลับข้อความนี้</button>
                          </div>
                        )}
                      </div>
                      {/* ผู้ตอบ: ส่งจากแอปเรารู้อีเมล (m.by) · ตอบจากกล่องข้อความเพจ Meta ไม่ส่งชื่อมา = "ตอบจากเพจ" */}
                      <div className="chat-meta text-[10px] text-night-ink-3 mt-0.5 pr-1 flex items-center gap-1">
                        {m.auto_reply
                          ? <span className="text-amber-400 font-medium" title={`${m.via === "telegram" ? "ลูกค้าได้รับข้อความอัตโนมัตินี้แล้ว (แก้ข้อความได้ที่ ตั้งค่า › ข้อความบันทึกไว้)" : "LINE ตอบลูกค้าไปเองแล้ว (ตั้งใน LINE OA Manager) — ระบบบันทึกไว้ให้เห็นเท่านั้น ไม่ได้ส่งซ้ำ"}`}>🤖 {m.by || "ตอบอัตโนมัติ"}</span>
                          : <span className="text-emerald-400 font-medium">{m.by || (m.via === "telegram" ? "ตอบจากแอป Telegram" : "ตอบจากเพจ")}</span>}
                        <span>{fmtMsgTime(m.at)}</span>
                        {m.edited_at && <span title={fmtMsgTime(m.edited_at)}>· แก้ไขแล้ว</span>}
                        {m.pending
                          ? <span className="text-amber-500">· กำลังส่ง…</span>
                          : isLastPageMsg(i) && custReadStatus(m) && (
                            <span className={custReadStatus(m).read ? "text-sky-500" : "text-night-ink-3"}>· {custReadStatus(m).label}</span>
                          )}
                      </div>
                    </div>
                  ) : (
                    <div key={i} data-msg-at={m.at || undefined} data-msg-mid={m.mid || undefined} className="flex flex-col items-start group scroll-mt-20">
                      {/* ไฮไลต์ข้อความที่ถูกอ้างถึงจากลิสต์หลักฐาน (ตอบช้า/ยังไม่ตอบ) */}
                      {isHl(m) && (
                        <div className="text-[10px] font-semibold text-amber-400 bg-amber-500/15 rounded-full px-2 py-0.5 mb-1">
                          {highlightReason === "reply" ? "↩︎ ข้อความต้นทาง"
                            : <>⬇ ข้อความนี้คือรอบที่{selected?.awaiting_reply && i === tItems.length - 1 ? "ยังไม่ได้ตอบ" : "ตอบช้า"}</>}
                        </div>
                      )}
                      {/* ที่มาจากสตอรี่ IG — บอกให้แอดมินรู้ว่าลูกค้าทักเพราะเห็นสตอรี่ (ตอบสตอรี่ / แท็กเราในสตอรี่) */}
                      {m.via === "instagram_story" && (
                        <div className="mb-1 flex items-center gap-1.5 rounded-full border border-pink-500/30 bg-pink-500/10 px-2.5 py-1 text-[10.5px] font-semibold text-pink-300">
                          <Instagram size={11} className="shrink-0" />
                          {m.story_kind === "mention" ? "แท็กเราในสตอรี่" : "ตอบจากสตอรี่"}
                          {m.story_url && (
                            <a href={m.story_url} target="_blank" rel="noopener noreferrer" className="underline hover:text-pink-200">ดูสตอรี่</a>
                          )}
                        </div>
                      )}
                      {m.via === "telegram" && m.reply_to_text && (
                        <button type="button" onClick={() => goToReplyTarget(m)} className="mb-1 max-w-[80%] rounded-xl border border-night-border bg-night-surface px-3 py-1.5 text-left text-[11px] leading-relaxed text-night-ink-2 hover:border-night-accent/40 focus:outline-none focus:ring-2 focus:ring-brand-500">
                          <span className="block font-semibold text-night-accent-light">↩︎ ลูกค้าตอบกลับข้อความนี้</span>
                          <span className="line-clamp-3 whitespace-pre-wrap break-words">{m.reply_to_text}</span>
                        </button>
                      )}
                      <div className={`relative max-w-[80%] ${isHl(m) ? "ring-2 ring-amber-400 rounded-2xl" : ""}`}>
                        {m.img && isVideoMsg(m)
                          ? <ChatVideoThumb url={m.img} onOpen={() => setLightbox({ url: m.img, video: true })} />
                          : m.img
                          ? <button type="button" onClick={() => setLightbox(m.img)} className="block rounded-2xl focus:outline-none focus:ring-2 focus:ring-brand-500 cursor-zoom-in" aria-label="ดูรูปขยาย">
                              {(m.sticker || m.t === "[สติกเกอร์]")
                                ? <img src={m.img} alt="สติกเกอร์" className="w-40 max-w-full object-contain" />
                                : <img src={m.img} alt="รูปลูกค้า" className="max-w-full max-h-60 rounded-2xl object-contain" />}
                            </button>
                          : <>
                              <div className="chat-bubble chat-bubble-cust block w-full text-left bg-night-surface border border-night-border rounded-2xl rounded-bl-sm px-3 py-2 text-sm whitespace-pre-wrap break-words text-night-ink select-text cursor-text">{m.t}</div>
                              <ChatFile m={m} />
                              {showTh(m) && (
                                <div className="chat-tr text-[11px] text-emerald-400 mt-0.5 px-1 whitespace-pre-wrap break-words">🇹🇭 {thOf(m) || "กำลังแปล..."}</div>
                              )}
                            </>}
                        {/* ปุ่ม ⋯ เปิดเมนูข้อความ — บนคอมโผล่ตอนชี้เมาส์ บนมือถือโชว์ตลอด (ไม่มี hover ให้ใช้) */}
                        <button
                          type="button"
                          onClick={() => openMessageMenu(i, m, "customer")}
                          title="ตัวเลือกข้อความ"
                          aria-label="ตัวเลือกข้อความ"
                          className="absolute -right-9 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-night-surface2 text-night-ink-2 opacity-100 transition hover:text-night-ink md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                        >
                          <MoreVertical size={15} />
                        </button>
                        {messageMenu?.index === i && messageMenu?.side === "customer" && (
                          <div className="absolute left-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-xl border border-night-border bg-night-surface shadow-xl">
                            {MSG_REPLY_ENABLED && <button onClick={() => { setReplyTo({ text: messageMenu.text, img: messageMenu.img, mid: messageMenu.mid, at: messageMenu.at, quoteToken: messageMenu.quoteToken, side: "customer" }); setMessageMenu(null); }} className="block w-full px-3 py-2.5 text-left text-xs font-medium text-night-ink hover:bg-night-surface2">↩︎ ตอบกลับข้อความนี้</button>}
                            {!m.img && <button onClick={() => beginKnowledgeCapture(m.t)} className="block w-full border-t border-night-border-subtle px-3 py-2.5 text-left text-xs font-medium text-night-accent-light hover:bg-night-accent/15">บันทึกเข้าคลังคำถาม</button>}
                            {!m.img && <button onClick={() => takeAsAddress(m.t)} className="block w-full border-t border-night-border-subtle px-3 py-2.5 text-left text-xs font-medium text-night-ink hover:bg-night-surface2">📦 ใช้เป็นที่อยู่ลูกค้า</button>}
                          </div>
                        )}
                      </div>
                      {/* ชิปบันทึกด่วน — โผล่เมื่อข้อความลูกค้าดูเหมือนไอดีเทรด/username TradingView และยังไม่เคยบันทึกค่านี้ */}
                      {!m.img && (() => {
                        const tid = detectTradeIdCandidate(m.t);
                        const tv = detectTvUsernameCandidate(m.t);
                        const chips = [];
                        if (tid && String(selected?.trade_id || "") !== tid) chips.push({ key: `${i}-tid`, field: "trade_id", value: tid, label: `บันทึกเป็นไอดีเทรด: ${tid}` });
                        if (tv && String(selected?.username || "") !== tv) chips.push({ key: `${i}-tv`, field: "username", value: tv, label: `บันทึกเป็น username TV: ${tv}` });
                        const addrChip = looksLikeAddress(m.t);
                        if (!chips.length && !addrChip) return null;
                        return (
                          <div className="flex flex-wrap gap-1.5 mt-1">
                            {chips.map((c) => {
                              const st = quickFillState[c.key];
                              return (
                                <button
                                  key={c.key}
                                  disabled={st === "saving"}
                                  onClick={() => quickSaveField(c.field, c.value, c.key)}
                                  className={`text-[11px] font-medium rounded-full px-2.5 py-1 border disabled:opacity-60 ${
                                    st === "saved" ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                                    : st === "error" ? "border-rose-500/40 bg-rose-500/15 text-rose-400"
                                    : "border-night-accent/40 bg-night-accent/15 text-night-accent-light hover:bg-night-accent/25"
                                  }`}
                                >
                                  {st === "saving" ? "กำลังบันทึก..." : st === "saved" ? `✓ บันทึกแล้ว: ${c.value}` : st === "error" ? "บันทึกไม่สำเร็จ ลองใหม่" : `+ ${c.label}`}
                                </button>
                              );
                            })}
                            {addrChip && (
                              <button onClick={() => takeAsAddress(m.t)}
                                className="text-[11px] font-medium rounded-full px-2.5 py-1 border border-night-accent/40 bg-night-accent/15 text-night-accent-light hover:bg-night-accent/25">
                                📦 ใช้เป็นที่อยู่ลูกค้า
                              </button>
                            )}
                          </div>
                        );
                      })()}
                      <div className="chat-meta text-[10px] text-night-ink-3 mt-0.5 pl-1">{fmtMsgTime(m.at)}{m.edited_at && <span title={fmtMsgTime(m.edited_at)}> · แก้ไขแล้ว</span>}</div>
                    </div>
                  )
                ))}
                {/* ลูกค้ารอตอบอยู่ — บอกท้ายบทสนทนาว่ารอมานานเท่าไหร่ (ต้นแบบรีโนเวท 14 ธ.ค. 69) */}
                {selected.awaiting_reply && !selectedReadOnly && (() => {
                  const last = [...tItems].reverse().find((x) => x?.w === "u" && x.at);
                  const ms = last ? Date.now() - Date.parse(last.at) : NaN;
                  if (!Number.isFinite(ms) || ms < 60_000) return null;
                  const min = Math.round(ms / 60_000);
                  const label = min < 60 ? `${min} นาที` : min < 1440 ? `${Math.round(min / 60)} ชม.` : `${Math.round(min / 1440)} วัน`;
                  return <div className="chat-wait-pill"><Clock size={13} strokeWidth={2.4} /> ลูกค้ารอตอบ {label}</div>;
                })()}
                <div ref={bottomRef} /></>}
              </div>
              {/* ใครกำลังพิมพ์อยู่ในห้องนี้ — กันสองคนตอบทับกัน */}
              {Object.keys(typingBy).length > 0 && !lockedBy && (
                <div className="flex items-center gap-2 border-t border-night-border-subtle px-4 py-1.5 text-[11px] text-night-accent">
                  <span className="flex gap-0.5">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-night-accent [animation-delay:0ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-night-accent [animation-delay:120ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-night-accent [animation-delay:240ms]" />
                  </span>
                  {Object.keys(typingBy).map((who) => who.split("@")[0]).join(", ")} กำลังพิมพ์อยู่…
                </div>
              )}
              {sendMsg && (
                <div className="border-t border-night-border-subtle px-4 py-1.5 text-[11px] text-night-ink-2">
                  <div className="whitespace-pre-wrap break-words">{sendMsg}</div>
                  {/* ตอบผ่านแอปไม่ได้เพราะ Meta ยังไม่อนุมัติ Advanced Access — อย่าปล่อยให้ตัน
                      เปิดกล่องข้อความของเพจไปตอบได้เลย แล้วข้อความจะไหลกลับเข้าห้องนี้เองทาง webhook */}
                  {/Standard Access|App Review/i.test(sendMsg) && selected?.psid && selected?.page_id && (
                    <button
                      type="button"
                      onClick={async () => {
                        // ก็อปข้อความฉบับที่แปลแล้ว (คือฉบับที่ลูกค้าควรได้) แล้วเปิดเธรดนั้นให้เลย
                        // เหลือแค่วาง + กดส่ง — เร็วกว่าไปไล่หาห้องในกล่องข้อความเพจเอง
                        const text = failedText || reply;
                        try { if (text) await navigator.clipboard.writeText(text); } catch { /* บางเบราว์เซอร์ไม่ให้เขียนคลิปบอร์ด */ }
                        window.open(
                          `https://business.facebook.com/latest/inbox/all?asset_id=${encodeURIComponent(selected.page_id)}&thread_id=${encodeURIComponent(selected.psid)}`,
                          "_blank", "noopener",
                        );
                        setSendMsg("คัดลอกข้อความแล้ว — วางในกล่องข้อความเพจที่เปิดขึ้นมา แล้วกดส่ง · ข้อความจะกลับมาโผล่ในห้องนี้เองภายในไม่กี่วินาที");
                      }}
                      className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-night-accent bg-night-surface2 px-2.5 py-1 text-[11.5px] font-medium text-night-accent">
                      <ExternalLink size={12} /> คัดลอกข้อความ + เปิดกล่องข้อความเพจ
                    </button>
                  )}
                </div>
              )}
              {knowledgeCaptureMsg && !knowledgeCapture && <div className="px-4 py-1.5 text-[11px] font-medium text-emerald-400 border-t border-emerald-100 bg-emerald-500/15">{knowledgeCaptureMsg}</div>}
              {/* ระยะกันแถบโฮมย้ายไปคุมใน nova.css แทน inline style — เพราะตอนคีย์บอร์ดเปิดต้องตัดระยะนี้ทิ้ง
                  (คีย์บอร์ดบังแถบโฮมอยู่แล้ว) ซึ่ง inline style เขียนทับด้วย CSS ไม่ได้ */}
              <div className="chat-composer p-3 border-t border-night-border relative shrink-0">
                {lockedBy && (
                  <div className="chat-lock-veil" role="status" aria-live="polite">
                    {renderLockCard()}
                  </div>
                )}
                {incomingReq && (
                  <div className="chat-lock-ask" role="alertdialog" aria-label="คำขอตอบแชทแทน">
                    <div className="chat-lock-ask-card">
                      <div className="chat-lock-ask-ring">
                        <svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" />
                          <circle cx="18" cy="18" r="16" className="is-bar" style={{ strokeDashoffset: `${Math.min(100, (((nowTick || Date.now()) - incomingReq.at) / (TAKEOVER_WAIT_S * 10)))}` }} /></svg>
                        <span>{Math.max(0, TAKEOVER_WAIT_S - Math.floor(((nowTick || Date.now()) - incomingReq.at) / 1000))}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="chat-lock-ask-title"><b>{incomingReq.who.split("@")[0] || "แอดมินอีกคน"}</b> ขอตอบแชทนี้แทน</div>
                        <div className="chat-lock-ask-sub">ยอมรับ = ปล่อยห้องให้ ร่างของคุณยังเก็บไว้ · ไม่กดอะไร {TAKEOVER_WAIT_S} วิ = ยกให้อัตโนมัติ</div>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <button type="button" className="chat-lock-ask-no" onClick={() => answerTakeover(false)}>ฉันยังตอบอยู่</button>
                        <button type="button" className="chat-lock-ask-yes" onClick={() => answerTakeover(true)}>ยอมรับ</button>
                      </div>
                    </div>
                  </div>
                )}
                {/* มือถือ: แท็บ ตอบแชท/เช็คไอดีเทรด/ข้อมูลลูกค้า ถอดออกแล้ว (รีโนเวท 14 ธ.ค. 69) — กินที่จนแทบไม่เหลือที่ให้อ่านแชท
                    ข้อมูลลูกค้า = ปุ่ม ⓘ บนหัวแชท · เช็คไอดีเทรด = ปุ่มในแถวเครื่องมือใต้ช่องพิมพ์ · ทั้งสองเปิดเป็นแผ่นเลื่อนจากด้านล่าง */}

                {activeCompose === "trade" && (
                  <MobileSheet title="เช็คไอดีเทรด" onClose={() => { setComposeMode("reply"); clearFormActivity(); }}>
                  <div {...formActivityProps} className="m-sheet-body">
                    <TradeIdChecker darkMode />
                  </div>
                  </MobileSheet>
                )}
                {activeCompose === "tv" && (
                  <MobileSheet title={`เพิ่มสิทธิ์ · ${chatName(selected, "ลูกค้า")}`} onClose={() => { setComposeMode("reply"); clearFormActivity(); }}>
                  <div {...formActivityProps} className="m-sheet-body">
                    {/* ติดป้ายได้ในแผ่นนี้เลย (เช่น ✅ เปิดบัญชีแล้ว หลังเพิ่มสิทธิ์) — owner 15 ธ.ค. 69 */}
                    <div className="tv-sheet-labels space-y-2.5">{LabelsEditor()}</div>
                    <CustomerDataForm
                      darkMode
                      compact
                      section="tv"
                      row={selected}
                      onSaved={(v) => {
                        setSelected((sel) => (sel ? { ...sel, ...v } : sel));
                        setList((l) => (l || []).map((x) => (x.id === selected.id ? { ...x, ...v } : x)));
                      }}
                    />
                  </div>
                  </MobileSheet>
                )}
                {activeCompose === "customer" && (
                  <MobileSheet title={chatName(selected, "ข้อมูลลูกค้า")} onClose={() => { setComposeMode("reply"); clearFormActivity(); }}>
                  <div {...formActivityProps} className="m-sheet-body">
                    {/* ฟอร์มข้อมูลลูกค้ามาก่อน (ใช้บ่อยสุด — Danai 14 ธ.ค. 69) แล้วค่อยสถานะลูกค้า/สรุป/ระยะข้อมูลด้านล่าง */}
                    <CustomerDataForm
                      darkMode
                      compact
                      section={tvGrantOn ? "data" : "all"}
                      addressDraft={addressDraft}
                      row={selected}
                      onSaved={(v) => {
                        setSelected((sel) => (sel ? { ...sel, ...v } : sel));
                        setList((l) => (l || []).map((x) => (x.id === selected.id ? { ...x, ...v } : x)));
                      }}
                    />
                    <div className="mt-4">{ConversationInsights()}</div>
                    {/* ย้ายมาจากเมนูแฮมเบอร์เกอร์ที่ถอดออกไป — บนจอแคบไม่มีแผงขวา
                        ถ้าไม่ย้ายมา จะกดทำเป็นอ่านแล้ว/ไม่สนใจ/บล็อก จากมือถือไม่ได้เลย */}
                    <div className="mt-2.5 space-y-2 border-t border-night-border pt-2.5">
                      {selected.unread
                        ? <button onClick={() => setUnread(false)} className="w-full text-xs border border-emerald-500/40 text-emerald-400 rounded-lg px-2 py-1.5">ทำเป็นอ่านแล้ว</button>
                        : <button onClick={() => setUnread(true)} className="w-full text-xs border border-night-border text-night-ink-2 rounded-lg px-2 py-1.5">ทำเป็นยังไม่อ่าน</button>}
                      {retentionBox}
                      <button onClick={() => blockCustomer(selected.id, !selected.blocked_at)} disabled={blocking}
                        className={`w-full text-xs rounded-lg px-2 py-1.5 font-medium flex items-center justify-center gap-1 disabled:opacity-50 ${selected.blocked_at ? "border border-emerald-500/40 text-emerald-400" : "border border-rose-500/40 text-rose-400"}`}>
                        {blocking ? <Loader2 className="animate-spin" size={13} /> : <AlertTriangle size={13} />} {selected.blocked_at ? "ปลดบล็อก" : "บล็อก (สแปม)"}
                      </button>
                    </div>
                  </div>
                  </MobileSheet>
                )}

                {activeCompose === "reply" && selectedReadOnly && (
                  <div className="rounded-xl border border-night-border bg-night-surface2 px-4 py-3 text-[12.5px] text-night-ink-2">
                    👁 <b className="text-night-ink">เพจนี้ดูอย่างเดียว</b> — ดึงแชทมาไว้สรุปข้อมูล ตอบแชทจากแอปไม่ได้ (ติดป้าย/สถานะได้ ส่งไป Meta ตามปกติ)
                    <span className="block text-[11px] text-night-ink-3 mt-0.5">เห็นเฉพาะคนที่ owner กำหนด · ไม่ขึ้นแจ้งเตือนแชทค้าง ไม่นับสถิติการตอบ/แต้ม</span>
                  </div>
                )}
                {activeCompose === "reply" && !selectedReadOnly && (<>
                {/* แถบ "พิมพ์ไทย — ระบบแปลแล้วส่ง" + ตัวเลือกภาษาแบบเดิมเอาออกแล้ว (14 ธ.ค. 69) — ใช้ป้ายภาษาในช่องพิมพ์แทนทั้งมือถือและจอคอม */}
                {savedOpen && (
                  <div className="absolute bottom-full left-3 right-3 mb-1 bg-night-surface border border-night-border rounded-lg shadow-lg max-h-80 overflow-y-auto z-10 divide-y divide-night-border-subtle">
                    {savedReplies.length > 0 && (
                      <div className="sticky top-0 z-[1] bg-night-surface px-3 py-2 flex items-center gap-2 text-[11px]">
                        <button onClick={() => { setPatternMode((m) => !m); setPatternPick([]); setPatternName(null); }} className={`rounded-full px-2.5 py-1 font-semibold border ${patternMode ? "bg-night-accent text-white border-night-accent" : "border-night-border text-night-ink-2 hover:bg-night-surface2"}`}>
                          {patternMode ? "✓ โหมดแพทเทิร์น" : "แพทเทิร์น (ส่งหลายอัน)"}
                        </button>
                        <span className="text-night-ink-3 truncate">{patternMode ? "กดเลือกตามลำดับที่จะส่ง · ทยอยส่งทุก 2–5 วิ" : "กดเพื่อใส่ในช่องพิมพ์"}</span>
                      </div>
                    )}
                    {savedReplies.length > 0 && savedPatterns.some((p) => p.ids?.some((id) => savedReplies.some((x) => x.id === id))) && (
                      <div className="px-3 py-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-night-ink-3">แพทเทิร์นที่บันทึกไว้:</span>
                        {savedPatterns.filter((p) => p.ids?.some((id) => savedReplies.some((x) => x.id === id))).map((p) => {
                          const n = p.ids.filter((id) => savedReplies.some((x) => x.id === id)).length;
                          return (
                            <span key={p.id} className="inline-flex items-center rounded-full border border-night-border bg-night-surface2">
                              <button onClick={() => applyPattern(p)} className="pl-2.5 pr-1.5 py-1 font-medium text-night-ink hover:text-night-accent" title={p.ids.map((id) => { const i = savedReplies.findIndex((x) => x.id === id); return i >= 0 ? `${i + 1}. ${savedReplies[i].title || ""}` : null; }).filter(Boolean).join(" → ")}>{p.name} <span className="text-night-ink-3">({n})</span></button>
                              {patternDel === p.id
                                ? <button onClick={() => deletePattern(p)} onBlur={() => setPatternDel(null)} autoFocus className="pr-2 pl-0.5 font-semibold text-rose-400">ลบ?</button>
                                : <button onClick={() => deletePattern(p)} className="pr-2 pl-0.5 text-night-ink-3 hover:text-rose-400" title="ลบแพทเทิร์น"><X size={11} /></button>}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    {savedReplies.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-night-ink-2">{savedErr ? `ดึงไม่ได้: ${savedErr}` : "ยังไม่มีข้อความบันทึกไว้สำหรับช่องทางนี้ — เพิ่มได้ที่ ตั้งค่า › ข้อความบันทึกไว้"}</div>
                    ) : savedReplies.map((s, idx) => (
                      <button key={s.id} onClick={() => { if (patternMode) { if (!savedPickAtRef.current) savedPickAtRef.current = Math.max(1, ...(selected?.transcript || []).filter((m) => m?.w === "p" && !m.pending && !m._tmp).map((m) => new Date(m.at || 0).getTime() || 0)); setPatternPick((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id])); return; } insertSaved(s); }} className={`w-full text-left px-3 py-2 hover:bg-night-surface2 flex gap-2 ${patternMode && patternPick.includes(s.id) ? "bg-night-surface2" : ""}`}>
                        {patternMode && (
                          <span className={`shrink-0 w-5 h-5 mt-0.5 rounded-full border text-[10px] font-bold flex items-center justify-center ${patternPick.includes(s.id) ? "bg-night-accent border-night-accent text-white" : "border-night-border text-transparent"}`}>{patternPick.indexOf(s.id) + 1 || "·"}</span>
                        )}
                        {s.images.length > 0 && (
                          <span className="relative shrink-0">
                            <img src={s.images[0]} alt="" className="w-9 h-9 rounded object-cover border border-night-border" />
                            {s.images.length > 1 && <span className="absolute -bottom-1 -right-1 rounded-full bg-night-accent px-1 text-[9px] font-bold text-white">{s.images.length}</span>}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-night-ink truncate"><span className="text-night-ink-3 mr-1">{idx + 1}.</span>{s.title || "(ไม่มีชื่อ)"}</div>
                          <div className="text-[11px] text-night-ink-2 line-clamp-2 whitespace-pre-wrap break-words">{s.message}</div>
                        </div>
                      </button>
                    ))}
                    {patternMode && savedReplies.length > 0 && patternName !== null && (
                      <div className="sticky bottom-0 bg-night-surface px-3 py-2 flex items-center gap-2">
                        <input autoFocus value={patternName} onChange={(e) => setPatternName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") savePattern(); if (e.key === "Escape") setPatternName(null); }}
                          placeholder="ตั้งชื่อแพทเทิร์น" className="flex-1 min-w-0 rounded-lg border border-night-border bg-night-surface px-3 py-1.5 text-xs" />
                        <button onClick={() => setPatternName(null)} className="text-[11px] text-night-ink-3 px-1">ยกเลิก</button>
                        <button onClick={savePattern} disabled={!String(patternName).trim()} className="rounded-lg bg-brand-600 text-white px-3 py-1.5 text-xs font-semibold disabled:opacity-50">บันทึก</button>
                      </div>
                    )}
                    {patternMode && savedReplies.length > 0 && patternName === null && (
                      <div className="sticky bottom-0 bg-night-surface px-3 py-2 flex items-center gap-2">
                        <span className="text-[11px] text-night-ink-3">เลือก {patternPick.length} อัน</span>
                        {patternPick.length > 0 && <button onClick={() => setPatternPick([])} className="text-[11px] text-night-ink-3 underline">ล้าง</button>}
                        {patternPick.length > 0 && <span className="text-[11px] text-night-ink-3 truncate">ลำดับ: {patternPick.map((id) => savedReplies.findIndex((x) => x.id === id) + 1).filter((n) => n > 0).join(" → ")}</span>}
                        <button onClick={startSavePattern} disabled={!patternPick.length} className="ml-auto rounded-lg border border-night-border px-3 py-1.5 text-xs font-semibold text-night-ink-2 hover:bg-night-surface2 disabled:opacity-50">บันทึกแพทเทิร์น</button>
                        <button onClick={sendPattern} disabled={!patternPick.length || sending} className="rounded-lg bg-brand-600 text-white px-3 py-1.5 text-xs font-semibold disabled:opacity-50">
                          <Send size={13} className="inline -mt-0.5 mr-1" />ส่งแพทเทิร์น ({patternPick.length})
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {patternRun && (
                  <div className="mb-2 flex items-center gap-2 rounded-lg border border-night-border bg-night-surface2 px-3 py-2 text-xs text-night-ink-2">
                    <Loader2 size={14} className="animate-spin" />
                    <span>กำลังทยอยส่งแพทเทิร์น {patternRun.done}/{patternRun.total} (เว้น 2–5 วิ)</span>
                    <button onClick={() => { patternStopRef.current = true; }} className="ml-auto rounded-md border border-night-border px-2 py-0.5 text-[11px] hover:bg-night-surface">หยุด</button>
                  </div>
                )}
                {knowledgeOpen && (
                  <div className="absolute bottom-full left-3 right-3 mb-1 bg-night-surface border border-night-border rounded-xl shadow-xl max-h-80 overflow-hidden z-20 flex flex-col">
                    <div className="p-2 border-b border-night-border-subtle flex gap-2">
                      <input value={knowledgeQuery} onChange={(e) => setKnowledgeQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") searchKnowledge(); }} placeholder="ค้นหาคำถามหรือคำตอบเก่า..." className="flex-1 rounded-lg border border-night-border px-3 py-2 text-xs" />
                      <button onClick={() => searchKnowledge()} disabled={knowledgeLoading} className="rounded-lg bg-brand-600 text-white px-3 text-xs disabled:opacity-50">{knowledgeLoading ? "ค้นหา..." : "ค้นหา"}</button>
                      <button onClick={() => setKnowledgeOpen(false)} className="text-night-ink-3 px-1"><X size={16} /></button>
                    </div>
                    <div className="overflow-y-auto divide-y divide-night-border-subtle">
                      {knowledgeErr && <div className="p-3 text-xs text-rose-400">{knowledgeErr}</div>}
                      {!knowledgeLoading && !knowledgeErr && knowledgeResults.length === 0 && <div className="p-4 text-xs text-night-ink-3 text-center">ยังไม่พบคำตอบที่อนุมัติแล้ว</div>}
                      {knowledgeResults.map((item) => (
                        <button key={item.id} onClick={() => {
                          setReply((r) => r ? `${r}\n${item.answer}` : item.answer);
                          setKnowledgeOpen(false);
                          supabase.functions.invoke("knowledge-base", { body: { action: "used", page_id: selected.page_id, id: item.id } });
                        }} className="w-full text-left p-3 hover:bg-night-surface2">
                          <div className="text-xs font-medium text-night-ink whitespace-pre-wrap">KW: {item.question}</div>
                          <div className="text-xs text-emerald-400 mt-1 whitespace-pre-wrap">A: {item.answer}</div>
                          <div className="text-[10px] text-night-ink-3 mt-1">เคยใช้ {item.use_count || 0} ครั้ง</div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {/* ร่างคำตอบ — รายการแนวตั้ง แตะแถวไหน = ใส่ช่องพิมพ์ (ยังไม่ส่ง) */}
                {aiDraft?.loading && aiDraft.chatId === selected.id && (
                  <div className="ai-suggest" role="status" aria-label="AI กำลังร่างคำตอบ">
                    <div className="ai-suggest-head"><Loader2 size={14} className="animate-spin" /> AI กำลังร่างคำตอบ… <span className="ai-suggest-sub">ราว 10–20 วิ</span></div>
                    {[0, 1, 2].map((i) => <div key={i} className="ai-suggest-row is-skeleton"><CornerDownRight size={18} aria-hidden="true" /><span /></div>)}
                  </div>
                )}
                {aiDraft && aiDraft.chatId === selected.id && !aiDraft.loading && !aiDraft.error && aiDraft.options?.length > 0 && (
                  <div className="ai-suggest" role="group" aria-label="คำตอบที่ AI ร่างไว้">
                    <div className="ai-suggest-head">
                      <Sparkles size={14} /> AI ร่างคำตอบ <span className="ai-suggest-sub">แตะเพื่อใช้</span>
                      <button type="button" onClick={() => requestAiDraft(true, { insert: false })} disabled={!!lockedBy} aria-label="ร่างใหม่" title="ร่างใหม่"><RefreshCw size={14} /></button>
                      <button type="button" onClick={() => setAiDraft(null)} aria-label="ปิดร่าง AI" title="ปิด"><X size={15} /></button>
                    </div>
                    {aiDraft.options.map((o, i) => (
                      <button key={i} type="button" className={`ai-suggest-row ${aiDraft.picked === i ? "is-picked" : ""}`} onClick={() => pickAiOption(i)} aria-pressed={aiDraft.picked === i}
                        title={`${o.label || "ร่าง AI"} · มั่นใจ ${Math.round((o.confidence || 0) * 100)}%`}>
                        <CornerDownRight size={18} aria-hidden="true" />
                        <span className="ai-suggest-text">{o.reply}</span>
                        {o.confidence < 0.4 && <span className="ai-suggest-warn">ตรวจก่อนส่ง</span>}
                      </button>
                    ))}
                    {aiDraft.note && <p className="ai-suggest-note" title={aiDraft.note}>{aiDraft.note}</p>}
                  </div>
                )}
                {aiDraft && aiDraft.chatId === selected.id && !aiDraft.loading && aiDraft.error && (
                  <div className={`flex items-start justify-between gap-2 rounded-lg px-3 py-2 mb-1 text-xs border ${aiDraft.error ? "border-rose-500/40 bg-rose-500/10 text-rose-300" : "border-violet-500/30 bg-violet-500/10 text-night-ink-2"}`}>
                    {aiDraft.error ? <span className="flex flex-wrap items-center gap-x-2">{aiDraft.error}<button onClick={() => requestAiDraft(true)} className="underline underline-offset-2">ลองอีกครั้ง</button></span> : (
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-semibold text-violet-300 inline-flex items-center gap-1"><Sparkles size={12} /> AI ร่างให้แล้ว — ตรวจ/แก้ก่อนส่ง</span>
                          <span className={aiDraft.confidence >= 0.7 ? "text-emerald-400" : aiDraft.confidence >= 0.4 ? "text-amber-400" : "text-rose-400"}>มั่นใจ {Math.round(aiDraft.confidence * 100)}%</span>
                          <button onClick={() => requestAiDraft(true)} disabled={!!lockedBy} className="text-violet-300 underline underline-offset-2 hover:text-violet-200 disabled:opacity-40">ร่างใหม่</button>
                        </div>
                        {aiDraft.note && <div className="text-amber-300 whitespace-pre-wrap">{aiDraft.note}</div>}
                        {aiDraft.sources?.some((s) => s.used) && (
                          <div className="text-night-ink-3 line-clamp-2">อ้างอิง: {aiDraft.sources.filter((s) => s.used).map((s) => s.kind === "saved" ? `ข้อความบันทึก "${s.title || ""}"` : s.kind === "knowledge" ? "คลังคำตอบ" : s.kind === "recent" ? "คำตอบที่แอดมินเพิ่งใช้" : `คำตอบที่แอดมินเคยใช้ ${s.uses} ครั้ง`).join(" · ")}</div>
                        )}
                      </div>
                    )}
                    <button onClick={() => setAiDraft(null)} className="text-night-ink-3 hover:text-night-ink shrink-0"><X size={14} /></button>
                  </div>
                )}
                {replyTo && (
                  <div className="flex items-start justify-between gap-2 bg-night-surface2 rounded-lg px-3 py-2 mb-1 text-xs">
                    <div className="min-w-0 flex items-start gap-2">
                      {replyTo.img && (isVideoMsg(replyTo)
                        ? <video src={replyTo.img} preload="metadata" muted playsInline className="h-10 w-10 shrink-0 rounded-md object-cover bg-black" />
                        : <img src={replyTo.img} alt="รูปที่อ้างอิง" className="h-10 w-10 shrink-0 rounded-md object-cover" />)}
                      <span className="text-night-ink-2 whitespace-pre-wrap break-words line-clamp-3">↩︎ ตอบกลับ: {String(replyTo.text)}</span>
                    </div>
                    <button onClick={() => setReplyTo(null)} className="text-night-ink-3 hover:text-night-ink shrink-0"><X size={14} /></button>
                  </div>
                )}
                {/* รูป/ไฟล์ที่พักไว้รอส่ง — ลบได้
                    จำกัดความสูง: แนบรูปหลายรูปพร้อมกันบนมือถือ (คีย์บอร์ดเปิดอยู่แล้ว) ไม่งั้นแถวรูปจะดัน
                    ช่องพิมพ์ + พื้นที่แชทด้านบนให้เหลือแทบไม่เห็นอะไรเลย (ดู min-h ของกล่องข้อความด้านบน) */}
                {pendingFiles.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-2 max-h-24 overflow-y-auto overscroll-contain">
                    {pendingFiles.map((pf, idx) => (
                      <div key={idx} className="relative group">
                        {pf.preview && pf.type === "video"
                          ? <div className="relative w-16 h-16 rounded-lg overflow-hidden border border-night-border bg-black">
                              <video src={pf.preview} muted playsInline preload="metadata" className="w-full h-full object-cover" />
                              <span className="absolute inset-0 grid place-items-center text-white"><Play size={16} fill="currentColor" /></span>
                            </div>
                          : pf.preview
                          ? <img src={pf.preview} alt="" className="w-16 h-16 rounded-lg object-cover border border-night-border" />
                          : <div className="w-16 h-16 rounded-lg border border-night-border bg-night-surface2 flex items-center justify-center text-[9px] text-night-ink-2 text-center p-1 break-all">{pf.name}</div>}
                        <button onClick={() => removePending(idx)} className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white rounded-full w-5 h-5 flex items-center justify-center shadow" title="ลบ"><X size={12} /></button>
                      </div>
                    ))}
                  </div>
                )}
                {/* มือถือ: แพทเทิร์น (ส่งหลายข้อความตามลำดับ) เป็นชิปเหนือช่องพิมพ์ + ทางลัดเปิดข้อความบันทึก
                    — แถบชิปรูปทีละอันเอาออกแล้วตามที่ owner สั่ง (14 ธ.ค.) แต่แอดมินหาแพทเทิร์นไม่เจอ (ต้องกด + ก่อน) — 15 ธ.ค. 69 */}
                {!hasSidePanel && !lockedBy && !patternMode && !patternRun && savedReplies.length > 0 && (
                  <div className="m-quick-row" role="group" aria-label="แพทเทิร์นข้อความ">
                    {savedPatterns.filter((p) => p.ids?.some((id) => savedReplies.some((x) => x.id === id))).map((p) => (
                      <button key={p.id} type="button" className="m-quick-chip" onClick={() => { applyPattern(p); setSavedOpen(true); }}>
                        <span aria-hidden>📋</span>{p.name}
                      </button>
                    ))}
                    <button type="button" className="m-quick-chip is-ghost" onClick={() => setSavedOpen(true)}>
                      <MessageSquare size={14} aria-hidden /> ข้อความบันทึก
                    </button>
                  </div>
                )}
                <div className="relative">
                  <div className={`chat-input-box flex items-end gap-2 rounded-lg border border-night-border bg-night-surface2 overflow-hidden pr-1.5 py-1.5`}>
                    {/* มือถือ: เคยมีปุ่ม + ซ่อนแถวเครื่องมือ — owner ให้แถวเครื่องมือขึ้นเลยไม่ต้องกด (15 ธ.ค. 69) */}
                    <div className="chat-field flex-1 min-w-0 flex flex-col">
                    {/* ป้ายภาษาในช่องพิมพ์ — เฉพาะจอคอม · มือถือย้ายไปหัวแชท (ใกล้แป้นพิมพ์ แอดมินแตะโดนบ่อย — owner 15 ธ.ค. 69) · Ctrl/⌘+Enter = ส่ง */}
                    {hasSidePanel && renderLangPicker("m-lang-label")}
                    <ReplyTextarea ref={replyInputRef} readOnly={!!lockedBy} value={reply} nonce={replyNonce} onType={onTypeReply} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) prepareSendPreview(); }} rows={2} placeholder={lockedBy ? `🔒 ${lockedBy.who.split("@")[0]} กำลังตอบแชทนี้ — ดูได้อย่างเดียว` : "พิมพ์คำตอบเป็นไทย..."} className="flex-1 w-full bg-transparent border-0 px-3 py-1 text-sm leading-relaxed resize-none focus:outline-none" />
                    </div>
                    <div className="chat-send-col">
                    {!hasSidePanel && !lockedBy && !isReadOnlyChatPage(selected.page_id) && renderLangPicker("chat-send-lang")}
                    <button onClick={prepareSendPreview} disabled={sending || !!lockedBy || (!reply.trim() && pendingFiles.length === 0)} className="chat-send-btn bg-night-accent text-white rounded-md px-3.5 py-2 text-sm font-semibold disabled:opacity-50 flex items-center gap-1.5 shrink-0 self-end" aria-label="ตรวจและส่ง">
                      {sending ? <Loader2 className="animate-spin" size={15} /> : (!reply.trim() && pendingFiles.length > 0) ? <ArrowUpCircle size={15} /> : <Send size={15} />} <span className="chat-send-label">{(!reply.trim() && pendingFiles.length > 0) ? "ส่งรูป" : "ส่ง"}</span>
                    </button>
                    </div>
                  </div>
                  {MSG_EMOJI_ENABLED && emojiOpen && (
                    <div className="absolute bottom-full left-0 z-40 mb-2 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-night-border bg-night-surface shadow-2xl">
                      <React.Suspense fallback={<Spinner label="กำลังโหลดอิโมจิ..." />}>
                        <EmojiPicker theme="dark" emojiStyle="facebook" width="100%" height={390} lazyLoadEmojis searchPlaceHolder="ค้นหาอิโมจิ..." previewConfig={{ showPreview: false }} onEmojiClick={(emojiData) => { setReply((current) => current + emojiData.emoji); setSendPreview(null); }} />
                      </React.Suspense>
                    </div>
                  )}
                </div>
                <div className="chat-tool-row flex flex-wrap items-center gap-1.5 mt-2 relative overflow-visible">
                  {MSG_EMOJI_ENABLED && <button onClick={() => setEmojiOpen((o) => !o)} className={`chat-tool-button chat-tool-emoji ${emojiOpen ? "is-active" : ""}`} title="อิโมจิ (แทรกในข้อความ)"><span className="text-base leading-none">😊</span><span>อีโมจิ</span></button>}
                  <button onClick={() => fileInputRef.current?.click()} disabled={isCommentChat(selected)} className="chat-tool-button chat-tool-attach disabled:opacity-30" title={isCommentChat(selected) ? "การตอบใต้คอมเมนต์ไม่รองรับไฟล์แนบ" : "แนบไฟล์/รูป"}><Paperclip size={16} /><span>แนบไฟล์</span></button>
                  <input ref={fileInputRef} type="file" multiple className="hidden" onChange={onFile} accept="image/*,video/*,application/pdf" />
                  <button onClick={() => setSavedOpen((o) => !o)} className={`chat-tool-button chat-tool-saved ${savedOpen ? "is-active" : ""}`} title="ข้อความตอบกลับที่บันทึกไว้"><MessageSquare size={16} /><span>ข้อความบันทึก</span><b>{savedReplies.length}</b></button>
                  {!hasSidePanel && tvGrantOn && !isCommentChat(selected) && !isReadOnlyChatPage(selected.page_id) && (
                    <button type="button" onClick={() => { setComposeMode("tv"); if (isTouchRef.current) markFormActivity(); }} className="chat-tool-button chat-tool-tv" title="เพิ่มสิทธิ์อินดิเคเตอร์ (TradingView)"><Tv size={16} /><span>เพิ่มสิทธิ์</span></button>
                  )}
                  {!hasSidePanel && isBeSightPage(selected) && (
                    <button type="button" onClick={() => { setComposeMode("trade"); if (isTouchRef.current) markFormActivity(); }} className="chat-tool-button" title="เช็คไอดีเทรด"><CheckCircle2 size={16} /><span>เช็คไอดี</span></button>
                  )}
                  <button onClick={openKnowledgeSearch} className={`chat-tool-button chat-tool-knowledge ${knowledgeOpen ? "is-active" : ""}`} title="ค้นหาคำตอบเก่าที่อนุมัติแล้ว"><Search size={16} /><span>คลังคำตอบ</span></button>
                  {!isCommentChat(selected) && !isReadOnlyChatPage(selected.page_id) && (
                    <button onClick={() => requestAiDraft(false)} disabled={!!lockedBy || aiDraft?.loading} className="chat-tool-button chat-tool-ai disabled:opacity-40" title="ให้ AI ร่างคำตอบจากบทสนทนา + คำตอบที่แอดมินเคยใช้จริง (ไม่ส่งเอง)">
                      {aiDraft?.loading && aiDraft.chatId === selected.id ? <Loader2 className="animate-spin" size={16} /> : <Sparkles size={16} />}<span>{aiDraft?.loading && aiDraft.chatId === selected.id ? "กำลังร่าง..." : "AI ร่าง"}</span>
                    </button>
                  )}
                  <span className="ml-auto text-[10px] text-night-ink-3 font-mono hidden sm:inline">Ctrl+↵ ส่ง</span>
                </div>
                </>)}
              </div>
              {knowledgeCapture && (
                <div className="fixed inset-0 z-[90] bg-black/60 flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !knowledgeCaptureSaving) setKnowledgeCapture(null); }}>
                  <div className="w-full max-w-xl max-h-[85dvh] overflow-hidden rounded-2xl border border-night-border bg-night-surface shadow-2xl flex flex-col">
                    <div className="flex items-start justify-between gap-3 border-b border-night-border-subtle p-4">
                      <div>
                        <div className="font-semibold text-night-ink">บันทึกเข้าคลังคำถาม</div>
                        <div className="text-xs text-night-ink-2 mt-0.5">เพจ: {selected.page_name || selected.page_id} · ขั้นตอน {knowledgeCapture.step === "question" ? "1/2 กำหนดคำค้น" : "2/2 เลือกคำตอบของแอดมิน"}</div>
                      </div>
                      <button onClick={() => setKnowledgeCapture(null)} disabled={knowledgeCaptureSaving} className="p-1 text-night-ink-3 hover:text-night-ink disabled:opacity-50"><X size={18} /></button>
                    </div>
                    {knowledgeCapture.step === "question" ? (
                      <div className="p-4 space-y-3">
                        <label className="block text-xs text-night-ink-2">คำค้น / Keywords
                          <textarea autoFocus rows={5} value={knowledgeCapture.question} onChange={(e) => setKnowledgeCapture((current) => ({ ...current, question: e.target.value }))} className="mt-1 w-full rounded-xl border border-night-border px-3 py-2 text-sm text-night-ink resize-y" />
                          <span className="mt-1 block text-[10px] text-night-ink-3">ปรับให้เหลือคำหรือวลีสำคัญ เช่น เปิดบัญชีเพิ่ม, เพิ่มบัญชี XM</span>
                        </label>
                        <div className="flex justify-end gap-2">
                          <button onClick={() => setKnowledgeCapture(null)} className="rounded-lg border border-night-border px-4 py-2 text-sm text-night-ink-2">ยกเลิก</button>
                          <button onClick={() => setKnowledgeCapture((current) => ({ ...current, step: "answer" }))} disabled={!knowledgeCapture.question.trim()} className="rounded-lg bg-night-accent/15 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">ตกลง เลือกคำตอบ</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="overflow-y-auto p-4 space-y-2">
                          <div className="rounded-lg border border-brand-100 bg-night-accent/15 px-3 py-2 text-xs text-brand-800 whitespace-pre-wrap"><span className="font-semibold">คำค้น:</span> {knowledgeCapture.question}</div>
                          <div className="text-xs font-medium text-night-ink-2 pt-1">เลือกข้อความที่แอดมินตอบเพื่อใช้เป็นคำตอบ</div>
                          {tItems.filter((message) => message.w === "p" && !message.img && String(message.t || "").trim()).length === 0 && <div className="rounded-lg border border-night-border p-4 text-center text-xs text-night-ink-3">ยังไม่มีข้อความคำตอบจากแอดมินในแชทนี้</div>}
                          {tItems
                            .map((message, index) => ({ message, index }))
                            .filter(({ message }) => message.w === "p" && !message.img && String(message.t || "").trim())
                            .reverse()
                            .map(({ message: answerMessage, index: answerIndex }, displayIndex) => (
                              <button key={answerIndex} onClick={() => setKnowledgeCapture((current) => ({ ...current, answer: answerMessage.t, answerIndex }))} className={`w-full rounded-xl border p-3 text-left transition-colors ${knowledgeCapture.answerIndex === answerIndex ? "border-emerald-500 bg-emerald-500/15 ring-1 ring-emerald-400" : "border-night-border hover:border-night-accent/40 hover:bg-night-surface2"}`}>
                                <div className="flex items-start justify-between gap-2">
                                  <div className="text-sm text-night-ink whitespace-pre-wrap break-words">{answerMessage.t}</div>
                                  {displayIndex === 0 && <span className="shrink-0 rounded-full bg-amber-500/25 px-2 py-0.5 text-[10px] font-semibold text-amber-400">ล่าสุด</span>}
                                </div>
                                <div className="mt-1 text-[10px] text-night-ink-3">{answerMessage.by || "ตอบจากเพจ"} · {fmtMsgTime(answerMessage.at)}</div>
                              </button>
                            ))}
                          {knowledgeCaptureMsg && <div className="text-xs text-rose-400">{knowledgeCaptureMsg}</div>}
                        </div>
                        <div className="flex justify-between gap-2 border-t border-night-border-subtle p-4">
                          <button onClick={() => setKnowledgeCapture((current) => ({ ...current, step: "question" }))} disabled={knowledgeCaptureSaving} className="rounded-lg border border-night-border px-4 py-2 text-sm text-night-ink-2 disabled:opacity-50">ย้อนกลับ</button>
                          <button onClick={saveKnowledgeCapture} disabled={knowledgeCaptureSaving || !knowledgeCapture.answer?.trim()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 flex items-center gap-1.5">
                            {knowledgeCaptureSaving && <Loader2 className="animate-spin" size={15} />} บันทึกเข้าคลัง
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
              {sendPreview && (
                <div className="send-preview-overlay fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setSendPreview(null); }}>
                  {/* มือถือ: คีย์บอร์ดเปิด → กล่องเกาะพื้นที่ที่มองเห็นจริง เลื่อนในตัวเอง ปุ่มส่งติดท้าย (mobile.css · owner 22 ธ.ค. 69) */}
                  <div className="send-preview-card w-full max-w-xl rounded-2xl border border-night-border bg-night-surface p-4 shadow-2xl space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-night-ink">ตรวจข้อความก่อนส่ง</div>
                        <div className="text-xs text-night-ink-2">ภาษาที่จะส่ง: {sendPreview.lang || selected.cust_lang || "-"} · แก้ไขข้อความปลายทางได้</div>
                      </div>
                      <button onClick={() => setSendPreview(null)} className="p-1 text-night-ink-3 hover:text-night-ink"><X size={18} /></button>
                    </div>
                    {sendPreview.sourceText && sendPreview.sourceText !== sendPreview.text && (
                      <div className="send-preview-src rounded-lg bg-night-surface2 border border-night-border px-3 py-2 text-xs text-night-ink-2 whitespace-pre-wrap"><span className="font-semibold">ต้นฉบับไทย:</span> {sendPreview.sourceText}</div>
                    )}
                    {sendPreview.replyTo && (
                      <div className="rounded-xl border border-night-accent/40 bg-night-accent/15/80 px-3 py-2.5">
                        <div className="mb-1 text-xs font-semibold text-night-accent-light">↩︎ ข้อความที่ตอบกลับ</div>
                        <div className="flex items-start gap-2">
                          {sendPreview.replyTo.img && (isVideoMsg(sendPreview.replyTo)
                            ? <video src={sendPreview.replyTo.img} preload="metadata" muted playsInline className="h-16 w-16 shrink-0 rounded-lg object-cover bg-black" />
                            : <img src={sendPreview.replyTo.img} alt="รูปที่ตอบกลับ" className="h-16 w-16 shrink-0 rounded-lg object-cover" />)}
                          <div className="max-h-48 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-night-ink">{sendPreview.replyTo.text}</div>
                        </div>
                      </div>
                    )}
                    <textarea value={sendPreview.text} onChange={(e) => setSendPreview((p) => ({ ...p, text: e.target.value }))} rows={6} className="send-preview-text w-full rounded-xl border border-night-border px-3 py-2 text-sm resize-y" autoFocus />
                    {pendingFiles.length > 0 && <div className="text-xs text-night-ink-2">ไฟล์แนบที่รอส่ง: {pendingFiles.length} รายการ</div>}
                    <div className="send-preview-actions flex justify-end gap-2">
                      <button onClick={() => setSendPreview(null)} className="rounded-lg border border-night-border px-4 py-2 text-sm text-night-ink-2">กลับไปแก้ไข</button>
                      <button onClick={() => sendReply(sendPreview)} disabled={sending || (!sendPreview.text.trim() && pendingFiles.length === 0)} className="ds-btn-primary rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 flex items-center gap-1.5">
                        {sending ? <Loader2 className="animate-spin" size={15} /> : <CheckCircle2 size={15} />} อนุมัติและส่ง
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* ขวา: ข้อมูล + สถานะ (เดสก์ท็อปเท่านั้น — มือถือใช้แผงขยาย/แฮมเบอร์เกอร์) */}
        {selected && (
          <div className="chat-customer-panel hidden lg:block lg:w-[280px] xl:w-[320px] border-l border-night-border p-3 space-y-3 shrink-0 overflow-y-auto">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-full bg-night-accent/25 text-brand-600 dark:text-night-accent-light flex items-center justify-center text-lg font-semibold shrink-0 relative overflow-hidden">
                <span>{initial(selected.customer_name)}</span>
                {selected.profile_pic && <img src={selected.profile_pic} alt="" className="absolute inset-0 w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = "none"; }} />}
              </div>
              <div className="min-w-0">
                <div className="text-xs text-night-ink-3">ลูกค้า</div>
                <div className="font-medium text-night-ink truncate">{chatName(selected, "-")}</div>
                <div className="text-[10px] text-night-ink-3 break-all">{selected.source === "line" ? "LINE" : selected.source === "telegram" ? "Telegram" : "FB"} {selected.psid || "-"}</div>
              </div>
            </div>
            {lockedBy ? (
              <div className="chat-lock-panel">{renderLockCard(true)}</div>
            ) : <div {...formActivityProps} className="chat-panel-work space-y-3">
            {/* จอคอม: ฟอร์มเดียวรวมข้อมูลลูกค้า + เพิ่มสิทธิ์อินดิเคเตอร์ — เดิมแยกกล่องเพิ่มสิทธิ์ไว้ด้านล่าง
                ทำให้ช่องไอดีเทรด/User TV/อีเมล/Broker/สแกนด้วย AI ซ้ำกันสองชุด (owner 15 ธ.ค. 69) */}
            <CustomerDataForm darkMode section="all" addressDraft={addressDraft} row={selected} onSaved={(v) => { setSelected((s) => (s ? { ...s, ...v } : s)); setList((l) => (l || []).map((x) => (x.id === selected.id ? { ...x, ...v } : x))); }} />
            {/* ฟอร์มข้อมูลลูกค้าอยู่บนสุด (ใช้บ่อยสุด — Danai 14 ธ.ค. 69) → สถานะลูกค้า/สรุป/ระยะ → เช็คไอดี → ที่มา */}
            {ConversationInsights()}
            {isBeSightPage(selected) && <TradeIdChecker darkMode />}
            <div className="text-xs space-y-1.5">
              <div><span className="text-night-ink-3">ประเทศ:</span> <span className="text-night-ink">{selected.country || "ไม่ทราบ"}</span></div>
              <div><span className="text-night-ink-3">ภาษา:</span> <span className="text-night-ink">{selected.cust_lang || "-"}</span></div>
            </div>
            {/* มาจากแอด — โชว์ทุกแอดที่ลูกค้าทักเข้ามา พร้อมรายละเอียด + รูป/วิดีโอ */}
            <div className="space-y-2">
              <div className="text-xs text-night-ink-3">มาจากแอด{adSources.length ? ` (${adSources.length})` : ""}</div>
              {adLoading && <div className="text-[11px] text-night-ink-3">กำลังโหลดข้อมูลแอด...</div>}
              {!adLoading && adSources.length === 0 && <div className="text-[11px] text-night-ink-2">{srcLabel(selected)}</div>}
              {adSources.map(renderAd)}
            </div>
            {retentionBox}
            <button onClick={() => blockCustomer(selected.id, !selected.blocked_at)} disabled={blocking}
              className={`w-full rounded-lg px-3 py-2 text-sm font-medium flex items-center justify-center gap-1.5 disabled:opacity-50 ${selected.blocked_at ? "border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/15" : "border border-rose-500/40 text-rose-400 hover:bg-rose-500/15"}`}>
              {blocking ? <Loader2 className="animate-spin" size={14} /> : <AlertTriangle size={14} />} {selected.blocked_at ? "ปลดบล็อก" : "บล็อก (สแปม)"}
            </button>
            </div>}
          </div>
        )}
      </div>
  );
}
