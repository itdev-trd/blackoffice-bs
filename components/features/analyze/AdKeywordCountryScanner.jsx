"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Globe2, Loader2, Search, ShieldCheck } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { readFunctionErrorMessage } from "@/lib/utils/errors";

function countryLabel(code) {
  try { return new Intl.DisplayNames(["th"], { type: "region" }).of(code) || code; } catch { return code; }
}

export default function AdKeywordCountryScanner({ restricted = false, allowedAccounts = [] }) {
  const [accounts, setAccounts] = useState([]);
  const [account, setAccount] = useState("");
  const [keywords, setKeywords] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error: fnError } = await supabase.functions.invoke("list-ad-accounts", { body: {} });
      if (!alive) return;
      setLoadingAccounts(false);
      if (fnError) { setError(await readFunctionErrorMessage(fnError)); return; }
      const allow = new Set((allowedAccounts || []).map((v) => String(v).replace(/^act_/, "")));
      const rows = (data?.accounts || []).filter((row) => !restricted || allow.has(String(row.account_id).replace(/^act_/, "")));
      setAccounts(rows);
      if (rows.length === 1) setAccount(rows[0].account_id);
    })();
    return () => { alive = false; };
  }, [allowedAccounts, restricted]);

  const parsedKeywords = useMemo(() => [...new Set(keywords.split(/[\n,]/).map((v) => v.trim()).filter((v) => v.length >= 2))], [keywords]);

  async function scan() {
    if (!account || !parsedKeywords.length) return;
    setLoading(true); setError(""); setResult(null);
    const { data, error: fnError } = await supabase.functions.invoke("scan-ad-keyword-countries", { body: { ad_account_id: account, keywords: parsedKeywords } });
    setLoading(false);
    if (fnError) { setError(await readFunctionErrorMessage(fnError)); return; }
    if (!data?.ok) { setError(data?.error || "ตรวจโฆษณาไม่สำเร็จ"); return; }
    setResult(data);
  }

  return (
    <section className="pa-card az-card az-scan">
      <div className="az-card-head">
        <div className="min-w-0">
          <h4 className="az-card-title"><Globe2 size={16} className="az-globe" /> ตรวจประเทศโฆษณาตามคีย์เวิร์ด</h4>
          <p className="az-card-sub">ค้นหาโฆษณาทั้งบัญชีจากชื่อและข้อความ แล้วดูประเทศที่ตั้งเป้าไว้ในชุดโฆษณา</p>
        </div>
        <span className="az-badge"><ShieldCheck size={13} /> ตรวจสิทธิ์บัญชีฝั่งเซิร์ฟเวอร์</span>
      </div>
      <div className="az-scan-form">
        <label className="az-field">บัญชีโฆษณา
          <select className="cdb-select" value={account} onChange={(e) => { setAccount(e.target.value); setResult(null); }} disabled={loadingAccounts || loading}>
            <option value="">{loadingAccounts ? "กำลังโหลดบัญชี..." : "เลือกบัญชีโฆษณา"}</option>
            {accounts.map((row) => <option key={row.account_id} value={row.account_id}>{row.name || row.account_id} · {row.account_id}</option>)}
          </select>
        </label>
        <label className="az-field">
          <span>คีย์เวิร์ด <span className="az-dim">(คั่นด้วยจุลภาคหรือขึ้นบรรทัดใหม่)</span></span>
          <textarea className="az-textarea" rows={1} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="เช่น tradingview, gold, forex" disabled={loading} />
        </label>
        <button type="button" onClick={scan} disabled={loading || !account || !parsedKeywords.length} className="cdb-btn is-primary az-scan-go">
          {loading ? <><Loader2 size={15} className="animate-spin" />กำลังตรวจ...</> : <><Search size={15} />ตรวจโฆษณา</>}
        </button>
      </div>
      {error && <div className="cdb-alert is-error">{error}</div>}
      {result && (
        <div className="az-scan-result">
          <div className="cdb-meta">
            <span>พบโฆษณาที่ตรงคีย์เวิร์ด <b>{result.matched_ads}</b> รายการ · สแกนแคมเปญ {result.scanned?.campaigns} / ชุดโฆษณา {result.scanned?.adsets} / โฆษณา {result.scanned?.ads}</span>
            {result.truncated && <span className="az-warn-text">ผลลัพธ์ถูกจำกัดจำนวนเพื่อความปลอดภัย</span>}
          </div>
          <div className="az-country-grid">
            {result.summary?.length ? result.summary.map((row) => (
              <div key={row.country_code} className="az-country">
                <div className="az-country-top"><span className="az-country-name">{countryLabel(row.country_code)}</span><span className="az-country-n">{row.matched_ads} แอด</span></div>
                <div className="az-fine">{row.country_code} · {row.keywords.join(", ")}</div>
              </div>
            )) : <div className="az-country az-country-empty">ไม่พบประเทศที่ระบุเป็นรหัสประเทศตรงๆ</div>}
          </div>
          <div className="az-table-wrap az-table-box">
            <table className="pa-table az-scan-table">
              <thead><tr><th>โฆษณา</th><th>คีย์เวิร์ด</th><th>ประเทศที่ตั้งเป้าไว้</th><th>สถานะภูมิศาสตร์</th></tr></thead>
              <tbody>
                {(result.matches || []).map((row) => (
                  <tr key={row.ad_id}>
                    <td><b>{row.ad_name}</b><div><small>{row.campaign_name} · {row.adset_name}</small></div></td>
                    <td>{row.matched_keywords.join(", ")}</td>
                    <td>{row.countries?.length ? row.countries.map((code) => <span key={code} className="az-country-chip">{countryLabel(code)} ({code})</span>) : <span className="az-dim">ไม่ระบุประเทศตรงๆ</span>}</td>
                    <td>{row.geo_mode === "countries" ? <span className="az-ok">ระบุประเทศ</span> : <span className="az-warn-text inline-flex items-center gap-1"><AlertTriangle size={13} />{row.geo_mode === "regions_or_cities" ? "ระบุเป็นเมือง/ภูมิภาค" : "กว้างหรือ Custom"}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="az-fine">หมายเหตุ: ผลนี้เป็นประเทศที่ตั้งเป้าไว้ใน Meta Ad Set ไม่ใช่ประเทศที่ส่งมอบจริงจากรายงาน Insights</p>
        </div>
      )}
    </section>
  );
}
