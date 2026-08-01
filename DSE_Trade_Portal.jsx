import { useState, useEffect, useMemo } from "react";

// ── Persistent Storage Helpers ─────────────────────────────────
async function loadTrades() {
  try {
    const r = await window.storage.get("dse_trades");
    return r ? JSON.parse(r.value) : [];
  } catch { return []; }
}
async function saveTrades(trades) {
  try { await window.storage.set("dse_trades", JSON.stringify(trades)); } catch {}
}

// ── Helpers ────────────────────────────────────────────────────
const fmt = (n, d = 2) =>
  n == null || isNaN(n) ? "—" : Number(n).toLocaleString("en-BD", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtPct = (n) => (n == null || isNaN(n) ? "—" : (n >= 0 ? "+" : "") + n.toFixed(2) + "%");
const today = () => new Date().toISOString().slice(0, 10);

// DSE companies (top picks + user's existing portfolio)
const DSE_COMPANIES = [
  "AAMRANET","AAMRATECH","ACMEPL","AFC Agro","AOL","ARAMITCEM",
  "BBSCABLES","BBSYSTEM","BESTHLDNG","EMERALDOIL","FORTUNESH",
  "FUWANGCER","GENEXIL","GPHISPAT","INTRACO","QUEENSOUTH",
  "SSTEEL","SINGERBD","SUMMITPOW","UNIQUEHTL",
  "BATBC","BXPHARMA","DESCO","GRAMEENPHONE","LAFDL",
  "MARICO","OLYMPIC","PREMIERCEM","SQUAREPHAR","TITASGAS",
];

// ── Ledger Calculations ────────────────────────────────────────
function buildLedger(trades) {
  // group by company
  const map = {};
  trades.forEach((t) => {
    if (!map[t.company]) map[t.company] = [];
    map[t.company].push(t);
  });

  return Object.entries(map).map(([company, rows]) => {
    const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date));
    let holdings = [];   // FIFO lots: {qty, cost}
    let realizedPL = 0;
    let totalBuyCost = 0, totalBuyQty = 0;
    let totalSellValue = 0, totalSellQty = 0;

    sorted.forEach((t) => {
      const qty = Number(t.qty);
      const price = Number(t.price);
      const brokerage = Number(t.brokerage || 0);

      if (t.type === "BUY") {
        const costPerShare = price + brokerage / qty;
        holdings.push({ qty, cost: costPerShare });
        totalBuyCost += qty * costPerShare;
        totalBuyQty += qty;
      } else {
        // FIFO sell
        let remaining = qty;
        while (remaining > 0 && holdings.length > 0) {
          const lot = holdings[0];
          const used = Math.min(lot.qty, remaining);
          realizedPL += used * (price - brokerage / qty - lot.cost);
          lot.qty -= used;
          remaining -= used;
          if (lot.qty <= 0) holdings.shift();
        }
        totalSellValue += qty * price;
        totalSellQty += qty;
      }
    });

    const currentQty = holdings.reduce((s, h) => s + h.qty, 0);
    const avgCost = currentQty > 0
      ? holdings.reduce((s, h) => s + h.qty * h.cost, 0) / currentQty
      : 0;
    const lastTrade = sorted[sorted.length - 1];
    const lastPrice = Number(lastTrade?.currentPrice || lastTrade?.price || 0);
    const marketValue = currentQty * lastPrice;
    const bookValue = currentQty * avgCost;
    const unrealizedPL = marketValue - bookValue;
    const totalPL = realizedPL + unrealizedPL;
    const plPct = bookValue > 0 ? (unrealizedPL / bookValue) * 100 : 0;

    return {
      company, rows: sorted, currentQty, avgCost,
      lastPrice, marketValue, bookValue,
      realizedPL, unrealizedPL, totalPL, plPct,
      totalBuyQty, totalSellQty, totalBuyCost,
    };
  });
}

// ── Color helpers ───────────────────────────────────────────────
const plColor = (v) =>
  v > 0 ? "#10b981" : v < 0 ? "#ef4444" : "#6b7280";
const plBg = (v) =>
  v > 0 ? "#ecfdf5" : v < 0 ? "#fef2f2" : "#f9fafb";
const signalColor = (score) =>
  score >= 60 ? "#10b981" : score >= 40 ? "#f59e0b" : "#ef4444";
const signalText = (score) =>
  score >= 60 ? "BUY / HOLD" : score >= 40 ? "WATCH" : "REVIEW";

// ── Main App ───────────────────────────────────────────────────
export default function App() {
  const [trades, setTrades] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState("dashboard"); // dashboard | entry | ledger | analytics
  const [selectedCompany, setSelectedCompany] = useState(null);
  const [form, setForm] = useState({
    date: today(), company: "", type: "BUY",
    qty: "", price: "", currentPrice: "", brokerage: "0", note: "",
  });
  const [saved, setSaved] = useState(false);
  const [filterCompany, setFilterCompany] = useState("ALL");

  useEffect(() => {
    loadTrades().then((t) => { setTrades(t); setLoading(false); });
  }, []);

  const ledger = useMemo(() => buildLedger(trades), [trades]);

  const portfolio = useMemo(() => {
    const totalInvested = ledger.reduce((s, l) => s + l.bookValue, 0);
    const totalMarket   = ledger.reduce((s, l) => s + l.marketValue, 0);
    const totalRealized = ledger.reduce((s, l) => s + l.realizedPL, 0);
    const totalUnrealized = ledger.reduce((s, l) => s + l.unrealizedPL, 0);
    return { totalInvested, totalMarket, totalRealized, totalUnrealized,
             totalPL: totalRealized + totalUnrealized,
             plPct: totalInvested > 0 ? ((totalMarket - totalInvested) / totalInvested) * 100 : 0 };
  }, [ledger]);

  async function handleSubmit() {
    if (!form.company || !form.qty || !form.price) return;
    const newTrade = { ...form, id: Date.now() };
    const updated = [...trades, newTrade];
    setTrades(updated);
    await saveTrades(updated);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
    setForm({ date: today(), company: "", type: "BUY", qty: "", price: "", currentPrice: "", brokerage: "0", note: "" });
  }

  async function deleteTrade(id) {
    const updated = trades.filter((t) => t.id !== id);
    setTrades(updated);
    await saveTrades(updated);
  }

  const companies = ["ALL", ...new Set(trades.map((t) => t.company))];

  if (loading) return (
    <div style={{ display:"flex", alignItems:"center", justifyContent:"center", height:"100vh", fontFamily:"'Inter',sans-serif", color:"#64748b" }}>
      লোড হচ্ছে…
    </div>
  );

  return (
    <div style={{ fontFamily:"'Inter','Arial',sans-serif", background:"#f1f5f9", minHeight:"100vh", color:"#1e293b" }}>

      {/* ── Top Nav ── */}
      <div style={{ background:"#0f172a", padding:"0 1.5rem", display:"flex", alignItems:"center", gap:"1.5rem", height:52 }}>
        <span style={{ color:"#38bdf8", fontWeight:700, fontSize:15, letterSpacing:".5px" }}>
          📈 DSE Trade Portal
        </span>
        <span style={{ color:"#475569", fontSize:12 }}>Y5881</span>
        <div style={{ marginLeft:"auto", display:"flex", gap:8 }}>
          {[["dashboard","ড্যাশবোর্ড"],["entry","এন্ট্রি"],["ledger","লেজার"],["analytics","বিশ্লেষণ"]].map(([k,lbl])=>(
            <button key={k} onClick={()=>setView(k)}
              style={{ background: view===k ? "#38bdf8":"transparent",
                color: view===k?"#0f172a":"#94a3b8",
                border:"none", borderRadius:6, padding:"4px 12px",
                fontSize:12, fontWeight: view===k?700:400, cursor:"pointer" }}>
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div style={{ maxWidth:1100, margin:"0 auto", padding:"1.25rem 1rem" }}>

        {/* ══════════ DASHBOARD ══════════ */}
        {view === "dashboard" && (
          <div>
            {/* KPI Row */}
            <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))", gap:12, marginBottom:16 }}>
              {[
                ["মোট বিনিয়োগ", fmt(portfolio.totalInvested), "TK", "#38bdf8"],
                ["বাজার মূল্য",  fmt(portfolio.totalMarket),   "TK", "#818cf8"],
                ["অবাস্তব লাভ/ক্ষতি", fmt(portfolio.totalUnrealized), "TK",
                  plColor(portfolio.totalUnrealized)],
                ["বাস্তব লাভ/ক্ষতি", fmt(portfolio.totalRealized), "TK",
                  plColor(portfolio.totalRealized)],
                ["মোট লাভ/ক্ষতি %", fmtPct(portfolio.plPct), "",
                  plColor(portfolio.plPct)],
                ["মোট ট্রেড", trades.length, "টি", "#f59e0b"],
              ].map(([lbl, val, unit, col]) => (
                <div key={lbl} style={{ background:"#fff", borderRadius:10, padding:"14px 16px",
                  boxShadow:"0 1px 3px #0001", borderTop:`3px solid ${col}` }}>
                  <div style={{ fontSize:11, color:"#64748b", marginBottom:4 }}>{lbl}</div>
                  <div style={{ fontSize:20, fontWeight:700, color:col }}>{val}</div>
                  <div style={{ fontSize:11, color:"#94a3b8" }}>{unit}</div>
                </div>
              ))}
            </div>

            {/* Holdings Table */}
            <div style={{ background:"#fff", borderRadius:10, boxShadow:"0 1px 3px #0001", overflow:"hidden" }}>
              <div style={{ padding:"14px 16px", borderBottom:"1px solid #e2e8f0", display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                <span style={{ fontWeight:700, fontSize:14 }}>📋 পোর্টফোলিও হোল্ডিংস</span>
                <button onClick={()=>setView("entry")}
                  style={{ background:"#0ea5e9", color:"#fff", border:"none", borderRadius:6,
                    padding:"6px 14px", fontSize:12, fontWeight:600, cursor:"pointer" }}>
                  + নতুন ট্রেড
                </button>
              </div>
              {ledger.length === 0 ? (
                <div style={{ padding:"2rem", textAlign:"center", color:"#94a3b8", fontSize:13 }}>
                  কোনো ট্রেড নেই। প্রথম ট্রেড এন্ট্রি করুন।
                </div>
              ) : (
                <div style={{ overflowX:"auto" }}>
                  <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                    <thead>
                      <tr style={{ background:"#f8fafc" }}>
                        {["কোম্পানি","শেয়ার","গড় ক্রয়","বাজার দাম","বিনিয়োগ","বাজার মূল্য","লাভ/ক্ষতি TK","লাভ/ক্ষতি %","সংকেত","বিস্তারিত"].map(h=>(
                          <th key={h} style={{ padding:"8px 12px", textAlign:"right", color:"#64748b", fontWeight:600,
                            borderBottom:"1px solid #e2e8f0", whiteSpace:"nowrap",
                            textAlign: h==="কোম্পানি"?"left":"right" }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.map((l, i) => {
                        const score = Math.min(100, Math.max(0,
                          50 + (l.plPct > 0 ? Math.min(l.plPct * 2, 30) : Math.max(l.plPct * 1.5, -30)) +
                          (l.currentQty > 0 ? 10 : 0)
                        ));
                        return (
                          <tr key={l.company} style={{ background: i%2===0?"#fff":"#f8fafc",
                            borderBottom:"1px solid #f1f5f9" }}>
                            <td style={{ padding:"8px 12px", fontWeight:600, color:"#0f172a" }}>{l.company}</td>
                            <td style={{ padding:"8px 12px", textAlign:"right" }}>{l.currentQty}</td>
                            <td style={{ padding:"8px 12px", textAlign:"right" }}>{fmt(l.avgCost)}</td>
                            <td style={{ padding:"8px 12px", textAlign:"right" }}>{fmt(l.lastPrice)}</td>
                            <td style={{ padding:"8px 12px", textAlign:"right" }}>{fmt(l.bookValue)}</td>
                            <td style={{ padding:"8px 12px", textAlign:"right" }}>{fmt(l.marketValue)}</td>
                            <td style={{ padding:"8px 12px", textAlign:"right",
                              color:plColor(l.unrealizedPL), fontWeight:600 }}>
                              {fmt(l.unrealizedPL)}
                            </td>
                            <td style={{ padding:"8px 12px", textAlign:"right" }}>
                              <span style={{ background:plBg(l.plPct), color:plColor(l.plPct),
                                padding:"2px 8px", borderRadius:20, fontWeight:600, fontSize:11 }}>
                                {fmtPct(l.plPct)}
                              </span>
                            </td>
                            <td style={{ padding:"8px 12px", textAlign:"right" }}>
                              <span style={{ background:signalColor(score)+"22",
                                color:signalColor(score), padding:"2px 8px",
                                borderRadius:20, fontWeight:600, fontSize:10 }}>
                                {signalText(score)}
                              </span>
                            </td>
                            <td style={{ padding:"8px 12px", textAlign:"right" }}>
                              <button onClick={()=>{ setSelectedCompany(l.company); setView("ledger"); }}
                                style={{ background:"#e0f2fe", color:"#0284c7", border:"none",
                                  borderRadius:5, padding:"3px 8px", fontSize:11, cursor:"pointer" }}>
                                লেজার
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ══════════ ENTRY FORM ══════════ */}
        {view === "entry" && (
          <div style={{ maxWidth:560, margin:"0 auto" }}>
            <div style={{ background:"#fff", borderRadius:12, boxShadow:"0 1px 4px #0001", overflow:"hidden" }}>
              <div style={{ background:"#0f172a", padding:"16px 20px" }}>
                <div style={{ color:"#38bdf8", fontWeight:700, fontSize:15 }}>📝 নতুন ট্রেড এন্ট্রি</div>
                <div style={{ color:"#64748b", fontSize:11, marginTop:3 }}>
                  তারিখ, কোম্পানি, পরিমাণ ও দাম দিন
                </div>
              </div>
              <div style={{ padding:"20px" }}>
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>

                  {/* Date */}
                  <div style={{ gridColumn:"1/-1" }}>
                    <label style={lbl}>তারিখ</label>
                    <input type="date" value={form.date}
                      onChange={e=>setForm({...form,date:e.target.value})} style={inp} />
                  </div>

                  {/* Company */}
                  <div style={{ gridColumn:"1/-1" }}>
                    <label style={lbl}>কোম্পানি (DSE কোড)</label>
                    <input list="companies" value={form.company}
                      onChange={e=>setForm({...form,company:e.target.value.toUpperCase()})}
                      placeholder="যেমন: AAMRANET" style={inp} />
                    <datalist id="companies">
                      {DSE_COMPANIES.map(c=><option key={c} value={c}/>)}
                    </datalist>
                  </div>

                  {/* Type */}
                  <div style={{ gridColumn:"1/-1" }}>
                    <label style={lbl}>ট্রেড ধরন</label>
                    <div style={{ display:"flex", gap:8 }}>
                      {["BUY","SELL"].map(t=>(
                        <button key={t} onClick={()=>setForm({...form,type:t})}
                          style={{ flex:1, padding:"10px", borderRadius:8, border:"2px solid",
                            borderColor: form.type===t
                              ? (t==="BUY"?"#10b981":"#ef4444")
                              : "#e2e8f0",
                            background: form.type===t
                              ? (t==="BUY"?"#ecfdf5":"#fef2f2")
                              : "#fff",
                            color: form.type===t
                              ? (t==="BUY"?"#059669":"#dc2626")
                              : "#94a3b8",
                            fontWeight:700, fontSize:14, cursor:"pointer" }}>
                          {t==="BUY"?"📥 BUY (ক্রয়)":"📤 SELL (বিক্রয়)"}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Qty */}
                  <div>
                    <label style={lbl}>পরিমাণ (Qty)</label>
                    <input type="number" value={form.qty}
                      onChange={e=>setForm({...form,qty:e.target.value})}
                      placeholder="শেয়ার সংখ্যা" style={inp} />
                  </div>

                  {/* Price */}
                  <div>
                    <label style={lbl}>দাম (Price) TK</label>
                    <input type="number" step="0.01" value={form.price}
                      onChange={e=>setForm({...form,price:e.target.value})}
                      placeholder="প্রতি শেয়ার" style={inp} />
                  </div>

                  {/* Current Price */}
                  <div>
                    <label style={lbl}>বর্তমান দাম TK</label>
                    <input type="number" step="0.01" value={form.currentPrice}
                      onChange={e=>setForm({...form,currentPrice:e.target.value})}
                      placeholder="আজকের মার্কেট দাম" style={inp} />
                  </div>

                  {/* Brokerage */}
                  <div>
                    <label style={lbl}>ব্রোকারেজ TK</label>
                    <input type="number" step="0.01" value={form.brokerage}
                      onChange={e=>setForm({...form,brokerage:e.target.value})}
                      placeholder="মোট কমিশন" style={inp} />
                  </div>

                  {/* Note */}
                  <div style={{ gridColumn:"1/-1" }}>
                    <label style={lbl}>নোট (ঐচ্ছিক)</label>
                    <input value={form.note}
                      onChange={e=>setForm({...form,note:e.target.value})}
                      placeholder="কারণ / কৌশল / মন্তব্য" style={inp} />
                  </div>
                </div>

                {/* Summary preview */}
                {form.qty && form.price && (
                  <div style={{ background:"#f8fafc", borderRadius:8, padding:"12px 14px",
                    marginTop:12, fontSize:12, display:"flex", gap:16, flexWrap:"wrap" }}>
                    <span>💰 মোট মূল্য: <b>TK {fmt(Number(form.qty)*Number(form.price))}</b></span>
                    <span>🧾 ব্রোকারেজসহ: <b>TK {fmt(Number(form.qty)*Number(form.price)+Number(form.brokerage||0))}</b></span>
                    {form.currentPrice && (
                      <span style={{ color:plColor(Number(form.currentPrice)-Number(form.price)) }}>
                        📊 তাৎক্ষণিক P/L: <b>TK {fmt((Number(form.currentPrice)-Number(form.price))*Number(form.qty))}</b>
                      </span>
                    )}
                  </div>
                )}

                <button onClick={handleSubmit}
                  style={{ width:"100%", marginTop:14, padding:"12px",
                    background: form.type==="BUY"?"#10b981":"#ef4444",
                    color:"#fff", border:"none", borderRadius:8,
                    fontWeight:700, fontSize:14, cursor:"pointer",
                    opacity: (!form.company||!form.qty||!form.price)?0.5:1 }}>
                  {saved ? "✅ সংরক্ষণ হয়েছে!" : `${form.type==="BUY"?"📥 BUY":"📤 SELL"} এন্ট্রি সংরক্ষণ করুন`}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ══════════ LEDGER ══════════ */}
        {view === "ledger" && (
          <div>
            {/* Company Filter */}
            <div style={{ display:"flex", gap:8, marginBottom:14, flexWrap:"wrap" }}>
              {companies.map(c=>(
                <button key={c} onClick={()=>{ setFilterCompany(c); if(c!=="ALL") setSelectedCompany(c); }}
                  style={{ padding:"5px 12px", borderRadius:20, border:"1px solid",
                    borderColor: (filterCompany===c||selectedCompany===c&&c!=="ALL")?"#38bdf8":"#e2e8f0",
                    background: (filterCompany===c)?"#0f172a":"#fff",
                    color: (filterCompany===c)?"#38bdf8":"#64748b",
                    fontSize:12, cursor:"pointer", fontWeight: filterCompany===c?700:400 }}>
                  {c}
                </button>
              ))}
            </div>

            {/* Per-company ledger */}
            {ledger
              .filter(l => filterCompany==="ALL" || l.company===filterCompany)
              .map(l => (
                <div key={l.company} style={{ background:"#fff", borderRadius:10,
                  boxShadow:"0 1px 3px #0001", marginBottom:14, overflow:"hidden" }}>

                  {/* Company Header */}
                  <div style={{ background:"#0f172a", padding:"12px 16px",
                    display:"flex", alignItems:"center", gap:12, flexWrap:"wrap" }}>
                    <span style={{ color:"#38bdf8", fontWeight:700, fontSize:14 }}>{l.company}</span>
                    <span style={{ color:"#94a3b8", fontSize:12 }}>
                      ধারণ: {l.currentQty} শেয়ার
                    </span>
                    <span style={{ marginLeft:"auto", display:"flex", gap:12, flexWrap:"wrap" }}>
                      {[
                        ["গড় ক্রয়", fmt(l.avgCost)+" TK"],
                        ["বাজার দাম", fmt(l.lastPrice)+" TK"],
                        ["অবাস্তব P/L", fmt(l.unrealizedPL)+" TK", plColor(l.unrealizedPL)],
                        ["বাস্তব P/L", fmt(l.realizedPL)+" TK", plColor(l.realizedPL)],
                      ].map(([k,v,c])=>(
                        <span key={k} style={{ fontSize:11, color: c||"#94a3b8" }}>
                          <span style={{ color:"#64748b" }}>{k}: </span>
                          <b style={{ color:c||"#e2e8f0" }}>{v}</b>
                        </span>
                      ))}
                    </span>
                  </div>

                  {/* Trades table */}
                  <div style={{ overflowX:"auto" }}>
                    <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                      <thead>
                        <tr style={{ background:"#f8fafc" }}>
                          {["তারিখ","ধরন","পরিমাণ","দাম","মোট","ব্রোকারেজ","বর্তমান দাম","P/L","নোট","মুছুন"].map(h=>(
                            <th key={h} style={{ padding:"7px 10px", color:"#64748b",
                              fontWeight:600, borderBottom:"1px solid #e2e8f0",
                              textAlign: h==="তারিখ"||h==="ধরন"||h==="নোট"?"left":"right",
                              whiteSpace:"nowrap" }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {l.rows.map((t,i)=>{
                          const curPx = Number(t.currentPrice||t.price);
                          const pl = t.type==="BUY"
                            ? (curPx - Number(t.price)) * Number(t.qty)
                            : null;
                          return (
                            <tr key={t.id} style={{ background:i%2===0?"#fff":"#f8fafc",
                              borderBottom:"1px solid #f1f5f9" }}>
                              <td style={{ padding:"7px 10px", color:"#475569" }}>{t.date}</td>
                              <td style={{ padding:"7px 10px" }}>
                                <span style={{ background: t.type==="BUY"?"#dcfce7":"#fee2e2",
                                  color: t.type==="BUY"?"#16a34a":"#dc2626",
                                  padding:"2px 8px", borderRadius:20, fontWeight:700, fontSize:11 }}>
                                  {t.type}
                                </span>
                              </td>
                              <td style={{ padding:"7px 10px", textAlign:"right", fontWeight:600 }}>{t.qty}</td>
                              <td style={{ padding:"7px 10px", textAlign:"right" }}>{fmt(t.price)}</td>
                              <td style={{ padding:"7px 10px", textAlign:"right" }}>
                                {fmt(Number(t.qty)*Number(t.price))}
                              </td>
                              <td style={{ padding:"7px 10px", textAlign:"right", color:"#94a3b8" }}>
                                {fmt(t.brokerage||0)}
                              </td>
                              <td style={{ padding:"7px 10px", textAlign:"right" }}>
                                {t.currentPrice ? fmt(t.currentPrice) : "—"}
                              </td>
                              <td style={{ padding:"7px 10px", textAlign:"right" }}>
                                {pl!=null ? (
                                  <span style={{ color:plColor(pl), fontWeight:600 }}>
                                    {fmt(pl)}
                                  </span>
                                ) : "—"}
                              </td>
                              <td style={{ padding:"7px 10px", color:"#64748b", maxWidth:120,
                                overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                                {t.note||"—"}
                              </td>
                              <td style={{ padding:"7px 10px", textAlign:"right" }}>
                                <button onClick={()=>deleteTrade(t.id)}
                                  style={{ background:"#fef2f2", color:"#dc2626", border:"none",
                                    borderRadius:5, padding:"2px 8px", fontSize:11, cursor:"pointer" }}>
                                  ✕
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Company Summary */}
                  <div style={{ background:"#f8fafc", padding:"10px 16px",
                    display:"flex", gap:20, flexWrap:"wrap", fontSize:12,
                    borderTop:"1px solid #e2e8f0" }}>
                    {[
                      ["মোট ক্রয়", l.totalBuyQty+" শেয়ার"],
                      ["মোট বিক্রয়", l.totalSellQty+" শেয়ার"],
                      ["বর্তমান ধারণ", l.currentQty+" শেয়ার"],
                      ["বিনিয়োগ", fmt(l.bookValue)+" TK"],
                      ["বাজার মূল্য", fmt(l.marketValue)+" TK"],
                      ["মোট P/L", fmt(l.totalPL)+" TK", plColor(l.totalPL)],
                      ["লাভ/ক্ষতি %", fmtPct(l.plPct), plColor(l.plPct)],
                    ].map(([k,v,c])=>(
                      <span key={k}>
                        <span style={{ color:"#94a3b8" }}>{k}: </span>
                        <b style={{ color:c||"#0f172a" }}>{v}</b>
                      </span>
                    ))}
                  </div>
                </div>
              ))
            }
            {ledger.length===0 && (
              <div style={{ textAlign:"center", color:"#94a3b8", padding:"3rem", fontSize:13 }}>
                কোনো ট্রেড নেই। প্রথমে এন্ট্রি ট্যাবে যান।
              </div>
            )}
          </div>
        )}

        {/* ══════════ ANALYTICS ══════════ */}
        {view === "analytics" && (
          <div>
            <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:14, marginBottom:14 }}>

              {/* Win/Loss breakdown */}
              <div style={{ background:"#fff", borderRadius:10, boxShadow:"0 1px 3px #0001",
                padding:"16px", gridColumn:"1/-1" }}>
                <div style={{ fontWeight:700, fontSize:14, marginBottom:12 }}>
                  📊 কোম্পানিভিত্তিক লাভ/ক্ষতি বিশ্লেষণ
                </div>
                {ledger.length === 0 ? (
                  <div style={{ color:"#94a3b8", fontSize:13, textAlign:"center", padding:"1rem" }}>
                    ডেটা নেই
                  </div>
                ) : (
                  ledger
                    .sort((a,b) => b.unrealizedPL - a.unrealizedPL)
                    .map(l => {
                      const maxAbs = Math.max(...ledger.map(x=>Math.abs(x.unrealizedPL)), 1);
                      const pct = Math.abs(l.unrealizedPL) / maxAbs * 100;
                      return (
                        <div key={l.company} style={{ marginBottom:8 }}>
                          <div style={{ display:"flex", justifyContent:"space-between",
                            fontSize:12, marginBottom:3 }}>
                            <span style={{ fontWeight:600 }}>{l.company}</span>
                            <span style={{ color:plColor(l.unrealizedPL), fontWeight:700 }}>
                              {fmt(l.unrealizedPL)} TK &nbsp;({fmtPct(l.plPct)})
                            </span>
                          </div>
                          <div style={{ background:"#f1f5f9", borderRadius:4, height:8, overflow:"hidden" }}>
                            <div style={{
                              width: pct+"%",
                              height:"100%",
                              background: l.unrealizedPL >= 0 ? "#10b981" : "#ef4444",
                              borderRadius:4, transition:"width .4s"
                            }} />
                          </div>
                        </div>
                      );
                    })
                )}
              </div>

              {/* Decision Matrix */}
              <div style={{ background:"#fff", borderRadius:10, boxShadow:"0 1px 3px #0001",
                padding:"16px" }}>
                <div style={{ fontWeight:700, fontSize:14, marginBottom:12 }}>
                  🎯 সিদ্ধান্ত ম্যাট্রিক্স
                </div>
                {ledger.length === 0 ? (
                  <div style={{ color:"#94a3b8", fontSize:13 }}>ডেটা নেই</div>
                ) : (
                  ledger.map(l => {
                    let action, reason, color;
                    if (l.plPct > 20) { action="আংশিক বিক্রয় বিবেচনা"; reason="২০%+ লাভে"; color="#10b981"; }
                    else if (l.plPct > 0) { action="ধরে রাখুন"; reason="লাভে আছেন"; color="#059669"; }
                    else if (l.plPct > -15) { action="পর্যবেক্ষণ করুন"; reason="সামান্য ক্ষতি"; color="#f59e0b"; }
                    else if (l.plPct > -30) { action="সতর্ক থাকুন"; reason="-15% থেকে -30%"; color="#f97316"; }
                    else { action="স্টপ লস পর্যালোচনা"; reason="৩০%+ ক্ষতি"; color="#ef4444"; }
                    return (
                      <div key={l.company} style={{ display:"flex", alignItems:"center",
                        gap:10, marginBottom:8, padding:"8px 10px",
                        background:"#f8fafc", borderRadius:7, borderLeft:`3px solid ${color}` }}>
                        <div style={{ flex:1 }}>
                          <div style={{ fontSize:12, fontWeight:600 }}>{l.company}</div>
                          <div style={{ fontSize:11, color:"#64748b" }}>{reason}</div>
                        </div>
                        <span style={{ background:color+"22", color, padding:"3px 10px",
                          borderRadius:20, fontSize:11, fontWeight:600, whiteSpace:"nowrap" }}>
                          {action}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Trade Stats */}
              <div style={{ background:"#fff", borderRadius:10, boxShadow:"0 1px 3px #0001",
                padding:"16px" }}>
                <div style={{ fontWeight:700, fontSize:14, marginBottom:12 }}>📈 ট্রেড পরিসংখ্যান</div>
                {[
                  ["মোট ট্রেড", trades.length],
                  ["BUY ট্রেড", trades.filter(t=>t.type==="BUY").length],
                  ["SELL ট্রেড", trades.filter(t=>t.type==="SELL").length],
                  ["লাভজনক পজিশন", ledger.filter(l=>l.unrealizedPL>0).length + " টি"],
                  ["ক্ষতিতে পজিশন", ledger.filter(l=>l.unrealizedPL<0).length + " টি"],
                  ["মোট বাস্তব লাভ", fmt(portfolio.totalRealized) + " TK"],
                  ["মোট অবাস্তব P/L", fmt(portfolio.totalUnrealized) + " TK"],
                  ["পোর্টফোলিও রিটার্ন", fmtPct(portfolio.plPct)],
                ].map(([k,v])=>(
                  <div key={k} style={{ display:"flex", justifyContent:"space-between",
                    padding:"5px 0", borderBottom:"1px solid #f1f5f9", fontSize:12 }}>
                    <span style={{ color:"#64748b" }}>{k}</span>
                    <b>{v}</b>
                  </div>
                ))}
              </div>
            </div>

            {/* Monthly Timeline */}
            <div style={{ background:"#fff", borderRadius:10, boxShadow:"0 1px 3px #0001", padding:"16px" }}>
              <div style={{ fontWeight:700, fontSize:14, marginBottom:12 }}>📅 ট্রেড টাইমলাইন</div>
              {trades.length === 0 ? (
                <div style={{ color:"#94a3b8", fontSize:13, textAlign:"center" }}>ডেটা নেই</div>
              ) : (
                <div style={{ overflowX:"auto" }}>
                  <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
                    <thead>
                      <tr style={{ background:"#f8fafc" }}>
                        {["তারিখ","কোম্পানি","ধরন","পরিমাণ","দাম","মোট মূল্য","নোট"].map(h=>(
                          <th key={h} style={{ padding:"7px 10px", color:"#64748b", fontWeight:600,
                            borderBottom:"1px solid #e2e8f0", textAlign:"left" }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[...trades].sort((a,b)=>b.date.localeCompare(a.date)).map((t,i)=>(
                        <tr key={t.id} style={{ background:i%2===0?"#fff":"#f8fafc",
                          borderBottom:"1px solid #f1f5f9" }}>
                          <td style={{ padding:"7px 10px", color:"#64748b" }}>{t.date}</td>
                          <td style={{ padding:"7px 10px", fontWeight:600 }}>{t.company}</td>
                          <td style={{ padding:"7px 10px" }}>
                            <span style={{ background:t.type==="BUY"?"#dcfce7":"#fee2e2",
                              color:t.type==="BUY"?"#16a34a":"#dc2626",
                              padding:"2px 8px", borderRadius:20, fontWeight:700, fontSize:11 }}>
                              {t.type}
                            </span>
                          </td>
                          <td style={{ padding:"7px 10px", textAlign:"right" }}>{t.qty}</td>
                          <td style={{ padding:"7px 10px", textAlign:"right" }}>{fmt(t.price)}</td>
                          <td style={{ padding:"7px 10px", textAlign:"right", fontWeight:600 }}>
                            {fmt(Number(t.qty)*Number(t.price))}
                          </td>
                          <td style={{ padding:"7px 10px", color:"#94a3b8" }}>{t.note||"—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Shared input styles ─────────────────────────────────────────
const lbl = {
  display:"block", fontSize:12, color:"#64748b",
  fontWeight:600, marginBottom:5
};
const inp = {
  width:"100%", padding:"9px 11px", borderRadius:7,
  border:"1.5px solid #e2e8f0", fontSize:13,
  background:"#f8fafc", color:"#1e293b",
  outline:"none", boxSizing:"border-box"
};
